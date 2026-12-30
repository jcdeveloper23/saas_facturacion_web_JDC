import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import {
  AssetProblem, FixedAssetData, buildDepreciationLines, currentMonthKeyInEcuador, depreciationDescription, depreciationPatch,
  mapWithConcurrency, planDepreciation, plannedTotal,
} from './utils/depreciation-logic';
import { requireCompanyRole } from '../utils/callable-auth';

// ─── Vista previa de la depreciación (2026-12-29) ─────────────────────────────
//
// NO escribe nada. Va aparte de runDepreciationForMonth y no como una opción
// suya: una versión de esa callable que no conociera la opción contabilizaría.
//
// Input:  { companyId: string; months: string[] }  // 'YYYY-MM'
// Output: { months: [...en orden], assetsWithProblems }
//
// Los meses se simulan en orden, cada uno sobre el resultado del anterior: la
// última cuota de un activo sale bien aunque se pidan varios meses.

const MAX_MONTHS = 240;

export const previewDepreciation = onCall(async (request) => {
  const data = (request.data ?? {}) as { companyId?: unknown; months?: unknown };
  const companyId = typeof data.companyId === 'string' ? data.companyId.trim() : '';
  if (!companyId) throw new HttpsError('invalid-argument', 'Falta la empresa.');
  requireCompanyRole(request, companyId, ['admin', 'accountant']);

  const raw = Array.isArray(data.months) ? data.months : [];
  const current = currentMonthKeyInEcuador(new Date());
  if (!raw.length || raw.length > MAX_MONTHS
    || raw.some((m) => typeof m !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m))) {
    throw new HttpsError('invalid-argument', `Elige de 1 a ${MAX_MONTHS} meses, como AAAA-MM.`);
  }
  const months = [...new Set(raw as string[])].sort();
  if (months[months.length - 1] > current) {
    throw new HttpsError('invalid-argument', 'No se puede depreciar un mes que todavía no empieza.');
  }

  const col = (name: string) => admin.firestore().collection(`companies/${companyId}/${name}`);
  const [assetsSnap, periodsSnap] = await Promise.all([
    col('fixed_assets').where('isActive', '==', true).get(),
    col('accounting_periods').where('status', '==', 'open').get(),
  ]);
  const openYears = new Set(periodsSnap.docs.map((d) => Number(d.get('year'))));
  const isOpen = (m: string) => openYears.has(Number(m.slice(0, 4)));

  const withEntry = new Set<string>();
  await mapWithConcurrency(months.filter(isOpen), 10, async (m) => {
    const snap = await col('journal_entries').where('type', '==', 'depreciation').where('monthKey', '==', m)
      .where('status', '==', 'posted').limit(1).get();
    if (!snap.empty) withEntry.add(m);
  });

  let assets = assetsSnap.docs.map((d) => ({ id: d.id, asset: d.data() as FixedAssetData }));
  const problems = new Map<string, AssetProblem>();
  const out = months.map((monthKey) => {
    const plan = planDepreciation(assets, monthKey);
    plan.problems.forEach((p) => problems.set(p.assetId, p));
    const open = isOpen(monthKey);
    const complementary = withEntry.has(monthKey);
    if (open) {
      const done = new Map(plan.items.map((i) => [i.id, i.actualDep]));
      assets = assets.map((a) => (done.has(a.id)
        ? { id: a.id, asset: { ...a.asset, ...depreciationPatch(a.asset, monthKey, done.get(a.id)!) } } : a));
    }
    return {
      monthKey,
      total: plannedTotal(plan.items),
      complementary,
      blocked: open ? null : `No hay un ejercicio contable abierto para ${monthKey.slice(0, 4)}.`,
      lines: buildDepreciationLines(plan.items, depreciationDescription(monthKey, complementary)).map((l) => ({
        accountCode: l.accountCode, accountName: l.accountName, debit: l.debit, credit: l.credit, costCenterName: l.costCenterName,
      })),
      items: plan.items.map((i) => ({ assetId: i.id, name: i.asset.name ?? '', amount: i.actualDep })),
    };
  });
  return { months: out, assetsWithProblems: [...problems.values()] };
});
