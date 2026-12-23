/**
 * stock-document-entry.ts — las líneas del asiento de un documento de stock
 * (Ingreso, Baja y Toma física de inventario; contrato D, 2026-12-23).
 *
 *   receipt        DEBE  inventario (cuenta resuelta de cada línea)
 *                  HABER la contrapartida del documento (`accountCode`)
 *   issue          al revés
 *   physicalCount  por línea, según el signo de la diferencia (`qtyDelta`):
 *                  sobrante como un ingreso, faltante como una baja
 *
 * Valor de cada línea = |qtyDelta| × unitCost, al centavo. Las líneas se
 * agrupan por cuenta y se netea cada cuenta (en una toma física, sobrantes y
 * faltantes de la misma cuenta se compensan). Sin Firestore: lo usa
 * generate-journal-entry-from-stock-document.ts.
 */

import { AccountRef } from './category-accounts';

export type StockDocType = 'receipt' | 'issue' | 'physicalCount';

export interface StockDocLineLike {
  productId?: string;
  sku?: string;
  name?: string;
  qtyDelta?: number;
  unitCost?: number;
}

export interface StockDocLike {
  type?: string;
  number?: string;
  reason?: string;
  lines?: StockDocLineLike[];
}

export interface StockEntryLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description: string;
}

export const STOCK_DOC_LABELS: Record<StockDocType, string> = {
  receipt: 'Ingreso de inventario',
  issue: 'Baja de inventario',
  physicalCount: 'Toma física de inventario',
};

export function isStockDocType(v: unknown): v is StockDocType {
  return v === 'receipt' || v === 'issue' || v === 'physicalCount';
}

/** «Ingreso de inventario ING-000001 — motivo». */
export function stockDocConcept(doc: StockDocLike): string {
  const label = isStockDocType(doc.type) ? STOCK_DOC_LABELS[doc.type] : 'Documento de inventario';
  const reason = typeof doc.reason === 'string' ? doc.reason.trim() : '';
  const base = `${label} ${doc.number ?? ''}`.trim();
  return reason ? `${base} — ${reason}` : base;
}

const cents = (n: number) => Math.round(n * 100);

/**
 * +1 si la línea entra al inventario (Debe inventario), −1 si sale, 0 si no
 * mueve nada. Ingreso y baja van por el tipo; la toma física, por el signo.
 */
export function lineDirection(type: StockDocType, qtyDelta: number): 1 | -1 | 0 {
  if (!(Math.abs(qtyDelta) > 0)) return 0;
  if (type === 'receipt') return 1;
  if (type === 'issue') return -1;
  return qtyDelta > 0 ? 1 : -1;
}

/**
 * Las líneas del asiento. `inventoryFor` da la cuenta de inventario de cada
 * artículo; `counterpart`, la del documento. Devuelve [] si nada tiene valor
 * (sin costo, o una toma física que se compensa entera).
 */
export function buildStockDocumentEntryLines(
  doc: StockDocLike,
  inventoryFor: (productId: string | undefined) => AccountRef,
  counterpart: AccountRef,
): StockEntryLine[] {
  if (!isStockDocType(doc.type)) throw new Error(`Tipo de documento de stock desconocido: ${doc.type}`);
  const type = doc.type;
  const concept = stockDocConcept(doc);

  // Neto por cuenta en centavos: positivo = Debe, negativo = Haber.
  const net = new Map<string, { account: AccountRef; cents: number }>();
  const add = (account: AccountRef, c: number) => {
    const b = net.get(account.code);
    if (b) b.cents += c;
    else net.set(account.code, { account, cents: c });
  };

  for (const l of doc.lines ?? []) {
    const delta = Number(l.qtyDelta ?? 0);
    const dir = lineDirection(type, delta);
    const value = cents(Math.abs(delta) * Math.max(0, Number(l.unitCost ?? 0)));
    if (dir === 0 || value === 0) continue;
    add(inventoryFor(l.productId), dir * value);
    add(counterpart, -dir * value);
  }

  const out: StockEntryLine[] = [];
  // Primero los Debe, luego los Haber; dentro, en el orden de aparición.
  for (const side of [1, -1]) {
    for (const { account, cents: c } of net.values()) {
      if (c === 0 || Math.sign(c) !== side) continue;
      const isCounterpart = account.code === counterpart.code;
      out.push({
        accountCode: account.code,
        accountName: account.name,
        debit: c > 0 ? c / 100 : 0,
        credit: c < 0 ? -c / 100 : 0,
        description: isCounterpart ? `Contrapartida — ${concept}` : `Inventario — ${concept}`,
      });
    }
  }
  return out;
}

/**
 * Qué hacer con una escritura del documento:
 *  - `entry`: acaba de quedar aplicado (creado ya aplicado o draft → applied) y
 *    no tiene asiento.
 *  - `reversal`: acaba de anularse y tiene asiento sin reversa.
 *  - null: nada (incluye la propia escritura de `journalEntryId`, que no
 *    cambia el estado: así el trigger no se dispara en bucle).
 */
export function stockDocAction(
  before: Record<string, any> | undefined,
  after: Record<string, any> | undefined,
): 'entry' | 'reversal' | null {
  if (!after) return null;
  const was = before?.status;
  const is = after.status;
  if (is === 'applied' && was !== 'applied' && !after.journalEntryId) return 'entry';
  if (is === 'void' && was !== 'void' && after.journalEntryId && !after.reversalEntryId) return 'reversal';
  return null;
}
