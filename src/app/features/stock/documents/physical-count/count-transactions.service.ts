import { Injectable, inject } from '@angular/core';
import { doc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryDb } from '../../shared/inventory-db.service';
import { InventoryAccessService } from '../../shared/inventory-access.service';
import { num, round2 } from '../../shared/inventory-math';
import { MAX_STOCK_DOC_LINES, StockDocumentError, stockLineToMap } from '../stock-document.model';
import { kardexMovement, writeWarehouseStock } from '../stock-writes';
import { COUNT_REASON, countDocFrom } from './count.model';

export interface CountActionResult { number: string; changed: number; }

/**
 * «Tomar acción»: aplica una toma en borrador **en una transacción**. Réplica
 * de Conectate `physical_count/count_transactions.dart`.
 *
 * La diferencia se calcula contra el stock de **ahora** (leído dentro de la
 * transacción). Solo se escribe donde hay diferencia (stock del almacén, total
 * del artículo y kardex) y el documento pasa a `applied` con esas líneas en
 * `lines`; el asiento lo hace el servidor con `accountCode`. Una toma que
 * coincide en todo se aplica sin ajustes.
 */
@Injectable({ providedIn: 'root' })
export class CountTransactionsService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async takeAction(docId: string): Promise<CountActionResult> {
    if (!this.access.canCreateStock()) {
      throw new StockDocumentError('Tu rol no tiene permiso para aplicar tomas físicas (Inventario › Crear).');
    }
    const ref = this.db.ref('stock-documents', docId);
    const uid = this.access.uid();
    const userName = this.access.userName();

    return runTransaction(this.db.firestore, async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new StockDocumentError('La toma ya no existe.');
      const d = countDocFrom(snap.id, snap.data());
      if (d.status !== 'draft') throw new StockDocumentError('La toma ya se aplicó o se anuló.');
      const counted = d.countedLines.filter(l => l.counted !== null && l.counted !== undefined);
      if (!counted.length) throw new StockDocumentError('No hay nada contado todavía.');

      const products = counted.map(l => this.db.ref('products', String(l.productId)));
      const stocks = products.map(p => doc(p, 'stocks', d.warehouseCode));
      const stockSnaps = await Promise.all(stocks.map(r => tx.get(r)));

      const changed: number[] = [];
      counted.forEach((l, i) => {
        const before = num((stockSnaps[i].data() as any)?.qty);
        const c = num(l.counted);
        if (c < 0) throw new StockDocumentError(`«${l.name}»: lo contado no puede ser negativo.`);
        if (c !== before) changed.push(i);
      });
      if (changed.length > MAX_STOCK_DOC_LINES) {
        throw new StockDocumentError(`Hay ${changed.length} diferencias y una toma aplica hasta ${MAX_STOCK_DOC_LINES}. `
          + 'Divide la toma por categoría.');
      }
      const productSnaps = await Promise.all(changed.map(i => tx.get(products[i])));

      const warehouse = { code: d.warehouseCode, name: d.warehouseName };
      const now = serverTimestamp();
      const applied: Record<string, unknown>[] = [];
      let net = 0;
      changed.forEach((i, k) => {
        const line = counted[i];
        const product = productSnaps[k].data() as any;
        if (!product) throw new StockDocumentError(`«${line.name}» ya no existe.`);
        const stock = stockSnaps[i].data() as any;
        const before = num(stock?.qty);
        const after = num(line.counted);
        const delta = after - before;
        const avg = num(product.averageCost);
        const unitCost = avg > 0 ? avg : num(product.costPrice);
        const sku = String(product.sku ?? line.sku);
        const name = String(product.name ?? line.name);

        writeWarehouseStock(tx, stocks[i], stock != null, warehouse, before, after, num(stock?.reserved), now);
        tx.update(products[i], {
          stockQty: num(product.stockQty) + delta,
          stockAvailable: num(product.stockAvailable) + delta,
          updatedAt: now,
        });
        tx.set(doc(this.db.col('stock-movements')), kardexMovement({
          productId: products[i].id, product: { sku, name }, fallbackSku: sku, fallbackName: name,
          warehouse, before, after, delta, unitCost, reason: COUNT_REASON,
          docId: d.id, docNumber: d.number, uid, now,
        }));
        applied.push(stockLineToMap({
          productId: products[i].id, sku, name, qty: after, qtyBefore: before, qtyAfter: after, qtyDelta: delta, unitCost,
        }));
        net += delta * unitCost;
      });

      tx.update(ref, {
        status: 'applied',
        lines: applied,
        totalCost: round2(net),
        appliedAt: now,
        appliedBy: uid,
        appliedByName: userName,
        updatedAt: now,
      });
      return { number: d.number, changed: applied.length };
    });
  }
}
