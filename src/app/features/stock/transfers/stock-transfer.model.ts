import { TransferStatus as AnyTransferStatus } from '../../products/models/product.interface';
import { num } from '../shared/inventory-math';
import { toDateOrNull } from '../waybills/waybill.model';

/**
 * Traspaso entre bodegas (`companies/{cid}/stock-transfers`). Réplica de
 * `inventory/transfers/stock_transfer.dart` de Conectate: la forma de
 * `StockTransfer` (product.interface.ts) más el número y la guía:
 *
 *   { number: 'TRA-000001', status: 'DRAFT'|'RECEIVED'|'CANCELLED',
 *     originWarehouseCode, originWarehouseName, destinationWarehouseCode,
 *     destinationWarehouseName, transferredAt, notes?,
 *     lines: [{ productId, productSku, productName, qty, notes? }],
 *     createdBy, createdByName, createdAt, updatedAt,
 *     receivedBy?, receivedByName?, receivedAt?,
 *     cancelledBy?, cancelledByName?, cancelledAt?, cancelReason?, waybillId? }
 *
 * Al aplicarlo (RECEIVED) sale del origen (`transfer_out`) y entra en el
 * destino (`transfer_in`) en una transacción. Sin asiento contable.
 */
export const MAX_TRANSFER_LINES = 100;

/** Los estados que usan Conectate y esta pantalla (sin `IN_TRANSIT`). */
export type TransferStatus = Exclude<AnyTransferStatus, 'IN_TRANSIT'>;

/** Número con el contador `counters/stockDocuments.transfer`. */
export const formatTransferNumber = (n: number) => `TRA-${String(n).padStart(6, '0')}`;

export interface TransferLine {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  notes: string;
  /** Disponible en el origen cuando se cargó (solo en pantalla). */
  available: number;
}

export interface StockTransferDoc {
  id: string;
  number: string;
  status: TransferStatus;
  originCode: string;
  originName: string;
  destinationCode: string;
  destinationName: string;
  date: Date | null;
  notes: string;
  lines: TransferLine[];
  createdByName: string;
  receivedByName: string;
  cancelReason: string;
  waybillId: string;
}

/** Un almacén con su dirección (para la guía de remisión). */
export interface TransferWarehouse {
  code: string;
  name: string;
  address: string;
  city: string;
  isMain: boolean;
}

export const warehouseLabel = (w: TransferWarehouse) => (w.name ? `${w.code} · ${w.name}` : w.code);
export const warehouseAddress = (w: TransferWarehouse | undefined | null) =>
  w ? [w.address, w.city].filter(t => t.trim()).join(', ') : '';

export const TRANSFER_STATUS_LABELS: Record<TransferStatus, string> = {
  DRAFT: 'Borrador', RECEIVED: 'Aplicado', CANCELLED: 'Cancelado',
};
export const TRANSFER_STATUS_COLORS: Record<TransferStatus, string> = {
  DRAFT: 'warning', RECEIVED: 'success', CANCELLED: 'secondary',
};

export function transferLineFromMap(m: any): TransferLine {
  return {
    productId: String(m?.productId ?? ''),
    sku: String(m?.productSku ?? ''),
    name: String(m?.productName ?? ''),
    qty: num(m?.qty),
    notes: String(m?.notes ?? ''),
    available: 0,
  };
}

export function transferLineToMap(l: TransferLine): Record<string, unknown> {
  return {
    productId: l.productId,
    productSku: l.sku,
    productName: l.name,
    qty: l.qty,
    ...(l.notes.trim() ? { notes: l.notes.trim() } : {}),
  };
}

function statusFrom(v: unknown): TransferStatus {
  return v === 'RECEIVED' || v === 'CANCELLED' ? v : 'DRAFT';
}

export function transferFrom(id: string, m: any): StockTransferDoc {
  return {
    id,
    number: String(m?.number ?? ''),
    status: statusFrom(m?.status),
    originCode: String(m?.originWarehouseCode ?? ''),
    originName: String(m?.originWarehouseName ?? ''),
    destinationCode: String(m?.destinationWarehouseCode ?? ''),
    destinationName: String(m?.destinationWarehouseName ?? ''),
    date: toDateOrNull(m?.transferredAt) ?? toDateOrNull(m?.createdAt),
    notes: String(m?.notes ?? ''),
    lines: (Array.isArray(m?.lines) ? m.lines : []).filter((l: unknown) => l && typeof l === 'object').map(transferLineFromMap),
    createdByName: String(m?.createdByName ?? ''),
    receivedByName: String(m?.receivedByName ?? ''),
    cancelReason: String(m?.cancelReason ?? ''),
    waybillId: String(m?.waybillId ?? ''),
  };
}

export const totalQty = (t: Pick<StockTransferDoc, 'lines'>) => t.lines.reduce((s, l) => s + l.qty, 0);

export class TransferError extends Error {}

/** Las reglas de un traspaso antes de guardarlo o aplicarlo (`checkTransferLines`). */
export function checkTransferLines(origin: string, destination: string, lines: TransferLine[]): void {
  if (!origin || !destination) throw new TransferError('Elige el origen y el destino.');
  if (origin === destination) throw new TransferError('El origen y el destino tienen que ser distintos.');
  if (!lines.length) throw new TransferError('Agrega al menos un artículo.');
  if (lines.length > MAX_TRANSFER_LINES) {
    throw new TransferError(`Un traspaso admite hasta ${MAX_TRANSFER_LINES} artículos. Divídelo en varios.`);
  }
  if (new Set(lines.map(l => l.productId)).size !== lines.length) {
    throw new TransferError('Hay un artículo repetido: deja una sola línea por artículo.');
  }
  for (const l of lines) {
    if (!(l.qty > 0)) throw new TransferError(`La cantidad de «${l.name}» tiene que ser mayor que cero.`);
  }
}
