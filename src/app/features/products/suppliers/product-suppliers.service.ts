import { Injectable, inject } from '@angular/core';
import {
  collection, deleteDoc, doc, getDocs, limit, query, serverTimestamp, where, writeBatch
} from '@angular/fire/firestore';

import { InventoryDb } from '../../stock/shared/inventory-db.service';
import {
  ProductSupplierDoc, SupplierPersona, productSupplierFromMap, productSupplierToMap
} from './product-supplier';

/**
 * CRUD de `products/{id}/suppliers` (product_suppliers_repository.dart).
 * Reglas de FacturaEc: crear con permiso de escritura, editar con
 * `canEditMasterData`, borrar solo el admin.
 */
@Injectable({ providedIn: 'root' })
export class ProductSuppliersService {
  private db = inject(InventoryDb);

  private col(productId: string) {
    return collection(this.db.ref('products', productId), 'suppliers');
  }

  async list(productId: string): Promise<ProductSupplierDoc[]> {
    const snap = await getDocs(query(this.col(productId), limit(100)));
    return snap.docs.map(d => productSupplierFromMap(d.id, d.data())).sort((a, b) => {
      if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
      return a.supplierName.toLowerCase().localeCompare(b.supplierName.toLowerCase());
    });
  }

  /** Guarda y, si es el preferido, les quita la marca a los demás `others`. */
  async save(productId: string, s: ProductSupplierDoc, others: ProductSupplierDoc[]): Promise<void> {
    const batch = writeBatch(this.db.firestore);
    const col = this.col(productId);
    // Uno nuevo usa el id de la persona; uno existente (quizá con id automático) conserva el suyo.
    const id = s.id || s.supplierCode;
    batch.set(doc(col, id), { ...productSupplierToMap(s), updatedAt: serverTimestamp() }, { merge: true });
    if (s.isPreferred) {
      for (const o of others) if (o.isPreferred && o.id !== id) batch.update(doc(col, o.id), { isPreferred: false });
    }
    await batch.commit();
  }

  delete(productId: string, id: string): Promise<void> {
    return deleteDoc(doc(this.col(productId), id));
  }

  /** Importación en lotes de 450. No toca la marca de preferido ni la descripción. */
  async upsertMany(items: { productId: string; supplier: ProductSupplierDoc }[]): Promise<void> {
    for (let i = 0; i < items.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      for (const it of items.slice(i, i + 450)) {
        const data = productSupplierToMap(it.supplier);
        delete data['isPreferred'];
        delete data['description'];
        batch.set(doc(this.col(it.productId), it.supplier.supplierCode),
          { ...data, updatedAt: serverTimestamp() }, { merge: true });
      }
      await batch.commit();
    }
  }

  /**
   * Proveedores (personas con rol `supplier`); el filtro es en cliente. Con
   * tope para el buscador; la importación los lee todos, como Conectate.
   */
  async loadSupplierPersonas(all = false): Promise<SupplierPersona[]> {
    const base = [where('roles', 'array-contains', 'supplier')];
    const snap = await getDocs(query(this.db.col('personas'), ...base, ...(all ? [] : [limit(1000)])));
    return snap.docs.map(d => {
      const m = d.data();
      return {
        id: d.id,
        name: String(m['name'] ?? ''),
        taxId: String(m['taxId'] ?? '').trim(),
        code: String(m['supplierData']?.['code'] ?? '').trim(),
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** Código → {id, nombre} de todos los artículos (solo para importar, como Conectate). */
  async loadProductsBySku(): Promise<Map<string, { id: string; name: string }>> {
    const snap = await getDocs(this.db.col('products'));
    const r = new Map<string, { id: string; name: string }>();
    for (const d of snap.docs) {
      const m = d.data();
      r.set(String(m['sku'] ?? '').trim().toUpperCase(), { id: d.id, name: String(m['name'] ?? '') });
    }
    return r;
  }
}
