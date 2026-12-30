/**
 * account-usage.test.ts — dónde se usa una cuenta del plan y cuándo se elimina
 * (2026-12-24), contra un Firestore en memoria.
 */
const store = new Map<string, Record<string, any>>();
const at = (o: any, f: string) => f.split('.').reduce((x, k) => x?.[k], o);

class MockTimestamp {
  toDate() { return new Date(); }
  static now() { return new MockTimestamp(); }
}

function snap(path: string): any {
  const data = store.get(path);
  return { id: path.split('/').pop()!, exists: !!data, ref: ref(path), data: () => data, get: (f: string) => at(data, f) };
}
function ref(path: string): any {
  return {
    path, get: async () => snap(path),
    update: async (d: any) => { store.set(path, { ...store.get(path), ...d }); },
    collection: (c: string) => col(`${path}/${c}`),
  };
}
type F = [string, string, any];
const OPS: Record<string, (a: any, b: any) => boolean> = {
  '==': (a, b) => a === b, in: (a, b) => b.includes(a), '>': (a, b) => typeof a === 'string' && a > b,
  '>=': (a, b) => typeof a === 'string' && a >= b, '<': (a, b) => typeof a === 'string' && a < b,
  'array-contains': (a, b) => Array.isArray(a) && a.includes(b),
};
function query(path: string, filters: F[] = [], lim = Infinity, from = ''): any {
  return {
    where: (f: string, op: string, v: any) => query(path, [...filters, [f, op, v]], lim, from),
    limit: (n: number) => query(path, filters, n, from),
    orderBy: () => query(path, filters, lim, from),
    select: () => query(path, filters, lim, from),
    startAfter: (d: any) => query(path, filters, lim, d.id),
    get: async () => {
      const docs = [...store.keys()].sort()
        .filter((p) => p.startsWith(`${path}/`) && p.split('/').length === path.split('/').length + 1).map(snap)
        .filter((d) => d.id > from && filters.every(([f, op, v]) => OPS[op](d.get(f), v))).slice(0, lim);
      return { docs, size: docs.length, empty: !docs.length };
    },
  };
}
const col = (path: string): any => ({ ...query(path), doc: (id: string) => ref(`${path}/${id}`) });
const mockDb = {
  doc: (p: string) => ref(p), collection: (p: string) => col(p),
  runTransaction: async (fn: any) => fn({ get: async (r: any) => r.get(), delete: (r: any) => store.delete(r.path) }),
};
jest.mock('firebase-admin', () => ({
  firestore: Object.assign(() => mockDb, { Timestamp: MockTimestamp, FieldPath: { documentId: () => '__name__' } }),
}));

import { chartAccountUsage, deleteChartAccount } from '../accounting/account-callables';

const C = 'companies/c1';
const CODE = '5.2.01.050';
const auth = (role: string) => ({ uid: 'u1', token: { role, companyId: 'c1' } });
const call = (fn: any, role = 'accountant') => fn.run({ auth: auth(role), data: { companyId: 'c1', accountId: 'a1' } });
const put = (p: string, d: any) => store.set(`${C}/${p}`, d);
const areas = async () => (await call(chartAccountUsage)).uses.map((u: any) => u.area);

beforeEach(() => {
  store.clear();
  store.set(C, { name: 'Empresa' });
  put('chart_of_accounts/a1', { code: CODE, name: 'Gastos varios', isActive: false, allowsMovement: true, parentCode: '5.2.01' });
  put('chart_of_accounts/a2', { code: '5.2.01.0501', name: 'Otra', isActive: true });
});

