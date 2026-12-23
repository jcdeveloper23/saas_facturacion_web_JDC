import { Component, computed, effect, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlertModule, ButtonModule, FormModule, GridModule, ListGroupModule, ModalModule } from '@coreui/angular';

import { ProductSupplierDoc, SupplierPersona } from './product-supplier';

/**
 * Alta o edición de un proveedor del artículo (supplier_form_dialog.dart).
 * `taken`: ids de persona que ya están en el artículo.
 */
@Component({
  selector: 'app-supplier-form-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, AlertModule, ButtonModule, FormModule, GridModule, ListGroupModule, ModalModule],
  template: `
<c-modal [visible]="!!initial()" (visibleChange)="!$event && closed.emit()">
  <c-modal-header><h5 cModalTitle>{{ isNew() ? 'Agregar proveedor' : 'Editar proveedor' }}</h5></c-modal-header>
  <c-modal-body>
    <label cLabel class="small">Proveedor <span class="text-danger">*</span></label>
    @if (isNew()) {
      <div class="position-relative mb-1">
        <input cFormControl sizing="sm" placeholder="Buscar por nombre, RUC o código…"
               [value]="search()" (input)="search.set($any($event.target).value)">
        @if (search().trim() && matches().length) {
          <ul cListGroup class="position-absolute w-100 shadow-sm" style="z-index:20; max-height:240px; overflow:auto">
            @for (p of matches(); track p.id) {
              <li cListGroupItem class="py-1 small" role="button" (click)="choose(p)">
                {{ p.name }} <span class="text-muted">{{ p.taxId }}</span>
              </li>
            }
          </ul>
        } @else if (search().trim()) {
          <div class="small text-muted">Sin coincidencias.</div>
        }
      </div>
    }
    <div class="small mb-2" [class.text-muted]="!f().supplierName">
      {{ f().supplierName ? f().supplierName + (f().supplierTaxId ? ' · ' + f().supplierTaxId : '') : 'Sin elegir' }}
    </div>
    <c-row class="g-2">
      <c-col md="5"><label cLabel class="small">Código del proveedor</label><input cFormControl sizing="sm" [(ngModel)]="f().supplierRef"></c-col>
      <c-col md="4"><label cLabel class="small">Precio de compra</label><input cFormControl sizing="sm" type="number" min="0" step="any" [(ngModel)]="f().price"></c-col>
      <c-col md="3"><label cLabel class="small">Descuento %</label><input cFormControl sizing="sm" type="number" min="0" max="100" step="any" [(ngModel)]="f().discountPct"></c-col>
    </c-row>
    <label cLabel class="small mt-2">Descripción del proveedor</label>
    <input cFormControl sizing="sm" [(ngModel)]="f().description">
    <c-form-check [switch]="true" class="mt-2">
      <input cFormCheckInput type="checkbox" id="supplier-preferred" [(ngModel)]="f().isPreferred">
      <label cFormCheckLabel for="supplier-preferred">Proveedor preferido</label>
    </c-form-check>
    @if (error()) { <c-alert color="danger" class="small mt-2 mb-0">{{ error() }}</c-alert> }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="closed.emit()">Cancelar</button>
    <button cButton color="primary" [disabled]="saving()" (click)="save()">Guardar</button>
  </c-modal-footer>
</c-modal>
  `,
})
export class SupplierFormDialogComponent {
  /** null: cerrado. Con id vacío: alta. */
  readonly initial = input<ProductSupplierDoc | null>(null);
  readonly suppliers = input<SupplierPersona[]>([]);
  readonly taken = input<Set<string>>(new Set());
  readonly saving = input(false);
  readonly saved = output<ProductSupplierDoc>();
  readonly closed = output<void>();

  readonly f = signal<ProductSupplierDoc>({} as ProductSupplierDoc);
  readonly search = signal('');
  readonly error = signal('');
  readonly isNew = computed(() => !this.initial()?.id);
  readonly matches = computed(() => {
    const q = this.search().trim().toLowerCase();
    if (!q) return [];
    return this.suppliers()
      .filter(p => p.name.toLowerCase().includes(q) || p.taxId.includes(q) || p.code.toLowerCase().includes(q))
      .slice(0, 8);
  });

  constructor() {
    effect(() => {
      const i = this.initial();
      if (i) { this.f.set({ ...i }); this.search.set(''); this.error.set(''); }
    });
  }

  choose(p: SupplierPersona): void {
    this.f.set({ ...this.f(), supplierCode: p.id, supplierName: p.name, supplierTaxId: p.taxId });
    this.search.set('');
    this.error.set(this.taken().has(p.id) ? 'Ese proveedor ya está en este artículo: edítalo en la lista.' : '');
  }

  save(): void {
    const s = this.f();
    const price = Number(s.price) || 0;
    const discountPct = Number(s.discountPct) || 0;
    let error = '';
    if (!s.supplierCode) error = 'Elige el proveedor.';
    if (this.isNew() && this.taken().has(s.supplierCode)) error = 'Ese proveedor ya está en este artículo.';
    if (price < 0) error = 'El precio no puede ser negativo.';
    if (discountPct < 0 || discountPct > 100) error = 'El descuento va de 0 a 100 %.';
    if (error) { this.error.set(error); return; }
    this.saved.emit({ ...s, price, discountPct, currency: s.currency || 'USD' });
  }
}
