/**
 * Cobro automático de las facturas internas de Mi Buseta (2026-12-07).
 *
 * Algunas instituciones del canal `mi-buseta` facturan cuando el padre ya pagó:
 * la factura interna «PAGADA» tiene que aparecer en «Cobros realizados». Mi
 * Buseta decide cuáles (interruptor por empresa, apagado por defecto) y llama
 * aquí con el token `channel_admin` del canal, después de importarlas.
 *
 * portalCollectInvoices
 *   Request:  { companyId, bankAccountId, documents: [{ accessKey, externalId }] } (1..10)
 *   Response: { results: [{ accessKey, externalId, status, reason?, voucherId?, number?, entryId? }] }
 *   status:
 *     collected  recibo de caja (RC-) por todo el saldo, con fecha de la factura;
 *                o ya lo había creado una llamada anterior (idempotente).
 *     skipped    no se cobra y no hay que insistir: anulada, ya cobrada, con
 *                abonos, anticipos, retenciones o nota de crédito (la está
 *                llevando el contador).
 *     retry      todavía no se puede (sin asiento, ejercicio cerrado, banco
 *                inactivo, falla transitoria).
 *
 * La factura queda con `autoCollected` PARA SIEMPRE: si el contador anula el
 * recibo, no se vuelve a cobrar sola.
 *
 * portalListBankAccounts  { companyId } → { accounts: [{ id, name }] }: las
 * cuentas de banco o caja que sirven, para elegir una al encender.
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import type { Firestore } from 'firebase-admin/firestore';
import { loadCompanyForCaller, type Caller } from '../utils/channels';
import { ecuadorDay, invoicePendingCents, cents } from '../accounting/advances/advance-logic';
import { SRI_PAYMENT_METHOD_CODES } from '../accounting/cash-vouchers/cash-voucher-logic';
import { collectInvoice } from '../accounting/cash-vouchers/cash-voucher-callables';
import { MI_BUSETA_CHANNEL, requireMiBusetaCaller } from './portal-import-documents';

export const COLLECT_MAX_DOCUMENTS = 10;
export const COLLECT_SOURCE = 'portalCollectInvoices';
const DEFAULT_METHOD = '20';

export type CollectStatus = 'collected' | 'skipped' | 'retry';
export interface CollectResult {
  accessKey: string; externalId: string; status: CollectStatus; reason?: string;
  voucherId?: string; number?: string; entryId?: string;
}
export interface CollectInput { accessKey: string; externalId: string }

const ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

function readCompany(data: any): string {
  if (typeof data?.companyId !== 'string' || !ID_RE.test(data.companyId)) {
    throw new HttpsError('invalid-argument', "'companyId' inválido.");
  }
  return data.companyId;
}

export function readCollectRequest(data: any): { companyId: string; bankAccountId: string; documents: CollectInput[] } {
  const companyId = readCompany(data);
  if (typeof data.bankAccountId !== 'string' || !ID_RE.test(data.bankAccountId)) {
    throw new HttpsError('invalid-argument', "'bankAccountId' inválido.");
  }
  const raw = data.documents;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > COLLECT_MAX_DOCUMENTS) {
    throw new HttpsError('invalid-argument', `'documents' debe traer de 1 a ${COLLECT_MAX_DOCUMENTS} facturas.`);
  }
  const documents = raw.map((d: any, i: number): CollectInput => {
    if (typeof d?.accessKey !== 'string' || !/^\d{49}$/.test(d.accessKey)) {
      throw new HttpsError('invalid-argument', `documents[${i}].accessKey debe tener 49 dígitos.`);
    }
    if (typeof d.externalId !== 'string' || !/^mibuseta:bill:\d{1,18}$/.test(d.externalId)) {
      throw new HttpsError('invalid-argument', `documents[${i}].externalId debe ser mibuseta:bill:<id>.`);
    }
    return { accessKey: d.accessKey, externalId: d.externalId };
  });
  if (new Set(documents.map((d) => d.accessKey)).size !== documents.length) {
    throw new HttpsError('invalid-argument', 'Hay claves repetidas.');
  }
  return { companyId, bankAccountId: data.bankAccountId, documents };
}

type Decision = { status: CollectStatus; reason?: string; voucherId?: string; number?: string } | null;

/** Qué pasa con la factura sin cobrarla, o null si hay que cobrarla. Pura. */
export function collectDecision(inv: Record<string, any> | undefined, externalId: string): Decision {
  if (!inv) return { status: 'retry', reason: 'La factura todavía no está en la empresa.' };
  if (inv.origin !== MI_BUSETA_CHANNEL || inv.externalId !== externalId) {
    return { status: 'skipped', reason: 'La factura no es la de Mi Buseta que se pidió.' };
  }
  if (inv.autoCollected?.voucherId) {
    return { status: 'collected', reason: 'Ya se había cobrado.',
      voucherId: String(inv.autoCollected.voucherId), number: String(inv.autoCollected.number ?? '') };
  }
  if (inv.isCreditNote === true || inv.documentType === 'creditNote') return { status: 'skipped', reason: 'Es una nota de crédito.' };
  if (inv.isVoid === true || inv.status === 'void' || inv.status === 'cancelled') return { status: 'skipped', reason: 'Está anulada.' };
  if (inv.isPaid === true || inv.status === 'paid') return { status: 'skipped', reason: 'Ya está cobrada.' };
  // Cualquier movimiento a mano: la lleva el contador.
  if (invoicePendingCents(inv) !== cents(inv.total) || (inv.cashVouchersApplied?.count ?? 0) > 0 || inv.cashVouchersApplied?.lastId) {
    return { status: 'skipped', reason: 'Ya tiene abonos, anticipos o retenciones registrados por el contador.' };
  }
  if (cents(inv.total) <= 0) return { status: 'skipped', reason: 'No tiene valor por cobrar.' };
  if (!inv.accountingEntryId) return { status: 'retry', reason: 'La factura todavía no tiene asiento.' };
  return null;
}

