import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import {
  Doc, convertPurchaseLine, isStockTracked, resolvePurchaseFactor, resolveWarehouse, round4, round6, stockKey,
  weightedAverageCost,
} from './stock-logic';

export interface PurchaseStockResult {
  status: 'done' | 'skipped';
  reason?: string;
  movementsWritten: number;
}

/** Lo que entra por clave `${productId}|${warehouseCode}` (ya en unidades de venta). */
interface PurchaseKey {
  key: string;
  productId: string;
  warehouseCode: string;
  qty: number;
  /** Σ qty × unitCost de las líneas con costo (para el costo ponderado del movimiento). */
  costedValue: number;
  costedQty: number;
  /** Primer SKU/nombre de línea (la línea manda sobre el artículo, como antes). */
  sku?: string;
  name?: string;
  purchaseQty: number;
  purchaseUnitFactor?: number;
}

type Firestore = admin.firestore.Firestore;

/**
 * Suma al stock una compra recibida, en UNA transacción con todas las lecturas
 * antes de cualquier escritura (antes leía el artículo y el stock de la
 * segunda línea después de escribir la primera, y fallaba).
 *
 * Unidades de compra: si el artículo tiene `purchaseUnitFactor` > 1 (unidades
 * de venta por unidad de compra), entra `qty × factor` y el costo unitario del
 * movimiento y del promedio es `unitCost ÷ factor`. Ver resolvePurchaseFactor.
 */
