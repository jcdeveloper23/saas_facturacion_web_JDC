/**
 * invoice-price-list.ts — listas de precios en la factura (2026-12-23).
 *
 * Conectate guarda en cada artículo 4 listas:
 *   products/{id}.prices = [{ list: 1..4, price, marginPct, maxDiscountPct }]
 * y manda en cada línea de catálogo la lista usada (`priceList`). Aquí se
 * comprueba en el servidor el descuento máximo de esa lista, con la misma
 * definición que Conectate (`PriceTier.exceedsDiscount`, price_list.dart):
 * el `discountPct` de la línea (0-100) pasa del tope si
 * `maxDiscountPct > 0 && discountPct > maxDiscountPct`. 0 = sin tope.
 *
 * Artículos sin `prices` (viejos o creados por la web): las 4 listas valen
 * `salePrice`, sin tope, así que nunca se rechazan.
 */

export const PRICE_LIST_COUNT = 4;

/** `priceList` válido (1-4), `undefined` si no viene, o `null` si es inválido. */
export function normalizePriceList(value: unknown): number | undefined | null {
  if (value === undefined || value === null || value === '') return undefined;
  const n = typeof value === 'string' ? Number(value.trim()) : Number(value);
  if (!Number.isInteger(n) || n < 1 || n > PRICE_LIST_COUNT) return null;
  return n;
}

function toNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(`${v ?? ''}`.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/**
 * El descuento máximo (%) de la lista `list` en el campo `prices` de un
 * artículo; 0 si no hay listas o no tiene tope. Misma lectura que
 * `parsePriceTiers` de Conectate: `list` ausente = su posición + 1, y si se
 * repite vale la primera.
 */
export function maxDiscountForList(prices: unknown, list: number): number {
  if (!Array.isArray(prices)) return 0;
  for (let i = 0; i < prices.length; i++) {
    const e = prices[i];
    if (!e || typeof e !== 'object') continue;
    const raw = (e as Record<string, unknown>)['list'];
    const n = raw === undefined || raw === null || raw === '' ? i + 1 : Math.round(toNumber(raw));
    if (n !== list) continue;
    const max = toNumber((e as Record<string, unknown>)['maxDiscountPct']);
    return max > 0 ? max : 0;
  }
  return 0;
}

export interface PriceListLineCheck {
  description: string;
  discountPct: number;
  /** 1-4, o undefined si la línea no viene de una lista (web, POS, API). */
  priceList?: number;
  /** `prices` del artículo, o undefined si no se encontró el artículo. */
  productPrices?: unknown;
}

/**
 * El mensaje de error de la primera línea cuyo descuento pasa el tope de su
 * lista, o null si todas están bien. Líneas sin `priceList` o sin artículo
 * no se validan.
 */
export function priceListDiscountProblem(lines: PriceListLineCheck[]): string | null {
  for (const line of lines) {
    if (line.priceList === undefined || line.productPrices === undefined) continue;
    const max = maxDiscountForList(line.productPrices, line.priceList);
    if (max > 0 && line.discountPct > max + 1e-9) {
      return `El descuento de «${line.description}» supera el máximo de la lista ` +
        `${line.priceList} (${formatPct(max)}%).`;
    }
  }
  return null;
}

function formatPct(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}
