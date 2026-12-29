import { onSchedule } from 'firebase-functions/v2/scheduler';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import {
  FixedAssetData, buildDepreciationLines, depreciationEntryDate, depreciationPatch, mapWithConcurrency,
  missingAccounts, monthlyDepreciationFor, previousMonthInEcuador
} from './utils/depreciation-logic';

// ─── Depreciación Mensual Automática ─────────────────────────────────────────
//
// Trigger: Cloud Scheduler — día 1 de cada mes a las 06:00 hora Ecuador.
// Procesa el mes anterior para evitar trabajar sobre el mes en curso.
//
// Por cada empresa, en UNA transacción (o queda todo, o no queda nada):
//   1. Lee los activos fijos activos y elige los que tienen ese mes pendiente.
//      La repetición se evita activo por activo, no por asiento: así un activo
//      registrado tarde se deprecia con un asiento complementario del mes.
//   2. Calcula la cuota lineal de cada uno
//   3. Consolida líneas por cuenta contable y centro de costo
//   4. Crea el journal_entry con status 'posted', fechado el último día del mes
//      a las 12:00 de Ecuador, con el detalle por activo (`depreciationItems`)
//   5. Actualiza cada activo y el contador de asientos

function round2(n: number): number { return Math.round(n * 100) / 100; }

// ─── Lógica compartida (también usada por runDepreciationForMonth) ─────────────

export interface DepreciationResult {
  assetsProcessed: number;
  entryId?: string;
  skipped?: boolean;
  message: string;
  /** Activos que tocaba depreciar y no se pudo: les faltan cuentas. Siguen pendientes. */
  assetsWithProblems?: Array<{ assetId: string; name: string; problem: string }>;
}

export async function processDepreciationForCompany(
  companyId: string,
  year: number,
  month: number,
  monthKey: string
): Promise<DepreciationResult> {
  const db     = admin.firestore();
  const prefix = `[depreciation][${companyId}][${monthKey}]`;

  const assetsQuery  = db.collection(`companies/${companyId}/fixed_assets`).where('isActive', '==', true);
  const periodQuery  = db.collection(`companies/${companyId}/accounting_periods`)
    .where('year', '==', year).where('status', '==', 'open').limit(1);
  const entriesQuery = db.collection(`companies/${companyId}/journal_entries`)
    .where('type', '==', 'depreciation').where('monthKey', '==', monthKey).limit(1);
  const counterRef   = db.doc(`companies/${companyId}/counters/journal_entries`);
  const entryRef     = db.collection(`companies/${companyId}/journal_entries`).doc();

  const result = await db.runTransaction(async (tx): Promise<DepreciationResult> => {
    // Lecturas. Los activos se leen DENTRO de la transacción: dos ejecuciones a
    // la vez no pueden depreciar el mismo mes dos veces.
    const assetsSnap = await tx.get(assetsQuery);

    const items: Array<{ ref: admin.firestore.DocumentReference; id: string; asset: FixedAssetData; actualDep: number }> = [];
    const problems: NonNullable<DepreciationResult['assetsWithProblems']> = [];
    for (const doc of assetsSnap.docs) {
      const asset = doc.data() as FixedAssetData;
      const actualDep = monthlyDepreciationFor(asset, monthKey);
      if (actualDep <= 0) continue;
      const missing = missingAccounts(asset);
      if (missing.length) {
        problems.push({ assetId: doc.id, name: asset.name ?? '', problem: `Falta la cuenta de ${missing.join(' y de ')}` });
        continue;
      }
      items.push({ ref: doc.ref, id: doc.id, asset, actualDep });
    }
    const withProblems = problems.length ? { assetsWithProblems: problems } : {};

    if (items.length === 0) {
      const message = problems.length ? 'Hay activos sin cuentas contables: complétalas para depreciarlos'
        : 'Sin activos que depreciar';
      return { assetsProcessed: 0, skipped: true, message, ...withProblems };
    }

    const periodsSnap = await tx.get(periodQuery);
    if (periodsSnap.empty) {
      // Se omite la empresa como siempre, pero deja rastro buscable en Cloud Logging
      // (jsonPayload.event = 'depreciation_skipped_no_open_period').
      logger.warn(`${prefix} No hay período contable abierto para el año ${year} — omitiendo empresa.`, {
        event: 'depreciation_skipped_no_open_period',
        companyId, year, month, monthKey,
        assetsPending: items.length
      });
      return { assetsProcessed: 0, skipped: true, message: `Sin período contable abierto para ${year}`, ...withProblems };
    }

    const previousSnap = await tx.get(entriesQuery);
    const counterSnap  = await tx.get(counterRef);

    // Asiento
    const complementary = !previousSnap.empty;
    const description   = `Depreciación mensual ${monthKey}${complementary ? ' (complementaria)' : ''}`;
    const lines         = buildDepreciationLines(items, description);
    const totalDebit    = round2(lines.reduce((s, l) => s + l.debit,  0));
    const totalCredit   = round2(lines.reduce((s, l) => s + l.credit, 0));
    if (Math.abs(totalDebit - totalCredit) >= 0.005) {
      throw new Error(`Asiento de depreciación descuadrado: debe ${totalDebit}, haber ${totalCredit}`);
    }

    const counterKey  = `journal_${year}`;
    const entryNumber = ((counterSnap.data()?.[counterKey] as number) ?? 0) + 1;
    const now         = admin.firestore.Timestamp.now();

    // Escrituras
    tx.set(counterRef, { [counterKey]: entryNumber }, { merge: true });
    tx.set(entryRef, {
      number:      entryNumber,
      // Último día del mes depreciado a las 12:00 de Ecuador (ver depreciationEntryDate):
      // cae en el mismo mes/año que monthKey y periodYear.
      date:        admin.firestore.Timestamp.fromDate(depreciationEntryDate(year, month)),
      description,
      periodId:    periodsSnap.docs[0].id,
      periodYear:  year,
      type:        'depreciation',
      status:      'posted',
      monthKey,
      lines,
      // El libro mayor busca los asientos de una cuenta por este campo.
      accountCodes: [...new Set(lines.map((l) => l.accountCode))],
      // Cuánto aportó cada activo: sin esto no se podría deshacer el mes.
      depreciationItems: items.map((i) => ({ assetId: i.id, name: i.asset.name ?? '', amount: i.actualDep })),
      totalDebit,
      totalCredit,
      isBalanced:  true,
      createdBy:   'system',
      createdAt:   now,
      updatedAt:   now
    });
    for (const { ref, asset, actualDep } of items) {
      tx.update(ref, { ...depreciationPatch(asset, monthKey, actualDep), updatedAt: now });
    }

    return {
      assetsProcessed: items.length,
      entryId:         entryRef.id,
      message:         `Depreciación procesada: ${items.length} activos, asiento ${entryNumber}`,
      ...withProblems
    };
  });

  if (result.assetsWithProblems) {
    logger.warn(`${prefix} Activos sin cuentas contables:`, result.assetsWithProblems);
  }
  return result;
}

