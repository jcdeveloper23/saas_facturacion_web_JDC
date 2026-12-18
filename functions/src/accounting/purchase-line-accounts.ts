import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { requireCompanyRole } from '../utils/callable-auth';
import { closedPeriodReversalError } from './utils/closed-period';
import { ProductKind } from './utils/purchase-entry';
import { redoPurchaseEntryInternal } from './redo-purchase-entry';

// ─── Cambiar la cuenta de gasto de las líneas de una compra recibida (2026-12-18)
//
// Pedido del usuario: en la compra recibida (o pagada), la «Cuenta de gasto»
// de cada línea se corrige, como al crearla. Las reglas no dejan tocar las
// líneas de una compra recibida desde el cliente, así que va por aquí:
//
//   1. Solo cambian `expenseAccountCode` / `expenseAccountName` de las líneas
//      (también las de inventario, desde el mismo día). Nada más.
//   2. Se rehace el asiento con «Rehacer asiento» (redoPurchaseEntryInternal):
//      el viejo se anula con su reversa y se contabiliza el nuevo.
//   3. Si el asiento no se puede rehacer, las líneas vuelven a como estaban.
//
// Solo admin y contador. Mismos límites que «Rehacer asiento»: no anulada, el
// asiento sin conciliar y su ejercicio no cerrado.

export interface LineAccountChange {
  /** Posición de la línea en `lines`. */
  index: number;
  /** Código de la cuenta; '' = la de la configuración contable. */
  code: string;
}

/** Lee y limpia los cambios pedidos, o lanza. */
export function readLineAccountChanges(v: unknown): LineAccountChange[] {
  if (!Array.isArray(v) || v.length === 0) throw new HttpsError('invalid-argument', 'No hay cuentas que cambiar.');
  if (v.length > 200) throw new HttpsError('invalid-argument', 'Demasiadas líneas.');
  const seen = new Set<number>();
  return v.map((c) => {
    const index = Number((c as any)?.index);
    const code = typeof (c as any)?.code === 'string' ? (c as any).code.trim() : '';
    if (!Number.isInteger(index) || index < 0) throw new HttpsError('invalid-argument', 'Línea inválida.');
    if (seen.has(index)) throw new HttpsError('invalid-argument', 'Una línea viene dos veces.');
    if (code.length > 40 || code.includes('/')) throw new HttpsError('invalid-argument', 'Cuenta inválida.');
    seen.add(index);
    return { index, code };
  });
}

/** Por qué no se pueden cambiar las cuentas de esta compra, o null. */
export function lineAccountsProblem(p: Record<string, any> | undefined): string | null {
  if (!p) return 'La compra no existe.';
  if (p.isVoid === true || p.status === 'cancelled') return 'La compra está anulada.';
  if (!['received', 'paid'].includes(p.status) || p.stockProcessed !== true) return 'La compra todavía no está recibida.';
  return null;
}

/**
 * Las líneas con las cuentas nuevas. Lanza si una línea no existe. [names]: código → nombre de las cuentas pedidas (ya validadas).
 * Devuelve también si algo cambió.
 */
export function applyLineAccounts(
  lines: Record<string, any>[],
  changes: LineAccountChange[],
  products: Map<string, ProductKind>,
  names: Map<string, string>,
): { lines: Record<string, any>[]; changed: boolean } {
  const out = lines.map((l) => ({ ...l }));
  let changed = false;
  for (const c of changes) {
    const line = out[c.index];
    if (!line) throw new HttpsError('invalid-argument', `La línea ${c.index + 1} no existe.`);
    const before = typeof line.expenseAccountCode === 'string' ? line.expenseAccountCode.trim() : '';
    if (before === c.code) continue;
    changed = true;
    if (c.code) {
      line.expenseAccountCode = c.code;
      line.expenseAccountName = names.get(c.code) ?? c.code;
    } else {
      delete line.expenseAccountCode;
      delete line.expenseAccountName;
    }
  }
  return { lines: out, changed };
}

/**
 * Entrada: {companyId, purchaseId, accounts: [{index, code}]}.
 * Devuelve {ok: true, changed, entryId, reversalEntryId}.
 */
