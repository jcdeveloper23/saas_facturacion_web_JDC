import { Injectable, inject } from '@angular/core';
import {
  QueryConstraint, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc, where, writeBatch
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { byName } from '../shared/inventory-math';
import { pricesPayload } from '../../products/models/price-list';
import {
  PricePreviewRow, PriceRule, PricingItem, changesList, itemCost, newTiers, pricingItemFrom, ruleLog, rowChanges, sortedLists
} from './price-rule';
import { PriceChangeLog, priceChangeLogFrom } from './price-change-log';

export interface ManufacturerOption { id: string; code: string; name: string; }

/** Lee los artículos a cambiar y escribe los precios y su registro (`price-changes`). */
@Injectable({ providedIn: 'root' })
export class PriceChangeService {
  /** Tope de artículos por carga: con más, se pide afinar el filtro. */
  static readonly MAX_ITEMS = 1000;
  /** Tope de líneas en el registro (el documento no pasa de 1 MiB). */
  static readonly MAX_LOGGED = 300;

  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async manufacturers(): Promise<ManufacturerOption[]> {
    const snap = await getDocs(query(this.db.col('manufacturers'), limit(500)));
    return snap.docs
      .filter(d => (d.data() as any).isActive !== false)
      .map(d => ({ id: d.id, code: String((d.data() as any).code ?? ''), name: String((d.data() as any).name ?? '') }))
      .sort(byName);
  }

  /** Categoría, fabricante y «solo activos» en el servidor (igualdades); el texto, en pantalla. */
  async items(familyId: string, manufacturerId: string, onlyActive: boolean): Promise<PricingItem[]> {
    const c: QueryConstraint[] = [];
    if (familyId) c.push(where('familyId', '==', familyId));
    if (manufacturerId) c.push(where('manufacturerId', '==', manufacturerId));
    if (onlyActive) c.push(where('isActive', '==', true));
    c.push(limit(PriceChangeService.MAX_ITEMS + 1));
    const snap = await getDocs(query(this.db.col('products'), ...c));
    return snap.docs.map(d => pricingItemFrom(d.id, d.data())).sort(byName);
  }

  /**
   * Escribe las listas cambiadas (`prices`, y `salePrice` = lista 1) en lotes
   * de 450 y deja el registro en `price-changes`: listas afectadas y, por
   * artículo, antes/después de cada una (como Conectate).
   */
  async apply(rows: PricePreviewRow[], rule: PriceRule, filter: Record<string, unknown>,
              onProgress?: (done: number) => void): Promise<number> {
    const changes = rows.filter(rowChanges);
    const lists = sortedLists(rule);
    let done = 0;
    for (let i = 0; i < changes.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      const now = serverTimestamp();
      for (const r of changes.slice(i, i + 450)) {
        batch.update(this.db.ref('products', r.item.id), { ...pricesPayload(newTiers(r)), priceUpdatedAt: now, updatedAt: now });
      }
      await batch.commit();
      done = Math.min(i + 450, changes.length);
      onProgress?.(done);
    }
    await setDoc(doc(this.db.col('price-changes')), {
      ...ruleLog(rule),
      filter,
      count: changes.length,
      items: changes.slice(0, PriceChangeService.MAX_LOGGED).map(r => ({
        productId: r.item.id,
        sku: r.item.sku,
        name: r.item.name,
        cost: itemCost(r.item),
        changes: lists.filter(n => changesList(r, n)).map(n => ({ list: n, before: r.before[n], after: r.after[n] })),
      })),
      itemsTruncated: changes.length > PriceChangeService.MAX_LOGGED,
      createdBy: this.access.uid(),
      createdByName: this.access.userName(),
      createdAt: serverTimestamp(),
    });
    return done;
  }

  /** Los últimos cambios masivos, del más nuevo al más viejo (solo para ver). */
  async history(max = 50): Promise<PriceChangeLog[]> {
    const snap = await getDocs(query(this.db.col('price-changes'), orderBy('createdAt', 'desc'), limit(max)));
    return snap.docs.map(d => priceChangeLogFrom(d.id, d.data()));
  }
}
