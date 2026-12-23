import {
  PRICE_LIST_NUMBERS, PriceTier, marginFromPrice, methodPrice, parsePriceTiers,
} from '../models/price-list';
import { Product } from '../models/product.interface';

/** Lo que trae una fila para las 4 listas (precios ya sin IVA). */
export interface PriceInput {
  prices: (number | null)[];      // P1..P4, null = vacío
  discounts: (number | null)[];   // Desc. máx. P1..P4, null = vacío
  /** Costo de partida para el margen: averageCost > 0 ? averageCost : costPrice. */
  cost: number;
  /** % de ganancia de la categoría (precio por método en un artículo nuevo sin precios). */
  familyMargins?: number[];
}

export interface PricePlan {
  /** null: no se tocan las listas (artículo existente sin precios ni costo nuevos). */
  tiers: PriceTier[] | null;
  error?: string;
  warning?: string;
}

const margin = (cost: number, price: number, fallback: number) => marginFromPrice(cost, price) ?? fallback;

/** Las 4 listas de un artículo nuevo. */
export function newProductPrices(i: PriceInput): PricePlan {
  const anyPrice = i.prices.some(p => p != null);
  const discount = (n: number) => i.discounts[n - 1] ?? 0;

  if (!anyPrice) {
    const m = i.familyMargins ?? [];
    if (m.length && i.cost > 0) {
      return {
        tiers: PRICE_LIST_NUMBERS.map(n => {
          const pct = Number(m[n - 1] ?? m[0] ?? 0) || 0;
          return { list: n, price: methodPrice(i.cost, pct) ?? 0, marginPct: pct, maxDiscountPct: discount(n) };
        }),
        warning: 'Precios calculados por método con los % de la categoría.',
      };
    }
    return {
      tiers: PRICE_LIST_NUMBERS.map(n => ({ list: n, price: 0, marginPct: 0, maxDiscountPct: discount(n) })),
      warning: 'Sin precio de venta.',
    };
  }

  const p1 = i.prices[0];
  if (p1 == null) return { tiers: null, error: 'Falta el Precio P1.' };
  return {
    tiers: PRICE_LIST_NUMBERS.map(n => {
      const price = i.prices[n - 1] ?? p1;
      return { list: n, price, marginPct: margin(i.cost, price, 0), maxDiscountPct: discount(n) };
    }),
  };
}

/**
 * Las 4 listas de un artículo existente: lo que trae la fila sustituye a lo
 * que tenía; lo vacío se conserva. El margen se recalcula con el costo.
 */
export function existingProductPrices(p: Product, i: PriceInput, costChanged: boolean): PricePlan {
  const anyPrice = i.prices.some(x => x != null);
  const anyDiscount = i.discounts.some(x => x != null);
  if (!anyPrice && !anyDiscount && !costChanged) return { tiers: null };

  const tiers = parsePriceTiers(p.prices, p.salePrice ?? 0).map(t => {
    const price = i.prices[t.list - 1] ?? t.price;
    return {
      list: t.list,
      price,
      marginPct: margin(i.cost, price, t.marginPct),
      maxDiscountPct: i.discounts[t.list - 1] ?? t.maxDiscountPct,
    };
  });
  return { tiers };
}
