import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule, Location } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../../core/services/notification.service';
import { InventoryAccessService } from '../../shared/inventory-access.service';
import { SheetImportDialogComponent } from '../../shared/sheet-import-dialog.component';
import { StockAccountFieldComponent } from '../stock-account-field.component';
import { CountFormState } from './count-form.state';
import { CountQuickBarComponent } from './count-quick-bar.component';
import { CountSheetImport } from './count-sheet-import';
import { CountTableComponent } from './count-table.component';

/**
 * Toma física (`physical_count_form_screen.dart`): cabecera (almacén,
 * categoría, toma rápida, fecha, cuenta, notas), lo contado, descargar y
 * cargar la planilla, «Guardar» (borrador) y «Tomar acción» (aplica las
 * diferencias). Ruta `new` o `:id/edit` (un borrador).
 */
@Component({
  selector: 'app-physical-count-form',
  standalone: true,
  providers: [CountFormState, CountSheetImport],
  imports: [
    CommonModule, AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule, IconModule,
    StockAccountFieldComponent, CountQuickBarComponent, CountTableComponent, SheetImportDialogComponent,
  ],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex flex-wrap align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">{{ c.number() ? 'Toma física ' + c.number() : 'Nueva toma física' }}</span>
    <span class="small text-muted">Guarda lo contado y sigue después; «Tomar acción» aplica solo las diferencias</span>
  </c-card-header>
  <c-card-body>
    @if (!access.canCreateStock()) {
      <c-alert color="info" class="small">Solo lectura: tu rol no tiene permiso para hacer tomas físicas (Inventario › Crear).</c-alert>
    }
    @if (c.loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else {
      <c-row class="g-3">
        <c-col md="3">
          <label cLabel class="small fw-semibold">Almacén</label>
          <select cSelect sizing="sm" [value]="c.warehouseCode()" [disabled]="locked()"
                  (change)="c.resetHeader(setWarehouse($any($event.target).value))">
            @for (w of c.warehouses(); track w.code) { <option [value]="w.code">{{ w.code }} · {{ w.name }}</option> }
          </select>
        </c-col>
        <c-col md="3">
          <label cLabel class="small fw-semibold">Categoría</label>
          <select cSelect sizing="sm" [value]="c.familyId()" [disabled]="locked()"
                  (change)="c.resetHeader(setFamily($any($event.target).value))">
            <option value="">Todas</option>
            @for (f of c.families(); track f.id) { <option [value]="f.id">{{ f.name }}</option> }
          </select>
        </c-col>
        <c-col md="2">
          <label cLabel class="small fw-semibold">Fecha</label>
          <input cFormControl sizing="sm" type="date" [value]="c.date()" [disabled]="!c.editable()" (change)="c.date.set($any($event.target).value)">
        </c-col>
        <c-col md="4">
          <app-stock-account-field [accounts]="c.accounts()" [disabled]="!c.editable()" [noDefault]="c.noDefaultAccount()"
                                   [(account)]="c.account"></app-stock-account-field>
        </c-col>
        <c-col md="8">
          <label cLabel class="small fw-semibold">Notas</label>
          <input cFormControl sizing="sm" [value]="c.notes()" [disabled]="!c.editable()" (input)="c.notes.set($any($event.target).value)">
        </c-col>
        <c-col md="4" class="d-flex align-items-end">
          <div class="form-check">
            <input class="form-check-input" type="checkbox" id="quick-count" [checked]="c.quick()" [disabled]="locked()"
                   (change)="c.resetHeader(setQuick($any($event.target).checked))">
            <label class="form-check-label small" for="quick-count">Toma física rápida: solo los artículos que escribas o escanees</label>
          </div>
        </c-col>
      </c-row>

      <div class="d-flex flex-wrap gap-2 align-items-center mt-4 mb-2">
        @if (!c.quick() && !c.lines().length) {
          <button cButton color="primary" variant="outline" size="sm" [disabled]="c.loadingItems() || !c.warehouseCode()" (click)="loadItems()">
            @if (c.loadingItems()) { <c-spinner size="sm" class="me-1"></c-spinner> } Cargar artículos
          </button>
        }
        <button cButton color="secondary" variant="outline" size="sm" (click)="sheet.download()">
          <svg cIcon name="cilCloudDownload" class="me-1"></svg> Descargar toma
        </button>
        <button cButton color="secondary" variant="outline" size="sm" [disabled]="!c.editable() || !c.itemsLoaded()" (click)="sheet.open.set(true)">
          Cargar toma
        </button>
      </div>
      @if (c.quick() && c.editable()) {
        <div class="mb-3"><app-count-quick-bar [state]="c" [enabled]="c.editable()"></app-count-quick-bar></div>
      }
      <app-count-table [lines]="c.lines()" [editable]="c.editable()"
        [emptyText]="c.quick() ? 'Escribe o escanea un código para empezar.' : 'Carga los artículos para contar.'"
        (counted)="c.setCounted($event.productId, $event.value)"></app-count-table>
      <div class="small text-muted mt-2">Valor neto de las diferencias: $ {{ c.netValue() | number:'1.2-2' }}</div>
    }
  </c-card-body>
  <c-card-footer class="d-flex flex-wrap justify-content-end gap-2">
    @if (c.saved() && c.status() === 'draft' && access.canDeleteStock()) {
      <button cButton color="danger" variant="outline" class="me-auto" [disabled]="c.busy()" (click)="remove()">
        <svg cIcon name="cilTrash" class="me-1"></svg> Eliminar
      </button>
    }
    <button cButton color="light" (click)="back()" [disabled]="c.busy()">Cerrar</button>
    <button cButton color="primary" variant="outline" [disabled]="!c.editable() || !access.canCreateStock() || !c.warehouseCode()" (click)="save()">
      <svg cIcon name="cilSave" class="me-1"></svg> Guardar
    </button>
    <button cButton color="primary" [disabled]="!c.editable() || !access.canCreateStock()" (click)="takeAction()">
      @if (c.busy()) { <c-spinner size="sm" class="me-1"></c-spinner> } Tomar acción ({{ c.diffLines().length }})
    </button>
  </c-card-footer>
</c-card>

<app-sheet-import-dialog [visible]="sheet.open()" title="Cargar toma" [hint]="sheet.hint" [fields]="sheet.fields"
  [validate]="sheet.validate" (templateRequested)="sheet.download()" (confirmed)="sheet.apply($event)" (closed)="sheet.open.set(false)">
</app-sheet-import-dialog>
  `,
})
export class PhysicalCountFormComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private location = inject(Location);
  private notifications = inject(NotificationService);
  readonly access = inject(InventoryAccessService);
  readonly c = inject(CountFormState);
  readonly sheet = inject(CountSheetImport);

  /** Almacén, categoría y modo se fijan al cargar artículos o guardar. */
  locked(): boolean { return this.c.saved() || this.c.lines().length > 0 || !this.c.editable(); }

  setWarehouse(code: string) { return () => this.c.warehouseCode.set(code); }
  setFamily(id: string) { return () => this.c.familyId.set(id); }
  setQuick(v: boolean) { return () => this.c.quick.set(v); }

  async ngOnInit(): Promise<void> {
    try {
      await this.c.init(this.route.snapshot.paramMap.get('id'));
      if (this.c.status() !== 'draft') this.router.navigate(['/stock/physical-counts', this.c.docId()], { replaceUrl: true });
    } catch (e: any) {
      this.notifications.error('No se pudo abrir la toma: ' + (e?.message ?? e));
    }
  }

  private async run(task: () => Promise<void>, fail: string): Promise<void> {
    this.c.busy.set(true);
    try {
      await task();
    } catch (e: any) {
      this.notifications.error(`${fail}: ${e?.message ?? e}`);
    } finally {
      this.c.busy.set(false);
    }
  }

  loadItems(): Promise<void> {
    return this.run(async () => {
      await this.c.loadItems();
      if (!this.c.lines().length) this.notifications.warning('No hay artículos con control de stock en esa selección.');
    }, 'No se pudieron cargar los artículos');
  }

  save(): Promise<void> {
    return this.run(async () => {
      const isNew = !this.c.saved();
      await this.c.save();
      this.notifications.success(`Toma ${this.c.number()} guardada.`);
      // Sin volver a cargar la pantalla: solo la dirección, para poder seguir después.
      if (isNew) this.location.replaceState(`/stock/physical-counts/${this.c.docId()}/edit`);
    }, 'No se pudo guardar');
  }

  async takeAction(): Promise<void> {
    if (!this.c.account() && this.c.accounts().length) {
      this.notifications.error('Elige la cuenta contable de la toma antes de aplicarla.');
      return;
    }
    if (!this.c.countedLines().length) { this.notifications.error('Todavía no hay nada contado.'); return; }
    const ok = await this.notifications.confirm({
      title: 'Tomar acción',
      text: `Se deja el stock de ${this.c.warehouse()?.name || this.c.warehouseCode()} en lo contado, solo en los artículos `
        + 'con diferencia, comparando con el stock de este momento. Queda en el kardex y genera el asiento. '
        + 'Después la toma ya no se puede editar.',
      confirmText: 'Aplicar', cancelText: 'Cancelar',
    });
    if (!ok) return;
    await this.run(async () => {
      const r = await this.c.takeAction();
      this.notifications.success(`${r.number} aplicada: ${r.changed} artículo(s) ajustados.`);
      this.router.navigate(['/stock/physical-counts', this.c.docId()], { replaceUrl: true });
    }, 'No se pudo aplicar');
  }

  async remove(): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Eliminar borrador',
      text: `La toma ${this.c.number()} y todo lo contado se eliminan por completo. No movió existencias.`,
      confirmText: 'Eliminar', cancelText: 'Cancelar', danger: true,
    });
    if (!ok) return;
    await this.run(async () => {
      await this.c.deleteDraft();
      this.notifications.success(`Toma ${this.c.number()} eliminada.`);
      this.back();
    }, 'No se pudo eliminar');
  }

  back(): void { this.router.navigate(['/stock/physical-counts']); }
}
