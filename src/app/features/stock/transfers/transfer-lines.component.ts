import { Component, computed, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { StockItem } from '../documents/stock-document.model';
import { ItemPickerComponent } from '../shared/item-picker.component';
import { formatQty, parseQty } from '../shared/inventory-math';
import { MAX_TRANSFER_LINES, TransferLine } from './stock-transfer.model';

/** Las líneas de un traspaso: buscador, cantidad, lo disponible en el origen y notas. */
@Component({
  selector: 'app-transfer-lines',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, TableModule, IconModule, ItemPickerComponent],
  template: `
@if (editable()) {
  <div class="mb-2" style="max-width:480px">
    <app-item-picker [items]="items()" [excludeIds]="ids()" [disabled]="lines().length >= max"
      (picked)="add.emit($event)"></app-item-picker>
  </div>
}
<div class="table-responsive">
  <table cTable small class="mb-0 align-middle" style="font-size:.82rem">
    <thead class="table-light">
      <tr>
        <th style="width:130px">Código</th><th>Artículo</th>
        @if (editable()) { <th class="text-end" style="width:120px">En el origen</th> }
        <th class="text-end" style="width:120px">Cantidad</th><th>Notas</th>
        @if (editable()) { <th style="width:40px"></th> }
      </tr>
    </thead>
    <tbody>
      @for (l of lines(); track l.productId) {
        <tr>
          <td class="font-monospace">{{ l.sku }}</td>
          <td>{{ l.name }}</td>
          @if (editable()) {
            <td class="text-end" [class.text-danger]="l.qty > l.available">{{ fmt(l.available) }}</td>
            <td><input cFormControl sizing="sm" class="text-end" inputmode="decimal" [value]="text(l)"
                       (input)="setQty(l, $any($event.target).value)"></td>
            <td><input cFormControl sizing="sm" [value]="l.notes" (input)="l.notes = $any($event.target).value"></td>
            <td><button cButton color="danger" variant="ghost" size="sm" (click)="remove.emit(l)"><svg cIcon name="cilTrash" size="sm"></svg></button></td>
          } @else {
            <td class="text-end">{{ fmt(l.qty) }}</td>
            <td class="text-muted">{{ l.notes }}</td>
          }
        </tr>
      } @empty {
        <tr><td colspan="6" class="text-center text-muted py-3">Agrega los artículos que pasan al destino.</td></tr>
      }
    </tbody>
  </table>
</div>
@if (editable() && short()) {
  <div class="small text-danger mt-2">Hay artículos con más cantidad que lo disponible en el origen: no se podrá aplicar.</div>
}
  `,
})
export class TransferLinesComponent {
  readonly lines = input.required<TransferLine[]>();
  readonly items = input<StockItem[]>([]);
  readonly editable = input(false);
  readonly add = output<StockItem>();
  readonly remove = output<TransferLine>();
  readonly changed = output<void>();

  readonly max = MAX_TRANSFER_LINES;
  readonly ids = computed(() => this.lines().map(l => l.productId));
  fmt = formatQty;

  short(): boolean { return this.lines().some(l => l.qty > l.available); }

  /** Lo escrito, tal cual (para no borrar «0,» mientras se teclea). */
  private texts: Record<string, string> = {};
  text(l: TransferLine): string { return this.texts[l.productId] ?? (l.qty ? formatQty(l.qty) : ''); }

  setQty(l: TransferLine, text: string): void {
    this.texts[l.productId] = text;
    l.qty = parseQty(text) ?? 0;
    this.changed.emit();
  }
}
