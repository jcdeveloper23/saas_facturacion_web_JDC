import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlertModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { ItemPickerComponent } from '../shared/item-picker.component';
import { formatQty } from '../shared/inventory-math';
import { StockItem } from '../documents/stock-document.model';
import { StockDocumentsService } from '../documents/stock-documents.service';
import { CostRow, canApplyCost, costDifference } from './cost-rebuild';
import { CostRecalcService } from './cost-recalc.service';

/**
 * Recálculo inmediato (opción secundaria de Recálculo de costos, como
 * `cost_recalc_now_screen.dart`). Por artículos elegidos (hasta 20 por
 * tanda: cada uno lee su kardex entero), reconstruye el costo promedio
 * ponderado desde `stock-movements` y lo compara con el guardado. Solo el
 * administrador aplica.
 */
@Component({
  selector: 'app-cost-recalc-now',
  standalone: true,
  imports: [CommonModule, FormsModule, AlertModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule, IconModule, ItemPickerComponent],
  template: `
<div class="mb-3">
  <p class="text-muted small mb-0">Recálculo inmediato en el navegador: reconstruye el costo promedio ponderado de cada artículo desde su kardex y lo compara con el guardado.</p>
</div>
@if (!access.isAdmin()) { <c-alert color="info" class="small">Solo el administrador puede aplicar el recálculo: tú puedes calcular y comparar.</c-alert> }
<c-card class="border-0 shadow-sm">
  <c-card-header class="py-2 d-flex flex-wrap gap-2 align-items-center">
    <div style="min-width:320px" class="flex-grow-1">
      <app-item-picker [items]="items()" [excludeIds]="rowIds()" [disabled]="rows().length >= max" (picked)="add($event)"></app-item-picker>
    </div>
    <button cButton color="primary" variant="outline" size="sm" [disabled]="computing() || !pending()" (click)="compute()">
      @if (computing()) { <c-spinner size="sm" class="me-1"></c-spinner> } Calcular
    </button>
    <c-form-check class="small"><input cFormCheckInput type="checkbox" id="withCost" [(ngModel)]="withCostPrice"><label cFormCheckLabel for="withCost">Actualizar también el costo de compra (última entrada)</label></c-form-check>
    <button cButton color="primary" size="sm" [disabled]="!access.isAdmin() || !applicable() || applying()" (click)="apply()">
      @if (applying()) { <c-spinner size="sm" class="me-1"></c-spinner> } Aplicar {{ applicable() }}
    </button>
  </c-card-header>
  <c-card-body class="p-0">
    @if (!rows().length) {
      <div class="text-center py-4 small text-muted">Agrega artículos (hasta {{ max }} por tanda) y pulsa «Calcular».</div>
    } @else {
      <div class="table-responsive">
        <table cTable small class="mb-0" style="font-size:.82rem">
          <thead class="table-light">
            <tr><th>Artículo</th><th class="text-end">Promedio actual</th><th class="text-end">Recalculado</th><th class="text-end">Diferencia</th>
                <th class="text-end">Últ. costo entrada</th><th class="text-end">Movs.</th><th class="text-end">Stock kardex / actual</th><th></th></tr>
          </thead>
          <tbody>
            @for (r of rows(); track r.productId; let i = $index) {
              <tr>
                <td><span class="font-monospace text-muted me-1">{{ r.sku }}</span>{{ r.name }}
                  @if (r.error) { <div class="text-danger small">{{ r.error }}</div> }
                  @if (r.truncated) { <div class="text-warning small">Más de {{ maxMoves }} movimientos: no se puede aplicar.</div> }
                  @if (r.result && !r.result.costedEntries) { <div class="text-muted small">Sin entradas con costo.</div> }
                </td>
                <td class="text-end">{{ r.result ? ('$ ' + (r.currentAverage | number:'1.2-4')) : '' }}</td>
                <td class="text-end fw-semibold">{{ r.result ? ('$ ' + (r.result.averageCost | number:'1.2-4')) : '—' }}</td>
                <td class="text-end" [class.text-danger]="diff(r) < 0" [class.text-success]="diff(r) > 0">{{ r.result ? (diff(r) | number:'1.2-4') : '' }}</td>
                <td class="text-end">{{ r.result ? ('$ ' + (r.result.lastEntryCost | number:'1.2-4')) : '' }}</td>
                <td class="text-end">{{ r.result?.moves ?? '' }}</td>
                <td class="text-end">{{ r.result ? fmt(r.result.qty) + ' / ' + fmt(r.currentQty) : '' }}</td>
                <td class="text-end"><button cButton color="danger" variant="ghost" size="sm" (click)="remove(i)"><svg cIcon name="cilTrash"></svg></button></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  </c-card-body>
</c-card>
  `,
})
export class CostRecalcNowComponent implements OnInit {
  readonly access = inject(InventoryAccessService);
  private svc = inject(CostRecalcService);
  private docs = inject(StockDocumentsService);
  private notifications = inject(NotificationService);

  readonly max = 20;
  readonly maxMoves = CostRecalcService.MAX_MOVES;
  readonly fmt = formatQty;

  items = signal<StockItem[]>([]);
  rows = signal<CostRow[]>([]);
  computing = signal(false);
  applying = signal(false);
  withCostPrice = false;

  rowIds = computed(() => this.rows().map(r => r.productId));
  pending = computed(() => this.rows().some(r => !r.result && !r.error));
  applicable(): number { return this.rows().filter(r => canApplyCost(r, this.withCostPrice)).length; }
  diff(r: CostRow): number { return costDifference(r); }

  async ngOnInit(): Promise<void> {
    try { this.items.set(await this.docs.trackedItems()); }
    catch (e: any) { this.notifications.error('No se pudieron cargar los artículos: ' + (e?.message ?? e)); }
  }

  add(it: StockItem): void {
    if (this.rows().length >= this.max) return;
    this.rows.update(rs => [...rs, {
      productId: it.id, sku: it.sku, name: it.name, currentAverage: 0, currentCostPrice: 0, currentQty: 0,
      result: null, truncated: false, error: null,
    }]);
  }

  remove(i: number): void { this.rows.update(rs => rs.filter((_, j) => j !== i)); }

  async compute(): Promise<void> {
    this.computing.set(true);
    const out: CostRow[] = [];
    for (const r of this.rows()) {
      if (r.result) { out.push(r); continue; }
      try { out.push(await this.svc.compute(r.productId)); }
      catch (e: any) { out.push({ ...r, error: String(e?.message ?? e) }); }
    }
    this.rows.set(out);
    this.computing.set(false);
  }

  async apply(): Promise<void> {
    const n = this.applicable();
    const ok = await this.notifications.confirm({
      title: 'Aplicar costos',
      text: `Se escribe el costo promedio recalculado en ${n} artículo(s)${this.withCostPrice ? ' y su costo de compra' : ''}.`,
      confirmText: 'Aplicar', cancelText: 'Cancelar',
    });
    if (!ok) return;
    this.applying.set(true);
    try {
      const done = await this.svc.apply(this.rows(), this.withCostPrice);
      this.notifications.success(`${done} costo(s) actualizado(s).`);
      this.rows.set([]);
    } catch (e: any) {
      this.notifications.error('No se pudieron aplicar los costos: ' + (e?.message ?? e));
    } finally {
      this.applying.set(false);
    }
  }
}
