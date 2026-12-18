import { buildReclassLines, readReclassChanges, reclassProblem } from '../accounting/reclassify-entry';

const names = new Map([['5.2.01.024', 'Alimentación'], ['4.1.01.002', 'Ventas servicios']]);
const lines = [
  { accountCode: '5.1.02.001', accountName: 'Compras 15% IVA', debit: 180, credit: 0, costCenterId: 'cc1', costCenterName: 'Oficina' },
  { accountCode: '2.1.01.001', accountName: 'CxP', debit: 0, credit: 180 },
  { accountCode: '4.1.01.001', accountName: 'Ventas 15%', debit: 0, credit: 50 },
  { accountCode: '1.1.01.001', accountName: 'Caja', debit: 0, credit: 0 },
];

describe('reclasificar un asiento (2026-12-18)', () => {
  it('solo contabilizados, ni reversas ni reclasificaciones', () => {
    expect(reclassProblem(undefined)).toMatch(/no existe/);
    expect(reclassProblem({ status: 'draft' })).toMatch(/contabilizado/);
    expect(reclassProblem({ status: 'cancelled' })).toMatch(/contabilizado/);
    expect(reclassProblem({ status: 'posted', reversalOf: 'x' })).toMatch(/reversa/);
    expect(reclassProblem({ status: 'posted', reclassificationOf: 'x' })).toMatch(/anúlala/);
    expect(reclassProblem({ status: 'posted' })).toBeNull();
  });

  it('lee los cambios', () => {
    expect(readReclassChanges([{ index: 0, toCode: ' 5.2 ' }])).toEqual([{ index: 0, toCode: '5.2' }]);
    expect(() => readReclassChanges([])).toThrow(/al menos/);
    expect(() => readReclassChanges([{ index: 0, toCode: '' }])).toThrow(/cuenta nueva/);
  });

  it('una línea al Debe: Debe la nueva / Haber la vieja, con su centro de costo', () => {
    const r = buildReclassLines(lines, [{ index: 0, toCode: '5.2.01.024' }], names, 'asiento 481');
    expect(r.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['5.2.01.024', 180, 0], ['5.1.02.001', 0, 180]]);
    expect(r[0]).toMatchObject({ accountName: 'Alimentación', costCenterId: 'cc1' });
  });

  it('una línea al Haber: Debe la vieja / Haber la nueva', () => {
    const r = buildReclassLines(lines, [{ index: 2, toCode: '4.1.01.002' }], names, 'asiento 9');
    expect(r.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['4.1.01.001', 50, 0], ['4.1.01.002', 0, 50]]);
  });

  it('rechaza líneas inexistentes, sin valor o a la misma cuenta', () => {
    expect(() => buildReclassLines(lines, [{ index: 9, toCode: '5.2.01.024' }], names, 'a')).toThrow(/no existe/);
    expect(() => buildReclassLines(lines, [{ index: 3, toCode: '5.2.01.024' }], names, 'a')).toThrow(/sin valor|no tiene valor/);
    expect(() => buildReclassLines(lines, [{ index: 0, toCode: '5.1.02.001' }], names, 'a')).toThrow(/ya va/);
  });
});
