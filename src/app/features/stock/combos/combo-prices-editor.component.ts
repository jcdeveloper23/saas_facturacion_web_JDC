import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TableModule } from '@coreui/angular';

import { PriceTier, marginFromPrice, methodPrice } from '../../products/models/price-list';
import { parseQty, round2 } from '../shared/inventory-math';

/**
 * Las 4 listas de precios del combo (réplica de `combo_prices_editor.dart`).
 * Por fila: % de ganancia sobre el costo calculado, precio sin IVA, con IVA y
 * descuento máximo. Cambiar el % recalcula el precio (costo × (1 + %)); cambiar
 * el precio recalcula el %.
 */
@Component({
  selector: 'app-combo-prices-editor',
  standalone: true,
  imports: [CommonModule, TableModule],
  template: `
<table cTable small class="mb-1" style="font-size:.82rem">
  <thead class="table-light"><tr><th>Lista</th><th style="width:120px">% ganancia</th><th style="width:140px">Precio sin IVA</th><th class="text-end">Con IVA ({{ taxRate() }} %)</th><th style="width:120px">Desc. máx. %</th></tr></thead>
  <tbody>
    @for (t of tiers(); track t.list; let i = $index) {
      <tr>
        <td class="fw-semibold">{{ t.list === 1 ? 'P1 (P.V.P.)' : 'P' + t.list }}</td>
        <td><input class="form-control form-control-sm text-end" inputmode="decimal" [disabled]="readOnly()" [value]="t.marginPct" (change)="setMargin(i, $any($event.target).value)"></td>
        <td><input class="form-control form-control-sm text-end" inputmode="decimal" [disabled]="readOnly()" [value]="t.price" (change)="setPrice(i, $any($event.target).value)"></td>
        <td class="text-end">$ {{ withTax(t.price) | number:'1.2-2' }}</td>
        <td><input class="form-control form-control-sm text-end" inputmode="decimal" [disabled]="readOnly()" [value]="t.maxDiscountPct" (change)="setDiscount(i, $any($event.target).value)"></td>
      </tr>
    }
  </tbody>
</table>
<div class="small text-muted">
  {{ cost() > 0 ? 'El % de ganancia es sobre el costo calculado ($ ' + (cost() | number:'1.2-4') + ').' : 'Agrega componentes con costo para calcular el % de ganancia.' }}
  Desc. máx. 0 = sin tope.
</div>
  `,
})
export class ComboPricesEditorComponent {
  readonly tiers = input.required<PriceTier[]>();
  readonly cost = input(0);
  readonly taxRate = input(15);
  readonly readOnly = input(false);
  readonly tiersChange = output<PriceTier[]>();

  withTax(p: number): number { return round2(p * (1 + this.taxRate() / 100)); }

  private emit(i: number, t: PriceTier): void {
    this.tiersChange.emit(this.tiers().map((x, j) => (j === i ? t : x)));
  }

  setMargin(i: number, v: string): void {
    const m = parseQty(v) ?? 0;
    const t = this.tiers()[i];
    const price = methodPrice(this.cost(), m);
    this.emit(i, price == null ? { ...t, marginPct: m } : { ...t, marginPct: m, price });
  }

  setPrice(i: number, v: string): void {
    const price = parseQty(v) ?? 0;
    const t = this.tiers()[i];
    this.emit(i, { ...t, price, marginPct: marginFromPrice(this.cost(), price) ?? t.marginPct });
  }

  setDiscount(i: number, v: string): void {
    this.emit(i, { ...this.tiers()[i], maxDiscountPct: parseQty(v) ?? 0 });
  }
}
