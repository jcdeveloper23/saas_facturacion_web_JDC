import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { getDocs, limit, query } from '@angular/fire/firestore';
import { AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { PickableItem } from '../shared/item-picker.component';
import { isoToDate } from '../documents/stock-header-fields.component';
import { WAYBILL_ID_TYPES, WAYBILL_ID_TYPE_CODES, blankRecipient, recipientFromInvoice } from './waybill.model';
import { WaybillDraft, blankDraft, draftFromDocument, draftProblem } from './waybill-draft';
import { WAYBILL_NOT_AVAILABLE, WaybillPoint, WaybillRow, WaybillsService, pointKeyOf } from './waybills.service';
import { WaybillRecipientCardComponent } from './waybill-recipient-card.component';
import { WaybillInvoicePickerComponent } from './waybill-invoice-picker.component';
import { InventoryDb } from '../shared/inventory-db.service';

const BASE = '/stock/waybills';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Formulario de la guía de remisión: nueva (`new`) o un borrador (`:id/edit`). */
@Component({
  selector: 'app-waybill-form',
  standalone: true,
  imports: [
    CommonModule, FormsModule, AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule, IconModule,
    WaybillRecipientCardComponent, WaybillInvoicePickerComponent,
  ],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">{{ id ? 'Borrador de guía de remisión' : 'Nueva guía de remisión' }}</span>
  </c-card-header>
  <c-card-body>
    @if (!access.canManageWaybills()) { <c-alert color="warning" class="small">Tu rol no emite comprobantes.</c-alert> }
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else {
      @let d = draft();
      <h6 class="small fw-semibold text-uppercase text-muted">Transporte</h6>
      <c-row class="g-2 mb-3">
        <c-col md="4">
          <label cLabel class="small">Punto de emisión</label>
          <select cSelect sizing="sm" [ngModel]="pointKey()" (ngModelChange)="choosePoint($event)">
            @if (!points().length) { <option value="">Sin puntos de emisión</option> }
            @for (p of points(); track key(p)) { <option [value]="key(p)">{{ key(p) }}{{ p.label ? ' · ' + p.label : '' }}</option> }
          </select>
        </c-col>
        <c-col md="8"><label cLabel class="small">Dirección de partida</label><input cFormControl sizing="sm" [(ngModel)]="d.dirPartida"></c-col>
        <c-col md="4"><label cLabel class="small">Transportista (razón social)</label><input cFormControl sizing="sm" [(ngModel)]="d.razonSocialTransportista"></c-col>
        <c-col md="2">
          <label cLabel class="small">Tipo de id.</label>
          <select cSelect sizing="sm" [(ngModel)]="d.tipoIdentificacionTransportista">
            @for (c of idTypes; track c) { <option [value]="c">{{ idLabels[c] }}</option> }
          </select>
        </c-col>
        <c-col md="3"><label cLabel class="small">Identificación</label><input cFormControl sizing="sm" [(ngModel)]="d.rucTransportista"></c-col>
        <c-col md="3"><label cLabel class="small">Placa</label><input cFormControl sizing="sm" maxlength="20" [(ngModel)]="d.placa"></c-col>
        <c-col md="3"><label cLabel class="small">Inicio del transporte</label><input cFormControl sizing="sm" type="date" [ngModel]="isoOf(d.fechaIniTransporte)" (ngModelChange)="setStart($event)"></c-col>
        <c-col md="3"><label cLabel class="small">Fin del transporte</label><input cFormControl sizing="sm" type="date" [ngModel]="isoOf(d.fechaFinTransporte)" (ngModelChange)="d.fechaFinTransporte = toDate($event)"></c-col>
        <c-col md="6"><label cLabel class="small">Observación (opcional)</label><input cFormControl sizing="sm" maxlength="300" [(ngModel)]="d.notes"></c-col>
      </c-row>

      <div class="d-flex align-items-center mb-2">
        <h6 class="small fw-semibold text-uppercase text-muted mb-0">Destinatarios ({{ d.recipients.length }})</h6>
        <button cButton color="secondary" variant="outline" size="sm" class="ms-auto me-2" (click)="openInvoices(-1)"><svg cIcon name="cilFile" class="me-1"></svg>Desde una factura</button>
        <button cButton color="secondary" variant="outline" size="sm" (click)="addRecipient()"><svg cIcon name="cilPlus" class="me-1"></svg>Destinatario</button>
      </div>
      @for (r of d.recipients; track $index; let i = $index) {
        <app-waybill-recipient-card [recipient]="r" [index]="i" [products]="products()"
          (remove)="removeRecipient(i)" (linkInvoice)="openInvoices(i)"></app-waybill-recipient-card>
      }
      @if (!d.recipients.length) { <div class="small text-muted">Agrega al menos un destinatario.</div> }
    }
  </c-card-body>
  <c-card-footer class="d-flex justify-content-end gap-2">
    <button cButton color="light" (click)="back()" [disabled]="busy()">Cancelar</button>
    <button cButton color="secondary" (click)="saveOnly()" [disabled]="busy() || !access.canManageWaybills()">Guardar borrador</button>
    <button cButton color="primary" (click)="emit()" [disabled]="busy() || !access.canManageWaybills()">
      @if (busy()) { <c-spinner size="sm" class="me-1"></c-spinner> }<svg cIcon name="cilTruck" class="me-1"></svg>Emitir
    </button>
  </c-card-footer>
</c-card>
<app-waybill-invoice-picker [visible]="pickerFor() !== null" [loading]="invoicesLoading()" [invoices]="invoices()"
  (picked)="useInvoice($event)" (closed)="pickerFor.set(null)"></app-waybill-invoice-picker>
  `,
})
export class WaybillFormComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  readonly access = inject(InventoryAccessService);
  private svc = inject(WaybillsService);
  private db = inject(InventoryDb);
  private notifications = inject(NotificationService);

  readonly id = this.route.snapshot.paramMap.get('id');
  readonly idTypes = WAYBILL_ID_TYPE_CODES;
  readonly idLabels = WAYBILL_ID_TYPES;
  readonly key = pointKeyOf;
  readonly isoOf = iso;
  readonly toDate = isoToDate;

  loading = signal(true);
  busy = signal(false);
  draft = signal<WaybillDraft>(blankDraft());
  points = signal<WaybillPoint[]>([]);
  products = signal<PickableItem[]>([]);
  invoices = signal<WaybillRow[]>([]);
  invoicesLoading = signal(false);
  /** Para qué destinatario se elige factura: -1 = uno nuevo; null = cerrado. */
  pickerFor = signal<number | null>(null);
  pointKey = computed(() => `${this.draft().establishment}-${this.draft().emissionPoint}`);

  async ngOnInit(): Promise<void> {
    try {
      const [points, def, products, existing] = await Promise.all([
        this.svc.emissionPoints(), this.svc.defaultPoint(), this.loadProducts(), this.id ? this.svc.read(this.id) : Promise.resolve(undefined),
      ]);
      this.points.set(points);
      this.products.set(products);
      if (existing) {
        if (existing['status'] !== 'draft') { this.router.navigate([BASE, this.id]); return; }
        this.draft.set(draftFromDocument(existing));
      } else {
        const p = points.find(x => pointKeyOf(x) === def) ?? points[0];
        if (p) this.applyPoint(p);
      }
    } catch (e: any) {
      this.notifications.error('No se pudo cargar la guía: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  /** El catálogo para agregar artículos (hasta 500, como el buscador de la factura). */
  private async loadProducts(): Promise<PickableItem[]> {
    const snap = await getDocs(query(this.db.col('products'), limit(500)));
    return snap.docs
      .map(x => ({ id: x.id, m: x.data() as any }))
      .filter(x => x.m.isActive !== false)
      .map(x => ({ id: x.id, sku: String(x.m.sku ?? ''), name: String(x.m.name ?? '') }));
  }

  private refresh(): void { this.draft.update(d => ({ ...d })); }

  private applyPoint(p: WaybillPoint): void {
    const d = this.draft();
    const prev = this.points().find(x => pointKeyOf(x) === this.pointKey());
    d.establishment = p.establishment;
    d.emissionPoint = p.emissionPoint;
    if (!d.dirPartida.trim() || (prev && d.dirPartida.trim() === prev.address.trim())) d.dirPartida = p.address;
    this.refresh();
  }

  choosePoint(k: string): void {
    const p = this.points().find(x => pointKeyOf(x) === k);
    if (p) this.applyPoint(p);
  }

  setStart(v: string): void {
    const d = this.draft();
    const sameEnd = d.fechaFinTransporte.getTime() === d.fechaIniTransporte.getTime();
    d.fechaIniTransporte = isoToDate(v);
    if (sameEnd || d.fechaFinTransporte < d.fechaIniTransporte) d.fechaFinTransporte = d.fechaIniTransporte;
    this.refresh();
  }

  addRecipient(): void { this.draft().recipients.push(blankRecipient()); this.refresh(); }
  removeRecipient(i: number): void { this.draft().recipients.splice(i, 1); this.refresh(); }

  async openInvoices(i: number): Promise<void> {
    this.pickerFor.set(i);
    if (this.invoices().length) return;
    this.invoicesLoading.set(true);
    try { this.invoices.set(await this.svc.authorizedInvoices()); }
    catch (e: any) { this.notifications.error('No se pudieron cargar las facturas: ' + (e?.message ?? e)); }
    finally { this.invoicesLoading.set(false); }
  }

  useInvoice(f: WaybillRow): void {
    const i = this.pickerFor();
    const fromInv = recipientFromInvoice(f.id, f.data);
    const d = this.draft();
    if (i === null || i < 0) d.recipients.push(fromInv);
    else Object.assign(d.recipients[i], {
      invoiceId: fromInv.invoiceId, numDocSustento: fromInv.numDocSustento,
      numAutDocSustento: fromInv.numAutDocSustento, fechaEmisionDocSustento: fromInv.fechaEmisionDocSustento,
    });
    this.pickerFor.set(null);
    this.refresh();
  }

  private async save(): Promise<string> { return this.svc.saveDraft(this.draft(), this.id); }

  async saveOnly(): Promise<void> {
    this.busy.set(true);
    try {
      const id = await this.save();
      this.notifications.success('Borrador guardado');
      this.router.navigate([BASE, id]);
    } catch (e: any) {
      this.notifications.error(e?.message ?? 'No se pudo guardar');
    } finally { this.busy.set(false); }
  }

  async emit(): Promise<void> {
    const p = draftProblem(this.draft());
    if (p) { this.notifications.error(p); return; }
    const ok = await this.notifications.confirm({
      title: 'Emitir guía de remisión',
      text: 'Se le asigna el siguiente número de la serie y se envía al SRI. Una guía emitida ya no se puede editar.',
      confirmText: 'Emitir', cancelText: 'Cancelar',
    });
    if (!ok) return;
    this.busy.set(true);
    let id: string | null = null;
    try {
      id = await this.save();
      const number = await this.svc.emit(id);
      this.notifications.success(`Guía ${number} emitida. El SRI responde en unos segundos`);
    } catch (e: any) {
      if (e?.notAvailable) this.notifications.error(WAYBILL_NOT_AVAILABLE);
      else this.notifications.error(e?.message ?? 'No se pudo emitir la guía');
    } finally {
      this.busy.set(false);
    }
    if (id) this.router.navigate([BASE, id]);
  }

  back(): void { this.router.navigate(this.id ? [BASE, this.id] : [BASE]); }
}
