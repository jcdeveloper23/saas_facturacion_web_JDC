import { Component, computed, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BadgeModule, ButtonModule, FormModule, ModalModule, SpinnerModule, TableModule } from '@coreui/angular';

import { SheetRow, readSheetFile } from '../../stock/shared/sheet-io';
import { ProductUnit, UnitsService } from '../../stock/units/units.service';
import { TaxRate, Warehouse } from '../../settings/models/settings.interfaces';
import { Family, Product } from '../models/product.interface';
import { ALL_PRODUCT_IMPORT_FIELDS, downloadProductTemplate } from './product-import-fields';
import { ProductImportRow, planProductImport, unitsToCreate } from './product-import-plan';
import { ProductImportResult, ProductImportWriter } from './product-import-writer.service';

/**
 * «Importar» de Productos: plantilla, archivo, opciones, vista previa por fila
 * (Nuevo / Actualizar / Omitir / Error) con su resumen, e «Importar».
 * Catálogo, categorías, bodegas e IVA llegan de la lista (ya leídos);
 * las unidades se leen una vez, al elegir el primer archivo.
 */
@Component({
  selector: 'app-product-import-dialog',
  standalone: true,
  imports: [CommonModule, BadgeModule, ButtonModule, FormModule, ModalModule, SpinnerModule, TableModule],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && close()" size="xl" scrollable>
  <c-modal-header><h5 cModalTitle>Importar productos</h5></c-modal-header>
  <c-modal-body>
    <div class="d-flex flex-wrap gap-2 align-items-center mb-2">
      <button cButton color="secondary" variant="outline" size="sm" (click)="template()">Descargar plantilla</button>
      <label class="btn btn-sm btn-primary mb-0" [class.disabled]="busy() || saving()">
        Elegir archivo…
        <input type="file" hidden accept=".xlsx,.xls,.csv" (change)="onFile($event)">
      </label>
      @if (fileName()) { <span class="small text-muted">{{ fileName() }}</span> }
      @if (busy()) { <c-spinner size="sm" color="primary"></c-spinner> }
    </div>
    <div class="d-flex flex-wrap gap-4 mb-2 small">
      <c-form-check>
        <input cFormCheckInput id="pi-vat" type="checkbox" [checked]="includeVat()" (change)="includeVat.set($any($event.target).checked)">
        <label cFormCheckLabel for="pi-vat">Los precios incluyen IVA</label>
      </c-form-check>
      <c-form-check>
        <input cFormCheckInput id="pi-upd" type="checkbox" [checked]="updateExisting()" (change)="updateExisting.set($any($event.target).checked)">
        <label cFormCheckLabel for="pi-upd">Actualizar los artículos que ya existen</label>
      </c-form-check>
    </div>
    <p class="small text-muted mb-2">
      Se identifica por Código. En un artículo existente solo cambia lo que trae la fila (las celdas vacías no borran nada).
      La existencia inicial solo entra en artículos nuevos, con su asiento de kardex.
    </p>
    @if (error()) { <div class="alert alert-danger py-2 small">{{ error() }}</div> }
    @if (plan().length) {
      <div class="small mb-2">
        <strong class="text-success">{{ count().new }}</strong> nuevos ·
        <strong class="text-primary">{{ count().update }}</strong> a actualizar ·
        @if (count().skip) { <strong>{{ count().skip }}</strong> omitidos · }
        <strong [class.text-danger]="count().error > 0">{{ count().error }}</strong> con error
      </div>
      @if (newUnitsLabel()) {
        <div class="alert alert-info py-2 small mb-2">Se crearán estas unidades, que la empresa aún no tiene: {{ newUnitsLabel() }}.</div>
      }
      <div style="max-height:55vh; overflow:auto">
        <table cTable small bordered class="mb-0" style="font-size:.8rem">
          <thead class="table-light"><tr>
            <th>Fila</th><th>Estado</th><th>Código</th><th>Nombre</th><th>Categoría</th>
            <th class="text-end">Precio P1</th><th class="text-end">Existencia</th><th>Detalle</th>
          </tr></thead>
          <tbody>
            @for (r of plan(); track r.number) {
              <tr [class.table-danger]="r.status === 'error'">
                <td class="text-muted">{{ r.number }}</td>
                <td>
                  @switch (r.status) {
                    @case ('new') { <c-badge color="success">Nuevo</c-badge> }
                    @case ('update') { <c-badge color="primary">Actualizar</c-badge> }
                    @case ('skip') { <c-badge color="secondary">Omitir</c-badge> }
                    @default { <c-badge color="danger">Error</c-badge> }
                  }
                </td>
                <td>{{ r.code || '—' }}</td>
                <td>{{ r.name || '—' }}</td>
                <td>{{ r.category || '—' }}</td>
                <td class="text-end">{{ r.price == null ? '—' : (r.price | number:'1.2-6') }}</td>
                <td class="text-end">{{ r.initialStock ? (r.initialStock | number:'1.0-4') + ' · ' + r.warehouse?.code : '—' }}</td>
                <td [class.text-danger]="r.errors.length">{{ (r.errors.length ? r.errors : r.warnings).join(' · ') }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  </c-modal-body>
  <c-modal-footer>
    @if (saving()) { <span class="small text-muted me-auto">Guardando {{ doneCount() }} de {{ toWrite() }}…</span> }
    <button cButton color="light" [disabled]="saving()" (click)="close()">Cancelar</button>
    <button cButton color="primary" [disabled]="!toWrite() || saving() || busy()" (click)="confirm()">
      @if (saving()) { <c-spinner size="sm"></c-spinner> }
      Importar {{ toWrite() }} artículos
    </button>
  </c-modal-footer>
</c-modal>
  `,
})
export class ProductImportDialogComponent {
  private unitsSvc = inject(UnitsService);
  private writer = inject(ProductImportWriter);

  readonly visible = input(false);
  readonly products = input.required<Product[]>();
  readonly families = input.required<Family[]>();
  readonly warehouses = input.required<Warehouse[]>();
  readonly taxRates = input.required<TaxRate[]>();

  readonly closed = output<void>();
  readonly done = output<ProductImportResult>();

  readonly includeVat = signal(false);
  readonly updateExisting = signal(true);
  readonly fileName = signal('');
  readonly busy = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly doneCount = signal(0);
  private readonly raw = signal<SheetRow[]>([]);
  private readonly units = signal<ProductUnit[] | null>(null);

  /** Se recalcula al cambiar una opción, sin volver a leer el archivo. */
  readonly plan = computed<ProductImportRow[]>(() => {
    const units = this.units();
    if (!this.raw().length || !units) return [];
    return planProductImport(this.raw(), {
      products: this.products(), families: this.families(), units,
      warehouses: this.warehouses(), taxRates: this.taxRates(),
    }, { pricesIncludeVat: this.includeVat(), updateExisting: this.updateExisting() });
  });
  readonly count = computed(() => {
    const c = { new: 0, update: 0, skip: 0, error: 0 };
    for (const r of this.plan()) c[r.status]++;
    return c;
  });
  readonly toWrite = computed(() => this.count().new + this.count().update);
  readonly newUnitsLabel = computed(() => unitsToCreate(this.plan()).map(u => `${u.code} (${u.name})`).join(', '));
  template(): void { downloadProductTemplate(); }

  async onFile(ev: Event): Promise<void> {
    const el = ev.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    this.fileName.set(file.name);
    this.error.set('');
    this.raw.set([]);
    this.busy.set(true);
    try {
      if (!this.units()) this.units.set(await this.unitsSvc.load());
      const rows = await readSheetFile(file, ALL_PRODUCT_IMPORT_FIELDS);
      if (!rows.length) throw new Error('El archivo no tiene filas de datos.');
      this.raw.set(rows);
    } catch (e: any) {
      this.error.set(e?.message ?? String(e));
    } finally {
      this.busy.set(false);
    }
  }

  async confirm(): Promise<void> {
    this.saving.set(true);
    this.doneCount.set(0);
    try {
      const result = await this.writer.write(this.plan(), n => this.doneCount.set(n));
      this.done.emit(result);
      this.reset();
      // Pudo crear unidades: se vuelven a leer con el próximo archivo.
      this.units.set(null);
    } finally {
      this.saving.set(false);
    }
  }

  close(): void {
    if (this.saving()) return;
    this.reset();
    this.closed.emit();
  }

  private reset(): void {
    this.raw.set([]);
    this.fileName.set('');
    this.error.set('');
  }
}