export async function processPurchaseStock(
  db: Firestore,
  companyId: string,
  purchaseId: string,
  opts: { fallbackUserId?: string } = {},
): Promise<PurchaseStockResult> {
  const purchaseRef = db.doc(`companies/${companyId}/purchases/${purchaseId}`);
  const productRef = (id: string) => db.doc(`companies/${companyId}/products/${id}`);
  const stockRef = (pid: string, wh: string) => db.doc(`companies/${companyId}/products/${pid}/stocks/${wh}`);

  return db.runTransaction(async (tx): Promise<PurchaseStockResult> => {
    // ═══ FASE A — solo lecturas ═══════════════════════════════════════════════
    const purchaseSnap = await tx.get(purchaseRef);
    if (!purchaseSnap.exists) return { status: 'skipped', reason: 'purchase_not_found', movementsWritten: 0 };
    const purchase = purchaseSnap.data() as Doc;
    if (purchase['stockProcessed'] === true) return { status: 'skipped', reason: 'already_processed', movementsWritten: 0 };

    const lines = (Array.isArray(purchase['lines']) ? purchase['lines'] : []) as Doc[];
    const ids = [...new Set(lines.map(l => l['productId']).filter((id): id is string => typeof id === 'string' && id !== ''))];
    const products = new Map<string, Doc>();
    if (ids.length > 0) {
      const snaps = await tx.getAll(...ids.map(productRef));
      for (const s of snaps) if (s.exists) products.set(s.id, s.data() as Doc);
    }

    const keys = new Map<string, PurchaseKey>();
    for (const line of lines) {
      const productId = line['productId'];
      if (typeof productId !== 'string' || !productId) continue;
      const lineQty = Number(line['qty'] ?? 0);
      if (!(lineQty > 0)) continue;
      const product = products.get(productId);
      if (!product) { logger.warn('[onPurchaseReceive] Producto no encontrado — omitiendo línea.', { productId }); continue; }
      if (!isStockTracked(product)) continue;
      const warehouseCode = resolveWarehouse(line['warehouseCode'], purchase['warehouseCode']);
      if (!warehouseCode) {
        logger.warn('[onPurchaseReceive] Almacén no resuelto — omitiendo línea.', { productId, purchaseId });
        continue;
      }

      const conv = convertPurchaseLine(lineQty, Number(line['unitCost'] ?? 0), resolvePurchaseFactor(line, product));
      const key = stockKey(productId, warehouseCode);
      let k = keys.get(key);
      if (!k) {
        k = { key, productId, warehouseCode, qty: 0, costedValue: 0, costedQty: 0, purchaseQty: 0,
          sku: line['productSku'], name: line['productName'] };
        keys.set(key, k);
      }
      k.qty = round6(k.qty + conv.qty);
      if (conv.unitCost > 0) {
        k.costedValue += conv.qty * conv.unitCost;
        k.costedQty = round6(k.costedQty + conv.qty);
      }
      if (conv.factor > 1) {
        k.purchaseQty = round6(k.purchaseQty + lineQty);
        k.purchaseUnitFactor = conv.factor;
      }
    }

    const keyList = [...keys.values()];
    const stockSnaps = new Map<string, admin.firestore.DocumentSnapshot>();
    if (keyList.length > 0) {
      const snaps = await tx.getAll(...keyList.map(k => stockRef(k.productId, k.warehouseCode)));
      for (const s of snaps) stockSnaps.set(s.ref.path, s);
    }

    // ═══ FASE B — solo escrituras ═════════════════════════════════════════════
    const now = admin.firestore.Timestamp.now();
    const userId: string = purchase['updatedBy'] ?? purchase['createdBy'] ?? opts.fallbackUserId ?? 'system';

    // Promedio por artículo, encadenado si entra a varios almacenes. Se mantiene
    // la fórmula anterior: base = stock del almacén donde entra.
    const avgByProduct = new Map<string, number>();
    const qtyByProduct = new Map<string, number>();
    let movementsWritten = 0;

    for (const k of keyList) {
      const ref = stockRef(k.productId, k.warehouseCode);
      const snap = stockSnaps.get(ref.path);
      const stockData = snap?.exists ? snap.data() as Doc : undefined;
      const currentStockQty = Number(stockData?.['qty'] ?? 0);
      const warehouseName = (stockData?.['warehouseName'] as string | undefined) ?? '';
      const product = products.get(k.productId) ?? {};

      // Costo unitario del movimiento: ponderado de las líneas con costo.
      const unitCost = k.costedQty > 0 ? round4(k.costedValue / k.costedQty) : 0;
      const currentAvg = avgByProduct.get(k.productId) ?? Number(product['averageCost'] ?? 0);
      avgByProduct.set(k.productId, weightedAverageCost(currentStockQty, currentAvg, k.costedQty, unitCost));

      if (stockData) {
        tx.update(ref, {
          qty: admin.firestore.FieldValue.increment(k.qty),
          available: admin.firestore.FieldValue.increment(k.qty),
          lastUpdatedAt: now,
          lastUpdatedQty: currentStockQty,
        });
      } else {
        tx.set(ref, {
          warehouseCode: k.warehouseCode,
          warehouseName,
          qty: k.qty,
          available: k.qty,
          reserved: 0,
          pendingReceive: 0,
          stockMin: 0,
          stockMax: 0,
          lastUpdatedAt: now,
          lastUpdatedQty: 0,
        });
      }

      qtyByProduct.set(k.productId, round6((qtyByProduct.get(k.productId) ?? 0) + k.qty));

      tx.set(db.collection(`companies/${companyId}/stock-movements`).doc(), {
        type: 'purchase',
        productId: k.productId,
        productSku: k.sku ?? product['sku'] ?? '',
        productName: k.name ?? product['name'] ?? '',
        warehouseCode: k.warehouseCode,
        warehouseName,
        qtyBefore: currentStockQty,
        qtyAfter: round6(currentStockQty + k.qty),
        qtyDelta: k.qty,
        unitCost,
        ...(k.purchaseUnitFactor ? { purchaseUnitFactor: k.purchaseUnitFactor, purchaseQty: k.purchaseQty } : {}),
        sourceDocId: purchaseId,
        sourceDocType: 'purchase',
        userId,
        createdAt: now,
      });
      movementsWritten++;
    }

    for (const [pid, qty] of qtyByProduct) {
      tx.update(productRef(pid), {
        stockQty: admin.firestore.FieldValue.increment(qty),
        stockAvailable: admin.firestore.FieldValue.increment(qty),
        averageCost: avgByProduct.get(pid) ?? Number(products.get(pid)?.['averageCost'] ?? 0),
        updatedAt: now,
      });
    }

    tx.update(purchaseRef, {
      stockProcessed: true,
      stockProcessedAt: now,
      updatedAt: now,
      ...(purchase['stockError'] !== undefined ? { stockError: admin.firestore.FieldValue.delete() } : {}),
    });

    return { status: 'done', movementsWritten };
  });
}
