import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { matchesQuery } from '../shared/inventory-math';
import { FamilyOption, StockDocumentsService } from '../documents/stock-documents.service';
import { ManufacturerOption, PriceChangeService } from './price-change.service';
import {
  DEFAULT_PRICE_RULE, PRICE_BASE_LABELS, PRICE_DIRECTION_LABELS, PricePreviewRow, PriceRule, PricingItem,
  isPercent, previewRow, rowChanges, rowSkipped, ruleProblem, sortedLists
} from './price-rule';
import { PriceRuleCardComponent } from './price-rule-card.component';
import { PricePreviewTableComponent } from './price-preview-table.component';
import { PriceChangeHistoryComponent } from './price-change-history.component';

/**
 * Inventario › Cambio masivo de precios (como Migo, 2026-12-23): filtro por
 * categoría, qué listas (1-4) afecta, tipo de incremento, por valor o %, sobre
 * el P.V.P. o el precio por método. «Generar» llena la tabla; al aplicar se
 * escriben `prices` y `salePrice` y queda el registro en `price-changes`
 * (solo se ve, en «Cambios anteriores»). Sin modificar ni anular.
 */
@Component({
  selector: 'app-bulk-price-change',
  standalone: true,
  imports: [FormsModule, AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule,
    PriceRuleCardComponent, PricePreviewTableComponent, PriceChangeHistoryComponent],
  template: `
<div class="d-flex align-items-start mb-3">
  <div>
    <h4 class="mb-0 fw-semibold">Cambio masivo de precios</h4>
    <p class="text-muted small mb-0">Sube o baja las listas de precios de varios artículos a la vez.</p>
  </div>
  <button cButton color="secondary" variant="outline" size="sm" class="ms-auto" (click)="showHistory.set(true)">Cambios anteriores</button>
</div>
@if (!access.canEditProducts()) {
  <c-alert color="warning" class="small">Tu rol no puede editar artículos: puedes generar la tabla, pero no aplicarla.</c-alert>
}
<c-row class="g-3">
  <c-col lg="5">
    <c-card class="border-0 shadow-sm h-100"><c-card-body>
      <h6 class="small fw-semibold text-uppercase text-muted">1. Artículos</h6>
      <c-row class="g-2">
        <c-col md="6">
          <label cLabel class="small">Categoría</label>
          <select cSelect sizing="sm" [ngModel]="familyId()" (ngModelChange)="familyId.set($event); reset()">
            <option value="">Todas</option>
            @for (f of families(); track f.id) { <option [value]="f.id">{{ f.code ? f.code + ' · ' : '' }}{{ f.name }}</option> }
          </select>
        </c-col>
        <c-col md="6">
          <label cLabel class="small">Fabricante</label>
          <select cSelect sizing="sm" [ngModel]="manufacturerId()" (ngModelChange)="manufacturerId.set($event); reset()">
            <option value="">Todos</option>
            @for (m of manufacturers(); track m.id) { <option [value]="m.id">{{ m.code ? m.code + ' · ' : '' }}{{ m.name }}</option> }
          </select>
        </c-col>
        <c-col md="8">
          <label cLabel class="small">Buscar</label>
          <input cFormControl sizing="sm" placeholder="Código o nombre…" [ngModel]="query()" (ngModelChange)="query.set($event)">
        </c-col>
        <c-col md="4" class="d-flex align-items-end">
          <c-form-check>
            <input cFormCheckInput type="checkbox" id="onlyActive" [ngModel]="onlyActive()" (ngModelChange)="onlyActive.set($event); reset()">
            <label cFormCheckLabel for="onlyActive" class="small">Solo activos</label>
          </c-form-check>
        </c-col>
      </c-row>
    </c-card-body></c-card>
  </c-col>
  <c-col lg="7">
    <app-price-rule-card [rule]="rule()" (ruleChange)="rule.set($event)"></app-price-rule-card>
  </c-col>
</c-row>

<c-card class="border-0 shadow-sm mt-3">
  <c-card-header class="d-flex align-items-center gap-2 py-2">
    <span class="small fw-semibold text-uppercase text-muted">3. Detalle</span>
    <button cButton color="primary" [variant]="items() === null ? undefined : 'outline'" size="sm" class="ms-auto"
            [disabled]="loading()" (click)="generate()">
      @if (loading()) { <c-spinner size="sm" class="me-1"></c-spinner> } Generar
    </button>
    @if (access.canEditProducts() && items() !== null) {
      <button cButton color="primary" size="sm" [disabled]="!changes() || applying()" (click)="apply()">
        @if (applying()) { <c-spinner size="sm" class="me-1"></c-spinner> {{ progress() }}/{{ changes() }} } @else { Aplicar a {{ changes() }} }
      </button>
    }
  </c-card-header>
  <c-card-body [class.p-0]="items() !== null && rows().length">
    @if (items() === null) {
      <div class="small text-muted">Elige el filtro y el cálculo, y pulsa «Generar».</div>
    } @else {
      @if (truncated()) {
        <c-alert color="warning" class="small m-2">Se cargaron los primeros {{ maxItems }} artículos. Afina el filtro (categoría o fabricante) para llegar al resto.</c-alert>
      }
      <div class="small text-muted px-2 py-1">
        {{ rows().length }} artículo(s) · {{ changes() }} cambian
        @if (skipped() > 0) { · {{ skipped() }} no aplican (sin costo) }
      </div>
      @if (rows().length) { <app-price-preview-table [rows]="rows()" [lists]="lists()"></app-price-preview-table> }
    }
  </c-card-body>
</c-card>

<app-price-change-history [visible]="showHistory()" (closed)="showHistory.set(false)"></app-price-change-history>
  `,
})
export class BulkPriceChangeComponent implements OnInit {
  readonly access = inject(InventoryAccessService);
  private svc = inject(PriceChangeService);
  private docs = inject(StockDocumentsService);
  private notifications = inject(NotificationService);

