import { Directive, ElementRef, HostBinding, HostListener, inject } from '@angular/core';

/**
 * Arrastrar con el mouse desplaza el contenedor de lado (y de arriba abajo),
 * como en Conectate (rol_pago_table.dart). No actúa sobre campos, selects ni
 * botones; si hubo arrastre, se cancela el clic que llega al soltar para no
 * elegir una fila sin querer.
 */
@Directive({ selector: '[appDragScroll]', standalone: true })
export class DragScrollDirective {
  private el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  private start: { x: number; y: number; left: number; top: number } | null = null;
  private moved = false;

  @HostBinding('style.cursor') cursor = 'grab';

  @HostListener('pointerdown', ['$event'])
  down(e: PointerEvent): void {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('input, select, textarea, button, a, [contenteditable]')) return;
    this.start = { x: e.clientX, y: e.clientY, left: this.el.scrollLeft, top: this.el.scrollTop };
    this.moved = false;
  }

  @HostListener('window:pointermove', ['$event'])
  move(e: PointerEvent): void {
    if (!this.start) return;
    const dx = e.clientX - this.start.x;
    const dy = e.clientY - this.start.y;
    if (!this.moved && Math.abs(dx) + Math.abs(dy) < 5) return;
    if (!this.moved) { this.moved = true; this.cursor = 'grabbing'; this.el.style.userSelect = 'none'; }
    this.el.scrollLeft = this.start.left - dx;
    this.el.scrollTop = this.start.top - dy;
  }

  @HostListener('window:pointerup')
  up(): void {
    if (!this.start) return;
    this.start = null;
    this.cursor = 'grab';
    this.el.style.userSelect = '';
  }

  @HostListener('click', ['$event'])
  click(e: MouseEvent): void {
    if (this.moved) { e.stopPropagation(); e.preventDefault(); this.moved = false; }
  }
}
