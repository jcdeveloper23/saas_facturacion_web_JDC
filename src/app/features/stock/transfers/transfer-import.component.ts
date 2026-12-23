import { Component, effect, inject, input, output, signal, viewChild } from '@angular/core';

import { NotificationService } from '../../../core/services/notification.service';
import { StockItem } from '../documents/stock-document.model';
import { ImportPreviewRow, SheetImportDialogComponent } from '../shared/sheet-import-dialog.component';
import { SheetRow } from '../shared/sheet-io';
import { TransferWarehouse } from './stock-transfer.model';
import {
  TRANSFER_IMPORT_FIELDS, downloadTransferTemplate, groupTransferRows, validateTransferRows
} from './transfer-import';
import { TransfersService } from './transfers.service';

/** «Importar» de Traspasos: crea un borrador por cada par origen → destino del archivo. */
@Component({
  selector: 'app-transfer-import',
  standalone: true,
  imports: [SheetImportDialogComponent],
  template: `
<app-sheet-import-dialog [visible]="visible()" title="Cargar traspasos por plantilla" [hint]="hint"
  [fields]="fields" [validate]="validate" [saving]="saving()"
  (templateRequested)="template()" (confirmed)="save($event)" (closed)="closed.emit()"></app-sheet-import-dialog>
  `,
})
export class TransferImportComponent {
  readonly visible = input(false);
  readonly closed = output<void>();
  readonly imported = output<number>();

  private svc = inject(TransfersService);
  private notifications = inject(NotificationService);

  readonly fields = TRANSFER_IMPORT_FIELDS;
  readonly hint = 'Una fila por artículo: Origen y Destino (código o nombre del almacén), Código del artículo, Cantidad y Notas. '
    + 'Las filas con el mismo origen y destino forman un traspaso. Todos quedan en borrador: no mueven existencias hasta aplicarlos.';
  saving = signal(false);
  private dialog = viewChild(SheetImportDialogComponent);
  private whs: TransferWarehouse[] | null = null;
  private items: StockItem[] | null = null;

  constructor() {
    // Los almacenes y artículos se cargan al abrir el diálogo, una vez.
    effect(() => { if (this.visible()) this.loadCatalog().catch(() => undefined); });
  }

  private async loadCatalog(): Promise<void> {
    if (!this.whs) this.whs = await this.svc.warehouses();
    if (!this.items) this.items = await this.svc.trackedItems();
  }

  readonly validate = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => {
    await this.loadCatalog();
    return validateTransferRows(rows, this.whs ?? [], this.items ?? []);
  };

  async template(): Promise<void> {
    try {
      await this.loadCatalog();
      downloadTransferTemplate(this.whs ?? []);
    } catch (e: any) {
      this.notifications.error('No se pudo descargar la plantilla: ' + (e?.message ?? e));
    }
  }

  async save(rows: ImportPreviewRow[]): Promise<void> {
    const groups = groupTransferRows(rows);
    if (!groups.length) return;
    this.saving.set(true);
    let created = 0;
    try {
      for (const g of groups) {
        await this.svc.saveDraft({
          origin: g[0].origin, destination: g[0].destination, date: new Date(), notes: '', lines: g.map(v => v.line),
        });
        created++;
      }
      this.notifications.success(`Se crearon ${created} traspaso(s) en borrador.`);
    } catch (e: any) {
      this.notifications.error(`Se crearon ${created} traspaso(s) y falló el siguiente: ${e?.message ?? e}`);
    } finally {
      this.saving.set(false);
    }
    if (created) this.imported.emit(created);
    // close() limpia la vista previa y emite `closed`.
    this.dialog()?.close();
  }
}
