import { num } from '../../shared/inventory-math';
import { StockItem, toDate, valuationCost } from '../stock-document.model';

/**
 * Toma física guardada en `stock-documents` (type `physicalCount`). Réplica de
 * Conectate `physical_count/count_models.dart`:
 *
 * ```
 * { type: 'physicalCount', number: 'TF-000001', status: 'draft'|'applied'|'void',
 *   quick: bool, familyId?, familyName?, warehouseCode, warehouseName, date,
 *   accountCode?, accountName?, notes?,
 *   countedLines: [{ productId, sku, name, counted, system, unitCost, countedByName? }],
 *   lines: [...]  // solo al aplicar: las diferencias
 *   appliedAt?, appliedBy?, voidedAt?, voidedBy?, voidReason? }
 * ```
 *
 * `countedLines` es todo lo contado (hasta 1000); `lines`, las diferencias que
 * movieron el stock al «Tomar acción» (≤ 150).
 */
export const MAX_COUNTED_LINES = 1000;
export const COUNT_REASON = 'Toma física de inventario';

/** Un artículo contado. `counted` null = todavía no se contó. */
export interface CountLine {
  item: StockItem;
  /** Lo que dice el sistema en el almacén cuando se cargó el artículo. */
  system: number;
  counted: number | null;
}

export const countDiff = (l: CountLine) => (l.counted === null ? null : l.counted - l.system);

export function countLineToMap(l: CountLine, userName = ''): Record<string, unknown> {
  return {
    productId: l.item.id,
    sku: l.item.sku,
    name: l.item.name,
    counted: l.counted,
    system: l.system,
    unitCost: valuationCost(l.item),
    ...(userName ? { countedByName: userName } : {}),
  };
}

/** La cabecera y lo contado de una toma, tal como está en Firestore. */
export interface CountDoc {
  id: string;
  number: string;
  status: string;
  quick: boolean;
  familyId: string;
  familyName: string;
  warehouseCode: string;
  warehouseName: string;
  date: Date | null;
  accountCode: string;
  accountName: string;
  notes: string;
  countedLines: any[];
  lines: any[];
  totalCost: number;
  createdByName: string;
  voidReason: string;
}

const arr = (v: unknown): any[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

export function countDocFrom(id: string, m: any): CountDoc {
  const s = (k: string) => String(m?.[k] ?? '');
  return {
    id,
    number: s('number'),
    status: String(m?.status ?? 'applied'),
    quick: m?.quick === true,
    familyId: s('familyId'),
    familyName: s('familyName'),
    warehouseCode: s('warehouseCode'),
    warehouseName: s('warehouseName'),
    date: toDate(m?.date),
    accountCode: s('accountCode'),
    accountName: s('accountName'),
    notes: s('notes'),
    countedLines: arr(m?.countedLines),
    lines: arr(m?.lines),
    totalCost: num(m?.totalCost),
    createdByName: s('createdByName'),
    voidReason: s('voidReason'),
  };
}

/** Lo contado como líneas para la pantalla. */
export function countLinesOf(d: CountDoc): CountLine[] {
  return d.countedLines.map(l => ({
    item: {
      id: String(l.productId ?? ''), sku: String(l.sku ?? ''), name: String(l.name ?? ''),
      averageCost: num(l.unitCost), costPrice: 0, familyId: '',
    },
    system: num(l.system),
    counted: l.counted === null || l.counted === undefined ? null : num(l.counted),
  }));
}

/** Cabecera de una toma nueva o en curso, para guardarla. */
export interface CountHeader {
  warehouseCode: string;
  warehouseName: string;
  quick: boolean;
  familyId: string;
  familyName: string;
  date: Date;
  accountCode: string;
  accountName: string;
  notes: string;
}
