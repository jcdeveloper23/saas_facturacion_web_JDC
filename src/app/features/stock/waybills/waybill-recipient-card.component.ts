import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule, CardModule, FormModule, GridModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { ItemPickerComponent, PickableItem } from '../shared/item-picker.component';
import { parseQty } from '../shared/inventory-math';
import {
  FREQUENT_TRANSFER_REASONS, WAYBILL_ID_TYPES, WAYBILL_ID_TYPE_CODES, WaybillItem, WaybillRecipient, blankItem
} from './waybill.model';

/** Un destinatario de la guía: a quién, adónde, por qué, su factura de sustento y sus artículos. */
@Component({
  selector: 'app-waybill-recipient-card',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, CardModule, FormModule, GridModule, IconModule, ItemPickerComponent],
  template: `
@let r = recipient();
<c-card class="border shadow-none mb-3">
  <c-card-header class="py-2 d-flex align-items-center gap-2">
    <span class="small fw-semibold text-uppercase text-muted">Destinatario {{ index() + 1 }}</span>
    @if (!readOnly()) {
      <button cButton color="secondary" variant="ghost" size="sm" class="ms-auto" (click)="linkInvoice.emit()">
        <svg cIcon name="cilFile" class="me-1"></svg>{{ r.numDocSustento ? 'Cambiar factura' : 'Vincular factura' }}
      </button>
      <button cButton color="danger" variant="ghost" size="sm" (click)="remove.emit()"><svg cIcon name="cilTrash"></svg></button>
    }
  </c-card-header>
  <c-card-body class="p-3">
    <fieldset [disabled]="readOnly()">
    <c-row class="g-2">
      <c-col md="5"><label cLabel class="small">Razón social</label><input cFormControl sizing="sm" [(ngModel)]="r.razonSocialDestinatario"></c-col>
      <c-col md="3">
        <label cLabel class="small">Tipo de identificación</label>
        <select cSelect sizing="sm" [(ngModel)]="r.tipoIdentificacionDestinatario">
          @for (c of idTypes; track c) { <option [value]="c">{{ idLabels[c] }}</option> }
        </select>
      </c-col>
      <c-col md="4"><label cLabel class="small">Identificación</label><input cFormControl sizing="sm" [(ngModel)]="r.identificacionDestinatario"></c-col>
      <c-col md="8"><label cLabel class="small">Dirección de destino</label><input cFormControl sizing="sm" [(ngModel)]="r.dirDestinatario"></c-col>
      <c-col md="4"><label cLabel class="small">Correo (para el RIDE)</label><input cFormControl sizing="sm" type="email" [(ngModel)]="r.emailDestinatario"></c-col>
      <c-col md="5">
        <label cLabel class="small">Motivo del traslado</label>
        <input cFormControl sizing="sm" [attr.list]="'reasons-' + index()" [(ngModel)]="r.motivoTraslado">
        <datalist [id]="'reasons-' + index()">@for (m of reasons; track m) { <option [value]="m"></option> }</datalist>
      </c-col>
      <c-col md="5"><label cLabel class="small">Ruta (opcional)</label><input cFormControl sizing="sm" [(ngModel)]="r.ruta"></c-col>
      <c-col md="2"><label cLabel class="small">Estab. destino</label><input cFormControl sizing="sm" maxlength="3" placeholder="001" [(ngModel)]="r.codEstabDestino"></c-col>
    </c-row>
    @if (r.numDocSustento) {
      <div class="small mt-2 p-2 bg-body-secondary rounded d-flex align-items-center">
        <span>Sustento: factura <strong class="font-monospace">{{ r.numDocSustento }}</strong> del {{ r.fechaEmisionDocSustento | date:'dd/MM/yyyy' }}</span>
        @if (!readOnly()) {
          <button cButton color="secondary" variant="ghost" size="sm" class="ms-auto" (click)="clearInvoice()">Quitar</button>
        }
      </div>
    }

    <div class="small fw-semibold text-muted mt-3 mb-1">Artículos</div>
    @for (it of r.items; track $index; let i = $index) {
      <c-row class="g-1 mb-1 align-items-center">
        <c-col md="2"><input cFormControl sizing="sm" placeholder="Código" maxlength="25" [(ngModel)]="it.codigoInterno"></c-col>
        <c-col md="6"><input cFormControl sizing="sm" placeholder="Descripción" [(ngModel)]="it.descripcion"></c-col>
        <c-col md="2"><input cFormControl sizing="sm" placeholder="Cantidad" inputmode="decimal" [ngModel]="it.cantidad || ''" (ngModelChange)="setQty(it, $event)"></c-col>
        <c-col md="2" class="text-end">
          @if (!readOnly()) { <button cButton color="danger" variant="ghost" size="sm" (click)="removeItem(i)"><svg cIcon name="cilTrash"></svg></button> }
        </c-col>
      </c-row>
    }
    </fieldset>
    @if (!readOnly()) {
      <div class="d-flex gap-2 mt-2 align-items-start">
        <div class="flex-grow-1"><app-item-picker [items]="products()" placeholder="Agregar un artículo del catálogo…" (picked)="addProduct($event)"></app-item-picker></div>
        <button cButton color="secondary" variant="outline" size="sm" (click)="r.items.push(blank())">Línea libre</button>
      </div>
    }
  </c-card-body>
</c-card>
  `,
})
export class WaybillRecipientCardComponent {
  readonly recipient = input.required<WaybillRecipient>();
  readonly index = input(0);
  readonly readOnly = input(false);
  readonly products = input<PickableItem[]>([]);
  readonly remove = output<void>();
  readonly linkInvoice = output<void>();

  readonly idTypes = WAYBILL_ID_TYPE_CODES;
  readonly idLabels = WAYBILL_ID_TYPES;
  readonly reasons = FREQUENT_TRANSFER_REASONS;
  readonly blank = blankItem;

  setQty(it: WaybillItem, v: string): void { it.cantidad = parseQty(v) ?? 0; }

  removeItem(i: number): void {
    const r = this.recipient();
    r.items.splice(i, 1);
    if (!r.items.length) r.items.push(blankItem());
  }

  addProduct(p: PickableItem): void {
    const r = this.recipient();
    const blankIdx = r.items.findIndex(i => !i.descripcion.trim() && !i.codigoInterno.trim() && !i.cantidad);
    const item: WaybillItem = { codigoInterno: p.sku, codigoAdicional: '', descripcion: p.name, cantidad: 1, productId: p.id };
    if (blankIdx >= 0) r.items[blankIdx] = item; else r.items.push(item);
  }

  clearInvoice(): void {
    const r = this.recipient();
    r.invoiceId = ''; r.numDocSustento = ''; r.numAutDocSustento = ''; r.fechaEmisionDocSustento = null;
  }
}
