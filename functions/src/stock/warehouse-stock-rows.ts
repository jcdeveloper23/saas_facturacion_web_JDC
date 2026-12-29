/**
 * warehouse-stock-rows.ts — arma las filas de `warehouseStockReport`
 * (2026-12-29): las existencias de cada artículo en cada bodega
 * (`products/{id}/stocks/{bodega}`) con los datos del artículo. Puro, para
 * las pruebas.
 */

type Doc = Record<string, unknown>;

export interface WarehouseStockRow {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  isActive: boolean;
  /** Costo promedio del artículo, o el de la ficha si aún no hay promedio. */
  unitCost: number;
  warehouseCode: string;
  warehouseName: string;
  qty: number;
  reserved: number;
  available: number;
  stockMin: number;
  stockMax: number;
  location: string;
  shelf: string;
  row: string;
  column: string;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};
const txt = (v: unknown): string => (v === undefined || v === null ? '' : String(v)).trim();

/** `companies/{cid}/products/{pid}/stocks/{bodega}` → pid, o null si no es de [companyId]. */
export function productIdFromStockPath(path: string, companyId: string): string | null {
  const p = path.split('/');
  if (p.length !== 6 || p[0] !== 'companies' || p[1] !== companyId || p[2] !== 'products' || p[4] !== 'stocks') {
    return null;
  }
  return p[3];
}

/**
 * Une cada existencia con su artículo. Solo los artículos de [products]
 * (los que controlan stock); el nombre de la bodega sale de la existencia o,
 * si no lo trae, de [warehouseNames]. Ordenado por artículo y bodega.
 */
export function buildWarehouseStockRows(
  products: Map<string, Doc>,
  stocks: Array<{ productId: string; id: string; data: Doc }>,
  warehouseNames: Map<string, string>,
): WarehouseStockRow[] {
  const rows: WarehouseStockRow[] = [];
  for (const s of stocks) {
    const p = products.get(s.productId);
    if (!p) continue;
    const d = s.data;
    const code = txt(d['warehouseCode']) || s.id;
    const qty = num(d['qty']);
    const reserved = num(d['reserved']);
    const avg = num(p['averageCost']);
    rows.push({
      productId: s.productId,
      sku: txt(p['sku']),
      name: txt(p['name']),
      category: txt(p['familyName']),
      unit: txt(p['saleUnitName']),
      isActive: p['isActive'] !== false,
      unitCost: avg > 0 ? avg : num(p['costPrice']),
      warehouseCode: code,
      warehouseName: txt(d['warehouseName']) || warehouseNames.get(code) || code,
      qty,
      reserved,
      available: d['available'] === undefined || d['available'] === null ? qty - reserved : num(d['available']),
      stockMin: num(d['stockMin']),
      stockMax: num(d['stockMax']),
      location: txt(d['location']),
      shelf: txt(d['shelf']),
      row: txt(d['row']),
      column: txt(d['column']),
    });
  }
  rows.sort((a, b) =>
    a.name.localeCompare(b.name, 'es') || a.warehouseName.localeCompare(b.warehouseName, 'es'));
  return rows;
}
