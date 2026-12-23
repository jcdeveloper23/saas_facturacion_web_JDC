import { Injectable, inject } from '@angular/core';
import {
  DocumentData, QueryDocumentSnapshot, getDoc, getDocs, limit, orderBy, query, serverTimestamp,
  startAfter, where, writeBatch, QueryConstraint
} from '@angular/fire/firestore';

import { InventoryDb } from '../shared/inventory-db.service';
import { num } from '../shared/inventory-math';
import { CostRow, StockMove, canApplyCost, rebuildAverageCost, stockMoveFrom } from './cost-rebuild';

/** Lee el kardex de un artículo y escribe el costo recalculado (como `CostRepository` de Conectate). */
@Injectable({ providedIn: 'root' })
export class CostRecalcService {
  static readonly PAGE = 500;
  /** Tope de movimientos por artículo: con más, el recálculo queda incompleto y no se aplica. */
  static readonly MAX_MOVES = 5000;

  private db = inject(InventoryDb);

  /** `productId ==` + `createdAt desc` (índice que ya existe), invertido para ir del más viejo. */
  async compute(productId: string): Promise<CostRow> {
    const p = ((await getDoc(this.db.ref('products', productId))).data() ?? {}) as any;
    const moves: StockMove[] = [];
    let truncated = false;
    let after: QueryDocumentSnapshot<DocumentData> | null = null;
    while (true) {
      const c: QueryConstraint[] = [where('productId', '==', productId), orderBy('createdAt', 'desc'), limit(CostRecalcService.PAGE)];
      if (after) c.push(startAfter(after));
      const snap = await getDocs(query(this.db.col('stock-movements'), ...c));
      moves.push(...snap.docs.map(d => stockMoveFrom(d.data())));
      if (snap.docs.length < CostRecalcService.PAGE) break;
      if (moves.length >= CostRecalcService.MAX_MOVES) { truncated = true; break; }
      after = snap.docs[snap.docs.length - 1];
    }
    return {
      productId,
      sku: String(p.sku ?? ''),
      name: String(p.name ?? ''),
      currentAverage: num(p.averageCost),
      currentCostPrice: num(p.costPrice),
      currentQty: num(p.stockQty),
      result: rebuildAverageCost(moves.reverse()),
      truncated,
      error: null,
    };
  }

  /** Escribe `averageCost` (y `costPrice` con el último costo de entrada si se pide) en lotes de 450. */
  async apply(rows: CostRow[], withCostPrice: boolean): Promise<number> {
    const ok = rows.filter(r => canApplyCost(r, withCostPrice));
    for (let i = 0; i < ok.length; i += 450) {
      const batch = writeBatch(this.db.firestore);
      for (const r of ok.slice(i, i + 450)) {
        batch.update(this.db.ref('products', r.productId), {
          averageCost: r.result!.averageCost,
          ...(withCostPrice && r.result!.lastEntryCost > 0 ? { costPrice: r.result!.lastEntryCost } : {}),
          costRecalculatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    return ok.length;
  }
}
