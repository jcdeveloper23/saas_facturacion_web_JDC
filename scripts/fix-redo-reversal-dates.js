/**
 * fix-redo-reversal-dates.js — Pone la reversa de un asiento rehecho en la
 * fecha del asiento original (2026-12-18).
 *
 * Hasta el 2026-12-18, «Rehacer asiento» de una compra (redoPurchaseEntry, y
 * «Guardar cuentas», que lo usa) fechaba la reversa del asiento viejo con el día
 * en que se rehacía. El asiento nuevo va con la fecha de la compra: un estado
 * de resultados de ese mes mostraba el valor en la cuenta vieja y en la nueva.
 * Ahora la reversa lleva la fecha del original; este script corrige las que ya
 * se hicieron.
 *
 * También las reversas de compras anuladas con «Anular compra»
 * (voidReceivedPurchase: «[REVERSA] … — Compra … anulada: …»), que van con la
 * fecha de la anulación: el mes de la compra seguía mostrando su gasto.
 *
 * Solo toca la FECHA de esas reversas cuyo original es del mismo ejercicio, y solo con el ejercicio abierto y la
 * reversa sin conciliar. No cambia importes, cuentas, números ni documentos.
 *
 * EJECUCIÓN (con tu sesión de gcloud):
 *   NODE_PATH=functions/node_modules node scripts/fix-redo-reversal-dates.js --company=<cid>           # en seco
 *   NODE_PATH=functions/node_modules node scripts/fix-redo-reversal-dates.js --company=<cid> --apply   # escribe
 * Es idempotente: una reversa ya en la fecha del original se salta.
 */

const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
const PROJECT = process.env.GCLOUD_PROJECT || 'accounting-system-a5c9f';
const COMPANY = (process.argv.find((a) => a.startsWith('--company=')) || '').split('=')[1] || '';
if (!COMPANY) {
  console.error('Uso: --company=<cid> [--apply]');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT });
const db = admin.firestore();
const company = db.doc(`companies/${COMPANY}`);

const day = (ts) => (ts && ts.toDate ? ts.toDate().toISOString().slice(0, 10) : '—');

async function main() {
  console.log(`${APPLY ? 'APLICANDO' : 'EN SECO (nada se escribe)'} · empresa ${COMPANY}\n`);
  const snap = await company.collection('journal_entries').where('type', '==', 'adjustment').get();
  const periods = new Map();
  let count = 0;

  for (const rev of snap.docs) {
    const r = rev.data();
    const desc = String(r.description || '');
    const isRedo = desc.includes('Asiento rehecho de la compra');
    const isVoidedPurchase = / — Compra \S+ anulada: /.test(desc);
    if (!r.reversalOf || (!isRedo && !isVoidedPurchase)) continue;
    if (r.status !== 'posted') continue;
    const orig = await company.collection('journal_entries').doc(String(r.reversalOf)).get();
    if (!orig.exists) { console.log(`✗ Nº ${r.number}: su original ya no existe.`); continue; }
    const o = orig.data();
    if (!o.date || day(o.date) === day(r.date)) continue;
    if (String(o.periodId) !== String(r.periodId)) { console.log(`✗ Nº ${r.number}: el original es de otro ejercicio; se salta.`); continue; }
    if (!periods.has(r.periodId)) {
      const p = await company.collection('accounting_periods').doc(String(r.periodId)).get();
      periods.set(r.periodId, p.exists ? p.get('status') : '');
    }
    if (periods.get(r.periodId) !== 'open') { console.log(`✗ Nº ${r.number}: el ejercicio no está abierto; se salta.`); continue; }
    if ((await company.collection('bank_reconciled_entries').doc(rev.id).get()).exists) {
      console.log(`✗ Nº ${r.number}: conciliado con el banco; se salta.`);
      continue;
    }

    console.log(`✓ Reversa Nº ${r.number} (de Nº ${o.number}): ${day(r.date)} → ${day(o.date)} · ${r.reference || ''} · ${isRedo ? 'rehecho' : 'compra anulada'}`);
    count += 1;
    if (APPLY) {
      await rev.ref.update({ date: o.date, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
      console.log('    hecho.');
    }
  }
  console.log(`\n${count} reversa(s) ${APPLY ? 'corregidas' : 'se corregirían. Vuelve a correrlo con --apply'}.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
