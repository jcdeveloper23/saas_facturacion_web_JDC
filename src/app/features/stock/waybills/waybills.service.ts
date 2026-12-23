import { Injectable, inject } from '@angular/core';
import {
  DocumentData, deleteDoc, deleteField, doc, getDoc, getDocs, limit, onSnapshot, query, serverTimestamp, setDoc,
  updateDoc, where
} from '@angular/fire/firestore';
import { Functions, httpsCallable } from '@angular/fire/functions';
import { Observable } from 'rxjs';

import { EmissionPointAccessService } from '../../../core/services/emission-point-access.service';
import { InventoryDb } from '../shared/inventory-db.service';
import { InventoryAccessService } from '../shared/inventory-access.service';
import { WaybillDraft, draftToDocument } from './waybill-draft';
import { toDateOrNull } from './waybill.model';

export interface WaybillPoint { establishment: string; emissionPoint: string; label: string; address: string; }
export const pointKeyOf = (p: Pick<WaybillPoint, 'establishment' | 'emissionPoint'>) => `${p.establishment}-${p.emissionPoint}`;

export interface WaybillRow { id: string; data: any; }

export const WAYBILL_NOT_AVAILABLE =
  'La emisión de guías se activa con la próxima actualización de FacturaEc. La guía quedó guardada como borrador.';

export class WaybillError extends Error {
  constructor(message: string, readonly notAvailable = false) { super(message); }
}

