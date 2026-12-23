import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { getAccountMapping } from './utils/get-account-mapping';
import { EntryResult, ecuadorYear, round2 } from './utils/payment-entry';
import { AccountRef, productVatPct } from './utils/category-accounts';
import { loadCategoryAccountResolver } from './utils/category-accounts-loader';
import { closedPeriodReversalError } from './utils/closed-period';
import { JournalEntryLineRaw, invertEntryLines } from './generate-reversal-entry';
import {
  StockDocLike, buildStockDocumentEntryLines, isStockDocType, stockDocAction, stockDocConcept,
} from './utils/stock-document-entry';

// ─── Asiento de los documentos de stock (contrato D, 2026-12-23) ──────────────
//
// Ingreso, Baja y Toma física de inventario (`stock-documents`, los escribe
// Conectate). Al quedar `applied` se contabilizan (detalle en
// utils/stock-document-entry.ts) y el documento guarda `journalEntryId`; al
// pasar a `void` se crea la reversa del asiento y se guarda `reversalEntryId`.
//
// Como los demás asientos automáticos: hace falta un ejercicio abierto del año
// del documento (si no, `accountingError` en el documento y nada más); el
// asiento, el contador y el back-reference van en UNA transacción que antes
// vuelve a mirar el documento, así que un reintento del trigger no duplica.
// La escritura de `journalEntryId` no cambia el estado: no vuelve a disparar.

/** La contrapartida por defecto (contrato D), si el documento no trae una. */
export const TRANSIT_ACCOUNT_NAME = 'Cuenta transitoria inventarios';

type Company = admin.firestore.DocumentReference;

function docDate(d: Record<string, any>): Date {
  for (const k of ['date', 'createdAt']) {
    const v = d[k];
    if (v && typeof v.toDate === 'function') return v.toDate();
  }
  return new Date();
}

/** La cuenta de contrapartida del documento: existe, activa y de movimiento. */
async function counterpartAccount(company: Company, d: Record<string, any>): Promise<AccountRef | string> {
  const code = typeof d.accountCode === 'string' ? d.accountCode.trim() : '';
  const chart = company.collection('chart_of_accounts');
  const snap = code
    ? await chart.where('code', '==', code).limit(1).get()
    : await chart.where('name', '==', TRANSIT_ACCOUNT_NAME).limit(1).get();
  if (snap.empty) {
    return code
      ? `La cuenta de contrapartida ${code} no existe en el plan de cuentas.`
      : `El documento no tiene cuenta de contrapartida y el plan no tiene «${TRANSIT_ACCOUNT_NAME}».`;
  }
  const c = snap.docs[0].data();
  if (c.allowsMovement !== true || c.isActive === false) {
    return `La cuenta de contrapartida ${c.code} está inactiva o es agrupadora.`;
  }
  return { code: String(c.code), name: String(c.name ?? c.code) };
}

