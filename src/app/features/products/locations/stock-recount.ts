import { Injectable, inject } from '@angular/core';
import { doc, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { KardexMove, kardexNum, stockByWarehouse } from '../kardex/kardex-entry';
import { KardexService } from '../kardex/kardex.service';
import { ProductStockService } from './product-stock.service';
import { WarehouseStock } from './warehouse-stock';

/** Una bodega en el recálculo: lo que dice el kardex frente a lo guardado. */
export interface StockRecountRow {
  code: string;
  name: string;
  kardexQty: number;
  /** null: la bodega tiene movimientos pero no documento de existencias. */
  storedQty: number | null;
  reserved: number;
  differs: boolean;
}

/** El resultado de sumar el kardex de un artículo (réplica de stock_recount.dart). */
export interface StockRecount {
  rows: StockRecountRow[];
  /** `stockQty` del artículo hoy. */
  productQty: number;
  truncated: boolean;
  /** Movimientos sin bodega: no se pueden asignar y no entran en la suma. */
  withoutWarehouse: number;
  kardexTotal: number;
  reservedTotal: number;
  productDiffers: boolean;
  differs: boolean;
  canApply: boolean;
}

/** Compara las existencias de cada bodega con la suma de sus movimientos. */
export function compareStock(
  moves: KardexMove[], stocks: WarehouseStock[], productQty: number, truncated = false,
): StockRecount {
  const withWh = moves.filter(m => m.warehouseCode);
  const sum = stockByWarehouse(withWh);
  const names = new Map(withWh.map(m => [m.warehouseCode, m.warehouseName]));
  const stored = new Map(stocks.map(s => [s.code, s]));
  const codes = [...new Set([...sum.keys(), ...stored.keys()])].sort();
  const rows: StockRecountRow[] = codes.map(c => {
    const s = stored.get(c);
    const kardexQty = sum.get(c) ?? 0;
    const storedQty = s ? s.qty : null;
    return {
      code: c,
      name: s?.name ? s.name : (names.get(c) ?? ''),
      kardexQty,
      storedQty,
      reserved: s?.reserved ?? 0,
      differs: storedQty == null ? kardexQty !== 0 : Math.abs(kardexQty - storedQty) > 1e-6,
    };
  });
  const kardexTotal = rows.reduce((a, r) => a + r.kardexQty, 0);
  const reservedTotal = rows.reduce((a, r) => a + r.reserved, 0);
  const productDiffers = Math.abs(kardexTotal - productQty) > 1e-6;
  const differs = productDiffers || rows.some(r => r.differs);
  return {
    rows, productQty, truncated, withoutWarehouse: moves.length - withWh.length,
    kardexTotal, reservedTotal, productDiffers, differs, canApply: differs && !truncated,
  };
}

@Injectable({ providedIn: 'root' })
export class StockRecountService {
  private kardex = inject(KardexService);
  private stock = inject(ProductStockService);

  /** Lee el kardex, las existencias y el artículo, y los compara. */
  async compute(productId: string): Promise<StockRecount> {
    const [k, stocks, product] = await Promise.all([
      this.kardex.load(productId), this.stock.loadStocks(productId), this.stock.loadProduct(productId),
    ]);
    return compareStock(k.moves, stocks, kardexNum(product['stockQty']), k.truncated);
  }

  /**
   * Deja las existencias como dice el kardex, en una transacción y SIN crear
   * movimiento: el kardex ya es la verdad; se corrige la copia. Si el artículo
   * cambió desde el cálculo (una venta entretanto), no escribe.
   */
  async apply(productId: string, r: StockRecount): Promise<void> {
    const ref = this.stock.productRef(productId);
    await runTransaction(ref.firestore, async tx => {
      const current = await tx.get(ref);
      if (Math.abs(kardexNum(current.data()?.['stockQty']) - r.productQty) > 1e-6) {
        throw new Error('El artículo cambió mientras tanto. Vuelve a calcular.');
      }
      const now = serverTimestamp();
      for (const row of r.rows.filter(x => x.differs)) {
        tx.set(doc(ref, 'stocks', row.code), {
          warehouseCode: row.code,
          ...(row.name ? { warehouseName: row.name } : {}),
          qty: row.kardexQty,
          available: row.kardexQty - row.reserved,
          ...(row.storedQty == null ? { reserved: 0, pendingReceive: 0, stockMin: 0, stockMax: 0 } : {}),
          lastUpdatedAt: now,
          lastUpdatedQty: row.storedQty ?? 0,
          recountedAt: now,
        }, { merge: true });
      }
      tx.update(ref, {
        stockQty: r.kardexTotal,
        stockAvailable: r.kardexTotal - r.reservedTotal,
        stockRecountedAt: now,
        updatedAt: now,
      });
    });
  }
}
