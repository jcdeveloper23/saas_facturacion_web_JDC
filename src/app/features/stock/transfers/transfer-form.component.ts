import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { StockItem } from '../documents/stock-document.model';
import { isoToDate } from '../documents/stock-header-fields.component';
import { InventoryAccessService } from '../shared/inventory-access.service';
import {
  StockTransferDoc, TRANSFER_STATUS_COLORS, TRANSFER_STATUS_LABELS, TransferLine, TransferWarehouse, warehouseLabel
} from './stock-transfer.model';
import { TransfersService } from './transfers.service';
import { TransferApplyService } from './transfer-apply.service';
import { TransferWaybillService } from './transfer-waybill.service';
import { TransferLinesComponent } from './transfer-lines.component';

const BASE = '/stock/transfers';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Traspaso entre bodegas: nuevo (`new`) o uno guardado (`:id`), con Aplicar, Cancelar y su guía de remisión. */
@Component({
  selector: 'app-transfer-form',
  standalone: true,
  imports: [
    CommonModule, FormsModule, AlertModule, BadgeModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule,
    IconModule, TransferLinesComponent,
  ],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">{{ saved() ? 'Traspaso ' + saved()!.number : 'Nuevo traspaso entre bodegas' }}</span>
    @if (saved(); as s) { <c-badge [color]="colors[s.status]">{{ labels[s.status] }}</c-badge> }
    @if (saved(); as s) {
      @if (s.status !== 'CANCELLED' && (s.waybillId || (access.canCreateStock() && access.canManageWaybills()))) {
        <button cButton color="secondary" variant="outline" size="sm" class="ms-auto" [disabled]="busy()" (click)="waybill()">
          <svg cIcon name="cilTruck" class="me-1"></svg>{{ s.waybillId ? 'Ver guía de remisión' : 'Generar guía de remisión' }}
        </button>
      }
    }
  </c-card-header>
  <c-card-body>
    @if (readOnlyNote(); as note) { <c-alert color="info" class="small">{{ note }}</c-alert> }
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else {
      <c-row class="g-3 mb-3">
        <c-col md="4">
          <label cLabel class="small fw-semibold">Origen</label>
          <select cSelect sizing="sm" [ngModel]="originCode()" (ngModelChange)="setOrigin($event)" [disabled]="!editable()">
            @for (w of warehouses(); track w.code) { <option [value]="w.code">{{ wl(w) }}</option> }
          </select>
        </c-col>
        <c-col md="4">
          <label cLabel class="small fw-semibold">Destino</label>
          <select cSelect sizing="sm" [ngModel]="destinationCode()" (ngModelChange)="destinationCode.set($event)" [disabled]="!editable()">
            @for (w of warehouses(); track w.code) { <option [value]="w.code">{{ wl(w) }}</option> }
          </select>
        </c-col>
        <c-col md="4">
          <label cLabel class="small fw-semibold">Fecha</label>
          <input cFormControl sizing="sm" type="date" [ngModel]="date()" (ngModelChange)="date.set($event)" [disabled]="!editable()">
        </c-col>
        <c-col md="12">
          <label cLabel class="small fw-semibold">Notas (opcional)</label>
          <input cFormControl sizing="sm" [ngModel]="notes()" (ngModelChange)="notes.set($event)" [disabled]="!editable()">
        </c-col>
      </c-row>
      @if (warehouses().length < 2) { <c-alert color="warning" class="small">Hacen falta al menos dos almacenes activos (Configuración › Almacenes).</c-alert> }
      @if (saved(); as s) {
        @if (s.status === 'RECEIVED') { <div class="small text-muted mb-2">Aplicado por {{ s.receivedByName || '—' }}.</div> }
        @if (s.status === 'CANCELLED') { <div class="small text-muted mb-2">Cancelado{{ s.cancelReason ? ': ' + s.cancelReason : '' }}.</div> }
      }
      <app-transfer-lines [lines]="lines()" [items]="items()" [editable]="editable()"
        (add)="addItem($event)" (remove)="removeLine($event)" (changed)="touch()"></app-transfer-lines>
    }
  </c-card-body>
  @if (isDraft() && (editable() || access.canCreateStock())) {
    <c-card-footer class="d-flex justify-content-end gap-2 flex-wrap">
      @if (saved() && access.canEditStock()) {
        <div class="input-group input-group-sm me-auto" style="max-width:380px">
          <input cFormControl sizing="sm" placeholder="Motivo de cancelación (opcional)" [ngModel]="cancelReason()" (ngModelChange)="cancelReason.set($event)">
          <button cButton color="danger" variant="outline" [disabled]="busy()" (click)="cancelTransfer()">Cancelar traspaso</button>
        </div>
      }
      <button cButton color="light" [disabled]="busy()" (click)="back()">Salir</button>
      @if (editable()) {
        <button cButton color="secondary" [disabled]="busy()" (click)="saveOnly()">Guardar borrador</button>
      }
      @if (access.canCreateStock()) {
        <button cButton color="primary" [disabled]="busy()" (click)="apply()">
          @if (busy()) { <c-spinner size="sm" class="me-1"></c-spinner> }Aplicar traspaso
        </button>
      }
    </c-card-footer>
  }
</c-card>
  `,
})
export class TransferFormComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly access = inject(InventoryAccessService);
  private svc = inject(TransfersService);
  private applier = inject(TransferApplyService);
  private waybills = inject(TransferWaybillService);
  private notifications = inject(NotificationService);

  readonly labels = TRANSFER_STATUS_LABELS;
  readonly colors = TRANSFER_STATUS_COLORS;
  readonly wl = warehouseLabel;
  private readonly id = this.route.snapshot.paramMap.get('id');

  loading = signal(true);
  busy = signal(false);
  saved = signal<StockTransferDoc | null>(null);
  warehouses = signal<TransferWarehouse[]>([]);
  items = signal<StockItem[]>([]);
  originCode = signal('');
  destinationCode = signal('');
  date = signal(iso(new Date()));
  notes = signal('');
  lines = signal<TransferLine[]>([]);
  cancelReason = signal('');

  /** Nuevo o en borrador: lo único que aún se puede tocar. */
  isDraft = computed(() => !this.saved() || this.saved()!.status === 'DRAFT');
  /** Crear el borrador pide `stock.create`; cambiarlo o cancelarlo, `stock.edit`. */
  editable = computed(() => this.isDraft() && (this.saved() ? this.access.canEditStock() : this.access.canCreateStock()));
  /** Aviso de solo lectura según lo que le falte al rol. */
  readOnlyNote = computed(() => {
    if (!this.isDraft() || this.editable()) return null;
    if (!this.saved()) return 'Solo lectura: tu rol no tiene permiso para crear traspasos (Inventario › Crear).';
    return this.access.canCreateStock()
      ? 'Tu rol puede aplicar este borrador tal como está, pero no cambiarlo ni cancelarlo (Inventario › Editar).'
      : 'Solo lectura: tu rol no tiene permiso para cambiar ni aplicar traspasos (Inventario › Editar / Crear).';
  });

  async ngOnInit(): Promise<void> {
    try {
      const whs = await this.svc.warehouses();
      this.warehouses.set(whs);
      this.originCode.set(whs[0]?.code ?? '');
      this.destinationCode.set(whs[1]?.code ?? '');
      if (this.id) {
        const t = await this.svc.read(this.id);
        if (!t) throw new Error('el traspaso ya no existe');
        this.fromTransfer(t);
      }
      if (this.editable()) {
        this.items.set(await this.svc.trackedItems());
        await this.refreshAvailable();
      }
    } catch (e: any) {
      this.notifications.error('No se pudo abrir el traspaso: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  private fromTransfer(t: StockTransferDoc): void {
    this.saved.set(t);
    this.originCode.set(t.originCode);
    this.destinationCode.set(t.destinationCode);
    this.date.set(iso(t.date ?? new Date()));
    this.notes.set(t.notes);
    this.lines.set(t.lines.map(l => ({ ...l })));
  }

  /** Lo disponible de cada línea en el origen elegido. */
  private async refreshAvailable(): Promise<void> {
    const ls = this.lines();
    if (!ls.length || !this.originCode()) return;
    const q = await this.svc.stockIn(ls.map(l => l.productId), this.originCode());
    this.lines.set(ls.map(l => ({ ...l, available: q.get(l.productId) ?? 0 })));
  }

  setOrigin(code: string): void {
    this.originCode.set(code);
    this.refreshAvailable().catch(() => undefined);
  }

  async addItem(item: StockItem): Promise<void> {
    const line: TransferLine = { productId: item.id, sku: item.sku, name: item.name, qty: 0, notes: '', available: 0 };
    this.lines.update(ls => [...ls, line]);
    try {
      const q = await this.svc.stockIn([item.id], this.originCode());
      line.available = q.get(item.id) ?? 0;
      this.touch();
    } catch { /* lo disponible es informativo */ }
  }

  removeLine(l: TransferLine): void { this.lines.update(ls => ls.filter(x => x !== l)); }
  touch(): void { this.lines.update(ls => [...ls]); }

  private async save(): Promise<string> {
    const o = this.warehouses().find(w => w.code === this.originCode());
    const d = this.warehouses().find(w => w.code === this.destinationCode());
    if (!o || !d) throw new Error('Elige el origen y el destino.');
    const id = await this.svc.saveDraft({
      id: this.saved()?.id, origin: o, destination: d, date: isoToDate(this.date()), notes: this.notes(), lines: this.lines(),
    });
    const t = await this.svc.read(id);
    if (t) this.saved.set(t);
    return id;
  }

  async saveOnly(): Promise<void> {
    this.busy.set(true);
    try {
      const isNew = !this.saved();
      const id = await this.save();
      this.notifications.success(`Traspaso ${this.saved()?.number ?? ''} guardado en borrador.`);
      if (isNew) this.router.navigate([BASE, id], { replaceUrl: true });
    } catch (e: any) {
      this.notifications.error(e?.message ?? 'No se pudo guardar.');
    } finally { this.busy.set(false); }
  }

  async apply(): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Aplicar traspaso',
      text: 'Sale del origen y entra en el destino ahora. Un traspaso aplicado ya no se puede cambiar ni cancelar.',
      confirmText: 'Aplicar',
    });
    if (!ok) return;
    this.busy.set(true);
    const isNew = !this.saved();
    try {
      // Sin `stock.edit` un borrador ya guardado se aplica tal como está.
      const id = this.editable() ? await this.save() : this.saved()!.id;
      const number = await this.applier.apply(id);
      const t = await this.svc.read(id);
      if (t) this.fromTransfer(t);
      this.notifications.success(`Traspaso ${number} aplicado.`);
    } catch (e: any) {
      this.notifications.error(e?.message ?? 'No se pudo aplicar.');
    } finally { this.busy.set(false); }
    // Si se guardó como borrador (aunque no se aplicara), la URL pasa a su id.
    const savedId = this.saved()?.id;
    if (isNew && savedId) this.router.navigate([BASE, savedId], { replaceUrl: true });
  }

  async cancelTransfer(): Promise<void> {
    const s = this.saved();
    if (!s) return;
    const ok = await this.notifications.confirm({
      title: `Cancelar ${s.number}`, text: 'No mueve existencias. Queda en la lista como cancelado.',
      confirmText: 'Cancelar traspaso', cancelText: 'Volver', danger: true,
    });
    if (!ok) return;
    this.busy.set(true);
    try {
      await this.svc.cancel(s.id, this.cancelReason());
      const t = await this.svc.read(s.id);
      if (t) this.fromTransfer(t);
      this.notifications.success('Traspaso cancelado.');
    } catch (e: any) {
      this.notifications.error(e?.message ?? 'No se pudo cancelar.');
    } finally { this.busy.set(false); }
  }

  async waybill(): Promise<void> {
    const s = this.saved();
    if (!s) return;
    this.busy.set(true);
    try {
      const { id, created } = await this.waybills.generate(s);
      if (created) this.notifications.success('Guía de remisión creada en borrador: completa el transportista y la placa.');
      this.router.navigate(created ? ['/stock/waybills', id, 'edit'] : ['/stock/waybills', id]);
    } catch (e: any) {
      this.notifications.error('No se pudo crear la guía: ' + (e?.message ?? e));
    } finally { this.busy.set(false); }
  }

  back(): void { this.router.navigate([BASE]); }
}
