import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import {
  AggregatedKey, Contribution, Doc, aggregateByKey, comboComponentIds, comboInfoFromLines, comboMovementFields,
  expandInvoiceLines, parseStockLines, round6, toStockLines,
} from './stock-logic';

export type InvoiceStockMode = 'issue' | 'void';

export interface InvoiceStockResult {
  /** 'done' si movió (o marcó) stock; 'skipped' si un guardián lo impidió. */
  status: 'done' | 'skipped';
  reason?: string;
  movementsWritten: number;
}

type Firestore = admin.firestore.Firestore;
type Tx = admin.firestore.Transaction;
type Ref = admin.firestore.DocumentReference;

/** `tx.getAll` sin repetir referencias; `getAll()` vacío lanza, por eso la guarda. */
async function readAll(tx: Tx, refs: Ref[]): Promise<Map<string, admin.firestore.DocumentSnapshot>> {
  const unique = new Map<string, Ref>();
  for (const r of refs) unique.set(r.path, r);
  const out = new Map<string, admin.firestore.DocumentSnapshot>();
  if (unique.size === 0) return out;
  const snaps = await tx.getAll(...unique.values());
  for (const s of snaps) out.set(s.ref.path, s);
  return out;
}

/**
 * Mueve el stock de una factura (o nota de crédito) en UNA transacción, en dos
 * fases: A) solo lecturas (factura, artículos, componentes de combos, stocks
 * por almacén); B) solo escrituras. El Admin SDK lanza «Firestore transactions
 * require all reads to be executed before all writes» si se lee tras escribir,
 * que es lo que pasaba antes con facturas de 2+ líneas.
 *
 * Lo usa el disparador onInvoiceStock y, para reprocesar facturas que quedaron
 * con `stockError`, el callable reprocessStock.
 */
