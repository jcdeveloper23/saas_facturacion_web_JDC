import { Component, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TableModule } from '@coreui/angular';

import { formatQty } from '../shared/inventory-math';
import { StockDocument, costPerLineUnit, lineValue } from './stock-document.model';
import { relatedTypeLabel } from './stock-lookups.service';

/** Datos y líneas de un documento de inventario (`stock_document_info_card.dart`). */
@Component({
  selector: 'app-stock-document-info',
  standalone: true,
  imports: [CommonModule, TableModule],
  template: `
@if (d(); as doc) {
  <dl class="row small mb-3">
    <dt class="col-sm-2">Fecha</dt><dd class="col-sm-4">{{ doc.date | date:'dd/MM/yyyy' }}</dd>
    <dt class="col-sm-2">Almacén</dt><dd class="col-sm-4">{{ doc.warehouseCode }} · {{ doc.warehouseName }}</dd>
    <dt class="col-sm-2">Motivo</dt><dd class="col-sm-4">{{ doc.reason }}</dd>
    <dt class="col-sm-2">Hecho por</dt><dd class="col-sm-4">{{ doc.createdByName }} · {{ doc.createdAt | date:'dd/MM/yyyy HH:mm' }}</dd>
    @if (doc.supplierName) { <dt class="col-sm-2">Proveedor</dt><dd class="col-sm-4">{{ doc.supplierName }}</dd> }
    @if (doc.relatedDocNumber) {
      <dt class="col-sm-2">Relacionado</dt><dd class="col-sm-4">{{ related(doc.relatedDocType) }} {{ doc.relatedDocNumber }}</dd>
    }
    @if (doc.accountCode) { <dt class="col-sm-2">Cuenta contable</dt><dd class="col-sm-4">{{ doc.accountCode }} · {{ doc.accountName }}</dd> }
    @if (doc.journalEntryId || entryLabel()) {
      <dt class="col-sm-2">Asiento</dt><dd class="col-sm-4">{{ entryLabel() || 'Generado' }}</dd>
    } @else if (doc.status === 'applied' && doc.accountCode) {
      <dt class="col-sm-2">Asiento</dt><dd class="col-sm-4 text-muted">Pendiente (lo genera el servidor)</dd>
    }
    @if (doc.replacesNumber) { <dt class="col-sm-2">Reemplaza a</dt><dd class="col-sm-4">{{ doc.replacesNumber }}</dd> }
    @if (doc.quick) { <dt class="col-sm-2">Modo</dt><dd class="col-sm-4">Toma física rápida</dd> }
    @if (doc.notes) { <dt class="col-sm-2">{{ doc.type === 'receipt' ? 'Observación' : 'Notas' }}</dt><dd class="col-sm-10">{{ doc.notes }}</dd> }
  </dl>
  <div class="table-responsive">
    <table cTable small class="mb-0" style="font-size:.82rem">
      <thead class="table-light">
        <tr>
          <th>Código</th><th>Nombre / detalle</th><th>Unidad</th>
          <th class="text-end">{{ doc.type === 'physicalCount' ? 'Contado' : 'Cantidad' }}</th>
          <th class="text-end">Antes</th><th class="text-end">Después</th><th class="text-end">Cambio</th>
          <th class="text-end">Costo u.</th><th class="text-end">Valor</th>
        </tr>
      </thead>
      <tbody>
        @for (l of doc.lines; track l.productId) {
          <tr>
            <td class="font-monospace text-muted">{{ l.sku }}</td>
            <td>{{ l.name }} @if (l.note) { <div class="small text-muted">{{ l.note }}</div> }</td>
            <td>{{ l.unitName || '-' }}</td>
            <td class="text-end">{{ fmt(l.qty) }}</td>
            <td class="text-end">{{ fmt(l.qtyBefore) }}</td>
            <td class="text-end">{{ fmt(l.qtyAfter) }}</td>
            <td class="text-end" [class.text-danger]="l.qtyDelta < 0" [class.text-success]="l.qtyDelta > 0">{{ fmt(l.qtyDelta) }}</td>
            <td class="text-end">$ {{ unitCost(l) | number:'1.2-4' }}</td>
            <td class="text-end">$ {{ value(l) | number:'1.2-2' }}</td>
          </tr>
        } @empty {
          <tr><td colspan="9" class="text-center text-muted py-3">Sin líneas aplicadas.</td></tr>
        }
      </tbody>
      <tfoot>
        <tr>
          <td colspan="8" class="text-end fw-semibold">{{ doc.type === 'physicalCount' ? 'Valor neto de las diferencias' : 'Total' }}</td>
          <td class="text-end fw-semibold">$ {{ doc.totalCost | number:'1.2-2' }}</td>
        </tr>
      </tfoot>
    </table>
  </div>
}
  `,
})
export class StockDocumentInfoComponent {
  readonly d = input<StockDocument | null>(null);
  /** «N° 123» del asiento, si se pudo leer. */
  readonly entryLabel = input('');

  readonly fmt = formatQty;
  readonly related = relatedTypeLabel;
  readonly unitCost = costPerLineUnit;
  readonly value = lineValue;
}
