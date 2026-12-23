import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { BadgeModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { matchesQuery } from '../shared/inventory-math';
import { toDateOrNull } from './waybill.model';
import { WAYBILL_GROUP_LABELS, WaybillGroup, recipientsLabel, waybillBadge, waybillGroup } from './waybill-status';
import { WaybillRow, WaybillsService } from './waybills.service';

/** Inventario › Guía de remisión: las guías del año, con contadores por estado. */
@Component({
  selector: 'app-waybills-list',
  standalone: true,
  imports: [CommonModule, FormsModule, BadgeModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule, IconModule],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center justify-content-between py-2">
    <div>
      <span class="fw-semibold">Guías de remisión</span>
      <div class="small text-muted">Amparan el traslado de mercadería. No llevan precios ni mueven stock.</div>
    </div>
    <div class="d-flex gap-2">
      <button cButton color="secondary" variant="outline" size="sm" (click)="router.navigate(['/stock/transfers'])"><svg cIcon name="cilTransfer" class="me-1"></svg> Traspasos entre bodegas</button>
      @if (access.canManageWaybills()) {
        <button cButton color="primary" size="sm" (click)="router.navigate(['new'], { relativeTo: route })"><svg cIcon name="cilPlus" class="me-1"></svg> Nueva guía</button>
      }
    </div>
  </c-card-header>
  <div class="px-3 pt-2 pb-2 d-flex gap-2 flex-wrap align-items-center border-bottom">
    <select class="form-select form-select-sm" style="width:100px" [ngModel]="year()" (ngModelChange)="year.set(+$event); load()">
      @for (y of years; track y) { <option [value]="y">{{ y }}</option> }
    </select>
    <button cButton size="sm" [color]="group() === '' ? 'primary' : 'light'" (click)="group.set('')">Todas ({{ all().length }})</button>
    @for (g of groups; track g) {
      @if (count(g)) {
        <button cButton size="sm" [color]="group() === g ? 'primary' : 'light'" (click)="group.set(g)">{{ labels[g] }} ({{ count(g) }})</button>
      }
    }
    <input class="form-control form-control-sm ms-auto" style="width:220px" placeholder="Buscar número, destinatario o placa" [ngModel]="query()" (ngModelChange)="query.set($event)">
  </div>
  <c-card-body class="p-0">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!rows().length) {
      <div class="text-center py-5 small text-muted">No hay guías de remisión.</div>
    } @else {
      <div class="table-responsive">
        <table cTable small hover class="mb-0" style="font-size:.82rem">
          <thead class="table-light">
            <tr><th>Número</th><th>Fecha</th><th>Destinatarios</th><th>Transportista</th><th>Placa</th><th>Traslado</th><th class="text-end">Artículos</th><th class="text-center">Estado</th></tr>
          </thead>
          <tbody>
            @for (w of rows(); track w.id) {
              <tr role="button" (click)="router.navigate([w.id], { relativeTo: route })">
                <td class="fw-semibold font-monospace">{{ w.data.fullNumber || 'Borrador' }}</td>
                <td class="text-nowrap">{{ date(w.data.date) | date:'dd/MM/yyyy' }}</td>
                <td>{{ names(w) }}</td>
                <td>{{ w.data.razonSocialTransportista }}</td>
                <td class="font-monospace">{{ w.data.placa }}</td>
                <td class="text-nowrap">{{ date(w.data.fechaIniTransporte) | date:'dd/MM' }} – {{ date(w.data.fechaFinTransporte) | date:'dd/MM/yyyy' }}</td>
                <td class="text-end">{{ w.data.itemCount ?? 0 }}</td>
                <td class="text-center"><c-badge [color]="badge(w).color">{{ badge(w).label }}</c-badge></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
      @if (all().length >= max) { <div class="small text-muted text-center py-2 border-top">Se muestran las primeras {{ max }} guías del año.</div> }
    }
  </c-card-body>
</c-card>
  `,
})
export class WaybillsListComponent implements OnInit {
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  readonly access = inject(InventoryAccessService);
  private svc = inject(WaybillsService);
  private notifications = inject(NotificationService);

  readonly max = 100;
  readonly labels = WAYBILL_GROUP_LABELS;
  readonly groups = Object.keys(WAYBILL_GROUP_LABELS) as WaybillGroup[];
  readonly years = Array.from({ length: 5 }, (_, i) => new Date().getFullYear() - i);

  all = signal<WaybillRow[]>([]);
  loading = signal(true);
  year = signal(new Date().getFullYear());
  group = signal<WaybillGroup | ''>('');
  query = signal('');

  rows = computed(() => this.all().filter(w =>
    (!this.group() || waybillGroup(w.data) === this.group()) &&
    matchesQuery(this.query(), w.data.fullNumber, recipientsLabel(w.data), (w.data.recipientNames ?? []).join(' '), w.data.placa)));

  count(g: WaybillGroup): number { return this.all().filter(w => waybillGroup(w.data) === g).length; }
  badge(w: WaybillRow) { return waybillBadge(w.data); }
  names(w: WaybillRow): string { return recipientsLabel(w.data); }
  date(v: unknown): Date | null { return toDateOrNull(v); }

  ngOnInit(): void { this.load(); }

  async load(): Promise<void> {
    this.loading.set(true);
    try { this.all.set(await this.svc.listYear(this.year(), this.max)); }
    catch (e: any) { this.notifications.error('No se pudieron cargar las guías: ' + (e?.message ?? e)); }
    finally { this.loading.set(false); }
  }
}
