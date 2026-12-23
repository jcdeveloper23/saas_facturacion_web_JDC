import {
  aggregateByKey, comboComponentIds, comboInfoFromLines, comboMovementFields, convertPurchaseLine,
  expandInvoiceLines, isStockTracked, parseStockLines, resolvePurchaseFactor, resolveWarehouse, toStockLines,
  weightedAverageCost,
} from '../stock/stock-logic';

const item = (over: Record<string, any> = {}) => ({ type: 'product', trackStock: true, noStock: false, sku: 'SKU', name: 'N', ...over });
const combo = (items: any[]) => ({ type: 'product', isCombo: true, trackStock: false, noStock: true, sku: 'CMB', comboItems: items });

describe('isStockTracked', () => {
  it('solo artículos con existencias', () => {
    expect(isStockTracked(item())).toBe(true);
    expect(isStockTracked(item({ trackStock: false }))).toBe(false);
    expect(isStockTracked(item({ noStock: true }))).toBe(false);
    expect(isStockTracked(item({ type: 'service' }))).toBe(false);
    expect(isStockTracked(combo([]))).toBe(false);
    expect(isStockTracked(undefined)).toBe(false);
  });
});

describe('resolveWarehouse', () => {
  it('primer valor no vacío de la cascada', () => {
    expect(resolveWarehouse('', undefined, 'DEF')).toBe('DEF');
    expect(resolveWarehouse('L', 'F', 'DEF')).toBe('L');
    expect(resolveWarehouse(undefined, 'F', 'DEF')).toBe('F');
    expect(resolveWarehouse(undefined, null, '')).toBeUndefined();
  });
});

describe('expandInvoiceLines', () => {
  const products = new Map<string, any>([
    ['cafe', item({ sku: 'CAF' })],
    ['sand', item({ sku: 'SAN' })],
    ['serv', item({ type: 'service' })],
    ['desayuno', combo([
      { productId: 'cafe', sku: 'CAF', name: 'Café', qty: 1 },
      { productId: 'sand', sku: 'SAN', name: 'Sánduche', qty: 2 },
      { productId: 'serv', sku: 'SRV', name: 'Servicio', qty: 1 },
      { productId: 'desayuno', qty: 1 },   // a sí mismo: se ignora (sin recursión)
      { productId: 'falta', qty: 1 },       // no existe: se reporta
      { productId: 'cafe', qty: 0 },        // cantidad 0: se ignora
    ])],
  ]);

  it('expande el combo con quantity × item.qty en el almacén de la línea', () => {
    const r = expandInvoiceLines(
      [{ productId: 'desayuno', quantity: 3, warehouseCode: 'B2' }],
      products, { invoiceWarehouse: 'B1', defaultWarehouse: 'D', expandCombos: true },
    );
    expect(r.contributions).toEqual([
      expect.objectContaining({ productId: 'cafe', warehouseCode: 'B2', qty: 3, comboProductId: 'desayuno' }),
      expect.objectContaining({ productId: 'sand', warehouseCode: 'B2', qty: 6, comboProductId: 'desayuno' }),
    ]);
    expect(r.contributions[0].combo).toEqual({ comboProductId: 'desayuno', comboSku: 'CMB', comboQty: 3 });
    expect(r.skipped).toEqual([{ productId: 'falta', reason: 'product_not_found', comboProductId: 'desayuno' }]);
  });

  it('sin expandCombos (anulación de facturas viejas) el combo no mueve nada', () => {
    const r = expandInvoiceLines([{ productId: 'desayuno', quantity: 1 }], products, { defaultWarehouse: 'D', expandCombos: false });
    expect(r.contributions).toEqual([]);
  });

  it('líneas directas, servicios, cantidad 0 y almacén por defecto', () => {
    const r = expandInvoiceLines([
      { productId: 'cafe', quantity: 0.1 },
      { productId: 'serv', quantity: 1 },
      { productId: 'cafe', quantity: 0 },
      { description: 'sin artículo', quantity: 1 },
    ], products, { defaultWarehouse: 'D', expandCombos: true });
    expect(r.contributions).toEqual([{ productId: 'cafe', warehouseCode: 'D', qty: 0.1 }]);
  });

  it('sin almacén resoluble se omite y se reporta', () => {
    const r = expandInvoiceLines([{ productId: 'cafe', quantity: 1 }], products, { expandCombos: true });
    expect(r.contributions).toEqual([]);
    expect(r.skipped).toEqual([{ productId: 'cafe', reason: 'warehouse_unresolved' }]);
  });

  it('redondea los productos de decimales', () => {
    const p = new Map<string, any>([['x', item()], ['c', combo([{ productId: 'x', qty: 0.1 }])]]);
    const r = expandInvoiceLines([{ productId: 'c', quantity: 3 }], p, { defaultWarehouse: 'D', expandCombos: true });
    expect(r.contributions[0].qty).toBe(0.3);
  });
});

