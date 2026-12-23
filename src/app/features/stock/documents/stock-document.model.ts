import { Timestamp } from '@angular/fire/firestore';

import { StockOperation, num } from '../shared/inventory-math';

/**
 * Documentos de inventario hechos a mano (`companies/{cid}/stock-documents`).
 *
 * Contrato compartido con Conectate (`stock_documents/models/stock_document.dart`):
 *
 * ```
 * { type: 'receipt' | 'issue' | 'physicalCount', number: 'ING-000001',
 *   date: Timestamp, warehouseCode, warehouseName, reason, notes?,
 *   lines: [{ productId, sku, name, qty, qtyBefore, qtyAfter, qtyDelta, unitCost,
 *             unitCode?, unitName?, unitFactor?, note? }],
 *   totalCost, status: 'draft'|'applied'|'void', createdBy, createdByName, createdAt }
 * ```
 *
 * Ola 3 (contrato D), todos opcionales: `accountCode/accountName`,
 * `supplierId/supplierName` (ingreso), `relatedDocType/Id/Number` (baja),
 * `attachments[]`, `voidedAt/voidedBy/voidedByName/voidReason`, `quick` y
 * `familyId` (toma física), `journalEntryId`/`reversalEntryId` (servidor),
 * `replacesId/replacesNumber` («Modificar»).
 *
 * `qty` va en la unidad de la línea; `qtyBefore/After/Delta` en unidades de
 * venta; `unitCost` es el costo de **una unidad de venta**.
 */
export type StockDocType = 'receipt' | 'issue' | 'physicalCount';

export interface StockDocTypeInfo {
  prefix: string;
  label: string;
  operation: StockOperation;
  /** Ruta de la lista dentro de /stock. */
  path: string;
}

export const STOCK_DOC_TYPES: Record<StockDocType, StockDocTypeInfo> = {
  receipt:       { prefix: 'ING', label: 'Ingreso de inventario',     operation: 'in',  path: 'receipts' },
  issue:         { prefix: 'EGR', label: 'Bajar stock',               operation: 'out', path: 'issues' },
  physicalCount: { prefix: 'TF',  label: 'Toma física de inventario', operation: 'set', path: 'physical-counts' },
};

/** Estados de `status`. */
export const STOCK_DOC_STATUS = { draft: 'draft', applied: 'applied', voided: 'void' } as const;

/** Lo que puede ser el documento relacionado de una baja. */
export type StockRelatedType = 'purchase' | 'receipt';

/** La cuenta contrapartida que se propone. */
export const DEFAULT_STOCK_ACCOUNT_NAME = 'Cuenta transitoria inventarios';

/** Motivos sugeridos. El último, «Otro», deja escribir uno libre. */
export const OTHER_REASON = 'Otro';
export const STOCK_REASONS: Record<StockDocType, string[]> = {
  receipt:       ['Carga inicial', 'Donación', 'Sobrante', 'Devolución interna', OTHER_REASON],
  issue:         ['Consumo interno', 'Rotura', 'Caducidad', 'Muestra', OTHER_REASON],
  physicalCount: ['Toma física de inventario'],
};

/**
 * Líneas por documento: cada línea escribe tres sitios y el documento dos
 * (150 × 3 + 2 = 452 < 500 escrituras por transacción).
 */
export const MAX_STOCK_DOC_LINES = 150;

/** `ING-000001`. */
export function formatStockDocNumber(type: StockDocType, n: number): string {
  return `${STOCK_DOC_TYPES[type].prefix}-${String(n).padStart(6, '0')}`;
}

export function stockDocTypeFrom(code: unknown): StockDocType {
  return code === 'issue' || code === 'physicalCount' ? code : 'receipt';
}

export interface StockDocLine {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  qtyBefore: number;
  qtyAfter: number;
  qtyDelta: number;
  unitCost: number;
  /** La unidad elegida; vacía = la de venta. */
  unitCode?: string;
  unitName?: string;
  /** Unidades de venta que trae una de `unitCode` (1 si es la de venta). */
  unitFactor?: number;
  /** El «detalle» de la línea. */
  note?: string;
}

/** Un archivo adjunto en Storage `companies/{cid}/stock-documents/{id}/…`. */
export interface StockAttachment {
  name: string;
  url: string;
  path: string;
  contentType: string;
  size: number;
}

export interface StockDocument {
  id: string;
  type: StockDocType;
  number: string;
  date: Date | null;
  warehouseCode: string;
  warehouseName: string;
  reason: string;
  notes: string;
  lines: StockDocLine[];
  totalCost: number;
  status: string;
  createdByName: string;
  createdAt: Date | null;
  createdBy: string;
  accountCode: string;
  accountName: string;
  supplierId: string;
  supplierName: string;
  relatedDocType: string;
  relatedDocId: string;
  relatedDocNumber: string;
  attachments: StockAttachment[];
  voidedAt: Date | null;
  voidedBy: string;
  voidedByName: string;
  voidReason: string;
  quick: boolean;
  familyId: string;
  journalEntryId: string;
  reversalEntryId: string;
  replacesId: string;
  replacesNumber: string;
}

export const isDraft = (d: { status: string }) => d.status === STOCK_DOC_STATUS.draft;
export const isApplied = (d: { status: string }) => d.status === STOCK_DOC_STATUS.applied;
export const isVoid = (d: { status: string }) => d.status === STOCK_DOC_STATUS.voided;

/** El costo de una unidad de la línea (la elegida). */
export const costPerLineUnit = (l: StockDocLine) => l.unitCost * (l.unitFactor || 1);
/** El valor de lo que movió la línea (el mismo que usa el asiento). */
export const lineValue = (l: StockDocLine) => Math.abs(l.qtyDelta) * l.unitCost;

