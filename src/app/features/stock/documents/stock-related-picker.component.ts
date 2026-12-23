import { Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule, ListGroupModule, ModalModule, SpinnerModule } from '@coreui/angular';

import { StockRelatedType } from './stock-document.model';
import { StockLookupsService, StockRelatedDoc } from './stock-lookups.service';

/**
 * Elige la compra recibida o el ingreso aplicado con que se relaciona una baja
 * (`stock_related_picker.dart`). Se lee al abrir, con tope, y se guarda en caché.
 */
@Component({
  selector: 'app-stock-related-picker',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, ListGroupModule, ModalModule, SpinnerModule],
  template: `
<c-modal [visible]="visible()" (visibleChange)="!$event && closed.emit()" size="lg" scrollable>
  <c-modal-header><h5 cModalTitle>Documento relacionado</h5></c-modal-header>
  <c-modal-body>
    <div class="d-flex gap-2 mb-2">
      <button cButton size="sm" [color]="type() === 'purchase' ? 'primary' : 'secondary'" [variant]="type() === 'purchase' ? undefined : 'outline'"
              (click)="switchTo('purchase')">Compras recibidas</button>
      <button cButton size="sm" [color]="type() === 'receipt' ? 'primary' : 'secondary'" [variant]="type() === 'receipt' ? undefined : 'outline'"
              (click)="switchTo('receipt')">Ingresos aplicados</button>
    </div>
    <input cFormControl sizing="sm" class="mb-2" placeholder="Número o proveedor…" [value]="q()" (input)="q.set($any($event.target).value)">
    @if (error()) {
      <div class="alert alert-danger py-2 small">{{ error() }}</div>
    } @else if (!cache()[type()]) {
      <div class="text-center py-4"><c-spinner size="sm" color="primary"></c-spinner></div>
    } @else if (!visibleDocs().length) {
      <div class="text-center py-4 text-muted small">No hay documentos.</div>
    } @else {
      <ul cListGroup>
        @for (d of visibleDocs(); track d.id) {
          <li cListGroupItem role="button" class="py-1 small d-flex justify-content-between" (click)="picked.emit(d)">
            <span><span class="font-monospace fw-semibold">{{ d.number }}</span> · {{ d.date | date:'dd/MM/yyyy' }}
              <span class="text-muted ms-1">{{ d.party }}</span></span>
            <span class="text-muted">$ {{ d.total | number:'1.2-2' }}</span>
          </li>
        }
      </ul>
    }
  </c-modal-body>
  <c-modal-footer><button cButton color="light" (click)="closed.emit()">Cancelar</button></c-modal-footer>
</c-modal>
  `,
})
export class StockRelatedPickerComponent {
  private lookups = inject(StockLookupsService);

  readonly visible = input(false);
  readonly picked = output<StockRelatedDoc>();
  readonly closed = output<void>();

  readonly type = signal<StockRelatedType>('purchase');
  readonly cache = signal<Partial<Record<StockRelatedType, StockRelatedDoc[]>>>({});
  readonly error = signal('');
  readonly q = signal('');

  readonly visibleDocs = computed(() => {
    const t = this.q().trim().toLowerCase();
    return (this.cache()[this.type()] ?? [])
      .filter(d => !t || d.number.toLowerCase().includes(t) || d.party.toLowerCase().includes(t));
  });

  constructor() {
    effect(() => { if (this.visible()) this.load(); });
  }

  switchTo(t: StockRelatedType): void {
    this.type.set(t);
    this.load();
  }

  private async load(): Promise<void> {
    const t = this.type();
    if (this.cache()[t]) return;
    this.error.set('');
    try {
      const list = t === 'purchase' ? await this.lookups.receivedPurchases() : await this.lookups.appliedReceipts();
      this.cache.update(c => ({ ...c, [t]: list }));
    } catch (e: any) {
      this.error.set('No se pudieron cargar: ' + (e?.message ?? e));
    }
  }
}
