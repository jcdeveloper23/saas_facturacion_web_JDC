import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { matchesQuery, num } from '../shared/inventory-math';
import { SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow, SheetImportDialogComponent } from '../shared/sheet-import-dialog.component';
import { CategoriesService } from './categories.service';
import { CATEGORY_IMPORT_FIELDS, CategoryImportItem, downloadCategoryTemplate, planCategoryImport } from './category-import';
import { Category, categoryProblem, categoryTree, emptyCategory } from './category.model';
import { CategoryFormComponent } from './category-form.component';

/** Inventario › Categoría de productos: árbol de `families` con ficha, estado, borrado e importación. */
@Component({
  selector: 'app-product-categories',
  standalone: true,
  imports: [CommonModule, FormsModule, AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, SpinnerModule, TableModule, IconModule,
    CategoryFormComponent, SheetImportDialogComponent],
  template: `
<div class="d-flex flex-wrap align-items-center gap-2 mb-3">
  <div class="me-auto">
    <h4 class="mb-0 fw-semibold">Categoría de productos</h4>
    <p class="text-muted small mb-0">Categorías y subcategorías del catálogo, con su % de ganancia y sus cuentas contables.</p>
  </div>
  <button cButton color="secondary" variant="outline" size="sm" [disabled]="loading()" (click)="reload()"><svg cIcon name="cilReload"></svg></button>
  @if (canEdit()) {
    <button cButton color="secondary" variant="outline" size="sm" (click)="template()">Plantilla</button>
    <button cButton color="secondary" variant="outline" size="sm" (click)="openImport()">Importar</button>
    <button cButton color="primary" size="sm" (click)="edit(null)"><svg cIcon name="cilPlus" class="me-1"></svg> Nueva categoría</button>
  }
</div>
@if (!canEdit()) { <c-alert color="info" class="small">Solo el administrador puede editar categorías.</c-alert> }

<c-card class="border-0 shadow-sm">
  <c-card-header class="py-2"><input cFormControl sizing="sm" placeholder="Buscar" style="max-width:260px" [ngModel]="query()" (ngModelChange)="query.set($event)"></c-card-header>
  <c-card-body class="p-0">
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!rows().length) {
      <div class="text-center py-4 text-muted small">No hay categorías.</div>
    } @else {
      <table cTable small hover class="mb-0" style="font-size:.85rem">
        <thead class="table-light"><tr><th>Código</th><th>Nombre</th><th>Tipo</th><th class="text-end">% ganancia P1-P4</th><th class="text-end">Comisión</th><th>Cuentas</th><th>Estado</th><th></th></tr></thead>
        <tbody>
          @for (n of rows(); track n.cat.id) {
            <tr [class.text-muted]="!n.cat.isActive">
              <td class="font-monospace" [style.padding-left.px]="12 + n.depth * 18">{{ n.cat.code }}</td>
              <td>{{ n.cat.name }}</td>
              <td>{{ n.cat.productType === 'service' ? 'Servicio' : 'Artículo' }}</td>
              <td class="text-end">{{ margins(n.cat) }}</td>
              <td class="text-end">{{ n.cat.commissionPct ? (n.cat.commissionPct | number:'1.0-2') + ' %' : '' }}</td>
              <td>{{ accountsCount(n.cat) ? accountsCount(n.cat) + ' de 6' : '' }}</td>
              <td><c-badge [color]="n.cat.isActive ? 'success' : 'secondary'">{{ n.cat.isActive ? 'Activa' : 'Inactiva' }}</c-badge></td>
              <td class="text-end text-nowrap">
                @if (canEdit()) {
                  <button cButton color="secondary" variant="ghost" size="sm" title="Subcategoría" (click)="edit(null, n.cat.id)"><svg cIcon name="cilPlus"></svg></button>
                  <button cButton color="secondary" variant="ghost" size="sm" title="Editar" (click)="edit(n.cat)"><svg cIcon name="cilPencil"></svg></button>
                  <button cButton color="secondary" variant="ghost" size="sm" [title]="n.cat.isActive ? 'Desactivar' : 'Activar'" (click)="toggle(n.cat)"><svg cIcon [name]="n.cat.isActive ? 'cilBan' : 'cilCheck'"></svg></button>
                  <button cButton color="danger" variant="ghost" size="sm" title="Eliminar" (click)="remove(n.cat)"><svg cIcon name="cilTrash"></svg></button>
                }
              </td>
            </tr>
          }
        </tbody>
      </table>
    }
  </c-card-body>
</c-card>

<app-category-form [value]="editing()" [all]="all()" [busy]="busy()" (saved)="save($event)" (closed)="editing.set(null)"></app-category-form>
<app-sheet-import-dialog [visible]="importing()" title="Importar categorías" [fields]="importFields" [validate]="validate" [saving]="busy()"
  hint="Código (hasta 8), nombre y, opcional, código madre, tipo, % de ganancia P1-P4, comisión y las 6 cuentas (códigos del plan). Las que ya existen no se tocan."
  (templateRequested)="template()" (confirmed)="runImport($event)" (closed)="importing.set(false)"></app-sheet-import-dialog>
  `,
})
export class ProductCategoriesComponent implements OnInit {
  private svc = inject(CategoriesService);
  private access = inject(InventoryAccessService);
  private notifications = inject(NotificationService);

  /** Las reglas de FacturaEc solo dejan escribir `families` al administrador. */
  readonly canEdit = this.access.isAdmin;
  readonly importFields = CATEGORY_IMPORT_FIELDS;

  all = signal<Category[]>([]);
  loading = signal(true);
  busy = signal(false);
  query = signal('');
  editing = signal<Category | null>(null);
  importing = signal(false);
  private original: Category | null = null;

