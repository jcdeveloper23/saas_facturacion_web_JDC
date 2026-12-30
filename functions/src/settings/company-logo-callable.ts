import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { loadCompanyLogo } from '../utils/company-logo';

/**
 * El logo de la empresa en base64, para la vista previa del RIDE en Conectate
 * (2026-12-30). El navegador no puede descargarlo de Storage (el bucket no
 * tiene CORS para ese origen); aquí se lee igual que para el RIDE de verdad.
 * `logo: null` si no hay, está apagado en los comprobantes o no es PNG ni JPG.
 */
export const getCompanyLogo = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Debe estar autenticado.');

  const companyId = (request.data as { companyId?: unknown } | null)?.companyId;
  if (typeof companyId !== 'string' || !companyId || companyId.includes('/')) {
    throw new HttpsError('invalid-argument', 'companyId es requerido.');
  }
  const { role, companyId: callerCompanyId } = request.auth.token;
  if (role !== 'super_admin' && callerCompanyId !== companyId) {
    throw new HttpsError('permission-denied', 'No tiene permisos para esta empresa.');
  }

  const logo = await loadCompanyLogo(companyId, null, 'get-company-logo');
  return { logo: logo ? logo.toString('base64') : null };
});
