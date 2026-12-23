import { Component, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ButtonModule, FormModule, ModalModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { CategoriesService } from '../categories/categories.service';
import { Category, categoryTree } from '../categories/category.model';
import { ItemPickerComponent, PickableItem } from '../shared/item-picker.component';
import { CostJobScope } from './cost-job.model';
import { CostJobsService } from './cost-jobs.service';

export interface CostJobRequest { scope: CostJobScope; familyId?: string; familyName?: string; productIds?: string[]; }

/** «Nuevo recálculo de costos»: todos, una categoría o artículos elegidos (réplica de `cost_job_new_dialog.dart`). */
@Component({
  selector: 'app-cost-job-new-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, FormModule, ModalModule, SpinnerModule, IconModule, ItemPickerComponent],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && closed.emit()" scrollable>
  <c-modal-header><h5 cModalTitle>Nuevo recálculo de costos</h5></c-modal-header>
  <c-modal-body>
    <p class="small text-muted">Se hace en segundo plano: recalcula el costo promedio desde el kardex y lo guarda. Puedes seguir trabajando y ver el avance en la lista.</p>
    @for (o of options; track o.value) {
      <c-form-check class="mb-2">
        <input cFormCheckInput type="radio" name="scope" [id]="'scope-' + o.value" [checked]="scope() === o.value" (change)="scope.set(o.value)">
        <label cFormCheckLabel [for]="'scope-' + o.value"><span class="fw-semibold">{{ o.title }}</span> <span class="small text-muted">· {{ o.subtitle }}</span></label>
      </c-form-check>
      @if (o.value === 'family' && scope() === 'family') {
        <select cSelect sizing="sm" class="mb-2 ms-4" style="max-width:90%" [ngModel]="familyId()" (ngModelChange)="familyId.set($event)">
          <option value="">— Elige la categoría —</option>
          @for (f of families(); track f.id) { <option [value]="f.id">{{ f.code }} · {{ f.name }}</option> }
        </select>
      }
      @if (o.value === 'products' && scope() === 'products') {
        <div class="ms-4 mb-2">
          @if (items() === null) { <c-spinner size="sm" color="primary"></c-spinner> }
          @else { <app-item-picker [items]="items() ?? []" [excludeIds]="pickedIds()" [disabled]="picked().length >= max" (picked)="add($event)"></app-item-picker> }
          @for (p of picked(); track p.id; let i = $index) {
            <div class="d-flex align-items-center small mt-1"><span class="font-monospace text-muted me-1">{{ p.sku }}</span>{{ p.name }}
              <button cButton color="secondary" variant="ghost" size="sm" class="ms-auto" title="Quitar" (click)="remove(i)"><svg cIcon name="cilX"></svg></button></div>
          }
        </div>
      }
    }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="light" (click)="closed.emit()">Cancelar</button>
    <button cButton color="primary" [disabled]="busy()" (click)="submit()">@if (busy()) { <c-spinner size="sm" class="me-1"></c-spinner> } Encargar</button>
  </c-modal-footer>
</c-modal>
  `,
})
export class CostJobNewDialogComponent {
  private categories = inject(CategoriesService);

  readonly visible = input(false);
  readonly busy = input(false);
  readonly requested = output<CostJobRequest>();
  readonly closed = output<void>();
  readonly invalid = output<string>();

  readonly max = CostJobsService.MAX_PRODUCTS;
  readonly options: { value: CostJobScope; title: string; subtitle: string }[] = [
    { value: 'all', title: 'Todos los artículos', subtitle: 'Todo el catálogo que controla stock.' },
    { value: 'family', title: 'Una categoría', subtitle: 'Los artículos de la categoría elegida.' },
    { value: 'products', title: 'Artículos elegidos', subtitle: `Hasta ${CostJobsService.MAX_PRODUCTS}.` },
  ];
  readonly scope = signal<CostJobScope>('all');
  readonly familyId = signal('');
  readonly families = signal<Category[]>([]);
  readonly items = signal<PickableItem[] | null>(null);
  readonly picked = signal<PickableItem[]>([]);
  pickedIds(): string[] { return this.picked().map(p => p.id); }
  private loaded = false;

  constructor() {
    effect(() => {
      if (!this.visible()) return;
      this.scope.set('all'); this.familyId.set(''); this.picked.set([]);
      if (this.loaded) return;
      this.loaded = true;
      this.categories.load().then(f => this.families.set(categoryTree(f).map(n => n.cat))).catch(() => undefined);
      this.categories.posCandidates().then(p => this.items.set(p)).catch(() => this.items.set([]));
    });
  }

  add(p: PickableItem): void { if (this.picked().length < this.max) this.picked.update(l => [...l, p]); }
  remove(i: number): void { this.picked.update(l => l.filter((_, j) => j !== i)); }

  submit(): void {
    const s = this.scope();
    if (s === 'family' && !this.familyId()) { this.invalid.emit('Elige la categoría.'); return; }
    if (s === 'products' && !this.picked().length) { this.invalid.emit('Agrega al menos un artículo.'); return; }
    const fam = this.families().find(f => f.id === this.familyId());
    this.requested.emit(s === 'family' ? { scope: s, familyId: fam?.id, familyName: fam?.name ?? '' }
      : s === 'products' ? { scope: s, productIds: this.pickedIds() } : { scope: s });
  }
}
