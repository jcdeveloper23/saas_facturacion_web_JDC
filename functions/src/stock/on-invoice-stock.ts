import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { processInvoiceStock, readDefaultWarehouse } from './invoice-stock-core';

/**
 * onInvoiceStock
 *
 * Firestore trigger that moves inventory whenever an invoice changes state.
 * Runs independently of onInvoiceEmit — stock logic is decoupled from the SRI
 * pipeline and applies to all invoicing modes: basic, advanced and electronic.
 *
 * Handles two events:
 *
 *   EVENT 1 — Emission (any status → 'issued', stockProcessed not set)
 *     Combos (isCombo=true) are expanded first: each component moves
 *     line.quantity × item.qty in the line's warehouse (no recursion).
 *     For each line/component with trackStock=true and noStock=false:
 *       · Decrements ProductStock.qty / available
 *       · Decrements Product.stockQty / stockAvailable (aggregate)
 *       · Writes a StockMovement of type 'sale'
 *     Marks invoice.stockProcessed = true (idempotency guard) and saves
 *     invoice.stockLines = [{productId, warehouseCode, qty, comboProductId?}].
 *
 *   EVENT 2 — Void (any status → 'void', stockProcessed=true, stockRestored not set)
 *     Exact reversal of event 1 using type 'return_sale', from stockLines when
 *     present (legacy invoices: re-read lines without expanding combos).
 *     Marks invoice.stockRestored = true (idempotency guard).
 *
 * Warehouse resolution (cascade):
 *   line.warehouseCode → invoice.warehouseCode → config.defaultWarehouseCode
 *
 * Idempotency: both events use runTransaction with an inner re-read of the
 * invoice document to prevent double-processing on Firestore trigger retries.
 * All reads happen before any write (see invoice-stock-core.ts); quantities
 * are accumulated per `${productId}|${warehouseCode}`.
 *
 * Errors: never re-thrown (would cause infinite Firestore retries).
 * On failure: sets invoice.stockError so the UI can surface it.
 */
export const onInvoiceStock = onDocumentWritten(
  'companies/{companyId}/invoices/{invoiceId}',
  async (event) => {
    // after.exists = false means deletion → ignore
    if (!event.data?.after.exists) return;

    // before may not exist when the document is created directly with status='issued'
    const before = event.data.before.exists
      ? event.data.before.data() as Record<string, any>
      : undefined;
    const after  = event.data.after.data() as Record<string, any>;

    const { companyId, invoiceId } = event.params;

    // ── Determine which event this is ─────────────────────────────────────────
    // before is undefined when the doc is created directly with status='issued'
    // (no draft step). In that case before?.['status'] is undefined → !== 'issued' → ✓
    const isNewIssuance =
      before?.['status'] !== 'issued' &&
      after['status']    === 'issued' &&
      !after['stockProcessed'];

    const isVoiding =
      before?.['status'] !== 'void' &&
      after['status']    === 'void'  &&
      after['stockProcessed'] === true &&
      !after['stockRestored'];

    if (!isNewIssuance && !isVoiding) return;

    // Una nota de crédito vive en esta misma colección, y hasta ahora el
    // disparador no la distinguía: al emitirla volvía a **restar** stock,
    // cuando una devolución lo devuelve. Con esto, el signo se invierte.
    const isCreditNote =
      after['isCreditNote'] === true || after['documentType'] === 'creditNote';

    const lines = (after['lines'] ?? []) as Record<string, any>[];

    if (lines.length === 0) {
      logger.info('[onInvoiceStock] Factura sin líneas — saliendo.', { companyId, invoiceId });
      return;
    }

    const db         = admin.firestore();
    const docLabel   = isCreditNote ? 'NC' : 'Factura';
    const eventLabel = isNewIssuance ? 'EMISIÓN' : 'ANULACIÓN';

    logger.info(`[onInvoiceStock] ${docLabel}: evento ${eventLabel} detectado.`, { companyId, invoiceId });

    // Almacén por defecto de la empresa (fuera de la transacción).
    const defaultWarehouseCode = await readDefaultWarehouse(db, companyId);

    // ── Transacción: lecturas primero, escrituras después ──────────────────────
    try {
      const result = await processInvoiceStock(
        db, companyId, invoiceId, isNewIssuance ? 'issue' : 'void', { defaultWarehouseCode },
      );
      logger.info(`[onInvoiceStock] ${eventLabel} ${result.status === 'done' ? 'completada' : 'omitida'}.`, {
        companyId, invoiceId, ...result,
      });
    } catch (err) {
      // Never re-throw — Firestore would retry indefinitely on unhandled errors
      logger.error('[onInvoiceStock] Error en transacción de stock.', { companyId, invoiceId, err });

      try {
        await db.doc(`companies/${companyId}/invoices/${invoiceId}`).update({
          stockError: err instanceof Error ? err.message : 'Error inesperado actualizando stock',
          updatedAt:  admin.firestore.Timestamp.now()
        });
      } catch (updateErr) {
        logger.error('[onInvoiceStock] Error marcando stockError:', { updateErr });
      }
    }
  }
);
