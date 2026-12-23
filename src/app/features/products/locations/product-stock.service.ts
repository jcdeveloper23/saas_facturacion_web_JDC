import { Injectable, inject } from '@angular/core';
import { getDoc, getDocs, limit, query, collection, doc, setDoc } from '@angular/fire/firestore';

import { InventoryDb } from '../../stock/shared/inventory-db.service';
import { WarehouseStock, warehouseStockFromMap } from './warehouse-stock';

export interface WarehouseRef { code: string; name: string; }

export interface LocationValues { location: string; shelf: string; row: string; column: string; }

/** Lee el artículo y sus existencias por bodega, y guarda la ubicación (product_stock_repository.dart). */
@Injectable({ providedIn: 'root' })
export class ProductStockService {
  private db = inject(InventoryDb);

  productRef(id: string) { return this.db.ref('products', id); }

  /** El documento crudo: precios, factores y costos se leen de aquí. */
  async loadProduct(id: string): Promise<Record<string, any>> {
    return (await getDoc(this.productRef(id))).data() ?? {};
  }

  /** Una lectura por bodega con existencias: es una subcolección pequeña. */
  async loadStocks(productId: string): Promise<WarehouseStock[]> {
    const snap = await getDocs(collection(this.productRef(productId), 'stocks'));
    return snap.docs.map(d => warehouseStockFromMap(d.id, d.data())).sort((a, b) => a.code.localeCompare(b.code));
  }

  /** Bodegas activas de la empresa (catálogo chico). */
  async loadWarehouses(): Promise<WarehouseRef[]> {
    const snap = await getDocs(query(this.db.col('warehouses'), limit(200)));
    return snap.docs
      .map(d => d.data())
      .filter(w => w['isActive'] !== false)
      .map(w => ({ code: String(w['code'] ?? ''), name: String(w['name'] ?? '') }))
      .filter(w => w.code)
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /**
   * Ubicación en la bodega (`stock.edit`; la pantalla lo comprueba);
   * `merge` no toca las existencias. Si la bodega no tiene documento se crea en 0.
   */
  saveLocation(productId: string, wh: WarehouseRef, exists: boolean, v: LocationValues): Promise<void> {
    return setDoc(doc(this.productRef(productId), 'stocks', wh.code), {
      ...(exists ? {} : {
        warehouseCode: wh.code, warehouseName: wh.name,
        qty: 0, available: 0, reserved: 0, pendingReceive: 0, stockMin: 0, stockMax: 0,
      }),
      location: v.location.trim(),
      shelf: v.shelf.trim(),
      row: v.row.trim(),
      column: v.column.trim(),
    }, { merge: true });
  }
}
