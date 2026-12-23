/**
 * Cuentas puras del módulo Inventario, sin Firestore.
 *
 * Réplica de Conectate (`inventory/stock_documents/services/stock_math.dart`
 * y `products/stock_adjust.dart`): las dos apps escriben los mismos
 * documentos, así que tienen que hacer exactamente las mismas cuentas.
 */

/** Lee un número de Firestore o de un texto (acepta coma decimal). */
export function num(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

/** Redondeo a 2 decimales para importes. */
export function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/** Redondeo a 4 decimales, como el costo promedio de FacturaEc. */
export function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/** Cantidad escrita a mano: acepta coma decimal. Vacío o inválido → null. */
export function parseQty(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return isFinite(text) ? text : null;
  const t = String(text ?? '').trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/** 3 → «3», 2.5 → «2.5». */
export function formatQty(v: number): string {
  if (v === Math.round(v)) return v.toFixed(0);
  return v.toFixed(3).replace(/0+$/, '');
}

/** Cómo mueve el stock cada línea: entrada, salida o fijar (toma física). */
export type StockOperation = 'in' | 'out' | 'set';

/** Cuánto cambia el stock del almacén (`deltaAjuste` de Conectate). */
export function stockDelta(op: StockOperation, qty: number, current: number): number {
  if (op === 'in') return qty;
  if (op === 'out') return -qty;
  return qty - current;
}

/**
 * Costo promedio ponderado tras una entrada, sobre el **total** del artículo
 * (`weightedAverageCost` de Conectate, como `onPurchaseReceive`). Sin costo o
 * sin existencias resultantes, no cambia. Redondeado a 4 decimales.
 */
export function weightedAverageCost(qtyBefore: number, avgBefore: number, qtyIn: number, unitCost: number): number {
  const base = qtyBefore < 0 ? 0 : qtyBefore;
  const total = base + qtyIn;
  if (unitCost <= 0 || qtyIn <= 0 || total <= 0) return avgBefore;
  return round4((base * avgBefore + qtyIn * unitCost) / total);
}

/** Busca por SKU o nombre. */
export function matchesQuery(q: string, ...fields: (string | undefined)[]): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return fields.some(f => (f ?? '').toLowerCase().includes(t));
}

export const byName = <T extends { name: string }>(a: T, b: T) =>
  a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'es');
