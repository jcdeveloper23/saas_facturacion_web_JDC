import { PriceTier, flatTiers, parsePriceTiers, pricesPayload } from '../../products/models/price-list';
import { num } from '../shared/inventory-math';

/**
 * Lo que el combo tiene además de sus componentes (2026-12-23, como Migo).
 * Réplica de `combo_details.dart`: imagen, código de barras, las 4 listas de
 * precios (`prices` + `salePrice` = lista 1), comisión, unidad, categoría y
 * la bandera de turismo (solo se guarda).
 */
export interface ComboDetails {
  barcode: string;
  imageUrl: string;
  imageUrls: string[];
  prices: PriceTier[];
  commissionPct: number;
  saleUnitCode: string;
  saleUnitName: string;
  familyId: string;
  familyCode: string;
  familyName: string;
  isTourism: boolean;
}

export function emptyComboDetails(): ComboDetails {
  return {
    barcode: '', imageUrl: '', imageUrls: [], prices: flatTiers(0), commissionPct: 0,
    saleUnitCode: '', saleUnitName: '', familyId: '', familyCode: '', familyName: '', isTourism: false,
  };
}

export function comboDetailsFrom(m: any): ComboDetails {
  const urls: string[] = Array.isArray(m?.imageUrls) ? m.imageUrls.map((u: unknown) => String(u)) : [];
  return {
    barcode: String(m?.barcode ?? '').trim(),
    imageUrl: String(m?.imageUrl ?? (urls[0] ?? '')).trim(),
    imageUrls: urls,
    prices: parsePriceTiers(m?.prices, num(m?.salePrice)),
    commissionPct: num(m?.commissionPct),
    saleUnitCode: String(m?.saleUnitCode ?? ''),
    saleUnitName: String(m?.saleUnitName ?? ''),
    familyId: String(m?.familyId ?? ''),
    familyCode: String(m?.familyCode ?? ''),
    familyName: String(m?.familyName ?? ''),
    isTourism: m?.isTourism === true,
  };
}

/** Solo la imagen: la principal cambia y las demás subidas desde la web se conservan. */
export function comboImageMap(d: ComboDetails): { imageUrl: string; imageUrls: string[] } {
  const rest = d.imageUrls.slice(1);
  const urls = d.imageUrl ? [d.imageUrl, ...rest] : rest;
  return { imageUrl: urls[0] ?? '', imageUrls: urls };
}

/** Los campos que escribe la ficha (`ComboDetails.toMap`). */
export function comboDetailsMap(d: ComboDetails): Record<string, unknown> {
  const p = pricesPayload(d.prices);
  return {
    barcode: d.barcode.trim(),
    ...comboImageMap(d),
    prices: p.prices,
    salePrice: p.salePrice,
    commissionPct: d.commissionPct,
    saleUnitCode: d.saleUnitCode,
    saleUnitName: d.saleUnitName,
    familyId: d.familyId || null,
    familyCode: d.familyId ? d.familyCode : null,
    familyName: d.familyId ? d.familyName : null,
    isTourism: d.isTourism,
  };
}

/** El % de ganancia de cada lista contra el costo (si lo hay), 2 decimales. */
export function marginsAgainst(prices: PriceTier[], cost: number): PriceTier[] {
  return prices.map(p => (cost > 0 ? { ...p, marginPct: Math.round(((p.price - cost) / cost) * 10000) / 100 } : { ...p }));
}

export const PRODUCT_VAT_RATES = [0, 5, 15];

/** `parseVatRate` de Conectate: vacío → por defecto; «sí»/«gravado» → 15; «no»/«exento» → 0; 0,15 → 15. */
export function parseVatRate(text: string, fallback: number): number | null {
  const t = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
  if (!t) return fallback;
  if (['si', 's', 'gravado', 'graba'].includes(t)) return fallback === 0 ? 15 : fallback;
  if (t === 'no' || t === 'n' || t.includes('exento') || t.includes('no objeto')) return 0;
  const m = String(text).replace(/ /g, '').match(/\d+([.,]\d+)?/);
  if (!m) return null;
  let v = Number(m[0].replace(',', '.'));
  if (!isFinite(v)) return null;
  if (v > 0 && v < 1) v = Math.round(v * 100 * 10000) / 10000;
  return v;
}
