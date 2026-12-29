/**
 * depreciation-process.test.ts — processDepreciationForCompany contra un
 * Firestore en memoria: repetir un mes no duplica, un fallo no deja nada a
 * medias y un activo registrado tarde recupera sus meses.
 */

// ─── Firestore en memoria (como en cash-voucher-callables.test.ts) ─────────────────────
const store = new Map<string, Record<string, any>>();
const mockDelete = Symbol('delete');
let autoId = 0;
let failCommit = false;

class MockTimestamp {
  constructor(private d: Date) {}
  toDate() { return this.d; }
  static fromDate(d: Date) { return new MockTimestamp(d); }
  static now() { return new MockTimestamp(new Date('2026-12-29T20:00:00Z')); }
}

function snap(path: string) {
  const data = store.get(path);
  return {
    id: path.split('/').pop()!,
    ref: docRef(path),
    exists: data !== undefined,
    data: () => (data ? { ...data } : undefined),
    get: (f: string) => data?.[f],
  };
}

function docRef(path: string): any {
  return { path, id: path.split('/').pop()!, get: async () => snap(path) };
}

function query(col: string, filters: Array<[string, string, any]>, lim?: number): any {
  const run = () => {
    const docs = [...store.keys()]
      .filter((p) => p.startsWith(`${col}/`) && p.split('/').length === col.split('/').length + 1)
      .map((p) => snap(p))
      .filter((s) => filters.every(([f, op, v]) => (op === 'in' ? v.includes(s.get(f)) : s.get(f) === v)));
    const out = lim ? docs.slice(0, lim) : docs;
    return { empty: out.length === 0, docs: out };
  };
  return {
    isQuery: true,
    where: (f: string, op: string, v: any) => query(col, [...filters, [f, op, v]], lim),
    limit: (n: number) => query(col, filters, n),
    get: async () => run(),
    run,
  };
}

function collectionRef(col: string): any {
  return { ...query(col, []), doc: (id?: string) => docRef(`${col}/${id ?? `auto${++autoId}`}`) };
}

function applyWrite(path: string, data: Record<string, any>, merge: boolean) {
  const base = merge ? { ...(store.get(path) ?? {}) } : {};
  for (const [k, v] of Object.entries(data)) {
    if (v === mockDelete) delete base[k]; else base[k] = v;
  }
  store.set(path, base);
}

const mockDb = {
  doc: (p: string) => docRef(p),
  collection: (p: string) => collectionRef(p),
  runTransaction: async (fn: (tx: any) => Promise<any>) => {
    const writes: Array<() => void> = [];
    const tx = {
      get: async (r: any) => {
        if (writes.length) throw new Error('Firestore: lecturas después de escrituras en la transacción');
        return r.isQuery ? r.run() : snap(r.path);
      },
      set: (r: any, data: any, opts?: { merge?: boolean }) => { writes.push(() => applyWrite(r.path, data, !!opts?.merge)); },
      update: (r: any, data: any) => {
        if (!store.has(r.path)) throw new Error(`update de un documento que no existe: ${r.path}`);
        writes.push(() => applyWrite(r.path, data, true));
      },
    };
    const result = await fn(tx);
    if (failCommit) throw new Error('commit falló');
    writes.forEach((w) => w());
    return result;
  },
};

jest.mock('firebase-admin', () => ({
  firestore: Object.assign(() => mockDb, {
    FieldValue: { delete: () => mockDelete },
    Timestamp: MockTimestamp,
  }),
}));

import { processDepreciationForCompany } from '../accounting/run-monthly-depreciation';
import { previewDepreciation } from '../accounting/preview-depreciation';
import { disposeFixedAsset, reverseDepreciation, reverseFixedAssetDisposal } from '../accounting/fixed-asset-callables';
import { depreciationMonthKey } from '../accounting/utils/depreciation-logic';

const C = 'companies/c1';
const run = (year: number, month: number) => processDepreciationForCompany('c1', year, month, depreciationMonthKey(year, month));
const asset = (id: string) => store.get(`${C}/fixed_assets/${id}`)!;
const entries = () => [...store.entries()].filter(([p]) => p.startsWith(`${C}/journal_entries/`)).map(([, d]) => d);

