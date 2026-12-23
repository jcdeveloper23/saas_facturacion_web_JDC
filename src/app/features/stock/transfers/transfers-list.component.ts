import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { DocumentData, QueryDocumentSnapshot } from '@angular/fire/firestore';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { formatQty } from '../shared/inventory-math';
import { StockTransferDoc, TRANSFER_STATUS_COLORS, TRANSFER_STATUS_LABELS, TransferStatus, totalQty } from './stock-transfer.model';
import { TransfersService } from './transfers.service';
import { TransferImportComponent } from './transfer-import.component';

/** Inventario › Traspasos entre bodegas: los traspasos, el más reciente primero, de 30 en 30. */
@Component({
  selector: 'app-transfers-list',
  standalone: true,
  imports: [CommonModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule, IconModule, TransferImportComponent],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center justify-content-between py-2 gap-2 flex-wrap">
    <div>
      <span class="fw-semibold">Traspasos entre bodegas</span>
      <div class="small text-muted">Pasan mercadería de un almacén a otro. Al aplicarlos sale del origen y entra en el destino; no llevan asiento.</div>
    </div>
    <div class="d-flex gap-2">
      <button cButton color="secondary" variant="outline" size="sm" (click)="router.navigate(['/stock/waybills'])">
        <svg cIcon name="cilTruck" class="me-1"></svg> Guías de remisión
      </button>
      @if (access.canCreateStock()) {
        <button cButton color="secondary" variant="outline" size="sm" (click)="importOpen.set(true)">
          <svg cIcon name="cilSpreadsheet" class="me-1"></svg> Importar
        </button>
        <button cButton color="primary" size="sm" (click)="router.navigate(['new'], { relativeTo: route })">
          <svg cIcon name="cilPlus" class="me-1"></svg> Nuevo traspaso
        </button>
      }
    </div>
  </c-card-header>
  @if (!access.canCreateStock()) {
    <c-alert color="info" class="m-3 mb-0 small">Solo lectura: tu rol no tiene permiso para crear traspasos (Inventario › Crear). Tú ves la lista.</c-alert>
  }
  <div class="px-3 py-2 d-flex gap-2 flex-wrap border-bottom">
    <button cButton size="sm" [color]="status() === '' ? 'primary' : 'light'" (click)="status.set('')">Todos ({{ items().length }})</button>
    @for (s of statuses; track s) {
      <button cButton size="sm" [color]="status() === s ? 'primary' : 'light'" (click)="status.set(s)">{{ labels[s] }} ({{ count(s) }})</button>
    }
  </div>
  <c-card-body class="p-0">
    @if (loading() && !items().length) {
      <div class="text-center py-5"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!rows().length) {
      <div class="text-center py-5 text-muted small">No hay traspasos.</div>
    } @else {
      <div class="table-responsive">
        <table cTable hover small class="mb-0" style="font-size:.82rem">
          <thead class="table-light">
            <tr><th>Número</th><th>Fecha</th><th>Origen</th><th>Destino</th><th class="text-end">Artículos</th><th class="text-end">Unidades</th><th>Guía</th><th class="text-center">Estado</th><th>Creado por</th></tr>
          </thead>
          <tbody>
            @for (t of rows(); track t.id) {
              <tr role="button" (click)="router.navigate([t.id], { relativeTo: route })">
                <td class="fw-semibold font-monospace">{{ t.number }}</td>
                <td class="text-nowrap">{{ t.date | date:'dd/MM/yyyy' }}</td>
                <td>{{ t.originName || t.originCode }}</td>
                <td>{{ t.destinationName || t.destinationCode }}</td>
                <td class="text-end">{{ t.lines.length }}</td>
                <td class="text-end">{{ qty(t) }}</td>
                <td>@if (t.waybillId) { <svg cIcon name="cilTruck" size="sm" class="text-success"></svg> }</td>
                <td class="text-center"><c-badge [color]="colors[t.status]">{{ labels[t.status] }}</c-badge></td>
                <td class="text-muted">{{ t.createdByName }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
    @if (hasMore()) {
      <div class="text-center py-2 border-top">
        <button cButton color="secondary" variant="ghost" size="sm" [disabled]="loading()" (click)="load()">
          @if (loading()) { <c-spinner size="sm" class="me-1"></c-spinner> } Cargar más
        </button>
      </div>
    }
  </c-card-body>
</c-card>
<app-transfer-import [visible]="importOpen()" (closed)="importOpen.set(false)" (imported)="reload()"></app-transfer-import>
  `,
})
export class TransfersListComponent implements OnInit {
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  readonly access = inject(InventoryAccessService);
  private svc = inject(TransfersService);
  private notifications = inject(NotificationService);

  readonly labels = TRANSFER_STATUS_LABELS;
  readonly colors = TRANSFER_STATUS_COLORS;
  readonly statuses = Object.keys(TRANSFER_STATUS_LABELS) as TransferStatus[];

  items = signal<StockTransferDoc[]>([]);
  loading = signal(false);
  hasMore = signal(false);
  status = signal<TransferStatus | ''>('');
  importOpen = signal(false);
  private cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  rows = computed(() => this.items().filter(t => !this.status() || t.status === this.status()));
  count(s: TransferStatus): number { return this.items().filter(t => t.status === s).length; }
  qty(t: StockTransferDoc): string { return formatQty(totalQty(t)); }

  ngOnInit(): void { this.load(); }

  reload(): void {
    this.items.set([]);
    this.cursor = null;
    this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const page = await this.svc.page(this.cursor);
      this.items.update(list => [...list, ...page.items]);
      this.cursor = page.cursor;
      this.hasMore.set(page.hasMore);
    } catch (e: any) {
      this.notifications.error('No se pudieron cargar los traspasos: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }
}
