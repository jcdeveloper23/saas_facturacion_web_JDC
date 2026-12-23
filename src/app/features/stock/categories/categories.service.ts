import { Injectable, inject } from '@angular/core';
import {
  deleteDoc, doc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch
} from '@angular/fire/firestore';
import { firstValueFrom } from 'rxjs';
import { take } from 'rxjs/operators';

import { Account } from '../../accounting/models/account.interface';
import { ChartOfAccountsService } from '../../accounting/services/chart-of-accounts.service';
import { PickableItem } from '../shared/item-picker.component';
import { InventoryDb } from '../shared/inventory-db.service';
import { byName } from '../shared/inventory-math';
import { Category, categoryFields, categoryFrom } from './category.model';
import { CategoryImportItem } from './category-import';

export * from './category.model';

/**
 * `companies/{cid}/families`. Réplica de `FamiliesRepository` de Conectate:
 * mismo borrado (de verdad si no la usa nadie), misma copia de código/nombre
 * en los artículos e importación con ids reservados antes de escribir.
 */
@Injectable({ providedIn: 'root' })
export class CategoriesService {
  static readonly MAX = 500;
  static readonly MAX_RENAMED = 1000;
  /** Artículos que se ofrecen como producto por defecto del POS. */
  static readonly POS_CANDIDATES = 500;
  private db = inject(InventoryDb);
  private chart = inject(ChartOfAccountsService);

  async load(): Promise<Category[]> {
    const snap = await getDocs(query(this.db.col('families'), limit(CategoriesService.MAX)));
    return snap.docs.map(d => categoryFrom(d.id, d.data()));
  }

  /** Cuentas de movimiento activas del plan (una lectura, sin escuchar). */
  movementAccounts(): Promise<Account[]> {
    return firstValueFrom(this.chart.getActiveMovementAccounts().pipe(take(1)));
  }

  /** Artículos activos (no combos) para el producto simple del POS. */
  async posCandidates(): Promise<PickableItem[]> {
    const snap = await getDocs(query(this.db.col('products'), limit(CategoriesService.POS_CANDIDATES)));
    return snap.docs
      .map(d => ({ id: d.id, m: d.data() as any }))
      .filter(x => x.m.isActive !== false && x.m.isCombo !== true)
      .map(x => ({ id: x.id, sku: String(x.m.sku ?? ''), name: String(x.m.name ?? '') }))
      .sort(byName);
  }

  create(c: Category): Promise<void> {
    const now = serverTimestamp();
    return setDoc(doc(this.db.col('families')), { ...categoryFields(c), createdAt: now, updatedAt: now });
  }

  update(c: Category): Promise<void> {
    return updateDoc(this.db.ref('families', c.id), { ...categoryFields(c), updatedAt: serverTimestamp() });
  }

  setActive(c: Category, active: boolean): Promise<void> {
    return updateDoc(this.db.ref('families', c.id), { isActive: active, updatedAt: serverTimestamp() });
  }

  delete(c: Category): Promise<void> { return deleteDoc(this.db.ref('families', c.id)); }

  /** Al cambiar el código, las hijas guardan el de la madre en `parentCode`. */
  async updateChildrenParentCode(parent: Category, children: Category[]): Promise<void> {
    if (!children.length) return;
    const batch = writeBatch(this.db.firestore);
    for (const ch of children.slice(0, 450)) {
      batch.update(this.db.ref('families', ch.id), { parentCode: parent.code.trim().toUpperCase(), updatedAt: serverTimestamp() });
    }
    await batch.commit();
  }

  async hasProducts(c: Category): Promise<boolean> {
    const snap = await getDocs(query(this.db.col('products'), where('familyId', '==', c.id), limit(1)));
    return !snap.empty;
  }

  /** Copia código y nombre nuevos en sus artículos, hasta MAX_RENAMED, en lotes de 450. */
  async renameInProducts(c: Category): Promise<{ updated: number; truncated: boolean }> {
    const snap = await getDocs(query(this.db.col('products'), where('familyId', '==', c.id), limit(CategoriesService.MAX_RENAMED + 1)));
    const docs = snap.docs.slice(0, CategoriesService.MAX_RENAMED);
    for (let i = 0; i < docs.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      for (const d of docs.slice(i, i + 450)) {
        batch.update(d.ref, { familyCode: c.code.trim().toUpperCase(), familyName: c.name.trim(), updatedAt: serverTimestamp() });
      }
      await batch.commit();
    }
    return { updated: docs.length, truncated: snap.docs.length > CategoriesService.MAX_RENAMED };
  }

  /**
   * Escribe las categorías importadas en lotes de 450. Los ids se reservan
   * antes, para que una hija apunte a una madre que viene en el mismo archivo.
   */
  async importAll(items: CategoryImportItem[], existing: Category[]): Promise<number> {
    const ids = new Map(existing.map(f => [f.code.toUpperCase(), f.id]));
    const refs = items.map(() => doc(this.db.col('families')));
    items.forEach((it, i) => ids.set(it.family.code.toUpperCase(), refs[i].id));
    for (let i = 0; i < items.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      const now = serverTimestamp();
      for (let j = i; j < items.length && j < i + 450; j++) {
        const it = items[j];
        const parentId = it.parentCode ? ids.get(it.parentCode) ?? null : null;
        batch.set(refs[j], {
          ...categoryFields(it.family),
          parentId,
          parentCode: parentId == null ? null : it.parentCode,
          createdAt: now,
          updatedAt: now,
        });
      }
      await batch.commit();
    }
    return items.length;
  }
}
