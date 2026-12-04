import { Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ButtonModule, ModalModule, SpinnerModule } from '@coreui/angular';

import { NotificationService } from '../../../core/services/notification.service';
import { PdfFile, payrollErrorMessage } from '../services/payroll.service';

/**
 * Vista previa de un PDF de nómina antes de imprimir o descargar (rol general
 * y rol individual). Llama a `load` (la callable), muestra el PDF desde un
 * Blob URL en un iframe y lo revoca al cerrar.
 */
@Component({
  selector: 'app-payroll-pdf-preview-modal',
  standalone: true,
  imports: [ButtonModule, ModalModule, SpinnerModule],
  styles: [`.pdf-frame { width: 100%; height: 75vh; border: 0; display: block; }`],
  template: `
<c-modal [visible]="true" (visibleChange)="!$event && close()" size="xl" fullscreen="lg" backdrop="static">
  <c-modal-header>
    <h5 cModalTitle>{{ title }}</h5>
    <button type="button" class="btn-close" (click)="close()"></button>
  </c-modal-header>
  <c-modal-body class="p-0">
    @if (url(); as u) {
      <iframe #frame class="pdf-frame" [src]="u" [title]="title"></iframe>
    } @else {
      <div class="text-center py-5"><c-spinner color="primary"></c-spinner><p class="small text-secondary mt-2 mb-0">Generando el PDF…</p></div>
    }
  </c-modal-body>
  <c-modal-footer>
    <button cButton color="secondary" variant="outline" (click)="close()">Cerrar</button>
    <button cButton color="secondary" (click)="download()" [disabled]="!url()">Descargar</button>
    <button cButton color="primary" (click)="print()" [disabled]="!url()">Imprimir</button>
  </c-modal-footer>
</c-modal>`,
})
export class PdfPreviewModalComponent implements OnInit, OnDestroy {
  @Input({ required: true }) title = '';
  /** Trae el PDF (getPayrollRunPdf o getPayslipPdf). */
  @Input({ required: true }) load!: () => Promise<PdfFile>;
  @Input() fallbackName = 'rol.pdf';
  @Output() closed = new EventEmitter<void>();
  @ViewChild('frame') frame?: ElementRef<HTMLIFrameElement>;

  private sanitizer = inject(DomSanitizer);
  private notifications = inject(NotificationService);
  readonly url = signal<SafeResourceUrl | null>(null);
  private rawUrl = '';
  private fileName = '';

  async ngOnInit(): Promise<void> {
    try {
      const r = await this.load();
      const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0));
      this.rawUrl = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      this.fileName = r.fileName || this.fallbackName;
      this.url.set(this.sanitizer.bypassSecurityTrustResourceUrl(this.rawUrl));
    } catch (err) {
      this.notifications.error(payrollErrorMessage(err));
      this.closed.emit();
    }
  }

  ngOnDestroy(): void { if (this.rawUrl) URL.revokeObjectURL(this.rawUrl); }

  close(): void { this.closed.emit(); }

  /** Imprime desde el visor; si el navegador lo bloquea, abre el PDF en otra pestaña. */
  print(): void {
    try {
      const w = this.frame?.nativeElement.contentWindow;
      if (!w) throw new Error('sin visor');
      w.focus();
      w.print();
    } catch {
      window.open(this.rawUrl, '_blank');
    }
  }

  download(): void {
    const a = document.createElement('a');
    a.href = this.rawUrl;
    a.download = this.fileName;
    a.click();
  }
}
