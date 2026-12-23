import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { AlertModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { ProductStockService, WarehouseRef } from '../locations/product-stock.service';
import { KardexLine, buildKardex, kardexQty, kardexTypeLabel } from './kardex-entry';
import { KARDEX_MAX_MOVES, KardexData, KardexDocInfo, KardexService, kardexDetail } from './kardex.service';
import { exportKardexExcel, kardexDate } from './kardex-export';

const PAGE = 50;

/**
 * Kardex de un artículo, como en Migo y en Conectate (kardex_screen.dart):
 * cada movimiento con su documento, proveedor o cliente, entrada o salida,
 * precio y la existencia que deja con su costo unitario y total. Filtro por
 * bodega y fechas; Excel. Ruta: /products/:id/kardex?warehouse=COD.
 */
@Component({
  selector: 'app-product-kardex',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, AlertModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule, IconModule],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div>
    <h4 class="mb-0 fw-semibold">Kardex</h4>
    <p class="text-muted small mb-0">{{ sku() }} · {{ name() }}</p>
  </div>
  <div class="ms-auto d-flex gap-2">
    <a cButton color="secondary" variant="outline" size="sm" routerLink="/products">Volver</a>
    <a cButton color="secondary" variant="outline" size="sm" [routerLink]="['/products', id, 'stock']">Ver stock</a>
    <button cButton color="secondary" variant="outline" size="sm" [disabled]="loading()" (click)="reload()">Actualizar</button>
    <button cButton color="success" variant="outline" size="sm" [disabled]="loading() || exporting() || !rows().length" (click)="exportExcel()">Excel</button>
  </div>
</div>

@if (data().truncated) {
  <c-alert color="warning" class="small">Este artículo tiene más de {{ maxMoves }} movimientos: se muestran los más recientes y los saldos de existencia y costo no incluyen el principio del historial.</c-alert>
}

<c-card class="border-0 shadow-sm">
  <c-card-body class="p-0">
    <div class="d-flex flex-wrap gap-2 align-items-end p-3 border-bottom">
      <div>
        <label cLabel class="small mb-0">Bodega</label>
        <select cSelect sizing="sm" [ngModel]="warehouse()" (ngModelChange)="setFilter('warehouse', $event)">
          <option value="">Todas las bodegas</option>
          @for (w of warehouses(); track w.code) { <option [value]="w.code">{{ w.name }}</option> }
        </select>
      </div>
      <div>
        <label cLabel class="small mb-0">Desde</label>
        <input cFormControl sizing="sm" type="date" [ngModel]="from()" (ngModelChange)="setFilter('from', $event)">
      </div>
      <div>
        <label cLabel class="small mb-0">Hasta</label>
        <input cFormControl sizing="sm" type="date" [ngModel]="to()" (ngModelChange)="setFilter('to', $event)">
      </div>
    </div>

    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (error()) {
      <c-alert color="danger" class="m-3 small">{{ error() }}</c-alert>
    } @else if (!rows().length) {
      <div class="text-center py-4 small text-muted">Sin movimientos con estos filtros</div>
    } @else {
      <div class="table-responsive">
        <table cTable small hover class="mb-0" style="font-size:.82rem">
          <thead class="table-light"><tr>
            <th>Fecha</th><th>Detalle</th><th>Proveedor / Cliente</th><th>Tipo</th>
            <th class="text-end">Entrada</th><th class="text-end">Salida</th><th class="text-end">Precio</th>
            <th class="text-end">Existencia</th><th class="text-end">Costo unit.</th><th class="text-end">Total</th>
          </tr></thead>
          <tbody>
            @for (l of pageRows(); track l.move.id) {
              <tr>
                <td class="text-nowrap">{{ date(l) }}</td>
                <td>
                  <div>{{ detail(l) }}</div>
                  @if (l.move.warehouseName || l.move.warehouseCode) {
                    <div class="text-muted" style="font-size:.72rem">{{ l.move.warehouseName || l.move.warehouseCode }}</div>
                  }
                </td>
                <td class="text-muted">{{ party(l) }}</td>
                <td>{{ typeLabel(l) }}</td>
                <td class="text-end text-success">{{ l.qtyIn ? qty(l.qtyIn) : '' }}</td>
                <td class="text-end text-danger">{{ l.qtyOut ? qty(l.qtyOut) : '' }}</td>
                <td class="text-end">{{ l.price | number:'1.2-4' }}</td>
                <td class="text-end fw-semibold">{{ qty(l.balanceQty) }}</td>
                <td class="text-end">{{ l.balanceUnitCost | number:'1.2-4' }}</td>
                <td class="text-end">{{ l.balanceTotal | number:'1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      <div class="d-flex align-items-center px-3 py-2 border-top small text-muted">
        <span>{{ rows().length }} movimientos · página {{ page() + 1 }} de {{ pages() }}</span>
        <div class="ms-auto d-flex gap-1">
          <button cButton color="primary" variant="ghost" size="sm" [disabled]="page() === 0" (click)="goTo(page() - 1)">‹ Anteriores</button>
          <button cButton color="primary" variant="ghost" size="sm" [disabled]="page() >= pages() - 1" (click)="goTo(page() + 1)">Siguientes ›</button>
        </div>
      </div>
    }
  </c-card-body>
</c-card>
  `,
})
export class ProductKardexComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private kardex = inject(KardexService);
  private stock = inject(ProductStockService);
  private notifications = inject(NotificationService);

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  readonly maxMoves = KARDEX_MAX_MOVES;

  sku = signal('');
  name = signal('');
  loading = signal(true);
  exporting = signal(false);
  error = signal('');
  data = signal<KardexData>({ moves: [], truncated: false });
  warehouses = signal<WarehouseRef[]>([]);
  docs = signal(new Map<string, KardexDocInfo>());
  warehouse = signal(this.route.snapshot.queryParamMap.get('warehouse') ?? '');
  from = signal('');
  to = signal('');
  page = signal(0);

  /** Todas las filas con los filtros: el saldo se calcula con todo el historial. */
  readonly rows = computed<KardexLine[]>(() => {
    const all = buildKardex(this.data().moves, this.warehouse());
    const from = this.from(), to = this.to();
    if (!from && !to) return all;
    return all.filter(l => {
      const d = l.move.date;
      if (!d) return false;
      const day = isoDay(d);
      return (!from || day >= from) && (!to || day <= to);
    });
  });
  readonly pages = computed(() => Math.max(1, Math.ceil(this.rows().length / PAGE)));
  readonly pageRows = computed(() => this.rows().slice(this.page() * PAGE, (this.page() + 1) * PAGE));

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [data, whs, product] = await Promise.all([
        this.kardex.load(this.id), this.stock.loadWarehouses(), this.stock.loadProduct(this.id),
      ]);
      this.sku.set(String(product['sku'] ?? ''));
      this.name.set(String(product['name'] ?? ''));
      this.data.set(data);
      this.warehouses.set(whs);
      this.page.set(this.pages() - 1);
      await this.resolvePage();
    } catch (e: any) {
      this.error.set('No se pudo leer el kardex: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  /** Proveedor/cliente y número solo de lo que se ve: en lote, no por fila. */
  private async resolvePage(lines?: KardexLine[]): Promise<void> {
    try {
      const known = new Set(this.docs().keys());
      const found = await this.kardex.resolveDocs((lines ?? this.pageRows()).map(l => l.move), known);
      if (found.size) this.docs.set(new Map([...this.docs(), ...found]));
    } catch { /* Sin el nombre del proveedor/cliente el kardex sigue siendo válido. */ }
  }

  setFilter(which: 'warehouse' | 'from' | 'to', value: string): void {
    this[which].set(value ?? '');
    this.page.set(this.pages() - 1);
    this.resolvePage();
  }

  goTo(p: number): void { this.page.set(p); this.resolvePage(); }

  async exportExcel(): Promise<void> {
    this.exporting.set(true);
    try {
      const lines = this.rows();
      await this.resolvePage(lines);
      const period = this.from() || this.to() ? `${this.from() || '…'} a ${this.to() || '…'}` : 'Todas las fechas';
      exportKardexExcel(`Kardex ${this.sku()} ${this.name()}`, period, lines, this.docs());
    } catch (e: any) {
      this.notifications.error('No se pudo exportar: ' + (e?.message ?? e));
    } finally {
      this.exporting.set(false);
    }
  }

  date(l: KardexLine): string { return kardexDate(l.move.date); }
  detail(l: KardexLine): string { return kardexDetail(l.move, this.docs().get(l.move.sourceDocId)); }
  party(l: KardexLine): string {
    const d = this.docs().get(l.move.sourceDocId);
    return d ? d.party : (l.move.sourceDocId ? '…' : '');
  }
  typeLabel(l: KardexLine): string { return kardexTypeLabel(l.move); }
  qty(v: number): string { return kardexQty(v); }
}

function isoDay(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
