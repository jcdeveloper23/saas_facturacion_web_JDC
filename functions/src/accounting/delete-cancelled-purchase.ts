import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { requireCompanyRole } from '../utils/callable-auth';

// ─── «Eliminar» una compra cancelada (2026-11-26) ─────────────────────────────
//
// Pedido de Weconnect Corp.: una compra cancelada no debe quedarse en la base.
// Borra la compra y, si se anuló después de recibirla, también su asiento y la
// reversa (y los de un «Rehacer asiento»), en UNA transacción. Solo si los
// asientos se anulan entre sí: cada asiento de la compra está cancelado con su
// reversa, y la reversa está en el mismo grupo. Así el borrado no cambia ningún
// saldo. El trigger auditLogJournalEntries guarda en audit_log una copia de
// cada asiento borrado, y esta función otra de la compra con quien la eliminó
// y los números de sus asientos: el rastro no se pierde.
//
// No elimina (deletePurchaseBlocker / entriesBlocker): si no está cancelada, si
// es una liquidación nuestra, si está pagada, si tiene retención (aunque esté
// anulada), anticipos, comprobantes de egreso o movimientos de inventario, si
// algún asiento está vigente, conciliado con el banco o en un ejercicio
// cerrado. El admin siempre; el contador si su empresa lo permite
// (settings/permissions.accountantCanDeletePurchases).

export interface DeletePurchaseFacts {
  status?:              string;
  issuedByCompany?:     boolean;
  isPaid?:              boolean;
  paymentEntryId?:      string | null;
  retentionId?:         string | null;
  advancesApplied?:     unknown;
  cashVouchersApplied?: unknown;
  /** Movimientos de inventario que salieron de esta compra. */
  stockMovements:       number;
}

export interface EntryFacts {
  id:              string;
  status?:         string;
  reversalEntryId?: string | null;
  reversalOf?:     string | null;
  reconciled:      boolean;
  periodClosed:    boolean;
}

/** Los centavos de un acumulado: el mapa {cents, …} o un número suelto. */
function accCents(v: unknown): number {
  const n = Number(v && typeof v === 'object' ? (v as { cents?: unknown }).cents ?? 0 : v ?? 0);
  return Number.isFinite(n) ? n : 0;
}

/** Por qué no se elimina la compra, o null si se puede. */
export function deletePurchaseBlocker(f: DeletePurchaseFacts): string | null {
  if (f.status !== 'cancelled') return 'Solo se elimina una compra cancelada.';
  if (f.issuedByCompany === true) return 'Una liquidación de compra emitida no se elimina.';
  if (f.isPaid === true || !!f.paymentEntryId) return 'La compra tiene un pago registrado: no se elimina.';
  if (f.retentionId) return 'La compra tiene una retención (aunque esté anulada): no se elimina.';
  if (accCents(f.advancesApplied) > 0) return 'La compra tiene anticipos aplicados: no se elimina.';
  if (accCents(f.cashVouchersApplied) > 0) return 'La compra tiene comprobantes de egreso: no se elimina.';
  if (f.stockMovements > 0) return 'La compra movió inventario: no se elimina.';
  return null;
}

/** Por qué no se borran los asientos de la compra, o null si se anulan entre sí. */
export function entriesBlocker(entries: EntryFacts[]): string | null {
  const ids = new Set(entries.map((e) => e.id));
  for (const e of entries) {
    if (e.reconciled) return 'Un asiento de la compra está conciliado con el banco: no se elimina.';
    if (e.periodClosed) return 'Un asiento de la compra está en un ejercicio cerrado: no se elimina.';
    if (e.reversalOf) {
      if (!ids.has(e.reversalOf)) return 'Una reversa de la compra no tiene su asiento original: no se elimina.';
      continue;
    }
    if (e.status !== 'cancelled' || !e.reversalEntryId || !ids.has(e.reversalEntryId)) {
      return 'La compra tiene un asiento vigente: anúlala primero.';
    }
  }
  return null;
}

/** Tope de asientos de una compra: el suyo, su reversa y algún «Rehacer asiento». */
const MAX_ENTRIES = 40;

