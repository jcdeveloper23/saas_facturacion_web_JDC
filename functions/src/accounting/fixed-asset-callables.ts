import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { requireCompanyRole } from '../utils/callable-auth';
import { ROLES, entryDoc, fail, openPeriodId, prepareReversal, readCompanyId, readId, text, writeReversal } from './advances/advance-callables';
import { ecuadorDay, ecuadorYearOf, parseEcuadorDate } from './advances/advance-logic';
import {
  DisposalAccount, FixedAssetData, buildDisposalLines, disposalAmounts, disposalProblem, undoDepreciationPatch,
} from './utils/depreciation-logic';

// ─── Activos fijos: deshacer un mes, dar de baja o vender (2026-12-29) ────────
//
// Cada operación va en UNA transacción: el asiento (o su reversa), los activos
// y el contador. Admin y contador de la empresa.

type Db = admin.firestore.Firestore;
const assetPath = (companyId: string, id: string) => `companies/${companyId}/fixed_assets/${id}`;

/**
 * Deshace la depreciación de un mes: revierte sus asientos con la misma fecha
 * (el mes queda en cero) y los activos vuelven a tenerlo pendiente.
 * Entrada: {companyId, monthKey: 'AAAA-MM'}.
 */
export const reverseDepreciation = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  const monthKey = String(data.monthKey ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) throw new HttpsError('invalid-argument', 'El mes va como AAAA-MM.');
  const year = Number(monthKey.slice(0, 4));
  const uid = request.auth?.uid ?? 'system';
  const db: Db = admin.firestore();
  const counterRef = db.doc(`companies/${companyId}/counters/journal_entries`);

  return db.runTransaction(async (tx) => {
    const entries = await tx.get(db.collection(`companies/${companyId}/journal_entries`)
      .where('type', '==', 'depreciation').where('monthKey', '==', monthKey).where('status', '==', 'posted'));
    if (entries.empty) fail(`No hay una depreciación contabilizada de ${monthKey}.`);
    await openPeriodId(tx, db, companyId, year);

    const amounts = new Map<string, number>();
    const preps: Array<NonNullable<Awaited<ReturnType<typeof prepareReversal>>>> = [];
    for (const d of entries.docs) {
      const items = d.get('depreciationItems');
      if (!Array.isArray(items) || !items.length) {
        fail(`El asiento ${d.get('number') ?? ''} no guarda cuánto aportó cada activo: no se puede deshacer desde aquí.`);
      }
      for (const i of items) amounts.set(i.assetId, (amounts.get(i.assetId) ?? 0) + Number(i.amount));
      const prep = await prepareReversal(tx, db, companyId, d.id);
      if (prep) preps.push(prep);
    }
    const assets = await Promise.all([...amounts.keys()].map((id) => tx.get(db.doc(assetPath(companyId, id)))));
    for (const a of assets) {
      if (!a.exists) fail('Uno de los activos de ese mes ya no existe.');
      if (a.get('disposal')) fail(`«${a.get('name')}» ya se dio de baja: deshaz antes la baja.`);
    }
    const counter = await tx.get(counterRef);

    const key = `journal_${year}`;
    let number = (counter.data()?.[key] as number) ?? 0;
    const now = admin.firestore.Timestamp.now();
    for (const prep of preps) {
      writeReversal(tx, db, companyId, ++number, prep, `Se deshizo la depreciación de ${monthKey}`, prep.entryRef.id, uid,
        { date: prep.entry.date.toDate(), type: 'depreciation' });
    }
    tx.set(counterRef, { [key]: number }, { merge: true });
    for (const a of assets) {
      tx.update(a.ref, { ...undoDepreciationPatch(a.data() as FixedAssetData, monthKey, amounts.get(a.id)!), updatedAt: now, updatedBy: uid });
    }
    return { monthKey, entriesReversed: preps.length, assetsRestored: assets.length };
  });
});

/** Las cuentas pedidas, del plan de la empresa: activas y de movimiento. */
async function readAccount(db: Db, companyId: string, code: unknown, label: string): Promise<DisposalAccount> {
  const c = text(code, 40);
  if (!c) throw new HttpsError('invalid-argument', `Elige ${label}.`);
  const snap = await db.collection(`companies/${companyId}/chart_of_accounts`).where('code', '==', c).limit(1).get();
  const d = snap.docs[0];
  if (!d || d.get('allowsMovement') !== true || d.get('isActive') === false) {
    fail(`La cuenta ${c} no está en el plan de cuentas, está inactiva o no admite asientos.`);
  }
  return { code: c, name: String(d.get('name') ?? c) };
}

/**
 * Da de baja o vende un activo. Entrada: {companyId, assetId, kind: 'sale' |
 * 'writeoff', date: 'AAAA-MM-DD', proceeds?, proceedsAccountCode?,
 * resultAccountCode?, expectedBookValue?, notes?}. `proceeds` va sin IVA.
 */
