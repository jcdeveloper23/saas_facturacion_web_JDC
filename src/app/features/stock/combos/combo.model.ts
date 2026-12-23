import { PriceTier } from '../../products/models/price-list';
import { num } from '../shared/inventory-math';
import { ComboDetails, PRODUCT_VAT_RATES, comboDetailsFrom, comboDetailsMap, emptyComboDetails } from './combo-details';

/**
 * Combos: artículos con precio propio que, al venderse, descuentan a sus
 * componentes. Contrato compartido con Conectate (`inventory/combos/combo.dart`):
 * el combo es un documento normal de `companies/{cid}/products` con
 *
 * ```
 * type: 'product', isCombo: true, trackStock: false, noStock: true,
 * comboItems: [{productId, sku, name, qty}]
 * ```
 */
export interface ComboItem { productId: string; sku: string; name: string; qty: number; }

export interface ComboProduct {
  id: string;
  sku: string;
  name: string;
  type: string;
  isActive: boolean;
  isCombo: boolean;
  trackStock: boolean;
  stockQty: number;
  averageCost: number;
  costPrice: number;
  salePrice: number;
  taxRate: number;
  taxRateCode: string;
  taxRateName: string;
  items: ComboItem[];
  /** Imagen, barras, 4 listas, comisión, unidad, categoría, turismo (solo en combos). */
  details: ComboDetails;
}

/** Mismo tope que la regla `productComboOk()` de FacturaEc. */
export const MAX_COMBO_ITEMS = 50;

export function comboProductFrom(id: string, m: any): ComboProduct {
  return {
    id,
    sku: String(m?.sku ?? ''),
    name: String(m?.name ?? ''),
    type: String(m?.type ?? 'product'),
    isActive: m?.isActive !== false,
    isCombo: m?.isCombo === true,
    trackStock: m?.trackStock === true && m?.noStock !== true,
    stockQty: num(m?.stockQty),
    averageCost: num(m?.averageCost),
    costPrice: num(m?.costPrice),
    salePrice: num(m?.salePrice),
    taxRate: num(m?.taxRate),
    taxRateCode: String(m?.taxRateCode ?? ''),
    taxRateName: String(m?.taxRateName ?? ''),
    items: (Array.isArray(m?.comboItems) ? m.comboItems : []).map((e: any) => ({
      productId: String(e?.productId ?? ''), sku: String(e?.sku ?? ''), name: String(e?.name ?? ''), qty: num(e?.qty),
    })),
    details: m?.isCombo === true ? comboDetailsFrom(m) : emptyComboDetails(),
  };
}

/** Costo de una unidad: el promedio o, si aún no hay, el de compra (como al facturar). */
export const unitCostOf = (p: ComboProduct) => (p.averageCost > 0 ? p.averageCost : p.costPrice);

export function notAllowedAsComponent(p: ComboProduct): string | null {
  if (p.isCombo) return 'Un combo no puede llevar otro combo.';
  if (!p.isActive) return 'El artículo está inactivo.';
  return null;
}

export interface ComboMetrics {
  cost: number;
  /** Cuántos combos se pueden armar; null si ningún componente controla stock. */
  buildable: number | null;
  /** Componentes que ya no existen o están inactivos. */
  missing: number;
}

export function comboMetrics(items: ComboItem[], components: Map<string, ComboProduct>): ComboMetrics {
  let cost = 0, missing = 0;
  let buildable: number | null = null;
  for (const it of items) {
    const c = components.get(it.productId);
    if (!c || !c.isActive) {
      missing++;
      if (!c) { buildable = 0; continue; }
    }
    cost += it.qty * unitCostOf(c);
    if (c.trackStock && c.type !== 'service' && it.qty > 0) {
      const n = c.stockQty <= 0 ? 0 : Math.floor(c.stockQty / it.qty);
      buildable = buildable === null ? n : Math.min(n, buildable);
    }
  }
  return { cost: Math.round(cost * 100) / 100, buildable, missing };
}

