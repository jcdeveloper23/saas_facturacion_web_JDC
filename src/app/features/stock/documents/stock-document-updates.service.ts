import { Injectable, inject } from '@angular/core';
import { serverTimestamp, updateDoc } from '@angular/fire/firestore';
import { Storage, deleteObject, getDownloadURL, ref, uploadBytes } from '@angular/fire/storage';

import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { StockAttachment, StockDocumentError } from './stock-document.model';
import { attachmentToMap } from './stock-writes';

/** Tope de un adjunto: 10 MB. */
export const MAX_STOCK_ATTACHMENT_BYTES = 10 * 1024 * 1024;
/** Adjuntos por documento. */
export const MAX_STOCK_ATTACHMENTS = 10;

const CONTENT_TYPES: Record<string, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  xml: 'application/xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

/** El tipo MIME por la extensión (igual que `stockContentType` de Conectate). */
export function stockContentType(fileName: string): string {
  return CONTENT_TYPES[fileName.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';
}

/**
 * Lo que se edita en el mismo documento porque no mueve stock (notas, motivo
 * y adjuntos) y los archivos en Storage. Réplica de Conectate
 * `services/stock_document_updates.dart`.
 */
@Injectable({ providedIn: 'root' })
export class StockDocumentUpdatesService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);
  private storage = inject(Storage);

  /** Solo esos campos más `updatedAt`/`updatedBy`. */
  updateInfo(docId: string, p: { notes?: string; reason?: string; attachments?: StockAttachment[] }): Promise<void> {
    if (!this.access.canEditStock()) {
      return Promise.reject(new StockDocumentError('Tu rol no tiene permiso para editar documentos de inventario (Inventario › Editar).'));
    }
    return updateDoc(this.db.ref('stock-documents', docId), {
      ...(p.notes !== undefined ? { notes: p.notes.trim() } : {}),
      ...(p.reason !== undefined ? { reason: p.reason.trim() } : {}),
      ...(p.attachments !== undefined ? { attachments: p.attachments.map(attachmentToMap) } : {}),
      updatedAt: serverTimestamp(),
      updatedBy: this.access.uid(),
    });
  }

  /**
   * Sube un archivo a `companies/{cid}/stock-documents/{docId}/{marca}_{nombre}`.
   * No lo apunta en el documento: eso lo hace `updateInfo` o el alta.
   */
  async upload(docId: string, file: File): Promise<StockAttachment> {
    if (file.size > MAX_STOCK_ATTACHMENT_BYTES) throw new StockDocumentError(`«${file.name}» pasa de 10 MB.`);
    const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, '_');
    const path = `companies/${this.db.companyId}/stock-documents/${docId}/${Date.now()}_${safe}`;
    const contentType = stockContentType(file.name);
    const r = ref(this.storage, path);
    await uploadBytes(r, file, { contentType });
    const url = await getDownloadURL(r);
    return { name: file.name, url, path, contentType, size: file.size };
  }

  /** Borra el archivo. Si ya no estaba, da igual. */
  async deleteFile(a: StockAttachment): Promise<void> {
    try {
      await deleteObject(ref(this.storage, a.path));
    } catch (e: any) {
      if (e?.code !== 'storage/object-not-found') throw e;
    }
  }
}
