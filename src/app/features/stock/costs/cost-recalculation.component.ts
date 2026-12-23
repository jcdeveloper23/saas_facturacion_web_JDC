import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { COST_JOB_STATUS_COLORS, CostRecalcJob, canCancelJob, jobDetail, jobScopeLabel, jobStatusLabel } from './cost-job.model';
import { CostJobsService } from './cost-jobs.service';
import { CostJobDetailDialogComponent } from './cost-job-detail-dialog.component';
import { CostJobNewDialogComponent, CostJobRequest } from './cost-job-new-dialog.component';
import { CostRecalcNowComponent } from './cost-recalc-now.component';

/**
 * Inventario › Recálculo de costos (como Migo y `cost_recalculation_screen.dart`):
 * lista de ejecuciones en segundo plano (`cost-recalc-jobs`) con Nuevo,
 * Cancelar y detalle. «Recalcular ahora» abre el recálculo inmediato anterior.
 */
@Component({
  selector: 'app-cost-recalculation',
  standalone: true,
  imports: [CommonModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule, IconModule,
    CostJobDetailDialogComponent, CostJobNewDialogComponent, CostRecalcNowComponent],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div class="me-auto">
    <h4 class="mb-0 fw-semibold">Recálculo de costos</h4>
    <p class="text-muted small mb-0">Recalcula en segundo plano el costo promedio de los artículos desde su kardex.</p>
  </div>
  @if (mode() === 'jobs') {
    <button cButton color="secondary" variant="outline" size="sm" [disabled]="loading()" (click)="reload()"><svg cIcon name="cilReload" class="me-1"></svg> Actualizar</button>
    <button cButton color="secondary" variant="outline" size="sm" (click)="mode.set('now')">Recalcular ahora</button>
    @if (access.canEditStock()) { <button cButton color="primary" size="sm" (click)="creating.set(true)"><svg cIcon name="cilPlus" class="me-1"></svg> Nuevo</button> }
  } @else {
    <button cButton color="secondary" variant="outline" size="sm" (click)="mode.set('jobs'); reload()"><svg cIcon name="cilArrowLeft" class="me-1"></svg> Volver a la lista</button>
  }
</div>

@if (mode() === 'now') {
  <app-cost-recalc-now></app-cost-recalc-now>
} @else {
  @if (!access.canEditStock()) { <c-alert color="info" class="small">Solo lectura: tu rol no tiene permiso para encargar ni cancelar recálculos (Inventario › Editar).</c-alert> }
  <c-card class="border-0 shadow-sm">
    <c-card-body class="p-0">
      @if (loading()) {
        <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
      } @else if (!jobs().length) {
        <div class="text-center py-4 small text-muted">Sin registros. Pulsa «Nuevo» para encargar un recálculo.</div>
      } @else {
        <table cTable small hover class="mb-0" style="font-size:.85rem">
          <thead class="table-light"><tr><th>Fecha creación</th><th>Fecha procesado</th><th>Usuario</th><th>Ámbito</th><th>Estado</th><th>Detalle</th><th></th></tr></thead>
          <tbody>
            @for (j of jobs(); track j.id) {
              <tr role="button" (click)="openDetail(j)">
                <td class="text-nowrap">{{ j.createdAt ? (j.createdAt | date:'dd/MM/yyyy HH:mm') : '—' }}</td>
                <td class="text-nowrap">{{ j.processedAt ? (j.processedAt | date:'dd/MM/yyyy HH:mm') : '—' }}</td>
                <td>{{ j.createdByName || j.createdBy }}</td>
                <td>{{ scope(j) }}</td>
                <td><c-badge [color]="color(j)">{{ status(j) }}</c-badge></td>
                <td class="small" [class.text-danger]="j.status === 'error'">{{ detail(j) }}</td>
                <td class="text-end" (click)="$event.stopPropagation()">
                  @if (access.canEditStock() && canCancel(j)) {
                    <button cButton color="danger" variant="ghost" size="sm" [disabled]="busy()" (click)="cancel(j)">Cancelar</button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      }
    </c-card-body>
  </c-card>
}

<app-cost-job-new-dialog [visible]="creating()" [busy]="busy()" (requested)="create($event)" (invalid)="notifications.error($event)" (closed)="creating.set(false)"></app-cost-job-new-dialog>
<app-cost-job-detail-dialog [job]="detailJob()" (closed)="detailJob.set(null)"></app-cost-job-detail-dialog>
  `,
})
export class CostRecalculationComponent implements OnInit {
  readonly access = inject(InventoryAccessService);
  readonly notifications = inject(NotificationService);
  private svc = inject(CostJobsService);

  mode = signal<'jobs' | 'now'>('jobs');
  jobs = signal<CostRecalcJob[]>([]);
  loading = signal(true);
  busy = signal(false);
  creating = signal(false);
  detailJob = signal<CostRecalcJob | null>(null);

  readonly scope = jobScopeLabel;
  readonly status = jobStatusLabel;
  readonly detail = jobDetail;
  readonly canCancel = canCancelJob;
  color(j: CostRecalcJob): string { return COST_JOB_STATUS_COLORS[j.status] ?? 'secondary'; }

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    try { this.jobs.set(await this.svc.load()); }
    catch (e: any) { this.notifications.error('No se pudo cargar la lista: ' + (e?.message ?? e)); }
    finally { this.loading.set(false); }
  }

  async create(req: CostJobRequest): Promise<void> {
    this.busy.set(true);
    try {
      await this.svc.create(req);
      this.creating.set(false);
      this.notifications.success('Recálculo encargado. Pulsa «Actualizar» para ver el avance.');
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo encargar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }

  async cancel(j: CostRecalcJob): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Cancelar recálculo', text: 'Los artículos ya procesados conservan su costo nuevo.',
      confirmText: 'Cancelar recálculo', cancelText: 'Volver', icon: 'warning', danger: true,
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.svc.cancel(j.id);
      this.notifications.success('Recálculo cancelado.');
      await this.reload();
    } catch (e: any) {
      this.notifications.error(e?.message ?? String(e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Relee la ejecución para ver sus resultados al día. */
  async openDetail(j: CostRecalcJob): Promise<void> {
    this.detailJob.set(j);
    try { const fresh = await this.svc.loadOne(j.id); if (fresh) this.detailJob.set(fresh); }
    catch { /* se queda con la de la lista */ }
  }
}
