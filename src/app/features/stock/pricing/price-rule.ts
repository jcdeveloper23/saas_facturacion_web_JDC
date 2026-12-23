import { num } from '../shared/inventory-math';
import {
  PRICE_LIST_NUMBERS, PriceTier, baseCost, flatTiers, marginFromPrice, methodPrice, normalizeTiers,
  parsePriceTiers, tierFor
} from '../../products/models/price-list';

/**
 * Cambio masivo de precios (como Migo, 2026-12-23). Réplica exacta de
 * Conectate (`inventory/pricing/price_rule.dart` y `pricing_item.dart`):
 * misma cuenta, mismos redondeos y mismo registro en `price-changes`.
 */

/** Hacia dónde va el cambio (Migo: «Ascendente» por defecto). */
export type PriceDirection = 'ascending' | 'descending';
/** Si el valor es un monto o un porcentaje. */
export type PriceAmountType = 'percent' | 'value';
/** Sobre qué precio: el P.V.P. actual de la lista o el «precio calculado por método». */
export type PriceBase = 'currentPrice' | 'method';

export const PRICE_DIRECTION_LABELS: Record<PriceDirection, string> = {
  ascending: 'Ascendente',
  descending: 'Descendente',
};
export const PRICE_AMOUNT_TYPE_LABELS: Record<PriceAmountType, string> = {
  percent: 'Porcentaje',
  value: 'Valor',
};
export const PRICE_BASE_LABELS: Record<PriceBase, string> = {
  currentPrice: 'P.V.P. actual',
  method: 'Precio calculado por método',
};

/** Lo que el cambio masivo necesita de un artículo de `products`. */
export interface PricingItem {
  id: string;
  sku: string;
  name: string;
  salePrice: number;
  costPrice: number;
  averageCost: number;
  familyId: string;
  manufacturerId: string;
  isActive: boolean;
  /** Las 4 listas (la 1 = salePrice). */
  prices: PriceTier[];
}

export function pricingItemFrom(id: string, m: any): PricingItem {
  const salePrice = num(m?.salePrice);
  return {
    id,
    sku: String(m?.sku ?? ''),
    name: String(m?.name ?? ''),
    salePrice,
    costPrice: num(m?.costPrice),
    averageCost: num(m?.averageCost),
    familyId: String(m?.familyId ?? ''),
    manufacturerId: String(m?.manufacturerId ?? ''),
    isActive: m?.isActive !== false,
    prices: parsePriceTiers(m?.prices, salePrice),
  };
}

/** El costo de partida: promedio si lo hay, si no el de la ficha. */
export const itemCost = (i: PricingItem) => baseCost(i.averageCost, i.costPrice);

export function itemTiers(i: PricingItem): PriceTier[] {
  return i.prices.length ? normalizeTiers(i.prices, i.salePrice) : flatTiers(i.salePrice);
}

export interface PriceRule {
  lists: number[];
  direction: PriceDirection;
  amountType: PriceAmountType;
  base: PriceBase;
  value: number;
}

export const DEFAULT_PRICE_RULE: PriceRule = {
  lists: [1], direction: 'ascending', amountType: 'percent', base: 'currentPrice', value: 0,
};

export const isPercent = (r: PriceRule) => r.amountType === 'percent';

/** Las listas elegidas, en orden. */
export const sortedLists = (r: PriceRule) => PRICE_LIST_NUMBERS.filter(n => r.lists.includes(n));

/** Qué impide aplicarla, o null. */
export function ruleProblem(r: PriceRule): string | null {
  if (!r.lists.length) return 'Marca al menos una lista de precios.';
  if (r.value < 0) return 'El valor no puede ser negativo.';
  // Sobre el precio por método, 0 vale: es «recalcular por método».
  if (r.value === 0 && r.base === 'currentPrice') return 'Escribe un valor mayor que cero.';
  if (isPercent(r) && r.direction === 'descending' && r.value >= 100) return 'No se puede bajar 100 % o más.';
  return null;
}

/** El precio nuevo sin IVA de la lista, a 2 decimales; null si no aplica (sin costo en «por método», o negativo). */
export function newPrice(r: PriceRule, i: PricingItem, list: number): number | null {
  const tier = tierFor(itemTiers(i), list);
  let from: number;
  if (r.base === 'method') {
    const m = methodPrice(itemCost(i), tier.marginPct);
    if (m === null) return null;
    from = m;
  } else {
    from = tier.price;
  }
  const delta = isPercent(r) ? from * r.value / 100 : r.value;
  const out = r.direction === 'ascending' ? from + delta : from - delta;
  if (out < 0) return null;
  return Math.round(out * 100) / 100;
}

export function ruleLog(r: PriceRule): Record<string, unknown> {
  return { lists: sortedLists(r), direction: r.direction, amountType: r.amountType, base: r.base, value: r.value };
}

/** Una fila de la vista previa: precio anterior y nuevo por lista afectada (null = no aplica). */
export interface PricePreviewRow {
  item: PricingItem;
  before: Record<number, number>;
  after: Record<number, number | null>;
}

export function previewRow(i: PricingItem, r: PriceRule): PricePreviewRow {
  const tiers = itemTiers(i);
  const before: Record<number, number> = {};
  const after: Record<number, number | null> = {};
  for (const n of sortedLists(r)) {
    before[n] = tierFor(tiers, n).price;
    after[n] = newPrice(r, i, n);
  }
  return { item: i, before, after };
}

export function changesList(row: PricePreviewRow, n: number): boolean {
  const a = row.after[n];
  return a !== null && a !== undefined && Math.abs(a - (row.before[n] ?? 0)) >= 0.005;
}

export const rowChanges = (row: PricePreviewRow) => Object.keys(row.after).some(k => changesList(row, +k));

/** Ninguna lista aplica (sin costo con «por método»). */
export const rowSkipped = (row: PricePreviewRow) => Object.values(row.after).every(a => a === null);

/** Las 4 listas con los precios nuevos; el % de ganancia se rehace desde el costo cuando lo hay. */
export function newTiers(row: PricePreviewRow): PriceTier[] {
  const cost = itemCost(row.item);
  return itemTiers(row.item).map(t => {
    if (!changesList(row, t.list)) return t;
    const p = row.after[t.list]!;
    return { ...t, price: p, marginPct: marginFromPrice(cost, p) ?? t.marginPct };
  });
}
