import { Injectable, inject } from '@angular/core';
import {
  DocumentSnapshot, QueryConstraint, QuerySnapshot, documentId, getDocs, limit, orderBy, query, startAfter, where
} from '@angular/fire/firestore';

import { InventoryDb } from '../../stock/shared/inventory-db.service';
import { KardexMove, kardexMoveFromMap, kardexTypeLabel } from './kardex-entry';

/** El kardex entero de un artículo, del más viejo al más nuevo. */
export interface KardexData {
  moves: KardexMove[];
  /** Tiene más de `KARDEX_MAX_MOVES`: falta el principio y los saldos no son fiables. */
  truncated: boolean;
}

/** Número y proveedor/cliente del documento que originó un movimiento. */
export interface KardexDocInfo { number: string; party: string; }

export const KARDEX_PAGE_SIZE = 500;
export const KARDEX_MAX_MOVES = 5000;

/** Réplica de `kardex_repository.dart` de Conectate. */
@Injectable({ providedIn: 'root' })
export class KardexService {
  private db = inject(InventoryDb);

  /**
   * `productId ==` + `createdAt desc` (índice existente). Los saldos corridos
   * necesitan todo el historial: se lee por páginas de 500 con tope de 5000 y
   * se invierte. Bodega y fechas se filtran en cliente, sin índices nuevos.
   */
  async load(productId: string): Promise<KardexData> {
    const moves: KardexMove[] = [];
    let truncated = false;
    let after: DocumentSnapshot | null = null;
    for (;;) {
      const parts: QueryConstraint[] = [
        where('productId', '==', productId),
        orderBy('createdAt', 'desc'),
        ...(after ? [startAfter(after)] : []),
        limit(KARDEX_PAGE_SIZE),
      ];
      const snap: QuerySnapshot = await getDocs(query(this.db.col('stock-movements'), ...parts));
      moves.push(...snap.docs.map(d => kardexMoveFromMap(d.id, d.data())));
      if (snap.docs.length < KARDEX_PAGE_SIZE) break;
      if (moves.length >= KARDEX_MAX_MOVES) { truncated = true; break; }
      after = snap.docs[snap.docs.length - 1];
    }
    return { moves: moves.reverse(), truncated };
  }

  /** Los documentos de `moves` que no estén en `known`, en lote (`in` de 30 en 30). */
  async resolveDocs(moves: Iterable<KardexMove>, known: Set<string>): Promise<Map<string, KardexDocInfo>> {
    const byCol = new Map<string, Set<string>>();
    for (const m of moves) {
      if (!m.sourceDocId || known.has(m.sourceDocId)) continue;
      const col = collectionFor(m.sourceDocType);
      if (!col) continue;
      if (!byCol.has(col)) byCol.set(col, new Set());
      byCol.get(col)!.add(m.sourceDocId);
    }
    const r = new Map<string, KardexDocInfo>();
    for (const [col, set] of byCol) {
      const ids = [...set];
      for (let i = 0; i < ids.length; i += 30) {
        const part = ids.slice(i, i + 30);
        const snap = await getDocs(query(this.db.col(col), where(documentId(), 'in', part)));
        for (const d of snap.docs) r.set(d.id, docInfo(col, d.data()));
        // Los que no existen (borrados) no se vuelven a pedir.
        for (const id of part) if (!r.has(id)) r.set(id, { number: '', party: '' });
      }
    }
    return r;
  }
}

function collectionFor(sourceDocType: string): string | null {
  switch (sourceDocType) {
    case 'invoice': return 'invoices';
    case 'purchase': return 'purchases';
    case 'adjustment': return 'stock-documents';
    case 'transfer': return 'stock-transfers';
  }
  return null;
}

function docInfo(col: string, d: Record<string, any>): KardexDocInfo {
  const t = (v: unknown) => String(v ?? '').trim();
  switch (col) {
    case 'invoices':
      return { number: t(d['fullNumber']), party: t(d['customerName']) };
    case 'purchases':
      return { number: t(d['fullNumber']) || t(d['supplierInvoiceNumber']), party: t(d['supplierName']) };
    case 'stock-transfers': {
      const route = [t(d['originWarehouseName']), t(d['destinationWarehouseName'])].filter(Boolean);
      return { number: t(d['number']), party: route.join(' → ') };
    }
    default:
      return { number: t(d['number']), party: t(d['supplierName']) };
  }
}

/** «Factura 001-001-000000123», «Compra …», «ING-000001», más el motivo. */
export function kardexDetail(m: KardexMove, doc?: KardexDocInfo | null): string {
  const number = m.sourceDocNumber || doc?.number || '';
  let prefix = '';
  switch (m.sourceDocType) {
    case 'invoice': prefix = m.type === 'return_sale' ? 'Nota de crédito' : 'Factura'; break;
    case 'purchase': prefix = 'Compra'; break;
    case 'transfer': prefix = 'Traspaso'; break;
  }
  const parts = [
    [prefix, number].filter(Boolean).join(' '),
    m.reason && m.reason !== number ? m.reason : '',
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : kardexTypeLabel(m);
}
