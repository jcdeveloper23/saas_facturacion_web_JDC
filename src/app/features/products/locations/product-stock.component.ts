import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { AlertModule, ButtonModule, CardModule, GridModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../../stock/shared/inventory-access.service';
import { kardexQty } from '../kardex/kardex-entry';
import { LocationDialogComponent } from './location-dialog.component';
import { LocationValues, ProductStockService } from './product-stock.service';
import { StockRecount, StockRecountService } from './stock-recount';
import { StockRecountDialogComponent } from './stock-recount-dialog.component';
import { UnitPricesCardComponent } from './unit-prices-card.component';
import { WarehouseStock, belowMin, emptyWarehouseStock, placeLabel } from './warehouse-stock';

/**
 * «Ver stock» de Migo (product_stock_screen.dart): existencias por bodega con
 * mínimo, máximo, reservado, disponible y ubicación; precios por unidad; y los
 * accesos al kardex y a los recálculos. Ubicación y corrección: `stock.edit`.
 */
@Component({
  selector: 'app-product-stock',
  standalone: true,
  imports: [
    CommonModule, RouterModule, AlertModule, ButtonModule, CardModule, GridModule, SpinnerModule, TableModule, IconModule,
    LocationDialogComponent, StockRecountDialogComponent, UnitPricesCardComponent,
  ],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div>
    <h4 class="mb-0 fw-semibold">Stock · {{ product()['name'] }}</h4>
    <p class="text-muted small mb-0">Referencia {{ product()['sku'] }}</p>
  </div>
  <div class="ms-auto d-flex flex-wrap gap-2">
    <a cButton color="secondary" variant="outline" size="sm" routerLink="/products">Volver</a>
    <a cButton color="secondary" variant="outline" size="sm" [routerLink]="['/products', id, 'kardex']">Kardex</a>
    <button cButton color="primary" variant="outline" size="sm" [disabled]="loading() || recounting()" (click)="recountStock()">
      @if (recounting()) { <c-spinner size="sm"></c-spinner> } Recalcular stock
    </button>
    @if (canEditStock()) {
      <a cButton color="secondary" variant="outline" size="sm" routerLink="/stock/cost-recalculation">Recalcular costos</a>
    }
  </div>
</div>

@if (error()) { <c-alert color="danger" class="small">{{ error() }}</c-alert> }

@if (loading()) {
  <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
} @else if (!error()) {
  <c-row class="g-3">
    <c-col lg="8">
      <c-card class="border-0 shadow-sm">
        <c-card-header class="bg-transparent fw-semibold small">Existencias por bodega</c-card-header>
        <c-card-body class="p-0">
          @if (!rows().length) {
            <p class="small text-muted p-3 mb-0">La empresa no tiene bodegas.</p>
          } @else {
            <div class="table-responsive">
              <table cTable small hover class="mb-0" style="font-size:.84rem">
                <thead class="table-light"><tr>
                  <th>Bodega</th><th class="text-end">Existencia</th><th class="text-end">Reservado</th>
                  <th class="text-end">Disponible</th><th class="text-end">Mín. / Máx.</th><th>Ubicación</th><th></th>
                </tr></thead>
                <tbody>
                  @for (s of rows(); track s.code) {
                    <tr>
                      <td class="fw-medium">{{ nameOf(s) }}</td>
                      <td class="text-end" [class.text-danger]="s.qty <= 0" [class.text-warning]="s.qty > 0 && low(s)" [class.text-success]="s.qty > 0 && !low(s)">{{ qty(s.qty) }}</td>
                      <td class="text-end">{{ qty(s.reserved) }}</td>
                      <td class="text-end">{{ qty(s.available) }}</td>
                      <td class="text-end">{{ s.stockMin === 0 && s.stockMax === 0 ? '—' : qty(s.stockMin) + ' / ' + qty(s.stockMax) }}</td>
                      <td class="text-muted">{{ place(s) || '—' }}</td>
                      <td class="text-end text-nowrap">
                        <a cButton color="primary" variant="ghost" size="sm" title="Kardex de esta bodega"
                           [routerLink]="['/products', id, 'kardex']" [queryParams]="{ warehouse: s.code }"><svg cIcon name="cilList"></svg></a>
                        @if (canEditStock()) {
                          <button cButton color="secondary" variant="ghost" size="sm" title="Ubicación" (click)="editing.set(s)"><svg cIcon name="cilLocationPin"></svg></button>
                        }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </c-card-body>
      </c-card>
    </c-col>
    <c-col lg="4"><app-unit-prices-card [product]="product()" /></c-col>
  </c-row>
}

<app-location-dialog [stock]="editing()" [warehouseName]="editing() ? nameOf(editing()!) : ''" [saving]="busy()"
                     (saved)="saveLocation($event)" (closed)="editing.set(null)" />
<app-stock-recount-dialog [recount]="recount()" [canFix]="canEditStock()" [saving]="busy()"
                          (confirmed)="applyRecount()" (closed)="recount.set(null)" />
  `,
})
export class ProductStockComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private svc = inject(ProductStockService);
  private recountSvc = inject(StockRecountService);
  private notifications = inject(NotificationService);
  /** Ubicación por bodega, corregir stock desde el kardex y recálculo de costos. */
  readonly canEditStock = inject(InventoryAccessService).canEditStock;

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  loading = signal(true);
  recounting = signal(false);
  busy = signal(false);
  error = signal('');
  product = signal<Record<string, any>>({});
  rows = signal<WarehouseStock[]>([]);
  names = signal(new Map<string, string>());
  /** Bodegas que ya tienen documento de existencias. */
  withDoc = signal(new Set<string>());
  editing = signal<WarehouseStock | null>(null);
  recount = signal<StockRecount | null>(null);

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [product, stocks, whs] = await Promise.all([
        this.svc.loadProduct(this.id), this.svc.loadStocks(this.id), this.svc.loadWarehouses(),
      ]);
      if (!product['sku'] && !product['name']) { this.router.navigate(['/products']); return; }
      const withDoc = new Set(stocks.map(s => s.code));
      this.product.set(product);
      this.names.set(new Map(whs.map(w => [w.code, w.name])));
      this.withDoc.set(withDoc);
      this.rows.set([...stocks, ...whs.filter(w => !withDoc.has(w.code)).map(w => emptyWarehouseStock(w.code, w.name))]);
    } catch (e: any) {
      this.error.set('No se pudieron leer las existencias: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  nameOf(s: WarehouseStock): string { return this.names().get(s.code) ?? (s.name || s.code); }
  place(s: WarehouseStock): string { return placeLabel(s); }
  low(s: WarehouseStock): boolean { return belowMin(s); }
  qty(v: number): string { return kardexQty(v); }

  async saveLocation(v: LocationValues): Promise<void> {
    const s = this.editing();
    if (!s || !this.canEditStock()) return;
    this.busy.set(true);
    try {
      await this.svc.saveLocation(this.id, { code: s.code, name: this.nameOf(s) }, this.withDoc().has(s.code), v);
      this.editing.set(null);
      await this.reload();
      this.notifications.success('Ubicación guardada.');
    } catch (e: any) {
      this.notifications.error('No se pudo guardar la ubicación: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }

  async recountStock(): Promise<void> {
    this.recounting.set(true);
    try { this.recount.set(await this.recountSvc.compute(this.id)); }
    catch (e: any) { this.notifications.error('No se pudo recalcular el stock: ' + (e?.message ?? e)); }
    finally { this.recounting.set(false); }
  }

  async applyRecount(): Promise<void> {
    const r = this.recount();
    if (!r || !this.canEditStock()) return;
    this.busy.set(true);
    try {
      await this.recountSvc.apply(this.id, r);
      this.recount.set(null);
      await this.reload();
      this.notifications.success('Existencias corregidas según el kardex.');
    } catch (e: any) {
      this.notifications.error('No se pudo recalcular el stock: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }
}
