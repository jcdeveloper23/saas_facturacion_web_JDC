import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { PermissionsService } from '../../../core/services/permissions.service';
import { PriceTier } from '../../products/models/price-list';
import { ProductImageService } from '../../products/services/product-image.service';
import { CategoriesService } from '../categories/categories.service';
import { Category, categoryTree } from '../categories/category.model';
import { ItemPickerComponent } from '../shared/item-picker.component';
import { num, parseQty, round2 } from '../shared/inventory-math';
import { ProductUnit, UnitsService, unitLabel } from '../units/units.service';
import { ComboDetails, emptyComboDetails, marginsAgainst } from './combo-details';
import { ComboImageCardComponent } from './combo-image-card.component';
import { ComboItemRow, ComboItemsTableComponent } from './combo-items-table.component';
import {
  ComboItem, ComboProduct, DEFAULT_TAX_RATES, MAX_COMBO_ITEMS, TaxRateOption, comboMetrics, comboProblem, comboUpdateMap, marginOn
} from './combo.model';
import { ComboPricesEditorComponent } from './combo-prices-editor.component';
import { CombosService } from './combos.service';

/** Ficha de un combo (`/stock/combos/new` o `/stock/combos/:id`), como `combo_form_screen.dart`. */
@Component({
  selector: 'app-combo-form',
  standalone: true,
  imports: [CommonModule, FormsModule, AlertModule, ButtonModule, CardModule, FormModule, GridModule, SpinnerModule, IconModule,
    ItemPickerComponent, ComboImageCardComponent, ComboItemsTableComponent, ComboPricesEditorComponent],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">{{ isNew ? 'Nuevo combo' : 'Combo ' + sku }}</span>
    @if (!isNew && !isActive) { <span class="badge bg-secondary">Inactivo</span> }
  </c-card-header>
  <c-card-body>
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else {
      @if (readOnly()) { <c-alert color="info" class="small">Tu rol no puede editar artículos.</c-alert> }
      <c-row class="g-3">
        <c-col lg="9">
          <c-row class="g-2">
            <c-col md="3"><label cLabel class="small fw-semibold">Código</label><input cFormControl sizing="sm" maxlength="18" [disabled]="readOnly()" [(ngModel)]="sku"></c-col>
            <c-col md="3"><label cLabel class="small fw-semibold">Código de barras (EAN)</label><input cFormControl sizing="sm" [disabled]="readOnly()" [(ngModel)]="barcode"></c-col>
            <c-col md="6"><label cLabel class="small fw-semibold">Nombre</label><input cFormControl sizing="sm" [disabled]="readOnly()" [(ngModel)]="name"></c-col>
            <c-col md="4">
              <label cLabel class="small fw-semibold">Categoría</label>
              <select cSelect sizing="sm" [disabled]="readOnly()" [(ngModel)]="familyId">
                <option value="">— Sin categoría —</option>
                @for (f of families(); track f.id) { <option [value]="f.id">{{ f.code }} · {{ f.name }}</option> }
              </select>
            </c-col>
            <c-col md="3">
              <label cLabel class="small fw-semibold">Unidad</label>
              <select cSelect sizing="sm" [disabled]="readOnly()" [(ngModel)]="unitCode">
                <option value="">— Sin unidad —</option>
                @for (u of units(); track u.id) { <option [value]="u.code">{{ label(u) }}</option> }
              </select>
            </c-col>
            <c-col md="2"><label cLabel class="small fw-semibold">Comisión %</label><input cFormControl sizing="sm" inputmode="decimal" class="text-end" [disabled]="readOnly()" [(ngModel)]="commission"></c-col>
            <c-col md="2">
              <label cLabel class="small fw-semibold">Impuesto</label>
              <select cSelect sizing="sm" [disabled]="readOnly()" [ngModel]="taxCode()" (ngModelChange)="taxCode.set($event)">
                @for (t of taxRates(); track t.code) { <option [value]="t.code">{{ t.name || t.rate + ' %' }}</option> }
              </select>
            </c-col>
            <c-col md="1" class="d-flex align-items-end">
              <c-form-check class="small"><input cFormCheckInput type="checkbox" id="tourism" [disabled]="readOnly()" [(ngModel)]="isTourism"><label cFormCheckLabel for="tourism">Turismo</label></c-form-check>
            </c-col>
          </c-row>

          <h6 class="mt-4 mb-2 small fw-semibold text-uppercase text-muted">Precios</h6>
          <app-combo-prices-editor [tiers]="prices()" [cost]="metrics().cost" [taxRate]="taxRate().rate" [readOnly]="readOnly()" (tiersChange)="prices.set($event)"></app-combo-prices-editor>

          <h6 class="mt-4 mb-2 small fw-semibold text-uppercase text-muted">Componentes ({{ rows().length }}/{{ max }})</h6>
          @if (!readOnly()) { <app-item-picker [items]="candidates()" [excludeIds]="excluded()" (picked)="add($event)"></app-item-picker> }
          @if (rows().length) {
            <app-combo-items-table [rows]="rows()" [components]="components()" [readOnly]="readOnly()" (qtyChange)="setQty($event.index, $event.value)" (removed)="remove($event)"></app-combo-items-table>
          }
        </c-col>
        <c-col lg="3">
          <app-combo-image-card [url]="imageUrl()" [pending]="pendingImage()" [readOnly]="readOnly()" (picked)="pendingImage.set($event)" (removed)="pendingImage.set(null); imageUrl.set('')"></app-combo-image-card>
          <div class="small mt-3 border rounded p-2 bg-light">
            <div>P.V.P. con IVA: <strong>$ {{ priceWithTax() | number:'1.2-2' }}</strong></div>
            <div>Costo: $ {{ metrics().cost | number:'1.2-2' }}</div>
            <div>Margen P1: {{ margin() === null ? '—' : (margin()! | number:'1.0-1') + ' %' }}</div>
            <div>Se pueden armar: {{ metrics().buildable === null ? 'sin límite' : metrics().buildable }}</div>
          </div>
        </c-col>
      </c-row>
    }
  </c-card-body>
  <c-card-footer class="d-flex justify-content-end gap-2">
    <button cButton color="light" (click)="back()" [disabled]="saving()">Cancelar</button>
    <button cButton color="primary" (click)="save()" [disabled]="saving() || readOnly() || loading()">
      @if (saving()) { <c-spinner size="sm" class="me-1"></c-spinner> } Guardar
    </button>
  </c-card-footer>
</c-card>
  `,
})
export class ComboFormComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private svc = inject(CombosService);
  private categories = inject(CategoriesService);
  private unitsSvc = inject(UnitsService);
  private images = inject(ProductImageService);
  private perms = inject(PermissionsService);
  private notifications = inject(NotificationService);

  readonly id = this.route.snapshot.paramMap.get('id') ?? 'new';
  readonly isNew = this.id === 'new';
  readonly max = MAX_COMBO_ITEMS;
  readonly readOnly = computed(() => !this.perms.permissions().includes(this.isNew ? 'products.create' : 'products.edit'));
  readonly label = unitLabel;

  loading = signal(true);
  saving = signal(false);
  candidates = signal<ComboProduct[]>([]);
  components = signal(new Map<string, ComboProduct>());
  taxRates = signal<TaxRateOption[]>(DEFAULT_TAX_RATES);
  families = signal<Category[]>([]);
  units = signal<ProductUnit[]>([]);
  rows = signal<ComboItemRow[]>([]);
  prices = signal<PriceTier[]>(emptyComboDetails().prices);
  taxCode = signal('');
  imageUrl = signal('');
  pendingImage = signal<File | null>(null);
  sku = '';
  name = '';
  barcode = '';
  commission: string | number = '';
  familyId = '';
  unitCode = '';
  isTourism = false;
  isActive = true;
  private initial: ComboDetails = emptyComboDetails();
  private newId = '';

  items = computed<ComboItem[]>(() => this.rows().map(r => ({ ...r.item, qty: parseQty(r.qty) ?? 0 })));
  metrics = computed(() => comboMetrics(this.items(), this.components()));
  taxRate = computed(() => this.taxRates().find(t => t.code === this.taxCode()) ?? this.taxRates()[0]);
  priceWithTax = computed(() => round2((this.prices()[0]?.price ?? 0) * (1 + this.taxRate().rate / 100)));
  margin = computed(() => marginOn(this.prices()[0]?.price ?? 0, this.metrics().cost));
  excluded = computed(() => [this.id, ...this.rows().map(r => r.item.productId)]);

  async ngOnInit(): Promise<void> {
    try {
      const [cands, rates, fams, units, combo] = await Promise.all([
        this.svc.candidates(), this.svc.taxRates(), this.categories.load(), this.unitsSvc.load(),
        this.isNew ? Promise.resolve(null) : this.svc.get(this.id),
      ]);
      this.candidates.set(cands);
      this.taxRates.set(rates);
      this.taxCode.set(rates.find(r => r.rate === 15)?.code ?? rates[0]?.code ?? '');
      const d = combo?.details ?? emptyComboDetails();
      this.families.set(categoryTree(fams).map(n => n.cat).filter(f => f.isActive || f.id === d.familyId));
      this.units.set(units.filter(u => u.isActive || u.code === d.saleUnitCode));
      if (combo) {
        this.initial = d;
        this.sku = combo.sku;
        this.name = combo.name;
        this.isActive = combo.isActive;
        this.barcode = d.barcode;
        this.commission = d.commissionPct || '';
        this.familyId = d.familyId;
        this.unitCode = d.saleUnitCode;
        this.isTourism = d.isTourism;
        this.imageUrl.set(d.imageUrl);
        this.prices.set(d.prices);
        this.taxCode.set(rates.find(r => r.code === combo.taxRateCode)?.code ?? rates.find(r => r.rate === combo.taxRate)?.code ?? this.taxCode());
        this.rows.set(combo.items.map(item => ({ item, qty: String(item.qty) })));
        this.components.set(await this.svc.components(combo.items.map(i => i.productId)));
      }
    } catch (e: any) {
      this.notifications.error('No se pudo cargar el combo: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  add(p: ComboProduct): void {
    this.components.update(m => new Map(m).set(p.id, p));
    this.rows.update(rs => [...rs, { item: { productId: p.id, sku: p.sku, name: p.name, qty: 1 }, qty: '1' }]);
  }
  setQty(i: number, v: string): void { this.rows.update(rs => rs.map((r, j) => (j === i ? { ...r, qty: v } : r))); }
  remove(i: number): void { this.rows.update(rs => rs.filter((_, j) => j !== i)); }

  async save(): Promise<void> {
    const commission = num(this.commission);
    const t = this.taxRate();
    const p = comboProblem({
      sku: this.sku, name: this.name, taxRate: t.rate, items: this.items(), components: this.components(),
      prices: this.prices(), commissionPct: commission, selfId: this.isNew ? undefined : this.id,
    });
    if (p) { this.notifications.error(p); return; }
    this.saving.set(true);
    try {
      const other = await this.svc.skuOwner(this.sku, this.isNew ? undefined : this.id);
      if (other) { this.notifications.error(`El código ${other.sku} ya lo usa «${other.name}». Cambia el código del combo.`); return; }
      const id = this.isNew ? (this.newId ||= this.svc.newId()) : this.id;
      let url = this.imageUrl();
      const file = this.pendingImage();
      if (file) url = await this.images.upload(id, file, () => {});
      if (!url && this.initial.imageUrl) await this.images.delete(this.initial.imageUrl).catch(() => undefined);
      const fam = this.families().find(f => f.id === this.familyId);
      const unit = this.units().find(u => u.code === this.unitCode);
      const cost = this.metrics().cost;
      const details: ComboDetails = {
        barcode: this.barcode, imageUrl: url, imageUrls: this.initial.imageUrls,
        prices: marginsAgainst(this.prices(), cost), commissionPct: commission,
        saleUnitCode: unit?.code ?? '', saleUnitName: unit?.name ?? '',
        familyId: fam?.id ?? '', familyCode: fam?.code ?? '', familyName: fam?.name ?? '', isTourism: this.isTourism,
      };
      const data = comboUpdateMap({
        sku: this.sku, name: this.name, salePrice: details.prices[0]?.price ?? 0, costPrice: cost,
        taxRateCode: t.code, taxRateName: t.name, taxRate: t.rate, isActive: this.isActive, items: this.items(), details,
      });
      if (this.isNew) await this.svc.create(data, id); else await this.svc.update(this.id, data);
      this.notifications.success(this.isNew ? 'Combo creado.' : 'Combo guardado.');
      this.back();
    } catch (e: any) {
      this.notifications.error('No se pudo guardar: ' + (e?.message ?? e));
    } finally {
      this.saving.set(false);
    }
  }

  back(): void { this.router.navigate(['..'], { relativeTo: this.route }); }
}
