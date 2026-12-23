/**
 * category-accounts.test.ts — la cascada artículo → categoría → empresa
 * (2026-12-23) y su efecto en los asientos de factura, NC y compra.
 */

import {
  CategoryAccountResolver, CategoryDefaults, FamilyForAccounts, ProductForAccounts,
  candidateCodes, familyAccountKey, productVatPct, splitSalesBase,
} from '../accounting/utils/category-accounts';
import { buildInvoiceLines, InvoiceDoc } from '../accounting/generate-journal-entry-from-invoice';
import { buildCreditNoteLines, CreditNoteDoc } from '../accounting/generate-journal-entry-from-credit-note';
import { buildPurchaseEntryLines, ProductKind } from '../accounting/utils/purchase-entry';

const defaults: CategoryDefaults = {
  inventory:   { code: '1.1.03.001', name: 'Inventario de Mercaderías' },
  cogs:        { code: '5.1.01.001', name: 'Costo de Ventas' },
  sales15:     { code: '4.1.01.001', name: 'Ventas 15% IVA' },
  sales0:      { code: '4.1.01.002', name: 'Ventas 0% IVA' },
  salesExempt: { code: '4.1.01.003', name: 'Ventas Exentas' },
};
const mapping = {
  ...defaults,
  ivaCollected:       { code: '2.1.04.001', name: 'IVA en Ventas' },
  accountsReceivable: { code: '1.1.02.001', name: 'CxC' },
};

const families = new Map<string, FamilyForAccounts>([
  ['beb', { name: 'Bebidas', accounts: {
    inventoryTaxed: '1.1.03.010', inventoryZero: '1.1.03.011',
    salesTaxed: '4.1.01.010', salesZero: '4.1.01.011',
    costTaxed: '5.1.01.010', costZero: '5.1.01.011',
  } }],
  ['mala', { name: 'Mala', accounts: { salesTaxed: '9.9.99', inventoryTaxed: '1.1' } }],
  ['vacia', { name: 'Vacía' }],
]);
const products = new Map<string, ProductForAccounts>([
  ['cola', { familyId: 'beb', taxRate: 15 }],
  ['agua', { familyId: 'beb', taxRate: 0 }],
  ['propio', { familyId: 'beb', purchaseAccountCode: '1.1.03.099' }],
  ['propioMalo', { familyId: 'beb', purchaseAccountCode: 'NOEXISTE' }],
  ['malo', { familyId: 'mala' }],
  ['suelto', {}],
  ['vacio', { familyId: 'vacia' }],
]);
// El plan: solo los códigos válidos (existen, activos y de movimiento).
const chart = new Map<string, string>([
  ['1.1.03.010', 'Inv. bebidas'], ['1.1.03.011', 'Inv. bebidas 0%'],
  ['4.1.01.010', 'Ventas bebidas'], ['4.1.01.011', 'Ventas bebidas 0%'],
  ['5.1.01.010', 'Costo bebidas'], ['5.1.01.011', 'Costo bebidas 0%'],
  ['1.1.03.099', 'Inv. propio'],
]);
const resolver = () => new CategoryAccountResolver(products, families, chart, defaults);

