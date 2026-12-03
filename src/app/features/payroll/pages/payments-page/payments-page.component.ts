import { Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Subscription } from 'rxjs';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../../core/services/notification.service';
import { PayrollTabsComponent } from '../../components/payroll-tabs.component';
import { VoidReasonModalComponent } from '../../components/void-reason-modal.component';
import { NewPaymentModalComponent } from '../../components/payment/new-payment-modal.component';
import { money, periodLabel } from '../../models/payroll.models';
import { DOC_STATUS, PAYMENT_FORM_LABELS, PayrollPayment, dayLabel } from '../../models/payroll-payments.models';
import { amountInWords } from '../../models/amount-in-words';
import { PayrollPaymentsService } from '../../services/payroll-payments.service';
import { payrollErrorMessage } from '../../services/payroll.service';

/** Nómina › Pago de roles (NOMINA_ROL_PAGO.md §4): los pagos, «Nuevo», ver y anular. */
@Component({
  selector: 'app-payroll-payments-page',
  standalone: true,
  templateUrl: './payments-page.component.html',
  imports: [CommonModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, PayrollTabsComponent,
    VoidReasonModalComponent, NewPaymentModalComponent],
})
export class PaymentsPageComponent implements OnInit, OnDestroy {
  private svc = inject(PayrollPaymentsService);
  private notifications = inject(NotificationService);
  private sub: Subscription | null = null;

  readonly payments = signal<PayrollPayment[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly showNew = signal(false);
  readonly viewing = signal<string>('');
  readonly voiding = signal<PayrollPayment | null>(null);
  readonly busy = signal(false);
  readonly limit = 100;

  readonly STATUS = DOC_STATUS;
  readonly FORMS = PAYMENT_FORM_LABELS;
  readonly money = money;
  readonly day = dayLabel;
  readonly period = periodLabel;
  readonly words = amountInWords;
  readonly rows = computed(() => this.payments());

  ngOnInit(): void {
    this.sub = this.svc.recentPayments(this.limit).subscribe({
      next: (p) => { this.payments.set(p); this.error.set(''); this.loading.set(false); },
      error: (err) => { this.error.set(payrollErrorMessage(err)); this.loading.set(false); },
    });
  }

  ngOnDestroy(): void { this.sub?.unsubscribe(); }

  toggleView(id: string): void { this.viewing.set(this.viewing() === id ? '' : id); }

  async confirmVoid(p: PayrollPayment, reason: string): Promise<void> {
    this.busy.set(true);
    try {
      await this.svc.voidPayment(p.id, reason);
      this.notifications.success(`Pago ${p.number} anulado`);
      this.voiding.set(null);
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }
}
