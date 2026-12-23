import { Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { AlertModule, ButtonModule, ModalModule, SpinnerModule, TableModule } from '@coreui/angular';

import { priceListLabel } from '../../products/models/price-list';
import { PriceChangeService } from './price-change.service';
import { PriceChangeLog } from './price-change-log';

/**
 * «Cambios anteriores»: los últimos 50 cambios masivos y su detalle. Solo se
 * ven: no se modifican ni se anulan (como Migo). Réplica de Conectate
 * `price_change_history.dart`.
 */
@Component({
  selector: 'app-price-change-history',
  standalone: true,
  imports: [DatePipe, DecimalPipe, AlertModule, ButtonModule, ModalModule, SpinnerModule, TableModule],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && closed.emit()" size="xl" scrollable>
  <c-modal-header>
    <h5 cModalTitle>{{ detail() ? 'Detalle del cambio' : 'Cambios de precios anteriores' }}</h5>
    <button cButtonClose (click)="closed.emit()"></button>
  </c-modal-header>
  <c-modal-body>
    @if (error()) {
      <c-alert color="danger" class="small mb-0">{{ error() }}</c-alert>
    } @else if (loading()) {
      <div class="text-center py-4"><c-spinner size="sm"></c-spinner></div>
    } @else if (detail(); as l) {
      <div class="small fw-semibold mb-1">{{ l.createdAt | date:'dd/MM/yyyy HH:mm' }} · {{ l.summary }}</div>
      @if (l.truncated) {
        <div class="small text-muted mb-2">Se cambiaron {{ l.count }} artículos; el registro guarda los primeros {{ l.items.length }}.</div>
      }
      @for (i of l.items; track $index) {
        <div class="py-1 border-bottom">
          <div class="small fw-medium">{{ i.sku }} · {{ i.name }}</div>
          <div class="small text-muted">
            @if (i.cost > 0) { Costo $ {{ i.cost | number:'1.2-4' }} · }
            @for (c of i.changes; track c[0]; let last = $last) {
              {{ label(c[0]) }}: $ {{ c[1] | number:'1.2-2' }} → $ {{ c[2] | number:'1.2-2' }}{{ last ? '' : ' · ' }}
            }
          </div>
        </div>
      }
    } @else if (!logs().length) {
      <div class="small text-muted">Todavía no hay cambios masivos de precios.</div>
    } @else {
      <div class="small text-muted mb-2">Los últimos 50 cambios masivos. Solo se pueden ver.</div>
      <table cTable small hover class="mb-0" style="font-size:.82rem">
        <thead class="table-light">
          <tr><th>Fecha</th><th>Cambio</th><th>Listas</th><th class="text-end">Artículos</th><th>Usuario</th></tr>
        </thead>
        <tbody>
          @for (l of logs(); track l.id) {
            <tr role="button" (click)="detail.set(l)">
              <td class="text-nowrap">{{ l.createdAt | date:'dd/MM/yyyy' }}</td>
              <td>{{ l.summary }}</td>
              <td>{{ l.lists.join(', ') }}</td>
              <td class="text-end">{{ l.count }}</td>
              <td>{{ l.createdByName || '—' }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </c-modal-body>
  <c-modal-footer>
    @if (detail()) { <button cButton color="secondary" variant="outline" size="sm" (click)="detail.set(null)">Volver</button> }
    <button cButton color="secondary" size="sm" (click)="closed.emit()">Cerrar</button>
  </c-modal-footer>
</c-modal>
  `,
})
export class PriceChangeHistoryComponent {
  private svc = inject(PriceChangeService);

  visible = input(false);
  closed = output<void>();

  readonly label = priceListLabel;
  logs = signal<PriceChangeLog[]>([]);
  detail = signal<PriceChangeLog | null>(null);
  loading = signal(false);
  error = signal('');

  constructor() {
    effect(() => { if (this.visible()) untracked(() => void this.load()); });
  }

  private async load(): Promise<void> {
    this.detail.set(null);
    this.error.set('');
    this.loading.set(true);
    try {
      this.logs.set(await this.svc.history());
    } catch (e: any) {
      this.error.set('No se pudieron cargar los cambios: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }
}
