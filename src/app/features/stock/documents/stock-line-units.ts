import { formatQty, parseQty } from '../shared/inventory-math';
import { normalizeHeader } from '../shared/sheet-io';
import { StockDraftLine, StockItem, valuationCost } from './stock-document.model';

/** Una unidad que se puede elegir en la línea (`stock_line_controllers.dart`). */
export interface StockUnitOption {
  code: string;
  name: string;
  /** Unidades de venta que trae. */
  factor: number;
}

export const unitLabel = (u: StockUnitOption) => (u.factor === 1 ? u.name : `${u.name} (${formatQty(u.factor)})`);

const hasPurchaseUnit = (i: StockItem) => !!i.purchaseUnitCode && i.purchaseUnitCode !== (i.saleUnitCode ?? '');

/** Las unidades del artículo: la de venta y, si tiene otra, la de compra. */
export function stockUnitOptions(item: StockItem): StockUnitOption[] {
  const out: StockUnitOption[] = [{ code: item.saleUnitCode ?? '', name: item.saleUnitName || 'Unidad', factor: 1 }];
  if (hasPurchaseUnit(item)) {
    out.push({
      code: item.purchaseUnitCode!, name: item.purchaseUnitName || item.purchaseUnitCode!,
      factor: item.purchaseUnitFactor && item.purchaseUnitFactor > 0 ? item.purchaseUnitFactor : 1,
    });
  }
  return out;
}

/** La unidad guardada (código y factor) entre las del artículo; si no, la de venta. */
export function pickUnit(item: StockItem, code = '', factor = 1): StockUnitOption {
  const options = stockUnitOptions(item);
  if (factor !== 1 || (code && code !== (item.saleUnitCode ?? ''))) {
    const hit = options.find(o => o.code === code);
    if (hit) return hit;
  }
  return options[0];
}

/** La unidad escrita en una planilla (código o nombre); vacía = la de venta; null si no existe. */
export function unitFromText(item: StockItem, text: string): StockUnitOption | null {
  const options = stockUnitOptions(item);
  const t = normalizeHeader(text);
  if (!t) return options[0];
  return options.find(o => normalizeHeader(o.code) === t || normalizeHeader(o.name) === t) ?? null;
}

const fmtCost = (v: number) => {
  const r = Math.round(v * 10000) / 10000;
  return r === Math.round(r) ? r.toFixed(2) : String(r);
};

/**
 * Una línea del formulario. `cost` es el costo de **una unidad de la línea**
 * (la elegida); al guardar se pasa a unidad de venta dividiendo por el factor.
 */
export interface FormLine {
  item: StockItem;
  qty: string;
  cost: string;
  note: string;
  unit: StockUnitOption;
}

export function newFormLine(item: StockItem, seed?: {
  qty?: number; saleUnitCost?: number; unitCode?: string; unitFactor?: number; note?: string;
}): FormLine {
  const unit = pickUnit(item, seed?.unitCode ?? '', seed?.unitFactor ?? 1);
  const base = seed?.saleUnitCost && seed.saleUnitCost > 0 ? seed.saleUnitCost : valuationCost(item);
  return {
    item,
    unit,
    qty: seed?.qty && seed.qty > 0 ? formatQty(seed.qty) : '',
    cost: base > 0 ? fmtCost(base * unit.factor) : '',
    note: seed?.note ?? '',
  };
}

export const lineQty = (l: FormLine) => parseQty(l.qty) ?? 0;
/** Lo que se mueve, en unidades de venta. */
export const lineBaseQty = (l: FormLine) => lineQty(l) * l.unit.factor;
export const lineCost = (l: FormLine) => parseQty(l.cost) ?? 0;
export const costPerSaleUnit = (l: FormLine) => (l.unit.factor > 0 ? lineCost(l) / l.unit.factor : lineCost(l));

/** Cambia la unidad y convierte el costo escrito a la nueva. */
export function withUnit(l: FormLine, next: StockUnitOption): FormLine {
  const perSale = costPerSaleUnit(l);
  return { ...l, unit: next, cost: perSale > 0 ? fmtCost(perSale * next.factor) : l.cost };
}

/** Valor de la línea: en el ingreso, con lo escrito; en la baja, al costo promedio. */
export const lineTotal = (l: FormLine, receipt: boolean) =>
  receipt ? lineQty(l) * lineCost(l) : lineBaseQty(l) * valuationCost(l.item);

export function toDraft(l: FormLine, receipt: boolean): StockDraftLine {
  return {
    item: l.item,
    qty: lineQty(l),
    unitCost: receipt ? costPerSaleUnit(l) : valuationCost(l.item),
    unitCode: l.unit.code,
    unitName: l.unit.name,
    unitFactor: l.unit.factor,
    note: l.note.trim(),
  };
}
