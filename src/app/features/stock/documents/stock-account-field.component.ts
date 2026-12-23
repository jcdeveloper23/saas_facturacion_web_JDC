import { Component, computed, input, model } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule } from '@coreui/angular';

import { ItemPickerComponent, PickableItem } from '../shared/item-picker.component';
import { DEFAULT_STOCK_ACCOUNT_NAME } from './stock-document.model';
import { StockAccount } from './stock-lookups.service';

/**
 * La cuenta contable contrapartida del documento: por defecto «Cuenta
 * transitoria inventarios»; si el plan no la tiene, hay que elegirla.
 */
@Component({
  selector: 'app-stock-account-field',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, ItemPickerComponent],
  template: `
<label cLabel class="small fw-semibold">Cuenta contable @if (accounts().length) { <span class="text-danger">*</span> }</label>
@if (account(); as a) {
  <div class="input-group input-group-sm">
    <input cFormControl sizing="sm" [value]="a.code + ' · ' + a.name" readonly>
    <button cButton color="secondary" variant="outline" [disabled]="disabled() || !accounts().length" (click)="account.set(null)">Cambiar</button>
  </div>
} @else if (accounts().length) {
  <app-item-picker [items]="items()" [disabled]="disabled()" placeholder="Buscar cuenta por código o nombre…"
                   (picked)="account.set({ code: $event.sku, name: $event.name })"></app-item-picker>
} @else {
  <input cFormControl sizing="sm" disabled value="No se pudo leer el plan de cuentas">
}
@if (noDefault() && accounts().length && !account()) {
  <div class="small text-warning mt-1">El plan no tiene «{{ defaultName }}»: elige la contrapartida del asiento.</div>
}
  `,
})
export class StockAccountFieldComponent {
  readonly accounts = input<StockAccount[]>([]);
  readonly disabled = input(false);
  readonly noDefault = input(false);
  readonly account = model<StockAccount | null>(null);

  readonly defaultName = DEFAULT_STOCK_ACCOUNT_NAME;
  readonly items = computed<PickableItem[]>(() => this.accounts().map(a => ({ id: a.code, sku: a.code, name: a.name })));
}
