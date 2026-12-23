import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { Account } from '../../accounting/models/account.interface';
import { AccountSelectComponent } from '../../accounting/components/account-select/account-select.component';
import { ItemPickerComponent, PickableItem } from '../shared/item-picker.component';
import { CategoriesService } from './categories.service';
import { Category, FAMILY_ACCOUNT_SLOTS, FamilyAccountSlot, categoryTree, descendants } from './category.model';

/**
 * Ficha de una categoría en un modal (réplica de `family_form_dialog.dart`):
 * general, ventas (tipo, % de ganancia de las 4 listas, comisión, producto del
 * POS) y las seis cuentas contables.
 */
@Component({
  selector: 'app-category-form',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule, IconModule, AccountSelectComponent, ItemPickerComponent],
  template: `
<c-modal [visible]="!!value()" (visibleChange)="!$event && closed.emit()" size="lg" scrollable>
  <c-modal-header><h5 cModalTitle>{{ value()?.id ? 'Editar categoría' : 'Nueva categoría' }}</h5></c-modal-header>
  @if (value(); as e) {
  <c-modal-body>
    <c-row class="g-2">
      <c-col md="3"><label cLabel class="small">Código</label><input cFormControl sizing="sm" maxlength="8" [(ngModel)]="e.code"></c-col>
      <c-col md="5"><label cLabel class="small">Nombre</label><input cFormControl sizing="sm" [(ngModel)]="e.name"></c-col>
      <c-col md="4">
        <label cLabel class="small">Categoría madre</label>
        <select cSelect sizing="sm" [(ngModel)]="e.parentId">
          <option value="">— Ninguna (raíz) —</option>
          @for (n of parentOptions(); track n.cat.id) { <option [value]="n.cat.id">{{ indent(n.depth) }}{{ n.cat.code }} · {{ n.cat.name }}</option> }
        </select>
      </c-col>
    </c-row>

    <h6 class="mt-4 mb-2 small fw-semibold text-uppercase text-muted">Ventas</h6>
    <c-row class="g-2">
      <c-col md="3">
        <label cLabel class="small">Tipo de producto</label>
        <select cSelect sizing="sm" [(ngModel)]="e.productType">
          <option value="product">Artículo</option><option value="service">Servicio</option>
        </select>
      </c-col>
      @for (i of [0, 1, 2, 3]; track i) {
        <c-col md="2"><label cLabel class="small">% ganancia P{{ i + 1 }}</label>
          <input cFormControl sizing="sm" type="number" min="0" class="text-end" [(ngModel)]="e.marginPcts[i]"></c-col>
      }
      <c-col md="1"><label cLabel class="small">Comisión</label>
        <input cFormControl sizing="sm" type="number" min="0" max="100" class="text-end" [(ngModel)]="e.commissionPct"></c-col>
    </c-row>
    <div class="small text-muted mt-1">Los % prellenan el margen de cada lista de precios en los artículos nuevos de la categoría.</div>
    <label cLabel class="small mt-2">Producto simple por defecto en POS</label>
    @if (e.posDefaultProductId) {
      <div class="d-flex align-items-center gap-2 small">
        <span>{{ e.posDefaultProductName || e.posDefaultProductId }}</span>
        <button cButton color="secondary" variant="ghost" size="sm" title="Quitar" (click)="e.posDefaultProductId = ''; e.posDefaultProductName = ''"><svg cIcon name="cilX"></svg></button>
      </div>
    } @else if (posItems() === null) {
      <c-spinner size="sm" color="primary"></c-spinner>
    } @else {
      <app-item-picker [items]="posItems() ?? []" (picked)="pickPos(e, $event)"></app-item-picker>
    }

    <h6 class="mt-4 mb-1 small fw-semibold text-uppercase text-muted">Cuentas contables</h6>
    <div class="small text-muted mb-2">Si una queda vacía, el asiento usa la cuenta del artículo o la de la empresa. «Gravada» es para artículos con IVA; «0%», para los de tarifa 0.</div>
    @if (planError()) { <div class="alert alert-danger py-1 small">{{ planError() }}</div> }
    @if (plan() === null && !planError()) { <c-spinner size="sm" color="primary"></c-spinner> }
    @else if (plan()) {
      <c-row class="g-2">
        @for (s of slots; track s.key) {
          <c-col md="6">
            <label cLabel class="small">{{ s.label }}</label>
            <app-account-select [accounts]="candidates(s)" placeholder="Sin cuenta (usa la de la empresa)" [(ngModel)]="e.accounts[s.key]"></app-account-select>
            @if (e.accounts[s.key]) { <button type="button" class="btn btn-link btn-sm p-0 small" (click)="e.accounts[s.key] = ''">Quitar cuenta</button> }
          </c-col>
        }
      </c-row>
    }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="closed.emit()">Cancelar</button>
    <button cButton color="primary" [disabled]="busy()" (click)="saved.emit(e)">@if (busy()) { <c-spinner size="sm" class="me-1"></c-spinner> } Guardar</button>
  </c-modal-footer>
  }
</c-modal>
  `,
})
export class CategoryFormComponent {
  private svc = inject(CategoriesService);

  /** La categoría en edición (copia); null = cerrado. */
  readonly value = input<Category | null>(null);
  readonly all = input<Category[]>([]);
  readonly busy = input(false);
  readonly saved = output<Category>();
  readonly closed = output<void>();

  readonly slots = FAMILY_ACCOUNT_SLOTS;
  readonly plan = signal<Account[] | null>(null);
  readonly planError = signal('');
  readonly posItems = signal<PickableItem[] | null>(null);
  private loaded = false;

  readonly parentOptions = computed(() => {
    const e = this.value();
    const skip = e?.id ? descendants(e.id, this.all()) : new Set<string>();
    return categoryTree(this.all()).filter(n => !skip.has(n.cat.id) && (n.cat.isActive || n.cat.id === e?.parentId));
  });

  constructor() {
    // El plan y los artículos se leen al abrir la ficha la primera vez.
    effect(() => { if (this.value() && !this.loaded) { this.loaded = true; this.loadLookups(); } });
  }

  private async loadLookups(): Promise<void> {
    this.svc.movementAccounts()
      .then(p => this.plan.set(p))
      .catch(e => this.planError.set('No se pudo leer el plan de cuentas: ' + (e?.message ?? e)));
    this.svc.posCandidates().then(p => this.posItems.set(p)).catch(() => this.posItems.set([]));
  }

  indent(d: number): string { return '— '.repeat(d); }

  /** Cuentas de movimiento que empiezan por el dígito del hueco; si no hay, todas. */
  candidates(s: FamilyAccountSlot): Account[] {
    const all = this.plan() ?? [];
    const some = all.filter(a => a.code.startsWith(s.prefix));
    return some.length ? some : all;
  }

  pickPos(e: Category, p: PickableItem): void {
    e.posDefaultProductId = p.id;
    e.posDefaultProductName = `${p.sku} · ${p.name}`;
  }
}
