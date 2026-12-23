import { Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CardModule, FormModule, GridModule } from '@coreui/angular';

import { PRICE_LIST_NUMBERS, priceListLabel } from '../../products/models/price-list';
import { parseQty } from '../shared/inventory-math';
import {
  PRICE_AMOUNT_TYPE_LABELS, PRICE_BASE_LABELS, PRICE_DIRECTION_LABELS, PriceAmountType, PriceBase, PriceDirection,
  PriceRule, isPercent
} from './price-rule';

/**
 * Paso 2: qué listas cambian y cómo (como Migo): tipo de incremento, por
 * valor o porcentaje, y sobre el P.V.P. actual o el precio por método.
 */
@Component({
  selector: 'app-price-rule-card',
  standalone: true,
  imports: [FormsModule, CardModule, FormModule, GridModule],
  template: `
<c-card class="border-0 shadow-sm h-100"><c-card-body>
  <h6 class="small fw-semibold text-uppercase text-muted">2. Cálculo</h6>
  <label cLabel class="small mb-0">Listas que afecta</label>
  <div class="d-flex flex-wrap gap-3 mb-2">
    @for (n of listNumbers; track n) {
      <c-form-check>
        <input cFormCheckInput type="checkbox" [id]="'pl' + n" [checked]="rule().lists.includes(n)" (change)="toggle(n, $any($event.target).checked)">
        <label cFormCheckLabel [for]="'pl' + n" class="small">{{ label(n) }}</label>
      </c-form-check>
    }
  </div>
  <c-row class="g-2">
    <c-col md="3">
      <label cLabel class="small">Tipo de incremento</label>
      <select cSelect sizing="sm" [ngModel]="rule().direction" (ngModelChange)="set({ direction: $event })">
        @for (d of directions; track d) { <option [value]="d">{{ directionLabels[d] }}</option> }
      </select>
    </c-col>
    <c-col md="3">
      <label cLabel class="small">Por</label>
      <select cSelect sizing="sm" [ngModel]="rule().amountType" (ngModelChange)="set({ amountType: $event })">
        @for (t of amountTypes; track t) { <option [value]="t">{{ amountLabels[t] }}</option> }
      </select>
    </c-col>
    <c-col md="2">
      <label cLabel class="small">{{ percent() ? 'Porcentaje (%)' : 'Valor ($)' }}</label>
      <input cFormControl sizing="sm" inputmode="decimal" [ngModel]="valueText" (ngModelChange)="onValue($event)">
    </c-col>
    <c-col md="4">
      <label cLabel class="small">Sobre</label>
      <select cSelect sizing="sm" [ngModel]="rule().base" (ngModelChange)="set({ base: $event })">
        @for (b of bases; track b) { <option [value]="b">{{ baseLabels[b] }}</option> }
      </select>
    </c-col>
  </c-row>
  <div class="small text-muted mt-2">
    @if (rule().base === 'method') {
      Precio por método = costo (promedio, o el de la ficha) × (1 + % de ganancia de cada lista). Con valor 0 solo se recalcula. Los artículos sin costo no aplican.
    } @else {
      Se aplica al precio sin IVA de cada lista marcada, redondeado a 2 decimales.
    }
  </div>
</c-card-body></c-card>
  `,
})
export class PriceRuleCardComponent {
  rule = input.required<PriceRule>();
  ruleChange = output<PriceRule>();

  readonly listNumbers = PRICE_LIST_NUMBERS;
  readonly label = priceListLabel;
  readonly directionLabels = PRICE_DIRECTION_LABELS;
  readonly amountLabels = PRICE_AMOUNT_TYPE_LABELS;
  readonly baseLabels = PRICE_BASE_LABELS;
  readonly directions = Object.keys(PRICE_DIRECTION_LABELS) as PriceDirection[];
  readonly amountTypes = Object.keys(PRICE_AMOUNT_TYPE_LABELS) as PriceAmountType[];
  readonly bases = Object.keys(PRICE_BASE_LABELS) as PriceBase[];

  valueText = '';

  percent(): boolean { return isPercent(this.rule()); }

  set(patch: Partial<PriceRule>): void { this.ruleChange.emit({ ...this.rule(), ...patch }); }

  toggle(n: number, on: boolean): void {
    const s = new Set(this.rule().lists);
    if (on) s.add(n); else s.delete(n);
    this.set({ lists: [...s] });
  }

  onValue(text: string): void {
    this.valueText = text;
    this.set({ value: parseQty(text) ?? 0 });
  }
}
