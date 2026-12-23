import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AlertModule, ButtonModule, ModalModule, SpinnerModule, TableModule } from '@coreui/angular';

import { kardexQty } from '../kardex/kardex-entry';
import { StockRecount } from './stock-recount';

/**
 * Muestra el recálculo de stock desde el kardex y, si difiere y se puede,
 * ofrece corregirlo (stock_recount_dialog.dart). Corregir pide `stock.edit`.
 */
@Component({
  selector: 'app-stock-recount-dialog',
  standalone: true,
  imports: [CommonModule, AlertModule, ButtonModule, ModalModule, SpinnerModule, TableModule],
  template: `
<c-modal [visible]="!!recount()" (visibleChange)="!$event && closed.emit()" size="lg">
  <c-modal-header><h5 cModalTitle>Recálculo de stock desde el kardex</h5></c-modal-header>
  <c-modal-body>
    @if (recount(); as r) {
      <p class="small">Se suman todos los movimientos del kardex por bodega y se comparan con las existencias guardadas. Corregir no crea ningún movimiento: el kardex no cambia, solo se ajusta la existencia guardada para que coincida con él.</p>
      <table cTable small class="mb-2" style="font-size:.85rem">
        <thead><tr><th>Bodega</th><th class="text-end">Kardex</th><th class="text-end">Guardado</th></tr></thead>
        <tbody>
          @for (f of r.rows; track f.code) {
            <tr [class.text-danger]="f.differs">
              <td>{{ f.name ? f.code + ' · ' + f.name : f.code }}</td>
              <td class="text-end">{{ qty(f.kardexQty) }}</td>
              <td class="text-end">{{ f.storedQty == null ? '—' : qty(f.storedQty) }}</td>
            </tr>
          }
          <tr class="fw-semibold" [class.text-danger]="r.productDiffers">
            <td>Total del artículo</td>
            <td class="text-end">{{ qty(r.kardexTotal) }}</td>
            <td class="text-end">{{ qty(r.productQty) }}</td>
          </tr>
        </tbody>
      </table>
      @if (r.truncated) {
        <c-alert color="warning" class="small mb-0">El artículo tiene más de 5000 movimientos: la suma está incompleta y no se puede corregir desde aquí.</c-alert>
      } @else if (!r.differs) {
        <c-alert color="success" class="small mb-0">Las existencias coinciden con el kardex.</c-alert>
      } @else if (!canFix()) {
        <c-alert color="warning" class="small mb-0">Hay diferencias. Tu rol no tiene permiso para corregirlas (Inventario › Editar).</c-alert>
      }
      @if (r.withoutWarehouse > 0) {
        <p class="small text-muted mt-2 mb-0">{{ r.withoutWarehouse }} movimiento(s) sin bodega no entran en la suma.</p>
      }
    }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="closed.emit()">{{ fixable() ? 'Cancelar' : 'Cerrar' }}</button>
    @if (fixable()) {
      <button cButton color="primary" [disabled]="saving()" (click)="confirmed.emit()">
        @if (saving()) { <c-spinner size="sm"></c-spinner> } Corregir existencias
      </button>
    }
  </c-modal-footer>
</c-modal>
  `,
})
export class StockRecountDialogComponent {
  readonly recount = input<StockRecount | null>(null);
  readonly canFix = input(false);
  readonly saving = input(false);
  readonly confirmed = output<void>();
  readonly closed = output<void>();

  fixable(): boolean { return !!this.recount()?.canApply && this.canFix(); }
  qty(v: number): string { return kardexQty(v); }
}
