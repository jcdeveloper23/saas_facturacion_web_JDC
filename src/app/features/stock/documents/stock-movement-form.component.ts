import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, ButtonModule, CardModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { ItemPickerComponent } from '../shared/item-picker.component';
import { ImportPreviewRow, SheetImportDialogComponent } from '../shared/sheet-import-dialog.component';
import { MAX_STOCK_DOC_LINES, STOCK_DOC_TYPES, StockItem } from './stock-document.model';
import { StockHeaderFieldsComponent } from './stock-header-fields.component';
import { StockLinesTableComponent } from './stock-lines-table.component';
import { downloadStockLinesTemplate, stockLineFields, stockLinesHint, validateStockLines } from './stock-lines-import';
import { StockLineSeed, StockRelatedDoc, relatedTypeLabel } from './stock-lookups.service';
import { StockAttachmentsComponent } from './stock-attachments.component';
import { StockFormSeedStore } from './stock-form-seed';
import { StockMovementFormState } from './stock-movement-form.state';
import { StockPartiesFieldsComponent } from './stock-parties-fields.component';

/**
 * Formulario de «Ingreso de inventario» y «Bajar stock» (tipo en `data.docType`):
 * cabecera, proveedor o relacionado, cuenta, líneas con unidad, adjuntos e
 * importar líneas desde Excel. El estado y el guardado están en `StockMovementFormState`.
 */
