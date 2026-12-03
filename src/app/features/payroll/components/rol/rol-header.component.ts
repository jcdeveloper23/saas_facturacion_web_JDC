import { Component, EventEmitter, Input, Output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ButtonModule, FormModule, SpinnerModule } from '@coreui/angular';

import { MONTH_NAMES } from '../../models/payroll.models';
import { PayrollGroup } from '../../models/payroll-loans.models';

export interface RolHeaderValue { year: number; month: number; date: string; groupId: string }

/**
 * Cabecera del Rol Pago: Periodo, Mes, Fecha (un día de ese mes), Grupo
 * colaborador (NINGUNO = todos; solo filtra) y «Generar Rol».
 */
@Component({
  selector: 'app-payroll-rol-header',
  standalone: true,
  imports: [FormsModule, ButtonModule, FormModule, SpinnerModule],
  template: `
<div class="d-flex flex-wrap align-items-end gap-2 mb-3">
  <div><label class="form-label small mb-0">Periodo</label>
    <select cSelect style="width: 100px" [ngModel]="value.year" (ngModelChange)="set({ year: +$event })">
      @for (y of years; track y) { <option [ngValue]="y">{{ y }}</option> }
    </select></div>
  <div><label class="form-label small mb-0">Mes</label>
    <select cSelect style="width: 140px" [ngModel]="value.month" (ngModelChange)="set({ month: +$event })">
      @for (m of months; track $index) { <option [ngValue]="$index + 1">{{ m }}</option> }
    </select></div>
  <div><label class="form-label small mb-0">Fecha</label>
    <input cFormControl type="date" style="width: 160px" [ngModel]="value.date" (ngModelChange)="set({ date: $event }, false)"
           [min]="first()" [max]="last()" [disabled]="dateLocked" /></div>
  <div><label class="form-label small mb-0">Grupo colaborador</label>
    <select cSelect style="width: 200px" [ngModel]="value.groupId" (ngModelChange)="set({ groupId: $event }, false)">
      <option value="">NINGUNO (todos)</option>
      @for (g of groups; track g.id) { <option [value]="g.id">{{ g.name }}</option> }
    </select></div>
  <button cButton color="primary" (click)="generate.emit()" [disabled]="busy">
    @if (busy) { <c-spinner size="sm" class="me-1"></c-spinner> } Generar Rol
  </button>
</div>`,
})
export class RolHeaderComponent {
  @Input({ required: true }) value!: RolHeaderValue;
  @Input() groups: PayrollGroup[] = [];
  @Input() years: number[] = [];
  @Input() busy = false;
  /** Con el rol aprobado la fecha ya no cambia. */
  @Input() dateLocked = false;
  /** Cambió el año o el mes: hay que abrir el rol de ese mes. */
  @Output() periodChange = new EventEmitter<RolHeaderValue>();
  @Output() valueChange = new EventEmitter<RolHeaderValue>();
  @Output() generate = new EventEmitter<void>();

  readonly months = MONTH_NAMES;

  private pad = (n: number) => String(n).padStart(2, '0');
  first(): string { return `${this.value.year}-${this.pad(this.value.month)}-01`; }
  last(): string {
    const d = new Date(Date.UTC(this.value.year, this.value.month, 0)).getUTCDate();
    return `${this.value.year}-${this.pad(this.value.month)}-${this.pad(d)}`;
  }

  set(patch: Partial<RolHeaderValue>, periodChanged = true): void {
    const next = { ...this.value, ...patch };
    this.valueChange.emit(next);
    if (periodChanged) this.periodChange.emit(next);
  }
}