/** La forma de pago de la factura, si el recibo la acepta. */
export function collectMethod(inv: Record<string, any>): string {
  const code = Array.isArray(inv.paymentMethods) && inv.paymentMethods.length === 1 ? String(inv.paymentMethods[0]?.code ?? '') : '';
  return (SRI_PAYMENT_METHOD_CODES as readonly string[]).includes(code) ? code : DEFAULT_METHOD;
}

/** Para salir de la transacción cuando la factura cambió entretanto. */
class Changed extends Error {
  constructor(readonly decision: NonNullable<Decision>) { super(decision.reason); }
}

async function loadMiBusetaCompany(db: Firestore, caller: Caller, companyId: string): Promise<void> {
  const company = await loadCompanyForCaller(db, caller, companyId);
  if (company['channelId'] !== MI_BUSETA_CHANNEL) {
    throw new HttpsError('permission-denied', `La empresa '${companyId}' no es del canal '${MI_BUSETA_CHANNEL}'.`);
  }
}

async function collectOne(db: Firestore, uid: string, companyId: string, bankAccountId: string, d: CollectInput): Promise<CollectResult> {
  const invoices = db.collection(`companies/${companyId}/invoices`);
  try {
    const inv = (await invoices.doc(d.accessKey).get()).data() as Record<string, any> | undefined;
    const early = collectDecision(inv, d.externalId);
    if (early) return { ...d, ...early };

    // El saldo del servidor no descuenta las notas de crédito: con una, no se cobra solo.
    const [byId, byNumber] = await Promise.all([
      invoices.where('rectifiedInvoiceId', '==', d.accessKey).limit(1).get(),
      invoices.where('rectifiedInvoiceNumber', '==', String(inv!.fullNumber ?? '')).limit(1).get(),
    ]);
    if (!byId.empty || !byNumber.empty) return { ...d, status: 'skipped', reason: 'Tiene una nota de crédito.' };

    const amountCents = cents(inv!.total);
    const r = await collectInvoice(db as admin.firestore.Firestore, {
      companyId, invoiceId: d.accessKey, uid, source: COLLECT_SOURCE,
      data: {
        amountCents, date: ecuadorDay(inv!.date.toDate()), bankAccountId, paymentMethodCode: collectMethod(inv!),
        notes: 'Cobro automático: factura interna pagada en Mi Buseta.',
      },
      guard: (now) => {
        const c = collectDecision(now, d.externalId);
        if (c) throw new Changed(c);
        if (cents(now!.total) !== amountCents) throw new Changed({ status: 'retry', reason: 'La factura cambió; se reintenta.' });
      },
      invoicePatch: (v) => ({ autoCollected: { voucherId: v.id, number: v.number, at: admin.firestore.Timestamp.now() } }),
    });
    return { ...d, status: 'collected', voucherId: r.voucherId, number: r.number, entryId: r.accountingEntryId };
  } catch (e: any) {
    if (e instanceof Changed) return { ...d, ...e.decision };
    const expected = e instanceof HttpsError;
    if (!expected) console.error('[portalCollectInvoices] No se pudo cobrar', { companyId, accessKey: d.accessKey, error: e?.message });
    return { ...d, status: 'retry', reason: expected ? e.message.slice(0, 300) : 'No se pudo cobrar; se reintenta.' };
  }
}

export async function collectInvoices(
  db: Firestore, caller: Caller, companyId: string, bankAccountId: string, documents: CollectInput[],
): Promise<{ results: CollectResult[] }> {
  await loadMiBusetaCompany(db, caller, companyId);
  const results: CollectResult[] = [];
  // De una en una: todas usan los mismos contadores de recibo y de asiento.
  for (const d of documents) results.push(await collectOne(db, caller.uid, companyId, bankAccountId, d));
  return { results };
}

export const portalCollectInvoices = onCall({ timeoutSeconds: 120 }, async (request) => {
  const caller = requireMiBusetaCaller(request);
  const { companyId, bankAccountId, documents } = readCollectRequest(request.data);
  return collectInvoices(admin.firestore(), caller, companyId, bankAccountId, documents);
});

export const portalListBankAccounts = onCall(async (request) => {
  const caller = requireMiBusetaCaller(request);
  const companyId = readCompany(request.data);
  const db = admin.firestore();
  await loadMiBusetaCompany(db, caller, companyId);
  const snap = await db.collection(`companies/${companyId}/bank_accounts`).get();
  return {
    accounts: snap.docs
      .filter((x) => x.get('isActive') !== false && !!x.get('linkedGlCode'))
      .map((x) => {
        const acct = String(x.get('accountNumber') ?? '');
        return { id: x.id, name: `${x.get('bankName') ?? x.get('name') ?? ''}${acct ? ` ****${acct.slice(-4)}` : ''}`.trim() || x.id };
      }),
  };
});
