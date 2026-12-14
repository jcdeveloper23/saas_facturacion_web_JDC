import { ecuadorYearOf } from '../advances/advance-logic';
import { PAID_BY_CASH_VOUCHER } from '../cash-vouchers/cash-voucher-logic';
import { cashVouchersAppliedCents } from '../utils/applied-acc';

// ─── Quitar el cobro de una factura (2026-12-14) ──────────────────────────────
//
// Pedido del usuario: en la factura emitida, la «Forma de pago» se modifica
// como en su sistema anterior: se quita el cobro, se guarda y la factura vuelve
// a Cuentas por cobrar. La forma de pago del XML autorizado no cambia (el SRI
// no lo permite): lo que se quita es el cobro y su asiento.
//
// Solo el cobro directo («Cobrar» por el saldo exacto, «Marcar pagada» o
// cobrar al emitir). Lo cobrado con recibo de caja se deshace anulando el
// recibo; lo saldado con anticipos, quitando la aplicación.

/** Por qué no se puede quitar el cobro de esta factura, o null. */
export function removePaymentProblem(doc: Record<string, any> | undefined): string | null {
  if (!doc) return 'La factura ya no existe.';
  if (doc.isCreditNote === true || doc.documentType === 'creditNote') return 'Es una nota de crédito: no tiene cobro.';
  if (doc.isVoid === true || ['void', 'cancelled'].includes(doc.status)) return 'La factura está anulada.';
  if (doc.isPaid !== true && doc.status !== 'paid') return 'La factura no está cobrada.';
  if (doc.paidBy === PAID_BY_CASH_VOUCHER || cashVouchersAppliedCents(doc) > 0) {
    return 'La factura se cobró con recibos de caja: anula el recibo para quitar el cobro.';
  }
  if (doc.paidBy === 'advances') return 'Se saldó con anticipos: quita la aplicación del anticipo.';
  return null;
}

/**
 * Los campos de la factura sin el cobro. Una cobrada con «Marcar pagada» vuelve
 * de 'paid' a 'issued'; la cobrada al emitir nunca dejó 'issued'.
 */
export function unpaidInvoicePatch(doc: Record<string, any>): Record<string, unknown> {
  return {
    isPaid: false,
    ...(doc.status === 'paid' ? { status: 'issued' } : {}),
    paidAt: null,
    paidBy: null,
    paymentBankAccountId: null,
    paymentEntryId: null,
    paymentReference: null,
    paymentNotes: null,
  };
}

/** La fecha de la reversa: hoy, o el 31 de diciembre si el asiento es de un año anterior aún abierto. */
export function reversalDateFor(periodYear: number, now: Date = new Date()): Date {
  return ecuadorYearOf(now) === periodYear ? now : new Date(Date.UTC(periodYear, 11, 31, 17));
}
