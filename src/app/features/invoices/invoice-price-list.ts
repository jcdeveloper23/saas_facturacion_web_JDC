import { FormGroup } from '@angular/forms';

import { Product } from '../products/models/product.interface';
import {
  PriceTier, exceedsDiscount, normalizePriceList, parsePriceTiers, priceListLabel, repriceLines, tierFor, tierPrice
} from '../products/models/price-list';

/**
 * Las listas de precios en la factura (como Conectate, `invoice_price_list.dart`):
 * el precio de cada artículo sale de la lista del cliente y se puede cambiar
 * en la línea. La línea guarda `priceList` (1-4); 0 = no salió del catálogo.
 */

/** Las 4 listas de un artículo (sin `prices`: las cuatro = salePrice). */
export function productTiers(p: Product | undefined | null): PriceTier[] {
  if (!p) return [];
  return parsePriceTiers(p.prices, +(p.salePrice ?? 0) || 0);
}

/** El precio de un artículo en la lista `list`. */
export function productPrice(p: Product, list: number): number {
  return tierPrice(productTiers(p), normalizePriceList(list));
}

/** La lista de la línea, o null si no salió del catálogo. */
export function lineTier(tiers: PriceTier[], priceList: number): PriceTier | null {
  return priceList > 0 && tiers.length ? tierFor(tiers, priceList) : null;
}

/** Si el descuento de la línea pasa el máximo de su lista (0 = sin tope). */
export function lineDiscountOverMax(tiers: PriceTier[], priceList: number, discountPct: number): boolean {
  const pct = Math.min(100, Math.max(0, +discountPct || 0));
  return exceedsDiscount(lineTier(tiers, priceList), pct);
}

export function pctText(v: number): string {
  return v === Math.round(v) ? v.toFixed(0) : v.toFixed(2);
}

/** El mensaje de una línea con más descuento del permitido, como Conectate. */
export function discountOverMaxMessage(description: string, t: PriceTier): string {
  return `El descuento de «${description.trim()}» pasa el máximo de la `
    + `${priceListLabel(t.list).toLowerCase()} (${pctText(t.maxDiscountPct)} %).`;
}

/**
 * Cambió la lista del cliente: las líneas (FormGroup con productId, priceList,
 * unitPrice) que estaban en la anterior con el precio sin tocar pasan a la
 * nueva. Devuelve cuántas.
 */
export function repriceLineGroups(groups: FormGroup[], tiersOf: (productId: string) => PriceTier[],
                                  from: number, to: number): number {
  const lines = groups.map(g => ({
    g,
    priceTiers: tiersOf(g.get('productId')?.value ?? ''),
    priceList: +(g.get('priceList')?.value ?? 0) || 0,
    unitPrice: +(g.get('unitPrice')?.value ?? 0) || 0,
  })).filter(l => l.priceList > 0);
  const before = lines.map(l => l.unitPrice);
  const n = repriceLines(lines, from, to);
  lines.forEach((l, i) => {
    if (l.unitPrice !== before[i] || l.g.get('priceList')?.value !== l.priceList) {
      l.g.patchValue({ priceList: l.priceList, unitPrice: l.unitPrice });
    }
  });
  return n;
}