// ─── Cloud Function programada ─────────────────────────────────────────────────

// Empresas en paralelo, como máximo estas a la vez. Cada empresa es independiente
// (su propio contador, asientos y activos), así que no hay carreras entre ellas.
const COMPANY_CONCURRENCY = 5;

export const runMonthlyDepreciation = onSchedule(
  { schedule: '0 6 1 * *', timeZone: 'America/Guayaquil', timeoutSeconds: 540 },
  async () => {
    // Mes a procesar = mes anterior en Ecuador (evitar procesar mes en curso)
    const { year: processingYear, month: processingMonth, monthKey } = previousMonthInEcuador(new Date());

    logger.info('[runMonthlyDepreciation] Iniciando depreciación para mes:', monthKey);

    const db = admin.firestore();

    const companiesSnap = await db.collection('companies').get();
    logger.info('[runMonthlyDepreciation] Empresas a procesar:', companiesSnap.docs.length);

    let totalAssetsProcessed = 0;
    let companiesProcessed   = 0;
    let companiesSkipped     = 0;
    let companiesErrored     = 0;

    // Concurrencia acotada (COMPANY_CONCURRENCY) para no saturar Firestore ni pasar el timeout
    await mapWithConcurrency(companiesSnap.docs, COMPANY_CONCURRENCY, async (companyDoc) => {
      const companyId = companyDoc.id;

      try {
        const result = await processDepreciationForCompany(companyId, processingYear, processingMonth, monthKey);

        if (result.skipped) {
          companiesSkipped++;
        } else {
          totalAssetsProcessed += result.assetsProcessed;
          companiesProcessed++;
        }

        logger.info(`[runMonthlyDepreciation][${companyId}]`, result.message);
      } catch (err) {
        // Si falla una empresa, continuar con las demás
        companiesErrored++;
        logger.error(`[runMonthlyDepreciation][${companyId}] Error al procesar empresa:`, err);
      }
    });

    logger.info('[runMonthlyDepreciation] Completado.', {
      monthKey,
      companiesProcessed,
      companiesSkipped,
      companiesErrored,
      totalAssetsProcessed
    });
  }
);
