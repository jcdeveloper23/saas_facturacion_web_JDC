/**
 * Las 4 listas de precios de un artículo (como Migo, 2026-12-23).
 *
 * Réplica exacta de Conectate (`products/price_list.dart` e
 * `invoices/invoice_price_list.dart`): las dos apps escriben el mismo
 * `products/{id}.prices` = `[{list, price, marginPct, maxDiscountPct}]`,
 * siempre 4 y en orden. El precio es **sin IVA**. `salePrice` es siempre el
 * de la lista 1 (factura, POS e informes lo leen): escribe los dos.
 *
 * `marginPct` es la ganancia sobre el costo: «precio calculado por método» =
 * costo × (1 + marginPct / 100). `maxDiscountPct` es el tope de descuento al
 * facturar con esa lista; 0 = sin tope.
 */
export interface PriceTier {
  list: number;
  price: number;
  marginPct: number;
  maxDiscountPct: number;
}

export const PRICE_LIST_COUNT = 4;
export const PRICE_LIST_NUMBERS = [1, 2, 3, 4] as const;

export function priceListLabel(list: number): string {
  return `Lista ${list}`;
}

function toInt(v: unknown, fallback: number): number {
  if (typeof v === 'number' && isFinite(v)) return Math.round(v);
  const n = parseInt(String(v ?? '').trim(), 10);
  return isFinite(n) ? n : fallback;
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

/** Una lista válida (1-4); por defecto 1. */
export function normalizePriceList(v: unknown): number {
  const n = toInt(v, 1);
  return n >= 1 && n <= PRICE_LIST_COUNT ? n : 1;
}

export function tierFromMap(m: any, fallbackList: number): PriceTier {
  return {
    list: toInt(m?.list, fallbackList),
    price: toNum(m?.price),
    marginPct: toNum(m?.marginPct),
    maxDiscountPct: toNum(m?.maxDiscountPct),
  };
}

/** Si un descuento pasa del tope de la lista (0 = sin tope). */
export function exceedsDiscount(t: PriceTier | null | undefined, pct: number): boolean {
  return !!t && t.maxDiscountPct > 0 && pct > t.maxDiscountPct + 1e-9;
}

/** 4 listas en orden, con la 1 igual a `salePrice` si se da. */
export function normalizeTiers(tiers: PriceTier[], salePrice?: number): PriceTier[] {
  return PRICE_LIST_NUMBERS.map(n => {
    let t = tiers.find(x => x.list === n) ?? { list: n, price: salePrice ?? 0, marginPct: 0, maxDiscountPct: 0 };
    if (n === 1 && salePrice != null) t = { ...t, price: salePrice };
    return { ...t };
  });
}

/**
 * Las 4 listas de un documento. Sin `prices` (documentos viejos): las cuatro
 * valen `salePrice`, sin margen ni tope. La lista 1 sigue siempre a `salePrice`.
 */
export function parsePriceTiers(raw: unknown, salePrice: number): PriceTier[] {
  const byList = new Map<number, PriceTier>();
  if (Array.isArray(raw)) {
    raw.forEach((e, i) => {
      if (e && typeof e === 'object') {
        const t = tierFromMap(e, i + 1);
        if (t.list >= 1 && t.list <= PRICE_LIST_COUNT && !byList.has(t.list)) byList.set(t.list, t);
      }
    });
  }
  return normalizeTiers(
    PRICE_LIST_NUMBERS.map(n => byList.get(n) ?? { list: n, price: salePrice, marginPct: 0, maxDiscountPct: 0 }),
    salePrice,
  );
}

/** Las 4 listas iguales a un precio (alta rápida, importar, factura). */
export function flatTiers(salePrice: number, marginPcts?: number[]): PriceTier[] {
  return PRICE_LIST_NUMBERS.map(n => ({
    list: n,
    price: salePrice,
    marginPct: marginPcts && marginPcts.length >= n ? toNum(marginPcts[n - 1]) : 0,
    maxDiscountPct: 0,
  }));
}

/** Lo que se guarda en Firestore: `prices` + `salePrice` (= lista 1). */
export function pricesPayload(tiers: PriceTier[]): { prices: PriceTier[]; salePrice: number } {
  const t = normalizeTiers(tiers);
  return {
    prices: t.map(x => ({ list: x.list, price: x.price, marginPct: x.marginPct, maxDiscountPct: x.maxDiscountPct })),
    salePrice: t[0].price,
  };
}

/** La lista `list`, o la 1 si no está. */
export function tierFor(tiers: PriceTier[], list: number): PriceTier {
  return tiers.find(t => t.list === list) ?? tiers[0] ?? { list, price: 0, marginPct: 0, maxDiscountPct: 0 };
}

/** El precio sin IVA de una lista; una lista sin precio cae en la 1. */
export function tierPrice(tiers: PriceTier[], list: number): number {
  const p = tierFor(tiers, list).price;
  return p > 0 ? p : tierFor(tiers, 1).price;
}

/** El costo de partida: el promedio si lo hay, si no el de la ficha. */
export function baseCost(averageCost: number, costPrice: number): number {
  return averageCost > 0 ? averageCost : costPrice;
}

const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

/** «Precio calculado por método»: costo × (1 + margen %), 6 decimales. null sin costo. */
export function methodPrice(cost: number, marginPct: number): number | null {
  if (cost <= 0) return null;
  return round6(cost * (1 + marginPct / 100));
}

/** El margen sobre el costo que da un precio, o null sin costo. */
export function marginFromPrice(cost: number, price: number): number | null {
  if (cost <= 0) return null;
  return Math.round((price / cost - 1) * 100 * 100) / 100;
}

/**
 * Cambió el cliente: las líneas que estaban en su lista anterior con el precio
 * sin tocar pasan a la nueva; las cambiadas a mano se quedan. Devuelve cuántas.
 */
export function repriceLines<L extends { priceTiers?: PriceTier[]; priceList?: number; unitPrice: number }>(
  lines: L[], from: number, to: number,
): number {
  if (from === to) return 0;
  let n = 0;
  for (const l of lines) {
    const tiers = l.priceTiers ?? [];
    if (!tiers.length || (l.priceList ?? 1) !== from) continue;
    if (Math.abs(l.unitPrice - tierPrice(tiers, from)) > 0.000001) continue;
    l.priceList = normalizePriceList(to);
    l.unitPrice = tierPrice(tiers, l.priceList);
    n++;
  }
  return n;
}
