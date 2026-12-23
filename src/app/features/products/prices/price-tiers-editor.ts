import {
  PriceTier, marginFromPrice, methodPrice, normalizeTiers
} from '../models/price-list';

/** Redondeo a n decimales (`roundTo` de Conectate). */
export function roundTo(n: number, decimals: number): number {
  const f = Math.pow(10, decimals);
  return Math.round(n * f) / f;
}

/** Un número para un campo de texto: hasta 6 decimales, sin ceros de más. */
export function fmtNum(v: number): string {
  return String(roundTo(v, 6));
}

export function parseNum(s: string | number | null | undefined): number {
  if (typeof s === 'number') return isFinite(s) ? s : 0;
  const n = parseFloat(String(s ?? '').trim().replace(',', '.'));
  return isFinite(n) ? n : 0;
}

/** Los textos de una lista en la ficha. */
export interface PriceTierFields {
  list: number;
  price: string;
  withTax: string;
  margin: string;
  maxDiscount: string;
}

/**
 * Los campos de las 4 listas de la ficha del artículo. Réplica de Conectate
 * (`products/price_tiers_editor.dart`): cada lista tiene precio sin IVA, con
 * IVA, % de ganancia y descuento máximo. Cambiar el % recalcula el precio
 * desde el costo («precio calculado por método»); cambiar el precio (con o
 * sin IVA) recalcula el %.
 */
export class PriceTiersEditor {
  rows: PriceTierFields[] = [];
  private vat = 0;
  private costValue = 0;

  constructor(tiers: PriceTier[], vatPct: number, cost: number) {
    this.reset(tiers, vatPct, cost);
  }

  get cost(): number { return this.costValue; }
  get vatPct(): number { return this.vat; }

  reset(tiers: PriceTier[], vatPct: number, cost: number): void {
    this.vat = vatPct;
    this.costValue = cost;
    this.rows = normalizeTiers(tiers).map(t => ({
      list: t.list,
      price: t.price === 0 ? '' : fmtNum(t.price),
      withTax: t.price === 0 ? '' : fmtNum(roundTo(t.price * (1 + vatPct / 100), 2)),
      margin: fmtNum(this.marginOf(t)),
      maxDiscount: t.maxDiscountPct === 0 ? '' : fmtNum(t.maxDiscountPct),
    }));
  }

  /** El margen al abrir: el guardado o, si no hay y hay costo, el que da el precio. */
  private marginOf(t: PriceTier): number {
    if (t.marginPct !== 0 || t.price === 0) return t.marginPct;
    return marginFromPrice(this.costValue, t.price) ?? 0;
  }

  row(list: number): PriceTierFields { return this.rows[list - 1]; }

  /** Precio sin IVA de la lista 1: el `salePrice`. */
  get basePrice(): number { return parseNum(this.rows[0]?.price); }

  onPrice(list: number): void {
    const r = this.row(list);
    const p = parseNum(r.price);
    r.withTax = fmtNum(roundTo(p * (1 + this.vat / 100), 2));
    this.marginFromPriceInto(r, p);
  }

  onWithTax(list: number): void {
    const r = this.row(list);
    // Seis decimales: al volver a sumar el IVA da el mismo número.
    const p = roundTo(parseNum(r.withTax) / (1 + this.vat / 100), 6);
    r.price = fmtNum(p);
    this.marginFromPriceInto(r, p);
  }

  onMargin(list: number): void {
    const r = this.row(list);
    const p = methodPrice(this.costValue, parseNum(r.margin));
    if (p === null) return;
    r.price = fmtNum(p);
    r.withTax = fmtNum(roundTo(p * (1 + this.vat / 100), 2));
  }

  private marginFromPriceInto(r: PriceTierFields, p: number): void {
    const m = marginFromPrice(this.costValue, p);
    if (m !== null) r.margin = fmtNum(m);
  }

  /** Cambió el IVA: el precio sin IVA se queda, el con IVA se rehace. */
  setVat(vat: number): void {
    this.vat = vat;
    for (const r of this.rows) r.withTax = fmtNum(roundTo(parseNum(r.price) * (1 + vat / 100), 2));
  }

  /** Cambió el costo: los precios se quedan y los % se rehacen. */
  setCost(cost: number): void {
    this.costValue = cost;
    for (const r of this.rows) {
      const m = marginFromPrice(cost, parseNum(r.price));
      if (m !== null) r.margin = fmtNum(m);
    }
  }

  /** Los % de la categoría (artículo nuevo): se ponen y, con costo, rehacen el precio. */
  applyMargins(margins: number[]): void {
    for (let i = 0; i < this.rows.length && i < margins.length; i++) {
      this.rows[i].margin = fmtNum(margins[i]);
      this.onMargin(i + 1);
    }
  }

  get tiers(): PriceTier[] {
    return this.rows.map(r => ({
      list: r.list,
      price: parseNum(r.price),
      marginPct: parseNum(r.margin),
      maxDiscountPct: parseNum(r.maxDiscount),
    }));
  }

  /** Las listas a guardar: una lista sin precio toma el de la lista 1, para que nadie facture a 0. */
  tiersToSave(): PriceTier[] {
    const base = this.basePrice;
    return this.tiers.map(t => (t.price > 0 ? t : { ...t, price: base }));
  }
}

