/** portal-collect-invoices.test.ts — cobro automático de facturas internas de Mi Buseta (2026-12-07). */

// ─── Firestore en memoria (lo justo para estas callables) ─────────────────────
const store = new Map<string, Record<string, any>>();
const mockDelete = Symbol('delete');
let autoId = 0;

class MockTimestamp {
  constructor(private d: Date) {}
  toDate() { return this.d; }
  static fromDate(d: Date) { return new MockTimestamp(d); }
  static now() { return new MockTimestamp(new Date('2026-10-16T20:00:00Z')); }
}

function snap(path: string) {
  const data = store.get(path);
  return {
    id: path.split('/').pop()!,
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

import { portalCollectInvoices, portalListBankAccounts } from '../channel-portal/portal-collect-invoices';
import { voidCashVoucher } from '../accounting/cash-vouchers/cash-voucher-callables';

const C = 'companies/c1';
const KEY = '1'.repeat(49);
const EXT = 'mibuseta:bill:7';
const channel = { auth: { uid: 'mibuseta-integration', token: { role: 'channel_admin', channelId: 'mi-buseta' } } };
const accountant = { auth: { uid: 'u1', token: { role: 'accountant', companyId: 'c1' } } };
const run = (fn: any, data: any, req: any = channel) => fn.run({ ...req, data });
const req = { companyId: 'c1', bankAccountId: 'b1', documents: [{ accessKey: KEY, externalId: EXT }] };
const collect = async () => (await run(portalCollectInvoices, req)).results[0];
const vouchers = () => [...store.keys()].filter((k) => k.startsWith(`${C}/cashVouchers/`));
const inv = () => store.get(`${C}/invoices/${KEY}`)!;
const patch = (d: Record<string, any>) => store.set(`${C}/invoices/${KEY}`, { ...inv(), ...d });

beforeEach(() => {
  store.clear();
  store.set('channels/mi-buseta', { isActive: true, status: 'active' });
  store.set(C, { channelId: 'mi-buseta' });
  store.set(`${C}/accounting_periods/y`, { year: 2026, status: 'open' });
  store.set(`${C}/bank_accounts/b1`, { bankName: 'Pichincha', accountNumber: '2200123456', linkedGlCode: '1.1.01.003', linkedGlName: 'Bancos', isActive: true });
  store.set(`${C}/bank_accounts/b2`, { bankName: 'Vieja', linkedGlCode: '1.1.01.004', isActive: false });
  store.set(`${C}/journal_entries/jeV`, { status: 'posted', lines: [
    { accountCode: '1.1.02.005', accountName: 'CxC', debit: 75, credit: 0 }, { accountCode: '4.1.01.001', debit: 0, credit: 75 }] });
  store.set(`${C}/invoices/${KEY}`, { fullNumber: '001-001-000000020', status: 'issued', sriStatus: 'authorized', isPaid: false,
    total: 75, customerName: 'Padre', customerTaxId: '0912345678', date: MockTimestamp.fromDate(new Date('2026-10-02T17:00:00Z')),
    accountingEntryId: 'jeV', origin: 'mi-buseta', externalId: EXT, paymentMethods: [{ code: '20', amount: 75 }] });
});

describe('portalCollectInvoices', () => {
  it('cobra todo el saldo con fecha de la factura, y repetir no cobra dos veces', async () => {
    const r = await collect();
    expect(r).toMatchObject({ status: 'collected', number: 'RC-2026-000001' });
    const v = store.get(`${C}/cashVouchers/${r.voucherId}`)!;
    expect(v).toMatchObject({ kind: 'ingreso', totalCents: 7500, paymentMethodCode: '20', bankAccountId: 'b1', source: 'portalCollectInvoices' });
    expect(v.date.toDate().toISOString().slice(0, 10)).toBe('2026-10-02');
    expect(inv()).toMatchObject({ isPaid: true, status: 'paid', autoCollected: { voucherId: r.voucherId } });
    expect(store.get(`${C}/journal_entries/${r.entryId}`)!.lines.map((l: any) => [l.accountCode, l.debit, l.credit]))
      .toEqual([['1.1.01.003', 75, 0], ['1.1.02.005', 0, 75]]);
    expect(await collect()).toMatchObject({ status: 'collected', voucherId: r.voucherId });
    expect(vouchers()).toHaveLength(1);
  });

  it('si el contador anula el recibo, no se vuelve a cobrar', async () => {
    const r = await collect();
    await run(voidCashVoucher, { companyId: 'c1', voucherId: r.voucherId, reason: 'Error de prueba' }, accountant);
    expect(inv().isPaid).toBe(false);
    await collect();
    expect(vouchers()).toHaveLength(1);
    expect(inv().isPaid).toBe(false);
  });

  it.each([
    ['anulada', { isVoid: true, status: 'void' }], ['ya cobrada', { isPaid: true, status: 'paid' }],
    ['con abono', { cashVouchersApplied: { cents: 100, count: 1, lastId: 'x' } }], ['de otro origen', { origin: 'otro' }],
    ['de otra factura', { externalId: 'mibuseta:bill:8' }],
  ])('%s: se omite', async (_n, d) => {
    patch(d);
    expect((await collect()).status).toBe('skipped');
    expect(vouchers()).toHaveLength(0);
  });

  it('con nota de crédito se omite', async () => {
    store.set(`${C}/invoices/nc`, { isCreditNote: true, rectifiedInvoiceNumber: '001-001-000000020' });
    expect((await collect()).status).toBe('skipped');
  });

  it('sin asiento, sin ejercicio abierto o con banco inactivo: se reintenta', async () => {
    patch({ accountingEntryId: null });
    expect((await collect()).status).toBe('retry');
    patch({ accountingEntryId: 'jeV' });
    store.set(`${C}/accounting_periods/y`, { year: 2026, status: 'closed' });
    expect((await collect()).status).toBe('retry');
    store.set(`${C}/accounting_periods/y`, { year: 2026, status: 'open' });
    expect((await run(portalCollectInvoices, { ...req, bankAccountId: 'b2' })).results[0].status).toBe('retry');
    expect(vouchers()).toHaveLength(0);
  });

  it('permisos: ni usuarios de empresa, ni otro canal, ni empresa de otro canal', async () => {
    await expect(run(portalCollectInvoices, req, accountant)).rejects.toThrow();
    await expect(run(portalCollectInvoices, req, { auth: { uid: 'x', token: { role: 'channel_admin', channelId: 'conectate' } } })).rejects.toThrow();
    store.set(C, { channelId: 'directo' });
    await expect(run(portalCollectInvoices, req)).rejects.toThrow();
  });

  it('lista solo las cuentas que sirven', async () => {
    expect(await run(portalListBankAccounts, { companyId: 'c1' })).toEqual({ accounts: [{ id: 'b1', name: 'Pichincha ****3456' }] });
  });
});