export const updatePurchaseLineAccounts = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = typeof data.companyId === 'string' ? data.companyId.trim() : '';
  const purchaseId = typeof data.purchaseId === 'string' ? data.purchaseId.trim() : '';
  if (!companyId || companyId.includes('/')) throw new HttpsError('invalid-argument', 'Falta la empresa.');
  if (!purchaseId || purchaseId.includes('/')) throw new HttpsError('invalid-argument', 'Falta la compra.');
  requireCompanyRole(request, companyId, ['admin', 'accountant']);
  const uid = request.auth?.uid ?? 'system';
  const changes = readLineAccountChanges(data.accounts);

  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);
  const purchaseRef = company.collection('purchases').doc(purchaseId);
  const snap = await purchaseRef.get();
  const purchase = snap.exists ? snap.data() as Record<string, any> : undefined;
  const problem = lineAccountsProblem(purchase);
  if (problem) throw new HttpsError('failed-precondition', problem);
  const oldLines = (purchase!.lines ?? []) as Record<string, any>[];

  // Los artículos, para saber qué línea es de inventario.
  const productIds = [...new Set(oldLines.map((l) => l.productId).filter(Boolean).map(String))]
    .filter((id) => !id.includes('/'));
  const products = new Map<string, ProductKind>();
  if (productIds.length) {
    const snaps = await db.getAll(...productIds.map((id) => company.collection('products').doc(id)));
    for (const p of snaps) if (p.exists) products.set(p.id, p.data() as ProductKind);
  }

  // Las cuentas pedidas: existen, activas y de movimiento.
  const codes = [...new Set(changes.map((c) => c.code).filter(Boolean))];
  const names = new Map<string, string>();
  for (let i = 0; i < codes.length; i += 30) {
    const acc = await company.collection('chart_of_accounts').where('code', 'in', codes.slice(i, i + 30)).get();
    for (const d of acc.docs) {
      const c = d.data();
      if (c.allowsMovement === true && c.isActive !== false) names.set(String(c.code), String(c.name ?? c.code));
    }
  }
  const malas = codes.filter((c) => !names.has(c));
  if (malas.length) {
    throw new HttpsError('failed-precondition', `Cuenta inexistente, inactiva o agrupadora: ${malas.join(', ')}`);
  }

  const { lines, changed } = applyLineAccounts(oldLines, changes, products, names);
  if (!changed) return { ok: true, changed: false, entryId: purchase!.accountingEntryId ?? null, reversalEntryId: null };

  // Antes de escribir: lo que impediría rehacer el asiento.
  const entryId = typeof purchase!.accountingEntryId === 'string' ? purchase!.accountingEntryId : '';
  if (entryId && !entryId.includes('/')) {
    const [entry, reconciled] = await Promise.all([
      company.collection('journal_entries').doc(entryId).get(),
      company.collection('bank_reconciled_entries').doc(entryId).get(),
    ]);
    if (reconciled.exists) {
      throw new HttpsError('failed-precondition', 'El asiento de la compra está conciliado con el banco: no se cambian las cuentas.');
    }
    const periodId = entry.exists ? String(entry.get('periodId') ?? '') : '';
    if (periodId && !periodId.includes('/')) {
      const per = await company.collection('accounting_periods').doc(periodId).get();
      const closed = closedPeriodReversalError(per.exists ? per.data() as any : null, entry.get('periodYear'));
      if (closed) throw new HttpsError('failed-precondition', `El ejercicio ${entry.get('periodYear') ?? ''} está cerrado: no se cambian las cuentas.`);
    }
  }

  const now = admin.firestore.Timestamp.now();
  await purchaseRef.update({ lines, lineAccountsEditedAt: now, lineAccountsEditedBy: uid, updatedAt: now, updatedBy: uid });
  try {
    const r = await redoPurchaseEntryInternal(companyId, purchaseId, uid);
    logger.info('[updatePurchaseLineAccounts] Cuentas cambiadas', { companyId, purchaseId, ...r });
    return { ok: true, ...r };
  } catch (err) {
    // El asiento no se rehízo: las líneas vuelven a como estaban.
    await purchaseRef.update({ lines: oldLines, updatedAt: admin.firestore.Timestamp.now() })
      .catch((e) => logger.error('[updatePurchaseLineAccounts] No se pudieron restaurar las líneas', { purchaseId, e }));
    throw err;
  }
});