export const toDate = (v: unknown): Date | null => (v instanceof Timestamp ? v.toDate() : null);
const str = (v: unknown) => String(v ?? '');

export function stockLineFrom(l: any): StockDocLine {
  const factor = num(l?.unitFactor);
  return {
    productId: str(l?.productId),
    sku: str(l?.sku),
    name: str(l?.name),
    qty: num(l?.qty),
    qtyBefore: num(l?.qtyBefore),
    qtyAfter: num(l?.qtyAfter),
    qtyDelta: num(l?.qtyDelta),
    unitCost: num(l?.unitCost),
    unitCode: str(l?.unitCode),
    unitName: str(l?.unitName),
    unitFactor: factor > 0 ? factor : 1,
    note: str(l?.note),
  };
}

/** La línea como se guarda: lo vacío no se escribe (igual que `toMap` de Conectate). */
export function stockLineToMap(l: StockDocLine): Record<string, unknown> {
  const factor = l.unitFactor && l.unitFactor > 0 ? l.unitFactor : 1;
  return {
    productId: l.productId,
    sku: l.sku,
    name: l.name,
    qty: l.qty,
    qtyBefore: l.qtyBefore,
    qtyAfter: l.qtyAfter,
    qtyDelta: l.qtyDelta,
    unitCost: l.unitCost,
    ...(l.unitCode ? { unitCode: l.unitCode } : {}),
    ...(l.unitName ? { unitName: l.unitName } : {}),
    ...(l.unitCode || factor !== 1 ? { unitFactor: factor } : {}),
    ...(l.note ? { note: l.note } : {}),
  };
}

export function attachmentFrom(a: any): StockAttachment {
  return {
    name: str(a?.name), url: str(a?.url), path: str(a?.path),
    contentType: str(a?.contentType), size: Math.trunc(num(a?.size)),
  };
}

export function stockDocumentFrom(id: string, m: any): StockDocument {
  return {
    id,
    type: stockDocTypeFrom(m?.type),
    number: str(m?.number),
    date: toDate(m?.date),
    warehouseCode: str(m?.warehouseCode),
    warehouseName: str(m?.warehouseName),
    reason: str(m?.reason),
    notes: str(m?.notes),
    lines: (Array.isArray(m?.lines) ? m.lines : []).map(stockLineFrom),
    totalCost: num(m?.totalCost),
    status: String(m?.status ?? STOCK_DOC_STATUS.applied),
    createdByName: str(m?.createdByName),
    createdAt: toDate(m?.createdAt),
    createdBy: str(m?.createdBy),
    accountCode: str(m?.accountCode),
    accountName: str(m?.accountName),
    supplierId: str(m?.supplierId),
    supplierName: str(m?.supplierName),
    relatedDocType: str(m?.relatedDocType),
    relatedDocId: str(m?.relatedDocId),
    relatedDocNumber: str(m?.relatedDocNumber),
    attachments: (Array.isArray(m?.attachments) ? m.attachments : []).map(attachmentFrom),
    voidedAt: toDate(m?.voidedAt),
    voidedBy: str(m?.voidedBy),
    voidedByName: str(m?.voidedByName),
    voidReason: str(m?.voidReason),
    quick: m?.quick === true,
    familyId: str(m?.familyId),
    journalEntryId: str(m?.journalEntryId),
    reversalEntryId: str(m?.reversalEntryId),
    replacesId: str(m?.replacesId),
    replacesNumber: str(m?.replacesNumber),
  };
}

/** Un artículo con control de existencias (crudo de `products`). */
export interface StockItem {
  id: string;
  sku: string;
  name: string;
  averageCost: number;
  costPrice: number;
  familyId: string;
  /** Unidades (Inventario › Unidades). El stock se lleva en la de venta. */
  saleUnitCode?: string;
  saleUnitName?: string;
  purchaseUnitCode?: string;
  purchaseUnitName?: string;
  /** Unidades de venta que trae una de compra. */
  purchaseUnitFactor?: number;
}

export function stockItemFrom(id: string, m: any): StockItem {
  const f = num(m?.purchaseUnitFactor);
  return {
    id,
    sku: str(m?.sku),
    name: str(m?.name),
    averageCost: num(m?.averageCost),
    costPrice: num(m?.costPrice),
    familyId: str(m?.familyId),
    saleUnitCode: str(m?.saleUnitCode).trim(),
    saleUnitName: str(m?.saleUnitName).trim(),
    purchaseUnitCode: str(m?.purchaseUnitCode).trim(),
    purchaseUnitName: str(m?.purchaseUnitName).trim(),
    purchaseUnitFactor: f > 0 ? f : 1,
  };
}

/** El costo con que se valora una salida o diferencia: el promedio, si no el de compra. */
export const valuationCost = (i: StockItem) => (i.averageCost > 0 ? i.averageCost : i.costPrice);

/** Una línea en preparación, antes de leer el stock en la transacción. */
export interface StockDraftLine {
  item: StockItem;
  /** Ingreso/egreso: cuánto entra o sale (en la unidad de la línea). Toma física: lo contado. */
  qty: number;
  /** Costo de una unidad de **venta**. Solo cuenta en el ingreso; en el resto, el promedio. */
  unitCost: number;
  /** La unidad de `qty`; vacía = la de venta. El stock se mueve en `qty × unitFactor`. */
  unitCode?: string;
  unitName?: string;
  unitFactor?: number;
  note?: string;
}

/** Lo que se mueve, en unidades de venta. */
export const baseQty = (l: { qty: number; unitFactor?: number }) => l.qty * (l.unitFactor && l.unitFactor > 0 ? l.unitFactor : 1);

export interface WarehouseRef {
  code: string;
  name: string;
  isMain?: boolean;
}

export class StockDocumentError extends Error {}
