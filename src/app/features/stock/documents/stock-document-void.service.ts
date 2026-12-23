import { Injectable, inject } from '@angular/core';
import { doc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { formatQty, num } from '../shared/inventory-math';
import { StockDocumentError, isDraft, isVoid, stockDocumentFrom } from './stock-document.model';
import { kardexMovement, reverseAverageCost, writeWarehouseStock } from './stock-writes';

/**
 * Anula un documento de inventario (contrato D), **en una transacción**.
 * Réplica de Conectate `services/stock_document_void.dart`:
 *
 *  · aplicado: por cada línea que movió stock, un movimiento inverso en
 *    `stock-movements` (`reason: 'Anulación ING-000001'`, `isReversal: true`),
 *    el stock del almacén y el total del artículo de vuelta y —si era un
 *    ingreso— el costo promedio sin esa entrada. Si algún artículo quedaría
 *    en negativo, no se anula nada.
 *  · borrador (toma física guardada): solo cambia el estado.
 *
 * Queda `status: 'void'` con `voidedAt/voidedBy/voidedByName/voidReason`;
 * nunca se borra. El asiento de reversa lo hace el servidor.
 */
@Injectable({ providedIn: 'root' })
export class StockDocumentVoidService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async void(docId: string, reason: string): Promise<void> {
    const why = reason.trim();
    if (!why) throw new StockDocumentError('Escribe el motivo de la anulación.');
    if (!this.access.canDeleteStock()) {
      throw new StockDocumentError('Tu rol no tiene permiso para anular documentos de inventario (Inventario › Eliminar).');
    }
    const docRef = this.db.ref('stock-documents', docId);
    const uid = this.access.uid();
    const userName = this.access.userName();

    await runTransaction(this.db.firestore, async tx => {
      const snap = await tx.get(docRef);
      if (!snap.exists()) throw new StockDocumentError('El documento ya no existe.');
      const d = stockDocumentFrom(snap.id, snap.data());
      if (isVoid(d)) throw new StockDocumentError(`${d.number} ya está anulado.`);

      const now = serverTimestamp();
      const moved = isDraft(d) ? [] : d.lines.filter(l => l.qtyDelta !== 0);
      const warehouse = { code: d.warehouseCode, name: d.warehouseName };
      const productRefs = moved.map(l => this.db.ref('products', l.productId));
      const stockRefs = productRefs.map(p => doc(p, 'stocks', d.warehouseCode));
      const productSnaps = await Promise.all(productRefs.map(r => tx.get(r)));
      const stockSnaps = await Promise.all(stockRefs.map(r => tx.get(r)));
      const label = `Anulación ${d.number}`;

      moved.forEach((line, i) => {
        const product = productSnaps[i].data() as any;
        if (!product) throw new StockDocumentError(`«${line.name}» ya no existe: no se puede anular.`);
        const stock = stockSnaps[i].data() as any;
        const before = num(stock?.qty);
        const delta = -line.qtyDelta;
        const after = before + delta;
        if (after < -1e-9) {
          throw new StockDocumentError(`No se puede anular: «${line.name}» quedaría en negativo `
            + `(hay ${formatQty(before)} y habría que sacar ${formatQty(-delta)}).`);
        }
        const avgBefore = num(product.averageCost);
        const totalBefore = num(product.stockQty);

        writeWarehouseStock(tx, stockRefs[i], stock != null, warehouse, before, after, num(stock?.reserved), now);
        tx.update(productRefs[i], {
          stockQty: totalBefore + delta,
          stockAvailable: num(product.stockAvailable) + delta,
          ...(d.type === 'receipt'
            ? { averageCost: reverseAverageCost(totalBefore, avgBefore, line.qtyDelta, line.unitCost) }
            : {}),
          updatedAt: now,
        });
        tx.set(doc(this.db.col('stock-movements')), kardexMovement({
          productId: line.productId, product, fallbackSku: line.sku, fallbackName: line.name,
          warehouse, before, after, delta, unitCost: line.unitCost, reason: label,
          docId: d.id, docNumber: d.number, uid, now, isReversal: true,
        }));
      });

      tx.update(docRef, {
        status: 'void',
        voidedAt: now,
        voidedBy: uid,
        voidedByName: userName,
        voidReason: why,
      });
    });
  }
}
