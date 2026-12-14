import { onCall } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireCompanyRole } from '../../utils/callable-auth';
import { ROLES, entryDoc, fail, readCompanyId, readId, text } from '../advances/advance-callables';
import { invertLines } from '../advances/advance-logic';
import { closedPeriodReversalError } from '../utils/closed-period';
import { removePaymentProblem, reversalDateFor, unpaidInvoicePatch } from './remove-payment-logic';

// ─── removeInvoicePayment (2026-12-14) ────────────────────────────────────────

/**
 * Quita el cobro directo de una factura: reversa su asiento de cobro (Debe
 * banco / Haber CxC) y la deja por cobrar, en UNA transacción. No se quita con
 * el asiento conciliado con el banco ni en un ejercicio cerrado. Ver
 * remove-payment-logic.ts.
 *
 * Entrada: {companyId, invoiceId, reason?}. Devuelve {ok: true, reversalEntryId}.
 */
export const removeInvoicePayment = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  const db = admin.firestore();
  const uid = request.auth?.uid ?? 'system';
  const invoiceId = readId(data, 'invoiceId', 'la factura');
  const reason = text(data.reason, 300);

  const company = db.doc(`companies/${companyId}`);
  const invoiceRef = company.collection('invoices').doc(invoiceId);
  const journalCounter = company.collection('counters').doc('journal_entries');

  return db.runTransaction(async (tx) => {
    // ── Lecturas (todas antes de escribir) ──
    const snap = await tx.get(invoiceRef);
    const doc = snap.exists ? snap.data() as Record<string, any> : undefined;
    const problem = removePaymentProblem(doc);
    if (problem) fail(problem);

    const entryId = typeof doc!.paymentEntryId === 'string' ? doc!.paymentEntryId : '';
    const entryRef = entryId && !entryId.includes('/') ? company.collection('journal_entries').doc(entryId) : null;
    const [entrySnap, reconciled] = entryRef
      ? await Promise.all([tx.get(entryRef), tx.get(company.collection('bank_reconciled_entries').doc(entryId))])
      : [null, null];
    if (reconciled?.exists) fail('El cobro está conciliado con el banco: primero deshaz la conciliación.');
    const entry = entrySnap?.exists ? entrySnap.data() as Record<string, any> : null;
    const live = !!entry && entry.status !== 'cancelled' && !entry.reversalEntryId;

    const periodId = typeof entry?.periodId === 'string' && !entry.periodId.includes('/') ? entry.periodId : '';
    const periodSnap = live && periodId ? await tx.get(company.collection('accounting_periods').doc(periodId)) : null;
    const closed = closedPeriodReversalError(periodSnap?.exists ? periodSnap.data() as any : null, entry?.periodYear);
    if (live && closed) fail(closed);
    const jc = live ? await tx.get(journalCounter) : null;

    // ── Escrituras ──
    const now = admin.firestore.Timestamp.now();
    const number = String(doc!.fullNumber ?? invoiceId);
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
        description: `[REVERSA] ${entry!.description ?? `Cobro factura ${number}`} — cobro quitado`.slice(0, 600),
        periodId,
        periodYear,
        reference: entry!.reference ?? number,
        referenceId: invoiceId,
        // Líneas nuevas (con su propio id), las del cobro con Debe y Haber cambiados.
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
        cancelledBy: uid,
        cancelReason: `Cobro de la factura ${number} quitado${reason ? `: ${reason}` : ''}`.slice(0, 600),
        updatedAt: now,
      });
      reversalEntryId = revRef.id;
    }

    tx.update(invoiceRef, {
      ...unpaidInvoicePatch(doc!),
      paymentRemovedAt: now,
      paymentRemovedBy: uid,
      paymentRemovedReason: reason,
      paymentRemovedEntryId: reversalEntryId,
      updatedAt: now,
      updatedBy: uid,
    });
    return { ok: true, reversalEntryId };
  });
});
