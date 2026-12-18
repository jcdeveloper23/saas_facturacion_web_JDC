import { ecuadorYearOf } from '../advances/advance-logic';
import { PAID_BY_CASH_VOUCHER, SRI_PAYMENT_METHOD_CODES } from '../cash-vouchers/cash-voucher-logic';
import { cashVouchersAppliedCents } from '../utils/applied-acc';

// ─── Quitar el cobro de una factura o el pago de una compra (2026-12-14) ──────
//
// Pedido del usuario: en la factura emitida, la «Forma de pago» se modifica
// como en su sistema anterior: se quita el cobro, se guarda y la factura vuelve
// a Cuentas por cobrar. La forma de pago del XML autorizado no cambia (el SRI
// no lo permite): lo que se quita es el cobro y su asiento.
//
// Lo mismo en compras (2026-12-18): se quita el pago y vuelve a Cuentas por
// pagar ('received'). Ahí la forma de pago es un dato de la compra (va al ATS,
// no a un XML nuestro), así que se puede cambiar al quitar el pago.
//
// Solo el pago directo («Cobrar»/«Marcar pagada», cobrar al emitir, compra en
// efectivo al recibir). Lo hecho con recibo de caja o comprobante de egreso se
// deshace anulando el comprobante; lo saldado con anticipos, quitando el cruce.

export type RemovableKind = 'invoice' | 'purchase';

/** Por qué no se puede quitar el cobro o pago de este documento, o null. */
export function removePaymentProblem(doc: Record<string, any> | undefined, kind: RemovableKind = 'invoice'): string | null {
  const isInvoice = kind === 'invoice';
  if (!doc) return isInvoice ? 'La factura ya no existe.' : 'La compra ya no existe.';
  if (isInvoice && (doc.isCreditNote === true || doc.documentType === 'creditNote')) {
    return 'Es una nota de crédito: no tiene cobro.';
  }
  if (doc.isVoid === true || ['void', 'cancelled'].includes(doc.status)) {
    return isInvoice ? 'La factura está anulada.' : 'La compra está anulada.';
  }
  if (doc.isPaid !== true && doc.status !== 'paid') return isInvoice ? 'La factura no está cobrada.' : 'La compra no está pagada.';
  if (doc.paidBy === PAID_BY_CASH_VOUCHER || cashVouchersAppliedCents(doc) > 0) {
    return isInvoice
      ? 'La factura se cobró con recibos de caja: anula el recibo para quitar el cobro.'
      : 'La compra se pagó con comprobantes de egreso: anula el comprobante para quitar el pago.';
  }
  if (doc.paidBy === 'advances') {
    return isInvoice ? 'Se saldó con anticipos: quita la aplicación del anticipo.' : 'Se saldó con anticipos: quita el cruce del anticipo.';
  }
  return null;
}

/**
 * Los campos del documento sin el cobro o pago. Una factura con «Marcar
 * pagada» vuelve de 'paid' a 'issued' (la cobrada al emitir nunca dejó
 * 'issued'); una compra vuelve a 'received'.
 */
export function unpaidPatch(doc: Record<string, any>, kind: RemovableKind = 'invoice'): Record<string, unknown> {
  const back = kind === 'invoice' ? 'issued' : 'received';
  return {
    isPaid: false,
    ...(doc.status === 'paid' ? { status: back } : {}),
    paidAt: null,
    paidBy: null,
    paymentBankAccountId: null,
    paymentEntryId: null,
    paymentReference: null,
    paymentNotes: null,
  };
}

/** El código de forma de pago del SRI pedido, '' si no se pidió, o null si no vale. */
export function readPaymentMethodCode(v: unknown): string | null {
  const code = typeof v === 'string' ? v.trim() : '';
  if (!code) return '';
  return (SRI_PAYMENT_METHOD_CODES as readonly string[]).includes(code) ? code : null;
}

/** La fecha de la reversa: hoy, o el 31 de diciembre si el asiento es de un año anterior aún abierto. */
export function reversalDateFor(periodYear: number, now: Date = new Date()): Date {
  return ecuadorYearOf(now) === periodYear ? now : new Date(Date.UTC(periodYear, 11, 31, 17));
}
