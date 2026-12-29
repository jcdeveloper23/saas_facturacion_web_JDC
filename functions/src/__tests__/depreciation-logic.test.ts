/**
 * depreciation-logic.test.ts
 *
 * Lógica pura de la depreciación mensual: fecha del asiento (último día del mes
 * a mediodía de Ecuador), mes a procesar por la programada y consolidación de
 * líneas por (cuenta, centro de costo). Activos sintéticos.
 */

import {
  buildDepreciationLines, depreciationEntryDate, depreciationMonthKey, mapWithConcurrency, previousMonthInEcuador,
} from '../accounting/utils/depreciation-logic';

/** Día y mes tal como se ven en Ecuador (UTC-5). */
const ecuadorDay = (d: Date) => new Date(d.getTime() - 5 * 3_600_000).toISOString().slice(0, 16);

describe('depreciationEntryDate', () => {
  it('último día del mes a las 12:00 de Ecuador (17:00 UTC)', () => {
    expect(depreciationEntryDate(2026, 11).toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(depreciationEntryDate(2026, 1).toISOString()).toBe('2026-01-31T17:00:00.000Z');
    expect(depreciationEntryDate(2026, 12).toISOString()).toBe('2026-12-31T17:00:00.000Z');
  });
  it('febrero normal y bisiesto', () => {
    expect(depreciationEntryDate(2026, 2).toISOString()).toBe('2026-02-28T17:00:00.000Z');
    expect(depreciationEntryDate(2028, 2).toISOString()).toBe('2028-02-29T17:00:00.000Z');
  });
  it('en Ecuador cae en el mismo mes y año que el monthKey', () => {
    for (let m = 1; m <= 12; m++) {
      const d = depreciationEntryDate(2026, m);
      expect(ecuadorDay(d).slice(0, 7)).toBe(depreciationMonthKey(2026, m));
      expect(ecuadorDay(d).slice(11)).toBe('12:00');
    }
  });
});

describe('previousMonthInEcuador', () => {
  it('a la hora de la programada (día 1, 06:00 Ecuador) es el mes anterior', () => {
    expect(previousMonthInEcuador(new Date('2026-12-01T11:00:00Z'))).toEqual({ year: 2026, month: 11, monthKey: '2026-11' });
  });
  it('enero procesa diciembre del año anterior', () => {
    expect(previousMonthInEcuador(new Date('2027-01-01T11:00:00Z'))).toEqual({ year: 2026, month: 12, monthKey: '2026-12' });
  });
  it('usa la fecha de Ecuador, no la UTC', () => {
    // 1 de diciembre 02:00 UTC = 30 de noviembre 21:00 en Ecuador → mes anterior = octubre.
    expect(previousMonthInEcuador(new Date('2026-12-01T02:00:00Z'))).toEqual({ year: 2026, month: 10, monthKey: '2026-10' });
  });
});

describe('buildDepreciationLines', () => {
  const vehiculo = (costCenterId: string | null, costCenterName: string | null = costCenterId) => ({
    expenseAccountCode: '5.2.02.01', expenseAccountName: 'Depreciación vehículos',
    accDepreciationAccountCode: '1.2.02.99', accDepreciationAccountName: 'Dep. acumulada vehículos',
    costCenterId, costCenterName,
  });
  const equipo = (costCenterId: string | null) => ({
    expenseAccountCode: '5.2.02.02', expenseAccountName: 'Depreciación equipos',
    accDepreciationAccountCode: '1.2.03.99', accDepreciationAccountName: 'Dep. acumulada equipos',
    costCenterId, costCenterName: costCenterId,
  });
  let n = 0;
  const ids = () => `L${++n}`;
  beforeEach(() => { n = 0; });

  it('un solo centro: igual que antes (una línea por cuenta, débitos y luego créditos)', () => {
    const lines = buildDepreciationLines([
      { asset: vehiculo('CC-A'), actualDep: 100 },
      { asset: vehiculo('CC-A'), actualDep: 50.25 },
      { asset: equipo('CC-A'), actualDep: 10 },
    ], 'Depreciación mensual 2026-11', ids);
    expect(lines.map((l) => [l.accountCode, l.debit, l.credit, l.costCenterId])).toEqual([
      ['5.2.02.01', 150.25, 0, 'CC-A'],
      ['5.2.02.02', 10, 0, 'CC-A'],
      ['1.2.02.99', 0, 150.25, 'CC-A'],
      ['1.2.03.99', 0, 10, 'CC-A'],
    ]);
    expect(lines.every((l) => l.description === 'Depreciación mensual 2026-11')).toBe(true);
    expect(lines.map((l) => l.id)).toEqual(['L1', 'L2', 'L3', 'L4']);
  });

  it('varios centros en la misma cuenta: una línea por centro (antes todo iba al primero)', () => {
    const lines = buildDepreciationLines([
      { asset: vehiculo('CC-A', 'Ruta Norte'), actualDep: 100 },
      { asset: vehiculo('CC-B', 'Ruta Sur'), actualDep: 40 },
      { asset: vehiculo('CC-A', 'Ruta Norte'), actualDep: 20 },
      { asset: vehiculo(null), actualDep: 5 },
    ], 'd', ids);
    expect(lines.map((l) => [l.accountCode, l.debit, l.credit, l.costCenterId, l.costCenterName])).toEqual([
      ['5.2.02.01', 120, 0, 'CC-A', 'Ruta Norte'],
      ['5.2.02.01', 40, 0, 'CC-B', 'Ruta Sur'],
      ['5.2.02.01', 5, 0, null, null],
      ['1.2.02.99', 0, 120, 'CC-A', 'Ruta Norte'],
      ['1.2.02.99', 0, 40, 'CC-B', 'Ruta Sur'],
      ['1.2.02.99', 0, 5, null, null],
    ]);
    const debit = lines.reduce((s, l) => s + l.debit, 0);
    const credit = lines.reduce((s, l) => s + l.credit, 0);
    expect(debit).toBeCloseTo(165, 2);
    expect(credit).toBeCloseTo(165, 2);
  });

  it('sin centro (undefined) y null son el mismo grupo', () => {
    const { costCenterId: _a, costCenterName: _b, ...sinCentro } = vehiculo(null);
    const lines = buildDepreciationLines([
      { asset: sinCentro, actualDep: 1 },
      { asset: vehiculo(null), actualDep: 2 },
    ], 'd', ids);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatchObject({ debit: 3, costCenterId: null, costCenterName: null });
  });
});

describe('mapWithConcurrency', () => {
  it('conserva el orden y no pasa del límite', async () => {
    let enVuelo = 0;
    let max = 0;
    const out = await mapWithConcurrency([5, 1, 4, 2, 3, 0, 6], 3, async (x) => {
      enVuelo++; max = Math.max(max, enVuelo);
      await new Promise((ok) => setTimeout(ok, x));
      enVuelo--;
      return x * 10;
    });
    expect(out).toEqual([50, 10, 40, 20, 30, 0, 60]);
    expect(max).toBe(3);
  });
  it('lista vacía', async () => {
    expect(await mapWithConcurrency([], 5, async (x) => x)).toEqual([]);
  });
});

// ─── Permisos del callable runDepreciationForMonth ────────────────────────────
const mockProcess = jest.fn();
jest.mock('../accounting/run-monthly-depreciation', () => ({
  processDepreciationForCompany: (...args: any[]) => mockProcess(...args),
}));
import { runDepreciationForMonth } from '../accounting/run-depreciation-for-month';

describe('runDepreciationForMonth: permisos', () => {
  beforeAll(() => { jest.useFakeTimers().setSystemTime(new Date('2026-12-29T17:00:00Z')); });
  afterAll(() => { jest.useRealTimers(); });

  const data = { companyId: 'c1', year: 2026, month: 11 };
  const call = (token: Record<string, any> | null) =>
    (runDepreciationForMonth as any).run({ data, auth: token ? { uid: 'u', token } : undefined });

  beforeEach(() => {
    mockProcess.mockReset();
    mockProcess.mockResolvedValue({ assetsProcessed: 2, entryId: 'e1', message: 'ok' });
  });

  it('sin sesión: unauthenticated', async () => {
    await expect(call(null)).rejects.toMatchObject({ code: 'unauthenticated' });
  });
  it.each([
    ['otra empresa', { role: 'admin', companyId: 'c2' }],
    ['rol sin permiso', { role: 'seller', companyId: 'c1' }],
    ['sin rol', { companyId: 'c1' }],
  ])('%s: permission-denied y no procesa', async (_, token) => {
    await expect(call(token)).rejects.toMatchObject({ code: 'permission-denied' });
    expect(mockProcess).not.toHaveBeenCalled();
  });
  it.each(['admin', 'accountant'])('%s de la empresa: procesa el mes', async (role) => {
    const r = await call({ role, companyId: 'c1' });
    expect(r).toMatchObject({ success: true, assetsProcessed: 2, entryId: 'e1' });
    expect(mockProcess).toHaveBeenCalledWith('c1', 2026, 11, '2026-11', undefined);
  });
  it('un mes futuro se rechaza; el mes en curso, no', async () => {
    const run = (year: number, month: number) => (runDepreciationForMonth as any)
      .run({ data: { companyId: 'c1', year, month }, auth: { uid: 'u', token: { role: 'admin', companyId: 'c1' } } });
    await expect(run(2027, 1)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(mockProcess).not.toHaveBeenCalled();
    await expect(run(2026, 12)).resolves.toMatchObject({ success: true, assetsWithProblems: [] });
  });
});
