import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow, SheetImportDialogComponent } from '../shared/sheet-import-dialog.component';
import { ProductUnit, UnitsService, unitProblem } from './units.service';
import { UNIT_IMPORT_FIELDS, downloadUnitTemplate, planUnitImport } from './unit-import';

/** Inventario › Unidades de compra/venta: el catálogo `units`. */
@Component({
  selector: 'app-product-units',
  standalone: true,
  imports: [CommonModule, FormsModule, AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule, TableModule, IconModule, SheetImportDialogComponent],
  template: `
<div class="d-flex align-items-center mb-3">
  <div>
    <h4 class="mb-0 fw-semibold">Unidades de compra/venta</h4>
    <p class="text-muted small mb-0">Se eligen en la ficha del artículo (pestaña General). Una caja de 12 unidades: compra CAJA, venta UND, factor 12.</p>
  </div>
  @if (canEdit()) {
    <button cButton color="secondary" variant="outline" size="sm" class="ms-auto me-2" (click)="template()">Plantilla</button>
    <button cButton color="secondary" variant="outline" size="sm" class="me-2" (click)="importing.set(true)">Importar</button>
    <button cButton color="primary" size="sm" (click)="editing.set({ id: '', code: '', name: '', isActive: true })"><svg cIcon name="cilPlus" class="me-1"></svg> Nueva unidad</button>
  }
</div>
@if (!canEdit()) { <c-alert color="info" class="small">Tu rol no puede editar artículos: ves el catálogo.</c-alert> }

@if (editing(); as e) {
  <c-card class="border-0 shadow-sm mb-3"><c-card-body>
    <c-row class="g-2 align-items-end">
      <c-col md="3"><label cLabel class="small">Código</label><input cFormControl sizing="sm" maxlength="8" [disabled]="!!e.id" [(ngModel)]="e.code"></c-col>
      <c-col md="6"><label cLabel class="small">Nombre</label><input cFormControl sizing="sm" [(ngModel)]="e.name"></c-col>
      <c-col md="3" class="d-flex gap-1">
        <button cButton color="primary" size="sm" [disabled]="busy()" (click)="save(e)">Guardar</button>
        <button cButton color="light" size="sm" (click)="editing.set(null)">Cancelar</button>
      </c-col>
    </c-row>
  </c-card-body></c-card>
}

<c-card class="border-0 shadow-sm">
  <c-card-body class="p-0">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!units().length) {
      <div class="text-center py-4 small text-muted">
        <p>No hay unidades.</p>
        @if (canEdit()) { <button cButton color="primary" variant="outline" size="sm" [disabled]="busy()" (click)="seed()">Cargar las sugeridas (UND, CAJA, KG…)</button> }
      </div>
    } @else {
      <table cTable small hover class="mb-0" style="font-size:.85rem">
        <thead class="table-light"><tr><th>Código</th><th>Nombre</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          @for (u of units(); track u.id) {
            <tr [class.text-muted]="!u.isActive">
              <td class="font-monospace">{{ u.code }}</td>
              <td>{{ u.name }}</td>
              <td><c-badge [color]="u.isActive ? 'success' : 'secondary'">{{ u.isActive ? 'Activa' : 'Inactiva' }}</c-badge></td>
              <td class="text-end text-nowrap">
                @if (canEdit()) {
                  <button cButton color="secondary" variant="ghost" size="sm" title="Editar" (click)="editing.set({ ...u })"><svg cIcon name="cilPencil"></svg></button>
                  <button cButton color="secondary" variant="ghost" size="sm" [title]="u.isActive ? 'Desactivar' : 'Activar'" (click)="toggle(u)"><svg cIcon [name]="u.isActive ? 'cilBan' : 'cilCheck'"></svg></button>
                  <button cButton color="danger" variant="ghost" size="sm" title="Eliminar" (click)="remove(u)"><svg cIcon name="cilTrash"></svg></button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  </c-card-body>
</c-card>

<app-sheet-import-dialog [visible]="importing()" title="Importar unidades" [fields]="importFields" [validate]="validate" [saving]="busy()"
  hint="Código (hasta 8 letras o números) y nombre de cada unidad. Las que ya existen no se tocan."
  (templateRequested)="template()" (confirmed)="runImport($event)" (closed)="importing.set(false)"></app-sheet-import-dialog>
  `,
})
export class ProductUnitsComponent implements OnInit {
  private svc = inject(UnitsService);
  private access = inject(InventoryAccessService);
  private notifications = inject(NotificationService);

  readonly canEdit = this.access.canEditProducts;
  units = signal<ProductUnit[]>([]);
  loading = signal(true);
  busy = signal(false);
  editing = signal<ProductUnit | null>(null);
  importing = signal(false);
  readonly importFields = UNIT_IMPORT_FIELDS;

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    try { this.units.set(await this.svc.load()); }
    catch (e: any) { this.notifications.error('No se pudieron cargar las unidades: ' + (e?.message ?? e)); }
    finally { this.loading.set(false); }
  }

  private async run(task: () => Promise<unknown>, ok: string): Promise<void> {
    this.busy.set(true);
    try { await task(); this.notifications.success(ok); await this.reload(); }
    catch (e: any) { this.notifications.error(e?.message ?? String(e)); }
    finally { this.busy.set(false); }
  }

  async save(u: ProductUnit): Promise<void> {
    const p = unitProblem(u);
    if (p) { this.notifications.error(p); return; }
    await this.run(() => (u.id ? this.svc.update(u) : this.svc.create(u)), u.id ? 'Unidad guardada.' : 'Unidad creada.');
    this.editing.set(null);
  }

  toggle(u: ProductUnit): Promise<void> {
    return this.run(() => this.svc.setActive(u, !u.isActive), u.isActive ? 'Unidad desactivada.' : 'Unidad activada.');
  }

  seed(): Promise<void> {
    return this.run(() => this.svc.seedSuggested(), 'Unidades sugeridas cargadas.');
  }

  async remove(u: ProductUnit): Promise<void> {
    try {
      if (await this.svc.isInUse(u)) {
        const off = await this.notifications.confirm({
          title: 'La unidad está en uso',
          text: `Algún artículo usa ${u.code}, así que no se puede eliminar. ¿La desactivas? Deja de ofrecerse en la ficha.`,
          confirmText: 'Desactivar', cancelText: 'Cancelar',
        });
        if (off && u.isActive) await this.toggle(u);
        return;
      }
      const ok = await this.notifications.confirm({
        title: 'Eliminar unidad', text: `${u.code} se borra y no se puede deshacer.`,
        confirmText: 'Eliminar', cancelText: 'Cancelar', icon: 'warning', danger: true,
      });
      if (ok) await this.run(() => this.svc.delete(u), 'Unidad eliminada.');
    } catch (e: any) { this.notifications.error('No se pudo eliminar: ' + (e?.message ?? e)); }
  }

  // ─── Importar ───────────────────────────────────────────────────────────

  template(): void { downloadUnitTemplate(); }

  readonly validate = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => planUnitImport(rows, await this.svc.load());

  async runImport(rows: ImportPreviewRow[]): Promise<void> {
    const units = rows.map(r => r.value as ProductUnit).filter(Boolean);
    if (!units.length) return;
    this.busy.set(true);
    try {
      const n = await this.svc.importAll(units);
      this.notifications.success(`${n} unidad(es) importada(s).`);
      this.importing.set(false);
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo importar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }
}
