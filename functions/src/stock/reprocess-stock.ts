import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { requireCompanyRole } from '../utils/callable-auth';
import { processInvoiceStock, readDefaultWarehouse } from './invoice-stock-core';
import { processPurchaseStock } from './purchase-stock-core';

/**
 * reprocessStock — vuelve a mover el stock de facturas/compras que quedaron
 * con `stockError` (p. ej. por el fallo «Firestore transactions require all
 * reads to be executed before all writes» de antes del 2026-12-23).
 *
 * Entrada: { companyId, kind: 'invoice' | 'purchase', docId?, dryRun? = true }
 *   · Con docId: solo ese documento.
 *   · Sin docId: los de la empresa con `stockError` (máx. 200).
 *   · dryRun (por defecto true): solo lista lo que reprocesaría.
 * Salida: { dryRun, results: [{ docId, number, status, reason?, movementsWritten? , error? }] }
 *
 * Solo admin/accountant de la empresa (o super_admin). Usa la misma lógica
 * idempotente que los disparadores: si el documento ya tiene
 * stockProcessed=true no hace nada.
 *
 * Ojo: en compras, poner stockProcessed=true dispara también el asiento de la
 * compra (generate-journal-entry-from-purchase), que no se generó cuando falló.
 *
 * NO exportado en index.ts todavía: hay que añadir
 *   export { reprocessStock } from './stock/reprocess-stock';
 */
const MAX_DOCS = 200;

export const reprocessStock = onCall(async (request) => {
  const { companyId, kind, docId, dryRun } = (request.data ?? {}) as {
    companyId?: string; kind?: string; docId?: string; dryRun?: boolean;
  };
  if (!companyId || typeof companyId !== 'string') throw new HttpsError('invalid-argument', 'companyId es requerido.');
  if (kind !== 'invoice' && kind !== 'purchase') throw new HttpsError('invalid-argument', "kind debe ser 'invoice' o 'purchase'.");
  if (docId !== undefined && (typeof docId !== 'string' || !docId)) throw new HttpsError('invalid-argument', 'docId no es válido.');
  requireCompanyRole(request, companyId, ['admin', 'accountant']);

  const isDry = dryRun !== false;
  const db = admin.firestore();
  const col = db.collection(`companies/${companyId}/${kind === 'invoice' ? 'invoices' : 'purchases'}`);

  const snaps = docId
    ? [await col.doc(docId).get()].filter(s => s.exists)
    : (await col.where('stockError', '!=', null).limit(MAX_DOCS).get()).docs;

  const okStatus = kind === 'invoice' ? ['issued'] : ['received', 'paid'];
  const defaultWarehouseCode = kind === 'invoice' ? await readDefaultWarehouse(db, companyId) : undefined;
  const fallbackUserId = request.auth?.uid;
  const results: Record<string, unknown>[] = [];

  for (const s of snaps) {
    const d = s.data() ?? {};
    const base = { docId: s.id, number: d['fullNumber'] ?? d['number'] ?? null, stockError: d['stockError'] ?? null };
    if (d['stockProcessed'] === true) { results.push({ ...base, status: 'skipped', reason: 'already_processed' }); continue; }
    if (!okStatus.includes(d['status'])) { results.push({ ...base, status: 'skipped', reason: `status_${d['status']}` }); continue; }
    if (isDry) { results.push({ ...base, status: 'would_process' }); continue; }
    try {
      const r = kind === 'invoice'
        ? await processInvoiceStock(db, companyId, s.id, 'issue', { defaultWarehouseCode, fallbackUserId })
        : await processPurchaseStock(db, companyId, s.id, { fallbackUserId });
      results.push({ ...base, ...r });
    } catch (err) {
      logger.error('[reprocessStock] Error reprocesando.', { companyId, kind, docId: s.id, err });
      // Mensaje genérico al cliente; el detalle queda en el log.
      results.push({ ...base, status: 'error', error: 'No se pudo mover el stock de este documento.' });
    }
  }

  logger.info('[reprocessStock] Terminado.', { companyId, kind, dryRun: isDry, count: results.length });
  return { dryRun: isDry, results };
});
