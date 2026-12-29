import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { logger } from 'firebase-functions/v2';
import { processDepreciationForCompany } from './run-monthly-depreciation';
import { currentMonthKeyInEcuador, depreciationMonthKey } from './utils/depreciation-logic';
import { requireCompanyRole } from '../utils/callable-auth';

// ─── Depreciación Manual (HTTPS Callable) ─────────────────────────────────────
//
// Permite ejecutar la depreciación de un mes específico desde el frontend.
// Usa la misma lógica que runMonthlyDepreciation (processDepreciationForCompany).
//
// Input:  { companyId: string; year: number; month: number; expectedTotal?: number }
//         expectedTotal: el total de la vista previa (previewDepreciation); si cambió, no contabiliza.
// Output: { success: boolean; assetsProcessed: number; entryId?: string; skipped?: boolean; message: string;
//           assetsWithProblems: { assetId, name, problem }[] }

export const runDepreciationForMonth = onCall(async (request) => {
  // Verificar autenticación
  if (!request.auth) {
    throw new HttpsError('unauthenticated', 'No autenticado');
  }

  const { companyId, year, month, expectedTotal } = request.data as {
    companyId?: string;
    year?: number;
    month?: number;
    expectedTotal?: number;
  };

  // Validar inputs
  if (!companyId || typeof companyId !== 'string' || companyId.trim() === '') {
    throw new HttpsError('invalid-argument', 'companyId es requerido y debe ser un string válido');
  }

  if (year === undefined || year === null || typeof year !== 'number' || !Number.isInteger(year)) {
    throw new HttpsError('invalid-argument', 'year es requerido y debe ser un número entero');
  }

  if (month === undefined || month === null || typeof month !== 'number' || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new HttpsError('invalid-argument', 'month es requerido y debe ser un entero entre 1 y 12');
  }

  if (expectedTotal !== undefined && (typeof expectedTotal !== 'number' || !Number.isFinite(expectedTotal))) {
    throw new HttpsError('invalid-argument', 'expectedTotal debe ser un número');
  }

  // El caller debe ser admin o contador de la empresa (super_admin siempre pasa),
  // igual que el resto de callables contables (requireCompanyRole).
  requireCompanyRole(request, companyId, ['admin', 'accountant']);

  const monthKey = depreciationMonthKey(year, month);
  if (monthKey > currentMonthKeyInEcuador(new Date())) {
    throw new HttpsError('invalid-argument', 'No se puede depreciar un mes que todavía no empieza.');
  }

  logger.info('[runDepreciationForMonth] Iniciando depreciación manual:', { companyId, year, month, monthKey });

  try {
    const result = await processDepreciationForCompany(companyId, year, month, monthKey, expectedTotal);

    logger.info('[runDepreciationForMonth] Completado:', { companyId, monthKey, ...result });

    return {
      success:         true,
      assetsProcessed: result.assetsProcessed,
      entryId:         result.entryId,
      skipped:         result.skipped ?? false,
      message:         result.message,
      assetsWithProblems: result.assetsWithProblems ?? []
    };
  } catch (err) {
    if (err instanceof HttpsError) throw err;
    logger.error('[runDepreciationForMonth] Error:', { companyId, monthKey, err });
    throw new HttpsError('internal', 'Error al procesar la depreciación');
  }
});