export const disposeFixedAsset = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  const assetId = readId(data, 'assetId', 'el activo');
  const kind = data.kind;
  if (kind !== 'sale' && kind !== 'writeoff') throw new HttpsError('invalid-argument', 'Elige si es una venta o una baja.');
  const date = parseEcuadorDate(data.date);
  if (!date) throw new HttpsError('invalid-argument', 'La fecha va como AAAA-MM-DD.');
  if (ecuadorDay(date) > ecuadorDay(new Date())) throw new HttpsError('invalid-argument', 'La fecha no puede ser futura.');
  const proceeds = kind === 'sale' ? data.proceeds : 0;
  if (typeof proceeds !== 'number' || !Number.isFinite(proceeds) || (kind === 'sale' && !(proceeds >= 0.01))) {
    throw new HttpsError('invalid-argument', 'El valor de la venta tiene que ser mayor que cero.');
  }

  const db: Db = admin.firestore();
  const uid = request.auth?.uid ?? 'system';
  const proceedsAccount = kind === 'sale' ? await readAccount(db, companyId, data.proceedsAccountCode, 'la cuenta del valor recibido') : null;
  const resultAccount = text(data.resultAccountCode, 40)
    ? await readAccount(db, companyId, data.resultAccountCode, 'la cuenta de utilidad o pérdida') : null;

  const year = ecuadorYearOf(date);
  const assetRef = db.doc(assetPath(companyId, assetId));
  const counterRef = db.doc(`companies/${companyId}/counters/journal_entries`);
  const entryRef = db.collection(`companies/${companyId}/journal_entries`).doc();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(assetRef);
    if (!snap.exists) throw new HttpsError('not-found', 'El activo no existe.');
    const asset = snap.data() as FixedAssetData & Record<string, any>;
    const openSnap = await tx.get(db.collection(`companies/${companyId}/accounting_periods`).where('status', '==', 'open'));
    const period = openSnap.docs.find((p) => Number(p.get('year')) === year);
    const counter = await tx.get(counterRef);

    if (asset.disposal) fail('Este activo ya se dio de baja.');
    if (asset.isActive !== true) fail('Este activo está inactivo.');
    if (!period) fail(`No hay un ejercicio contable abierto para ${year}.`);
    const openYears = new Set(openSnap.docs.map((p) => Number(p.get('year'))));
    const problem = disposalProblem(asset, date, (y) => openYears.has(y));
    if (problem) fail(problem);

    const m = disposalAmounts(asset, proceeds);
    if (typeof data.expectedBookValue === 'number' && Math.abs(data.expectedBookValue - m.bookValue) >= 0.005) {
      throw new HttpsError('aborted', 'El valor en libros cambió. Vuelve a abrir el activo y revísalo.');
    }
    if (!asset.assetAccountCode || (m.accumulated > 0 && !asset.accDepreciationAccountCode)) fail('Al activo le faltan cuentas contables.');
    if (m.result !== 0 && !resultAccount) fail(`Elige la cuenta de ${m.result > 0 ? 'utilidad' : 'pérdida'}.`);

    const label = `${kind === 'sale' ? 'Venta' : 'Baja'} de activo fijo: ${asset.name ?? assetId}`;
    const key = `journal_${year}`;
    const number = ((counter.data()?.[key] as number) ?? 0) + 1;
    const now = admin.firestore.Timestamp.now();
    tx.set(counterRef, { [key]: number }, { merge: true });
    tx.set(entryRef, entryDoc({
      number, date, description: label, periodId: period!.id, periodYear: year,
      reference: text(asset.code || asset.name, 120), referenceId: assetId,
      lines: buildDisposalLines(asset, m, proceedsAccount, resultAccount, label),
    }));
    tx.update(assetRef, {
      isActive: false,
      disposal: {
        kind, date: admin.firestore.Timestamp.fromDate(date), proceeds: m.proceeds, bookValue: m.bookValue, result: m.result,
        entryId: entryRef.id, entryNumber: number, notes: text(data.notes, 500), createdBy: uid, createdAt: now,
      },
      updatedAt: now,
      updatedBy: uid,
    });
    return { entryId: entryRef.id, entryNumber: number, result: m.result };
  });
});

/** Deshace una baja o venta: revierte el asiento y el activo vuelve a estar en uso. */
export const reverseFixedAssetDisposal = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requireCompanyRole(request, companyId, ROLES);
  const assetId = readId(data, 'assetId', 'el activo');
  const uid = request.auth?.uid ?? 'system';
  const db: Db = admin.firestore();
  const assetRef = db.doc(assetPath(companyId, assetId));
  const counterRef = db.doc(`companies/${companyId}/counters/journal_entries`);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(assetRef);
    const disposal = snap.data()?.disposal;
    if (!disposal?.entryId) fail('Este activo no está dado de baja.');
    const prep = await prepareReversal(tx, db, companyId, disposal.entryId);
    if (!prep) fail('El asiento de la baja ya no está vigente.');
    const year = Number(prep!.entry.periodYear);
    await openPeriodId(tx, db, companyId, year);
    const counter = await tx.get(counterRef);

    const key = `journal_${year}`;
    const number = ((counter.data()?.[key] as number) ?? 0) + 1;
    tx.set(counterRef, { [key]: number }, { merge: true });
    const reversalId = writeReversal(tx, db, companyId, number, prep!, 'Se deshizo la baja del activo', assetId, uid,
      { date: prep!.entry.date.toDate(), type: 'automatic' });
    tx.update(assetRef, {
      isActive: true,
      disposal: admin.firestore.FieldValue.delete(),
      updatedAt: admin.firestore.Timestamp.now(),
      updatedBy: uid,
    });
    return { reversalId };
  });
});
