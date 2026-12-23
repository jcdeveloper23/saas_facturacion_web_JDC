import { Component, effect, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule, FormModule, GridModule, ModalModule } from '@coreui/angular';

import { LocationValues } from './product-stock.service';
import { WarehouseStock } from './warehouse-stock';

/**
 * Ubicación de un artículo en una bodega: referencia libre (pasillo, zona)
 * más repisa, fila y columna (location_dialog.dart).
 */
@Component({
  selector: 'app-location-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, FormModule, GridModule, ModalModule],
  template: `
<c-modal [visible]="!!stock()" (visibleChange)="!$event && closed.emit()">
  <c-modal-header><h5 cModalTitle>Ubicación en {{ warehouseName() }}</h5></c-modal-header>
  <c-modal-body>
    <label cLabel class="small">Referencia</label>
    <input cFormControl sizing="sm" placeholder="Pasillo, zona…" [(ngModel)]="v().location">
    <c-row class="g-2 mt-1">
      <c-col xs="4"><label cLabel class="small">Repisa</label><input cFormControl sizing="sm" [(ngModel)]="v().shelf"></c-col>
      <c-col xs="4"><label cLabel class="small">Fila</label><input cFormControl sizing="sm" [(ngModel)]="v().row"></c-col>
      <c-col xs="4"><label cLabel class="small">Columna</label><input cFormControl sizing="sm" [(ngModel)]="v().column"></c-col>
    </c-row>
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="closed.emit()">Cancelar</button>
    <button cButton color="primary" [disabled]="saving()" (click)="saved.emit(v())">Guardar</button>
  </c-modal-footer>
</c-modal>
  `,
})
export class LocationDialogComponent {
  readonly stock = input<WarehouseStock | null>(null);
  readonly warehouseName = input('');
  readonly saving = input(false);
  readonly saved = output<LocationValues>();
  readonly closed = output<void>();

  readonly v = signal<LocationValues>({ location: '', shelf: '', row: '', column: '' });

  constructor() {
    effect(() => {
      const s = this.stock();
      if (s) this.v.set({ location: s.location, shelf: s.shelf, row: s.row, column: s.column });
    });
  }
}
