import { Injectable, inject } from '@angular/core';
import {
  deleteDoc, getDocs, limit, query, runTransaction, serverTimestamp, updateDoc, where, writeBatch
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';

/**
 * Unidad de compra o de venta (`companies/{cid}/units/{CODIGO}`).
 * Réplica de Conectate (`inventory/units/`): el id del documento es el código.
 * El artículo guarda `saleUnitCode/Name`, `purchaseUnitCode/Name` y
 * `purchaseUnitFactor` (unidades de venta por unidad de compra, ≥ 1).
 */
export interface ProductUnit { id: string; code: string; name: string; isActive: boolean; }

export const unitLabel = (u: Pick<ProductUnit, 'code' | 'name'>) => (u.name ? `${u.code} · ${u.name}` : u.code);

export function unitProblem(u: ProductUnit): string | null {
  const c = u.code.trim();
  if (!c) return 'La unidad necesita un código.';
  if (c.length > 8) return 'El código no puede pasar de 8 caracteres.';
  if (!/^[A-Za-z0-9_-]+$/.test(c)) return 'El código solo lleva letras, números, «-» o «_».';
  if (!u.name.trim()) return 'La unidad necesita un nombre.';
  return null;
}

/** Precarga sugerida: solo con la lista vacía y si se pide. */
export const SUGGESTED_UNITS: ProductUnit[] = [
  ['UND', 'Unidad'], ['CAJA', 'Caja'], ['PAQ', 'Paquete'], ['DOC', 'Docena'], ['KG', 'Kilogramo'],
  ['GR', 'Gramo'], ['LB', 'Libra'], ['LT', 'Litro'], ['ML', 'Mililitro'], ['GAL', 'Galón'],
  ['MT', 'Metro'], ['M2', 'Metro cuadrado'],
].map(([code, name]) => ({ id: code, code, name, isActive: true }));

@Injectable({ providedIn: 'root' })
export class UnitsService {
  static readonly MAX = 300;
  private db = inject(InventoryDb);

  async load(onlyActive = false): Promise<ProductUnit[]> {
    const snap = await getDocs(query(this.db.col('units'), limit(UnitsService.MAX)));
    const list = snap.docs.map(d => {
      const m = d.data() as any;
      return { id: d.id, code: String(m.code ?? d.id).trim().toUpperCase(), name: String(m.name ?? '').trim(), isActive: m.isActive !== false };
    }).sort((a, b) => a.code.localeCompare(b.code));
    return onlyActive ? list.filter(u => u.isActive) : list;
  }

  private fields(u: ProductUnit) {
    return { code: u.code.trim().toUpperCase(), name: u.name.trim(), isActive: u.isActive };
  }

  /** Crea con el código como id; falla si ya existe. */
  async create(u: ProductUnit): Promise<void> {
    const ref = this.db.ref('units', u.code.trim().toUpperCase());
    await runTransaction(this.db.firestore, async tx => {
      if ((await tx.get(ref)).exists()) throw new Error(`Ya existe una unidad con el código ${ref.id}.`);
      const now = serverTimestamp();
      tx.set(ref, { ...this.fields(u), createdAt: now, updatedAt: now });
    });
  }

  /** Crea las que falten; las que ya existan (otra persona las creó mientras tanto) no se tocan. */
  async createMissing(units: ProductUnit[]): Promise<void> {
    for (const u of units) {
      const ref = this.db.ref('units', u.code);
      await runTransaction(this.db.firestore, async tx => {
        if ((await tx.get(ref)).exists()) return;
        const now = serverTimestamp();
        tx.set(ref, { ...this.fields(u), createdAt: now, updatedAt: now });
      });
    }
  }

  update(u: ProductUnit): Promise<void> {
    return updateDoc(this.db.ref('units', u.id), { ...this.fields(u), updatedAt: serverTimestamp() });
  }

  setActive(u: ProductUnit, active: boolean): Promise<void> {
    return updateDoc(this.db.ref('units', u.id), { isActive: active, updatedAt: serverTimestamp() });
  }

  delete(u: ProductUnit): Promise<void> { return deleteDoc(this.db.ref('units', u.id)); }

  /** Si algún artículo la usa (de venta o de compra). Dos lecturas como mucho. */
  async isInUse(u: ProductUnit): Promise<boolean> {
    const products = this.db.col('products');
    if (!(await getDocs(query(products, where('saleUnitCode', '==', u.code), limit(1)))).empty) return true;
    return !(await getDocs(query(products, where('purchaseUnitCode', '==', u.code), limit(1)))).empty;
  }

  /** Escribe las unidades importadas (id = código) en lotes de 450. */
  async importAll(units: ProductUnit[]): Promise<number> {
    for (let i = 0; i < units.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      const now = serverTimestamp();
      for (const u of units.slice(i, i + 450)) {
        batch.set(this.db.ref('units', u.code.trim().toUpperCase()), { ...this.fields(u), createdAt: now, updatedAt: now });
      }
      await batch.commit();
    }
    return units.length;
  }

  async seedSuggested(): Promise<number> {
    const batch = writeBatch(this.db.firestore);
    const now = serverTimestamp();
    for (const u of SUGGESTED_UNITS) batch.set(this.db.ref('units', u.code), { ...this.fields(u), createdAt: now, updatedAt: now });
    await batch.commit();
    return SUGGESTED_UNITS.length;
  }
}
