import { Injectable, inject, signal } from '@angular/core';

import { NotificationService } from '../../../../core/services/notification.service';
import { ImportPreviewRow } from '../../shared/sheet-import-dialog.component';
import { SheetRow } from '../../shared/sheet-io';
import { StockItem } from '../stock-document.model';
import { StockDocumentsService } from '../stock-documents.service';
import { CountFormState } from './count-form.state';
import { COUNT_SHEET_FIELDS, CountSheetValue, downloadCountSheet, validateCountSheet } from './count-sheet';

/**
 * «Descargar toma» y «Cargar toma» (`count_sheet_actions.dart`) con el diálogo
 * común de importar. Cargar llena lo contado en pantalla (reemplaza lo escrito
 * en esos artículos) sin guardar todavía. Se provee en el formulario.
 */
@Injectable()
export class CountSheetImport {
  private c = inject(CountFormState);
  private svc = inject(StockDocumentsService);
  private notifications = inject(NotificationService);

  readonly open = signal(false);
  readonly fields = COUNT_SHEET_FIELDS;
  readonly hint = 'Usa la planilla descargada: se lee Código y Contado. Las filas sin contar se saltan. '
    + 'Reemplaza lo escrito en esos artículos; los demás no cambian. Después guarda la toma.';
  private found = new Map<string, StockItem>();

  download(): void {
    const lines = this.c.lines();
    if (!lines.length) {
      this.notifications.info(this.c.quick() ? 'La toma rápida todavía no tiene artículos.' : 'Primero carga los artículos.');
      return;
    }
    downloadCountSheet(this.c.number() ? `Toma física ${this.c.number()}` : 'Toma física', lines);
  }

  /** Valida las filas y busca los códigos que no están en pantalla. */
  readonly validate = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => {
    const parsed = validateCountSheet(rows);
    const known = new Map(this.c.lines().map(l => [l.item.sku, l.item]));
    const unknown = parsed.filter(r => r.value && !known.has(r.value.sku)).map(r => r.value!.sku);
    const fetched = unknown.length ? await this.svc.bySkus(unknown) : new Map<string, StockItem>();
    this.found = new Map([...known, ...fetched]);
    return parsed.map(r => (r.value && !this.found.has(r.value.sku)
      ? { ...r, value: undefined, errors: [`No hay un artículo con control de stock con el código ${r.value.sku}.`] }
      : r));
  };

  async apply(rows: ImportPreviewRow[]): Promise<void> {
    this.open.set(false);
    this.c.busy.set(true);
    let n = 0;
    try {
      for (const r of rows) {
        const v = r.value as CountSheetValue;
        const item = this.found.get(v.sku);
        if (!item) continue;
        await this.c.addCount(item, v.counted, true);
        n++;
      }
      this.notifications.success(`${n} artículo(s) cargados. Falta guardar.`);
    } catch (e: any) {
      this.notifications.error('No se pudo leer el stock de un artículo: ' + (e?.message ?? e));
    } finally {
      this.c.busy.set(false);
    }
  }
}
