import { Component, computed, input, model, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule, GridModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { ItemPickerComponent, PickableItem } from '../shared/item-picker.component';
import { StockAccountFieldComponent } from './stock-account-field.component';
import { StockAccount, StockRelatedDoc, StockSupplier, relatedTypeLabel } from './stock-lookups.service';
import { StockRelatedPickerComponent } from './stock-related-picker.component';

/**
 * Cuenta contable y, según el documento, el proveedor (ingreso) o la compra o
 * el ingreso relacionado (baja). Réplica de `stock_parties_card.dart`.
 */
@Component({
  selector: 'app-stock-parties-fields',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, GridModule, IconModule, ItemPickerComponent, StockRelatedPickerComponent, StockAccountFieldComponent],
  template: `
<c-row class="g-3">
  <c-col md="6">
    @if (isReceipt()) {
      <label cLabel class="small fw-semibold">Proveedor (opcional)</label>
      @if (supplier(); as s) {
        <div class="input-group input-group-sm">
          <input cFormControl sizing="sm" [value]="s.name" readonly>
          <button cButton color="secondary" variant="outline" [disabled]="disabled()" (click)="supplier.set(null)">Quitar</button>
        </div>
      } @else {
        <app-item-picker [items]="supplierItems()" [disabled]="disabled()" placeholder="Buscar proveedor por nombre o RUC…"
                         (picked)="pickSupplier($event)"></app-item-picker>
      }
    } @else {
      <label cLabel class="small fw-semibold">Compra o ingreso relacionado (opcional)</label>
      <div class="input-group input-group-sm">
        <input cFormControl sizing="sm" readonly [value]="relatedText()" placeholder="Opcional">
        @if (related()) {
          <button cButton color="secondary" variant="outline" [disabled]="disabled()" (click)="related.set(null)">Quitar</button>
        }
        <button cButton color="primary" variant="outline" [disabled]="disabled()" (click)="pickerOpen.set(true)">Elegir…</button>
      </div>
    }
  </c-col>
  <c-col md="6">
    <app-stock-account-field [accounts]="accounts()" [disabled]="disabled()" [noDefault]="noDefaultAccount()"
                             [(account)]="account"></app-stock-account-field>
  </c-col>
</c-row>
<app-stock-related-picker [visible]="pickerOpen()" (closed)="pickerOpen.set(false)" (picked)="onRelated($event)"></app-stock-related-picker>
  `,
})
export class StockPartiesFieldsComponent {
  readonly isReceipt = input(true);
  readonly disabled = input(false);
  readonly accounts = input<StockAccount[]>([]);
  readonly suppliers = input<StockSupplier[]>([]);
  readonly noDefaultAccount = input(false);
  readonly account = model<StockAccount | null>(null);
  readonly supplier = model<{ id: string; name: string } | null>(null);
  readonly related = model<StockRelatedDoc | null>(null);
  /** Se eligió un relacionado (para ofrecer cargar sus artículos). */
  readonly relatedPicked = output<StockRelatedDoc>();

  readonly pickerOpen = signal(false);

  readonly supplierItems = computed<PickableItem[]>(() =>
    this.suppliers().map(s => ({ id: s.id, sku: s.taxId, name: s.name })));
  readonly relatedText = computed(() => {
    const r = this.related();
    return r ? `${relatedTypeLabel(r.type)} ${r.number}${r.party ? ' · ' + r.party : ''}` : '';
  });

  pickSupplier(p: PickableItem): void { this.supplier.set({ id: p.id, name: p.name }); }

  onRelated(d: StockRelatedDoc): void {
    this.pickerOpen.set(false);
    this.related.set(d);
    this.relatedPicked.emit(d);
  }
}
