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
    <span>{{ row.slip.employee.name }} <small class="text-secondary">· {{ row.slip.employee.taxId }} · {{ row.slip.workedDays }} día(s)</small></span>
    <span class="small">
      @if (showPayment) { <span class="me-2">{{ PAY[row.slip.paymentStatus].label }}</span> }
      <a [routerLink]="['/payroll/payslips', row.slip.id]">Ver rol (PDF y correo)</a>
    </span>
  </c-card-header>
  <c-card-body>
    <div class="boxes">
      @for (b of boxes; track b.label) {
        <div class="box" [class.total]="b.calc === 'net'"><small>{{ b.label }}</small><span class="font-monospace">{{ money(row.calc[b.calc]) }}</span></div>
      }
    </div>
  </c-card-body>
</c-card>`,
})
export class RolDetailPanelComponent {
  @Input({ required: true }) row!: RolRow;
  @Input() showPayment = false;
  readonly boxes = ROL_DETAIL;
  readonly money = money;
  readonly PAY = PAYMENT_STATUS;
}
