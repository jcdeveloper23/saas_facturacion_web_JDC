import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormModule, TableModule } from '@coreui/angular';

import { formatQty, matchesQuery, parseQty } from '../../shared/inventory-math';
import { valuationCost } from '../stock-document.model';
import { CountLine, countDiff } from './count.model';

/** La tabla de la toma: stock de bodega frente a stock contado (`physical_count_table.dart`). */
@Component({
  selector: 'app-count-table',
  standalone: true,
  imports: [CommonModule, FormModule, TableModule],
  template: `
<div class="d-flex flex-wrap gap-3 align-items-center small text-muted mb-2">
  <span>Artículos: {{ lines().length }}</span>
  <span>Contados: {{ countedCount() }}</span>
  <span>Con diferencia: {{ diffCount() }}</span>
  <input class="form-control form-control-sm ms-auto" style="max-width:260px" placeholder="Filtrar por código o nombre"
         [value]="query()" (input)="query.set($any($event.target).value)">
</div>
<div class="table-responsive" style="max-height:60vh">
  <table cTable small hover class="mb-0" style="font-size:.82rem">
    <thead class="table-light sticky-top">
      <tr><th>Código</th><th>Nombre</th><th class="text-end">Stock bodega</th><th style="width:120px">Contado</th>
          <th class="text-end">Diferencia</th><th class="text-end">Valor</th></tr>
    </thead>
    <tbody>
      @for (l of visible(); track l.item.id) {
        <tr>
          <td class="font-monospace text-muted">{{ l.item.sku }}</td>
          <td>{{ l.item.name }}</td>
          <td class="text-end">{{ fmt(l.system) }}</td>
          <td>
            <input cFormControl sizing="sm" inputmode="decimal" [disabled]="!editable()"
                   [value]="l.counted === null ? '' : fmt(l.counted)" (change)="onInput(l, $any($event.target).value)">
          </td>
          <td class="text-end" [class.text-danger]="(diff(l) ?? 0) < 0" [class.text-success]="(diff(l) ?? 0) > 0">
            {{ diff(l) === null ? '' : fmt(diff(l)!) }}
          </td>
          <td class="text-end">{{ diff(l) === null ? '' : ('$ ' + (diff(l)! * cost(l) | number:'1.2-2')) }}</td>
        </tr>
      } @empty {
        <tr><td colspan="6" class="text-center text-muted py-4">{{ emptyText() }}</td></tr>
      }
    </tbody>
  </table>
</div>
  `,
})
export class CountTableComponent {
  readonly lines = input<CountLine[]>([]);
  readonly editable = input(true);
  readonly emptyText = input('Sin artículos.');
  readonly counted = output<{ productId: string; value: number | null }>();

  readonly query = signal('');
  readonly fmt = formatQty;
  readonly diff = countDiff;
  readonly visible = computed(() => this.lines().filter(l => matchesQuery(this.query(), l.item.sku, l.item.name)));
  readonly countedCount = computed(() => this.lines().filter(l => l.counted !== null).length);
  readonly diffCount = computed(() => this.lines().filter(l => l.counted !== null && countDiff(l) !== 0).length);

  cost(l: CountLine): number { return valuationCost(l.item); }

  onInput(l: CountLine, text: string): void {
    const v = parseQty(text);
    this.counted.emit({ productId: l.item.id, value: v === null || v < 0 ? null : v });
  }
}
