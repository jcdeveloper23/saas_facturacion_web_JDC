import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { getDoc } from '@angular/fire/firestore';

import { NotificationService } from '../../../core/services/notification.service';
import { InventoryDb } from '../shared/inventory-db.service';
import { STOCK_DOC_TYPES, StockAttachment, StockDocument, isDraft } from './stock-document.model';
import { StockDocumentsService } from './stock-documents.service';
import { StockDocumentUpdatesService } from './stock-document-updates.service';
import { StockDocumentVoidService } from './stock-document-void.service';
import { StockFormSeedStore, seedIssueFromReceipt, seedReplacing } from './stock-form-seed';
import { askTexts } from './stock-dialogs';
import { CountRepositoryService } from './physical-count/count-repository.service';
import { countLinesOf } from './physical-count/count.model';
import { downloadCountSheet } from './physical-count/count-sheet';

/**
 * Las acciones de la ficha (`stock_document_actions.dart`): anular, modificar
 * (anular y abrir uno nuevo prellenado), generar baja, editar datos y
 * adjuntos. Se provee en la ficha: guarda el documento abierto.
 */
@Injectable()
export class StockDocumentActions {
  private router = inject(Router);
  private db = inject(InventoryDb);
  private svc = inject(StockDocumentsService);
  private voider = inject(StockDocumentVoidService);
  private updates = inject(StockDocumentUpdatesService);
  private seeds = inject(StockFormSeedStore);
  private counts = inject(CountRepositoryService);
  private notifications = inject(NotificationService);

  readonly doc = signal<StockDocument | null>(null);
  readonly loading = signal(true);
  readonly busy = signal(false);
  /** «N° 12» del asiento (o de su reversa) si se pudo leer. */
  readonly entryLabel = signal('');

  async load(id: string): Promise<void> {
    try {
      this.doc.set(await this.svc.get(id));
      this.readEntry();
    } catch (e: any) {
      this.notifications.error('No se pudo leer el documento: ' + (e?.message ?? e));
    } finally {
      this.loading.set(false);
    }
  }

  private reload(): Promise<void> { return this.load(this.doc()!.id); }

  /** No hay ficha de asientos en la web: se muestra su número (si el rol lo puede leer). */
  private async readEntry(): Promise<void> {
    const d = this.doc();
    if (!d?.journalEntryId) { this.entryLabel.set(''); return; }
    const num = async (id: string) => {
      try {
        const s = await getDoc(this.db.ref('journal_entries', id));
        return s.exists() ? `N° ${(s.data() as any).number ?? '?'}` : '';
      } catch { return ''; }
    };
    const main = (await num(d.journalEntryId)) || 'Generado';
    const rev = d.reversalEntryId ? (await num(d.reversalEntryId)) || 'generada' : '';
    this.entryLabel.set(rev ? `${main} · reversa ${rev}` : main);
  }

  private async run(task: () => Promise<void>, ok: string, fail: string): Promise<boolean> {
    this.busy.set(true);
    try {
      await task();
      if (ok) this.notifications.success(ok);
      return true;
    } catch (e: any) {
      this.notifications.error(`${fail}: ${e?.message ?? e}`);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async voidDoc(): Promise<void> {
    const d = this.doc()!;
    const r = await askTexts({
      title: `Anular ${d.number}`,
      help: isDraft(d)
        ? 'El borrador queda anulado; no movió existencias.'
        : 'Se devuelven las existencias con movimientos inversos en el kardex y se reversa el asiento. '
          + 'Si algún artículo quedaría en negativo, no se anula.',
      labels: ['Motivo de la anulación'],
      confirm: 'Anular',
      danger: true,
    });
    if (!r) return;
    if (!r[0]) { this.notifications.error('Escribe el motivo de la anulación.'); return; }
    if (await this.run(() => this.voider.void(d.id, r[0]), `${d.number} anulado`, 'No se pudo anular')) await this.reload();
  }

  /** El kardex no se edita: se anula y se abre uno nuevo con sus datos. */
  async modify(): Promise<void> {
    const d = this.doc()!;
    const go = await this.notifications.confirm({
      title: `Modificar ${d.number}`,
      text: `Lo que ya movió las existencias no se edita. Para corregirlo, ${d.number} se anula ahora (con movimientos `
        + 'inversos) y se abre un documento nuevo con sus mismos datos para que lo corrijas y lo apliques. '
        + `Si cierras el nuevo sin aplicarlo, ${d.number} queda anulado igual. `
        + 'Para cambiar solo la observación, el motivo o los adjuntos usa «Editar datos».',
      confirmText: 'Anular y corregir', cancelText: 'Cancelar',
    });
    if (!go) return;
    const ok = await this.run(() => this.voider.void(d.id, 'Modificado: se corrige con un documento nuevo'),
      `${d.number} anulado`, 'No se pudo anular');
    if (!ok) return;
    this.seeds.set(seedReplacing(d));
    this.router.navigate(['/stock', STOCK_DOC_TYPES[d.type].path, 'new']);
  }

  /** «Generar baja» desde un ingreso: una baja nueva con sus líneas. */
  generateIssue(): void {
    this.seeds.set(seedIssueFromReceipt(this.doc()!));
    this.router.navigate(['/stock', STOCK_DOC_TYPES.issue.path, 'new']);
  }

  /** Motivo y observación, que no mueven stock. */
  async editInfo(): Promise<void> {
    const d = this.doc()!;
    const r = await askTexts({
      title: `Editar ${d.number}`,
      help: 'Las cantidades y costos no se editan aquí: para eso, «Modificar».',
      labels: ['Motivo', 'Observación'],
      initial: [d.reason, d.notes],
      confirm: 'Guardar',
    });
    if (!r) return;
    if (!r[0]) { this.notifications.error('El motivo no puede quedar vacío.'); return; }
    if (await this.run(() => this.updates.updateInfo(d.id, { reason: r[0], notes: r[1] }), 'Datos guardados', 'No se pudo guardar')) {
      await this.reload();
    }
  }

  async attach(files: File[]): Promise<void> {
    const d = this.doc()!;
    const ok = await this.run(async () => {
      const added: StockAttachment[] = [];
      for (const f of files) added.push(await this.updates.upload(d.id, f));
      await this.updates.updateInfo(d.id, { attachments: [...d.attachments, ...added] });
    }, 'Adjuntos guardados', 'No se pudieron subir los adjuntos');
    if (ok) await this.reload();
  }

  async removeAttachment(a: StockAttachment): Promise<void> {
    const d = this.doc()!;
    const ok = await this.run(async () => {
      await this.updates.updateInfo(d.id, { attachments: d.attachments.filter(x => x.path !== a.path) });
      // Un adjunto heredado de otro documento («Modificar») sigue siendo de aquel.
      if (a.path.includes(`/stock-documents/${d.id}/`)) await this.updates.deleteFile(a);
    }, 'Adjunto quitado', 'No se pudo quitar');
    if (ok) await this.reload();
  }

  /** La planilla de una toma física con todo lo contado. */
  async downloadCount(): Promise<void> {
    const d = this.doc()!;
    try {
      const c = await this.counts.read(d.id);
      if (!c) return;
      const lines = countLinesOf(c);
      if (!lines.length) { this.notifications.info('La toma no tiene nada contado.'); return; }
      downloadCountSheet(`Toma física ${d.number}`, lines);
    } catch (e: any) {
      this.notifications.error('No se pudo descargar: ' + (e?.message ?? e));
    }
  }
}
