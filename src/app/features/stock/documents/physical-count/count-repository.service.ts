import { Injectable, inject } from '@angular/core';
import { Timestamp, deleteDoc, doc, getDoc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryDb } from '../../shared/inventory-db.service';
import { InventoryAccessService } from '../../shared/inventory-access.service';
import { num } from '../../shared/inventory-math';
import { StockDocumentError, formatStockDocNumber } from '../stock-document.model';
import {
  COUNT_REASON, CountDoc, CountHeader, CountLine, MAX_COUNTED_LINES, countDocFrom, countLineToMap
} from './count.model';

/**
 * Lecturas y guardado de la toma física en borrador. Réplica de Conectate
 * `physical_count/count_repository.dart`.
 */
@Injectable({ providedIn: 'root' })
export class CountRepositoryService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async read(id: string): Promise<CountDoc | null> {
    const snap = await getDoc(this.db.ref('stock-documents', id));
    return snap.exists() ? countDocFrom(snap.id, snap.data()) : null;
  }

  /**
   * Guarda la toma en borrador y devuelve su id.
   *
   * Nueva: toma el número de `counters/stockDocuments.physicalCount` en la
   * misma transacción (TF-000001). Existente: se **mezcla** con lo que haya
   * guardado otra persona; solo se cambian los artículos tocados aquí (`dirty`).
   */
  async saveDraft(p: { id: string | null; header: CountHeader; lines: CountLine[]; dirty: Set<string> }): Promise<string> {
    if (!this.access.canCreateStock()) {
      throw new StockDocumentError('Tu rol no tiene permiso para hacer tomas físicas (Inventario › Crear).');
    }
    const uid = this.access.uid();
    const userName = this.access.userName();
    const now = serverTimestamp();
    const h = p.header;
    const mine = new Map(p.lines.map(l => [l.item.id, l]));
    const ref = p.id ? this.db.ref('stock-documents', p.id) : doc(this.db.col('stock-documents'));
    const counterRef = this.db.ref('counters', 'stockDocuments');
    const head = {
      date: Timestamp.fromDate(new Date(h.date.getFullYear(), h.date.getMonth(), h.date.getDate(), 12)),
      notes: h.notes.trim(),
      accountCode: h.accountCode,
      accountName: h.accountName,
      updatedAt: now,
      updatedBy: uid,
      updatedByName: userName,
    };

    await runTransaction(this.db.firestore, async tx => {
      if (!p.id) {
        const counter = await tx.get(counterRef);
        const n = num((counter.data() as any)?.physicalCount) + 1;
        const counted = p.lines.filter(l => l.counted !== null).map(l => countLineToMap(l, userName));
        checkSize(counted.length);
        tx.set(counterRef, { physicalCount: n }, { merge: true });
        tx.set(ref, {
          ...head,
          type: 'physicalCount',
          number: formatStockDocNumber('physicalCount', n),
          status: 'draft',
          quick: h.quick,
          ...(h.familyId ? { familyId: h.familyId } : {}),
          ...(h.familyName ? { familyName: h.familyName } : {}),
          warehouseCode: h.warehouseCode,
          warehouseName: h.warehouseName,
          reason: COUNT_REASON,
          countedLines: counted,
          lines: [],
          totalCost: 0,
          createdBy: uid,
          createdByName: userName,
          createdAt: now,
        });
        return;
      }
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new StockDocumentError('La toma ya no existe.');
      const data = snap.data() as any;
      if (data.status !== 'draft') throw new StockDocumentError('La toma ya se aplicó o se anuló: no se puede cambiar.');
      const merged = new Map<string, any>(countDocFrom(snap.id, data).countedLines.map(l => [String(l.productId), l]));
      for (const pid of p.dirty) {
        const l = mine.get(pid);
        if (!l || l.counted === null) merged.delete(pid);
        else merged.set(pid, countLineToMap(l, userName));
      }
      checkSize(merged.size);
      tx.update(ref, { ...head, countedLines: [...merged.values()] });
    });
    return ref.id;
  }

  /** Un borrador no movió nada: se borra de verdad. */
  deleteDraft(id: string): Promise<void> {
    if (!this.access.canDeleteStock()) {
      return Promise.reject(new StockDocumentError('Tu rol no tiene permiso para eliminar tomas físicas (Inventario › Eliminar).'));
    }
    return deleteDoc(this.db.ref('stock-documents', id));
  }
}

function checkSize(n: number): void {
  if (n > MAX_COUNTED_LINES) {
    throw new StockDocumentError(`Una toma admite hasta ${MAX_COUNTED_LINES} artículos contados: divídela por categoría.`);
  }
}
