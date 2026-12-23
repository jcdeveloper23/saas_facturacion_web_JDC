import { Component, OnInit, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule } from '@coreui/angular';
import { IconModule } from '@coreui/icons-angular';

import { NotificationService } from '../../../core/services/notification.service';
import { TenantService } from '../../../core/services/tenant.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { STOCK_DOC_TYPES, StockAttachment, StockDocument, isApplied, isDraft, isVoid } from './stock-document.model';
import { StockAttachmentsComponent } from './stock-attachments.component';
import { StockDocumentActions } from './stock-document-actions';
import { StockDocumentInfoComponent } from './stock-document-info.component';
import { printStockDocument } from './stock-document-print';

/**
 * Ficha de un documento de inventario (`stock_document_detail_screen.dart`):
 * datos, líneas y adjuntos, y las acciones de Migo: modificar (anular y
 * rehacer), editar datos, anular, adjuntos, imprimir y, en un ingreso,
 * generar baja. Lo que movió está en el kardex y no se edita.
 */
@Component({
  selector: 'app-stock-document-detail',
  standalone: true,
  providers: [StockDocumentActions],
  imports: [
    CommonModule, AlertModule, BadgeModule, ButtonModule, CardModule, SpinnerModule, IconModule,
    StockDocumentInfoComponent, StockAttachmentsComponent,
  ],
  template: `
<c-card class="border-0 shadow-sm">
  <c-card-header class="d-flex flex-wrap align-items-center gap-2 py-2">
    <button cButton color="secondary" variant="ghost" size="sm" (click)="back()"><svg cIcon name="cilArrowLeft"></svg></button>
    @if (a.doc(); as doc) {
      <span class="fw-semibold font-monospace">{{ doc.number }}</span>
      <span class="text-muted">· {{ label(doc) }}</span>
      @if (voided()) { <c-badge color="danger">Anulado</c-badge> }
      @else if (draft()) { <c-badge color="warning">Borrador</c-badge> }
      @else { <c-badge color="success">Aplicado</c-badge> }
      <div class="ms-auto d-flex flex-wrap gap-2">
        <button cButton color="secondary" variant="outline" size="sm" (click)="print(doc)"><svg cIcon name="cilPrint" class="me-1"></svg> Imprimir</button>
        @if (doc.type === 'physicalCount') {
          <button cButton color="secondary" variant="outline" size="sm" (click)="a.downloadCount()">Descargar toma</button>
          @if (canCreate() && draft()) {
            <button cButton color="primary" size="sm" (click)="router.navigate(['edit'], { relativeTo: route })">Continuar la toma</button>
          }
        }
        @if (canEdit() && !voided()) {
          <button cButton color="secondary" variant="outline" size="sm" (click)="a.editInfo()"><svg cIcon name="cilNotes" class="me-1"></svg> Editar datos</button>
        }
        @if (canCreate() && canDelete() && doc.type !== 'physicalCount' && applied()) {
          <button cButton color="primary" variant="outline" size="sm" (click)="a.modify()"><svg cIcon name="cilPencil" class="me-1"></svg> Modificar</button>
        }
        @if (canCreate() && doc.type === 'receipt' && applied()) {
          <button cButton color="primary" variant="outline" size="sm" (click)="a.generateIssue()">Generar baja</button>
        }
        @if (canDelete() && !voided()) {
          <button cButton color="danger" variant="outline" size="sm" (click)="a.voidDoc()"><svg cIcon name="cilBan" class="me-1"></svg> Anular</button>
        }
      </div>
    }
  </c-card-header>
  <c-card-body>
    @if (a.loading()) {
      <div class="text-center py-4"><c-spinner color="primary" size="sm"></c-spinner></div>
    } @else if (!a.doc()) {
      <div class="text-center py-4 text-muted">No se encontró el documento.</div>
    } @else {
      @if (a.doc(); as doc) {
        @if (voided()) {
          <c-alert color="danger" class="small">
            Anulado{{ doc.voidedAt ? ' el ' + (doc.voidedAt | date:'dd/MM/yyyy') : '' }}{{ doc.voidedByName ? ' por ' + doc.voidedByName : '' }}: {{ doc.voidReason }}
          </c-alert>
        } @else if (draft()) {
          <c-alert color="warning" class="small">Borrador: todavía no movió existencias.</c-alert>
        }
        <app-stock-document-info [d]="doc" [entryLabel]="a.entryLabel()"></app-stock-document-info>
        <div class="mt-4">
          <app-stock-attachments [saved]="doc.attachments" [canAdd]="canEdit()" [canRemove]="canEdit()"
            (added)="a.attach($event)" (removeSaved)="removeAttachment($event)"></app-stock-attachments>
        </div>
      }
    }
  </c-card-body>
</c-card>
  `,
})
export class StockDocumentDetailComponent implements OnInit {
  readonly router = inject(Router);
  readonly route = inject(ActivatedRoute);
  private access = inject(InventoryAccessService);
  private tenant = inject(TenantService);
  private notifications = inject(NotificationService);
  readonly a = inject(StockDocumentActions);

  readonly voided = computed(() => !!this.a.doc() && isVoid(this.a.doc()!));
  readonly draft = computed(() => !!this.a.doc() && isDraft(this.a.doc()!));
  readonly applied = computed(() => !!this.a.doc() && isApplied(this.a.doc()!));
  private readonly idle = computed(() => !this.a.busy());
  /** Continuar la toma, «Generar baja» y la parte nueva de «Modificar»: `stock.create`. */
  readonly canCreate = computed(() => this.access.canCreateStock() && this.idle());
  /** Motivo, observación y adjuntos de un documento ya guardado: `stock.edit`. */
  readonly canEdit = computed(() => this.access.canEditStock() && this.idle());
  /** Anular (y la anulación que hace «Modificar»): `stock.delete`. */
  readonly canDelete = computed(() => this.access.canDeleteStock() && this.idle());

  label(doc: StockDocument): string { return STOCK_DOC_TYPES[doc.type].label; }

  ngOnInit(): void {
    this.a.load(this.route.snapshot.paramMap.get('id') ?? '');
  }

  print(doc: StockDocument): void {
    const c = this.tenant.company;
    try {
      printStockDocument(doc, { name: c?.tradeName || c?.name || '', ruc: c?.taxId ?? '' });
    } catch (e: any) {
      this.notifications.error(e?.message ?? String(e));
    }
  }

  async removeAttachment(att: StockAttachment): Promise<void> {
    const ok = await this.notifications.confirm({
      title: 'Quitar adjunto', text: `¿Quitar «${att.name}» del documento?`,
      confirmText: 'Quitar', cancelText: 'Cancelar', danger: true,
    });
    if (ok) await this.a.removeAttachment(att);
  }

  back(): void {
    const doc = this.a.doc();
    this.router.navigate(['/stock', doc ? STOCK_DOC_TYPES[doc.type].path : '']);
  }
}
