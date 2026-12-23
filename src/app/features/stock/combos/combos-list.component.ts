import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { BadgeModule, ButtonModule, CardModule, DropdownModule, FormModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { ProductImageService } from '../../products/services/product-image.service';
import { CategoriesService } from '../categories/categories.service';
import { matchesQuery } from '../shared/inventory-math';
import { SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow, SheetImportDialogComponent } from '../shared/sheet-import-dialog.component';
import { UnitsService } from '../units/units.service';
import { batchSummary, uploadComboImagesInBatch } from './combo-batch-images';
import { exportCombos } from './combo-export';
import { COMBO_IMPORT_FIELDS, ComboImportItem, downloadComboTemplate, planComboImport } from './combo-import';
import { ComboMetrics, ComboProduct, comboMetrics, comboUpdateMap, marginOn, taxRateFor } from './combo.model';
import { CombosService } from './combos.service';

interface ComboRow { combo: ComboProduct; m: ComboMetrics; margin: number | null; }

/** Inventario › Combos: lista con costo, margen, stock armable, importar/exportar e imágenes por lote. */
@Component({
  selector: 'app-combos-list',
  standalone: true,
  imports: [CommonModule, FormsModule, BadgeModule, ButtonModule, CardModule, DropdownModule, FormModule, SpinnerModule, TableModule, IconModule, SheetImportDialogComponent],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div class="me-auto">
    <h4 class="mb-0 fw-semibold">Combos</h4>
    <p class="text-muted small mb-0">Artículos que se venden juntos y descuentan del stock a sus componentes.</p>
  </div>
  @if (progress()) { <span class="small text-muted"><c-spinner size="sm" class="me-1"></c-spinner>{{ progress() }}</span> }
  <c-dropdown>
    <button cButton cDropdownToggle color="secondary" variant="outline" size="sm">Más</button>
    <ul cDropdownMenu>
      <li><button cDropdownItem (click)="export(false)">Exportar a Excel</button></li>
      <li><button cDropdownItem (click)="export(true)">Descargar con impuestos</button></li>
      @if (canCreate()) {
        <li><button cDropdownItem (click)="template()">Plantilla de importación</button></li>
        <li><button cDropdownItem (click)="importing.set(true)">Importar desde Excel</button></li>
      }
      @if (canEdit()) { <li><button cDropdownItem (click)="batchInput.click()">Imágenes por lote</button></li> }
    </ul>
  </c-dropdown>
  <input #batchInput type="file" hidden multiple accept="image/png,image/jpeg,image/webp" (change)="batchImages($event)">
  @if (canCreate()) {
    <button cButton color="primary" size="sm" (click)="open('new')"><svg cIcon name="cilPlus" class="me-1"></svg> Nuevo combo</button>
  }
</div>
<c-card class="border-0 shadow-sm">
  <c-card-header class="py-2 d-flex gap-2 align-items-center">
    <input cFormControl sizing="sm" placeholder="Buscar" style="max-width:260px" [ngModel]="query()" (ngModelChange)="query.set($event)">
    <select cSelect sizing="sm" style="max-width:160px" [ngModel]="status()" (ngModelChange)="status.set($event)">
      <option value="active">Activos</option><option value="inactive">Inactivos</option><option value="all">Todos</option>
    </select>
  </c-card-header>
  <c-card-body class="p-0">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!rows().length) {
      <div class="text-center py-4 small text-muted">No hay combos.</div>
    } @else {
      <table cTable small hover class="mb-0" style="font-size:.85rem">
        <thead class="table-light">
          <tr><th></th><th>Código</th><th>Nombre</th><th>Categoría</th><th class="text-end">Componentes</th><th class="text-end">P.V.P.</th><th class="text-end">Costo</th>
              <th class="text-end">Margen</th><th class="text-center">Se pueden armar</th><th>Estado</th><th></th></tr>
        </thead>
        <tbody>
          @for (r of rows(); track r.combo.id) {
            <tr [class.text-muted]="!r.combo.isActive" role="button" (click)="open(r.combo.id)">
              <td style="width:40px">@if (r.combo.details.imageUrl) { <img [src]="r.combo.details.imageUrl" alt="" style="width:32px;height:32px;object-fit:cover" class="rounded"> }</td>
              <td class="font-monospace">{{ r.combo.sku }}</td>
              <td>{{ r.combo.name }} @if (r.m.missing) { <c-badge color="warning" class="ms-1">{{ r.m.missing }} sin componente</c-badge> }
                @if (r.combo.details.isTourism) { <c-badge color="info" class="ms-1">Turismo</c-badge> }</td>
              <td>{{ r.combo.details.familyName }}</td>
              <td class="text-end">{{ r.combo.items.length }}</td>
              <td class="text-end">$ {{ r.combo.salePrice | number:'1.2-2' }}</td>
              <td class="text-end">$ {{ r.m.cost | number:'1.2-2' }}</td>
              <td class="text-end" [class.text-danger]="(r.margin ?? 0) < 0">{{ r.margin === null ? '—' : (r.margin | number:'1.0-1') + ' %' }}</td>
              <td class="text-center">{{ r.m.buildable === null ? 'Sin límite' : r.m.buildable }}</td>
              <td><c-badge [color]="r.combo.isActive ? 'success' : 'secondary'">{{ r.combo.isActive ? 'Activo' : 'Inactivo' }}</c-badge></td>
              <td class="text-end" (click)="$event.stopPropagation()">
                @if (canEdit()) {
                  <button cButton color="secondary" variant="ghost" size="sm" [title]="r.combo.isActive ? 'Inactivar' : 'Activar'" (click)="toggle(r.combo)"><svg cIcon [name]="r.combo.isActive ? 'cilBan' : 'cilCheck'"></svg></button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  </c-card-body>
</c-card>

<app-sheet-import-dialog [visible]="importing()" title="Importar combos" [fields]="importFields" [validate]="validate" [saving]="saving()"
  hint="Una fila por componente: las filas con el mismo «Código combo» forman un combo, y sus datos (nombre, IVA, 4 precios sin IVA, descuento, comisión, unidad, categoría) van en la primera. IVA vacío = 15 %. Los combos que ya existen no se tocan."
  (templateRequested)="template()" (confirmed)="runImport($event)" (closed)="importing.set(false)"></app-sheet-import-dialog>
  `,
})
export class CombosListComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private svc = inject(CombosService);
  private categories = inject(CategoriesService);
  private units = inject(UnitsService);
  private images = inject(ProductImageService);
  private perms = inject(PermissionsService);
  private notifications = inject(NotificationService);

  readonly canCreate = computed(() => this.perms.permissions().includes('products.create'));
  readonly canEdit = computed(() => this.perms.permissions().includes('products.edit'));
  readonly importFields = COMBO_IMPORT_FIELDS;

  data = signal<ComboRow[]>([]);
  components = new Map<string, ComboProduct>();
  loading = signal(true);
  saving = signal(false);
  importing = signal(false);
  progress = signal('');
  query = signal('');
  status = signal<'active' | 'inactive' | 'all'>('active');
  rows = computed(() => this.data().filter(r =>
    (this.status() === 'all' || r.combo.isActive === (this.status() === 'active'))
    && matchesQuery(this.query(), r.combo.sku, r.combo.name, r.combo.details.barcode)));

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    try {
      const combos = await this.svc.combos();
      this.components = await this.svc.components(combos.flatMap(c => c.items.map(i => i.productId)));
      this.data.set(combos.map(combo => {
        const m = comboMetrics(combo.items, this.components);
        return { combo, m, margin: marginOn(combo.salePrice, m.cost) };
      }));
    } catch (e: any) {
      this.notifications.error('No se pudieron cargar los combos: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  open(id: string): void { this.router.navigate([id], { relativeTo: this.route }); }

  async toggle(c: ComboProduct): Promise<void> {
    try {
      await this.svc.setActive(c.id, !c.isActive);
      this.notifications.success(c.isActive ? 'Combo inactivado.' : 'Combo activado.');
      await this.reload();
    } catch (e: any) { this.notifications.error('No se pudo cambiar el estado: ' + (e?.message ?? e)); }
  }

  export(withTax: boolean): void {
    const combos = this.rows().map(r => r.combo);
    if (!combos.length) { this.notifications.error('No hay combos que exportar.'); return; }
    exportCombos(combos, this.components, withTax);
  }

  template(): void { downloadComboTemplate(); }

  readonly validate = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => {
    const [catalog, fams, units] = await Promise.all([this.svc.catalog(), this.categories.load(), this.units.load()]);
    return planComboImport(rows, catalog, fams, units);
  };

  async runImport(rows: ImportPreviewRow[]): Promise<void> {
    const items = rows.map(r => r.value as ComboImportItem).filter(Boolean);
    if (!items.length) return;
    this.saving.set(true);
    try {
      const rates = await this.svc.taxRates();
      const n = await this.svc.createMany(items.map(it => {
        const t = taxRateFor(it.taxRate, rates);
        return comboUpdateMap({
          sku: it.sku, name: it.name, salePrice: it.details.prices[0]?.price ?? 0, costPrice: it.cost,
          taxRateCode: t.code, taxRateName: t.name, taxRate: it.taxRate, isActive: true, items: it.items, details: it.details,
        });
      }));
      this.notifications.success(`${n} combo(s) importado(s).`);
      this.importing.set(false);
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo importar: ' + (e?.message ?? e));
    } finally {
      this.saving.set(false);
    }
  }

  async batchImages(ev: Event): Promise<void> {
    const el = ev.target as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = '';
    if (!files.length) return;
    try {
      const r = await uploadComboImagesInBatch(files, this.data().map(x => x.combo), this.images, this.svc, t => this.progress.set(`Subiendo imágenes… ${t}`));
      if (r.uploaded) this.notifications.success(batchSummary(r)); else this.notifications.error(batchSummary(r));
      if (r.uploaded) await this.reload();
    } finally {
      this.progress.set('');
    }
  }
}
