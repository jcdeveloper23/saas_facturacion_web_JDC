import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { WAYBILL_ID_TYPES, filledItems, recipientFromMap, round6, toDateOrNull } from './waybill.model';
import { sriMessages, waybillBadge, waybillGroup } from './waybill-status';
import { WAYBILL_NOT_AVAILABLE, WaybillsService } from './waybills.service';

/**
 * Ficha de una guía. Escucha su documento (`onSnapshot`): el servidor va
 * escribiendo el trámite del SRI. Acciones como en la nota de débito:
 * editar/emitir/eliminar el borrador, reenviar al SRI una rechazada, RIDE,
 * XML y reenviar el correo.
 */
@Component({
  selector: 'app-waybill-detail',
  standalone: true,
  imports: [CommonModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, TableModule, IconModule],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex align-items-center flex-wrap gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    <span class="fw-semibold">Guía de remisión <span class="font-monospace">{{ d()?.fullNumber || 'Borrador' }}</span></span>
    @if (d()) { <c-badge [color]="badge().color">{{ badge().label }}</c-badge> }
    <div class="ms-auto d-flex gap-1 flex-wrap">
      @if (canAct() && group() === 'draft') {
        <button cButton color="secondary" variant="outline" size="sm" (click)="router.navigate(['/stock/waybills', id, 'edit'])"><svg cIcon name="cilPencil" class="me-1"></svg>Editar</button>
        <button cButton color="primary" size="sm" [disabled]="busy() === 'emit'" (click)="emit()"><svg cIcon name="cilTruck" class="me-1"></svg>Emitir</button>
        <button cButton color="danger" variant="outline" size="sm" [disabled]="!!busy()" (click)="remove()"><svg cIcon name="cilTrash"></svg></button>
      }
      @if (canAct() && group() === 'rejected') {
        <button cButton color="warning" variant="outline" size="sm" [disabled]="!!busy()" (click)="retry()"><svg cIcon name="cilReload" class="me-1"></svg>Reenviar al SRI</button>
      }
      @if (d()?.pdfUrl) {
        <button cButton color="success" variant="outline" size="sm" [disabled]="busy() === 'pdf'" (click)="open('pdf')"><svg cIcon name="cilFile" class="me-1"></svg>RIDE</button>
      }
      @if (d()?.xmlUrl) {
        <button cButton color="info" variant="outline" size="sm" [disabled]="busy() === 'xml'" (click)="open('xml')"><svg cIcon name="cilCloudDownload" class="me-1"></svg>XML</button>
      }
      @if (canAct() && group() === 'authorized') {
        <button cButton color="secondary" variant="outline" size="sm" [disabled]="busy() === 'mail'" (click)="mail()"><svg cIcon name="cilEnvelopeClosed" class="me-1"></svg>Enviar correo</button>
      }
    </div>
  </c-card-header>
  <c-card-body>
    @if (loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!d()) {
      <div class="text-center py-4 text-muted">No se encontró la guía.</div>
    } @else {
      @let w = d();
      @if (w.sriError || messages().length) {
        <c-alert [color]="group() === 'rejected' ? 'danger' : 'warning'" class="small">
          @if (w.sriError) { <div>{{ w.sriError }}</div> }
          @for (m of messages(); track $index) { <div>{{ m }}</div> }
        </c-alert>
      }
      <dl class="row small mb-3">
        <dt class="col-sm-2">Punto</dt><dd class="col-sm-4 font-monospace">{{ w.seriesCode }}</dd>
        <dt class="col-sm-2">Fecha</dt><dd class="col-sm-4">{{ date(w.date) | date:'dd/MM/yyyy' }}</dd>
        <dt class="col-sm-2">Partida</dt><dd class="col-sm-10">{{ w.dirPartida }}</dd>
        <dt class="col-sm-2">Transportista</dt><dd class="col-sm-4">{{ w.razonSocialTransportista }} · {{ idLabel(w.tipoIdentificacionTransportista) }} {{ w.rucTransportista }}</dd>
        <dt class="col-sm-2">Placa</dt><dd class="col-sm-4 font-monospace">{{ w.placa }}</dd>
        <dt class="col-sm-2">Traslado</dt><dd class="col-sm-4">{{ date(w.fechaIniTransporte) | date:'dd/MM/yyyy' }} – {{ date(w.fechaFinTransporte) | date:'dd/MM/yyyy' }}</dd>
        @if (w.notes) { <dt class="col-sm-2">Observación</dt><dd class="col-sm-4">{{ w.notes }}</dd> }
        @if (w.accessKey) { <dt class="col-sm-2">Clave de acceso</dt><dd class="col-sm-10 font-monospace text-break">{{ w.accessKey }}</dd> }
        @if (w.authorizationNumber) { <dt class="col-sm-2">Autorización</dt><dd class="col-sm-10 font-monospace text-break">{{ w.authorizationNumber }} · {{ date(w.authorizedAt) | date:'dd/MM/yyyy HH:mm' }}</dd> }
      </dl>
      @for (r of recipients(); track $index) {
        <div class="border rounded p-2 mb-2 small">
          <div class="fw-semibold">{{ r.razonSocialDestinatario }} <span class="text-muted fw-normal">{{ r.identificacionDestinatario }}</span></div>
          <div>{{ r.dirDestinatario }} · {{ r.motivoTraslado }}@if (r.ruta) { · Ruta: {{ r.ruta }} }</div>
          @if (r.numDocSustento) { <div class="text-muted">Factura {{ r.numDocSustento }} del {{ r.fechaEmisionDocSustento | date:'dd/MM/yyyy' }}</div> }
          <table cTable small class="mb-0 mt-1">
            <tbody>
              @for (it of items(r); track $index) {
                <tr><td class="font-monospace text-muted" style="width:140px">{{ it.codigoInterno }}</td><td>{{ it.descripcion }}</td><td class="text-end" style="width:100px">{{ qty(it.cantidad) }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      }
    }
  </c-card-body>
</c-card>
  `,
})
export class WaybillDetailComponent implements OnInit {
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  private access = inject(InventoryAccessService);
  private svc = inject(WaybillsService);
  private notifications = inject(NotificationService);
  private destroyRef = inject(DestroyRef);

  readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  readonly canAct = this.access.canManageWaybills;
  readonly items = filledItems;

  d = signal<any>(null);
  loading = signal(true);
  busy = signal<string | null>(null);
  group = computed(() => waybillGroup(this.d()));
  badge = computed(() => waybillBadge(this.d()));
  messages = computed(() => sriMessages(this.d()));
  recipients = computed(() => (Array.isArray(this.d()?.destinatarios) ? this.d().destinatarios : []).map(recipientFromMap));

  idLabel(c: string): string { return WAYBILL_ID_TYPES[c] ?? c; }
  date(v: unknown): Date | null { return toDateOrNull(v); }
  qty(n: number): string { return String(round6(n)); }

  ngOnInit(): void {
    const sub = this.svc.watch(this.id).subscribe({
      next: data => { this.d.set(data ?? null); this.loading.set(false); },
      error: e => { this.loading.set(false); this.notifications.error('No se pudo leer la guía: ' + (e?.message ?? e)); },
    });
    this.destroyRef.onDestroy(() => sub.unsubscribe());
  }

  private async run(key: string, task: () => Promise<unknown>, ok: string): Promise<void> {
    this.busy.set(key);
    try { await task(); this.notifications.success(ok); }
    catch (e: any) { this.notifications.error(e?.notAvailable ? WAYBILL_NOT_AVAILABLE : (e?.message ?? String(e))); }
    finally { this.busy.set(null); }
  }

  async emit(): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Emitir guía de remisión',
      text: 'Se le asigna el siguiente número de la serie y se envía al SRI. Una guía emitida ya no se puede editar.',
      confirmText: 'Emitir', cancelText: 'Cancelar',
    });
    if (ok) await this.run('emit', () => this.svc.emit(this.id), 'Guía emitida. El SRI responde en unos segundos');
  }

  retry(): Promise<void> { return this.run('retry', () => this.svc.retry(this.id), 'Reenviada. El estado se actualiza solo'); }

  mail(): Promise<void> { return this.run('mail', () => this.svc.sendEmail(this.id), 'Correo enviado a los destinatarios'); }

  async open(kind: 'pdf' | 'xml'): Promise<void> {
    this.busy.set(kind);
    try { window.open(await this.svc.fileUrl(this.id, this.d(), kind), '_blank'); }
    catch { this.notifications.error('No se pudo obtener el archivo. Verifique que la guía fue procesada.'); }
    finally { this.busy.set(null); }
  }

  async remove(): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Eliminar borrador', text: 'El borrador se elimina por completo. No tiene número ni llegó al SRI.',
      confirmText: 'Eliminar', cancelText: 'Cancelar', icon: 'warning', danger: true,
    });
    if (!ok) return;
    try { await this.svc.deleteDraft(this.id); this.notifications.success('Borrador eliminado'); this.back(); }
    catch (e: any) { this.notifications.error('No se pudo eliminar: ' + (e?.message ?? e)); }
  }

  back(): void { this.router.navigate(['/stock/waybills']); }
}
