import { Injectable, inject } from '@angular/core';
import {
  QueryConstraint, QueryDocumentSnapshot, DocumentData,
  getDoc, getDocs, limit, orderBy, query, startAfter, where, doc
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { byName, num } from '../shared/inventory-math';
import {
  StockDocType, StockDocument, StockItem, WarehouseRef, stockDocumentFrom, stockItemFrom
} from './stock-document.model';

/** Lleva control de stock, está activo y no es un servicio. */
const countable = (m: any) => m?.trackStock === true && m?.isActive !== false && m?.type !== 'service';

export interface StockDocumentsPage {
  items: StockDocument[];
  cursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  /** Sin el índice `type ASC, date DESC`: se muestran los últimos 200 ordenados aquí. */
  unindexed: boolean;
}

export interface FamilyOption { id: string; code: string; name: string; }

/** Lecturas de los documentos de inventario: todas con `getDocs` y con tope. */
@Injectable({ providedIn: 'root' })
export class StockDocumentsService {
  static readonly PAGE_SIZE = 25;
  static readonly FALLBACK_LIMIT = 200;
  static readonly ITEMS_LIMIT = 500;

  private db = inject(InventoryDb);

  /** Los documentos de un tipo, el más reciente primero. */
  async page(type: StockDocType, after?: QueryDocumentSnapshot<DocumentData> | null): Promise<StockDocumentsPage> {
    const size = StockDocumentsService.PAGE_SIZE;
    const constraints: QueryConstraint[] = [where('type', '==', type), orderBy('date', 'desc'), limit(size)];
    if (after) constraints.push(startAfter(after));
    try {
      const snap = await getDocs(query(this.db.col('stock-documents'), ...constraints));
      return {
        items: snap.docs.map(d => stockDocumentFrom(d.id, d.data())),
        cursor: snap.docs.length ? snap.docs[snap.docs.length - 1] : after ?? null,
        hasMore: snap.docs.length === size,
        unindexed: false,
      };
    } catch (e: any) {
      if (e?.code !== 'failed-precondition' || after) throw e;
      const snap = await getDocs(query(this.db.col('stock-documents'),
        where('type', '==', type), limit(StockDocumentsService.FALLBACK_LIMIT)));
      const items = snap.docs.map(d => stockDocumentFrom(d.id, d.data())).sort((a, b) => {
        const fa = (a.date ?? a.createdAt ?? new Date(0)).getTime();
        const fb = (b.date ?? b.createdAt ?? new Date(0)).getTime();
        return fb - fa || b.number.localeCompare(a.number);
      });
      return { items, cursor: null, hasMore: false, unindexed: true };
    }
  }

  async get(id: string): Promise<StockDocument | null> {
    const snap = await getDoc(this.db.ref('stock-documents', id));
    return snap.exists() ? stockDocumentFrom(snap.id, snap.data()) : null;
  }

  /** Los artículos activos con control de existencias, por nombre (opcionalmente de una familia). */
  async trackedItems(familyId?: string): Promise<StockItem[]> {
    const c: QueryConstraint[] = [where('trackStock', '==', true)];
    if (familyId) c.push(where('familyId', '==', familyId));
    c.push(limit(StockDocumentsService.ITEMS_LIMIT));
    const snap = await getDocs(query(this.db.col('products'), ...c));
    return snap.docs
      .filter(d => (d.data() as any).isActive !== false && (d.data() as any).type !== 'service')
      .map(d => stockItemFrom(d.id, d.data()))
      .sort(byName);
  }

  /**
   * Un artículo con control de stock por su referencia o su código de barras
   * (lo que se escribe o escanea en la toma rápida).
   */
  async lookupCode(code: string): Promise<StockItem | null> {
    const c = code.trim();
    if (!c) return null;
    for (const field of ['sku', 'barcode']) {
      const snap = await getDocs(query(this.db.col('products'), where(field, '==', c), limit(3)));
      const hit = snap.docs.find(d => countable(d.data()));
      if (hit) return stockItemFrom(hit.id, hit.data());
    }
    return null;
  }

  /** Los artículos con control de stock de `skus`, de 30 en 30 (el tope de `in`). */
  async bySkus(skus: Iterable<string>): Promise<Map<string, StockItem>> {
    const list = [...new Set([...skus].map(s => s.trim()).filter(Boolean))];
    const result = new Map<string, StockItem>();
    for (let i = 0; i < list.length; i += 30) {
      const snap = await getDocs(query(this.db.col('products'), where('sku', 'in', list.slice(i, i + 30))));
      for (const d of snap.docs) {
        if (countable(d.data())) result.set(String((d.data() as any).sku), stockItemFrom(d.id, d.data()));
      }
    }
    return result;
  }

  /** Existencias de cada artículo en un almacén, una lectura por artículo, en tandas de 40. */
  async qtyInWarehouse(productIds: string[], warehouseCode: string): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    for (let i = 0; i < productIds.length; i += 40) {
      const ids = productIds.slice(i, i + 40);
      const snaps = await Promise.all(ids.map(id => getDoc(doc(this.db.ref('products', id), 'stocks', warehouseCode))));
      ids.forEach((id, j) => result.set(id, num((snaps[j].data() as any)?.qty)));
    }
    return result;
  }

  async families(): Promise<FamilyOption[]> {
    const snap = await getDocs(query(this.db.col('families'), limit(300)));
    return snap.docs
      .filter(d => (d.data() as any).isActive !== false)
      .map(d => ({ id: d.id, code: String((d.data() as any).code ?? ''), name: String((d.data() as any).name ?? '') }))
      .sort(byName);
  }

  /** Almacenes activos, el principal primero. */
  async warehouses(): Promise<WarehouseRef[]> {
    const snap = await getDocs(query(this.db.col('warehouses'), limit(100)));
    return snap.docs
      .map(d => d.data() as any)
      .filter(m => m.isActive !== false)
      .map(m => ({ code: String(m.code ?? ''), name: String(m.name ?? ''), isMain: m.isMain === true }))
      .sort((a, b) => (a.isMain === b.isMain ? a.code.localeCompare(b.code) : a.isMain ? -1 : 1));
  }
}