function addAsset(id: string, over: Record<string, any> = {}) {
  const cost = over.acquisitionCost ?? 1200;
  store.set(`${C}/fixed_assets/${id}`, {
    name: `Activo ${id}`, isActive: true, acquisitionCost: cost, residualValue: 0, usefulLifeMonths: 12,
    accumulatedDepreciation: 0, remainingValue: cost,
    acquisitionDate: MockTimestamp.fromDate(new Date('2026-09-15T17:00:00Z')),
    expenseAccountCode: '5.2.01.012', expenseAccountName: 'Gasto depreciación',
    accDepreciationAccountCode: '1.2.01.099', accDepreciationAccountName: 'Dep. acumulada',
    ...over,
  });
}

beforeEach(() => {
  store.clear(); autoId = 0; failCommit = false;
  store.set(`${C}/accounting_periods/y2026`, { year: 2026, status: 'open' });
  store.set(`${C}/counters/journal_entries`, { journal_2026: 41 });
});

describe('processDepreciationForCompany', () => {
  it('crea el asiento cuadrado, actualiza el activo y el contador', async () => {
    addAsset('a');
    const r = await run(2026, 11);
    expect(r).toMatchObject({ assetsProcessed: 1 });
    expect(entries()).toHaveLength(1);
    expect(entries()[0]).toMatchObject({
      number: 42, type: 'depreciation', status: 'posted', monthKey: '2026-11', periodId: 'y2026', periodYear: 2026,
      totalDebit: 100, totalCredit: 100, isBalanced: true,
      accountCodes: ['5.2.01.012', '1.2.01.099'],
      depreciationItems: [{ assetId: 'a', name: 'Activo a', amount: 100 }],
    });
    expect(entries()[0].date.toDate().toISOString()).toBe('2026-11-30T17:00:00.000Z');
    expect(asset('a')).toMatchObject({
      accumulatedDepreciation: 100, remainingValue: 1100, lastDepreciationMonthKey: '2026-11', depreciatedMonths: ['2026-11'],
    });
    expect(store.get(`${C}/counters/journal_entries`)).toEqual({ journal_2026: 42 });
  });

  it('repetir el mes no duplica nada', async () => {
    addAsset('a');
    await run(2026, 11);
    const before = JSON.stringify([...store.entries()]);
    expect(await run(2026, 11)).toMatchObject({ assetsProcessed: 0, skipped: true });
    expect(JSON.stringify([...store.entries()])).toBe(before);
  });

  it('si la escritura falla no queda nada, y al repetir se procesa', async () => {
    addAsset('a');
    const before = JSON.stringify([...store.entries()]);
    failCommit = true;
    await expect(run(2026, 11)).rejects.toThrow('commit falló');
    expect(JSON.stringify([...store.entries()])).toBe(before);
    failCommit = false;
    expect(await run(2026, 11)).toMatchObject({ assetsProcessed: 1 });
    expect(entries()).toHaveLength(1);
  });

  it('un activo registrado tarde entra con un asiento complementario, solo por él', async () => {
    addAsset('a');
    await run(2026, 11);
    addAsset('tarde', { acquisitionCost: 600 });
    expect(await run(2026, 11)).toMatchObject({ assetsProcessed: 1 });
    expect(entries()).toHaveLength(2);
    expect(entries()[1]).toMatchObject({ description: 'Depreciación mensual 2026-11 (complementaria)', totalDebit: 50,
      depreciationItems: [{ assetId: 'tarde', amount: 50 }] });
    expect(asset('a').accumulatedDepreciation).toBe(100);
  });

  it('recupera un mes anterior aunque el último ya esté hecho, sin mover el último', async () => {
    addAsset('a');
    await run(2026, 12);
    await run(2026, 10);
    await run(2026, 11);
    expect(asset('a')).toMatchObject({ accumulatedDepreciation: 300, lastDepreciationMonthKey: '2026-12',
      depreciatedMonths: ['2026-10', '2026-11', '2026-12'] });
    expect(await run(2026, 10)).toMatchObject({ skipped: true });
  });

  it('empieza el mes siguiente al de compra, en hora de Ecuador', async () => {
    // 1 de noviembre 02:00 UTC = 31 de octubre en Ecuador.
    addAsset('octubre', { acquisitionDate: MockTimestamp.fromDate(new Date('2026-11-01T02:00:00Z')) });
    addAsset('noviembre', { acquisitionDate: MockTimestamp.fromDate(new Date('2026-11-01T17:00:00Z')) });
    await run(2026, 11);
    expect(entries()[0].depreciationItems.map((i: any) => i.assetId)).toEqual(['octubre']);
  });

  it('un activo que ya venía depreciado no repite esos meses', async () => {
    addAsset('usado', { accumulatedDepreciation: 200, remainingValue: 1000, depreciatedThroughMonthKey: '2026-11' });
    expect(await run(2026, 11)).toMatchObject({ skipped: true });
    await run(2026, 12);
    expect(asset('usado')).toMatchObject({ accumulatedDepreciation: 300, remainingValue: 900, depreciatedThroughMonthKey: '2026-11' });
  });

  it('un activo con el formato anterior (solo el último mes) no se deprecia dos veces', async () => {
    addAsset('viejo', { accumulatedDepreciation: 200, remainingValue: 1000, lastDepreciationMonthKey: '2026-11' });
    expect(await run(2026, 10)).toMatchObject({ skipped: true });
    await run(2026, 12);
    expect(await run(2026, 10)).toMatchObject({ skipped: true });
    expect(asset('viejo').accumulatedDepreciation).toBe(300);
  });

  it('los centavos del redondeo van en la última cuota y se detiene en el valor residual', async () => {
    addAsset('a', { acquisitionCost: 110, residualValue: 10, usefulLifeMonths: 3,
      acquisitionDate: MockTimestamp.fromDate(new Date('2026-01-10T17:00:00Z')) });
    for (let m = 2; m <= 6; m++) await run(2026, m);
    expect(entries().map((e) => e.totalDebit)).toEqual([33.33, 33.33, 33.34]);
    expect(asset('a')).toMatchObject({ accumulatedDepreciation: 100, remainingValue: 10 });
  });

  it('sin ejercicio abierto no escribe nada', async () => {
    addAsset('a');
    store.set(`${C}/accounting_periods/y2026`, { year: 2026, status: 'closed' });
    expect(await run(2026, 11)).toMatchObject({ skipped: true, message: 'Sin período contable abierto para 2026' });
    expect(entries()).toHaveLength(0);
    expect(asset('a').accumulatedDepreciation).toBe(0);
  });

  it('un activo sin cuentas se avisa y no frena a los demás; dado de baja, no cuenta', async () => {
    addAsset('a');
    addAsset('sinCuenta', { expenseAccountCode: '' });
    addAsset('baja', { isActive: false });
    const r = await run(2026, 11);
    expect(r.assetsProcessed).toBe(1);
    expect(r.assetsWithProblems).toEqual([
      { assetId: 'sinCuenta', name: 'Activo sinCuenta', problem: 'Falta la cuenta de gasto de depreciación' }]);
    expect(asset('sinCuenta').accumulatedDepreciation).toBe(0);
    // Al completar la cuenta, ese mes se recupera.
    store.set(`${C}/fixed_assets/sinCuenta`, { ...asset('sinCuenta'), expenseAccountCode: '5.2.01.012' });
    expect(await run(2026, 11)).toMatchObject({ assetsProcessed: 1 });
  });

  it('un terreno o un activo sin vida útil no se deprecia', async () => {
    addAsset('terreno', { depreciable: false, usefulLifeMonths: 0 });
    addAsset('sinVida', { usefulLifeMonths: 0 });
    expect(await run(2026, 11)).toMatchObject({ skipped: true });
    expect(entries()).toHaveLength(0);
  });
});

