/**
 * warehouseStockReport (2026-12-29) — las existencias por bodega de todos los
 * artículos que controlan stock, para los reportes «Productos por bodegas»,
 * «Productos ubicación» y «Reposición por rangos» de Conectate.
 *
 * Las existencias viven en `products/{id}/stocks/{bodega}`, sin el id de la
 * empresa: desde el navegador habría que consultar artículo por artículo.
 * Aquí se leen en una sola consulta de grupo, acotada a la empresa por la
 * ruta del documento. Solo lee; no escribe nada.
 *
 * Entrada: { companyId }. Salida: { rows: WarehouseStockRow[], truncated }.
 * Administrador y contador, como reprocessStock.
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { requireCompanyRole } from '../utils/callable-auth';
import { buildWarehouseStockRows, productIdFromStockPath } from './warehouse-stock-rows';

const MAX_PRODUCTS = 5000;
const MAX_STOCKS = 20000;
const PRODUCT_FIELDS = ['sku', 'name', 'familyName', 'saleUnitName', 'isActive', 'averageCost', 'costPrice'];

type Doc = Record<string, unknown>;

export const warehouseStockReport = onCall({ memory: '512MiB', timeoutSeconds: 120 }, async (request) => {
  const { companyId } = (request.data ?? {}) as { companyId?: string };
  if (!companyId || typeof companyId !== 'string' || companyId.includes('/')) {
    throw new HttpsError('invalid-argument', 'companyId es requerido.');
  }
  requireCompanyRole(request, companyId, ['admin', 'accountant']);

  const db = admin.firestore();
  const empresa = db.doc(`companies/${companyId}`);

  const [productSnap, warehouseSnap] = await Promise.all([
    empresa.collection('products').where('trackStock', '==', true).select(...PRODUCT_FIELDS).limit(MAX_PRODUCTS).get(),
    empresa.collection('warehouses').limit(200).get(),
  ]);
  const products = new Map<string, Doc>(productSnap.docs.map(d => [d.id, d.data()]));
  const warehouseNames = new Map<string, string>();
  for (const w of warehouseSnap.docs) {
    const code = String(w.get('code') ?? w.id);
    warehouseNames.set(code, String(w.get('name') ?? code));
  }

  let stocks: Array<{ productId: string; id: string; data: Doc }> = [];
  let truncated = productSnap.size >= MAX_PRODUCTS;
  try {
    // Todas las rutas de la empresa ordenan entre `companies/{cid}` y
    // `companies/{cid}\uf8ff`. Por si otro id empieza igual, se filtra la ruta.
    const snap = await db.collectionGroup('stocks')
      .orderBy(admin.firestore.FieldPath.documentId())
      .startAt(`companies/${companyId}`)
      .endAt(`companies/${companyId}\uf8ff`)
      .limit(MAX_STOCKS)
      .get();
    truncated = truncated || snap.size >= MAX_STOCKS;
    for (const d of snap.docs) {
      const pid = productIdFromStockPath(d.ref.path, companyId);
      if (pid) stocks.push({ productId: pid, id: d.id, data: d.data() });
    }
  } catch (e) {
    // Si la consulta de grupo no se puede (índice), artículo por artículo.
    logger.warn('[warehouseStockReport] consulta de grupo falló; se lee por artículo', { companyId, error: String(e) });
    stocks = [];
    const ids = [...products.keys()];
    for (let i = 0; i < ids.length; i += 50) {
      const tanda = ids.slice(i, i + 50);
      const snaps = await Promise.all(tanda.map(id => empresa.collection(`products/${id}/stocks`).get()));
      snaps.forEach((s, k) => s.docs.forEach(d => stocks.push({ productId: tanda[k], id: d.id, data: d.data() })));
    }
  }

  return { rows: buildWarehouseStockRows(products, stocks, warehouseNames), truncated };
});
