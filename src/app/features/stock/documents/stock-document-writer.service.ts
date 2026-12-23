import { Injectable, inject } from '@angular/core';
import { Timestamp, doc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { formatQty, num, round2, stockDelta, weightedAverageCost } from '../shared/inventory-math';
import {
  MAX_STOCK_DOC_LINES, STOCK_DOC_TYPES, StockDocLine, StockDocType, StockDocumentError,
  StockDraftLine, WarehouseRef, baseQty, formatStockDocNumber, stockLineToMap
} from './stock-document.model';
import { StockDocExtras, extrasToMap, kardexMovement, writeWarehouseStock } from './stock-writes';

export interface ApplyStockDocumentInput {
  type: StockDocType;
  warehouse: WarehouseRef;
  date: Date;
  reason: string;
  notes: string;
  lines: StockDraftLine[];
  /** Cuenta, proveedor, relacionado, adjuntos… (contrato D). */
  extras?: StockDocExtras;
  /**
   * Id del documento. Si ya existe tiene que ser un borrador (se conserva su
   * número); si no, se crea con ese id (sirve para subir los adjuntos antes).
   */
  docId?: string;
}

/**
 * Aplica un documento de inventario **en una sola transacción**: o entra todo
 * o no pasa nada. Réplica exacta de `applyStockDocument` de Conectate
 * (`stock_documents/services/stock_document_writer.dart`).
 *
 * Por cada línea escribe:
 *   1. `products/{id}/stocks/{almacén}` (qty, available),
 *   2. `products/{id}.stockQty` / `stockAvailable` (y `averageCost` en un ingreso),
 *   3. un asiento en `stock-movements` (type `adjustment`, `sourceDocId`,
 *      `sourceDocNumber` = el documento).
 * El delta sale de lo leído **dentro** de la transacción.
 *
 * Numeración: `counters/stockDocuments`, un campo por tipo, en la misma
 * transacción. Devuelve el número asignado (`ING-000001`).
 */
@Injectable({ providedIn: 'root' })
export class StockDocumentWriterService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  /** Un id nuevo de `stock-documents`, para subir adjuntos antes de guardar. */
  newId(): string {
    return doc(this.db.col('stock-documents')).id;
  }

  async apply(input: ApplyStockDocumentInput): Promise<string> {
    const { type, warehouse, date, reason, notes, lines } = input;
    if (!this.access.canCreateStock()) {
      throw new StockDocumentError('Tu rol no tiene permiso para crear movimientos de inventario (Inventario › Crear). Pídeselo al administrador en Usuarios.');
    }
    if (!lines.length) throw new StockDocumentError('Agrega al menos un artículo.');
    if (lines.length > MAX_STOCK_DOC_LINES) {
      throw new StockDocumentError(`Un documento admite hasta ${MAX_STOCK_DOC_LINES} artículos. Divídelo en varios.`);
    }
    if (new Set(lines.map(l => l.item.id)).size !== lines.length) {
      throw new StockDocumentError('Hay un artículo repetido: deja una sola línea por artículo.');
    }

    const counterRef = this.db.ref('counters', 'stockDocuments');
    const docRef = input.docId ? this.db.ref('stock-documents', input.docId) : doc(this.db.col('stock-documents'));
    const uid = this.access.uid();
    const userName = this.access.userName();
    const operation = STOCK_DOC_TYPES[type].operation;

    return runTransaction(this.db.firestore, async tx => {
      // Lecturas primero: lo exige Firestore.
      const counterSnap = await tx.get(counterRef);
      const existing = input.docId ? ((await tx.get(docRef)).data() as any) ?? null : null;
      if (existing && existing.status !== 'draft') {
        throw new StockDocumentError(`${existing.number ?? 'El documento'} ya está aplicado o anulado.`);
      }
      const productRefs = lines.map(l => this.db.ref('products', l.item.id));
      const stockRefs = productRefs.map(p => doc(p, 'stocks', warehouse.code));
      const productSnaps = await Promise.all(productRefs.map(r => tx.get(r)));
      const stockSnaps = await Promise.all(stockRefs.map(r => tx.get(r)));

      const kept = String(existing?.number ?? '');
      const n = num((counterSnap.data() as any)?.[type]) + 1;
      const number = kept || formatStockDocNumber(type, n);
      const now = serverTimestamp();
      const applied: StockDocLine[] = [];
      let totalCost = 0;

      lines.forEach((line, i) => {
        const product = productSnaps[i].data() as any;
        if (!product) throw new StockDocumentError(`«${line.item.name}» ya no existe.`);
        const stock = stockSnaps[i].data() as any;
        const before = num(stock?.qty);
        const delta = stockDelta(operation, baseQty(line), before);
        if (delta === 0) return; // En la toma física, lo contado ya coincide.
        const after = before + delta;
        if (after < 0) {
          throw new StockDocumentError(`«${line.item.name}» quedaría en negativo: en ${warehouse.name || warehouse.code} hay ${formatQty(before)}.`);
        }

        const avgBefore = num(product.averageCost);
        const totalBefore = num(product.stockQty);
        const unitCost = type === 'receipt' ? line.unitCost : (avgBefore > 0 ? avgBefore : line.unitCost);

        writeWarehouseStock(tx, stockRefs[i], stock != null, warehouse, before, after, num(stock?.reserved), now);
        tx.update(productRefs[i], {
          stockQty: totalBefore + delta,
          stockAvailable: num(product.stockAvailable) + delta,
          ...(type === 'receipt'
            ? { averageCost: weightedAverageCost(totalBefore, avgBefore, delta, unitCost) }
            : {}),
          updatedAt: now,
        });
        // El asiento del kardex: no se puede modificar ni borrar después.
        tx.set(doc(this.db.col('stock-movements')), kardexMovement({
          productId: line.item.id, product, fallbackSku: line.item.sku, fallbackName: line.item.name,
          warehouse, before, after, delta, unitCost, reason,
          docId: docRef.id, docNumber: number, uid, now,
        }));

        applied.push({
          productId: line.item.id,
          sku: String(product.sku ?? line.item.sku),
          name: String(product.name ?? line.item.name),
          qty: line.qty,
          qtyBefore: before,
          qtyAfter: after,
          qtyDelta: delta,
          unitCost,
          unitCode: line.unitCode ?? '',
          unitName: line.unitName ?? '',
          unitFactor: line.unitFactor && line.unitFactor > 0 ? line.unitFactor : 1,
          note: (line.note ?? '').trim(),
        });
        // Ingreso y egreso: valor de lo movido. Toma física: neto de las diferencias.
        totalCost += type === 'physicalCount' ? delta * unitCost : Math.abs(delta) * unitCost;
      });

      if (!applied.length) throw new StockDocumentError('Ninguna línea cambia el stock: no hay nada que aplicar.');

      if (!kept) tx.set(counterRef, { [type]: n }, { merge: true });
      tx.set(docRef, {
        type,
        number,
        date: Timestamp.fromDate(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)),
        warehouseCode: warehouse.code,
        warehouseName: warehouse.name,
        reason,
        ...(notes ? { notes } : {}),
        ...extrasToMap(input.extras),
        lines: applied.map(stockLineToMap),
        totalCost: round2(totalCost),
        status: 'applied',
        createdBy: existing?.createdBy ?? uid,
        createdByName: existing?.createdByName ?? userName,
        createdAt: existing?.createdAt ?? now,
        ...(existing ? { appliedAt: now, appliedBy: uid } : {}),
      });
      return number;
    });
  }
}