describe('dónde se usa una cuenta', () => {
  it('ningún lugar', async () => { expect(await areas()).toEqual([]); });

  it.each<[string, string, any]>([
    ['mapping', 'settings/accounting', { accountMapping: { purchaseExpense: CODE } }],
    ['payrollAccounts', 'settings/accounting', { payrollAccounts: { bonuses: CODE } }],
    ['payrollGroups', 'payrollGroups/g', { name: 'Ventas', accounts: { salarySales: CODE } }],
    ['payrollLoans', 'payrollLoans/l', { accountCode: CODE, status: 'active' }],
    ['payrollNovelties', 'payrollNovelties/n', { accountCode: CODE, period: '2026-12' }],
    ['bankAccounts', 'bank_accounts/b', { linkedGlCode: CODE, bankName: 'Pichincha', accountNumber: '22' }],
    ['pettyCash', 'petty_cash_funds/f', { linkedGlCode: CODE, isActive: true, name: 'Caja' }],
    ['pettyCashExpenses', 'petty_cash_movements/m', { expenseAccountCode: CODE, reimbursed: false }],
    ['products', 'products/p', { purchaseAccountCode: CODE, name: 'Papel' }],
    ['categories', 'families/f', { name: 'Oficina', accounts: { costZero: CODE } }],
    ['suppliers', 'personas/p', { supplierExpenseAccount: { code: CODE }, name: 'ACME' }],
    ['purchases', 'purchases/p', { status: 'draft', lines: [{ expenseAccountCode: CODE }] }],
    ['purchases', 'purchases/p', { status: 'received', accountingError: 'x', lines: [{ expenseAccountCode: CODE }] }],
    ['stockDocuments', 'stock-documents/s', { accountCode: CODE, status: 'draft' }],
    ['fixedAssets', 'fixed_assets/x', { expenseAccountCode: CODE, isActive: true }],
    ['budgets', 'budgets/y', { year: 2026, lines: [{ accountCode: CODE, amount: 10 }] }],
  ])('%s', async (area, path, data) => {
    put(path, data);
    expect(await areas()).toEqual([area]);
    // Mientras se use, no se elimina y se dice dónde.
    expect((await call(deleteChartAccount)).deleted).toBe(false);
    expect(store.has(`${C}/chart_of_accounts/a1`)).toBe(true);
  });

  it('no cuenta lo terminado: préstamo cancelado, mes aprobado, gasto repuesto', async () => {
    put('payrollLoans/l', { accountCode: CODE, status: 'cancelled' });
    put('payrollNovelties/n', { accountCode: CODE, period: '2026-11' });
    put('payrollPeriods/2026-11', { status: 'approved' });
    put('petty_cash_movements/m', { expenseAccountCode: CODE, reimbursed: true });
    expect(await areas()).toEqual([]);
  });

  it('una cuenta fija del sistema y la que va por defecto en la configuración', async () => {
    put('chart_of_accounts/a1', { code: '2.1.01.001', name: 'CxP', isActive: false });
    expect(await areas()).toEqual(['system']);
    put('chart_of_accounts/a1', { code: '4.1.01.001', name: 'Ventas', isActive: false });
    expect(await areas()).toEqual(['mapping']);
  });

  it('muchos: enseña los primeros y dice cuántos son', async () => {
    for (let i = 0; i < 8; i++) put(`products/p${i}`, { purchaseAccountCode: CODE, name: `P${i}` });
    const [u] = (await call(chartAccountUsage)).uses;
    expect(u.count).toBe(8);
    expect(u.items).toHaveLength(5);
  });
});

describe('eliminar una cuenta', () => {
  it('inactiva, sin uso ni asientos: se elimina', async () => {
    put('journal_entries/j', { lines: [{ accountCode: '1.1.01.001' }] });
    expect(await call(deleteChartAccount)).toEqual({ deleted: true });
    expect(store.has(`${C}/chart_of_accounts/a1`)).toBe(false);
    expect(store.has(`${C}/chart_of_accounts/a2`)).toBe(true);
  });

  it('activa no se elimina', async () => {
    put('chart_of_accounts/a1', { code: CODE, isActive: true });
    await expect(call(deleteChartAccount)).rejects.toThrow(/inactiva la cuenta/);
  });

  it('con subcuentas no se elimina, aunque no guarden parentCode', async () => {
    put('chart_of_accounts/h', { code: `${CODE}.01` });
    await expect(call(deleteChartAccount)).rejects.toThrow(/subcuentas/);
  });

  it('con asientos no se elimina: con accountCodes, sin él, y anulados', async () => {
    put('journal_entries/j', { accountCodes: [CODE], lines: [] });
    await expect(call(deleteChartAccount)).rejects.toThrow(/asientos/);
    put('journal_entries/j', { status: 'cancelled', lines: [{ accountCode: CODE }] });
    await expect(call(deleteChartAccount)).rejects.toThrow(/asientos/);
  });

  it('busca en todos los asientos, no solo en la primera página', async () => {
    for (let i = 0; i < 1000; i++) put(`journal_entries/a${String(i).padStart(4, '0')}`, { lines: [] });
    put('journal_entries/z', { lines: [{ accountCode: CODE }] });
    await expect(call(deleteChartAccount)).rejects.toThrow(/asientos/);
  });

  it('solo el administrador o el contador', async () => {
    await expect(call(deleteChartAccount, 'seller')).rejects.toThrow(/rol/);
    await expect(call(chartAccountUsage, 'cashier')).rejects.toThrow(/rol/);
  });
});
