import { Injectable, inject } from '@angular/core';
import {
  DocumentData, QueryConstraint, QueryDocumentSnapshot, Timestamp, doc, getDoc, getDocs, limit, orderBy, query,
  runTransaction, serverTimestamp, startAfter, updateDoc
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { StockDocumentsService } from '../documents/stock-documents.service';
import { StockItem } from '../documents/stock-document.model';
import {
  StockTransferDoc, TransferError, TransferLine, TransferWarehouse, checkTransferLines, formatTransferNumber,
  transferFrom, transferLineToMap
} from './stock-transfer.model';

export interface TransfersPage {
  items: StockTransferDoc[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export interface TransferDraftInput {
  id?: string | null;
  origin: TransferWarehouse;
  destination: TransferWarehouse;
  date: Date;
  notes: string;
  lines: TransferLine[];
}

/** Lecturas (todas `getDocs` con tope) y escrituras de los traspasos (`transfers_repository.dart`). */
@Injectable({ providedIn: 'root' })
export class TransfersService {
  static readonly PAGE_SIZE = 30;

  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);
  private docs = inject(StockDocumentsService);

  /** Los más recientes primero. Un solo campo en el orden: no pide índice. */
  async page(after?: QueryDocumentSnapshot<DocumentData> | null): Promise<TransfersPage> {
    const size = TransfersService.PAGE_SIZE;
    const c: QueryConstraint[] = [orderBy('createdAt', 'desc'), limit(size)];
    if (after) c.push(startAfter(after));
    const snap = await getDocs(query(this.db.col('stock-transfers'), ...c));
    return {
      items: snap.docs.map(d => transferFrom(d.id, d.data())),
      cursor: snap.docs.length ? snap.docs[snap.docs.length - 1] : after ?? null,
      hasMore: snap.docs.length === size,
    };
  }

  async read(id: string): Promise<StockTransferDoc | null> {
    const s = await getDoc(this.db.ref('stock-transfers', id));
    return s.exists() ? transferFrom(s.id, s.data()) : null;
  }

  /** Los almacenes activos con su dirección; el principal primero. */
  async warehouses(): Promise<TransferWarehouse[]> {
    const snap = await getDocs(query(this.db.col('warehouses'), limit(100)));
    return snap.docs
      .map(d => d.data() as any)
      .filter(m => m.isActive !== false)
      .map(m => ({
        code: String(m.code ?? ''), name: String(m.name ?? ''), address: String(m.address ?? ''),
        city: String(m.city ?? ''), isMain: m.isMain === true,
      }))
      .sort((a, b) => (a.isMain === b.isMain ? a.code.localeCompare(b.code) : a.isMain ? -1 : 1));
  }

  /** Lo que hay de cada artículo en un almacén. */
  stockIn(ids: string[], warehouse: string): Promise<Map<string, number>> {
    return this.docs.qtyInWarehouse(ids, warehouse);
  }

  /** Artículos con control de stock (hasta 500), para el buscador y la plantilla. */
  trackedItems(): Promise<StockItem[]> { return this.docs.trackedItems(); }

  /**
   * Guarda el traspaso en borrador y devuelve su id. Si es nuevo toma el
   * número de `counters/stockDocuments.transfer` en la misma transacción.
   */
  async saveDraft(input: TransferDraftInput): Promise<string> {
    const { id, origin, destination, date, notes, lines } = input;
    checkTransferLines(origin.code, destination.code, lines);
    if (id ? !this.access.canEditStock() : !this.access.canCreateStock()) {
      throw new TransferError(id
        ? 'Tu rol no tiene permiso para cambiar traspasos en borrador (Inventario › Editar).'
        : 'Tu rol no tiene permiso para crear traspasos (Inventario › Crear).');
    }
    const ref = id ? this.db.ref('stock-transfers', id) : doc(this.db.col('stock-transfers'));
    const counterRef = this.db.ref('counters', 'stockDocuments');
    const now = serverTimestamp();
    const data: Record<string, unknown> = {
      originWarehouseCode: origin.code,
      originWarehouseName: origin.name,
      destinationWarehouseCode: destination.code,
      destinationWarehouseName: destination.name,
      transferredAt: Timestamp.fromDate(new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)),
      notes: notes.trim(),
      lines: lines.map(transferLineToMap),
      updatedAt: now,
    };
    await runTransaction(this.db.firestore, async tx => {
      if (id) {
        const s = await tx.get(ref);
        if ((s.data() as any)?.status !== 'DRAFT') {
          throw new TransferError('El traspaso ya se aplicó o se canceló: no se puede cambiar.');
        }
        tx.update(ref, data);
        return;
      }
      const counter = await tx.get(counterRef);
      const n = Math.trunc(Number((counter.data() as any)?.transfer ?? 0) || 0) + 1;
      tx.set(counterRef, { transfer: n }, { merge: true });
      tx.set(ref, {
        ...data,
        number: formatTransferNumber(n),
        status: 'DRAFT',
        createdBy: this.access.uid(),
        createdByName: this.access.userName(),
        createdAt: now,
      });
    });
    return ref.id;
  }

  /** Un borrador cancelado queda como CANCELLED (las reglas no dejan borrar). */
  async cancel(id: string, reason: string): Promise<void> {
    if (!this.access.canEditStock()) {
      throw new TransferError('Tu rol no tiene permiso para cancelar traspasos (Inventario › Editar).');
    }
    const ref = this.db.ref('stock-transfers', id);
    await runTransaction(this.db.firestore, async tx => {
      const s = await tx.get(ref);
      if ((s.data() as any)?.status !== 'DRAFT') throw new TransferError('Solo se cancela un borrador.');
      tx.update(ref, {
        status: 'CANCELLED',
        cancelReason: reason.trim(),
        cancelledBy: this.access.uid(),
        cancelledByName: this.access.userName(),
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
  }

  linkWaybill(id: string, waybillId: string): Promise<void> {
    return updateDoc(this.db.ref('stock-transfers', id), { waybillId, updatedAt: serverTimestamp() });
  }
}
