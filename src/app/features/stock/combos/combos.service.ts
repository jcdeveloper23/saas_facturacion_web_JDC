import { Injectable, inject } from '@angular/core';
import {
  documentId, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, where, doc, writeBatch
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { byName, num } from '../shared/inventory-math';
import {
  COMBO_CREATE_DEFAULTS, ComboProduct, DEFAULT_TAX_RATES, TaxRateOption, comboProductFrom, notAllowedAsComponent
} from './combo.model';

/** Lecturas y escrituras de los combos en `products`. Todo con `getDocs` y límite. */
@Injectable({ providedIn: 'root' })
export class CombosService {
  static readonly LIST_LIMIT = 200;
  static readonly CANDIDATES_LIMIT = 500;
  /** Tope del catálogo que lee la importación (para encontrar componentes por código). */
  static readonly IMPORT_CATALOG_LIMIT = 3000;
  private db = inject(InventoryDb);

  async combos(): Promise<ComboProduct[]> {
    const snap = await getDocs(query(this.db.col('products'), where('isCombo', '==', true), limit(CombosService.LIST_LIMIT)));
    return snap.docs.map(d => comboProductFrom(d.id, d.data())).sort(byName);
  }

  async get(id: string): Promise<ComboProduct | null> {
    const snap = await getDoc(this.db.ref('products', id));
    return snap.exists() ? comboProductFrom(snap.id, snap.data()) : null;
  }

  /** Los componentes por id, en tandas de 30 (tope de `in`). */
  async components(ids: Iterable<string>): Promise<Map<string, ComboProduct>> {
    const unique = [...new Set([...ids].filter(Boolean))];
    const out = new Map<string, ComboProduct>();
    for (let i = 0; i < unique.length; i += 30) {
      const snap = await getDocs(query(this.db.col('products'), where(documentId(), 'in', unique.slice(i, i + 30))));
      snap.docs.forEach(d => out.set(d.id, comboProductFrom(d.id, d.data())));
    }
    return out;
  }

  /** Artículos que pueden entrar en un combo: activos y que no son combos. */
  async candidates(): Promise<ComboProduct[]> {
    const snap = await getDocs(query(this.db.col('products'), limit(CombosService.CANDIDATES_LIMIT)));
    return snap.docs.map(d => comboProductFrom(d.id, d.data())).filter(p => !notAllowedAsComponent(p)).sort(byName);
  }

  async taxRates(): Promise<TaxRateOption[]> {
    const snap = await getDocs(query(this.db.col('taxRates'), limit(50)));
    const list = snap.docs.map(d => d.data() as any).filter(m => m.isActive !== false)
      .map(m => ({ code: String(m.code ?? ''), name: String(m.name ?? ''), rate: num(m.rate) }))
      .sort((a, b) => b.rate - a.rate);
    return list.length ? list : DEFAULT_TAX_RATES;
  }

  /** El artículo que ya usa ese código (sin contar `exceptId`), o null. */
  async skuOwner(sku: string, exceptId?: string): Promise<ComboProduct | null> {
    const code = sku.trim().toUpperCase();
    if (!code) return null;
    const snap = await getDocs(query(this.db.col('products'), where('sku', '==', code), limit(5)));
    const d = snap.docs.find(x => x.id !== exceptId);
    return d ? comboProductFrom(d.id, d.data()) : null;
  }

  /** Un id nuevo para un combo que aún no se guarda (la imagen se sube con él). */
  newId(): string { return doc(this.db.col('products')).id; }

  async create(data: Record<string, unknown>, id = this.newId()): Promise<string> {
    const ref = this.db.ref('products', id);
    await setDoc(ref, { ...COMBO_CREATE_DEFAULTS, ...data, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
    return ref.id;
  }

  /** Todo el catálogo (artículos y combos) hasta IMPORT_CATALOG_LIMIT, para importar. */
  async catalog(): Promise<ComboProduct[]> {
    const snap = await getDocs(query(this.db.col('products'), limit(CombosService.IMPORT_CATALOG_LIMIT)));
    return snap.docs.map(d => comboProductFrom(d.id, d.data()));
  }

  /** Crea varios combos (mapas ya armados) en lotes de 450. */
  async createMany(combos: Record<string, unknown>[]): Promise<number> {
    for (let i = 0; i < combos.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      const now = serverTimestamp();
      for (const c of combos.slice(i, i + 450)) {
        batch.set(doc(this.db.col('products')), { ...COMBO_CREATE_DEFAULTS, ...c, createdAt: now, updatedAt: now });
      }
      await batch.commit();
    }
    return combos.length;
  }

  update(id: string, data: Record<string, unknown>): Promise<void> {
    return updateDoc(this.db.ref('products', id), { ...data, updatedAt: serverTimestamp() });
  }

  /** Un combo no se borra (puede estar en facturas): se desactiva. */
  setActive(id: string, active: boolean): Promise<void> { return this.update(id, { isActive: active }); }
}
