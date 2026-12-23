/**
 * stock-document-entry.test.ts — asiento de Ingreso, Baja y Toma física de
 * inventario, y cuándo se genera o se reversa (2026-12-23).
 */

import {
  buildStockDocumentEntryLines, lineDirection, stockDocAction, stockDocConcept,
} from '../accounting/utils/stock-document-entry';
import { invertEntryLines } from '../accounting/generate-reversal-entry';

const inv = { code: '1.1.03.001', name: 'Inventario' };
const invBeb = { code: '1.1.03.010', name: 'Inv. bebidas' };
const transit = { code: '2.1.09.001', name: 'Cuenta transitoria inventarios' };
const inventoryFor = (pid?: string) => (pid === 'cola' ? invBeb : inv);

const rows = (lines: ReturnType<typeof buildStockDocumentEntryLines>) =>
  lines.map((l) => [l.accountCode, l.debit, l.credit]);
const cuadra = (lines: { debit: number; credit: number }[]) =>
  Math.abs(lines.reduce((s, l) => s + l.debit - l.credit, 0)) < 0.005;

describe('asiento de documentos de stock', () => {
  it('ingreso: Debe inventario por cuenta / Haber contrapartida', () => {
    const lines = buildStockDocumentEntryLines({
      type: 'receipt', number: 'ING-000001', reason: 'Sobrante',
      lines: [
        { productId: 'cola', qtyDelta: 3, unitCost: 1.333 },
        { productId: 'pan', qtyDelta: 2, unitCost: 5 },
        { productId: 'pan2', qtyDelta: 1, unitCost: 2.5 },
      ],
    }, inventoryFor, transit);
    expect(rows(lines)).toEqual([
      ['1.1.03.010', 4, 0],
      ['1.1.03.001', 12.5, 0],
      ['2.1.09.001', 0, 16.5],
    ]);
    expect(lines[0].description).toBe('Inventario — Ingreso de inventario ING-000001 — Sobrante');
    expect(cuadra(lines)).toBe(true);
  });

  it('baja: al revés (qtyDelta negativo, valor absoluto)', () => {
    const lines = buildStockDocumentEntryLines({
      type: 'issue', number: 'EGR-000001', lines: [{ productId: 'pan', qtyDelta: -4, unitCost: 2.25 }],
    }, inventoryFor, transit);
    expect(rows(lines)).toEqual([['2.1.09.001', 9, 0], ['1.1.03.001', 0, 9]]);
  });

  it('toma física: por el signo de cada diferencia, neteado por cuenta', () => {
    const lines = buildStockDocumentEntryLines({
      type: 'physicalCount', number: 'TF-000001',
      lines: [
        { productId: 'cola', qtyDelta: 2, unitCost: 10 },   // sobrante 20
        { productId: 'pan', qtyDelta: -3, unitCost: 4 },    // faltante 12
        { productId: 'pan2', qtyDelta: 1, unitCost: 5 },    // sobrante 5 (misma cuenta que pan)
      ],
    }, inventoryFor, transit);
    expect(rows(lines)).toEqual([
      ['1.1.03.010', 20, 0],
      ['2.1.09.001', 0, 13],
      ['1.1.03.001', 0, 7],
    ]);
    expect(cuadra(lines)).toBe(true);
  });

  it('sin costo o diferencias que se compensan: nada', () => {
    expect(buildStockDocumentEntryLines({ type: 'receipt', lines: [{ productId: 'pan', qtyDelta: 5, unitCost: 0 }] }, inventoryFor, transit)).toEqual([]);
    expect(buildStockDocumentEntryLines({
      type: 'physicalCount', lines: [{ productId: 'pan', qtyDelta: 1, unitCost: 3 }, { productId: 'pan2', qtyDelta: -1, unitCost: 3 }],
    }, inventoryFor, transit)).toEqual([]);
  });

  it('tipo desconocido: lanza', () => {
    expect(() => buildStockDocumentEntryLines({ type: 'transfer', lines: [] }, inventoryFor, transit)).toThrow();
  });

  it('dirección de cada línea', () => {
    expect(lineDirection('receipt', 2)).toBe(1);
    expect(lineDirection('issue', -2)).toBe(-1);
    expect(lineDirection('physicalCount', -0.5)).toBe(-1);
    expect(lineDirection('physicalCount', 0)).toBe(0);
  });

  it('concepto', () => {
    expect(stockDocConcept({ type: 'issue', number: 'EGR-000002' })).toBe('Baja de inventario EGR-000002');
    expect(stockDocConcept({ type: 'physicalCount', number: 'TF-000001', reason: ' Cierre ' }))
      .toBe('Toma física de inventario TF-000001 — Cierre');
  });

  it('anulación: la reversa invierte cada línea y sigue cuadrando', () => {
    const lines = buildStockDocumentEntryLines({ type: 'receipt', number: 'ING-1', lines: [{ productId: 'pan', qtyDelta: 2, unitCost: 3 }] }, inventoryFor, transit)
      .map((l) => ({ ...l, id: 'x', costCenterId: null, costCenterName: null }));
    const rev = invertEntryLines(lines);
    expect(rev.map((l) => [l.accountCode, l.debit, l.credit])).toEqual([['1.1.03.001', 0, 6], ['2.1.09.001', 6, 0]]);
    expect(rev[0].description).toContain('[REVERSA]');
  });
});

describe('stockDocAction: cuándo contabilizar', () => {
  it('creado ya aplicado o draft → applied: asiento', () => {
    expect(stockDocAction(undefined, { status: 'applied' })).toBe('entry');
    expect(stockDocAction({ status: 'draft' }, { status: 'applied' })).toBe('entry');
  });

  it('la escritura de journalEntryId o de un adjunto no vuelve a disparar', () => {
    expect(stockDocAction({ status: 'applied' }, { status: 'applied', journalEntryId: 'J' })).toBeNull();
    expect(stockDocAction({ status: 'applied' }, { status: 'applied', attachments: [] })).toBeNull();
    expect(stockDocAction({ status: 'draft' }, { status: 'draft' })).toBeNull();
  });

  it('anulado con asiento: reversa; sin asiento o ya reversado: nada', () => {
    expect(stockDocAction({ status: 'applied', journalEntryId: 'J' }, { status: 'void', journalEntryId: 'J' })).toBe('reversal');
    expect(stockDocAction({ status: 'applied' }, { status: 'void' })).toBeNull();
    expect(stockDocAction({ status: 'void', journalEntryId: 'J' }, { status: 'void', journalEntryId: 'J', reversalEntryId: 'R' })).toBeNull();
  });

  it('borrado: nada', () => {
    expect(stockDocAction({ status: 'applied' }, undefined)).toBeNull();
  });
});
