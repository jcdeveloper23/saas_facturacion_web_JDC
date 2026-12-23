import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { processPurchaseStock } from './purchase-stock-core';

/**
 * onPurchaseReceive
 *
 * Firestore trigger that increments inventory whenever a purchase order
 * transitions to status='received'.
 *
 * Trigger: onDocumentWritten (covers both create-with-received and update)
 * Path:    companies/{companyId}/purchases/{purchaseId}
 *
 * Activation condition:
 *   before.status !== 'received'  AND
 *   after.status  === 'received'  AND
 *   !after.stockProcessed
 *
 * Per qualifying line (trackStock=true, type!='service', noStock!=true, qty>0),
 * accumulated per `${productId}|${warehouseCode}`:
 *   0. Converts purchase units: qty × product.purchaseUnitFactor (when > 1),
 *      unitCost ÷ factor (see resolvePurchaseFactor in stock-logic.ts)
 *   1. Increments ProductStock.qty / available in the resolved warehouse
 *   2. Increments Product.stockQty / stockAvailable aggregate
 *   3. Recalculates Product.averageCost (weighted average)
 *   4. Writes a StockMovement of type 'purchase'
 *
 * Marks purchase.stockProcessed = true for idempotency.
 *
 * Warehouse resolution (cascade per line):
 *   line.warehouseCode → purchase.warehouseCode
 *
 * Average cost formula (only when unitCost > 0):
 *   newAvgCost = (currentStockQty * currentAvgCost + qty * unitCost) / newTotalQty
 *   Rounded to 4 decimal places.
 *
 * Idempotency: runTransaction re-reads the purchase document inside the
 * transaction to prevent double-processing on Firestore trigger retries.
 * All reads happen before any write (see purchase-stock-core.ts).
 *
 * Errors: never re-thrown (prevents infinite Firestore retries).
 * On failure: sets purchase.stockError so the UI can surface it.
 */
export const onPurchaseReceive = onDocumentWritten(
  'companies/{companyId}/purchases/{purchaseId}',
  async (event) => {
    // Deletion event → ignore
    if (!event.data?.after.exists) return;

    // before may be undefined when the doc is created directly with status='received'
    const before = event.data.before.exists
      ? event.data.before.data() as Record<string, any>
      : undefined;
    const after = event.data.after.data() as Record<string, any>;

    const { companyId, purchaseId } = event.params;

    // ── Activation condition ──────────────────────────────────────────────────
    const isReceiving =
      before?.['status'] !== 'received' &&
      after['status']    === 'received' &&
      !after['stockProcessed'];

    if (!isReceiving) return;

    const lines = (after['lines'] ?? []) as Record<string, any>[];

    if (lines.length === 0) {
      logger.info('[onPurchaseReceive] Compra sin líneas — saliendo.', { companyId, purchaseId });
      return;
    }

    const db = admin.firestore();

    logger.info('[onPurchaseReceive] Evento RECEPCIÓN detectado.', { companyId, purchaseId });

    // ── Transacción: lecturas primero, escrituras después ──────────────────────
    try {
      const result = await processPurchaseStock(db, companyId, purchaseId);
      logger.info(`[onPurchaseReceive] RECEPCIÓN ${result.status === 'done' ? 'completada' : 'omitida'}.`, {
        companyId, purchaseId, ...result,
      });
    } catch (err) {
      // Never re-throw — Firestore would retry indefinitely on unhandled errors
      logger.error('[onPurchaseReceive] Error en transacción de stock.', { companyId, purchaseId, err });

      try {
        await db.doc(`companies/${companyId}/purchases/${purchaseId}`).update({
          stockError: err instanceof Error ? err.message : 'Error inesperado actualizando stock',
          updatedAt:  admin.firestore.Timestamp.now()
        });
      } catch (updateErr) {
        logger.error('[onPurchaseReceive] Error marcando stockError:', { updateErr });
      }
    }
  }
);
