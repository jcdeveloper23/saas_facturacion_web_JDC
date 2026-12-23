import { Component, computed, input } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { TableModule } from '@coreui/angular';

import { priceListLabel } from '../../products/models/price-list';
import { PricePreviewRow, changesList, itemCost } from './price-rule';

/** Paso 3: la tabla que llena «Generar»: costo y, por lista afectada, precio anterior → nuevo. */
@Component({
  selector: 'app-price-preview-table',
  standalone: true,
  imports: [DecimalPipe, TableModule],
  template: `
<div class="table-responsive" style="max-height:55vh">
  <table cTable small hover class="mb-0" style="font-size:.82rem">
    <thead class="table-light sticky-top">
      <tr>
        <th>Referencia / Descripción</th>
        <th class="text-end">Costo</th>
        @for (n of lists(); track n) { <th class="text-end">{{ label(n) }}</th> }
      </tr>
    </thead>
    <tbody>
      @for (r of shown(); track r.item.id) {
        <tr>
          <td><span class="font-monospace me-1">{{ r.item.sku }}</span>{{ r.item.name }}</td>
          <td class="text-end text-muted">{{ cost(r) > 0 ? ('$ ' + (cost(r) | number:'1.2-4')) : '—' }}</td>
          @for (n of lists(); track n) {
            <td class="text-end text-nowrap">
              <span class="text-muted">$ {{ r.before[n] | number:'1.2-2' }}</span>
              <span class="text-muted"> → </span>
              @if (r.after[n] === null) {
                <span class="text-body-tertiary">No aplica</span>
              } @else {
                <span [class.text-success]="up(r, n)" [class.text-danger]="down(r, n)" [class.fw-semibold]="changed(r, n)">
                  $ {{ r.after[n] | number:'1.2-2' }}
                </span>
              }
            </td>
          }
        </tr>
      }
    </tbody>
  </table>
</div>
@if (rows().length > shown().length) {
  <div class="small text-muted p-2">Y {{ rows().length - shown().length }} artículos más, que también se cambian.</div>
}
  `,
})
export class PricePreviewTableComponent {
  /** Tope de filas pintadas: el resto se resume al pie. */
  static readonly MAX_SHOWN = 300;

  rows = input.required<PricePreviewRow[]>();
  lists = input.required<number[]>();

  readonly label = priceListLabel;
  shown = computed(() => this.rows().slice(0, PricePreviewTableComponent.MAX_SHOWN));

  cost(r: PricePreviewRow): number { return itemCost(r.item); }
  changed(r: PricePreviewRow, n: number): boolean { return changesList(r, n); }
  up(r: PricePreviewRow, n: number): boolean { const a = r.after[n]; return a != null && a > (r.before[n] ?? 0) + 0.004; }
  down(r: PricePreviewRow, n: number): boolean { const a = r.after[n]; return a != null && a < (r.before[n] ?? 0) - 0.004; }
}
