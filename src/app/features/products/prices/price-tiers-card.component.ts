import { Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FormModule, TableModule } from '@coreui/angular';

import { priceListLabel } from '../models/price-list';
import { PriceTierFields, PriceTiersEditor } from './price-tiers-editor';

/**
 * Las 4 listas de la ficha en una tabla (precio sin IVA, con IVA, % de
 * ganancia y descuento máximo), como `product_prices_card.dart` de Conectate.
 * El estado vive en el `PriceTiersEditor` del formulario; cada cambio avisa
 * con `changed` (la lista 1 es el `salePrice`).
 */
@Component({
  selector: 'app-price-tiers-card',
  standalone: true,
  imports: [FormsModule, FormModule, TableModule],
  template: `
<div class="table-responsive">
  <table cTable small class="mb-1 align-middle" style="min-width:560px">
    <thead>
      <tr class="small text-muted">
        <th style="width:12%">Lista</th>
        <th>Precio sin IVA</th>
        <th>Con IVA ({{ editor().vatPct }}%)</th>
        <th>% Ganancia</th>
        <th>Desc. máx. %</th>
      </tr>
    </thead>
    <tbody>
      @for (r of editor().rows; track r.list) {
        <tr>
          <td class="fw-medium small">{{ label(r.list) }}@if (r.list === 1) { <span class="text-muted"> · P.V.P.</span> }</td>
          <td>
            <div class="input-group input-group-sm"><span class="input-group-text">$</span>
              <input cFormControl inputmode="decimal" [disabled]="readOnly()" [ngModelOptions]="{ standalone: true }" [ngModel]="r.price"
                     (ngModelChange)="r.price = $event; editor().onPrice(r.list); changed.emit()"></div>
          </td>
          <td>
            <div class="input-group input-group-sm"><span class="input-group-text">$</span>
              <input cFormControl inputmode="decimal" [disabled]="readOnly()" [ngModelOptions]="{ standalone: true }" [ngModel]="r.withTax"
                     (ngModelChange)="r.withTax = $event; editor().onWithTax(r.list); changed.emit()"></div>
          </td>
          <td>
            <div class="input-group input-group-sm">
              <input cFormControl inputmode="decimal" [disabled]="readOnly()" [ngModelOptions]="{ standalone: true }" [ngModel]="r.margin"
                     [class.text-danger]="negative(r)" (ngModelChange)="r.margin = $event; editor().onMargin(r.list); changed.emit()">
              <span class="input-group-text">%</span></div>
          </td>
          <td>
            <div class="input-group input-group-sm">
              <input cFormControl inputmode="decimal" placeholder="Sin tope" [disabled]="readOnly()" [ngModelOptions]="{ standalone: true }" [ngModel]="r.maxDiscount"
                     (ngModelChange)="r.maxDiscount = $event; changed.emit()">
              <span class="input-group-text">%</span></div>
          </td>
        </tr>
      }
    </tbody>
  </table>
</div>
<div class="small text-muted">
  La lista 1 es el P.V.P. % de ganancia sobre el costo ({{ averageCost() > 0 ? 'promedio' : 'de la ficha' }}):
  al cambiarlo se recalcula el precio, y al cambiar el precio, el %. Desc. máx. vacío = sin tope.
  Una lista sin precio toma el de la lista 1.
</div>
  `,
})
export class PriceTiersCardComponent {
  editor = input.required<PriceTiersEditor>();
  averageCost = input(0);
  readOnly = input(false);
  changed = output<void>();

  readonly label = priceListLabel;

  negative(r: PriceTierFields): boolean { return parseFloat(String(r.margin).replace(',', '.')) < 0; }
}
