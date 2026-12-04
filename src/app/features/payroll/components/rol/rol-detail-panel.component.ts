import { Component, Input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CardModule } from '@coreui/angular';

import { money } from '../../models/payroll.models';
import { PAYMENT_STATUS } from '../../models/payroll-payments.models';
import { ROL_DETAIL } from './rol-columns';
import { RolRow } from './rol-row.logic';

/** El detalle del colaborador elegido, con los casilleros del sistema actual (solo lectura). */
@Component({
  selector: 'app-payroll-rol-detail-panel',
  standalone: true,
  imports: [RouterLink, CardModule],
  styles: [`
    .boxes { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: .5rem; }
    .box { border: 1px solid var(--cui-border-color, #dee2e6); border-radius: .375rem; padding: .3rem .5rem; }
    .box small { display: block; color: var(--cui-secondary-color, #6c757d); font-size: .7rem; }
    .box.total { border-color: var(--cui-primary, #321fdb); font-weight: 600; }
  `],
  template: `
<c-card class="mt-3">
  <c-card-header class="d-flex flex-wrap justify-content-between align-items-center gap-2">
    <div class="d-flex flex-wrap align-items-center gap-2">
      <div class="btn-group btn-group-sm" role="group" aria-label="Detalle">
        <button type="button" class="btn" [class.btn-primary]="showGeneral()" [class.btn-outline-primary]="!showGeneral()"
                (click)="mode = 'general'">General</button>
        <button type="button" class="btn" [class.btn-primary]="!showGeneral()" [class.btn-outline-primary]="showGeneral()"
                (click)="mode = 'employee'" [disabled]="!row">Colaborador elegido</button>
      </div>
      @if (showGeneral()) {
        <span>Detalle · General <small class="text-secondary">({{ rows.length }} colaboradores)</small></span>
      } @else {
        <span>{{ row!.slip.employee.name }} <small class="text-secondary">· {{ row!.slip.employee.taxId }} · {{ row!.slip.workedDays }} día(s)</small></span>
      }
    </div>
    @if (!showGeneral()) {
      <span class="small">
        @if (showPayment) { <span class="me-2">{{ PAY[row!.slip.paymentStatus].label }}</span> }
        <a [routerLink]="['/payroll/payslips', row!.slip.id]">Ver rol (PDF y correo)</a>
      </span>
    }
  </c-card-header>
  <c-card-body>
    <div class="boxes">
      @for (b of boxes; track b.label) {
        <div class="box" [class.total]="b.calc === 'net'"><small>{{ b.label }}</small><span class="font-monospace">{{ money(value(b.calc)) }}</span></div>
      }
    </div>
  </c-card-body>
</c-card>`,
})
export class RolDetailPanelComponent {
  /** Las filas de la tabla (con el filtro de grupo): «General» las suma. */
  @Input({ required: true }) rows: RolRow[] = [];
  /** El colaborador elegido; al elegir uno se muestra el suyo. */
  @Input() set row(v: RolRow | null) {
    if (v && v.slip.employeeId !== this._row?.slip.employeeId) this.mode = 'employee';
    this._row = v;
  }
  get row(): RolRow | null { return this._row; }
  @Input() showPayment = false;
  private _row: RolRow | null = null;
  mode: 'general' | 'employee' = 'general';

  showGeneral(): boolean { return this.mode === 'general' || !this.row; }
  value(key: string): number {
    return this.showGeneral() ? this.rows.reduce((s, r) => s + Number(r.calc[key] ?? 0), 0) : Number(this.row!.calc[key] ?? 0);
  }
  readonly boxes = ROL_DETAIL;
  readonly money = money;
  readonly PAY = PAYMENT_STATUS;
}
