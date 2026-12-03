import { Component, EventEmitter, Input, OnDestroy, OnInit, Output, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription, firstValueFrom } from 'rxjs';
import { AlertModule, ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../../core/services/notification.service';
import { PayrollRun, Payslip, money, runTitle } from '../../models/payroll.models';
import { dayLabel, ecuadorToday } from '../../models/payroll-payments.models';
import { amountInWords } from '../../models/amount-in-words';
import { PayrollPaymentsService } from '../../services/payroll-payments.service';
import { PayrollService, payrollErrorMessage } from '../../services/payroll.service';
import { lastDayOf } from '../rol/rol-save';
import { PaymentFormFieldsComponent, PaymentFormValue, newPaymentForm, paymentFormPayload } from './payment-form-fields.component';

const MAX_PER_PAYMENT = 200;

/**
 * «Nuevo» pago de roles, como el sistema actual (NOMINA_ROL_PAGO.md §4): rol
 * aprobado con saldo, roles a pagar, forma de pago, fecha, valor en letras y
 * observación → payPayrollRun. Cada rol marcado se paga completo (lo que falta).
 */
@Component({
  selector: 'app-payroll-new-payment-modal',
  standalone: true,
  imports: [FormsModule, AlertModule, ButtonModule, FormModule, GridModule, ModalModule, SpinnerModule, PaymentFormFieldsComponent],
  template: `
<c-modal [visible]="true" (visibleChange)="!$event && closed.emit()" backdrop="static" size="xl" scrollable>
  <c-modal-header>
    <h5 cModalTitle>Nuevo pago de roles</h5>
    <button type="button" class="btn-close" (click)="closed.emit()"></button>
  </c-modal-header>
  <c-modal-body>
    <c-row class="g-2 mb-3">
      <c-col md="6">
        <label cLabel>Rol *</label>
        <select cSelect [ngModel]="runId()" (ngModelChange)="selectRun($event)">
          <option value="">{{ runs().length ? 'Elegir' : 'No hay roles aprobados con saldo' }}</option>
          @for (r of runs(); track r.id) { <option [value]="r.id">Rol {{ title(r) }} · saldo {{ money(r.totals.netCents - r.paidCents) }}</option> }
        </select>
      </c-col>
    </c-row>
    @if (run(); as r) {
      <div class="table-responsive border rounded mb-3" style="max-height: 280px">
        <table class="table table-sm mb-0 align-middle small">
          <thead class="sticky-top bg-body">
            <tr>
              <th style="width: 2rem"><input class="form-check-input" type="checkbox" [checked]="allSelected()" (change)="toggleAll()" aria-label="Elegir todos" /></th>
              <th>Fecha</th><th>Identificación</th><th>Nombre</th><th class="text-end">Total a pagar</th><th class="text-end">Saldo</th>
            </tr>
          </thead>
          <tbody>
            @for (p of pending(); track p.id) {
              <tr role="button" (click)="toggle(p.id)">
                <td><input class="form-check-input" type="checkbox" [checked]="selected().has(p.id)" (click)="$event.stopPropagation(); toggle(p.id)" /></td>
                <td>{{ runDay() }}</td>
                <td>{{ p.employee.taxId }}</td>
                <td>{{ p.employee.name }}</td>
                <td class="text-end font-monospace">{{ money(p.netCents) }}</td>
                <td class="text-end font-monospace fw-semibold">{{ money(pendingOf(p)) }}</td>
              </tr>
            } @empty {
              <tr><td colspan="6" class="text-center text-secondary py-3">Todos los roles de esta nómina están pagados.</td></tr>
            }
          </tbody>
        </table>
      </div>
      <app-payroll-payment-form-fields [value]="form" />
      <c-row class="g-2 mt-1">
        <c-col md="4"><label cLabel>Fecha *</label>
          <input cFormControl type="date" [(ngModel)]="date" [min]="r.period + '-01'" [max]="today" /></c-col>
        <c-col md="8"><label cLabel>Valor en texto</label><input cFormControl [value]="words()" readonly /></c-col>
        <c-col md="12"><label cLabel>Observación</label><textarea cFormControl rows="2" [(ngModel)]="notes" maxlength="500"></textarea></c-col>
      </c-row>
    }
  </c-modal-body>
  <c-modal-footer>
    <span class="me-auto fw-semibold">{{ selected().size }} rol(es) · Total {{ money(total()) }}</span>
    <button cButton color="secondary" variant="outline" (click)="closed.emit()">Cancelar</button>
    <button cButton color="success" (click)="pay()" [disabled]="saving() || selected().size === 0">
      @if (saving()) { <c-spinner size="sm" class="me-1"></c-spinner> } Pagar
    </button>
  </c-modal-footer>
</c-modal>`,
})
export class NewPaymentModalComponent implements OnInit, OnDestroy {
  /** Rol preseleccionado (desde Rol Pago). */
  @Input() initialRunId = '';
  @Output() closed = new EventEmitter<void>();

  private payroll = inject(PayrollService);
  private svc = inject(PayrollPaymentsService);
  private notifications = inject(NotificationService);
  private slipSub: Subscription | null = null;

  readonly money = money;
  readonly title = runTitle;
  readonly today = ecuadorToday();
  readonly runs = signal<PayrollRun[]>([]);
  readonly runId = signal('');
  readonly slips = signal<Payslip[]>([]);
  readonly selected = signal<Set<string>>(new Set());
  readonly saving = signal(false);
  private bankAccountOf = new Map<string, string>();
  readonly run = computed(() => this.runs().find((r) => r.id === this.runId()) ?? null);
  readonly runDay = computed(() => { const r = this.run(); return r ? dayLabel(r.entryDate || lastDayOf(r.period)) : ''; });
  readonly pending = computed(() => this.slips().filter((p) => p.status === 'approved' && this.pendingOf(p) > 0)
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name)));
  readonly allSelected = computed(() => this.pending().length > 0 && this.selected().size === this.pending().length);
  readonly total = computed(() => this.pending().filter((p) => this.selected().has(p.id)).reduce((s, p) => s + this.pendingOf(p), 0));
  readonly words = computed(() => amountInWords(this.total()));

  form: PaymentFormValue = newPaymentForm();
  date = this.today;
  notes = '';

  pendingOf(p: Payslip): number { return Math.max(0, p.netCents - p.paidCents); }

  async ngOnInit(): Promise<void> {
    try {
      const y = Number(this.today.slice(0, 4));
      const [a, b, emps] = await Promise.all([firstValueFrom(this.payroll.runs(y)), firstValueFrom(this.payroll.runs(y - 1)),
        firstValueFrom(this.payroll.employees())]);
      this.bankAccountOf = new Map(emps.map((e) => [e.id, e.bankAccount]));
      this.runs.set([...a, ...b].filter((r) => r.status === 'approved' && r.paymentStatus !== 'paid')
        .sort((x, z) => z.period.localeCompare(x.period)));
      const pre = this.initialRunId && this.runs().some((r) => r.id === this.initialRunId) ? this.initialRunId : this.runs()[0]?.id ?? '';
      if (pre) this.selectRun(pre);
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    }
  }

  ngOnDestroy(): void { this.slipSub?.unsubscribe(); }

  selectRun(id: string): void {
    this.runId.set(id);
    this.slipSub?.unsubscribe();
    this.slips.set([]); this.selected.set(new Set());
    const r = this.run();
    if (!r) return;
    if (this.date.slice(0, 7) < r.period) this.date = `${r.period}-01`;
    let first = true;
    this.slipSub = this.payroll.payslips(id).subscribe({
      next: (s) => {
        this.slips.set(s);
        if (first) { first = false; this.selected.set(new Set(this.pending().map((p) => p.id))); this.prefillDestination(); }
      },
      error: (err) => this.notifications.error(payrollErrorMessage(err)),
    });
  }

  toggle(id: string): void {
    const s = new Set(this.selected());
    if (s.has(id)) s.delete(id); else s.add(id);
    this.selected.set(s);
    this.prefillDestination();
  }

  toggleAll(): void {
    this.selected.set(this.allSelected() ? new Set() : new Set(this.pending().map((p) => p.id)));
    this.prefillDestination();
  }

  /** Con un solo colaborador marcado, la cuenta destino es la de su ficha (si no se escribió otra). */
  private lastPrefill = '';
  private prefillDestination(): void {
    const ids = [...this.selected()];
    const slip = ids.length === 1 ? this.pending().find((p) => p.id === ids[0]) : null;
    const acc = slip ? this.bankAccountOf.get(slip.employeeId) ?? '' : '';
    if (!this.form.destinationAccount || this.form.destinationAccount === this.lastPrefill) {
      this.form.destinationAccount = acc;
      this.lastPrefill = acc;
    }
  }

  async pay(): Promise<void> {
    const r = this.run();
    if (!r) { this.notifications.warning('Elige el rol.'); return; }
    const ids = this.pending().filter((p) => this.selected().has(p.id)).map((p) => p.id);
    if (!ids.length) { this.notifications.warning('Elige al menos un colaborador a pagar.'); return; }
    if (ids.length > MAX_PER_PAYMENT) { this.notifications.warning(`Hasta ${MAX_PER_PAYMENT} roles por pago.`); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(this.date) || this.date > this.today || this.date.slice(0, 7) < r.period) {
      this.notifications.warning('La fecha no puede ser futura ni anterior al mes del rol.'); return;
    }
    const f = paymentFormPayload(this.form);
    if (!f.ok) { this.notifications.warning(f.error); return; }
    this.saving.set(true);
    try {
      const res = await this.svc.payRun({
        runId: r.id, payslipIds: ids, date: this.date, source: f.source, ...f.extra,
        ...(this.notes.trim() ? { notes: this.notes.trim() } : {}),
      });
      this.notifications.success(`Pago ${res.number} registrado · ${money(res.totalCents)}`);
      this.closed.emit();
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }
}