const cuadra = (lines: { debit: number; credit: number }[]) =>
  Math.abs(lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.005;

describe('cascada de cuentas', () => {
  it('clave de la categoría según el IVA', () => {
    expect(familyAccountKey('sales', 15)).toBe('salesTaxed');
    expect(familyAccountKey('sales', 5)).toBe('salesTaxed');
    expect(familyAccountKey('cost', 0)).toBe('costZero');
    expect(familyAccountKey('inventory', -1)).toBe('inventoryZero');
  });

  it('categoría según el IVA de la línea', () => {
    const r = resolver();
    expect(r.resolve('sales', 'cola', 15)).toEqual({ account: { code: '4.1.01.010', name: 'Ventas bebidas' }, source: 'family' });
    expect(r.resolve('sales', 'cola', 0).account.code).toBe('4.1.01.011');
    expect(r.resolve('cost', 'agua', 0).account.code).toBe('5.1.01.011');
    expect(r.resolve('inventory', 'cola', 15).account.code).toBe('1.1.03.010');
  });

  it('la cuenta propia del artículo manda solo en inventario', () => {
    const r = resolver();
    expect(r.resolve('inventory', 'propio', 15)).toEqual({ account: { code: '1.1.03.099', name: 'Inv. propio' }, source: 'product' });
    expect(r.resolve('sales', 'propio', 15).account.code).toBe('4.1.01.010');
    expect(r.resolve('cost', 'propio', 15).account.code).toBe('5.1.01.010');
  });

  it('cuenta propia inválida: baja a la categoría y lo anota', () => {
    const r = resolver();
    expect(r.resolve('inventory', 'propioMalo', 15).account.code).toBe('1.1.03.010');
    expect(r.warnings.join()).toContain('NOEXISTE');
  });

  it('cuenta de categoría inválida o agrupadora: la de la empresa, y lo anota', () => {
    const r = resolver();
    expect(r.resolve('sales', 'malo', 15)).toEqual({ account: defaults.sales15, source: 'default' });
    expect(r.resolve('inventory', 'malo', 15).account).toEqual(defaults.inventory);
    expect(r.warnings).toHaveLength(2);
  });

  it('sin categoría, sin cuentas o sin artículo: lo de siempre', () => {
    const r = resolver();
    expect(r.resolve('sales', 'suelto', 15).account).toEqual(defaults.sales15);
    expect(r.resolve('sales', 'vacio', 0).account).toEqual(defaults.sales0);
    expect(r.resolve('cost', null, 15).account).toEqual(defaults.cogs);
    expect(r.resolve('sales', 'cola', -1).account).toEqual(defaults.salesExempt);
    expect(r.warnings).toEqual([]);
  });

  it('IVA del artículo', () => {
    expect(productVatPct({ taxRate: 0 })).toBe(0);
    expect(productVatPct({ taxRateCode: 'VAT0' })).toBe(0);
    expect(productVatPct({})).toBe(15);
    expect(productVatPct(undefined)).toBe(15);
  });

  it('solo valida contra el plan los códigos que aparecen', () => {
    const codes = candidateCodes(new Map([['x', { purchaseAccountCode: ' 1.2 ' }]]), new Map([['f', { accounts: { costZero: '5.5' } }]]));
    expect(codes.sort()).toEqual(['1.2', '5.5']);
  });
});

describe('splitSalesBase', () => {
  it('todas a la misma cuenta: una parte con la base entera', () => {
    const p = splitSalesBase(15, 100, [{ productId: 'suelto', vatPct: 15, base: 60 }, { vatPct: 15, base: 40 }], resolver());
    expect(p).toEqual([{ account: defaults.sales15, amount: 100 }]);
  });

  it('reparte al centavo entre cuentas y suma la base', () => {
    const p = splitSalesBase(15, 100, [
      { productId: 'cola', vatPct: 15, base: 33.33 },
      { productId: 'suelto', vatPct: 15, base: 66.67 },
      { productId: 'agua', vatPct: 0, base: 999 },
    ], resolver());
    expect(p.map((x) => x.account.code)).toEqual(['4.1.01.010', '4.1.01.001']);
    expect(p.reduce((s, x) => s + x.amount, 0)).toBeCloseTo(100, 10);
    expect(p[0].amount).toBe(33.33);
  });
});

const invoice = (lines: InvoiceDoc['lines']): InvoiceDoc => ({
  status: 'issued', fullNumber: '001-001-000000001', date: undefined as any, customerId: 'c', customerName: 'Cliente',
  netAmount: 0, vatAmount: 0, total: 0, vatSummary: [], lines, fiscalYear: '2026',
});

describe('asiento de factura con categorías', () => {
  it('sin categorías ni cuenta propia: idéntico a antes', () => {
    const inv = invoice([
      { productId: 'suelto', description: 'A', quantity: 2, unitPrice: 50, subtotal: 100, vatPct: 15, vatAmount: 15, total: 115, averageCost: 30 },
      { description: 'B', quantity: 1, unitPrice: 20, subtotal: 20, vatPct: 0, vatAmount: 0, total: 20 },
    ]);
    inv.total = 135;
    inv.vatSummary = [{ vatPct: 0, taxableBase: 20, vatAmount: 0 }, { vatPct: 15, taxableBase: 100, vatAmount: 15 }];
    const lines = buildInvoiceLines(inv, mapping, resolver());
    expect(lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([
      ['1.1.02.001', 135, 0],
      ['4.1.01.002', 0, 20],
      ['4.1.01.001', 0, 100],
      ['2.1.04.001', 0, 15],
      ['5.1.01.001', 60, 0],
      ['1.1.03.001', 0, 60],
    ]);
  });

  it('con categoría: venta, costo e inventario de la categoría y cuadra', () => {
    const inv = invoice([
      { productId: 'cola', description: 'Cola', quantity: 1, unitPrice: 80, subtotal: 80, vatPct: 15, vatAmount: 12, total: 92, averageCost: 50 },
      { productId: 'suelto', description: 'Otro', quantity: 1, unitPrice: 20, subtotal: 20, vatPct: 15, vatAmount: 3, total: 23 },
      { productId: 'propio', description: 'Propio', quantity: 2, unitPrice: 0, subtotal: 0, vatPct: 15, vatAmount: 0, total: 0, averageCost: 5 },
    ]);
    inv.total = 115;
    inv.vatSummary = [{ vatPct: 15, taxableBase: 100, vatAmount: 15 }];
    const lines = buildInvoiceLines(inv, mapping, resolver());
    const by = (code: string) => lines.filter((l) => l.accountCode === code);
    expect(by('4.1.01.010')[0].credit).toBe(80);
    expect(by('4.1.01.001')[0].credit).toBe(20);
    expect(by('5.1.01.010').map((l) => l.debit)).toEqual([50, 10]);
    expect(by('1.1.03.010')[0].credit).toBe(50);
    expect(by('1.1.03.099')[0].credit).toBe(10);
    expect(cuadra(lines)).toBe(true);
  });
});

describe('asiento de NC con categorías', () => {
  it('revierte con las mismas cuentas que la factura', () => {
    const nc: CreditNoteDoc = {
      status: 'issued', isCreditNote: true, fullNumber: 'NC1', date: undefined as any, customerName: 'Cliente',
      subtotal: 10, vatAmount: 0, total: 10, taxableBase: 10,
      vatSummary: [{ vatPct: 0, taxableBase: 10, vatAmount: 0 }],
      lines: [{ productId: 'agua', description: 'Agua', quantity: 1, unitPrice: 10, lineTotal: 10, taxRate: 0, taxAmount: 0, averageCost: 4 }],
    };
    const lines = buildCreditNoteLines(nc, mapping, resolver());
    expect(lines.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([
      ['1.1.02.001', 0, 10],
      ['4.1.01.011', 10, 0],
      ['1.1.03.011', 4, 0],
      ['5.1.01.011', 0, 4],
    ]);
  });
});

describe('asiento de compra: inventario de la categoría', () => {
  const kinds = new Map<string, ProductKind>([
    ['cola', { trackStock: true, familyId: 'beb', taxRate: 15 }],
    ['propio', { trackStock: true, familyId: 'beb', purchaseAccountCode: '1.1.03.099' }],
    ['serv', { trackStock: false, type: 'service', familyId: 'beb' }],
  ]);
  const accounts = {
    inventory: defaults.inventory,
    purchaseExpense: { code: '5.1.02.001', name: 'Compras' },
    ivaCredit: { code: '1.1.05.001', name: 'IVA compras' },
    accountsPayable: { code: '2.1.01.001', name: 'CxP' },
  };
  const r = resolver();
  const inventoryFor = (l: Record<string, any>) => r.resolve('inventory', l.productId, Number(l.taxRate ?? 15)).account;

  it('línea de inventario sin cuenta propia → categoría; la propia y el gasto no cambian', () => {
    const out = buildPurchaseEntryLines({
      fullNumber: 'C1', subtotal: 60, totalTax: 0,
      lines: [
        { productId: 'cola', qty: 1, unitCost: 10, subtotal: 10, taxRate: 0 },
        { productId: 'propio', qty: 1, unitCost: 20, subtotal: 20 },
        { productId: 'serv', qty: 1, unitCost: 30, subtotal: 30 },
      ],
    }, kinds, accounts, new Map([['1.1.03.099', 'Inv. propio']]), inventoryFor);
    expect(out.map((l) => [l.accountCode, l.debit])).toEqual([
      ['1.1.03.011', 10], ['1.1.03.099', 20], ['5.1.02.001', 30], ['2.1.01.001', 0],
    ]);
  });

  it('sin callback: como antes', () => {
    const out = buildPurchaseEntryLines({ fullNumber: 'C1', lines: [{ productId: 'cola', qty: 1, unitCost: 10, subtotal: 10 }] },
      kinds, accounts, new Map());
    expect(out[0].accountCode).toBe('1.1.03.001');
  });
});
