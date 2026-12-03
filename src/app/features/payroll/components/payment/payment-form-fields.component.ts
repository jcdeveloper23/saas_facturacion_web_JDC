import { Component, Input, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Subscription } from 'rxjs';
import { AlertModule, FormModule, GridModule } from '@coreui/angular';

import { BankAccountsService } from '../../../accounting/services/bank-accounts.service';
import { ChartOfAccountsService } from '../../../accounting/services/chart-of-accounts.service';
import { BankAccount } from '../../../accounting/models/bank-account.interface';
import { Account } from '../../../accounting/models/account.interface';

/** Forma de pago del sistema actual (NOMINA_ROL_PAGO.md §4). */
export interface PaymentFormValue {
  form: 'cash' | 'transfer' | 'cheque';
  cashAccountCode: string;
  bankAccountId: string;
  /** Transferencia: número de comprobante (va en `reference`). */
  voucherNumber: string;
  destinationAccount: string;
  chequeNumber: string;
}

export const newPaymentForm = (): PaymentFormValue => ({
  form: 'transfer', cashAccountCode: '', bankAccountId: '', voucherNumber: '', destinationAccount: '', chequeNumber: '',
});

/** Lo que va a payPayrollRun (origen, forma, referencia y cuenta destino), o el aviso de lo que falta. */
export function paymentFormPayload(f: PaymentFormValue):
  { ok: true; source: Record<string, unknown>; extra: { paymentForm: PaymentFormValue['form']; reference?: string; destinationAccount?: string } }
  | { ok: false; error: string } {
  if (f.form === 'cash') {
    if (!f.cashAccountCode.trim()) return { ok: false, error: 'Elige la cuenta de caja.' };
    return { ok: true, source: { paymentMode: 'account', creditAccountCode: f.cashAccountCode.trim() }, extra: { paymentForm: 'cash' } };
  }
  if (!f.bankAccountId) return { ok: false, error: 'Elige el banco de origen.' };
  const source = { paymentMode: 'bank', bankAccountId: f.bankAccountId, paymentMethodCode: '20' };
  if (f.form === 'cheque') {
    if (!f.chequeNumber.trim()) return { ok: false, error: 'Escribe el número de cheque.' };
    return { ok: true, source: { ...source, chequeNumber: f.chequeNumber.trim() }, extra: { paymentForm: 'cheque' } };
  }
  return {
    ok: true, source,
    extra: {
      paymentForm: 'transfer',
      ...(f.voucherNumber.trim() ? { reference: f.voucherNumber.trim() } : {}),
      ...(f.destinationAccount.trim() ? { destinationAccount: f.destinationAccount.trim() } : {}),
    },
  };
}

/** Efectivo (cuenta de caja del plan), transferencia (banco, comprobante, cuenta destino) o cheque. */
@Component({
  selector: 'app-payroll-payment-form-fields',
  standalone: true,
  imports: [FormsModule, AlertModule, FormModule, GridModule],
  template: `
<c-row class="g-2">
  <c-col md="4">
    <label cLabel>Forma de pago *</label>
    <select cSelect [(ngModel)]="value.form">
      <option value="cash">Efectivo</option>
      <option value="transfer">Transferencia bancaria</option>
      <option value="cheque">Cheque</option>
    </select>
  </c-col>
  @if (value.form === 'cash') {
    <c-col md="8">
      <label cLabel>Cuenta de caja *</label>
      <select cSelect [(ngModel)]="value.cashAccountCode">
        <option value="">Elegir</option>
        @for (a of cashAccounts(); track a.id) { <option [value]="a.code">{{ a.code }} · {{ a.name }}</option> }
      </select>
    </c-col>
  } @else {
    <c-col md="8">
      <label cLabel>Banco origen *</label>
      <select cSelect [(ngModel)]="value.bankAccountId">
        <option value="">Elegir</option>
        @for (b of banks(); track b.id) { <option [value]="b.id">{{ b.bankName }} {{ b.accountNumber }}</option> }
      </select>
    </c-col>
    @if (value.form === 'transfer') {
      <c-col md="6"><label cLabel>Número comprobante</label><input cFormControl [(ngModel)]="value.voucherNumber" maxlength="120" /></c-col>
      <c-col md="6"><label cLabel>Número cuenta destino</label><input cFormControl [(ngModel)]="value.destinationAccount" maxlength="40" /></c-col>
    } @else {
      <c-col md="6"><label cLabel>Número de cheque *</label><input cFormControl [(ngModel)]="value.chequeNumber" maxlength="30" /></c-col>
    }
  }
  @if (loadError()) { <c-col md="12"><c-alert color="warning" class="py-2 small mb-0">{{ loadError() }}</c-alert></c-col> }
</c-row>`,
})
export class PaymentFormFieldsComponent implements OnInit, OnDestroy {
  @Input({ required: true }) value!: PaymentFormValue;

  private bankSvc = inject(BankAccountsService);
  private chartSvc = inject(ChartOfAccountsService);
  private sub = new Subscription();
  readonly banks = signal<BankAccount[]>([]);
  readonly cashAccounts = signal<Account[]>([]);
  readonly loadError = signal('');

  ngOnInit(): void {
    const fail = () => this.loadError.set('No se pudieron leer las cuentas de banco o el plan de cuentas.');
    this.sub.add(this.bankSvc.getBankAccounts().subscribe({
      next: (b) => this.banks.set(b.filter((x) => x.isActive && !!x.linkedGlCode)), error: fail,
    }));
    this.sub.add(this.chartSvc.getActiveMovementAccounts().subscribe({
      next: (a) => {
        // Las de caja primero (y la que se llama «Caja» por defecto); el resto también se puede elegir.
        const isCash = (x: Account) => /caja/i.test(x.name);
        const sorted = [...a.filter(isCash), ...a.filter((x) => !isCash(x))];
        this.cashAccounts.set(sorted);
        if (!this.value.cashAccountCode) {
          const def = a.find((x) => x.name.trim().toLowerCase() === 'caja') ?? a.find((x) => /^caja/i.test(x.name.trim()));
          if (def) this.value.cashAccountCode = def.code;
        }
      },
      error: fail,
    }));
  }

  ngOnDestroy(): void { this.sub.unsubscribe(); }
}
