import { Injectable, inject } from '@angular/core';
import { getDocs, limit, query, where } from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { num } from '../shared/inventory-math';
import { normalizeHeader } from '../shared/sheet-io';
import {
  DEFAULT_STOCK_ACCOUNT_NAME, StockRelatedType, isApplied, stockDocumentFrom, toDate
} from './stock-document.model';

/** Una cuenta de movimiento del plan (`chart_of_accounts`). */
export interface StockAccount { code: string; name: string; }

/** Un proveedor (`personas` con rol `supplier`). */
export interface StockSupplier { id: string; name: string; taxId: string; }

/** Una línea con que se prellena el formulario. `unitCost` por unidad de venta; `qty` en la unidad de la línea. */
export interface StockLineSeed {
  productId: string;
  qty: number;
  unitCost: number;
  unitCode?: string;
  unitName?: string;
  unitFactor?: number;
  note?: string;
}

/** Una compra recibida o un ingreso aplicado con que se relaciona una baja. */
export interface StockRelatedDoc {
  type: StockRelatedType;
  id: string;
  number: string;
  date: Date | null;
  party: string;
  total: number;
  lines: StockLineSeed[];
}

export const relatedTypeLabel = (t: string) => (t === 'purchase' ? 'Compra' : 'Ingreso');

/**
 * Lecturas auxiliares de los formularios de ingreso y baja (réplica de
 * Conectate `data/stock_lookups_repository.dart`). Todo con `getDocs` y tope.
 */
@Injectable({ providedIn: 'root' })
export class StockLookupsService {
  static readonly RELATED_LIMIT = 100;
  static readonly SUPPLIERS_LIMIT = 500;

  private db = inject(InventoryDb);

  /** Las cuentas de movimiento activas del plan, por código. */
  async accounts(): Promise<StockAccount[]> {
    const snap = await getDocs(query(this.db.col('chart_of_accounts'), where('allowsMovement', '==', true)));
    return snap.docs
      .map(d => d.data() as any)
      .filter(m => m.isActive !== false)
      .map(m => ({ code: String(m.code ?? ''), name: String(m.name ?? '') }))
      .sort((a, b) => a.code.localeCompare(b.code, 'es', { numeric: true }));
  }

  /** «Cuenta transitoria inventarios» si existe (sin tildes ni mayúsculas); si no, null. */
  static defaultAccount(accounts: StockAccount[]): StockAccount | null {
    const target = normalizeHeader(DEFAULT_STOCK_ACCOUNT_NAME);
    const exact = accounts.find(a => normalizeHeader(a.name) === target);
    if (exact) return exact;
    return accounts.find(a => {
      const n = normalizeHeader(a.name);
      return n.includes('transitoria') && n.includes('inventario');
    }) ?? null;
  }

  /** Proveedores activos, por nombre. */
  async suppliers(): Promise<StockSupplier[]> {
    const snap = await getDocs(query(this.db.col('personas'),
      where('roles', 'array-contains', 'supplier'), limit(StockLookupsService.SUPPLIERS_LIMIT)));
    return snap.docs
      .filter(d => (d.data() as any).isActive !== false)
      .map(d => {
        const m = d.data() as any;
        return { id: d.id, name: String(m.name ?? m.legalName ?? ''), taxId: String(m.taxId ?? '') };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }

  /** Compras recibidas, las más recientes primero. Igualdad de un campo: sin índice. */
  async receivedPurchases(): Promise<StockRelatedDoc[]> {
    const snap = await getDocs(query(this.db.col('purchases'),
      where('status', '==', 'received'), limit(StockLookupsService.RELATED_LIMIT)));
    return snap.docs.map(d => {
      const m = d.data() as any;
      return {
        type: 'purchase' as const,
        id: d.id,
        number: String(m.fullNumber ?? m.supplierInvoiceNumber ?? d.id),
        date: toDate(m.supplierInvoiceDate) ?? toDate(m.date),
        party: String(m.supplierName ?? ''),
        total: num(m.total),
        lines: (Array.isArray(m.lines) ? m.lines : [])
          .filter((l: any) => String(l?.productId ?? ''))
          .map((l: any) => ({ productId: String(l.productId), qty: num(l.qty), unitCost: num(l.unitCost) })),
      };
    }).sort(newest);
  }

  /** Ingresos aplicados (no anulados), los más recientes primero. */
  async appliedReceipts(): Promise<StockRelatedDoc[]> {
    const snap = await getDocs(query(this.db.col('stock-documents'),
      where('type', '==', 'receipt'), limit(StockLookupsService.RELATED_LIMIT * 2)));
    return snap.docs
      .map(d => stockDocumentFrom(d.id, d.data()))
      .filter(isApplied)
      .map(doc => ({
        type: 'receipt' as const,
        id: doc.id,
        number: doc.number,
        date: doc.date,
        party: doc.supplierName || doc.reason,
        total: doc.totalCost,
        lines: doc.lines.map(l => ({
          productId: l.productId, qty: l.qty, unitCost: l.unitCost,
          unitCode: l.unitCode, unitName: l.unitName, unitFactor: l.unitFactor,
        })),
      }))
      .sort(newest)
      .slice(0, StockLookupsService.RELATED_LIMIT);
  }
}

const newest = (a: StockRelatedDoc, b: StockRelatedDoc) =>
  (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0);
