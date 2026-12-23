import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule, ModalModule, SpinnerModule, TableModule } from '@coreui/angular';

import { matchesQuery } from '../shared/inventory-math';
import { toDateOrNull } from './waybill.model';
import { WaybillRow } from './waybills.service';

/** Elegir una factura autorizada como sustento (y origen de destinatario y artículos). */
@Component({
  selector: 'app-waybill-invoice-picker',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, ModalModule, SpinnerModule, TableModule],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && closed.emit()" size="lg" scrollable>
  <c-modal-header><h5 cModalTitle>Factura autorizada</h5></c-modal-header>
  <c-modal-body>
    <input cFormControl sizing="sm" class="mb-2" placeholder="Buscar por número o cliente" (input)="query.set($any($event.target).value)">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!rows().length) {
      <div class="text-center py-4 small text-muted">No hay facturas autorizadas.</div>
    } @else {
      <table cTable small hover class="mb-0" style="font-size:.82rem">
        <thead class="table-light"><tr><th>Número</th><th>Fecha</th><th>Cliente</th><th class="text-end">Total</th></tr></thead>
        <tbody>
          @for (f of rows(); track f.id) {
            <tr role="button" (click)="picked.emit(f)">
              <td class="font-monospace">{{ f.data.fullNumber }}</td>
              <td>{{ date(f.data.date) | date:'dd/MM/yyyy' }}</td>
              <td>{{ f.data.customerName }}</td>
              <td class="text-end">$ {{ f.data.total | number:'1.2-2' }}</td>
            </tr>
          }
        </tbody>
      </table>
    }
  </c-modal-body>
  <c-modal-footer><button cButton color="light" (click)="closed.emit()">Cerrar</button></c-modal-footer>
</c-modal>
  `,
})
export class WaybillInvoicePickerComponent {
  readonly visible = input(false);
  readonly loading = input(false);
  readonly invoices = input<WaybillRow[]>([]);
  readonly picked = output<WaybillRow>();
  readonly closed = output<void>();

  readonly query = signal('');
  readonly rows = computed(() =>
    this.invoices().filter(f => matchesQuery(this.query(), f.data.fullNumber, f.data.customerName, f.data.customerTaxId)).slice(0, 100));

  date(v: unknown): Date | null { return toDateOrNull(v); }
}
