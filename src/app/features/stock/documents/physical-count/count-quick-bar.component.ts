import { Component, ElementRef, inject, input, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, FormModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../../core/services/notification.service';
import { ItemPickerComponent } from '../../shared/item-picker.component';
import { parseQty } from '../../shared/inventory-math';
import { StockItem } from '../stock-document.model';
import { StockDocumentsService } from '../stock-documents.service';
import { CountFormState } from './count-form.state';

/**
 * Toma rápida (`count_quick_bar.dart`): se escribe o escanea el código
 * (referencia o código de barras) y la cantidad; si el artículo ya estaba, se
 * le suma. Con «Buscar» se elige de la lista.
 */
@Component({
  selector: 'app-count-quick-bar',
  standalone: true,
  imports: [CommonModule, ButtonModule, FormModule, SpinnerModule, IconModule, ItemPickerComponent],
  template: `
<div class="d-flex flex-wrap gap-2 align-items-center">
  <input #code cFormControl sizing="sm" style="max-width:240px" placeholder="Código o código de barras" autofocus
         [disabled]="!enabled()" (keydown.enter)="add()">
  <input #qty cFormControl sizing="sm" style="max-width:90px" class="text-end" inputmode="decimal" value="1"
         [disabled]="!enabled()" (keydown.enter)="add()">
  <button cButton color="primary" size="sm" [disabled]="!enabled() || looking()" (click)="add()">
    @if (looking()) { <c-spinner size="sm" class="me-1"></c-spinner> } Agregar
  </button>
  <button cButton color="primary" variant="outline" size="sm" [disabled]="!enabled() || looking()" (click)="openSearch()">
    <svg cIcon name="cilSearch" class="me-1"></svg> Buscar
  </button>
</div>
@if (searchItems(); as items) {
  <div class="mt-2" style="max-width:520px">
    <app-item-picker [items]="items" (picked)="picked($event)"></app-item-picker>
    <button cButton color="secondary" variant="ghost" size="sm" class="mt-1" (click)="searchItems.set(null)">Cerrar búsqueda</button>
  </div>
}
  `,
})
export class CountQuickBarComponent {
  private svc = inject(StockDocumentsService);
  private notifications = inject(NotificationService);
  readonly state = input.required<CountFormState>();
  readonly enabled = input(true);

  private codeEl = viewChild.required<ElementRef<HTMLInputElement>>('code');
  private qtyEl = viewChild.required<ElementRef<HTMLInputElement>>('qty');
  readonly looking = signal(false);
  readonly searchItems = signal<StockItem[] | null>(null);

  private amount(): number | null {
    const q = parseQty(this.qtyEl().nativeElement.value);
    if (q === null || q <= 0) {
      this.notifications.error('La cantidad tiene que ser mayor que cero.');
      return null;
    }
    return q;
  }

  async add(): Promise<void> {
    const code = this.codeEl().nativeElement.value.trim();
    if (!code) return;
    const qty = this.amount();
    if (qty === null) return;
    this.looking.set(true);
    try {
      const item = await this.svc.lookupCode(code);
      if (!item) {
        this.notifications.error(`No hay un artículo con control de stock con el código «${code}».`);
      } else {
        await this.state().addCount(item, qty);
        this.codeEl().nativeElement.value = '';
        this.qtyEl().nativeElement.value = '1';
      }
    } catch (e: any) {
      this.notifications.error('No se pudo buscar: ' + (e?.message ?? e));
    } finally {
      this.looking.set(false);
      this.codeEl().nativeElement.focus();
    }
  }

  async openSearch(): Promise<void> {
    this.looking.set(true);
    try {
      this.searchItems.set(await this.state().pickable());
    } catch (e: any) {
      this.notifications.error('No se pudieron leer los artículos: ' + (e?.message ?? e));
    } finally {
      this.looking.set(false);
    }
  }

  async picked(item: StockItem): Promise<void> {
    const qty = this.amount();
    if (qty === null) return;
    try {
      await this.state().addCount(item, qty);
    } catch (e: any) {
      this.notifications.error('No se pudo leer el stock: ' + (e?.message ?? e));
    }
  }
}
