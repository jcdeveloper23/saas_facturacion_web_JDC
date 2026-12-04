import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription, combineLatest, firstValueFrom } from 'rxjs';
import { AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, ModalModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../../core/services/notification.service';
import { PayrollTabsComponent } from '../../components/payroll-tabs.component';
import { NoveltiesModalComponent } from '../../components/novelties-modal.component';
import { NewPaymentModalComponent } from '../../components/payment/new-payment-modal.component';
import { RunPaymentsCardComponent } from '../../components/run-payments-card.component';
import { RolHeaderComponent, RolHeaderValue } from '../../components/rol/rol-header.component';
import { RolTableComponent } from '../../components/rol/rol-table.component';
import { RolDetailPanelComponent } from '../../components/rol/rol-detail-panel.component';
import { RolRow, RowEdits, buildRow } from '../../components/rol/rol-row.logic';
import { collectChanges, lastDayOf, runDate, saveRol } from '../../components/rol/rol-save';
import { PAYMENT_STATUS, ecuadorToday } from '../../models/payroll-payments.models';
import { PayrollNovelty, PayrollRun, Payslip, RUN_STATUS, money, runTitle } from '../../models/payroll.models';
import { PayrollGroup } from '../../models/payroll-loans.models';
import { PayrollService, payrollErrorMessage } from '../../services/payroll.service';
import { PayrollLoansService } from '../../services/payroll-loans.service';
import { RunActions } from './run-actions';
import { PdfPreviewModalComponent } from '../../components/pdf-preview-modal.component';
import { exportRolCsv } from '../../components/rol/rol-export';

/**
 * Rol Pago (NOMINA_ROL_PAGO.md §3): Periodo, Mes, Fecha, Grupo y «Generar
 * Rol»; la tabla ancha con lo que se escribe (✎, solo en borrador) y el
 * detalle del elegido. «Guardar» = novedades + recalcular. Sirve para
 * /payroll/runs/:runId y para /payroll/rol?period=AAAA-MM (mes sin rol).
 */
@Component({
  selector: 'app-payroll-run-detail-page',
  standalone: true,
  templateUrl: './run-detail-page.component.html',
  imports: [CommonModule, FormsModule, RouterLink, AlertModule, BadgeModule, ButtonModule, CardModule, FormModule,
    ModalModule, SpinnerModule, PayrollTabsComponent, NoveltiesModalComponent, NewPaymentModalComponent,
    RunPaymentsCardComponent, PdfPreviewModalComponent, RolHeaderComponent, RolTableComponent, RolDetailPanelComponent],
})
export class RunDetailPageComponent extends RunActions implements OnInit, OnDestroy {
  protected override svc = inject(PayrollService);
  protected override notifications = inject(NotificationService);
  private loans = inject(PayrollLoansService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private sub = new Subscription();
  private runSub = new Subscription();

  readonly run = signal<PayrollRun | null>(null);
  readonly slips = signal<Payslip[]>([]);
  readonly novelties = signal<PayrollNovelty[]>([]);
  readonly groups = signal<PayrollGroup[]>([]);
  private readonly groupOf = signal<Map<string, string>>(new Map());
  readonly loading = signal(true);
  readonly error = signal('');
  readonly slipsError = signal('');
  readonly generating = signal(false);
  readonly saving = signal(false);
  readonly selectedId = signal('');
  readonly header = signal<RolHeaderValue>(this.headerFor(ecuadorToday().slice(0, 7), ''));
  readonly years = Array.from({ length: 5 }, (_, i) => Number(ecuadorToday().slice(0, 4)) - i);
  edits: Record<string, RowEdits> = {};

  readonly STATUS = RUN_STATUS;
  readonly PAY = PAYMENT_STATUS;
  readonly reverseBlocked = 'Para reversar la nómina, anula antes sus pagos.';
  readonly money = money;
  readonly title = runTitle;
  readonly allRows = computed(() => [...this.slips()]
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name)).map((s) => buildRow(s, this.novelties())));
  readonly rows = computed(() => {
    const g = this.header().groupId;
    return g ? this.allRows().filter((r) => this.groupOf().get(r.slip.employeeId) === g) : this.allRows();
  });
  /** El elegido en la tabla; sin elegido, el detalle muestra «General». */
  readonly selected = computed(() => this.rows().find((r) => r.slip.employeeId === this.selectedId()) ?? null);
  readonly selectedEmployee = computed(() => this.selected()?.slip.employeeId ?? '');
  readonly period = computed(() => `${this.header().year}-${String(this.header().month).padStart(2, '0')}`);

  ngOnInit(): void {
    this.sub.add(this.svc.employees().subscribe({
      next: (e) => this.groupOf.set(new Map(e.map((x) => [x.id, x.groupId]))), error: () => {},
    }));
    this.sub.add(this.loans.groups().subscribe({ next: (g) => this.groups.set(g.filter((x) => x.isActive)), error: () => {} }));
    this.sub.add(combineLatest([this.route.paramMap, this.route.queryParamMap]).subscribe(([p, q]) =>
      this.open(p.get('runId') ?? '', q.get('period') ?? '')));
  }

  ngOnDestroy(): void { this.sub.unsubscribe(); this.runSub.unsubscribe(); }

  private headerFor(period: string, date: string, groupId = ''): RolHeaderValue {
    return { year: Number(period.slice(0, 4)), month: Number(period.slice(5, 7)), date: date || lastDayOf(period), groupId };
  }

  /** Abre un rol (por id) o un mes sin rol (solo la cabecera y «Generar Rol»). */
  private open(runId: string, period: string): void {
    this.runSub.unsubscribe();
    this.runSub = new Subscription();
    this.run.set(null); this.slips.set([]); this.novelties.set([]); this.edits = {}; this.error.set('');
    const groupId = this.header().groupId;
    if (!runId) {
      const p = /^\d{4}-\d{2}$/.test(period) ? period : ecuadorToday().slice(0, 7);
      this.header.set(this.headerFor(p, '', groupId));
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    let novPeriod = '';
    this.runSub.add(this.svc.run(runId).subscribe({
      next: (r) => {
        const first = !this.run();
        this.run.set(r); this.loading.set(false);
        if (!r) return;
        if (first) this.header.set(this.headerFor(r.period, r.entryDate, groupId));
        if (r.period !== novPeriod) {
          novPeriod = r.period;
          this.runSub.add(this.svc.novelties(r.period).subscribe({ next: (n) => { this.novelties.set(n); this.syncEdits(); }, error: () => {} }));
        }
      },
      error: (err) => { this.error.set(payrollErrorMessage(err)); this.loading.set(false); },
    }));
    this.runSub.add(this.svc.payslips(runId).subscribe({
      next: (s) => { this.slips.set(s); this.slipsError.set(''); this.syncEdits(); },
      error: (err) => this.slipsError.set(payrollErrorMessage(err)),
    }));
  }

  private originals = new Map<string, RowEdits>();
  /** Tras guardar, lo que llega del servidor reemplaza todas las celdas por un momento. */
  private resetUntil = 0;
  /** Lo que llega del servidor reemplaza las celdas que el usuario no tocó. */
  private syncEdits(force = false): void {
    const reset = force || Date.now() < this.resetUntil;
    for (const r of this.allRows()) {
      const id = r.slip.employeeId, prev = this.originals.get(id), cur = this.edits[id];
      const untouched = !cur || !prev || (Object.keys(prev) as (keyof RowEdits)[]).every((k) => String(cur[k]).trim() === prev[k]);
      if (reset || untouched) this.edits[id] = { ...r.original };
      this.originals.set(id, r.original);
    }
  }

  dateChanged(): boolean { const r = this.run(); return !!r && this.header().date !== runDate(r); }
  hasChanges(): boolean {
    const c = collectChanges(this.allRows(), this.edits, this.novelties());
    return typeof c === 'string' || c.length > 0 || this.dateChanged();
  }

  /** Cambió el año o el mes: abrir el rol vigente de ese mes, o el mes vacío. */
  async onPeriod(v: RolHeaderValue): Promise<void> {
    const period = `${v.year}-${String(v.month).padStart(2, '0')}`;
    const r = await this.findRun(period);
    this.router.navigate(r ? ['/payroll/runs', r.id] : ['/payroll/rol'], r ? {} : { queryParams: { period } });
  }

  private async findRun(period: string): Promise<PayrollRun | null> {
    const runs = (await firstValueFrom(this.svc.runs(Number(period.slice(0, 4))))).filter((x) => x.period === period);
    runs.sort((a, b) => (a.status === 'reversed' ? 1 : 0) - (b.status === 'reversed' ? 1 : 0) || b.version - a.version);
    return runs[0] ?? null;
  }

  /** «Generar Rol»: abre el rol vigente del mes o crea el borrador con la fecha. */
  async generate(): Promise<void> {
    const period = this.period(), date = this.header().date;
    if (date.slice(0, 7) !== period) { this.notifications.warning('La fecha tiene que ser un día del mes elegido.'); return; }
    this.generating.set(true);
    try {
      const r = await this.findRun(period);
      if (r && r.status !== 'reversed') {
        if (r.id === this.run()?.id) this.notifications.info('El rol de este mes ya está abierto.');
        else this.router.navigate(['/payroll/runs', r.id]);
        return;
      }
      const c = await this.svc.createRun(period, date);
      this.notifications.success('Rol generado en borrador');
      this.router.navigate(['/payroll/runs', c.runId]);
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.generating.set(false);
    }
  }

  async save(): Promise<void> {
    const r = this.run();
    if (!r || r.status !== 'draft') return;
    const date = this.header().date;
    if (date.slice(0, 7) !== r.period) { this.notifications.warning('La fecha tiene que ser un día del mes de la nómina.'); return; }
    const changes = collectChanges(this.allRows(), this.edits, this.novelties());
    if (typeof changes === 'string') { this.notifications.warning(changes); return; }
    this.saving.set(true);
    try {
      const n = await saveRol(this.svc, r, changes, date);
      this.resetUntil = Date.now() + 5000;
      this.syncEdits(true);
      this.notifications.success(n ? `Rol guardado y recalculado · ${n} colaborador(es) con cambios` : 'Rol recalculado');
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.saving.set(false);
    }
  }

  /** «Imprimir rol general»: vista previa del PDF del servidor (en borrador sale marcado BORRADOR). */
  readonly printing = signal(false);
  printRun(): void { if (this.run()) this.printing.set(true); }
  readonly loadRunPdf = () => this.svc.runPdf(this.run()!.id);

  /** «Excel»: lo que muestra la tabla (con el filtro de grupo) y la fila de totales. */
  exportExcel(): void {
    const r = this.run();
    if (!r || !this.rows().length) return;
    exportRolCsv(this.rows(), `rol-${r.period}${r.version > 1 ? '-v' + r.version : ''}`);
  }

  discard(): void { this.syncEdits(true); const r = this.run(); if (r) this.header.update((h) => ({ ...h, date: runDate(r) })); }
}