/** Guías de remisión (`companies/{cid}/waybills`) y sus callables `emitWaybill` / `sendWaybillEmail`. */
@Injectable({ providedIn: 'root' })
export class WaybillsService {
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);
  private pointsAccess = inject(EmissionPointAccessService);
  private functions = inject(Functions);

  /** Las guías del año, hasta `max`. Una igualdad: no pide índice compuesto. */
  async listYear(year: number, max = 100): Promise<WaybillRow[]> {
    const snap = await getDocs(query(this.db.col('waybills'), where('fiscalYear', '==', String(year)), limit(max)));
    return snap.docs.map(d => ({ id: d.id, data: d.data() as any }))
      .sort((a, b) => (toDateOrNull(b.data.date)?.getTime() ?? 0) - (toDateOrNull(a.data.date)?.getTime() ?? 0));
  }

  /** La ficha escucha su guía: el servidor va escribiendo el trámite del SRI. */
  watch(id: string): Observable<DocumentData | undefined> {
    return new Observable(obs => onSnapshot(this.db.ref('waybills', id),
      { next: s => obs.next(s.exists() ? s.data() : undefined), error: e => obs.error(e) }));
  }

  async read(id: string): Promise<DocumentData | undefined> {
    return (await getDoc(this.db.ref('waybills', id))).data();
  }

  /** Puntos de emisión activos que el usuario puede usar, con la dirección de su establecimiento. */
  async emissionPoints(): Promise<WaybillPoint[]> {
    const [snap, access] = await Promise.all([getDocs(query(this.db.col('establishments'), limit(50))), this.pointsAccess.load()]);
    const out: WaybillPoint[] = [];
    for (const d of snap.docs) {
      const e = d.data() as any;
      if (e.isActive === false) continue;
      const code = String(e.code ?? d.id).padStart(3, '0');
      for (const p of (Array.isArray(e.emissionPoints) ? e.emissionPoints : [])) {
        if (p?.isActive === false) continue;
        const point: WaybillPoint = {
          establishment: code, emissionPoint: String(p?.code ?? '').padStart(3, '0'),
          label: [e.name, p?.name].filter((t: unknown) => String(t ?? '').trim()).join(' · '),
          address: String(e.address ?? ''),
        };
        if (access.unrestricted || access.allowed.includes(pointKeyOf(point))) out.push(point);
      }
    }
    return out.sort((a, b) => pointKeyOf(a).localeCompare(pointKeyOf(b)));
  }

  async defaultPoint(): Promise<string | null> { return (await this.pointsAccess.load()).defaultPoint; }

  /** Facturas autorizadas (no notas de crédito ni anuladas), las más recientes primero. */
  async authorizedInvoices(max = 300): Promise<WaybillRow[]> {
    const snap = await getDocs(query(this.db.col('invoices'), where('sriStatus', '==', 'authorized'), limit(max)));
    return snap.docs.map(d => ({ id: d.id, data: d.data() as any }))
      .filter(r => r.data.isCreditNote !== true && r.data.documentType !== 'creditNote' && r.data.status !== 'void' && r.data.isVoid !== true)
      .sort((a, b) => (toDateOrNull(b.data.date)?.getTime() ?? 0) - (toDateOrNull(a.data.date)?.getTime() ?? 0));
  }

  private newId(): string { return crypto.randomUUID(); }

  /** Guarda el borrador (nuevo si `id` es null). Devuelve su id. */
  async saveDraft(draft: WaybillDraft, id: string | null): Promise<string> {
    const uid = this.access.uid();
    const ref = id ? this.db.ref('waybills', id) : doc(this.db.col('waybills'));
    const data = draftToDocument(draft, uid, () => this.newId(), new Date());
    try {
      if (!id) await setDoc(ref, { ...data, createdBy: uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() });
      else await updateDoc(ref, { ...data, updatedAt: serverTimestamp() });
    } catch (e: any) {
      if (e?.code === 'permission-denied') throw new WaybillError('Tu rol o tu punto de emisión no permiten guardar guías de remisión.');
      throw e;
    }
    return ref.id;
  }

  /** Un borrador no tiene número ni llegó al SRI: se borra de verdad. */
  deleteDraft(id: string): Promise<void> { return deleteDoc(this.db.ref('waybills', id)); }

  /** La numera y la manda al SRI. Devuelve el número. */
  async emit(id: string): Promise<string> {
    try {
      const fn = httpsCallable<object, { fullNumber?: string }>(this.functions, 'emitWaybill', { timeout: 60000 });
      const r = await fn({ companyId: this.db.companyId, waybillId: id });
      return String(r.data?.fullNumber ?? '');
    } catch (e: any) { throw this.fromFunctions(e, 'No se pudo emitir la guía'); }
  }

  /** Volver a mandarla al SRI con el mismo número: se borra su estado y el servidor la retoma. */
  retry(id: string): Promise<void> {
    return updateDoc(this.db.ref('waybills', id), {
      sriStatus: deleteField(), sriError: deleteField(), updatedAt: serverTimestamp(), updatedBy: this.access.uid(),
    });
  }

  /** Reenviar el RIDE y el XML a los destinatarios. */
  async sendEmail(id: string): Promise<void> {
    try {
      await httpsCallable(this.functions, 'sendWaybillEmail')({ companyId: this.db.companyId, waybillId: id });
    } catch (e: any) { throw this.fromFunctions(e, 'No se pudo enviar el correo'); }
  }

  /**
   * URL del RIDE o el XML. Primero un enlace firmado de `downloadDocument`
   * (como las notas de débito, con `documentType: 'waybill'`); si la función
   * todavía no conoce las guías, la URL guardada (`pdfUrl` / `xmlUrl`), que
   * es lo que abre Conectate.
   */
  async fileUrl(id: string, data: any, fileType: 'pdf' | 'xml'): Promise<string> {
    const stored = String((fileType === 'pdf' ? data?.pdfUrl : data?.xmlUrl) ?? '');
    try {
      const fn = httpsCallable<object, { url: string }>(this.functions, 'downloadDocument');
      const r = await fn({ documentId: id, companyId: this.db.companyId, fileType, documentType: 'waybill' });
      if (r.data?.url) return r.data.url;
    } catch (e) {
      if (!stored) throw e;
    }
    return stored;
  }

  private fromFunctions(e: any, what: string): WaybillError {
    const code = String(e?.code ?? '').replace('functions/', '');
    if (code === 'not-found' || code === 'unimplemented') return new WaybillError(WAYBILL_NOT_AVAILABLE, true);
    // Una callable que no existe responde sin CORS: llega como `internal` con el texto «internal».
    if (code === 'internal' && String(e?.message ?? '').trim().toLowerCase() === 'internal') {
      return new WaybillError(`${what}: FacturaEc no respondió. Si todavía no tiene la emisión de guías, se activa con su próxima actualización. La guía sigue como borrador.`, true);
    }
    return new WaybillError(e?.message ?? `${what} (${code}).`);
  }
}
