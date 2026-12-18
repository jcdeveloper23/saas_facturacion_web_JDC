import { applyLineAccounts, lineAccountsProblem, readLineAccountChanges } from '../accounting/purchase-line-accounts';

const products = new Map([['inv', { trackStock: true, type: 'product' }], ['srv', { type: 'service' }]]);
const names = new Map([['5.1.02.001', 'Honorarios'], ['5.1.02.002', 'Software']]);

describe('cuenta de gasto de las líneas de una compra recibida (2026-12-18)', () => {
  it('solo recibidas o pagadas, vivas', () => {
    expect(lineAccountsProblem(undefined)).toMatch(/no existe/);
    expect(lineAccountsProblem({ status: 'cancelled' })).toMatch(/anulada/);
    expect(lineAccountsProblem({ status: 'draft' })).toMatch(/no está recibida/);
    expect(lineAccountsProblem({ status: 'received', stockProcessed: true })).toBeNull();
    expect(lineAccountsProblem({ status: 'paid', stockProcessed: true })).toBeNull();
  });

  it('lee los cambios', () => {
    expect(readLineAccountChanges([{ index: 0, code: ' 5.1 ' }])).toEqual([{ index: 0, code: '5.1' }]);
    expect(() => readLineAccountChanges([])).toThrow(/No hay/);
    expect(() => readLineAccountChanges([{ index: -1, code: '' }])).toThrow(/Línea/);
    expect(() => readLineAccountChanges([{ index: 0, code: 'a' }, { index: 0, code: 'b' }])).toThrow(/dos veces/);
  });

  it('cambia solo la cuenta de las líneas de gasto', () => {
    const lines = [
      { description: 'Servicio', qty: 1, subtotal: 50 },
      { description: 'Caja', productId: 'inv', qty: 2, subtotal: 10 },
      { description: 'Soporte', productId: 'srv', qty: 1, expenseAccountCode: '5.1.02.001', expenseAccountName: 'Honorarios' },
    ];
    const r = applyLineAccounts(lines, [{ index: 0, code: '5.1.02.002' }, { index: 2, code: '' }], products, names);
    expect(r.changed).toBe(true);
    expect(r.lines[0]).toMatchObject({ description: 'Servicio', subtotal: 50, expenseAccountCode: '5.1.02.002', expenseAccountName: 'Software' });
    expect(r.lines[2].expenseAccountCode).toBeUndefined();
    expect(lines[0]).not.toHaveProperty('expenseAccountCode');
    expect(applyLineAccounts(lines, [{ index: 1, code: '5.1.02.002' }], products, names).lines[1].expenseAccountCode).toBe('5.1.02.002');
    expect(() => applyLineAccounts(lines, [{ index: 9, code: '' }], products, names)).toThrow(/no existe/);
    expect(applyLineAccounts(lines, [{ index: 2, code: '5.1.02.001' }], products, names).changed).toBe(false);
  });
});
