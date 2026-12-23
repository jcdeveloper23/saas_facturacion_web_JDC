import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BadgeModule, ButtonModule, ModalModule, TableModule } from '@coreui/angular';

import { COST_JOB_STATUS_COLORS, CostRecalcJob, jobDetail, jobScopeLabel, jobStatusLabel } from './cost-job.model';

/** Detalle de una ejecución: ámbito, estado, avance y el costo antes/después por artículo. */
@Component({
  selector: 'app-cost-job-detail-dialog',
  standalone: true,
  imports: [CommonModule, BadgeModule, ButtonModule, ModalModule, TableModule],
  template: `
<c-modal [visible]="!!job()" (visibleChange)="!$event && closed.emit()" size="lg" scrollable>
  <c-modal-header><h5 cModalTitle>Recálculo de costos</h5></c-modal-header>
  @if (job(); as j) {
    <c-modal-body>
      <div class="small mb-3">
        <div><strong>Ámbito:</strong> {{ scope() }}</div>
        <div><strong>Estado:</strong> <c-badge [color]="color()">{{ status() }}</c-badge></div>
        <div><strong>Creado:</strong> {{ j.createdAt | date:'dd/MM/yyyy HH:mm' }} · {{ j.createdByName || j.createdBy }}</div>
        @if (j.processedAt) { <div><strong>Procesado:</strong> {{ j.processedAt | date:'dd/MM/yyyy HH:mm' }}</div> }
        <div><strong>Detalle:</strong> {{ detail() }}</div>
      </div>
      @if (j.results.length) {
        <table cTable small class="mb-0" style="font-size:.82rem">
          <thead class="table-light"><tr><th>Artículo</th><th class="text-end">Antes</th><th class="text-end">Después</th><th class="text-end">Diferencia</th></tr></thead>
          <tbody>
            @for (r of j.results; track r.productId) {
              <tr>
                <td><span class="font-monospace text-muted me-1">{{ r.sku }}</span>{{ r.name }}</td>
                <td class="text-end">$ {{ r.before | number:'1.2-4' }}</td>
                <td class="text-end fw-semibold">$ {{ r.after | number:'1.2-4' }}</td>
                <td class="text-end" [class.text-danger]="r.after < r.before" [class.text-success]="r.after > r.before">{{ r.after - r.before | number:'1.2-4' }}</td>
              </tr>
            }
          </tbody>
        </table>
        @if (j.changed != null && j.changed > j.results.length) { <div class="small text-muted mt-1">Se muestran {{ j.results.length }} de {{ j.changed }} cambios.</div> }
      } @else {
        <div class="small text-muted">Sin resultados por artículo.</div>
      }
    </c-modal-body>
  }
  <c-modal-footer><button cButton color="light" (click)="closed.emit()">Cerrar</button></c-modal-footer>
</c-modal>
  `,
})
export class CostJobDetailDialogComponent {
  readonly job = input<CostRecalcJob | null>(null);
  readonly closed = output<void>();

  readonly scope = computed(() => (this.job() ? jobScopeLabel(this.job()!) : ''));
  readonly status = computed(() => (this.job() ? jobStatusLabel(this.job()!) : ''));
  readonly color = computed(() => COST_JOB_STATUS_COLORS[this.job()?.status ?? ''] ?? 'secondary');
  readonly detail = computed(() => (this.job() ? jobDetail(this.job()!) : ''));
}
