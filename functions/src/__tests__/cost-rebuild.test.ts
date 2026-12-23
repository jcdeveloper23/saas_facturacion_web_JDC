/**
 * cost-rebuild.test.ts — la fórmula del recálculo de costos del servidor
 * (2026-12-23) tiene que dar lo mismo que `rebuildAverageCost` de Conectate
 * (lib/features/accounting/inventory/costs/cost_rebuild.dart). Los valores
 * esperados están calculados a mano con la fórmula de Dart: redondeo a 4
 * decimales en cada entrada con costo, existencia negativa como cero.
 */

import {
  moveFromMap, readJobScope, rebuildAverageCost, shouldApplyAverage, skipsKardex, toNum,
} from '../stock/cost-rebuild';

const m = (qtyDelta: number, unitCost: number) => ({ qtyDelta, unitCost });

describe('rebuildAverageCost (igual que Conectate)', () => {
  it('promedio ponderado con redondeo a 4 decimales en cada paso', () => {
    // 10 × 1 → 1; +5 × 2 → (10 + 10) / 15 = 1.33333… → 1.3333;
    // −3 (venta, no cambia); +3 × 1.5 → (12 × 1.3333 + 4.5) / 15 = 1.36664 → 1.3666
    const r = rebuildAverageCost([m(10, 1), m(5, 2), m(-3, 1.3333), m(3, 1.5)]);
    expect(r.averageCost).toBe(1.3666);
    expect(r.lastEntryCost).toBe(1.5);
    expect(r.qty).toBe(15);
    expect(r.moves).toBe(4);
    expect(r.costedEntries).toBe(3);
  });

  it('las entradas sin costo no mueven el promedio pero sí la existencia', () => {
    // 4 × 10 → 10; +6 sin costo (qty 10); +10 × 20 → (10×10 + 200) / 20 = 15
    const r = rebuildAverageCost([m(4, 10), m(6, 0), m(10, 20)]);
    expect(r.averageCost).toBe(15);
    expect(r.costedEntries).toBe(2);
  });

  it('existencia negativa cuenta como cero', () => {
    // −5 primero (qty −5); +2 × 7 → prev 0 → 7; qty −3; +3 × 9 → prev 0 → 9
    const r = rebuildAverageCost([m(-5, 0), m(2, 7), m(3, 9)]);
    expect(r.averageCost).toBe(9);
    expect(r.qty).toBe(0);
  });

  it('sin movimientos: el promedio de partida', () => {
    expect(rebuildAverageCost([], 3.5)).toEqual({ averageCost: 3.5, lastEntryCost: 0, qty: 0, moves: 0, costedEntries: 0 });
  });

  it('un tercio: 0.3333, como Dart', () => {
    expect(rebuildAverageCost([m(3, 1), m(0.0, 5), m(6, 0)]).averageCost).toBe(1);
    expect(rebuildAverageCost([m(1, 1), m(2, 0), m(0, 0)]).averageCost).toBe(1);
    expect(rebuildAverageCost([m(2, 0.5), m(1, 0)]).averageCost).toBe(0.5);
    expect(rebuildAverageCost([m(3, 0.1), m(3, 0.6)]).averageCost).toBe(0.35);
    expect(rebuildAverageCost([m(1, 1), m(2, 0.000001)]).averageCost).toBe(0.3333);
  });
});

describe('lectura del kardex', () => {
  it('números como en Dart (_toDouble)', () => {
    expect(toNum('1,5')).toBe(1.5);
    expect(toNum('x')).toBe(0);
    expect(toNum(null)).toBe(0);
    expect(toNum('')).toBe(0);
    expect(moveFromMap({ qtyDelta: '2', unitCost: 3 })).toEqual({ qtyDelta: 2, unitCost: 3 });
  });
});

describe('cuándo se escribe', () => {
  const r = rebuildAverageCost([m(1, 2)]);
  it('distinto, completo y con alguna entrada con costo', () => {
    expect(shouldApplyAverage(r, 1, false)).toBe(true);
    expect(shouldApplyAverage(r, 2, false)).toBe(false);
    expect(shouldApplyAverage(r, 1, true)).toBe(false);
    expect(shouldApplyAverage(rebuildAverageCost([m(5, 0)]), 1, false)).toBe(false);
  });

  it('servicios, combos y sin stock no tienen kardex', () => {
    expect(skipsKardex({ type: 'service' })).toBe(true);
    expect(skipsKardex({ isCombo: true })).toBe(true);
    expect(skipsKardex({ noStock: true })).toBe(true);
    expect(skipsKardex({ type: 'product', trackStock: true })).toBe(false);
  });
});

describe('alcance del trabajo', () => {
  it('valida y limpia', () => {
    expect(readJobScope({ scope: 'all' })).toEqual({ scope: 'all' });
    expect(readJobScope({ scope: 'family', familyId: ' F ' })).toEqual({ scope: 'family', familyId: 'F' });
    expect(readJobScope({ scope: 'family' })).toBe('Falta la categoría.');
    expect(readJobScope({ scope: 'products', productIds: ['a', 'a', 'b/c', '', 'd'] })).toEqual({ scope: 'products', productIds: ['a', 'd'] });
    expect(typeof readJobScope({ scope: 'products', productIds: [] })).toBe('string');
    expect(typeof readJobScope({ scope: 'x' })).toBe('string');
  });
});
