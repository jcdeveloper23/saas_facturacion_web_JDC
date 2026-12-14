/**
 * reverse-voided-invoice-collections.js — Reversa el cobro de facturas que se
 * anularon antes del arreglo del 2026-12-14.
 *
 * Al anular una factura cobrada, el servidor solo reversaba el asiento de la
 * venta: el del cobro (Debe caja/banco / Haber CxC) quedaba vivo y seguía
 * sumando en Caja chica. Desde el arreglo, `generateReversalFromInvoice` lo
 * reversa al anular; este script hace lo mismo con las que ya estaban anuladas,
 * con la misma función (`reverseVoidedInvoicePayment`).
 *
 * NO toca las facturas: solo anula el asiento del cobro y crea su reversa.
 * Caja chica oculta el par (se netea a 0); el mayor de Contabilidad los muestra.
 * Se salta las que no están anuladas, las cobradas con recibo de caja o
 * anticipos, y los cobros conciliados o de un ejercicio cerrado.
 *
 * EJECUCIÓN (con tu sesión de gcloud; usa el código compilado de functions):
 *   gcloud auth application-default login
 *   (cd functions && npm run build)
 *   NODE_PATH=functions/node_modules node scripts/reverse-voided-invoice-collections.js \
 *     --company=<cid> --invoices=001-001-000001888,001-002-000002081       # en seco
 *   ... --apply                                                            # escribe
 * Sin --invoices revisa todas las facturas anuladas de la empresa.
 * Es idempotente: un cobro ya reversado se salta.
 */

const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
const PROJECT = process.env.GCLOUD_PROJECT || 'accounting-system-a5c9f';
const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=').slice(1).join('=');
const COMPANY = arg('company');
const NUMBERS = arg('invoices').split(',').map((s) => s.trim()).filter(Boolean);

if (!COMPANY) {
  console.error('Uso: --company=<cid> [--invoices=001-001-000001888,...] [--apply]');
  process.exit(1);
}

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT });
const db = admin.firestore();
const company = db.doc(`companies/${COMPANY}`);
const { directPaymentEntryId, reverseVoidedInvoicePayment } =
  require('../functions/lib/accounting/payments/void-invoice-payment');

const isVoided = (d) => d.isVoid === true || ['void', 'cancelled'].includes(d.status);
const money = (n) => Number(n || 0).toFixed(2);

async function invoices() {
  if (NUMBERS.length === 0) {
    return (await company.collection('invoices').where('isVoid', '==', true).get()).docs;
  }
  const out = [];
  for (const n of NUMBERS) {
    const q = await company.collection('invoices').where('fullNumber', '==', n).get();
    if (q.empty) console.log(`✗ ${n}: no existe.`);
    else if (q.size > 1) console.log(`✗ ${n}: hay ${q.size} facturas con ese número; se salta.`);
    else out.push(q.docs[0]);
  }
  return out;
}

async function main() {
  console.log(`${APPLY ? 'APLICANDO' : 'EN SECO (nada se escribe)'} · empresa ${COMPANY}\n`);
  let count = 0;
  let cents = 0;
  for (const inv of await invoices()) {
    const d = inv.data();
    const n = d.fullNumber || inv.id;
    if (!isVoided(d)) { console.log(`✗ ${n}: no está anulada; se salta.`); continue; }
    const entryId = directPaymentEntryId(d);
    if (!entryId) { if (NUMBERS.length) console.log(`· ${n}: sin cobro directo.`); continue; }
    const e = await company.collection('journal_entries').doc(entryId).get();
    if (!e.exists) { console.log(`✗ ${n}: el asiento ${entryId} no existe.`); continue; }
    if (e.get('status') === 'cancelled' || e.get('reversalEntryId')) { console.log(`· ${n}: el cobro ya está reversado.`); continue; }
    const debit = (e.get('lines') || []).reduce((s, l) => s + Number(l.debit || 0), 0);
    console.log(`✓ ${n} — reversar asiento Nº ${e.get('number')} · $${money(debit)} · ${e.get('description')}`);
    count += 1;
    cents += Math.round(debit * 100);
    if (APPLY) {
      const rev = await reverseVoidedInvoicePayment(COMPANY, inv.id, d);
      console.log(rev ? `    hecho (reversa ${rev}).` : '    no se reversó (conciliado o ejercicio cerrado: mira el mensaje de arriba).');
    }
  }
  console.log(`\n${count} cobro(s), $${money(cents / 100)}: ${APPLY ? 'reversados' : 'se reversarían. Vuelve a correrlo con --apply'}.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
