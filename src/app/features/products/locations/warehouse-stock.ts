import { kardexNum } from '../kardex/kardex-entry';

/**
 * Existencias de un artículo en una bodega (`products/{id}/stocks/{almacén}`)
 * con su ubicación física. Réplica de `locations/warehouse_stock.dart`.
 */
export interface WarehouseStock {
  code: string;
  name: string;
  qty: number;
  reserved: number;
  available: number;
  stockMin: number;
  stockMax: number;
  /** Texto libre que ya existía (pasillo, zona…). */
  location: string;
  shelf: string;
  row: string;
  column: string;
}

export function emptyWarehouseStock(code: string, name = ''): WarehouseStock {
  return {
    code, name, qty: 0, reserved: 0, available: 0, stockMin: 0, stockMax: 0,
    location: '', shelf: '', row: '', column: '',
  };
}

export function warehouseStockFromMap(id: string, m: Record<string, any>): WarehouseStock {
  const t = (v: unknown) => String(v ?? '').trim();
  const qty = kardexNum(m['qty']);
  const reserved = kardexNum(m['reserved']);
  return {
    code: t(m['warehouseCode']) || id,
    name: t(m['warehouseName']),
    qty,
    reserved,
    available: m['available'] == null ? qty - reserved : kardexNum(m['available']),
    stockMin: kardexNum(m['stockMin']),
    stockMax: kardexNum(m['stockMax']),
    location: t(m['location']),
    shelf: t(m['shelf']),
    row: t(m['row']),
    column: t(m['column']),
  };
}

/** «Repisa A · Fila 2 · Columna 3», más la ubicación libre si hay. */
export function placeLabel(s: WarehouseStock): string {
  return [
    s.location,
    s.shelf ? `Repisa ${s.shelf}` : '',
    s.row ? `Fila ${s.row}` : '',
    s.column ? `Columna ${s.column}` : '',
  ].filter(Boolean).join(' · ');
}

export const belowMin = (s: WarehouseStock) => s.stockMin > 0 && s.qty < s.stockMin;