describe('previewDepreciation', () => {
  const preview = (months: any, token: any = { role: 'accountant', companyId: 'c1' }) =>
    (previewDepreciation as any).run({ data: { companyId: 'c1', months }, auth: { uid: 'u', token } });
  beforeAll(() => { jest.useFakeTimers({ now: new Date('2026-12-29T17:00:00Z') }); });
  afterAll(() => { jest.useRealTimers(); });

  it('da lo mismo que después contabiliza, y no escribe nada', async () => {
    addAsset('a', { acquisitionCost: 110, residualValue: 10, usefulLifeMonths: 3 });
    addAsset('b', { costCenterId: 'cc', costCenterName: 'Norte' });
    const before = JSON.stringify([...store.entries()]);
    const p = await preview(['2026-12', '2026-10', '2026-11']);
    expect(JSON.stringify([...store.entries()])).toBe(before);
    expect(p.months.map((m: any) => [m.monthKey, m.total])).toEqual([['2026-10', 133.33], ['2026-11', 133.33], ['2026-12', 133.34]]);

    for (const m of p.months) {
      await processDepreciationForCompany('c1', 2026, Number(m.monthKey.slice(5)), m.monthKey, m.total);
    }
    entries().forEach((e, i) => {
      expect(e.totalDebit).toBe(p.months[i].total);
      expect(e.lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.costCenterName]))
        .toEqual(p.months[i].lines.map((l: any) => [l.accountCode, l.debit, l.credit, l.costCenterName]));
    });
  });

  it('dice qué meses no se pueden, cuáles son complementarios y qué activos tienen problemas', async () => {
    addAsset('a', { acquisitionDate: MockTimestamp.fromDate(new Date('2025-11-10T17:00:00Z')) });
    await run(2026, 1);
    addAsset('tarde', { acquisitionDate: MockTimestamp.fromDate(new Date('2025-11-10T17:00:00Z')) });
    addAsset('sinCuenta', { accDepreciationAccountCode: '' });
    const p = await preview(['2025-12', '2026-01', '2026-11']);
    expect(p.months[0].blocked).toContain('2025');
    expect(p.months[1]).toMatchObject({ blocked: null, complementary: true, total: 100, items: [{ assetId: 'tarde', amount: 100 }] });
    expect(p.months[2].total).toBe(200);
    expect(p.assetsWithProblems).toEqual([
      { assetId: 'sinCuenta', name: 'Activo sinCuenta', problem: 'Falta la cuenta de depreciación acumulada' }]);
  });

  it('si algo cambió desde la vista previa, no contabiliza', async () => {
    addAsset('a');
    await expect(processDepreciationForCompany('c1', 2026, 11, '2026-11', 250)).rejects.toMatchObject({ code: 'aborted' });
    expect(entries()).toHaveLength(0);
    expect(asset('a').accumulatedDepreciation).toBe(0);
  });

  it.each([[[]], [['2026-13']], [['2027-01']], ['2026-11'], [[202611]]])('rechaza %j', async (months) => {
    await expect(preview(months)).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('solo el admin y el contador de la empresa', async () => {
    await expect(preview(['2026-11'], { role: 'seller', companyId: 'c1' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(preview(['2026-11'], { role: 'admin', companyId: 'c2' })).rejects.toMatchObject({ code: 'permission-denied' });
  });
});

describe('deshacer, dar de baja y vender', () => {
  const token = { role: 'accountant', companyId: 'c1' };
  const call = (fn: any, data: any, t: any = token) => fn.run({ data: { companyId: 'c1', ...data }, auth: { uid: 'u1', token: t } });
  const lines = (e: any) => e.lines.map((l: any) => [l.accountCode, l.debit, l.credit]);
  /** Saldo por cuenta de todos los asientos, como el libro mayor. */
  const ledger = () => {
    const out: Record<string, number> = {};
    for (const e of entries()) for (const l of e.lines) out[l.accountCode] = Math.round(((out[l.accountCode] ?? 0) + l.debit - l.credit) * 100) / 100;
    return out;
  };
  const ACC = { assetAccountCode: '1.2.01.005', assetAccountName: 'Equipo' };
  beforeAll(() => { jest.useFakeTimers({ now: new Date('2026-12-29T17:00:00Z') }); });
  afterAll(() => { jest.useRealTimers(); });
  beforeEach(() => {
    for (const [code, name] of [['1.1.01.003', 'Bancos'], ['4.2.02.001', 'Utilidad venta'], ['5.3.02.001', 'Pérdida venta']]) {
      store.set(`${C}/chart_of_accounts/${code}`, { code, name, allowsMovement: true, isActive: true });
    }
    store.set(`${C}/chart_of_accounts/grupo`, { code: '5.3.02', name: 'Otros', allowsMovement: false, isActive: true });
  });

  it('deshacer un mes revierte todos sus asientos en su fecha y lo deja pendiente', async () => {
    addAsset('a');
    await run(2026, 10); await run(2026, 11);
    addAsset('tarde', { acquisitionCost: 600 });
    await run(2026, 11);
    expect(await call(reverseDepreciation, { monthKey: '2026-11' })).toMatchObject({ entriesReversed: 2, assetsRestored: 2 });
    expect(asset('a')).toMatchObject({ accumulatedDepreciation: 100, remainingValue: 1100, depreciatedMonths: ['2026-10'], lastDepreciationMonthKey: '2026-10' });
    expect(asset('tarde')).toMatchObject({ accumulatedDepreciation: 0, remainingValue: 600, depreciatedMonths: [], lastDepreciationMonthKey: '' });
    const rev = entries().filter((e) => e.reversalOf);
    expect(rev).toHaveLength(2);
    expect(rev.map((e) => e.date.toDate().toISOString().slice(0, 10))).toEqual(['2026-11-30', '2026-11-30']);
    expect(rev.every((e) => e.type === 'depreciation' && !e.monthKey)).toBe(true);
    expect(new Set(entries().map((e) => e.number)).size).toBe(entries().length);
    expect(ledger()).toEqual({ '5.2.01.012': 100, '1.2.01.099': -100 });

    await expect(call(reverseDepreciation, { monthKey: '2026-11' })).rejects.toMatchObject({ code: 'failed-precondition' });
    // Se puede volver a hacer, y no sale como complementario.
    await run(2026, 11);
    const last = entries().filter((e) => e.monthKey === '2026-11' && e.status === 'posted');
    expect(last).toHaveLength(1);
    expect(last[0].description).toBe('Depreciación mensual 2026-11');
    expect(last[0].totalDebit).toBe(150);
  });

  it('no deshace en un ejercicio cerrado, ni si un activo ya se dio de baja, ni un asiento sin detalle', async () => {
    addAsset('a', ACC);
    await run(2026, 11);
    store.set(`${C}/accounting_periods/y2026`, { year: 2026, status: 'closed' });
    await expect(call(reverseDepreciation, { monthKey: '2026-11' })).rejects.toMatchObject({ code: 'failed-precondition' });
    store.set(`${C}/accounting_periods/y2026`, { year: 2026, status: 'open' });
    store.set(`${C}/fixed_assets/a`, { ...asset('a'), disposal: { kind: 'sale' } });
    await expect(call(reverseDepreciation, { monthKey: '2026-11' })).rejects.toThrow('deshaz antes la baja');
    store.set(`${C}/journal_entries/viejo`, { type: 'depreciation', monthKey: '2026-05', status: 'posted', number: 7 });
    await expect(call(reverseDepreciation, { monthKey: '2026-05' })).rejects.toThrow('asiento 7');
    expect(entries().some((e) => e.reversalOf)).toBe(false);
  });

  const alDia = async () => { addAsset('a', ACC); await run(2026, 10); await run(2026, 11); };

  it('venta con utilidad: salen costo y acumulada, entra lo recibido', async () => {
    await alDia();
    const r = await call(disposeFixedAsset, { assetId: 'a', kind: 'sale', date: '2026-12-15', proceeds: 1150,
      proceedsAccountCode: '1.1.01.003', resultAccountCode: '4.2.02.001', expectedBookValue: 1000 });
    expect(r.result).toBe(150);
    const e = entries().find((x) => x.referenceId === 'a')!;
    expect(lines(e)).toEqual([['1.2.01.099', 200, 0], ['1.1.01.003', 1150, 0], ['1.2.01.005', 0, 1200], ['4.2.02.001', 0, 150]]);
    expect(e).toMatchObject({ type: 'automatic', isBalanced: true, totalDebit: 1350, totalCredit: 1350 });
    expect(asset('a')).toMatchObject({ isActive: false, disposal: { kind: 'sale', bookValue: 1000, proceeds: 1150, result: 150 } });
    expect(ledger()['1.2.01.099']).toBe(0);
    expect(await run(2026, 12)).toMatchObject({ skipped: true });
  });

  it('venta con pérdida y baja sin valor', async () => {
    await alDia();
    addAsset('b', { ...ACC, costCenterId: 'cc', costCenterName: 'Norte', acquisitionDate: MockTimestamp.fromDate(new Date('2026-11-20T17:00:00Z')) });
    await call(disposeFixedAsset, { assetId: 'a', kind: 'sale', date: '2026-12-15', proceeds: 400, proceedsAccountCode: '1.1.01.003', resultAccountCode: '5.3.02.001' });
    expect(lines(entries().find((x) => x.referenceId === 'a'))).toEqual(
      [['1.2.01.099', 200, 0], ['1.1.01.003', 400, 0], ['5.3.02.001', 600, 0], ['1.2.01.005', 0, 1200]]);
    await call(disposeFixedAsset, { assetId: 'b', kind: 'writeoff', date: '2026-12-15', resultAccountCode: '5.3.02.001' });
    const e = entries().find((x) => x.referenceId === 'b')!;
    expect(lines(e)).toEqual([['5.3.02.001', 1200, 0], ['1.2.01.005', 0, 1200]]);
    expect(e.lines[0].costCenterName).toBe('Norte');
  });

  it('del todo depreciado: la baja no necesita cuenta de pérdida', async () => {
    addAsset('fin', { ...ACC, accumulatedDepreciation: 1200, remainingValue: 0, depreciatedThroughMonthKey: '2026-11' });
    await call(disposeFixedAsset, { assetId: 'fin', kind: 'writeoff', date: '2026-12-15' });
    expect(lines(entries()[0])).toEqual([['1.2.01.099', 1200, 0], ['1.2.01.005', 0, 1200]]);
  });

  it('deshacer la baja deja el libro mayor y el activo como estaban', async () => {
    await alDia();
    const antes = ledger();
    const activo = { ...asset('a') };
    await call(disposeFixedAsset, { assetId: 'a', kind: 'writeoff', date: '2026-12-15', resultAccountCode: '5.3.02.001' });
    await call(reverseFixedAssetDisposal, { assetId: 'a' });
    expect(ledger()).toEqual({ ...antes, '1.2.01.005': 0, '5.3.02.001': 0 });
    expect(asset('a')).toMatchObject({ isActive: true, accumulatedDepreciation: activo.accumulatedDepreciation });
    expect(asset('a').disposal).toBeUndefined();
    await expect(call(reverseFixedAssetDisposal, { assetId: 'a' })).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it.each<[string, any, string]>([
    ['faltan meses', { date: '2026-12-15' }, 'faltan por depreciar 2 meses, desde 2026-10'],
    ['fecha anterior a la compra', { date: '2026-08-01' }, 'anterior a la compra'],
    ['año sin ejercicio', { date: '2025-12-15' }, '2025'],
    ['fecha futura', { date: '2026-12-31' }, 'futura'],
    ['cuenta agrupadora', { date: '2026-09-20', resultAccountCode: '5.3.02' }, 'no admite asientos'],
    ['sin cuenta de pérdida', { date: '2026-09-20', resultAccountCode: '' }, 'pérdida'],
    ['valor en libros cambiado', { date: '2026-09-20', expectedBookValue: 5 }, 'cambió'],
    ['venta sin valor', { date: '2026-09-20', kind: 'sale', proceeds: 0 }, 'mayor que cero'],
  ])('no da de baja: %s', async (_, over, msg) => {
    addAsset('a', ACC);
    const before = JSON.stringify([...store.entries()]);
    await expect(call(disposeFixedAsset, { assetId: 'a', kind: 'writeoff', resultAccountCode: '5.3.02.001', ...over })).rejects.toThrow(msg);
    expect(JSON.stringify([...store.entries()])).toBe(before);
  });

  it('no da de baja antes de un mes ya depreciado, ni dos veces', async () => {
    await alDia();
    await expect(call(disposeFixedAsset, { assetId: 'a', kind: 'writeoff', date: '2026-10-15', resultAccountCode: '5.3.02.001' }))
      .rejects.toThrow('ya está depreciado hasta 2026-11');
    await call(disposeFixedAsset, { assetId: 'a', kind: 'writeoff', date: '2026-12-15', resultAccountCode: '5.3.02.001' });
    await expect(call(disposeFixedAsset, { assetId: 'a', kind: 'writeoff', date: '2026-12-15', resultAccountCode: '5.3.02.001' }))
      .rejects.toThrow('ya se dio de baja');
  });

  it('solo el admin y el contador de la empresa', async () => {
    for (const fn of [reverseDepreciation, disposeFixedAsset, reverseFixedAssetDisposal]) {
      await expect(call(fn, {}, { role: 'seller', companyId: 'c1' })).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(call(fn, {}, { role: 'admin', companyId: 'c2' })).rejects.toMatchObject({ code: 'permission-denied' });
    }
  });
});
