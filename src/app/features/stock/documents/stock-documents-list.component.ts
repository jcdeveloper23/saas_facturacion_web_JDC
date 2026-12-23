import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { QueryDocumentSnapshot, DocumentData } from '@angular/fire/firestore';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { STOCK_DOC_TYPES, StockDocType, StockDocument, stockDocTypeFrom } from './stock-document.model';
import { StockDocumentsService } from './stock-documents.service';

/**
 * Inventario › Bajar stock / Ingreso de inventario / Toma física: la lista de
 * documentos de un tipo (el tipo viene en `data.docType` de la ruta).
 */
@Component({
  selector: 'app-stock-documents-list',
  standalone: true,
  imports: [CommonModule, RouterModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule, IconModule],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center justify-content-between py-2">
    <div>
      <span class="fw-semibold">{{ info.label }}</span>
      <div class="small text-muted">
        @if (isCount) { Cuenta un almacén, guarda y sigue después; al tomar acción las diferencias ajustan el stock. }
        @else { Documentos {{ info.prefix }}-: cada uno mueve el stock del almacén y deja su movimiento en el kardex; se corrigen anulando. }
      </div>
    </div>
    <div class="d-flex gap-2">
      <button cButton color="secondary" variant="outline" size="sm" [disabled]="loading()" (click)="refresh()">
        <svg cIcon name="cilReload" class="me-1"></svg> Actualizar
      </button>
      @if (access.canCreateStock()) {
        <button cButton color="primary" size="sm" (click)="router.navigate(['new'], { relativeTo: route })">
          <svg cIcon name="cilPlus" class="me-1"></svg> {{ isCount ? 'Nueva toma física' : 'Nuevo' }}
        </button>
      }
    </div>
  </c-card-header>
  @if (!access.canCreateStock()) {
    <c-alert color="info" class="m-3 mb-0 small">Solo lectura: tu rol no tiene permiso para crear documentos de inventario (Inventario › Crear). Tú ves la lista.</c-alert>
  }
  @if (unindexed()) {
    <c-alert color="warning" class="m-3 mb-0 small">Falta el índice de la lista: se muestran los últimos 200, sin paginar.</c-alert>
  }
  <c-card-body class="p-0">
    @if (loading() && !items().length) {
      <div class="text-center py-5"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!items().length) {
      <div class="text-center py-5 text-muted small">Todavía no hay documentos.</div>
    } @else {
      <div class="table-responsive">
        <table cTable hover small class="mb-0" style="font-size:.82rem">
          <thead class="table-light">
            <tr>
              <th>Número</th><th>Fecha</th><th>Almacén</th><th>{{ isCount ? 'Modo' : 'Motivo' }}</th>
              <th class="text-end">{{ isCount ? 'Ajustes' : 'Artículos' }}</th>
              <th class="text-end">{{ isCount ? 'Valor neto' : 'Valor' }}</th><th>Estado</th><th>Hecho por</th>
            </tr>
          </thead>
          <tbody>
            @for (d of items(); track d.id) {
              <tr role="button" [class.text-muted]="d.status === 'void'" (click)="open(d)">
                <td class="fw-semibold font-monospace">{{ d.number }}</td>
                <td class="text-nowrap">{{ d.date | date:'dd/MM/yyyy' }}</td>
                <td>{{ d.warehouseName || d.warehouseCode }}</td>
                <td>{{ isCount ? (d.quick ? 'Rápida' : 'Completa') : d.reason }}</td>
                <td class="text-end">{{ d.status === 'draft' ? '—' : d.lines.length }}</td>
                <td class="text-end" [class.text-danger]="d.totalCost < 0">
                  {{ d.status === 'draft' ? '—' : ('$ ' + (d.totalCost | number:'1.2-2')) }}
                </td>
                <td>
                  @if (d.status === 'void') { <c-badge color="danger">Anulado</c-badge> }
                  @else if (d.status === 'draft') { <c-badge color="warning">Borrador</c-badge> }
                  @else { <c-badge color="success">Aplicado</c-badge> }
                </td>
                <td class="text-muted">{{ d.createdByName }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (hasMore()) {
        <div class="text-center py-2 border-top">
          <button cButton color="secondary" variant="ghost" size="sm" [disabled]="loading()" (click)="load()">
            @if (loading()) { <c-spinner size="sm" class="me-1"></c-spinner> } Cargar más
          </button>
        </div>
      }
    }
  </c-card-body>
</c-card>
  `,
})
export class StockDocumentsListComponent implements OnInit {
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  readonly access = inject(InventoryAccessService);
  private svc = inject(StockDocumentsService);
  private notifications = inject(NotificationService);

  readonly type: StockDocType = stockDocTypeFrom(this.route.snapshot.data['docType']);
  readonly info = STOCK_DOC_TYPES[this.type];
  readonly isCount = this.type === 'physicalCount';

  items = signal<StockDocument[]>([]);
  loading = signal(false);
  hasMore = signal(false);
  unindexed = signal(false);
  private cursor: QueryDocumentSnapshot<DocumentData> | null = null;

  ngOnInit(): void { this.load(); }

  refresh(): void {
    this.items.set([]);
    this.cursor = null;
    this.load();
  }

  /** Una toma en borrador se sigue contando; el resto abre la ficha. */
  open(d: StockDocument): void {
    if (this.isCount && d.status === 'draft' && this.access.canCreateStock()) {
      this.router.navigate([d.id, 'edit'], { relativeTo: this.route });
    } else {
      this.router.navigate([d.id], { relativeTo: this.route });
    }
  }

  async load(): Promise<void> {
    this.loading.set(true);
    try {
      const page = await this.svc.page(this.type, this.cursor);
      this.items.update(list => [...list, ...page.items]);
      this.cursor = page.cursor;
      this.hasMore.set(page.hasMore);
      this.unindexed.set(page.unindexed);
    } catch (e: any) {
      this.notifications.error('No se pudieron cargar los documentos: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }
}
