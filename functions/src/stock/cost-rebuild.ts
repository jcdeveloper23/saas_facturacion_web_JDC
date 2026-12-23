/**
 * cost-rebuild.ts — costo promedio reconstruido desde el kardex (2026-12-23).
 *
 * Copia exacta de `rebuildAverageCost` de Conectate
 * (lib/features/accounting/inventory/costs/cost_rebuild.dart): la pantalla
 * «Recálculo de costos» calcula allí y el servidor aquí, y tienen que dar lo
 * mismo (lo prueba __tests__/cost-rebuild.test.ts con los mismos casos).
 *
 * Solo las entradas con `unitCost > 0` mueven el promedio,
 * `nuevo = (existencia × promedio + cantidad × costo) / (existencia + cantidad)`,
 * redondeado a 4 decimales en cada paso; las salidas bajan la existencia y no
 * cambian el promedio. La existencia es la del artículo (todas las bodegas).
 * Una existencia negativa cuenta como cero.
 */

export interface StockMove { qtyDelta: number; unitCost: number; }

export interface CostRebuild {
  averageCost: number;
  /** El costo de la última entrada con costo (0 si no hubo ninguna). */
  lastEntryCost: number;
  /** Existencias que resultan de sumar todos los movimientos. */
  qty: number;
  moves: number;
  costedEntries: number;
}

/** Como `_toDouble` de Dart: número, o texto con coma o punto; si no, 0. */
export function toNum(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(/,/g, '.'));
  return Number.isFinite(n) && String(v ?? '').trim() !== '' ? n : 0;
}

export function moveFromMap(m: Record<string, unknown>): StockMove {
  return { qtyDelta: toNum(m.qtyDelta), unitCost: toNum(m.unitCost) };
}

/** Del más viejo al más nuevo. */
export function rebuildAverageCost(moves: Iterable<StockMove>, startAverage = 0): CostRebuild {
  let avg = startAverage;
  let qty = 0;
  let last = 0;
  let count = 0;
  let costed = 0;
  for (const m of moves) {
    count++;
    if (m.qtyDelta > 0 && m.unitCost > 0) {
      const prev = qty > 0 ? qty : 0;
      const total = prev + m.qtyDelta;
      avg = Math.round(((prev * avg + m.qtyDelta * m.unitCost) / total) * 10000) / 10000;
      last = m.unitCost;
      costed++;
    }
    qty += m.qtyDelta;
  }
  return { averageCost: avg, lastEntryCost: last, qty, moves: count, costedEntries: costed };
}

/**
 * Si hay que escribir el promedio: kardex completo, alguna entrada con costo
 * y distinto del actual (el mismo criterio que `CostRow.canApply` de Conectate).
 */
export function shouldApplyAverage(r: CostRebuild, currentAverage: number, truncated: boolean): boolean {
  if (truncated || r.costedEntries === 0) return false;
  return Math.abs(r.averageCost - currentAverage) >= 0.0001;
}

export type CostRecalcScope = 'all' | 'family' | 'products';

export interface CostRecalcJobInput {
  scope: CostRecalcScope;
  familyId?: string;
  productIds?: string[];
}

export const MAX_JOB_PRODUCT_IDS = 1000;

/** Valida el alcance del trabajo; devuelve el error o el alcance limpio. */
export function readJobScope(d: Record<string, any>): CostRecalcJobInput | string {
  const scope = d.scope;
  if (scope === 'all') return { scope };
  if (scope === 'family') {
    const familyId = typeof d.familyId === 'string' ? d.familyId.trim() : '';
    if (!familyId || familyId.includes('/')) return 'Falta la categoría.';
    return { scope, familyId };
  }
  if (scope === 'products') {
    const raw: unknown[] = Array.isArray(d.productIds) ? d.productIds : [];
    const ids = [...new Set(raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '' && !x.includes('/')))];
    if (ids.length === 0) return 'No hay artículos que recalcular.';
    if (ids.length > MAX_JOB_PRODUCT_IDS) return `Como máximo ${MAX_JOB_PRODUCT_IDS} artículos por recálculo.`;
    return { scope, productIds: ids };
  }
  return 'Alcance desconocido.';
}

/** Artículos sin kardex propio: servicios, combos y los marcados sin stock. */
export function skipsKardex(p: Record<string, any>): boolean {
  return p.type === 'service' || p.noStock === true || p.isCombo === true;
}
