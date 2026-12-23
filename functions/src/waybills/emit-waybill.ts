// ─── emitWaybill: numerar y emitir una guía de remisión (codDoc 06) ──────────
//
// 2026-12-23. Conectate guarda la guía en borrador (`status: 'draft'`, sin
// número) en `companies/{cid}/waybills/{id}`. Esta callable la valida contra
// el XSD 1.1.0, comprueba el plan y el punto de emisión, y en una transacción
// la numera (`counters/waybills`, clave `{estab}_{pto}_{año Ecuador}`) y la
// pasa a `issued`. Eso dispara `onWaybillEmit` (XML, firma, SRI, RIDE, correo).
//
// Rechaza ANTES de numerar: un número gastado en algo que el SRI no recibe deja
// un hueco en la serie.
//
// Ojo con los códigos de error: Conectate lee `not-found` y `unimplemented`
// como «FacturaEc todavía no tiene la emisión de guías» (waybills_service.dart).
// Por eso una guía o empresa que no existe responde `failed-precondition`.
//
// Entrada: { companyId, waybillId }. Salida: { waybillId, fullNumber }.

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { resolveCallerEmissionPoint } from '../invoices/create-and-emit-invoice';
import {
  canIssueWaybill,
  ecuadorYear,
  usagePeriod,
  waybillCounterKey,
  waybillFullNumber,
  waybillPlanProblem,
  waybillProblem,
} from './waybill-logic';

export const emitWaybill = onCall({ timeoutSeconds: 60 }, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Debe estar autenticado.');
  const data = (request.data ?? {}) as { companyId?: unknown; waybillId?: unknown };
  const companyId = typeof data.companyId === 'string' ? data.companyId.trim() : '';
  const waybillId = typeof data.waybillId === 'string' ? data.waybillId.trim() : '';
  if (!companyId) throw new HttpsError('invalid-argument', 'companyId es requerido.');
  if (!waybillId || waybillId.includes('/')) throw new HttpsError('invalid-argument', 'waybillId es requerido.');

  // ── 1. Quién llama: la empresa y el rol salen del token, nunca del body ────
  const callerCompanyId = request.auth.token['companyId'] as string | undefined;
  const callerRole = request.auth.token['role'] as string | undefined;
  if (callerRole !== 'super_admin' && callerCompanyId !== companyId) {
    throw new HttpsError('permission-denied', 'No tiene permisos para operar en esta empresa.');
  }
  if (!canIssueWaybill(callerRole)) {
    throw new HttpsError('permission-denied', 'Tu rol no puede emitir guías de remisión.');
  }
  const uid = request.auth.uid;

  const db = admin.firestore();
  const ref = db.doc(`companies/${companyId}/waybills/${waybillId}`);

  // ── 2. La guía y la empresa ────────────────────────────────────────────────
  const [snap, companySnap] = await Promise.all([ref.get(), db.doc(`companies/${companyId}`).get()]);
  if (!snap.exists) throw new HttpsError('failed-precondition', 'La guía de remisión ya no existe.');
  if (!companySnap.exists) throw new HttpsError('failed-precondition', 'Empresa no encontrada.');
  const draft = snap.data() as Record<string, any>;
  if (draft['status'] !== 'draft' || draft['isVoid'] === true) {
    throw new HttpsError('failed-precondition', 'La guía ya fue emitida o anulada.');
  }
  const company = companySnap.data() as Record<string, any>;
  const sri = company['sri'] ?? {};
  if (!sri.ruc) throw new HttpsError('failed-precondition', 'La empresa no tiene RUC en su configuración SRI.');

  const issueDate = new Date();
  const problem = waybillProblem(draft, issueDate);
  if (problem) throw new HttpsError('invalid-argument', problem);

  // ── 3. El plan: remissionsPerMonth (y el total de comprobantes) ────────────
  const usageSnap = await db.doc(`companies/${companyId}/usage/${usagePeriod(issueDate)}`).get();
  const planProblem = waybillPlanProblem(company['planLimits'], usageSnap.data());
  if (planProblem) throw new HttpsError('resource-exhausted', planProblem);

  // ── 4. Punto de emisión: el de la guía, y tiene que estar entre los suyos ──
  const { establishment, emissionPoint } = await resolveCallerEmissionPoint({
    db, companyId, uid, role: callerRole,
    requested: { establishment: draft['seriesEstablishment'], emissionPoint: draft['seriesEmissionPoint'] },
    companySri: { establishment: sri.establishment, emissionPoint: sri.emissionPoint },
  });

  // ── 5. Numerar y emitir, juntos ────────────────────────────────────────────
  const year = ecuadorYear(issueDate);
  const counterRef = db.doc(`companies/${companyId}/counters/waybills`);
  const counterKey = waybillCounterKey(establishment, emissionPoint, year);
  const now = admin.firestore.Timestamp.fromDate(issueDate);
  let fullNumber = '';

  await db.runTransaction(async (tx) => {
    const [fresh, counter] = await Promise.all([tx.get(ref), tx.get(counterRef)]);
    const d = fresh.data() as Record<string, any> | undefined;
    if (!fresh.exists || !d) throw new HttpsError('failed-precondition', 'La guía de remisión ya no existe.');
    if (d['status'] !== 'draft' || d['isVoid'] === true) {
      throw new HttpsError('failed-precondition', 'La guía ya fue emitida o anulada.');
    }
    // Se revalida sobre el dato fresco: alguien pudo editar el borrador.
    const again = waybillProblem(d, issueDate);
    if (again) throw new HttpsError('invalid-argument', again);
    if (`${d['seriesEstablishment']}` !== establishment || `${d['seriesEmissionPoint']}` !== emissionPoint) {
      throw new HttpsError('aborted', 'La guía cambió de punto de emisión mientras se emitía. Vuelve a intentarlo.');
    }

    const sequential = ((counter.data()?.[counterKey] as number) ?? 0) + 1;
    fullNumber = waybillFullNumber(establishment, emissionPoint, sequential);
    tx.set(counterRef, { [counterKey]: sequential }, { merge: true });
    tx.update(ref, {
      number: sequential,
      fullNumber,
      seriesCode: `${establishment}-${emissionPoint}`,
      seriesEstablishment: establishment,
      seriesEmissionPoint: emissionPoint,
      date: now,
      // Texto, como lo guarda y lo consulta Conectate (`fiscalYear == '2026'`).
      fiscalYear: String(year),
      // 'issued' + sin sriStatus dispara onWaybillEmit.
      status: 'issued',
      sriStatus: admin.firestore.FieldValue.delete(),
      sriError: admin.firestore.FieldValue.delete(),
      issuedBy: uid,
      issuedAt: now,
      updatedBy: uid,
      updatedAt: now,
    });
  });

  console.log('[emitWaybill] Emitida:', { companyId, waybillId, fullNumber });
  return { waybillId, fullNumber };
});
