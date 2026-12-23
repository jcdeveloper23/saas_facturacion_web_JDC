import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import {
  CostRecalcJobInput, moveFromMap, readJobScope, rebuildAverageCost, shouldApplyAverage, skipsKardex,
} from './cost-rebuild';

// ─── Recálculo de costos en segundo plano (contrato G, 2026-12-23) ────────────
//
// Conectate (Inventario › Recálculo de costos) crea `cost-recalc-jobs/{id}` con
// status 'pending' y el alcance (all | family | products). Aquí:
//
//   1. claim en transacción: pending → running (un solo ejecutor por tramo);
//   2. recorre los artículos del alcance en páginas de PAGE_SIZE, por
//      documentId; por cada uno lee su kardex (stock-movements productId ==
//      x, createdAt desc: índice existente), lo invierte y recalcula con la
//      misma fórmula que Conectate (cost-rebuild.ts); escribe `averageCost`
//      si cambia;
//   3. tras cada página guarda processed/changed/results/cursor en una
//      transacción que relee el trabajo: si alguien lo puso en 'cancelled',
//      para ahí y no pisa el estado;
//   4. termina en done / error / cancelled con processedAt.
//
// Tope de tiempo: 9 min por invocación (máximo de un trigger de Firestore). Sin
// Cloud Tasks en este repo, al pasar TIME_BUDGET_MS el trabajo se deja en
// 'pending' con su `cursor`: esa escritura (running → pending) vuelve a
// disparar este trigger, que sigue donde quedó, en el MISMO documento (la
// pantalla no cambia de trabajo). Como máximo MAX_RUNS tramos.

const PAGE_SIZE = 25;
const KARDEX_PAGE = 500;
/** Más movimientos que esto: el principio del kardex quedaría fuera; no se escribe. */
const MAX_MOVES = 20000;
const MAX_RESULTS = 300;
const TIME_BUDGET_MS = 7.5 * 60 * 1000;
const MAX_RUNS = 40;

interface JobResult { productId: string; sku: string; name: string; before: number; after: number; note?: string; }

type Company = admin.firestore.DocumentReference;

/** Una página de ids del alcance, a partir de `cursor` (exclusivo). */
async function nextPage(company: Company, scope: CostRecalcJobInput, cursor: string | null):
  Promise<admin.firestore.DocumentSnapshot[]> {
  const products = company.collection('products');
  if (scope.scope === 'products') {
    const ids = scope.productIds!;
    const start = cursor ? ids.indexOf(cursor) + 1 : 0;
    const slice = ids.slice(start, start + PAGE_SIZE);
    return slice.length ? company.firestore.getAll(...slice.map((id) => products.doc(id))) : [];
  }
  let q: admin.firestore.Query = products;
  if (scope.scope === 'family') q = q.where('familyId', '==', scope.familyId);
  q = q.orderBy(admin.firestore.FieldPath.documentId()).limit(PAGE_SIZE);
  if (cursor) q = q.startAfter(cursor);
  return (await q.get()).docs;
}

async function countScope(company: Company, scope: CostRecalcJobInput): Promise<number> {
  if (scope.scope === 'products') return scope.productIds!.length;
  let q: admin.firestore.Query = company.collection('products');
  if (scope.scope === 'family') q = q.where('familyId', '==', scope.familyId);
  return (await q.count().get()).data().count;
}

/** El kardex del artículo, del más viejo al más nuevo, con tope. */
async function readKardex(company: Company, productId: string) {
  const moves: ReturnType<typeof moveFromMap>[] = [];
  let after: admin.firestore.QueryDocumentSnapshot | undefined;
  let truncated = false;
  for (;;) {
    let q = company.collection('stock-movements')
      .where('productId', '==', productId)
      .orderBy('createdAt', 'desc')
      .limit(KARDEX_PAGE);
    if (after) q = q.startAfter(after);
    const snap = await q.get();
    for (const d of snap.docs) moves.push(moveFromMap(d.data()));
    if (snap.docs.length < KARDEX_PAGE) break;
    if (moves.length >= MAX_MOVES) { truncated = true; break; }
    after = snap.docs[snap.docs.length - 1];
  }
  return { moves: moves.reverse(), truncated };
}

/** Recalcula un artículo; escribe si cambia. Devuelve el resultado si hay algo que contar. */
async function recalcProduct(
  company: Company, snap: admin.firestore.DocumentSnapshot, jobId: string,
): Promise<{ changed: boolean; result?: JobResult }> {
  if (!snap.exists) return { changed: false };
  const p = snap.data() as Record<string, any>;
  if (skipsKardex(p)) return { changed: false };
  const { moves, truncated } = await readKardex(company, snap.id);
  const r = rebuildAverageCost(moves);
  const before = Number(p.averageCost ?? 0) || 0;
  const base = { productId: snap.id, sku: String(p.sku ?? ''), name: String(p.name ?? '') };
  if (truncated) {
    return { changed: false, result: { ...base, before, after: before, note: `Más de ${MAX_MOVES} movimientos: no se recalculó.` } };
  }
  if (!shouldApplyAverage(r, before, false)) return { changed: false };
  const now = admin.firestore.FieldValue.serverTimestamp();
  await snap.ref.update({ averageCost: r.averageCost, costRecalculatedAt: now, costRecalcJobId: jobId, updatedAt: now });
  return { changed: true, result: { ...base, before, after: r.averageCost } };
}

