import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { requireCompanyRole } from '../utils/callable-auth';

// ─── «Reclasificar» un asiento (2026-12-18) ───────────────────────────────────
//
// Pedido del usuario: desde el Estado de resultados (o el mayor, o el diario)
// abrir cualquier asiento y pasar el valor de una línea a otra cuenta. Los
// asientos automáticos no se editan (salen de su documento), así que se hace
// como en contabilidad: un ASIENTO DE AJUSTE enlazado al original, con la
// misma fecha, que saca el valor de la cuenta vieja y lo pone en la nueva:
//
//   línea al Debe  de A por X  →  Debe B X  / Haber A X
//   línea al Haber de A por X  →  Debe A X  / Haber B X
//
// El original y su documento (factura, compra, comprobante, nómina) NO se
// tocan. El ajuste es 'adjustment': si hace falta deshacerlo, se anula como
// cualquier ajuste. Solo admin y contador, asiento contabilizado y su
// ejercicio abierto.

export interface ReclassChange {
  /** Posición de la línea en el asiento original. */
  index: number;
  toCode: string;
}

export interface ReclassLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  description: string;
  costCenterId: string | null;
  costCenterName: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Lee y limpia los cambios pedidos, o lanza. */
export function readReclassChanges(v: unknown): ReclassChange[] {
  if (!Array.isArray(v) || v.length === 0) throw new HttpsError('invalid-argument', 'Elige al menos una línea.');
  if (v.length > 100) throw new HttpsError('invalid-argument', 'Demasiadas líneas.');
  const seen = new Set<number>();
  return v.map((c) => {
    const index = Number((c as any)?.index);
    const toCode = typeof (c as any)?.toCode === 'string' ? (c as any).toCode.trim() : '';
    if (!Number.isInteger(index) || index < 0) throw new HttpsError('invalid-argument', 'Línea inválida.');
    if (seen.has(index)) throw new HttpsError('invalid-argument', 'Una línea viene dos veces.');
    if (!toCode || toCode.length > 40 || toCode.includes('/')) throw new HttpsError('invalid-argument', 'Elige la cuenta nueva.');
    seen.add(index);
    return { index, toCode };
  });
}

/** Por qué no se puede reclasificar este asiento, o null. */
export function reclassProblem(entry: Record<string, any> | undefined): string | null {
  if (!entry) return 'El asiento no existe.';
  if (entry.status !== 'posted') return 'Solo se reclasifica un asiento contabilizado.';
  if (entry.reversalOf) return 'Es la reversa de otro asiento: reclasifica el original.';
  if (entry.reclassificationOf) return 'Es una reclasificación: anúlala si hace falta deshacerla.';
  return null;
}

/**
 * Las líneas del ajuste. [names]: código → nombre de las cuentas nuevas (ya
 * validadas). Lanza si una línea no existe, no tiene valor o ya va a esa cuenta.
 */
export function buildReclassLines(
  lines: Record<string, any>[],
  changes: ReclassChange[],
  names: Map<string, string>,
  label: string,
): ReclassLine[] {
  const out: ReclassLine[] = [];
  for (const c of changes) {
    const l = lines[c.index];
    if (!l) throw new HttpsError('invalid-argument', `La línea ${c.index + 1} no existe.`);
    const from = { code: String(l.accountCode ?? ''), name: String(l.accountName ?? l.accountCode ?? '') };
    if (from.code === c.toCode) throw new HttpsError('invalid-argument', `La línea ${c.index + 1} ya va a ${c.toCode}.`);
    const to = { code: c.toCode, name: names.get(c.toCode) ?? c.toCode };
    const debit = r2(Number(l.debit ?? 0));
    const credit = r2(Number(l.credit ?? 0));
    const amount = debit > 0 ? debit : credit;
    if (!(amount > 0)) throw new HttpsError('invalid-argument', `La línea ${c.index + 1} no tiene valor.`);
    const cc = { costCenterId: l.costCenterId ?? null, costCenterName: l.costCenterName ?? null };
    const desc = `Reclasificación ${label}: ${from.code} → ${to.code}`.slice(0, 300);
    // Al Debe: entra a la nueva y sale de la vieja. Al Haber: al revés.
    const [deb, cre] = debit > 0 ? [to, from] : [from, to];
    out.push({ accountCode: deb.code, accountName: deb.name, debit: amount, credit: 0, description: desc, ...cc });
    out.push({ accountCode: cre.code, accountName: cre.name, debit: 0, credit: amount, description: desc, ...cc });
  }
  return out;
}

