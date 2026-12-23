import { Component, computed, input, model } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FormModule, GridModule } from '@coreui/angular';

import { OTHER_REASON, STOCK_REASONS, StockDocType, WarehouseRef } from './stock-document.model';

/** Cabecera común de los documentos de inventario: almacén, fecha, motivo y notas. */
@Component({
  selector: 'app-stock-header-fields',
  standalone: true,
  imports: [CommonModule, FormsModule, FormModule, GridModule],
  template: `
<c-row class="g-3">
  <c-col md="4">
    <label cLabel class="small fw-semibold">Almacén</label>
    <select cSelect sizing="sm" [ngModel]="warehouseCode()" (ngModelChange)="warehouseCode.set($event)" [disabled]="lockWarehouse()">
      @for (w of warehouses(); track w.code) {
        <option [value]="w.code">{{ w.code }} · {{ w.name }}</option>
      }
    </select>
  </c-col>
  <c-col md="3">
    <label cLabel class="small fw-semibold">Fecha</label>
    <input cFormControl sizing="sm" type="date" [ngModel]="date()" (ngModelChange)="date.set($event)">
  </c-col>
  <c-col md="5">
    <label cLabel class="small fw-semibold">Motivo</label>
    @if (reasons().length > 1) {
      <select cSelect sizing="sm" [ngModel]="reason()" (ngModelChange)="reason.set($event)">
        @for (r of reasons(); track r) { <option [value]="r">{{ r }}</option> }
      </select>
      @if (reason() === other) {
        <input cFormControl sizing="sm" class="mt-1" placeholder="Escribe el motivo"
               [ngModel]="customReason()" (ngModelChange)="customReason.set($event)">
      }
    } @else {
      <input cFormControl sizing="sm" [value]="reasons()[0]" disabled>
    }
  </c-col>
  <c-col md="12">
    <label cLabel class="small fw-semibold">Notas (opcional)</label>
    <input cFormControl sizing="sm" [ngModel]="notes()" (ngModelChange)="notes.set($event)">
  </c-col>
</c-row>
  `,
})
export class StockHeaderFieldsComponent {
  readonly type = input.required<StockDocType>();
  readonly warehouses = input<WarehouseRef[]>([]);
  readonly lockWarehouse = input(false);
  readonly warehouseCode = model('');
  readonly date = model('');
  readonly reason = model('');
  readonly customReason = model('');
  readonly notes = model('');

  readonly other = OTHER_REASON;
  readonly reasons = computed(() => STOCK_REASONS[this.type()]);
}

/** Hoy en `yyyy-mm-dd` (para `<input type=date>`). */
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** `yyyy-mm-dd` → Date local a mediodía. */
export function isoToDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12);
}