export const runCostRecalcJob = onDocumentWritten(
  { document: 'companies/{companyId}/cost-recalc-jobs/{jobId}', timeoutSeconds: 540, memory: '512MiB' },
  async (event) => {
    const before = event.data?.before.exists ? event.data.before.data() : undefined;
    const after = event.data?.after.exists ? event.data.after.data() : undefined;
    // Nuevo en pending, o un tramo que dejó el trabajo en pending para seguir.
    if (!after || after.status !== 'pending' || before?.status === 'pending') return;

    const { companyId, jobId } = event.params;
    const db = admin.firestore();
    const company = db.doc(`companies/${companyId}`);
    const jobRef = company.collection('cost-recalc-jobs').doc(jobId);
    const started = Date.now();

    // 1. Claim.
    const claimed = await db.runTransaction(async (tx) => {
      const j = await tx.get(jobRef);
      if (!j.exists || j.get('status') !== 'pending') return null;
      const runs = Number(j.get('runs') ?? 0) + 1;
      tx.update(jobRef, {
        status: 'running',
        runs,
        ...(j.get('startedAt') ? {} : { startedAt: admin.firestore.FieldValue.serverTimestamp() }),
      });
      return { data: j.data() as Record<string, any>, runs };
    });
    if (!claimed) return;

    // El final no pisa una cancelación que llegue en el último momento.
    const finish = (fields: Record<string, unknown>) => db.runTransaction(async (tx) => {
      const j = await tx.get(jobRef);
      const { status, ...rest } = fields;
      tx.update(jobRef, {
        ...(j.get('status') === 'cancelled' ? rest : fields),
        processedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    });

    try {
      const job = claimed.data;
      const scope = readJobScope(job);
      if (typeof scope === 'string') { await finish({ status: 'error', error: scope }); return; }
      if (claimed.runs > MAX_RUNS) {
        await finish({ status: 'error', error: 'El recálculo tardó demasiado: se detuvo. Prueba por categoría.' });
        return;
      }

      let processed = Number(job.processed ?? 0);
      let changed = Number(job.changed ?? 0);
      const results: JobResult[] = Array.isArray(job.results) ? job.results : [];
      let resultsTruncated = job.resultsTruncated === true;
      let cursor: string | null = typeof job.cursor === 'string' ? job.cursor : null;

      if (typeof job.total !== 'number') await jobRef.update({ total: await countScope(company, scope) });

      for (;;) {
        const page = await nextPage(company, scope, cursor);
        if (page.length === 0) {
          await finish({ status: 'done', processed, changed, results, resultsTruncated, cursor: admin.firestore.FieldValue.delete() });
          logger.info('[runCostRecalcJob] Terminado', { companyId, jobId, processed, changed });
          return;
        }
        for (let i = 0; i < page.length; i += 5) {
          const outs = await Promise.all(page.slice(i, i + 5).map((s) => recalcProduct(company, s, jobId)));
          for (const o of outs) {
            if (o.changed) changed++;
            if (o.result) {
              if (results.length < MAX_RESULTS) results.push(o.result);
              else resultsTruncated = true;
            }
          }
        }
        processed += page.length;
        cursor = page[page.length - 1].id;

        // 3. Progreso, releyendo por si lo cancelaron.
        const outOfTime = Date.now() - started > TIME_BUDGET_MS;
        const state = await db.runTransaction(async (tx) => {
          const j = await tx.get(jobRef);
          const progress = { processed, changed, results, resultsTruncated, cursor };
          if (j.get('status') === 'cancelled') {
            tx.update(jobRef, { ...progress, processedAt: admin.firestore.FieldValue.serverTimestamp() });
            return 'cancelled';
          }
          // Sin tiempo: queda en pending y el trigger sigue en otra invocación.
          tx.update(jobRef, { ...progress, ...(outOfTime ? { status: 'pending' } : {}) });
          return outOfTime ? 'continue' : 'running';
        });
        if (state === 'cancelled') {
          logger.info('[runCostRecalcJob] Cancelado', { companyId, jobId, processed });
          return;
        }
        if (state === 'continue') {
          logger.info('[runCostRecalcJob] Sigue en otro tramo', { companyId, jobId, processed, run: claimed.runs });
          return;
        }
      }
    } catch (err) {
      logger.error('[runCostRecalcJob] Error', { companyId, jobId, err });
      await finish({ status: 'error', error: 'No se pudo terminar el recálculo. Inténtalo de nuevo.' })
        .catch(() => undefined);
    }
  },
);