export async function processInvoiceStock(
  db: Firestore,
  companyId: string,
  invoiceId: string,
  mode: InvoiceStockMode,
  opts: { defaultWarehouseCode?: string; fallbackUserId?: string } = {},
): Promise<InvoiceStockResult> {
  const invoiceRef = db.doc(`companies/${companyId}/invoices/${invoiceId}`);
  const productRef = (id: string) => db.doc(`companies/${companyId}/products/${id}`);
  const stockRef = (pid: string, wh: string) => db.doc(`companies/${companyId}/products/${pid}/stocks/${wh}`);

  return db.runTransaction(async (tx): Promise<InvoiceStockResult> => {
    // ═══ FASE A — solo lecturas ═══════════════════════════════════════════════
    const invoiceSnap = await tx.get(invoiceRef);
    if (!invoiceSnap.exists) return { status: 'skipped', reason: 'invoice_not_found', movementsWritten: 0 };
    const invoice = invoiceSnap.data() as Doc;

    // Guardianes de idempotencia, dentro de la transacción.
    if (mode === 'issue' && invoice['stockProcessed'] === true) {
      return { status: 'skipped', reason: 'already_processed', movementsWritten: 0 };
    }
    if (mode === 'void' && (invoice['stockProcessed'] !== true || invoice['stockRestored'] === true)) {
      return { status: 'skipped', reason: invoice['stockRestored'] === true ? 'already_restored' : 'never_processed', movementsWritten: 0 };
    }

    const isCreditNote = invoice['isCreditNote'] === true || invoice['documentType'] === 'creditNote';
    const lines = (Array.isArray(invoice['lines']) ? invoice['lines'] : []) as Doc[];

    // Al anular: lo que de verdad se movió al emitir (stockLines). Si la
    // factura es anterior a stockLines, se re-expande SIN combos, porque
    // entonces los combos no descontaban a sus componentes.
    const saved = mode === 'void' ? parseStockLines(invoice['stockLines']) : undefined;

    const firstIds = saved
      ? saved.map(s => s.productId)
      : lines.map(l => l['productId']).filter((id): id is string => typeof id === 'string' && id !== '');
    const productSnaps = await readAll(tx, firstIds.map(productRef));
    const products = new Map<string, Doc>();
    for (const [, s] of productSnaps) if (s.exists) products.set(s.id, s.data() as Doc);

    let contributions: Contribution[];
    const skipped: { productId: string; reason: string; comboProductId?: string }[] = [];

    if (saved) {
      contributions = [];
      for (const s of saved) {
        if (!products.has(s.productId)) { skipped.push({ productId: s.productId, reason: 'product_not_found' }); continue; }
        contributions.push(s);
      }
    } else {
      const expandCombos = mode === 'issue';
      if (expandCombos) {
        const compIds = comboComponentIds(lines, products);
        const compSnaps = await readAll(tx, compIds.map(productRef));
        for (const [, s] of compSnaps) if (s.exists) products.set(s.id, s.data() as Doc);
      }
      const r = expandInvoiceLines(lines, products, {
        invoiceWarehouse: invoice['warehouseCode'],
        defaultWarehouse: opts.defaultWarehouseCode,
        expandCombos,
      });
      contributions = r.contributions;
      skipped.push(...r.skipped);
    }

    const keys: AggregatedKey[] = aggregateByKey(contributions, comboInfoFromLines(lines));
    const stockSnaps = await readAll(tx, keys.map(k => stockRef(k.productId, k.warehouseCode)));

    if (skipped.length > 0) {
      logger.warn('[onInvoiceStock] Líneas omitidas.', { companyId, invoiceId, skipped });
    }

    // ═══ FASE B — solo escrituras ═════════════════════════════════════════════
    const now = admin.firestore.Timestamp.now();
    const userId: string = mode === 'void'
      ? (invoice['updatedBy'] ?? invoice['createdBy'] ?? opts.fallbackUserId ?? 'system')
      : (invoice['createdBy'] ?? opts.fallbackUserId ?? 'system');

    // Suma cuando la mercancía vuelve: una factura anulada o una nota de
    // crédito emitida. Resta cuando sale: una factura emitida o una NC anulada.
    const entra = isCreditNote ? mode === 'issue' : mode === 'void';
    const sign = entra ? 1 : -1;

    const productDelta = new Map<string, number>();
    let movementsWritten = 0;

    for (const k of keys) {
      const ref = stockRef(k.productId, k.warehouseCode);
      const stockSnap = stockSnaps.get(ref.path);
      const stockData = stockSnap?.exists ? stockSnap.data() as Doc : undefined;
      const currentQty = Number(stockData?.['qty'] ?? 0);
      const currentAvailable = Number(stockData?.['available'] ?? 0);
      const warehouseName = (stockData?.['warehouseName'] as string | undefined) ?? '';
      const delta = round6(sign * k.qty);
      const newQty = round6(currentQty + delta);

      if (stockData) {
        tx.update(ref, {
          qty: newQty,
          available: round6(currentAvailable + delta),
          lastUpdatedAt: now,
          lastUpdatedQty: currentQty,
        });
      } else {
        // Sin documento de stock en el almacén: se crea (nunca por debajo de 0).
        tx.set(ref, {
          warehouseCode: k.warehouseCode,
          warehouseName,
          qty: Math.max(0, delta),
          available: Math.max(0, delta),
          reserved: 0,
          pendingReceive: 0,
          stockMin: 0,
          stockMax: 0,
          lastUpdatedAt: now,
          lastUpdatedQty: 0,
        });
        if (delta < 0) {
          logger.warn('[onInvoiceStock] Venta registrada sin stock previo en almacén.', {
            productId: k.productId, warehouseCode: k.warehouseCode, invoiceId,
          });
        }
      }

      productDelta.set(k.productId, round6((productDelta.get(k.productId) ?? 0) + delta));

      const product = products.get(k.productId) ?? {};
      tx.set(db.collection(`companies/${companyId}/stock-movements`).doc(), {
        type: entra ? 'return_sale' : 'sale',
        productId: k.productId,
        productSku: product['sku'] ?? '',
        productName: product['name'] ?? '',
        warehouseCode: k.warehouseCode,
        warehouseName,
        qtyBefore: currentQty,
        qtyAfter: newQty,
        qtyDelta: delta,
        ...comboMovementFields(k),
        sourceDocId: invoiceId,
        sourceDocType: 'invoice',
        userId,
        createdAt: now,
      });
      movementsWritten++;
    }

    // Un solo update del total por artículo (aunque salga de varios almacenes).
    for (const [pid, delta] of productDelta) {
      tx.update(productRef(pid), {
        stockQty: admin.firestore.FieldValue.increment(delta),
        stockAvailable: admin.firestore.FieldValue.increment(delta),
        updatedAt: now,
      });
    }

    const clearError = invoice['stockError'] !== undefined
      ? { stockError: admin.firestore.FieldValue.delete() }
      : {};
    if (mode === 'issue') {
      tx.update(invoiceRef, {
        stockProcessed: true,
        stockProcessedAt: now,
        stockLines: toStockLines(contributions),
        updatedAt: now,
        ...clearError,
      });
    } else {
      tx.update(invoiceRef, {
        stockRestored: true,
        stockRestoredAt: now,
        updatedAt: now,
        ...clearError,
      });
    }

    return { status: 'done', movementsWritten };
  });
}

/** Almacén por defecto de la empresa (fuera de la transacción: no cambia en un instante). */
export async function readDefaultWarehouse(db: Firestore, companyId: string): Promise<string | undefined> {
  try {
    const snap = await db.doc(`companies/${companyId}/configuration/general`).get();
    return snap.data()?.['stock']?.['defaultWarehouseCode'] as string | undefined;
  } catch {
    return undefined;
  }
}