@Component({
  selector: 'app-stock-movement-form',
  standalone: true,
  providers: [StockMovementFormState],
  imports: [
    CommonModule, AlertModule, ButtonModule, CardModule, SpinnerModule, IconModule, ItemPickerComponent,
    StockHeaderFieldsComponent, StockPartiesFieldsComponent, StockLinesTableComponent, StockAttachmentsComponent,
    SheetImportDialogComponent,
  ],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">Nuevo · {{ info.label }}</span>
    @if (s.replacesNumber()) { <span class="small text-muted">· corrige {{ s.replacesNumber() }} (anulado)</span> }
  </c-card-header>
  <c-card-body>
    @if (!access.canCreateStock()) {
      <c-alert color="info" class="small">Solo lectura: tu rol no tiene permiso para mover existencias (Inventario › Crear).</c-alert>
    }
    @if (s.loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else {
      <app-stock-header-fields [type]="s.type" [warehouses]="s.warehouses()"
        [warehouseCode]="s.warehouseCode()" (warehouseCodeChange)="s.changeWarehouse($event)"
        [(date)]="s.date" [(reason)]="s.reason" [(customReason)]="s.customReason" [(notes)]="s.notes">
      </app-stock-header-fields>
      <div class="mt-3">
        <app-stock-parties-fields [isReceipt]="s.isReceipt" [disabled]="s.saving()" [accounts]="s.accounts()"
          [suppliers]="s.suppliers()" [noDefaultAccount]="s.noDefaultAccount()"
          [(account)]="s.account" [(supplier)]="s.supplier" [(related)]="s.related"
          (relatedPicked)="offerRelatedLines($event)">
        </app-stock-parties-fields>
      </div>

      <div class="d-flex align-items-center justify-content-between mt-4 mb-2">
        <h6 class="mb-0 small fw-semibold text-uppercase text-muted">Artículos ({{ s.lines().length }}/{{ max }})</h6>
        <button cButton color="secondary" variant="outline" size="sm" [disabled]="s.saving()" (click)="importOpen.set(true)">
          <svg cIcon name="cilCloudDownload" class="me-1"></svg> Importar líneas
        </button>
      </div>
      <app-item-picker [items]="s.items()" [excludeIds]="s.lineIds()" [disabled]="s.saving()" (picked)="add($event)"></app-item-picker>
      @if (s.lines().length) {
        <div class="mt-2">
          <app-stock-lines-table [lines]="s.lines()" [receipt]="s.isReceipt" [disabled]="s.saving()" [stock]="s.stock()"
            (changed)="s.setLine($event.index, $event.line)" (removed)="s.removeLine($event)"></app-stock-lines-table>
        </div>
      }
      <div class="mt-4">
        <app-stock-attachments [saved]="s.keptAttachments()" [pending]="s.pendingFiles()" [canAdd]="!s.saving()" [canRemove]="!s.saving()"
          (added)="s.addFiles($event)" (removePending)="s.removePendingFile($event)" (removeSaved)="s.dropKept($event)">
        </app-stock-attachments>
      </div>
    }
  </c-card-body>
  <c-card-footer class="d-flex justify-content-end gap-2">
    <button cButton color="light" (click)="back()" [disabled]="s.saving()">Cancelar</button>
    <button cButton color="primary" (click)="save()" [disabled]="s.saving() || !access.canCreateStock() || !s.lines().length">
      @if (s.saving()) { <c-spinner size="sm" class="me-1"></c-spinner> } Aplicar
    </button>
  </c-card-footer>
</c-card>

<app-sheet-import-dialog [visible]="importOpen()" [title]="importTitle" [hint]="importHint"
  [fields]="importFields" [validate]="validateImport" (templateRequested)="downloadTemplate()"
  (confirmed)="importRows($event)" (closed)="importOpen.set(false)">
</app-sheet-import-dialog>
  `,
})
export class StockMovementFormComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private seeds = inject(StockFormSeedStore);
  readonly access = inject(InventoryAccessService);
  readonly s = inject(StockMovementFormState);
  private notifications = inject(NotificationService);

  readonly info = STOCK_DOC_TYPES[this.s.type];
  readonly max = MAX_STOCK_DOC_LINES;
  readonly importOpen = signal(false);

  readonly importTitle = this.s.isReceipt ? 'Importar líneas del ingreso' : 'Importar líneas de la baja';
  readonly importHint = stockLinesHint(this.s.isReceipt);
  readonly importFields = stockLineFields(this.s.isReceipt);
  readonly validateImport = (rows: any[]) =>
    validateStockLines(rows, this.s.items(), this.s.isReceipt, new Set(this.s.lineIds()));

  async ngOnInit(): Promise<void> {
    try {
      await this.s.load(this.seeds.take(this.s.type));
    } catch (e: any) {
      this.notifications.error('No se pudieron cargar los almacenes y artículos: ' + (e?.message ?? e));
    }
  }

  add(item: StockItem): void {
    if (this.s.lines().length >= this.max) {
      this.notifications.error(`Un documento admite hasta ${this.max} artículos.`);
      return;
    }
    this.s.addItem(item);
  }

  async offerRelatedLines(d: StockRelatedDoc): Promise<void> {
    if (!d.lines.length) return;
    const ok = await this.notifications.confirm({
      title: 'Cargar artículos',
      text: `¿Agregar a la baja los artículos de ${relatedTypeLabel(d.type).toLowerCase()} ${d.number}? `
        + 'Los que ya están en la lista o no llevan stock se saltan.',
      confirmText: 'Agregar', cancelText: 'No',
    });
    if (!ok) return;
    const n = this.s.addSeedLines(d.lines);
    this.notifications.info(n === 0 ? 'No había artículos nuevos que agregar.' : `${n} artículos agregados.`);
  }

  downloadTemplate(): void { downloadStockLinesTemplate(this.s.isReceipt); }

  importRows(rows: ImportPreviewRow[]): void {
    const n = this.s.addSeedLines(rows.map(r => r.value as StockLineSeed));
    this.importOpen.set(false);
    this.notifications.success(`${n} línea(s) importadas.`);
  }

  async save(): Promise<void> {
    const p = this.s.problem();
    if (p) { this.notifications.error(p); return; }
    const ok = await this.notifications.confirm({
      title: this.info.label,
      text: `Se aplican ${this.s.lines().length} artículo(s) al stock. Lo que mueve existencias no se edita: se corrige anulando.`,
      confirmText: 'Aplicar', cancelText: 'Cancelar',
    });
    if (!ok) return;
    try {
      const number = await this.s.save();
      this.notifications.success(`${number} aplicado`);
      this.back();
    } catch (e: any) {
      this.notifications.error(e?.message ?? 'No se pudo aplicar el documento');
    }
  }

  /** A la lista del tipo (también al venir de «Modificar» o «Generar baja»). */
  back(): void { this.router.navigate(['/stock', this.info.path]); }
}
