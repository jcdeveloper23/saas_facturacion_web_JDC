/**
 * link-settlement-suppliers.js — Las liquidaciones de compra cuyo proveedor no
 * está en «Clientes y proveedores» (2026-12-04).
 *
 * En «Nueva liquidación» el proveedor se puede escribir a mano en vez de
 * elegirlo de la lista. Entonces `issuePurchaseSettlement` guarda la compra
 * sin `supplierId` y no crea ficha: el proveedor existe en la compra
 * (supplierName / supplierRuc) pero no en `personas`.
 *
 * Este script, por cada liquidación (`issuedByCompany == true`) sin
 * `supplierId` (o con uno que ya no existe):
 *   1. Busca en `personas` una ficha con la misma identificación.
 *      - Si existe y ya es proveedor → solo enlaza la compra.
 *      - Si existe sin el papel de proveedor → le suma `supplier` y su
 *        `supplierData` con el siguiente código.
 *   2. Si no existe → crea la ficha de solo proveedor, con la misma forma que
 *      el formulario de personas de Conecta (`toPersonaCreateMap`).
 *   3. Pone `supplierId` en la compra, para que Cartera, comprobantes de
 *      egreso y anticipos la agrupen con su ficha.
 * Las canceladas se saltan. No toca nada del SRI (número, clave, XML).
 *
 * EJECUCIÓN, sin claves descargadas (con tu sesión de gcloud):
 *   gcloud auth application-default login
 *   NODE_PATH=functions/node_modules node scripts/link-settlement-suppliers.js --company=<cid>           # en seco
 *   NODE_PATH=functions/node_modules node scripts/link-settlement-suppliers.js --company=<cid> --apply   # escribe
 * Sin --company recorre todas las empresas. Con --purchase=C-2026-000052 solo esa compra.
 *
 * Es idempotente: la segunda vez ya no encuentra liquidaciones sin proveedor.
 */

const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
const PROJECT = process.env.GCLOUD_PROJECT || 'accounting-system-a5c9f';
const COMPANY = (process.argv.find((a) => a.startsWith('--company=')) || '').split('=')[1] || '';
// Solo una compra: su número interno (C-2026-000052), el de la liquidación o el id.
const PURCHASE = (process.argv.find((a) => a.startsWith('--purchase=')) || '').split('=')[1] || '';

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT });
const db = admin.firestore();
const { FieldValue } = admin.firestore;

// La liquidación guarda el código SRI; la ficha, el tipo de FacturaEc.
const TIPO_FICHA = { '05': 'CI', '06': 'PASAPORTE' };

const limpio = (v) => String(v ?? '').trim();

/** El mayor código de proveedor + 1, seis dígitos (como `nextCustomerCode`). */
function siguienteCodigo(codigos) {
  let mayor = 0;
  for (const c of codigos) {
    const n = parseInt(limpio(c), 10);
    if (!Number.isNaN(n) && n > mayor) mayor = n;
  }
  return String(mayor + 1).padStart(6, '0');
}

function supplierData(code) {
  return {
    code,
    currency: 'USD',
    paymentTermCode: '',
    vatRegime: 'General',
    irRetentionPct: 0,
    vatRetentionPct: 0,
    paymentDays: 0,
  };
}

async function procesarEmpresa(cid) {
  const empresa = db.collection('companies').doc(cid);
  const personas = empresa.collection('personas');

  const liquidaciones = await empresa.collection('purchases').where('issuedByCompany', '==', true).get();
  const huerfanas = [];
  for (const d of liquidaciones.docs) {
    const p = d.data();
    if (PURCHASE && ![d.id, p.fullNumber, p.supplierInvoiceNumber].includes(PURCHASE)) continue;
    if (p.status === 'cancelled') continue;
    const sid = limpio(p.supplierId);
    if (sid && (await personas.doc(sid).get()).exists) continue;
    huerfanas.push(d);
  }
  if (huerfanas.length === 0) return 0;

  const nombre = (await empresa.get()).get('name') || '';
  console.log(`\n${cid} ${nombre}: ${huerfanas.length} liquidación(es) sin proveedor`);

  // Códigos de proveedor ya usados: se lee una vez y se suma en memoria.
  const proveedores = await personas.where('roles', 'array-contains', 'supplier').get();
  const codigos = proveedores.docs.map((d) => (d.get('supplierData') || {}).code);

  // Una sola ficha por identificación aunque tenga varias liquidaciones.
  const fichaPorId = new Map();

  for (const d of huerfanas) {
    const p = d.data();
    const taxId = limpio(p.supplierRuc);
    const etiqueta = `${p.fullNumber || d.id} (${p.supplierInvoiceNumber || ''}) ${limpio(p.supplierName)} ${taxId}`;
    if (!taxId) {
      console.log(`  ⚠ ${etiqueta}: sin identificación, se salta`);
      continue;
    }

    let personaId = fichaPorId.get(taxId);
    if (!personaId) {
      const existentes = await personas.where('taxId', '==', taxId).limit(5).get();
      const conPapel = existentes.docs.find((x) => (x.get('roles') || []).includes('supplier'));
      const cualquiera = conPapel || existentes.docs[0];

      if (conPapel) {
        personaId = conPapel.id;
        console.log(`  = ${etiqueta}: ya es proveedor como «${conPapel.get('name')}» → se enlaza`);
      } else if (cualquiera) {
        personaId = cualquiera.id;
        const code = siguienteCodigo(codigos);
        codigos.push(code);
        console.log(`  + ${etiqueta}: existe «${cualquiera.get('name')}» sin papel de proveedor → se le suma (código ${code})`);
        if (APPLY) {
          await cualquiera.ref.update({
            roles: FieldValue.arrayUnion('supplier'),
            supplierData: cualquiera.get('supplierData') || supplierData(code),
            isActive: true,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      } else {
        const code = siguienteCodigo(codigos);
        codigos.push(code);
        const name = limpio(p.supplierName);
        const address = limpio(p.supplierAddress);
        const ficha = {
          taxIdType: TIPO_FICHA[limpio(p.supplierTaxIdType)] || 'CI',
          taxId,
          name,
          legalName: name,
          isCompany: false,
          isActive: true,
          email: limpio(p.supplierEmail),
          phone1: '',
          addresses: address
            ? [{ id: 'principal', label: 'Principal', country: 'Ecuador', province: '', city: '', address, isShipping: true, isBilling: true }]
            : [],
          roles: ['supplier'],
          bankAccounts: [],
          supplierData: supplierData(code),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        };
        console.log(`  * ${etiqueta}: no existe → se crea proveedor ${ficha.taxIdType} (código ${code})`);
        if (APPLY) {
          personaId = (await personas.add(ficha)).id;
        } else {
          personaId = `(nueva-${code})`;
        }
      }
      fichaPorId.set(taxId, personaId);
    } else {
      console.log(`  = ${etiqueta}: misma ficha que la anterior`);
    }

    if (APPLY) {
      await d.ref.update({ supplierId: personaId, updatedAt: FieldValue.serverTimestamp() });
    }
  }
  return huerfanas.length;
}

(async () => {
  console.log(APPLY ? 'ESCRIBIENDO.' : 'En seco, no escribe (usa --apply).');
  const ids = COMPANY ? [COMPANY] : (await db.collection('companies').get()).docs.map((d) => d.id);
  let total = 0;
  for (const cid of ids) total += await procesarEmpresa(cid);
  console.log(`\nListo: ${total} liquidación(es) ${APPLY ? 'arregladas' : 'por arreglar'}.`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
