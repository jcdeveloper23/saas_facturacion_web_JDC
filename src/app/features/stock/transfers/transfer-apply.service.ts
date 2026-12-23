import { Injectable, inject } from '@angular/core';
import { DocumentData, DocumentReference, Transaction, doc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { formatQty, num } from '../shared/inventory-math';
import { TransferError, checkTransferLines, transferFrom } from './stock-transfer.model';

/**
 * Aplica un traspaso en borrador **en una transacción** (réplica de
 * `transfer_apply.dart` de Conectate): por cada línea sale del origen y
 * entra en el destino, con dos movimientos de kardex (`transfer_out` /
 * `transfer_in`, `sourceDocType: 'transfer'`). El total del artículo no
 * cambia, así que no se toca el artículo ni hay asiento contable. Si el
 * origen no alcanza, no pasa nada.
 *
 * Escrituras: 4 por línea + el traspaso: 100 × 4 + 1 = 401 (< 500).
 */
@Injectable({ providedIn: 'root' })
export class TransferApplyService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async apply(id: string): Promise<string> {
    if (!this.access.canCreateStock()) {
      throw new TransferError('Tu rol no tiene permiso para aplicar traspasos (Inventario › Crear).');
    }
    const ref = this.db.ref('stock-transfers', id);
    const uid = this.access.uid();
    const userName = this.access.userName();

    return runTransaction(this.db.firestore, async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new TransferError('El traspaso ya no existe.');
      const t = transferFrom(snap.id, snap.data());
      if (t.status !== 'DRAFT') throw new TransferError('El traspaso ya se aplicó o se canceló.');
      checkTransferLines(t.originCode, t.destinationCode, t.lines);

      const products = t.lines.map(l => this.db.ref('products', l.productId));
      const outRefs = products.map(p => doc(p, 'stocks', t.originCode));
      const inRefs = products.map(p => doc(p, 'stocks', t.destinationCode));
      const productSnaps = await Promise.all(products.map(r => tx.get(r)));
      const outSnaps = await Promise.all(outRefs.map(r => tx.get(r)));
      const inSnaps = await Promise.all(inRefs.map(r => tx.get(r)));
      const originLabel = t.originName || t.originCode;
      const destinationLabel = t.destinationName || t.destinationCode;

      t.lines.forEach((l, i) => {
        const product = productSnaps[i].data() as any;
        if (!product) throw new TransferError(`«${l.name}» ya no existe.`);
        const outCurrent = outSnaps[i].data() as any;
        const inCurrent = inSnaps[i].data() as any;
        const outBefore = num(outCurrent?.qty);
        if (outBefore < l.qty) {
          throw new TransferError(`En ${originLabel} hay ${formatQty(outBefore)} de «${l.name}» y se quieren traspasar ${formatQty(l.qty)}.`);
        }
        const inBefore = num(inCurrent?.qty);
        const avg = num(product.averageCost);
        const unitCost = avg > 0 ? avg : num(product.costPrice);
        const sku = String(product.sku ?? l.sku);
        const name = String(product.name ?? l.name);

        writeWarehouseStock(tx, outRefs[i], outCurrent, t.originCode, t.originName, outBefore, outBefore - l.qty);
        writeWarehouseStock(tx, inRefs[i], inCurrent, t.destinationCode, t.destinationName, inBefore, inBefore + l.qty);
        for (const out of [true, false]) {
          tx.set(doc(this.db.col('stock-movements')), {
            type: out ? 'transfer_out' : 'transfer_in',
            productId: l.productId,
            productSku: sku,
            productName: name,
            warehouseCode: out ? t.originCode : t.destinationCode,
            warehouseName: out ? t.originName : t.destinationName,
            qtyBefore: out ? outBefore : inBefore,
            qtyAfter: out ? outBefore - l.qty : inBefore + l.qty,
            qtyDelta: out ? -l.qty : l.qty,
            unitCost,
            reason: out ? `Traspaso ${t.number} a ${destinationLabel}` : `Traspaso ${t.number} desde ${originLabel}`,
            sourceDocType: 'transfer',
            sourceDocId: t.id,
            sourceDocNumber: t.number,
            userId: uid,
            createdAt: serverTimestamp(),
          });
        }
      });

      tx.update(ref, {
        status: 'RECEIVED',
        receivedBy: uid,
        receivedByName: userName,
        receivedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return t.number;
    });
  }
}

/** `products/{id}/stocks/{almacén}` con la forma de `txWriteWarehouseStock`: lo crea si no existía. */
function writeWarehouseStock(
  tx: Transaction, ref: DocumentReference<DocumentData>, current: any,
  code: string, name: string, before: number, after: number,
): void {
  const now = serverTimestamp();
  if (current) {
    tx.update(ref, { qty: after, available: after - num(current.reserved), lastUpdatedAt: now, lastUpdatedQty: before });
    return;
  }
  tx.set(ref, {
    warehouseCode: code, warehouseName: name, qty: after, available: after, reserved: 0, pendingReceive: 0,
    stockMin: 0, stockMax: 0, location: '', lastUpdatedAt: now, lastUpdatedQty: 0,
  });
}
