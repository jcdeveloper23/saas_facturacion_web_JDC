/**
 * revoke-seller-stock.js — El vendedor ya no mueve inventario por defecto
 * (2026-12-23).
 *
 * Desde hoy solo el administrador mueve inventario (ingresos, bajas, tomas
 * físicas, traspasos, ubicaciones, recálculos), salvo que en «Perfiles y roles»
 * se le dé `stock.create`, `stock.edit` o `stock.delete` a otro rol. La matriz
 * por defecto (web, Conectate y firestore.rules) y la siembra de `setupCompany`
 * ya no le dan inventario al vendedor. Pero las empresas que ya existen guardan
 * su copia en `companies/{cid}/roles/seller`, que MANDA sobre la matriz: este
 * script le quita `stock.create`, `stock.edit` y `stock.delete`. Deja
 * `stock.view`.
 *
 * Ojo: si el administrador de una empresa le dio inventario al vendedor a
 * propósito, también se lo quita. En seco se listan las empresas cuyo rol fue
 * editado después de crearse (`updatedAt`): revísalas y, para dejarlas como
 * están, pásalas con --skip=cid1,cid2.
 *
 * EJECUCIÓN, sin claves descargadas (con tu sesión de gcloud):
 *   gcloud auth application-default login
 *   NODE_PATH=functions/node_modules node scripts/revoke-seller-stock.js                     # en seco
 *   NODE_PATH=functions/node_modules node scripts/revoke-seller-stock.js --apply             # escribe
 *   NODE_PATH=functions/node_modules node scripts/revoke-seller-stock.js --apply --skip=c1,c2
 *
 * Es idempotente. Va DESPUÉS de desplegar las reglas y las webs.
 */

const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
const SKIP = new Set(
  (process.argv.find((a) => a.startsWith('--skip=')) || '--skip=').slice('--skip='.length).split(',').filter(Boolean),
);
const PROJECT = process.env.GCLOUD_PROJECT || 'accounting-system-a5c9f';
const QUITAR = ['stock.create', 'stock.edit', 'stock.delete'];

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT });
const db = admin.firestore();

(async () => {
  const empresas = await db.collection('companies').get();
  console.log(`${empresas.size} empresas. ${APPLY ? 'ESCRIBIENDO' : 'En seco, no escribe.'}`);
  let cambian = 0;
  for (const c of empresas.docs) {
    const nombre = c.get('name') || c.get('razonSocial') || '';
    if (SKIP.has(c.id)) {
      console.log(`  ${c.id} ${nombre}: omitida (--skip)`);
      continue;
    }
    const ref = c.ref.collection('roles').doc('seller');
    const rol = await ref.get();
    if (!rol.exists) {
      console.log(`  ${c.id} ${nombre}: sin roles/seller (usa la matriz), nada que hacer`);
      continue;
    }
    const permisos = rol.get('permissions') || [];
    const sobran = QUITAR.filter((p) => permisos.includes(p));
    if (sobran.length === 0) {
      console.log(`  ${c.id} ${nombre}: ya no los tiene`);
      continue;
    }
    cambian += 1;
    const editado = rol.get('updatedAt') ? '  ⚠ rol editado a mano: revisa si fue a propósito' : '';
    console.log(`  ${c.id} ${nombre}: − ${sobran.join(', ')}${editado}`);
    if (APPLY) {
      await ref.update({
        permissions: admin.firestore.FieldValue.arrayRemove(...sobran),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    }
  }
  console.log(`${cambian} roles de vendedor ${APPLY ? 'actualizados' : 'por actualizar'}.`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
