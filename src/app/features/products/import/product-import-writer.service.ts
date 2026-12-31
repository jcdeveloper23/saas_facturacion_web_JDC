import { Injectable, inject } from '@angular/core';
import { Auth } from '@angular/fire/auth';
import { Timestamp, doc, writeBatch } from '@angular/fire/firestore';

import { InventoryDb } from '../../stock/shared/inventory-db.service';
import { UnitsService } from '../../stock/units/units.service';
import { ProductImportRow, unitsToCreate } from './product-import-plan';

export const INITIAL_STOCK_REASON = 'Carga inicial por importación';
const MAX_BATCH_OPS = 450;

export interface ProductImportResult { created: number; updated: number; errors: string[]; }

/** Escrituras por fila: el artículo y, si es nuevo con existencia, su stock y el asiento de kardex. */
const opsOf = (r: ProductImportRow) => (r.status === 'new' && r.initialStock > 0 ? 3 : 1);

/**
 * Escribe la importación de Productos en lotes de ≤ 450 operaciones.
 * Nuevo: el artículo completo y, con existencia inicial, `stocks/{bodega}` +
 * `stock-movements` (adjustment, «Carga inicial por importación»), como
 * Conectate. Existente: `update` con solo los campos que trae la fila.
 */
@Injectable({ providedIn: 'root' })
export class ProductImportWriter {
  private db = inject(InventoryDb);
  private auth = inject(Auth);
  private units = inject(UnitsService);

  async write(rows: ProductImportRow[], progress?: (done: number) => void): Promise<ProductImportResult> {
    const todo = rows.filter(r => (r.status === 'new' || r.status === 'update') && r.data);
    const result: ProductImportResult = { created: 0, updated: 0, errors: [] };
    const uid = this.auth.currentUser?.uid ?? '';

    try {
      await this.units.createMissing(unitsToCreate(todo));
    } catch (e: any) {
      result.errors.push(`No se pudieron crear las unidades que faltan: ${e?.message ?? e}. No se importó nada.`);
      return result;
    }

    let chunk: ProductImportRow[] = [];
    let ops = 0;
    const flush = async () => {
      if (!chunk.length) return;
      try {
        await this.commit(chunk, uid);
        for (const r of chunk) r.status === 'new' ? result.created++ : result.updated++;
      } catch (e: any) {
        const first = chunk[0].number, last = chunk[chunk.length - 1].number;
        result.errors.push(`Filas ${first}–${last}: ${e?.message ?? 'no se pudieron guardar'}`);
      }
      progress?.(result.created + result.updated);
      chunk = [];
      ops = 0;
    };

    for (const r of todo) {
      if (ops + opsOf(r) > MAX_BATCH_OPS) await flush();
      chunk.push(r);
      ops += opsOf(r);
    }
    await flush();
    return result;
  }

  private async commit(rows: ProductImportRow[], uid: string): Promise<void> {
    const batch = writeBatch(this.db.firestore);
    const now = Timestamp.now();
    for (const r of rows) {
      if (r.status === 'update') {
        batch.update(this.db.ref('products', r.existingId!), { ...r.data, updatedAt: now });
        continue;
      }
      const ref = doc(this.db.col('products'));
      batch.set(ref, { ...r.data, createdAt: now, updatedAt: now });
      if (r.initialStock > 0 && r.warehouse) {
        const q = r.initialStock;
        const wh = r.warehouse;
        batch.set(doc(this.db.firestore, `${ref.path}/stocks/${wh.code}`), {
          warehouseCode: wh.code, warehouseName: wh.name,
          qty: q, available: q, reserved: 0, pendingReceive: 0, stockMin: 0, stockMax: 0, location: '',
          lastUpdatedAt: now, lastUpdatedQty: 0,
        });
        const cost = Number(r.data!['costPrice'] ?? 0);
        batch.set(doc(this.db.col('stock-movements')), {
          type: 'adjustment', productId: ref.id, productSku: r.code, productName: String(r.data!['name'] ?? ''),
          warehouseCode: wh.code, warehouseName: wh.name,
          qtyBefore: 0, qtyAfter: q, qtyDelta: q,
          ...(cost > 0 ? { unitCost: cost } : {}),
          reason: INITIAL_STOCK_REASON, sourceDocType: 'adjustment', userId: uid, createdAt: now,
        });
      }
    }
    await batch.commit();
  }
}
