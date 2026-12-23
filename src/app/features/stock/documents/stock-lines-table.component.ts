import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule, FormModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { formatQty, round2 } from '../shared/inventory-math';
import { valuationCost } from './stock-document.model';
import {
  FormLine, StockUnitOption, lineBaseQty, lineTotal, stockUnitOptions, unitLabel, withUnit
} from './stock-line-units';

/**
 * Las líneas del ingreso o la baja: código, nombre, stock en el almacén,
 * unidad, cantidad, costo, detalle y valor (`stock_line_tile.dart`).
 */
@Component({
  selector: 'app-stock-lines-table',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, FormModule, TableModule, IconModule],
  template: `
<div class="table-responsive">
  <table cTable small class="mb-0 align-middle" style="font-size:.82rem">
    <thead class="table-light">
      <tr>
        <th>Código</th><th>Nombre / detalle</th><th class="text-end">Stock</th>
        <th style="width:150px">Unidad</th><th style="width:100px">Cantidad</th>
        <th style="width:120px">{{ receipt() ? 'Costo' : 'Costo (prom.)' }}</th>
        <th class="text-end">Valor</th><th></th>
      </tr>
    </thead>
    <tbody>
      @for (l of lines(); track l.item.id; let i = $index) {
        <tr>
          <td class="font-monospace text-muted">{{ l.item.sku }}</td>
          <td>
            <div>{{ l.item.name }}</div>
            <input cFormControl sizing="sm" class="mt-1" placeholder="Detalle (opcional)" [disabled]="disabled()"
                   [ngModel]="l.note" (ngModelChange)="patch(i, { note: $event })">
          </td>
          <td class="text-end" [class.text-danger]="short(l)">
            {{ stockOf(l) === null ? '…' : fmt(stockOf(l)!) }}
          </td>
          <td>
            @if (options(l).length > 1) {
              <select cSelect sizing="sm" [disabled]="disabled()" [ngModel]="l.unit.code" (ngModelChange)="setUnit(i, l, $event)">
                @for (o of options(l); track o.code) { <option [value]="o.code">{{ label(o) }}</option> }
              </select>
            } @else {
              <span class="text-muted">{{ l.unit.name }}</span>
            }
          </td>
          <td><input cFormControl sizing="sm" inputmode="decimal" [disabled]="disabled()" [ngModel]="l.qty" (ngModelChange)="patch(i, { qty: $event })"></td>
          <td>
            @if (receipt()) {
              <input cFormControl sizing="sm" inputmode="decimal" [disabled]="disabled()" [ngModel]="l.cost" (ngModelChange)="patch(i, { cost: $event })">
            } @else {
              <span class="text-muted">$ {{ avg(l) | number:'1.2-4' }}</span>
            }
          </td>
          <td class="text-end">$ {{ total(l) | number:'1.2-2' }}</td>
          <td class="text-end">
            <button cButton color="danger" variant="ghost" size="sm" [disabled]="disabled()" (click)="removed.emit(i)"><svg cIcon name="cilTrash"></svg></button>
          </td>
        </tr>
      }
    </tbody>
    <tfoot>
      <tr><td colspan="6" class="text-end fw-semibold">Total</td><td class="text-end fw-semibold">$ {{ sum() | number:'1.2-2' }}</td><td></td></tr>
    </tfoot>
  </table>
</div>
  `,
})
export class StockLinesTableComponent {
  readonly lines = input<FormLine[]>([]);
  readonly receipt = input(true);
  readonly disabled = input(false);
  /** Existencias de cada artículo en el almacén elegido (unidades de venta). */
  readonly stock = input<Map<string, number>>(new Map());
  readonly changed = output<{ index: number; line: FormLine }>();
  readonly removed = output<number>();

  readonly fmt = formatQty;
  readonly label = unitLabel;
  readonly sum = computed(() => round2(this.lines().reduce((s, l) => s + lineTotal(l, this.receipt()), 0)));

  options(l: FormLine): StockUnitOption[] { return stockUnitOptions(l.item); }
  avg(l: FormLine): number { return valuationCost(l.item) * l.unit.factor; }
  total(l: FormLine): number { return lineTotal(l, this.receipt()); }
  stockOf(l: FormLine): number | null { return this.stock().get(l.item.id) ?? null; }
  short(l: FormLine): boolean {
    const s = this.stockOf(l);
    return !this.receipt() && s !== null && lineBaseQty(l) > s + 1e-9;
  }

  patch(index: number, p: Partial<FormLine>): void {
    this.changed.emit({ index, line: { ...this.lines()[index], ...p } });
  }

  setUnit(index: number, l: FormLine, code: string): void {
    const next = this.options(l).find(o => o.code === code);
    if (next) this.changed.emit({ index, line: withUnit(l, next) });
  }
}
