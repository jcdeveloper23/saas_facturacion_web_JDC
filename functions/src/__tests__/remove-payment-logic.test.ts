import { removePaymentProblem, reversalDateFor, unpaidPatch } from '../accounting/payments/remove-payment-logic';

describe('quitar el cobro de una factura', () => {
  it('solo el cobro directo de una factura viva', () => {
    expect(removePaymentProblem(undefined)).toMatch(/no existe/);
    expect(removePaymentProblem({ isCreditNote: true, isPaid: true })).toMatch(/nota de crédito/);
    expect(removePaymentProblem({ isPaid: true, isVoid: true })).toMatch(/anulada/);
    expect(removePaymentProblem({ isPaid: false, status: 'issued' })).toMatch(/no está cobrada/);
    expect(removePaymentProblem({ isPaid: true, paidBy: 'cashVoucher' })).toMatch(/recibo/);
    expect(removePaymentProblem({ isPaid: true, cashVouchersApplied: { cents: 500, count: 1 } })).toMatch(/recibo/);
    expect(removePaymentProblem({ isPaid: true, paidBy: 'advances' })).toMatch(/anticipos/);
    expect(removePaymentProblem({ isPaid: true, status: 'paid' })).toBeNull();
    expect(removePaymentProblem({ isPaid: true, status: 'issued' })).toBeNull();
    expect(removePaymentProblem({ isPaid: false, status: 'paid' })).toBeNull();
  });

  it('la deja por cobrar: «Marcar pagada» vuelve a issued, cobrar al emitir no cambia el estado', () => {
    const paid = unpaidPatch({ status: 'paid', isPaid: true });
    expect(paid).toMatchObject({ isPaid: false, status: 'issued', paidAt: null, paymentEntryId: null, paymentBankAccountId: null });
    const atIssue = unpaidPatch({ status: 'issued', isPaid: true });
    expect(atIssue.isPaid).toBe(false);
    expect('status' in atIssue).toBe(false);
  });

  it('la reversa va hoy, o al 31 de diciembre si el asiento es de un año anterior', () => {
    const now = new Date(Date.UTC(2026, 11, 14, 15));
    expect(reversalDateFor(2026, now)).toBe(now);
    expect(reversalDateFor(2025, now).toISOString()).toBe('2025-12-31T17:00:00.000Z');
  });
});

import { directPaymentEntryId } from '../accounting/payments/void-invoice-payment';

describe('al anular una factura cobrada (2026-12-14)', () => {
  it('reversa solo el cobro directo', () => {
    expect(directPaymentEntryId({ isPaid: true, paymentEntryId: 'e1' })).toBe('e1');
    expect(directPaymentEntryId({ isPaid: true, paidBy: 'cashVoucher', paymentEntryId: 'v1' })).toBe('');
    expect(directPaymentEntryId({ isPaid: true, paidBy: 'advances', paymentEntryId: 'a1' })).toBe('');
    expect(directPaymentEntryId({ isCreditNote: true, paymentEntryId: 'e1' })).toBe('');
    expect(directPaymentEntryId({ isPaid: false })).toBe('');
    expect(directPaymentEntryId({ paymentEntryId: 'x/y' })).toBe('');
  });
});

import { readPaymentMethodCode } from '../accounting/payments/remove-payment-logic';

describe('quitar el pago de una compra (2026-12-18)', () => {
  it('mismos límites que en facturas', () => {
    expect(removePaymentProblem(undefined, 'purchase')).toMatch(/compra ya no existe/);
    expect(removePaymentProblem({ status: 'cancelled', isPaid: true }, 'purchase')).toMatch(/compra está anulada/);
    expect(removePaymentProblem({ status: 'received', isPaid: false }, 'purchase')).toMatch(/no está pagada/);
    expect(removePaymentProblem({ isPaid: true, paidBy: 'cashVoucher' }, 'purchase')).toMatch(/comprobante/);
    expect(removePaymentProblem({ isPaid: true, paidBy: 'advances' }, 'purchase')).toMatch(/cruce/);
    expect(removePaymentProblem({ isPaid: true, status: 'paid' }, 'purchase')).toBeNull();
  });

  it('vuelve a received, sin pago', () => {
    expect(unpaidPatch({ status: 'paid', isPaid: true }, 'purchase'))
      .toMatchObject({ isPaid: false, status: 'received', paymentEntryId: null, paymentBankAccountId: null });
  });

  it('la forma de pago nueva tiene que ser del SRI', () => {
    expect(readPaymentMethodCode(undefined)).toBe('');
    expect(readPaymentMethodCode('20')).toBe('20');
    expect(readPaymentMethodCode('99')).toBeNull();
  });
});
