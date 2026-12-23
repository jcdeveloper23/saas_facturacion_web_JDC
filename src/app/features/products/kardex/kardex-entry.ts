import { Timestamp } from '@angular/fire/firestore';

/**
 * Kardex de un artículo: réplica exacta de `products/kardex/kardex_entry.dart`
 * de Conectate (mismos campos de `stock-movements` y mismos cálculos).
 */
export interface KardexMove {
  id: string;
  /** `sale`, `return_sale`, `purchase`, `adjustment`, `transfer_in`, `transfer_out`. */
  type: string;
  warehouseCode: string;
  warehouseName: string;
  qtyDelta: number;
  /** 0 si el movimiento no lo trae (las ventas no lo traen). */
  unitCost: number;
  reason: string;
  /** `invoice`, `purchase`, `adjustment`, `transfer`. */
  sourceDocType: string;
  sourceDocId: string;
  /** ING-000001, EGR-000001, TF-000001… (solo los documentos de stock lo traen). */
  sourceDocNumber: string;
  isReversal: boolean;
  date: Date | null;
}

/** Número de Firestore o texto con coma decimal; si no, 0. */
export function kardexNum(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = Number(String(v ?? '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

const str = (v: unknown) => String(v ?? '').trim();

export function kardexMoveFromMap(id: string, m: Record<string, any>): KardexMove {
  const f = m['createdAt'];
  return {
    id,
    type: String(m['type'] ?? ''),
    warehouseCode: String(m['warehouseCode'] ?? ''),
    warehouseName: String(m['warehouseName'] ?? ''),
    qtyDelta: kardexNum(m['qtyDelta']),
    unitCost: kardexNum(m['unitCost']),
    reason: str(m['reason']),
    sourceDocType: String(m['sourceDocType'] ?? ''),
    sourceDocId: String(m['sourceDocId'] ?? ''),
    sourceDocNumber: str(m['sourceDocNumber']),
    isReversal: m['isReversal'] === true,
    date: f instanceof Timestamp ? f.toDate() : null,
  };
}

/** Qué es, en una palabra: «Venta», «Compra», «Ingreso», «Baja»… */
export function kardexTypeLabel(m: KardexMove): string {
  if (m.isReversal || m.reason.startsWith('Anulación')) return 'Anulación';
  switch (m.type) {
    case 'sale': return 'Venta';
    case 'return_sale': return 'Devolución venta';
    case 'purchase': return 'Compra';
    case 'transfer_in': return 'Traspaso entrada';
    case 'transfer_out': return 'Traspaso salida';
  }
  const n = m.sourceDocNumber.toUpperCase();
  if (n.startsWith('ING')) return 'Ingreso';
  if (n.startsWith('EGR')) return 'Baja';
  if (n.startsWith('TF')) return 'Toma física';
  return 'Ajuste';
}

/** Una fila del kardex: el movimiento y cómo queda la existencia después. */
export interface KardexLine {
  move: KardexMove;
  /** El costo con que entra o sale: el del movimiento, o el promedio del momento. */
  price: number;
  balanceQty: number;
  /** Costo promedio del artículo después del movimiento. */
  balanceUnitCost: number;
  qtyIn: number;
  qtyOut: number;
  balanceTotal: number;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const round6 = (v: number) => Math.round(v * 1000000) / 1000000;

/**
 * Recorre `ascending` (del más viejo al más nuevo) y arma las filas.
 *
 * El costo promedio es el del artículo (todas las bodegas), con la misma
 * fórmula que `rebuildAverageCost`: solo las entradas con costo lo mueven.
 * La existencia es la de `warehouseCode` si se da, o la total. Devuelve solo
 * las filas de esa bodega.
 */
export function buildKardex(ascending: KardexMove[], warehouseCode?: string | null): KardexLine[] {
  let avg = 0;
  let total = 0;
  const byWh = new Map<string, number>();
  const out: KardexLine[] = [];
  for (const m of ascending) {
    const price = m.unitCost > 0 ? m.unitCost : avg;
    if (m.qtyDelta > 0 && m.unitCost > 0) {
      const before = total > 0 ? total : 0;
      avg = Math.round(((before * avg + m.qtyDelta * m.unitCost) / (before + m.qtyDelta)) * 10000) / 10000;
    }
    total += m.qtyDelta;
    const inWh = (byWh.get(m.warehouseCode) ?? 0) + m.qtyDelta;
    byWh.set(m.warehouseCode, inWh);
    if (warehouseCode && m.warehouseCode !== warehouseCode) continue;
    const balanceQty = round6(warehouseCode ? inWh : total);
    out.push({
      move: m,
      price,
      balanceQty,
      balanceUnitCost: avg,
      qtyIn: m.qtyDelta > 0 ? m.qtyDelta : 0,
      qtyOut: m.qtyDelta < 0 ? -m.qtyDelta : 0,
      balanceTotal: round2(balanceQty * avg),
    });
  }
  return out;
}

/** Existencia por bodega que resulta de sumar todos los movimientos. */
export function stockByWarehouse(moves: Iterable<KardexMove>): Map<string, number> {
  const r = new Map<string, number>();
  for (const m of moves) r.set(m.warehouseCode, round6((r.get(m.warehouseCode) ?? 0) + m.qtyDelta));
  return r;
}

/** Cantidad sin ceros de más: 3, 2.5, 0.125. */
export function kardexQty(v: number): string {
  if (v === Math.round(v)) return v.toFixed(0);
  return v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
}