export async function generateJournalEntryFromStockDocumentInternal(
  companyId: string,
  docId: string,
): Promise<EntryResult> {
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const docRef = company.collection('stock-documents').doc(docId);
  const now = admin.firestore.Timestamp.now();

  const snap = await docRef.get();
  if (!snap.exists) return { created: false, reason: 'not_found' };
  const d = snap.data() as Record<string, any>;
  if (d.journalEntryId) return { created: false, reason: 'already_exists', entryId: d.journalEntryId };
  if (d.status !== 'applied') return { created: false, reason: 'not_ready' };
  if (!isStockDocType(d.type)) return { created: false, reason: 'unknown_type' };

  const fail = async (reason: string, message: string): Promise<EntryResult> => {
    await docRef.update({ accountingError: message });
    logger.warn('[generateJournalEntryFromStockDocument] No se contabilizó', { companyId, docId, reason, message });
    return { created: false, reason };
  };

  const fecha = docDate(d);
  const periodYear = ecuadorYear(fecha);
  const periods = await company.collection('accounting_periods')
    .where('year', '==', periodYear).where('status', '==', 'open').limit(1).get();
  if (periods.empty) {
    return fail('no_open_period', `No hay ejercicio ${periodYear} abierto: el documento no se contabilizó.`);
  }
  const periodId = periods.docs[0].id;

  const counterpart = await counterpartAccount(company, d);
  if (typeof counterpart === 'string') return fail('bad_counterpart', counterpart);

  const lines = (Array.isArray(d.lines) ? d.lines : []) as Record<string, any>[];
  const mapping = await getAccountMapping(companyId);
  const resolver = await loadCategoryAccountResolver(
    companyId, lines.map((l) => l.productId).filter((id): id is string => typeof id === 'string'), mapping,
  );
  const built = buildStockDocumentEntryLines(d as StockDocLike, (pid) =>
    resolver.resolve('inventory', pid, productVatPct(resolver.product(pid))).account, counterpart);
  if (built.length === 0) {
    // Sin costo (o una toma que se compensa): nada que contabilizar, y se dice.
    await docRef.update({ accountingSkipped: 'Sin valor que contabilizar (costo cero o diferencias que se compensan).' });
    return { created: false, reason: 'zero_value' };
  }

  const entryLines = built.map((l) => ({ id: crypto.randomUUID(), ...l, costCenterId: null, costCenterName: null }));
  const totalDebit = round2(entryLines.reduce((s, l) => s + l.debit, 0));
  const totalCredit = round2(entryLines.reduce((s, l) => s + l.credit, 0));
  if (Math.abs(totalDebit - totalCredit) >= 0.01) {
    return fail('unbalanced', `Asiento descuadrado: débito ${totalDebit} vs crédito ${totalCredit}`);
  }
  const accountWarnings = resolver.warnings;
  if (accountWarnings.length) {
    logger.warn('[generateJournalEntryFromStockDocument] Cuentas no válidas: se usó la siguiente', { companyId, docId, accountWarnings });
  }

  const ref = String(d.number ?? docId);
  const key = `journal_${periodYear}`;
  const counterRef = company.collection('counters').doc('journal_entries');
  const entryRef = company.collection('journal_entries').doc();

  const created = await db.runTransaction(async (tx) => {
    const [fresh, counter] = await Promise.all([tx.get(docRef), tx.get(counterRef)]);
    // Claim: si otro intento ya lo contabilizó o se anuló entretanto, nada.
    if (!fresh.exists || fresh.get('journalEntryId') || fresh.get('status') !== 'applied') return false;
    const number = ((counter.data()?.[key] as number) ?? 0) + 1;
    tx.set(counterRef, { [key]: number }, { merge: true });
    tx.set(entryRef, {
      number,
      date:         admin.firestore.Timestamp.fromDate(fecha),
      description:  stockDocConcept(d as StockDocLike),
      periodId,
      periodYear,
      type:         'automatic',
      status:       'posted',
      reference:    ref,
      referenceId:  docId,
      sourceType:   'stockDocument',
      sourceDocType: d.type,
      lines:        entryLines,
      accountCodes: [...new Set(entryLines.map((l) => l.accountCode))],
      totalDebit,
      totalCredit,
      isBalanced:   true,
      ...(accountWarnings.length ? { accountWarnings } : {}),
      createdBy:    'system',
      createdAt:    now,
      updatedAt:    now,
    });
    tx.update(docRef, {
      journalEntryId:    entryRef.id,
      accountingError:   admin.firestore.FieldValue.delete(),
      accountingSkipped: admin.firestore.FieldValue.delete(),
    });
    return true;
  });
  return created ? { created: true, entryId: entryRef.id } : { created: false, reason: 'already_exists' };
}

/**
 * La reversa del asiento de un documento anulado: misma fecha de hoy, mismo
 * ejercicio que el original (como generate-reversal-entry.ts). Si ese
 * ejercicio está cerrado no se crea y queda `reversalError` en el documento.
 */