/**
 * Entrada: {companyId, entryId, changes: [{index, toCode}], reason?}.
 * Devuelve {ok: true, entryId, number}.
 */
export const reclassifyJournalEntry = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = typeof data.companyId === 'string' ? data.companyId.trim() : '';
  const entryId = typeof data.entryId === 'string' ? data.entryId.trim() : '';
  if (!companyId || companyId.includes('/')) throw new HttpsError('invalid-argument', 'Falta la empresa.');
  if (!entryId || entryId.includes('/')) throw new HttpsError('invalid-argument', 'Falta el asiento.');
  requireCompanyRole(request, companyId, ['admin', 'accountant']);
  const uid = request.auth?.uid ?? 'system';
  const changes = readReclassChanges(data.changes);
  const reason = String(data.reason ?? '').trim().slice(0, 300);

  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);

  // Las cuentas nuevas: existen, activas y de movimiento.
  const codes = [...new Set(changes.map((c) => c.toCode))];
  const names = new Map<string, string>();
  for (let i = 0; i < codes.length; i += 30) {
    const acc = await company.collection('chart_of_accounts').where('code', 'in', codes.slice(i, i + 30)).get();
    for (const d of acc.docs) {
      const c = d.data();
      if (c.allowsMovement === true && c.isActive !== false) names.set(String(c.code), String(c.name ?? c.code));
    }
  }
  const malas = codes.filter((c) => !names.has(c));
  if (malas.length) throw new HttpsError('failed-precondition', `Cuenta inexistente, inactiva o agrupadora: ${malas.join(', ')}`);

  const originalRef = company.collection('journal_entries').doc(entryId);
  const counterRef = company.collection('counters').doc('journal_entries');
  const newRef = company.collection('journal_entries').doc();

  const number = await db.runTransaction(async (tx) => {
    const snap = await tx.get(originalRef);
    const original = snap.exists ? snap.data() as Record<string, any> : undefined;
    const problem = reclassProblem(original);
    if (problem) throw new HttpsError('failed-precondition', problem);

    const periodId = typeof original!.periodId === 'string' && !original!.periodId.includes('/') ? original!.periodId : '';
    const period = periodId ? await tx.get(company.collection('accounting_periods').doc(periodId)) : null;
    if (!period?.exists || period.get('status') !== 'open') {
      throw new HttpsError('failed-precondition',
        `El ejercicio ${original!.periodYear ?? ''} no está abierto: no se reclasifica.`);
    }
    const counter = await tx.get(counterRef);

    const label = `asiento ${original!.number ?? ''}${original!.reference ? ` (${original!.reference})` : ''}`;
    const lines = buildReclassLines((original!.lines ?? []) as Record<string, any>[], changes, names, label)
      .map((l) => ({ id: crypto.randomUUID(), ...l }));
    const total = r2(lines.reduce((s, l) => s + l.debit, 0));

    const periodYear = Number(original!.periodYear);
    const key = `journal_${periodYear}`;
    const n = ((counter.data()?.[key] as number) ?? 0) + 1;
    const now = admin.firestore.Timestamp.now();
    tx.set(counterRef, { [key]: n }, { merge: true });
    tx.set(newRef, {
      number: n,
      date: original!.date ?? now,
      description: `Reclasificación del ${label}${reason ? ` — ${reason}` : ''}`.slice(0, 600),
      periodId,
      periodYear,
      type: 'adjustment',
      status: 'posted',
      reference: original!.reference ?? `Asiento ${original!.number ?? ''}`,
      referenceId: entryId,
      reclassificationOf: entryId,
      lines,
      accountCodes: [...new Set(lines.map((l) => l.accountCode))],
      totalDebit: total,
      totalCredit: total,
      isBalanced: true,
      createdBy: uid,
      createdAt: now,
      updatedAt: now,
    });
    tx.update(originalRef, {
      reclassifiedByEntryIds: admin.firestore.FieldValue.arrayUnion(newRef.id),
      updatedAt: now,
    });
    return n;
  });

  logger.info('[reclassifyJournalEntry] Reclasificado', { companyId, entryId, nuevo: newRef.id, number });
  return { ok: true, entryId: newRef.id, number };
});
