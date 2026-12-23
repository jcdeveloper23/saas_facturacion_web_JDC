import { Component, OnDestroy, computed, input, output } from '@angular/core';
import { ButtonModule } from '@coreui/angular';

/**
 * Imagen principal del combo: vista previa, «Cambiar» y «Quitar». La subida la
 * hace la ficha al guardar (`ProductImageService`, ruta `products/{id}/main.ext`).
 */
@Component({
  selector: 'app-combo-image-card',
  standalone: true,
  imports: [ButtonModule],
  template: `
<div class="border rounded d-flex align-items-center justify-content-center bg-light mb-2" style="height:170px; overflow:hidden">
  @if (preview()) { <img [src]="preview()" alt="Imagen del combo" style="max-width:100%; max-height:100%; object-fit:contain"> }
  @else { <span class="small text-muted">Sin imagen</span> }
</div>
@if (!readOnly()) {
  <div class="d-flex gap-2">
    <label class="btn btn-sm btn-outline-secondary mb-0 flex-grow-1">
      {{ preview() ? 'Cambiar' : 'Subir imagen' }}
      <input type="file" hidden accept="image/png,image/jpeg,image/webp" (change)="onFile($event)">
    </label>
    @if (preview()) { <button cButton color="danger" variant="outline" size="sm" (click)="removed.emit()">Quitar</button> }
  </div>
  <div class="small text-muted mt-1">PNG, JPG o WEBP de hasta 2 MB.</div>
}
  `,
})
export class ComboImageCardComponent implements OnDestroy {
  readonly url = input('');
  readonly pending = input<File | null>(null);
  readonly readOnly = input(false);
  readonly picked = output<File>();
  readonly removed = output<void>();

  private objectUrl = '';

  readonly preview = computed(() => {
    const f = this.pending();
    if (this.objectUrl) { URL.revokeObjectURL(this.objectUrl); this.objectUrl = ''; }
    if (f) { this.objectUrl = URL.createObjectURL(f); return this.objectUrl; }
    return this.url();
  });

  onFile(ev: Event): void {
    const el = ev.target as HTMLInputElement;
    const f = el.files?.[0];
    el.value = '';
    if (f) this.picked.emit(f);
  }

  ngOnDestroy(): void { if (this.objectUrl) URL.revokeObjectURL(this.objectUrl); }
}