export async function reverseStockDocumentEntryInternal(companyId: string, docId: string): Promise<EntryResult> {
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const docRef = company.collection('stock-documents').doc(docId);
  const now = admin.firestore.Timestamp.now();

  const snap = await docRef.get();
  const d = snap.data() as Record<string, any> | undefined;
  if (!d) return { created: false, reason: 'not_found' };
  if (d.status !== 'void' || !d.journalEntryId) return { created: false, reason: 'not_ready' };
  if (d.reversalEntryId) return { created: false, reason: 'already_exists', entryId: d.reversalEntryId };
  const originalId = String(d.journalEntryId);
  if (originalId.includes('/')) return { created: false, reason: 'bad_entry_id' };

  const originalRef = company.collection('journal_entries').doc(originalId);
  const reversalRef = company.collection('journal_entries').doc();
  const counterRef = company.collection('counters').doc('journal_entries');
  const ref = String(d.number ?? docId);

  const result = await db.runTransaction(async (tx): Promise<EntryResult> => {
    const [fresh, original] = await Promise.all([tx.get(docRef), tx.get(originalRef)]);
    if (!fresh.exists || fresh.get('reversalEntryId') || fresh.get('status') !== 'void') {
      return { created: false, reason: 'already_exists' };
    }
    if (!original.exists) return { created: false, reason: 'entry_not_found' };
    const o = original.data() as Record<string, any>;
    if (o.status === 'cancelled') return { created: false, reason: 'already_cancelled' };

    if (typeof o.periodId === 'string' && o.periodId && !o.periodId.includes('/')) {
      const per = await tx.get(company.collection('accounting_periods').doc(o.periodId));
      const closed = closedPeriodReversalError(per.exists ? per.data() as any : null, o.periodYear);
      if (closed) {
        tx.update(docRef, { reversalError: closed });
        return { created: false, reason: 'closed_period' };
      }
    }

    const key = `journal_${o.periodYear}`;
    const counter = await tx.get(counterRef);
    const number = ((counter.data()?.[key] as number) ?? 0) + 1;
    const lines = invertEntryLines((o.lines ?? []) as JournalEntryLineRaw[]);
    const totalDebit = round2(lines.reduce((s, l) => s + l.debit, 0));
    const totalCredit = round2(lines.reduce((s, l) => s + l.credit, 0));

    tx.set(counterRef, { [key]: number }, { merge: true });
    tx.set(reversalRef, {
      number,
      date:         now,
      description:  `[REVERSA] ${o.description ?? ''} — Anulación ${ref}`,
      periodId:     o.periodId,
      periodYear:   o.periodYear,
      type:         'adjustment',
      status:       'posted',
      reference:    ref,
      referenceId:  docId,
      sourceType:   'stockDocument',
      sourceDocType: d.type ?? null,
      reversalOf:   originalId,
      lines,
      accountCodes: [...new Set(lines.map((l) => l.accountCode))],
      totalDebit,
      totalCredit,
      isBalanced:   Math.abs(totalDebit - totalCredit) < 0.01,
      createdBy:    'system',
      createdAt:    now,
      updatedAt:    now,
    });
    tx.update(originalRef, {
      status:          'cancelled',
      reversalEntryId: reversalRef.id,
      cancelledAt:     now,
      cancelledBy:     'system',
      cancelReason:    `Documento anulado: ${ref}`,
      updatedAt:       now,
    });
    tx.update(docRef, { reversalEntryId: reversalRef.id, reversalError: admin.firestore.FieldValue.delete() });
    return { created: true, entryId: reversalRef.id };
  });

  if (result.reason === 'closed_period') {
    logger.error('[reverseStockDocumentEntry] Anulado en un ejercicio cerrado: sin reversa', { companyId, docId, originalId });
  }
  return result;
}

export const generateJournalEntryFromStockDocument = onDocumentWritten(
  'companies/{companyId}/stock-documents/{docId}',
  async (event) => {
    const before = event.data?.before.exists ? event.data.before.data() : undefined;
    const after = event.data?.after.exists ? event.data.after.data() : undefined;
    const action = stockDocAction(before, after);
    if (!action) return;

    const { companyId, docId } = event.params;
    try {
      const r = action === 'entry'
        ? await generateJournalEntryFromStockDocumentInternal(companyId, docId)
        : await reverseStockDocumentEntryInternal(companyId, docId);
      if (r.created) logger.info(`[generateJournalEntryFromStockDocument] ${action} creado`, { companyId, docId, entryId: r.entryId });
      else logger.warn(`[generateJournalEntryFromStockDocument] ${action} no creado`, { companyId, docId, reason: r.reason });
    } catch (err) {
      // Como los demás generadores: se registra y no se relanza (sin reintentos
      // configurados). Se puede volver a intentar: el claim evita duplicados.
      logger.error('[generateJournalEntryFromStockDocument] Error', { companyId, docId, action, err });
    }
  },
);
