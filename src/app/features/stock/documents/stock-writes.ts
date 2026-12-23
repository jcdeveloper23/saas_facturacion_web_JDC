import { DocumentData, DocumentReference, Transaction } from '@angular/fire/firestore';

import { round4 } from '../shared/inventory-math';
import { StockAttachment, WarehouseRef } from './stock-document.model';

/**
 * Escrituras comunes de los documentos de inventario (réplica de Conectate
 * `services/stock_writes.dart` y `stock_doc_extras.dart`).
 */

/** `products/{id}/stocks/{almacén}`, con la misma forma que el ajuste manual. */
export function writeWarehouseStock(
  tx: Transaction, ref: DocumentReference<DocumentData>, exists: boolean, warehouse: WarehouseRef,
  before: number, after: number, reserved: number, now: unknown,
): void {
  if (exists) {
    tx.update(ref, { qty: after, available: after - reserved, lastUpdatedAt: now, lastUpdatedQty: before });
    return;
  }
  tx.set(ref, {
    warehouseCode: warehouse.code,
    warehouseName: warehouse.name,
    qty: after,
    available: after,
    reserved: 0,
    pendingReceive: 0,
    stockMin: 0,
    stockMax: 0,
    location: '',
    lastUpdatedAt: now,
    lastUpdatedQty: 0,
  });
}

export interface KardexMovementInput {
  productId: string;
  product: any;
  fallbackSku: string;
  fallbackName: string;
  warehouse: WarehouseRef;
  before: number;
  after: number;
  delta: number;
  unitCost: number;
  reason: string;
  docId: string;
  docNumber: string;
  uid: string;
  now: unknown;
  /** Es la anulación de otro movimiento. */
  isReversal?: boolean;
}

/** Un movimiento del kardex (`stock-movements`) de un documento de inventario. */
export function kardexMovement(i: KardexMovementInput): Record<string, unknown> {
  return {
    type: 'adjustment',
    productId: i.productId,
    productSku: i.product?.sku ?? i.fallbackSku,
    productName: i.product?.name ?? i.fallbackName,
    warehouseCode: i.warehouse.code,
    warehouseName: i.warehouse.name,
    qtyBefore: i.before,
    qtyAfter: i.after,
    qtyDelta: i.delta,
    unitCost: i.unitCost,
    reason: i.reason,
    sourceDocType: 'adjustment',
    sourceDocId: i.docId,
    sourceDocNumber: i.docNumber,
    ...(i.isReversal ? { isReversal: true } : {}),
    userId: i.uid,
    createdAt: i.now,
  };
}

/**
 * El costo promedio al **deshacer** una entrada (anular un ingreso): saca
 * `qtyOut` unidades valoradas a `unitCost` del total. Si no queda nada, o el
 * valor quedaría negativo, no cambia. 4 decimales (`reverseAverageCost`).
 */
export function reverseAverageCost(qtyBefore: number, avgBefore: number, qtyOut: number, unitCost: number): number {
  const total = qtyBefore - qtyOut;
  if (qtyBefore <= 0 || qtyOut <= 0 || unitCost <= 0 || total <= 0) return avgBefore;
  const value = qtyBefore * avgBefore - qtyOut * unitCost;
  if (value < 0) return avgBefore;
  return round4(value / total);
}

/** Los datos de cabecera del contrato D que no mueven stock. Lo vacío no se escribe. */
export interface StockDocExtras {
  accountCode?: string;
  accountName?: string;
  supplierId?: string;
  supplierName?: string;
  relatedDocType?: string;
  relatedDocId?: string;
  relatedDocNumber?: string;
  replacesId?: string;
  replacesNumber?: string;
  attachments?: StockAttachment[];
  /** Toma física rápida y su familia. */
  quick?: boolean;
  familyId?: string;
}

export function extrasToMap(e: StockDocExtras = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const keys: (keyof StockDocExtras)[] = [
    'accountCode', 'accountName', 'supplierId', 'supplierName', 'relatedDocType', 'relatedDocId',
    'relatedDocNumber', 'replacesId', 'replacesNumber', 'familyId',
  ];
  for (const k of keys) {
    const v = e[k];
    if (typeof v === 'string' && v) out[k] = v;
  }
  if (e.attachments?.length) out['attachments'] = e.attachments.map(attachmentToMap);
  if (e.quick !== undefined) out['quick'] = e.quick;
  return out;
}

export function attachmentToMap(a: StockAttachment): Record<string, unknown> {
  return { name: a.name, url: a.url, path: a.path, contentType: a.contentType, size: a.size };
}
