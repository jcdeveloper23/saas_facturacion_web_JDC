/**
 * delete-cancelled-purchase.test.ts — «Eliminar» una compra cancelada
 * (2026-11-26): cuándo se borra la compra y cuándo sus asientos.
 */
jest.mock('firebase-admin', () => ({ firestore: Object.assign(() => ({}), { FieldValue: {}, Timestamp: {} }) }));
import { deletePurchaseBlocker, entriesBlocker, EntryFacts } from '../accounting/delete-cancelled-purchase';

const cancelada = { status: 'cancelled', stockMovements: 0 };
const e = (id: string, extra: Partial<EntryFacts> = {}): EntryFacts =>
  ({ id, status: 'posted', reconciled: false, periodClosed: false, ...extra });

describe('deletePurchaseBlocker', () => {
  it('una cancelada sin pago, retención ni inventario se elimina', () => {
    expect(deletePurchaseBlocker(cancelada)).toBeNull();
    expect(deletePurchaseBlocker({ ...cancelada, advancesApplied: { cents: 0 }, paymentEntryId: null })).toBeNull();
  });
  it('solo las canceladas', () => {
    for (const status of ['draft', 'sent', 'received', 'paid']) {
      expect(deletePurchaseBlocker({ ...cancelada, status })).not.toBeNull();
    }
  });
  it('no si movió algo más que su asiento', () => {
    expect(deletePurchaseBlocker({ ...cancelada, issuedByCompany: true })).toMatch(/liquidación/);
    expect(deletePurchaseBlocker({ ...cancelada, isPaid: true })).toMatch(/pago/);
    expect(deletePurchaseBlocker({ ...cancelada, paymentEntryId: 'p1' })).toMatch(/pago/);
    expect(deletePurchaseBlocker({ ...cancelada, retentionId: 'r1' })).toMatch(/retención/);
    expect(deletePurchaseBlocker({ ...cancelada, advancesApplied: { cents: 500 } })).toMatch(/anticipos/);
    expect(deletePurchaseBlocker({ ...cancelada, cashVouchersApplied: 100 })).toMatch(/comprobantes/);
    expect(deletePurchaseBlocker({ ...cancelada, stockMovements: 1 })).toMatch(/inventario/);
  });
});

describe('entriesBlocker', () => {
  it('sin asientos (cancelada en borrador): se elimina', () => {
    expect(entriesBlocker([])).toBeNull();
  });
  it('asiento cancelado con su reversa: se eliminan los dos', () => {
    expect(entriesBlocker([e('a', { status: 'cancelled', reversalEntryId: 'b' }), e('b', { reversalOf: 'a' })])).toBeNull();
  });
  it('con un «Rehacer asiento» antes de anular: los cuatro se anulan entre sí', () => {
    expect(entriesBlocker([
      e('a', { status: 'cancelled', reversalEntryId: 'b' }), e('b', { reversalOf: 'a' }),
      e('c', { status: 'cancelled', reversalEntryId: 'd' }), e('d', { reversalOf: 'c' }),
    ])).toBeNull();
  });
  it('un asiento vigente: no (borrarlo cambiaría los saldos)', () => {
    expect(entriesBlocker([e('a')])).toMatch(/vigente/);
    expect(entriesBlocker([e('a', { status: 'cancelled', reversalEntryId: 'zz' })])).toMatch(/vigente/);
  });
  it('una reversa sin su original: no', () => {
    expect(entriesBlocker([e('b', { reversalOf: 'a' })])).toMatch(/original/);
  });
  it('conciliado o en ejercicio cerrado: no', () => {
    const par = (x: Partial<EntryFacts>) => [e('a', { status: 'cancelled', reversalEntryId: 'b', ...x }), e('b', { reversalOf: 'a' })];
    expect(entriesBlocker(par({ reconciled: true }))).toMatch(/conciliado/);
    expect(entriesBlocker(par({ periodClosed: true }))).toMatch(/cerrado/);
  });
});
