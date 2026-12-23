import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { parseQty, round2 } from '../shared/inventory-math';
import { ComboItem, ComboProduct, unitCostOf } from './combo.model';

export interface ComboItemRow { item: ComboItem; qty: string; }

/** Componentes del combo: cantidad, precio, IVA, costo unitario, costo total y stock. */
@Component({
  selector: 'app-combo-items-table',
  standalone: true,
  imports: [CommonModule, ButtonModule, TableModule, IconModule],
  template: `
<table cTable small class="mt-2 mb-0" style="font-size:.82rem">
  <thead class="table-light"><tr><th>Artículo</th><th style="width:110px">Cantidad</th><th class="text-end">Precio</th><th class="text-end">IVA</th>
    <th class="text-end">Costo u.</th><th class="text-end">Costo total</th><th class="text-end">Stock</th><th></th></tr></thead>
  <tbody>
    @for (r of rows(); track r.item.productId; let i = $index) {
      @let c = components().get(r.item.productId);
      <tr>
        <td><span class="font-monospace text-muted me-1">{{ r.item.sku }}</span>{{ r.item.name }}
          @if (!c) { <span class="text-danger small ms-1">(ya no existe)</span> }
          @else if (!c.isActive) { <span class="text-warning small ms-1">(inactivo)</span> }</td>
        <td><input class="form-control form-control-sm" inputmode="decimal" [disabled]="readOnly()" [value]="r.qty" (input)="qtyChange.emit({ index: i, value: $any($event.target).value })"></td>
        <td class="text-end">{{ c ? ('$ ' + (c.salePrice | number:'1.2-2')) : '—' }}</td>
        <td class="text-end">{{ c ? c.taxRate + ' %' : '—' }}</td>
        <td class="text-end">{{ c ? ('$ ' + (cost(c) | number:'1.2-4')) : '—' }}</td>
        <td class="text-end">{{ c ? ('$ ' + (total(r, c) | number:'1.2-2')) : '—' }}</td>
        <td class="text-end">{{ c && c.trackStock ? c.stockQty : '—' }}</td>
        <td class="text-end">@if (!readOnly()) { <button cButton color="danger" variant="ghost" size="sm" title="Quitar" (click)="removed.emit(i)"><svg cIcon name="cilTrash"></svg></button> }</td>
      </tr>
    }
  </tbody>
</table>
  `,
})
export class ComboItemsTableComponent {
  readonly rows = input<ComboItemRow[]>([]);
  readonly components = input(new Map<string, ComboProduct>());
  readonly readOnly = input(false);
  readonly qtyChange = output<{ index: number; value: string }>();
  readonly removed = output<number>();

  cost(c: ComboProduct): number { return unitCostOf(c); }
  total(r: ComboItemRow, c: ComboProduct): number { return round2((parseQty(r.qty) ?? 0) * unitCostOf(c)); }
}
