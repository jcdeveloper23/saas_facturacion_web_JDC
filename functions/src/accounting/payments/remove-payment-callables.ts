import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireCompanyRole } from '../../utils/callable-auth';
import { ROLES, entryDoc, fail, readCompanyId, readId, text } from '../advances/advance-callables';
import { invertLines } from '../advances/advance-logic';
import { closedPeriodReversalError } from '../utils/closed-period';
import {
  RemovableKind, readPaymentMethodCode, removePaymentProblem, reversalDateFor, unpaidPatch,
} from './remove-payment-logic';

// ─── removeInvoicePayment (2026-12-14) y removePurchasePayment (2026-12-18) ───

/**
 * Quita el cobro directo de una factura: reversa su asiento de cobro (Debe
 * banco / Haber CxC) y la deja por cobrar, en UNA transacción.
 *
 * Entrada: {companyId, invoiceId, reason?}. Devuelve {ok: true, reversalEntryId}.
 */
export const removeInvoicePayment = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  return removePayment('invoice', companyId, readId(data, 'invoiceId', 'la factura'), {
    uid: request.auth?.uid ?? 'system',
    reason: text(data.reason, 300),
    paymentMethodCode: '',
  });
});

/**
 * Quita el pago directo de una compra: reversa su asiento de pago (Debe CxP /
 * Haber caja o banco) y la deja por pagar ('received'), en UNA transacción.
 * Con `paymentMethodCode` (Tabla 24 del SRI) cambia también la forma de pago
 * de la compra, que va al ATS.
 *
 * Entrada: {companyId, purchaseId, paymentMethodCode?, reason?}.
 * Devuelve {ok: true, reversalEntryId}.
 */
export const removePurchasePayment = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  const paymentMethodCode = readPaymentMethodCode(data.paymentMethodCode);
  if (paymentMethodCode === null) throw new HttpsError('invalid-argument', 'La forma de pago no es del SRI.');
  return removePayment('purchase', companyId, readId(data, 'purchaseId', 'la compra'), {
    uid: request.auth?.uid ?? 'system',
    reason: text(data.reason, 300),
    paymentMethodCode,
  });
});

/**
 * Lo común: reversa el asiento del pago (si está vivo) y deja el documento sin
 * pago. No se quita con el asiento conciliado con el banco ni en un ejercicio
 * cerrado.
 */
async function removePayment(
  kind: RemovableKind,
  companyId: string,
  docId: string,
  opts: { uid: string; reason: string; paymentMethodCode: string },
): Promise<{ ok: true; reversalEntryId: string | null }> {
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const docRef = company.collection(kind === 'invoice' ? 'invoices' : 'purchases').doc(docId);
  const journalCounter = company.collection('counters').doc('journal_entries');
  const label = kind === 'invoice' ? 'factura' : 'compra';
  const what = kind === 'invoice' ? 'cobro' : 'pago';

  return db.runTransaction(async (tx) => {
    // ── Lecturas (todas antes de escribir) ──
    const snap = await tx.get(docRef);
    const doc = snap.exists ? snap.data() as Record<string, any> : undefined;
    const problem = removePaymentProblem(doc, kind);
    if (problem) fail(problem);

    const entryId = typeof doc!.paymentEntryId === 'string' ? doc!.paymentEntryId : '';
    const entryRef = entryId && !entryId.includes('/') ? company.collection('journal_entries').doc(entryId) : null;
    const [entrySnap, reconciled] = entryRef
      ? await Promise.all([tx.get(entryRef), tx.get(company.collection('bank_reconciled_entries').doc(entryId))])
      : [null, null];
    if (reconciled?.exists) fail(`El ${what} está conciliado con el banco: primero deshaz la conciliación.`);
    const entry = entrySnap?.exists ? entrySnap.data() as Record<string, any> : null;
    const live = !!entry && entry.status !== 'cancelled' && !entry.reversalEntryId;

    const periodId = typeof entry?.periodId === 'string' && !entry.periodId.includes('/') ? entry.periodId : '';
    const periodSnap = live && periodId ? await tx.get(company.collection('accounting_periods').doc(periodId)) : null;
    const closed = closedPeriodReversalError(periodSnap?.exists ? periodSnap.data() as any : null, entry?.periodYear);
    if (live && closed) fail(closed);
    const jc = live ? await tx.get(journalCounter) : null;

    // ── Escrituras ──
    const now = admin.firestore.Timestamp.now();
    const number = String(doc!.fullNumber ?? doc!.number ?? docId);
    let reversalEntryId: string | null = null;
    if (live && entryRef) {
      const periodYear = Number(entry!.periodYear);
      const key = `journal_${periodYear}`;
      const n = ((jc!.data()?.[key] as number) ?? 0) + 1;
      const revRef = company.collection('journal_entries').doc();
      tx.set(journalCounter, { [key]: n }, { merge: true });
      tx.set(revRef, entryDoc({
        number: n,
        date: reversalDateFor(periodYear),
        description: `[REVERSA] ${entry!.description ?? `${what} ${label} ${number}`} — ${what} quitado`.slice(0, 600),
        periodId,
        periodYear,
        reference: entry!.reference ?? number,
        referenceId: docId,
        // Líneas nuevas (con su propio id), las del pago con Debe y Haber cambiados.
        lines: invertLines(((entry!.lines ?? []) as any[]).map((l) => ({
          accountCode: String(l.accountCode ?? ''),
          accountName: String(l.accountName ?? ''),
          debit: Number(l.debit ?? 0),
          credit: Number(l.credit ?? 0),
          description: String(l.description ?? ''),
        }))),
        reversalOf: entryRef.id,
      }));
      tx.update(entryRef, {
        status: 'cancelled',
        reversalEntryId: revRef.id,
        cancelledAt: now,
        cancelledBy: opts.uid,
        cancelReason: `${what[0].toUpperCase()}${what.slice(1)} de la ${label} ${number} quitado${opts.reason ? `: ${opts.reason}` : ''}`.slice(0, 600),
        updatedAt: now,
      });
      reversalEntryId = revRef.id;
    }

    tx.update(docRef, {
      ...unpaidPatch(doc!, kind),
      ...(kind === 'purchase' && opts.paymentMethodCode ? { paymentMethodCode: opts.paymentMethodCode } : {}),
      paymentRemovedAt: now,
      paymentRemovedBy: opts.uid,
      paymentRemovedReason: opts.reason,
      paymentRemovedEntryId: reversalEntryId,
      updatedAt: now,
      updatedBy: opts.uid,
    });
    return { ok: true as const, reversalEntryId };
  });
}