describe('comboComponentIds', () => {
  it('solo los componentes que faltan por leer', () => {
    const products = new Map<string, any>([
      ['c', combo([{ productId: 'a', qty: 1 }, { productId: 'b', qty: 1 }])],
      ['a', item()],
    ]);
    expect(comboComponentIds([{ productId: 'c' }, { productId: 'a' }], products)).toEqual(['b']);
  });
});

describe('aggregateByKey', () => {
  it('suma por producto|almacén y junta combos', () => {
    const keys = aggregateByKey([
      { productId: 'cafe', warehouseCode: 'B1', qty: 1 },
      { productId: 'cafe', warehouseCode: 'B1', qty: 2, comboProductId: 'd', combo: { comboProductId: 'd', comboSku: 'D', comboQty: 2 } },
      { productId: 'cafe', warehouseCode: 'B1', qty: 1, comboProductId: 'd', combo: { comboProductId: 'd', comboSku: 'D', comboQty: 1 } },
      { productId: 'cafe', warehouseCode: 'B2', qty: 5 },
    ]);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toMatchObject({ key: 'cafe|B1', qty: 4, hasDirect: true, combos: [{ comboProductId: 'd', comboSku: 'D', comboQty: 3 }] });
    expect(keys[1]).toMatchObject({ key: 'cafe|B2', qty: 5, hasDirect: true, combos: [] });
    expect(comboMovementFields(keys[0])).toEqual({
      comboProductId: 'd', comboSku: 'D', comboQty: 3, comboSources: [{ comboProductId: 'd', comboSku: 'D', comboQty: 3 }],
    });
    expect(comboMovementFields(keys[1])).toEqual({});
  });

  it('desde stockLines toma SKU y cantidad de combos de las líneas', () => {
    const saved = parseStockLines([
      { productId: 'cafe', warehouseCode: 'B1', qty: 2, comboProductId: 'd' },
      { productId: '', warehouseCode: 'B1', qty: 1 },
      { productId: 'x', warehouseCode: 'B1', qty: 0 },
    ])!;
    expect(saved).toHaveLength(1);
    const keys = aggregateByKey(saved, comboInfoFromLines([{ productId: 'd', productSku: 'DES', quantity: 2 }]));
    expect(comboMovementFields(keys[0])).toEqual({ comboProductId: 'd', comboSku: 'DES', comboQty: 2 });
  });

  it('parseStockLines distingue ausente de vacío', () => {
    expect(parseStockLines(undefined)).toBeUndefined();
    expect(parseStockLines([])).toEqual([]);
  });

  it('toStockLines no guarda el objeto combo', () => {
    expect(toStockLines([
      { productId: 'a', warehouseCode: 'W', qty: 1, comboProductId: 'c', combo: { comboProductId: 'c', comboSku: 'C', comboQty: 1 } },
      { productId: 'b', warehouseCode: 'W', qty: 2 },
    ])).toEqual([
      { productId: 'a', warehouseCode: 'W', qty: 1, comboProductId: 'c' },
      { productId: 'b', warehouseCode: 'W', qty: 2 },
    ]);
  });
});

describe('unidades de compra', () => {
  const caja = item({ purchaseUnitCode: 'CAJA', saleUnitCode: 'UND', purchaseUnitFactor: 12 });

  it('aplica el factor del artículo por defecto', () => {
    expect(resolvePurchaseFactor({ qty: 2 }, caja)).toBe(12);
    expect(convertPurchaseLine(2, 24, 12)).toEqual({ qty: 24, unitCost: 2, factor: 12, purchaseQty: 2 });
  });

  it('sin factor, factor 1 o inválido: no convierte', () => {
    expect(resolvePurchaseFactor({}, item())).toBe(1);
    expect(resolvePurchaseFactor({}, item({ purchaseUnitFactor: 0.5 }))).toBe(1);
    expect(resolvePurchaseFactor({}, item({ purchaseUnitFactor: 'x' }))).toBe(1);
    expect(convertPurchaseLine(3, 5, 1)).toEqual({ qty: 3, unitCost: 5, factor: 1 });
  });

  it('no aplica dos veces si la línea ya viene en unidades de venta', () => {
    expect(resolvePurchaseFactor({ qtyInSaleUnits: true }, caja)).toBe(1);
    expect(resolvePurchaseFactor({ unitCode: 'UND' }, caja)).toBe(1);
    expect(resolvePurchaseFactor({ unitCode: 'CAJA' }, caja)).toBe(12);
    expect(resolvePurchaseFactor({ purchaseUnitFactor: 1 }, caja)).toBe(1);
    expect(resolvePurchaseFactor({ purchaseUnitFactor: 6 }, caja)).toBe(6);
  });

  it('costo unitario a 4 decimales', () => {
    expect(convertPurchaseLine(1, 10, 3).unitCost).toBe(3.3333);
  });
});

describe('weightedAverageCost', () => {
  it('promedio ponderado; sin costo se queda el actual', () => {
    expect(weightedAverageCost(10, 2, 10, 4)).toBe(3);
    expect(weightedAverageCost(10, 2, 10, 0)).toBe(2);
    expect(weightedAverageCost(0, 0, 0, 5)).toBe(0);
  });
});
