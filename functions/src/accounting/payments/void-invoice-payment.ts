import * as admin from 'firebase-admin';
import { entryDoc } from '../advances/advance-callables';
import { invertLines } from '../advances/advance-logic';
import { PAID_BY_CASH_VOUCHER } from '../cash-vouchers/cash-voucher-logic';
import { closedPeriodReversalError } from '../utils/closed-period';
import { reversalDateFor } from './remove-payment-logic';

// ─── Al anular una factura cobrada, también se reversa su cobro (2026-12-14) ──
//
// `generateReversalFromInvoice` solo reversaba el asiento de la venta
// (`accountingEntryId`): el del cobro directo (Debe caja/banco / Haber CxC,
// `paymentEntryId`) quedaba vivo y seguía sumando en Caja chica y en el banco.
// Ahora, al anularla, se anula también ese asiento con su reversa. La factura
// no se toca: sigue anulada como está.
//
// Solo el cobro directo: el de un recibo de caja es del recibo (se anula el
// recibo) y lo saldado con anticipos no tiene asiento de cobro propio.

/** El asiento de cobro directo que hay que reversar al anular, o '' si no hay. */
export function directPaymentEntryId(doc: Record<string, any> | undefined): string {
  if (!doc || doc.isCreditNote === true) return '';
  if (doc.paidBy === PAID_BY_CASH_VOUCHER || doc.paidBy === 'advances') return '';
  const id = typeof doc.paymentEntryId === 'string' ? doc.paymentEntryId.trim() : '';
  return id && !id.includes('/') ? id : '';
}

/**
 * Reversa el asiento de cobro de una factura recién anulada. Idempotente: si
 * el asiento ya está anulado o tiene reversa, no hace nada. No reversa con el
 * asiento conciliado con el banco ni en un ejercicio cerrado (lo deja en el log).
 */
export async function reverseVoidedInvoicePayment(
  companyId: string,
  invoiceId: string,
  doc: Record<string, any>,
): Promise<string | null> {
  const entryId = directPaymentEntryId(doc);
  if (!entryId) return null;
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const entryRef = company.collection('journal_entries').doc(entryId);
  const counterRef = company.collection('counters').doc('journal_entries');
  const number = String(doc.fullNumber ?? invoiceId);

  return db.runTransaction(async (tx) => {
    const [entrySnap, reconciled] = await Promise.all([
      tx.get(entryRef), tx.get(company.collection('bank_reconciled_entries').doc(entryId)),
    ]);
    if (!entrySnap.exists) return null;
    const entry = entrySnap.data() as Record<string, any>;
    if (entry.status === 'cancelled' || entry.reversalEntryId) return null;
    if (reconciled.exists) {
      console.error(`[reverseVoidedInvoicePayment] ${number}: el cobro ${entryId} está conciliado; no se reversa.`);
      return null;
    }
    const periodId = typeof entry.periodId === 'string' && !entry.periodId.includes('/') ? entry.periodId : '';
    const period = periodId ? await tx.get(company.collection('accounting_periods').doc(periodId)) : null;
    const closed = closedPeriodReversalError(period?.exists ? period.data() as any : null, entry.periodYear);
    if (closed) {
      console.error(`[reverseVoidedInvoicePayment] ${number}: ${closed}`);
      return null;
    }
    const counter = await tx.get(counterRef);

    const periodYear = Number(entry.periodYear);
    const key = `journal_${periodYear}`;
    const n = ((counter.data()?.[key] as number) ?? 0) + 1;
    const now = admin.firestore.Timestamp.now();
    const revRef = company.collection('journal_entries').doc();
    tx.set(counterRef, { [key]: n }, { merge: true });
    tx.set(revRef, entryDoc({
      number: n,
      date: reversalDateFor(periodYear),
      description: `[REVERSA] ${entry.description ?? `Cobro factura ${number}`} — Anulación ${number}`.slice(0, 600),
      periodId,
      periodYear,
      reference: entry.reference ?? number,
      referenceId: invoiceId,
      lines: invertLines(((entry.lines ?? []) as any[]).map((l) => ({
        accountCode: String(l.accountCode ?? ''),
        accountName: String(l.accountName ?? ''),
        debit: Number(l.debit ?? 0),
        credit: Number(l.credit ?? 0),
        description: String(l.description ?? ''),
      }))),
      reversalOf: entryId,
    }));
    tx.update(entryRef, {
      status: 'cancelled',
      reversalEntryId: revRef.id,
      cancelledAt: now,
      cancelledBy: 'system',
      cancelReason: `Factura anulada: ${number}`,
      updatedAt: now,
    });
    return revRef.id;
  });
}
