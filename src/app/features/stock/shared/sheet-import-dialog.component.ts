import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, ModalModule, SpinnerModule, TableModule } from '@coreui/angular';

import { SheetField, SheetRow, readSheetFile } from './sheet-io';

/** Una fila ya validada por la pantalla: qué se mostrará y sus errores. */
export interface ImportPreviewRow<T = unknown> {
  number: number;
  cells: string[];
  errors: string[];
  /** Avisos que no impiden importar la fila (opcional). */
  warnings?: string[];
  value?: T;
}

/**
 * Diálogo común de «Importar» del módulo Inventario: plantilla, carga del
 * archivo, vista previa con errores por fila e «Importar N filas».
 *
 * La pantalla da los campos (`fields`), una función `validate` que convierte
 * cada fila del archivo en una `ImportPreviewRow` (con `value` si es válida) y
 * recibe en `confirmed` las filas válidas. `templateRequested` descarga la
 * plantilla (lo hace la pantalla con `downloadSheet`).
 */
@Component({
  selector: 'app-sheet-import-dialog',
  standalone: true,
  imports: [CommonModule, ButtonModule, ModalModule, SpinnerModule, TableModule],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && close()" size="xl" scrollable>
  <c-modal-header><h5 cModalTitle>{{ title() }}</h5></c-modal-header>
  <c-modal-body>
    <div class="d-flex flex-wrap gap-2 align-items-center mb-3">
      <button cButton color="secondary" variant="outline" size="sm" (click)="templateRequested.emit()">Descargar plantilla</button>
      <label class="btn btn-sm btn-primary mb-0">
        Elegir archivo…
        <input type="file" hidden accept=".xlsx,.xls,.csv" (change)="onFile($event)">
      </label>
      @if (fileName()) { <span class="small text-muted">{{ fileName() }}</span> }
      @if (busy()) { <c-spinner size="sm" color="primary"></c-spinner> }
    </div>
    @if (hint()) { <p class="small text-muted">{{ hint() }}</p> }
    @if (error()) { <div class="alert alert-danger py-2 small">{{ error() }}</div> }
    @if (rows().length) {
      <div class="small mb-2">
        <strong>{{ validRows().length }}</strong> filas válidas ·
        <span [class.text-danger]="invalidCount() > 0">{{ invalidCount() }} con errores</span>
      </div>
      <div style="max-height:55vh; overflow:auto">
        <table cTable small bordered class="mb-0" style="font-size:.8rem">
          <thead class="table-light"><tr>
            <th>Fila</th>
            @for (f of fields(); track f.key) { <th>{{ f.label }}</th> }
            <th>Estado</th>
          </tr></thead>
          <tbody>
            @for (r of rows(); track r.number) {
              <tr [class.table-danger]="r.errors.length">
                <td class="text-muted">{{ r.number }}</td>
                @for (c of r.cells; track $index) { <td>{{ c }}</td> }
                <td>{{ r.errors.length ? r.errors.join(' · ') : (r.warnings?.length ? 'OK · ' + r.warnings!.join(' · ') : 'OK') }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="close()">Cancelar</button>
    <button cButton color="primary" [disabled]="!validRows().length || saving()" (click)="confirm()">
      @if (saving()) { <c-spinner size="sm"></c-spinner> }
      Importar {{ validRows().length }} filas
    </button>
  </c-modal-footer>
</c-modal>
  `,
})
export class SheetImportDialogComponent {
  readonly visible = input(false);
  readonly title = input('Importar desde Excel');
  readonly hint = input('');
  readonly fields = input.required<SheetField[]>();
  readonly validate = input.required<(rows: SheetRow[]) => ImportPreviewRow[] | Promise<ImportPreviewRow[]>>();
  /** La pantalla lo pone en true mientras guarda. */
  readonly saving = input(false);

  readonly templateRequested = output<void>();
  readonly confirmed = output<ImportPreviewRow[]>();
  readonly closed = output<void>();

  readonly fileName = signal('');
  readonly busy = signal(false);
  readonly error = signal('');
  readonly rows = signal<ImportPreviewRow[]>([]);
  readonly validRows = computed(() => this.rows().filter(r => !r.errors.length));
  readonly invalidCount = computed(() => this.rows().length - this.validRows().length);

  async onFile(ev: Event): Promise<void> {
    const inputEl = ev.target as HTMLInputElement;
    const file = inputEl.files?.[0];
    inputEl.value = '';
    if (!file) return;
    this.fileName.set(file.name);
    this.error.set('');
    this.rows.set([]);
    this.busy.set(true);
    try {
      const raw = await readSheetFile(file, this.fields());
      if (!raw.length) throw new Error('El archivo no tiene filas de datos.');
      this.rows.set(await this.validate()(raw));
    } catch (e: any) {
      this.error.set(e?.message ?? String(e));
    } finally {
      this.busy.set(false);
    }
  }

  confirm(): void {
    this.confirmed.emit(this.validRows());
  }

  close(): void {
    this.rows.set([]);
    this.fileName.set('');
    this.error.set('');
    this.closed.emit();
  }
}