  rows = computed(() => categoryTree(this.all()).filter(n => matchesQuery(this.query(), n.cat.code, n.cat.name)));

  ngOnInit(): void { this.reload(); }

  async reload(): Promise<void> {
    this.loading.set(true);
    try { this.all.set(await this.svc.load()); }
    catch (e: any) { this.notifications.error('No se pudieron cargar las categorías: ' + (e?.message ?? e)); }
    finally { this.loading.set(false); }
  }

  margins(c: Category): string {
    return c.marginPcts.some(m => m) ? c.marginPcts.map(m => String(Math.round(m * 100) / 100)).join(' / ') : '';
  }

  accountsCount(c: Category): number { return Object.values(c.accounts ?? {}).filter(Boolean).length; }

  edit(c: Category | null, parentId = ''): void {
    this.original = c;
    const base = c ?? { ...emptyCategory(), parentId };
    this.editing.set({ ...base, marginPcts: [...base.marginPcts], accounts: { ...base.accounts } });
  }

  async save(c: Category): Promise<void> {
    c.parentCode = this.all().find(x => x.id === c.parentId)?.code ?? '';
    c.marginPcts = c.marginPcts.map(m => num(m));
    c.commissionPct = num(c.commissionPct);
    const p = categoryProblem(c);
    if (p) { this.notifications.error(p); return; }
    const dup = this.all().find(x => x.id !== c.id && x.code.toUpperCase() === c.code.trim().toUpperCase());
    if (dup) { this.notifications.error(`Ya existe la categoría ${dup.code}.`); return; }
    this.busy.set(true);
    try {
      const before = this.original;
      if (!before) {
        await this.svc.create(c);
        this.notifications.success('Categoría creada.');
      } else {
        await this.svc.update(c);
        const codeChanged = before.code.toUpperCase() !== c.code.trim().toUpperCase();
        if (codeChanged) await this.svc.updateChildrenParentCode(c, this.all().filter(x => x.parentId === c.id));
        if (codeChanged || before.name.trim() !== c.name.trim()) await this.propagate(c);
        else this.notifications.success('Categoría guardada.');
      }
      this.editing.set(null);
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo guardar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }

  /** Los artículos guardan `familyCode`/`familyName`: se ofrece actualizarlos. */
  private async propagate(c: Category): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Categoría guardada',
      text: `Los artículos de «${c.name}» guardan el código y el nombre de su categoría. ¿Los actualizo ahora? Son hasta ${CategoriesService.MAX_RENAMED} artículos por vez.`,
      confirmText: 'Actualizar artículos', cancelText: 'No',
    });
    if (!ok) { this.notifications.success('Categoría guardada. Los artículos conservan el nombre anterior.'); return; }
    const r = await this.svc.renameInProducts(c);
    this.notifications.success(r.truncated
      ? `Se actualizaron ${r.updated} artículos; quedan más: repite la edición para seguir.`
      : `Categoría guardada y ${r.updated} artículo(s) actualizado(s).`);
  }

  async toggle(c: Category): Promise<void> {
    try {
      await this.svc.setActive(c, !c.isActive);
      this.notifications.success(c.isActive ? 'Categoría desactivada.' : 'Categoría activada.');
      await this.reload();
    } catch (e: any) { this.notifications.error('No se pudo cambiar el estado: ' + (e?.message ?? e)); }
  }

  async remove(c: Category): Promise<void> {
    const children = this.all().filter(x => x.parentId === c.id).length;
    if (children) {
      this.notifications.error(`«${c.name}» tiene ${children} subcategoría(s). Muévelas o elimínalas primero, o desactívala.`);
      return;
    }
    try {
      if (await this.svc.hasProducts(c)) {
        const off = await this.notifications.confirm({
          title: 'La categoría tiene artículos',
          text: `«${c.name}» tiene artículos, así que no se puede eliminar. ¿La desactivas? Deja de ofrecerse, pero sus artículos la conservan.`,
          confirmText: 'Desactivar', cancelText: 'Cancelar',
        });
        if (off && c.isActive) await this.toggle(c);
        return;
      }
      const ok = await this.notifications.confirm({
        title: 'Eliminar categoría', text: `«${c.code} · ${c.name}» se borra y no se puede deshacer.`,
        confirmText: 'Eliminar', cancelText: 'Cancelar', icon: 'warning', danger: true,
      });
      if (!ok) return;
      await this.svc.delete(c);
      this.notifications.success('Categoría eliminada.');
      await this.reload();
    } catch (e: any) { this.notifications.error('No se pudo eliminar: ' + (e?.message ?? e)); }
  }

  // ─── Importar ───────────────────────────────────────────────────────────

  template(): void { downloadCategoryTemplate(); }

  openImport(): void { this.importing.set(true); }

  /** Lee el plan al validar: una cuenta que no es de movimiento se descarta con aviso. */
  readonly validate = async (rows: SheetRow[]): Promise<ImportPreviewRow[]> => {
    let codes: Set<string> | null = null;
    try { codes = new Set((await this.svc.movementAccounts()).map(a => a.code)); }
    catch { codes = null; }
    return planCategoryImport(rows, this.all(), codes);
  };

  async runImport(rows: ImportPreviewRow[]): Promise<void> {
    const items = rows.map(r => r.value as CategoryImportItem).filter(Boolean);
    if (!items.length) return;
    this.busy.set(true);
    try {
      const n = await this.svc.importAll(items, this.all());
      this.notifications.success(`${n} categoría(s) importada(s).`);
      this.importing.set(false);
      await this.reload();
    } catch (e: any) {
      this.notifications.error('No se pudo importar: ' + (e?.message ?? e));
    } finally {
      this.busy.set(false);
    }
  }
}
