import { num } from '../shared/inventory-math';

/**
 * Recálculo del costo promedio desde el kardex. Réplica exacta de Conectate
 * (`inventory/costs/cost_rebuild.dart`): solo las entradas con `unitCost > 0`
 * mueven el promedio,
 * `nuevo = (existencia × promedio + cantidad × costo) / (existencia + cantidad)`,
 * redondeado a 4 decimales en cada paso; las salidas bajan la existencia y no
 * cambian el promedio; una existencia negativa cuenta como cero. La existencia
 * es la del artículo (todas las bodegas).
 */
export interface StockMove { qtyDelta: number; unitCost: number; }

export const stockMoveFrom = (m: any): StockMove => ({ qtyDelta: num(m?.qtyDelta), unitCost: num(m?.unitCost) });

export interface CostRebuild {
  averageCost: number;
  /** Costo de la última entrada con costo (0 si no hubo). */
  lastEntryCost: number;
  qty: number;
  moves: number;
  costedEntries: number;
}

/** Recorre [moves] del más viejo al más nuevo. */
export function rebuildAverageCost(moves: Iterable<StockMove>, startAverage = 0): CostRebuild {
  let avg = startAverage, qty = 0, last = 0, count = 0, costed = 0;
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

/** Un artículo elegido para recalcular. */
export interface CostRow {
  productId: string;
  sku: string;
  name: string;
  currentAverage: number;
  currentCostPrice: number;
  currentQty: number;
  result: CostRebuild | null;
  /** Tenía más movimientos que el tope: falta el principio del kardex. */
  truncated: boolean;
  error: string | null;
}

export const costDifference = (r: CostRow) => (r.result ? r.result.averageCost - r.currentAverage : 0);

/** Hay algo que escribir: calculado, completo, con alguna entrada con costo y distinto del actual. */
export function canApplyCost(r: CostRow, withCostPrice: boolean): boolean {
  const res = r.result;
  if (!res || r.truncated || r.error || res.costedEntries === 0) return false;
  if (Math.abs(costDifference(r)) >= 0.0001) return true;
  return withCostPrice && Math.abs(res.lastEntryCost - r.currentCostPrice) >= 0.0001;
}