  readonly maxItems = PriceChangeService.MAX_ITEMS;

  families = signal<FamilyOption[]>([]);
  manufacturers = signal<ManufacturerOption[]>([]);
  /** null = sin generar. */
  items = signal<PricingItem[] | null>(null);
  loading = signal(false);
  applying = signal(false);
  progress = signal(0);
  truncated = signal(false);
  showHistory = signal(false);
  query = signal('');
  familyId = signal('');
  manufacturerId = signal('');
  onlyActive = signal(true);
  rule = signal<PriceRule>({ ...DEFAULT_PRICE_RULE });

  lists = computed(() => sortedLists(this.rule()));
  rows = computed<PricePreviewRow[]>(() => {
    const r = this.rule();
    return (this.items() ?? []).filter(i => matchesQuery(this.query(), i.sku, i.name)).map(i => previewRow(i, r));
  });
  changes = computed(() => this.rows().filter(rowChanges).length);
  skipped = computed(() => this.rows().filter(rowSkipped).length);

  async ngOnInit(): Promise<void> {
    try {
      const [f, m] = await Promise.all([this.docs.families(), this.svc.manufacturers()]);
      this.families.set(f);
      this.manufacturers.set(m);
    } catch { /* los filtros quedan vacíos */ }
  }

  /** El filtro cambió: lo generado ya no corresponde. */
  reset(): void { this.items.set(null); }

  /** «Generar»: lee los artículos del filtro; la tabla sale de la regla. */
  async generate(): Promise<void> {
    const problem = ruleProblem(this.rule());
    if (problem) { this.notifications.warning(problem); return; }
    this.loading.set(true);
    try {
      const list = await this.svc.items(this.familyId(), this.manufacturerId(), this.onlyActive());
      this.truncated.set(list.length > this.maxItems);
      this.items.set(list.slice(0, this.maxItems));
    } catch (e: any) {
      this.notifications.error('No se pudieron cargar los artículos: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  async apply(): Promise<void> {
    const r = this.rule();
    const problem = ruleProblem(r);
    if (problem) { this.notifications.warning(problem); return; }
    const rows = this.rows();
    const n = rows.filter(rowChanges).length;
    if (!n) { this.notifications.warning('Ningún precio cambia con este cálculo.'); return; }
    const ok = await this.notifications.confirm({
      title: 'Cambiar precios',
      text: `Se cambian las listas ${this.lists().join(', ')} de ${n} artículo(s) `
        + `(${PRICE_DIRECTION_LABELS[r.direction]} ${r.value}${isPercent(r) ? ' %' : ' $'} sobre ${PRICE_BASE_LABELS[r.base].toLowerCase()}). `
        + 'Queda un registro con los precios anteriores; no se puede anular.',
      confirmText: `Cambiar ${n} artículo(s)`, cancelText: 'Cancelar',
    });
    if (!ok) return;
    const filter = {
      ...(this.familyId() ? { familyId: this.familyId() } : {}),
      ...(this.manufacturerId() ? { manufacturerId: this.manufacturerId() } : {}),
      ...(this.query().trim() ? { search: this.query().trim() } : {}),
      onlyActive: this.onlyActive(),
    };
    this.applying.set(true);
    this.progress.set(0);
    try {
      const done = await this.svc.apply(rows, r, filter, d => this.progress.set(d));
      this.notifications.success(`${done} artículo(s) con precios nuevos.`);
      await this.generate();
    } catch (e: any) {
      this.notifications.error('No se pudieron cambiar los precios: ' + (e?.message ?? e));
    } finally {
      this.applying.set(false);
    }
  }
}