export const deleteCancelledPurchase = onCall(async (request) => {
  const { companyId, purchaseId } = (request.data ?? {}) as { companyId?: string; purchaseId?: string };
  if (!companyId || typeof companyId !== 'string') throw new HttpsError('invalid-argument', 'companyId es requerido.');
  if (!purchaseId || typeof purchaseId !== 'string') throw new HttpsError('invalid-argument', 'purchaseId es requerido.');
  requireCompanyRole(request, companyId, ['admin', 'accountant']);

  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  if (request.auth?.token?.['role'] === 'accountant') {
    const ajustes = await company.collection('settings').doc('permissions').get();
    if (ajustes.get('accountantCanDeletePurchases') !== true) {
      throw new HttpsError('permission-denied', 'Tu empresa no permite que el contador elimine compras.');
    }
  }

  const purchaseRef = company.collection('purchases').doc(purchaseId);
  const snap = await purchaseRef.get();
  if (!snap.exists) throw new HttpsError('not-found', 'La compra no existe.');
  const purchase = snap.data() as Record<string, any>;

  const moves = await company.collection('stock-movements').where('sourceDocId', '==', purchaseId).limit(1).get();
  const facts = (p: Record<string, any>): DeletePurchaseFacts => ({ ...p, stockMovements: moves.size });
  const bloqueo = deletePurchaseBlocker(facts(purchase));
  if (bloqueo) throw new HttpsError('failed-precondition', bloqueo);

  // Los asientos de la compra: los que la nombran (referenceId) y los que ella nombra.
  const entriesCol = company.collection('journal_entries');
  const porReferencia = await entriesCol.where('referenceId', '==', purchaseId).limit(MAX_ENTRIES + 1).get();
  if (porReferencia.size > MAX_ENTRIES) {
    throw new HttpsError('failed-precondition', 'La compra tiene demasiados asientos: no se elimina desde aquí.');
  }
  const entryIds = new Set(porReferencia.docs.map((d) => d.id));
  for (const k of ['accountingEntryId', 'reversalEntryId']) {
    if (typeof purchase[k] === 'string' && purchase[k]) entryIds.add(purchase[k]);
  }
  const entryRefs = [...entryIds].map((id) => entriesCol.doc(id));

  // Ejercicios de los asientos: fuera de la transacción, no cambian en un instante.
  const periodIds = new Set<string>();
  const entrySnaps = entryRefs.length ? await db.getAll(...entryRefs) : [];
  for (const e of entrySnaps) if (e.exists && e.get('periodId')) periodIds.add(e.get('periodId'));
  const closedPeriods = new Set<string>();
  for (const pid of periodIds) {
    const per = await company.collection('accounting_periods').doc(pid).get();
    if (per.exists && per.get('status') === 'closed') closedPeriods.add(pid);
  }

  const uid = request.auth?.uid ?? 'system';
  let borrados = 0;
  await db.runTransaction(async (tx) => {
    const fresh = await tx.get(purchaseRef);
    if (!fresh.exists) throw new HttpsError('not-found', 'La compra ya no existe.');
    const otra = deletePurchaseBlocker(facts(fresh.data() ?? {}));
    if (otra) throw new HttpsError('failed-precondition', otra);

    const entries = entryRefs.length ? await tx.getAll(...entryRefs) : [];
    const conciliadas = entryRefs.length
      ? await tx.getAll(...entryRefs.map((r) => company.collection('bank_reconciled_entries').doc(r.id)))
      : [];
    const existentes = entries.filter((e) => e.exists);
    const bloqueoAsientos = entriesBlocker(existentes.map((e) => ({
      id:              e.id,
      status:          e.get('status'),
      reversalEntryId: e.get('reversalEntryId') ?? null,
      reversalOf:      e.get('reversalOf') ?? null,
      reconciled:      conciliadas.some((c) => c.id === e.id && c.exists),
      periodClosed:    closedPeriods.has(e.get('periodId') ?? ''),
    })));
    if (bloqueoAsientos) throw new HttpsError('failed-precondition', bloqueoAsientos);

    for (const e of existentes) tx.delete(e.ref);
    tx.delete(purchaseRef);
    // La fila de la compra en el log, con quien la eliminó de verdad: las de
    // sus asientos las escribe auditLogJournalEntries, que solo sabe quién
    // tocó el asiento por última vez (el sistema, al crearlo o anularlo).
    tx.set(company.collection('audit_log').doc(), {
      collection:     'purchases',
      docId:          purchaseId,
      action:         'delete',
      changedFields:  ['*'],
      before:         fresh.data() ?? null,
      after:          null,
      userId:         uid,
      deletedEntries: existentes.map((e) => ({ id: e.id, number: e.get('number') ?? null })),
      timestamp:      admin.firestore.Timestamp.now(),
    });
    borrados = existentes.length;
  });

  logger.info('[deleteCancelledPurchase] Compra eliminada', {
    companyId, purchaseId, fullNumber: purchase.fullNumber ?? '', entriesDeleted: borrados, by: uid,
  });
  return { ok: true, entriesDeleted: borrados };
});
