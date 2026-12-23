import { Component, computed, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormModule, ListGroupModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { matchesQuery } from './inventory-math';

/** Lo mínimo que el buscador necesita de un artículo. */
export interface PickableItem {
  id: string;
  sku: string;
  name: string;
}

/**
 * Buscador de artículos: un campo y, mientras se escribe, hasta 8 coincidencias
 * por SKU o nombre. La lista ya viene cargada (con su `limit`): no consulta nada.
 */
@Component({
  selector: 'app-item-picker',
  standalone: true,
  imports: [CommonModule, FormModule, ListGroupModule, IconModule],
  template: `
<div class="position-relative">
  <div class="input-group input-group-sm">
    <span class="input-group-text"><svg cIcon name="cilSearch" size="sm"></svg></span>
    <input cFormControl sizing="sm" [placeholder]="placeholder()" [disabled]="disabled()"
           [value]="query()" (input)="query.set($any($event.target).value)">
  </div>
  @if (query().trim() && matches().length) {
    <ul cListGroup class="position-absolute w-100 shadow-sm" style="z-index:20; max-height:280px; overflow:auto">
      @for (it of matches(); track it.id) {
        <li cListGroupItem class="py-1 small" role="button" (click)="choose(it)">
          <span class="font-monospace text-muted me-2">{{ it.sku }}</span>{{ it.name }}
        </li>
      }
    </ul>
  } @else if (query().trim()) {
    <div class="small text-muted mt-1">Sin coincidencias.</div>
  }
</div>
  `,
})
export class ItemPickerComponent<T extends PickableItem = PickableItem> {
  readonly items = input<T[]>([]);
  readonly excludeIds = input<string[]>([]);
  readonly placeholder = input('Buscar artículo por código o nombre…');
  readonly disabled = input(false);
  readonly picked = output<T>();

  readonly query = signal('');

  readonly matches = computed(() => {
    const q = this.query();
    const skip = new Set(this.excludeIds());
    return this.items()
      .filter(i => !skip.has(i.id) && matchesQuery(q, i.sku, i.name))
      .slice(0, 8);
  });

  choose(it: T): void {
    this.picked.emit(it);
    this.query.set('');
  }
}