export function marginOn(salePrice: number, cost: number): number | null {
  return salePrice <= 0 ? null : ((salePrice - cost) / salePrice) * 100;
}

/** Lo que se escribe al guardar el combo. */
export function comboUpdateMap(d: {
  sku: string; name: string; salePrice: number; costPrice: number; taxRateCode: string; taxRateName: string;
  taxRate: number; isActive: boolean; items: ComboItem[]; details?: ComboDetails;
}): Record<string, unknown> {
  return {
    ...(d.details ? comboDetailsMap(d.details) : {}),
    sku: d.sku.trim().toUpperCase(),
    name: d.name.trim(),
    type: 'product',
    isCombo: true,
    trackStock: false,
    noStock: true,
    comboItems: d.items.map(i => ({ productId: i.productId, sku: i.sku, name: i.name, qty: i.qty })),
    salePrice: d.salePrice,
    costPrice: d.costPrice,
    taxRateCode: d.taxRateCode,
    taxRateName: d.taxRateName,
    taxRate: d.taxRate,
    isActive: d.isActive,
  };
}

/** Qué le falta a un combo para guardarse (`comboProblem`), o null. La usan la ficha y la importación. */
export function comboProblem(d: {
  sku: string; name: string; taxRate: number; items: ComboItem[]; components: Map<string, ComboProduct>;
  prices: PriceTier[]; commissionPct: number; selfId?: string;
}): string | null {
  const code = d.sku.trim();
  if (!code) return 'El combo necesita un código.';
  if (code.length > 18) return 'El código no puede pasar de 18 caracteres.';
  if (!d.name.trim()) return 'El combo necesita un nombre.';
  if (d.prices.some(p => p.price < 0)) return 'Ningún precio puede ser negativo.';
  if (d.prices.some(p => p.maxDiscountPct < 0 || p.maxDiscountPct > 100)) return 'El descuento máximo va de 0 a 100 %.';
  if (d.commissionPct < 0 || d.commissionPct > 100) return 'La comisión va de 0 a 100 %.';
  if (!PRODUCT_VAT_RATES.includes(d.taxRate)) return 'El IVA solo puede ser 0, 5 o 15.';
  if (!d.items.length) return 'Agrega al menos un componente.';
  if (d.items.length > MAX_COMBO_ITEMS) return `Un combo admite como máximo ${MAX_COMBO_ITEMS} componentes.`;
  if (d.items.some(i => i.qty <= 0)) return 'Cada componente necesita una cantidad mayor que cero.';
  if (new Set(d.items.map(i => i.productId)).size !== d.items.length) return 'Hay un componente repetido.';
  if (d.selfId && d.items.some(i => i.productId === d.selfId)) return 'El combo no puede llevarse a sí mismo.';
  if (d.items.some(i => d.components.get(i.productId)?.isCombo)) return 'Un combo no puede llevar otro combo.';
  if (d.items.some(i => !d.components.get(i.productId))) return 'Quita los componentes que ya no existen.';
  return null;
}

/** La tarifa del catálogo con ese %; si no, la por defecto; si no, la primera. */
export function taxRateFor(rate: number, list: TaxRateOption[]): TaxRateOption {
  const l = list.length ? list : DEFAULT_TAX_RATES;
  return l.find(t => t.rate === rate) ?? DEFAULT_TAX_RATES.find(t => t.rate === rate) ?? l[0];
}

/** Los campos que solo van al crear. */
export const COMBO_CREATE_DEFAULTS = {
  isSold: true, isPurchased: false, isPublic: false, isBlocked: false, hasVariants: false, traceable: false,
  averageCost: 0, stockMin: 0, stockMax: 0, stockQty: 0, stockReserved: 0, stockAvailable: 0,
};

export interface TaxRateOption { code: string; name: string; rate: number; }

export const DEFAULT_TAX_RATES: TaxRateOption[] = [
  { code: 'VAT15', name: 'IVA 15%', rate: 15 },
  { code: 'VAT5', name: 'IVA 5%', rate: 5 },
  { code: 'VAT0', name: 'IVA 0%', rate: 0 },
];
