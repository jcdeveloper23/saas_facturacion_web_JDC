/**
 * warehouse-stock-rows.test.ts — filas de warehouseStockReport (2026-12-29).
 */

import { buildWarehouseStockRows, productIdFromStockPath } from '../stock/warehouse-stock-rows';

describe('existencias por bodega', () => {
  it('solo acepta rutas de existencias de la empresa', () => {
    expect(productIdFromStockPath('companies/c1/products/p1/stocks/B1', 'c1')).toBe('p1');
    expect(productIdFromStockPath('companies/c10/products/p1/stocks/B1', 'c1')).toBeNull();
    expect(productIdFromStockPath('companies/c1/other/p1/stocks/B1', 'c1')).toBeNull();
    expect(productIdFromStockPath('companies/c1/products/p1', 'c1')).toBeNull();
  });

  it('une la existencia con su artículo y completa lo que falta', () => {
    const products = new Map<string, Record<string, unknown>>([
      ['p1', { sku: 'A1', name: 'TORNILLO', familyName: 'Ferretería', averageCost: 0.5, isActive: true }],
      ['p2', { sku: 'B2', name: 'ARANDELA', costPrice: 0.2 }],
    ]);
    const rows = buildWarehouseStockRows(products, [
      { productId: 'p1', id: 'B2', data: { qty: 3, stockMin: 5, shelf: 'A' } },
      { productId: 'p1', id: 'B1', data: { warehouseName: 'Matriz', qty: 10, reserved: 2 } },
      { productId: 'p2', id: 'B1', data: { qty: 1, available: 1 } },
      { productId: 'p9', id: 'B1', data: { qty: 99 } }, // artículo que no controla stock
    ], new Map([['B2', 'Sucursal']]));

    expect(rows.map(r => `${r.sku}@${r.warehouseName}`)).toEqual(['B2@B1', 'A1@Matriz', 'A1@Sucursal']);
    const matriz = rows[1];
    expect(matriz.available).toBe(8);
    expect(matriz.unitCost).toBe(0.5);
    expect(rows[0].unitCost).toBe(0.2);
    expect(rows[2].stockMin).toBe(5);
    expect(rows[2].shelf).toBe('A');
  });
});
