import { Component, EventEmitter, Input, OnInit, Output, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { AlertModule, ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../core/services/notification.service';
import { PayrollEmployee } from '../models/payroll.models';
import {
  LEAVE_TYPE_LABELS, LeaveType, MAX_VACATION_DAYS, VacationBalance, calendarDays, isVacationType,
} from '../models/payroll-bonus.models';
import { PayrollBonusService } from '../services/payroll-bonus.service';
import { payrollErrorMessage } from '../services/payroll.service';

/**
 * «Vacaciones y Permisos» como el formulario del sistema actual
 * (registerPayrollVacation, NOMINA_DECIMOS.md §6). Días corridos, sin asiento.
 * Solo las vacaciones usan el saldo (medido a la fecha de salida); los
 * permisos son un registro.
 */
@Component({
  selector: 'app-payroll-vacation-modal',
  standalone: true,
  imports: [FormsModule, AlertModule, ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule],
  template: `
<c-modal [visible]="true" (visibleChange)="!$event && closed.emit()" backdrop="static" size="lg">
  <c-modal-header>
    <h5 cModalTitle>Vacaciones y permisos</h5>
    <button type="button" class="btn-close" (click)="closed.emit()"></button>
  </c-modal-header>
  <c-modal-body>
    <c-row class="g-3">
      <c-col md="8">
        <c-row class="g-2">
          <c-col md="12"><label cLabel>Motivo{{ vacation() ? '' : ' *' }}</label><input cFormControl [(ngModel)]="reason" maxlength="200" /></c-col>
          <c-col md="12">
            <label cLabel>Colaborador *</label>
            <select cSelect [(ngModel)]="employeeId" (ngModelChange)="refreshBalance(true)">
              <option value="">Elegir</option>
              @for (e of employees; track e.id) { <option [value]="e.id">{{ e.name }}</option> }
            </select>
          </c-col>
          <c-col md="12"><label cLabel>Responsable</label><input cFormControl [(ngModel)]="responsible" maxlength="120" /></c-col>
          <c-col md="6"><label cLabel>Fecha salida *</label><input cFormControl type="date" [(ngModel)]="from" (ngModelChange)="onDates()" /></c-col>
          <c-col md="6"><label cLabel>Fecha reingreso *</label><input cFormControl type="date" [(ngModel)]="to" [min]="from" (ngModelChange)="onDates()" /></c-col>
          <c-col md="6"><label cLabel>Hora salida</label><input cFormControl type="time" [(ngModel)]="fromTime" /></c-col>
          <c-col md="6"><label cLabel>Hora reingreso</label><input cFormControl type="time" [(ngModel)]="toTime" /></c-col>
        </c-row>
      </c-col>
      <c-col md="4">
        <label cLabel>Tipo *</label>
        <select cSelect [(ngModel)]="type" (ngModelChange)="refreshBalance(false)">
          @for (t of types; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }
        </select>
        <p class="small mt-3 mb-1"><strong>{{ days() }}</strong> día(s) corridos (incluyen fines de semana y feriados).</p>
        @if (vacation()) {
          @if (balance(); as b) { <p class="small mb-1">Disponibles al {{ from }}: <strong>{{ b.availableDays }}</strong></p> }
          @if (checking()) { <c-spinner size="sm"></c-spinner> }
        } @else {
          <p class="small text-secondary mb-1">Un permiso no descuenta del saldo de vacaciones.</p>
        }
      </c-col>
    </c-row>
    @if (days() > max) { <c-alert color="warning" class="py-2 small mt-3 mb-0">Un registro tiene hasta {{ max }} días.</c-alert> }
    @if (needsAdvance()) {
      <c-alert color="warning" class="py-2 small mt-3 mb-2">Pide más días de los disponibles. Solo se registra si es un adelanto acordado.</c-alert>
      <div class="form-check">
        <input class="form-check-input" type="checkbox" id="vac-advance" [(ngModel)]="allowAdvance" />
        <label class="form-check-label" for="vac-advance">Es un adelanto acordado</label>
      </div>
    }
    <label cLabel class="mt-3">Notas</label>
    <textarea cFormControl rows="2" [(ngModel)]="notes" maxlength="500"></textarea>
    <small class="text-secondary d-block mt-2">
      No crea asiento: el sueldo de esos días se paga en la nómina del mes como siempre. Un permiso sin sueldo que deba
      descontarse se registra como la novedad «Permiso sin sueldo» del mes.
    </small>
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="secondary" variant="outline" (click)="closed.emit()">Cancelar</button>
    <button cButton color="primary" (click)="save()" [disabled]="saving() || days() === 0 || days() > max || (needsAdvance() && !allowAdvance)">
      @if (saving()) { <c-spinner size="sm" class="me-1"></c-spinner> } Registrar
    </button>
  </c-modal-footer>
</c-modal>`,
})
export class VacationModalComponent implements OnInit {
  @Input() employees: PayrollEmployee[] = [];
  /** Colaborador preelegido (el que se está viendo). */
  @Input() employeeId = '';
  @Output() closed = new EventEmitter<void>();

  private svc = inject(PayrollBonusService);
  private notifications = inject(NotificationService);
  readonly saving = signal(false);
  readonly checking = signal(false);
  readonly days = signal(0);
  readonly balance = signal<VacationBalance | null>(null);
  readonly max = MAX_VACATION_DAYS;
  readonly types = Object.entries(LEAVE_TYPE_LABELS) as [LeaveType, string][];
  private asked = '';

  type: LeaveType = 'permission';
  reason = '';
  responsible = '';
  from = '';
  to = '';
  fromTime = '';
  toTime = '';
  allowAdvance = false;
  notes = '';

  vacation(): boolean { return isVacationType(this.type); }
  needsAdvance(): boolean { const b = this.balance(); return this.vacation() && !!b && this.days() > b.availableDays; }

  ngOnInit(): void { this.onDates(); }

  onDates(): void { this.days.set(calendarDays(this.from, this.to)); this.refreshBalance(false); }

  /** El saldo a la fecha de salida (como lo mide el servidor), solo para las vacaciones. */
  async refreshBalance(force: boolean): Promise<void> {
    if (force) this.asked = '';
    if (!this.vacation() || !this.employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(this.from)) return;
    const key = `${this.employeeId}|${this.from}`;
    if (key === this.asked) return;
    this.asked = key;
    this.checking.set(true);
    try {
      const b = await this.svc.vacationBalance(this.employeeId, this.from);
      if (this.asked === key) this.balance.set(b);
    } catch {
      this.balance.set(null);
    } finally {
      this.checking.set(false);
    }
  }

  async save(): Promise<void> {
    const warn = (m: string) => { this.notifications.warning(m); };
    if (!this.employeeId) return warn('Elige el colaborador.');
    if (!this.vacation() && !this.reason.trim()) return warn('Escribe el motivo del permiso.');
    if (this.days() === 0) return warn('Elige las fechas; el reingreso no puede ser antes de la salida.');
    if (this.from === this.to && this.fromTime && this.toTime && this.toTime <= this.fromTime) {
      return warn('La hora de reingreso tiene que ser después de la de salida.');
    }
    this.saving.set(true);
    try {
      const r = await this.svc.registerVacation({
        employeeId: this.employeeId, from: this.from, to: this.to, type: this.type,
        ...(this.reason.trim() ? { reason: this.reason.trim() } : {}),
        ...(this.responsible.trim() ? { responsible: this.responsible.trim() } : {}),
        ...(this.fromTime ? { fromTime: this.fromTime } : {}),
        ...(this.toTime ? { toTime: this.toTime } : {}),
        ...(this.allowAdvance && this.needsAdvance() ? { allowAdvance: true } : {}),
        ...(this.notes.trim() ? { notes: this.notes.trim() } : {}),
      });
      this.notifications.success(this.vacation()
        ? `${LEAVE_TYPE_LABELS[this.type]} registrada · ${r.days} día(s). Quedan ${r.balance.availableDays} disponibles.`
        : `${LEAVE_TYPE_LABELS[this.type]} registrado · ${r.days} día(s).`);
      this.closed.emit();
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
