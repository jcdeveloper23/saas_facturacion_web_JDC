import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import * as admin from 'firebase-admin';
import { requireCompanyRole } from '../utils/callable-auth';
import { AccountUse, findAccountUses, hasJournalEntries } from './account-usage';

// ─── Inactivar con aviso y eliminar una cuenta del plan (2026-12-24) ──────────
//
// Las reglas siguen prohibiendo borrar cuentas desde el cliente: solo se
// elimina por `deleteChartAccount`, que comprueba que la cuenta no se use.

const ROLES = ['admin', 'accountant'];

function readAccount(data: any) {
  const id = (v: unknown, what: string): string => {
    const s = typeof v === 'string' ? v.trim() : '';
    if (!s || s.includes('/')) throw new HttpsError('invalid-argument', `Falta ${what}.`);
    return s;
  };
  const companyId = id(data?.companyId, 'la empresa');
  const accountId = id(data?.accountId, 'la cuenta');
  return { companyId, accountId };
}

export interface DeleteAccountFacts {
  isActive: boolean;
  hasChildren: boolean;
  hasEntries: boolean;
  uses: AccountUse[];
}

/** Por qué no se elimina la cuenta, o null si se puede. */
export function deleteAccountBlocker(f: DeleteAccountFacts): string | null {
  if (f.isActive) return 'Primero inactiva la cuenta.';
  if (f.hasChildren) return 'La cuenta tiene subcuentas: elimínalas primero.';
  if (f.uses.length) return 'La cuenta todavía se usa: cámbiala en esos lugares primero.';
  if (f.hasEntries) return 'La cuenta tiene asientos contables: no se elimina, déjala inactiva.';
  return null;
}

/**
 * Dónde está puesta una cuenta. Entrada: {companyId, accountId}.
 * Devuelve {uses: [{area, items, count}]}. No cambia nada.
 */
export const chartAccountUsage = onCall(async (request) => {
  const { companyId, accountId } = readAccount(request.data);
  requireCompanyRole(request, companyId, ROLES);
  const company = admin.firestore().doc(`companies/${companyId}`);
  const snap = await company.collection('chart_of_accounts').doc(accountId).get();
  if (!snap.exists) throw new HttpsError('not-found', 'La cuenta ya no existe.');
  return { uses: await findAccountUses(company, String(snap.get('code') ?? ''), String(snap.get('name') ?? '')) };
});

/**
 * Elimina una cuenta inactiva que no se usa y nunca tuvo asientos. Entrada:
 * {companyId, accountId}. Devuelve {deleted: true} o, si se usa en algún
 * lugar, {deleted: false, uses} para que se vea dónde.
 */
export const deleteChartAccount = onCall({ timeoutSeconds: 300, memory: '512MiB' }, async (request) => {
  const { companyId, accountId } = readAccount(request.data);
  requireCompanyRole(request, companyId, ROLES);
  const uid = request.auth?.uid ?? 'system';
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const chart = company.collection('chart_of_accounts');
  const ref = chart.doc(accountId);

  const snap = await ref.get();
  if (!snap.exists) throw new HttpsError('not-found', 'La cuenta ya no existe.');
  const code = String(snap.get('code') ?? '').trim();
  if (!code) throw new HttpsError('failed-precondition', 'La cuenta no tiene código.');

  const facts: DeleteAccountFacts = {
    isActive: snap.get('isActive') !== false, hasChildren: false, hasEntries: false, uses: [],
  };
  const check = () => {
    const why = deleteAccountBlocker(facts);
    if (why) throw new HttpsError('failed-precondition', why);
  };
  check();
  // Hijas por el campo o por el propio código (las que no guardan `parentCode`).
  const [byParent, byPrefix] = await Promise.all([
    chart.where('parentCode', '==', code).limit(1).get(),
    chart.where('code', '>=', `${code}.`).where('code', '<', `${code}/`).limit(1).get(),
  ]);
  facts.hasChildren = !byParent.empty || !byPrefix.empty;
  check();
  facts.uses = await findAccountUses(company, code, String(snap.get('name') ?? ''));
  if (facts.uses.length) return { deleted: false, uses: facts.uses };
  // Lo último, porque puede recorrer todos los asientos.
  facts.hasEntries = await hasJournalEntries(company, code);
  check();

  // El log de auditoría toma el autor de `updatedBy`: que sea quien elimina.
  if (snap.get('updatedBy') !== uid) {
    await ref.update({ updatedBy: uid, updatedAt: admin.firestore.Timestamp.now() });
  }
  await db.runTransaction(async (tx) => {
    const now = await tx.get(ref);
    if (!now.exists) throw new HttpsError('not-found', 'La cuenta ya no existe.');
    if (now.get('isActive') !== false || String(now.get('code') ?? '').trim() !== code) {
      throw new HttpsError('failed-precondition', 'La cuenta cambió mientras se revisaba: vuelve a intentarlo.');
    }
    tx.delete(ref);
  });

  logger.info('[deleteChartAccount] Cuenta eliminada', { companyId, accountId, code, by: uid });
  return { deleted: true };
});
