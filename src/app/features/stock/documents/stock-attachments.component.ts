import { Component, input, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ButtonModule, ListGroupModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { StockAttachment } from './stock-document.model';
import { MAX_STOCK_ATTACHMENTS } from './stock-document-updates.service';

/**
 * Adjuntos de un documento (`stock_attachments_card.dart`): los guardados
 * (enlace) y, en el formulario, los elegidos que se suben al aplicar.
 */
@Component({
  selector: 'app-stock-attachments',
  standalone: true,
  imports: [CommonModule, ButtonModule, ListGroupModule, IconModule],
  template: `
<div class="d-flex align-items-center justify-content-between mb-2">
  <h6 class="mb-0 small fw-semibold text-uppercase text-muted">Adjuntos ({{ saved().length + pending().length }}/{{ max }})</h6>
  @if (canAdd()) {
    <label class="btn btn-sm btn-outline-primary mb-0" [class.disabled]="saved().length + pending().length >= max">
      <svg cIcon name="cilPaperclip" class="me-1"></svg> Adjuntar
      <input type="file" hidden multiple (change)="onFiles($event)">
    </label>
  }
</div>
@if (!saved().length && !pending().length) {
  <div class="small text-muted">Sin adjuntos.</div>
} @else {
  <ul cListGroup class="small">
    @for (a of saved(); track a.path) {
      <li cListGroupItem class="d-flex align-items-center py-1">
        <a [href]="a.url" target="_blank" rel="noopener" class="me-auto text-truncate">{{ a.name }}</a>
        <span class="text-muted me-2">{{ kb(a.size) }}</span>
        @if (canRemove()) {
          <button cButton color="danger" variant="ghost" size="sm" (click)="removeSaved.emit(a)"><svg cIcon name="cilTrash"></svg></button>
        }
      </li>
    }
    @for (f of pending(); track $index; let i = $index) {
      <li cListGroupItem class="d-flex align-items-center py-1">
        <span class="me-auto text-truncate">{{ f.name }} <span class="text-muted">(se sube al aplicar)</span></span>
        <span class="text-muted me-2">{{ kb(f.size) }}</span>
        <button cButton color="danger" variant="ghost" size="sm" (click)="removePending.emit(i)"><svg cIcon name="cilTrash"></svg></button>
      </li>
    }
  </ul>
}
  `,
})
export class StockAttachmentsComponent {
  readonly saved = input<StockAttachment[]>([]);
  readonly pending = input<File[]>([]);
  readonly canAdd = input(false);
  readonly canRemove = input(false);
  readonly added = output<File[]>();
  readonly removeSaved = output<StockAttachment>();
  readonly removePending = output<number>();

  readonly max = MAX_STOCK_ATTACHMENTS;

  kb(bytes: number): string {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  onFiles(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const files = Array.from(el.files ?? []);
    el.value = '';
    const room = this.max - this.saved().length - this.pending().length;
    if (files.length && room > 0) this.added.emit(files.slice(0, room));
  }
}
