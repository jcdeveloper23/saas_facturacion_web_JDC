import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../../stock/shared/inventory-access.service';
import { ImportPreviewRow, SheetImportDialogComponent } from '../../stock/shared/sheet-import-dialog.component';
import { SheetRow } from '../../stock/shared/sheet-io';
import { ProductStockService } from '../locations/product-stock.service';
import {
  ProductSupplierDoc, SupplierPersona, emptyProductSupplier, supplierNetPrice
} from './product-supplier';
import { ProductSuppliersService } from './product-suppliers.service';
import { SupplierFormDialogComponent } from './supplier-form-dialog.component';
import {
  SUPPLIER_IMPORT_FIELDS, SupplierImportItem, downloadSupplierTemplate, indexSuppliers, planSupplierImport
} from './supplier-import';

/**
 * Proveedores del artículo, como en Migo (product_suppliers_screen.dart):
 * cada uno con su código para el artículo, precio, descuento y preferido.
 * Importar desde Excel carga proveedores de cualquier artículo por su código.
 */
@Component({
  selector: 'app-product-suppliers',
  standalone: true,
  imports: [
    CommonModule, RouterModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule, IconModule,
    SheetImportDialogComponent, SupplierFormDialogComponent,
  ],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div>
    <h4 class="mb-0 fw-semibold">Proveedores</h4>
    <p class="text-muted small mb-0">{{ sku() }} · {{ name() }}</p>
  </div>
  <div class="ms-auto d-flex flex-wrap gap-2">
    <a cButton color="secondary" variant="outline" size="sm" routerLink="/products">Volver</a>
    @if (canEdit()) {
      <button cButton color="primary" variant="outline" size="sm" (click)="importOpen.set(true)">Importar</button>
      <button cButton color="primary" size="sm" (click)="openNew()"><svg cIcon name="cilPlus" class="me-1"></svg> Agregar proveedor</button>
    }
  </div>
</div>

<c-card class="border-0 shadow-sm">
  <c-card-body class="p-0">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!list().length) {
      <div class="text-center py-4 small text-muted">Este artículo no tiene proveedores.</div>
    } @else {
      <div class="table-responsive">
        <table cTable small hover class="mb-0" style="font-size:.85rem">
          <thead class="table-light"><tr>
            <th>Proveedor</th><th>Código del proveedor</th><th class="text-end">Precio</th>
            <th class="text-end">Dto. %</th><th class="text-end">Neto</th><th></th>
          </tr></thead>
          <tbody>
            @for (s of list(); track s.id) {
              <tr [class.row-clickable]="canEdit()" (click)="canEdit() && edit(s)">
                <td>
                  {{ s.supplierName || s.supplierCode }}
                  @if (s.isPreferred) { <c-badge color="warning" class="ms-1">Preferido</c-badge> }
                  @if (s.supplierTaxId) { <div class="text-muted" style="font-size:.72rem">{{ s.supplierTaxId }}</div> }
                </td>
                <td class="font-monospace">{{ s.supplierRef || '—' }}</td>
                <td class="text-end">{{ s.price | number:'1.2-4' }}</td>
                <td class="text-end">{{ s.discountPct | number:'1.0-2' }}</td>
                <td class="text-end fw-semibold">{{ net(s) | number:'1.2-4' }}</td>
                <td class="text-end text-nowrap" (click)="$event.stopPropagation()">
                  @if (canEdit()) {
                    <button cButton color="secondary" variant="ghost" size="sm" title="Editar" (click)="edit(s)"><svg cIcon name="cilPencil"></svg></button>
                  }
                  @if (isAdmin()) {
                    <button cButton color="danger" variant="ghost" size="sm" title="Quitar" (click)="remove(s)"><svg cIcon name="cilTrash"></svg></button>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }
  </c-card-body>
</c-card>

<app-supplier-form-dialog [initial]="editing()" [suppliers]="personas()" [taken]="taken()" [saving]="busy()"
                          (saved)="save($event)" (closed)="editing.set(null)" />
<app-sheet-import-dialog [visible]="importOpen()" title="Importar proveedores de artículos"
                         hint="El proveedor tiene que existir como persona con el papel de proveedor (se busca por RUC o por su código). Si el artículo ya tiene ese proveedor, se actualiza."
                         [fields]="importFields" [validate]="validateImport" [saving]="busy()"
                         (templateRequested)="template()" (confirmed)="runImport($event)" (closed)="importOpen.set(false)" />
  `,
  styles: [`.row-clickable { cursor: pointer; }`],
})
export class ProductSuppliersComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private svc = inject(ProductSuppliersService);
  private stock = inject(ProductStockService);
  private notifications = inject(NotificationService);
  private access = inject(InventoryAccessService);
  readonly canEdit = this.access.canEditProducts;
  readonly isAdmin = this.access.isAdmin;

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  readonly importFields = SUPPLIER_IMPORT_FIELDS;
  sku = signal('');
  name = signal('');
  loading = signal(true);
  busy = signal(false);
  list = signal<ProductSupplierDoc[]>([]);
  personas = signal<SupplierPersona[]>([]);
  editing = signal<ProductSupplierDoc | null>(null);
  importOpen = signal(false);
  readonly taken = computed(() => new Set(this.list().map(s => s.supplierCode)));

  ngOnInit(): void {
    this.stock.loadProduct(this.id).then(p => {
      this.sku.set(String(p['sku'] ?? ''));
      this.name.set(String(p['name'] ?? ''));
    }).catch(() => undefined);
    this.reload();
  }

  async reload(): Promise<void> {
    this.loading.set(true);
    try { this.list.set(await this.svc.list(this.id)); }
    catch (e: any) { this.notifications.error('No se pudieron leer los proveedores: ' + (e?.message ?? e)); }
    finally { this.loading.set(false); }
  }

  private async ensurePersonas(): Promise<void> {
    if (this.personas().length) return;
    try { this.personas.set(await this.svc.loadSupplierPersonas()); }
    catch (e: any) { this.notifications.error('No se pudieron leer los proveedores: ' + (e?.message ?? e)); }
  }

  async openNew(): Promise<void> {
    await this.ensurePersonas();
    this.editing.set(emptyProductSupplier());
  }

  edit(s: ProductSupplierDoc): void { this.editing.set({ ...s }); }
  net(s: ProductSupplierDoc): number { return supplierNetPrice(s); }

  async save(s: ProductSupplierDoc): Promise<void> {
    this.busy.set(true);
    try {
      await this.svc.save(this.id, s, this.list());
      this.editing.set(null);
      this.notifications.success('Proveedor guardado.');
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo guardar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }

  async remove(s: ProductSupplierDoc): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Quitar proveedor',
      text: `${s.supplierName} deja de estar asociado a este artículo.`,
      confirmText: 'Quitar', cancelText: 'Cancelar', icon: 'warning', danger: true,
    });
    if (!ok) return;
    try {
      await this.svc.delete(this.id, s.id);
      this.notifications.success('Proveedor quitado.');
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo quitar: ' + (e?.message ?? e));
    }
  }

  template(): void { downloadSupplierTemplate(); }

  /** Lee artículos y proveedores solo al validar el archivo (como Conectate al abrir la importación). */
  readonly validateImport = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => {
    const [products, personas] = await Promise.all([this.svc.loadProductsBySku(), this.svc.loadSupplierPersonas(true)]);
    return planSupplierImport(rows, products, indexSuppliers(personas));
  };

  async runImport(rows: ImportPreviewRow[]): Promise<void> {
    this.busy.set(true);
    try {
      const items = rows.map(r => r.value as SupplierImportItem).filter(Boolean);
      await this.svc.upsertMany(items);
      this.importOpen.set(false);
      this.notifications.success(`${items.length} proveedor(es) importados.`);
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo importar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }
}
