// ─── onWaybillEmit: XML → firma → SRI → RIDE → correo de la guía (codDoc 06) ─
//
// 2026-12-23. Copia de `onDebitNoteEmit`. Se dispara con cada escritura de
// `companies/{cid}/waybills/{id}` y actúa en dos casos:
//
//  1. Emitida y sin `sriStatus`: la emisión nueva (`emitWaybill`) y el
//     reintento («Reenviar al SRI» de Conectate borra sriStatus y sriError).
//     Se reclama en una transacción (`claimSriProcessing`) para no mandarla
//     dos veces.
//  2. Autorizada sin RIDE: tras el envío o cuando `checkSriStatus` la
//     autoriza después. Se reclama con `rideStartedAt` y se hacen el RIDE y el
//     correo a los destinatarios (no críticos).
//
// Sin asiento contable y sin stock: la guía solo ampara el traslado.
// Los borradores no hacen nada.

import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import * as admin from 'firebase-admin';
import { getStorage } from 'firebase-admin/storage';
import { claimSriProcessing } from '../utils/sri-claim';
import { readCertificatePassword } from '../utils/cert-password';
import { signXmlContent } from '../utils/sign-xml-helper';
import { sendToSriInternal } from '../invoices/send-to-sri';
import { isElectronicInvoicingEnabled, SRI_NOT_REQUIRED } from '../utils/electronic-invoicing';
import { generateWaybillXmlInternal } from './generate-waybill-xml';
import { generateWaybillPdfInternal } from './generate-waybill-pdf';
import { sendWaybillEmailInternal } from './send-waybill-email';
import {
  isWaybillAuthorizedWithoutRide,
  isWaybillReadyToEmit,
  usagePeriod,
  waybillProblem,
} from './waybill-logic';

async function signWaybillXml(waybillId: string, companyId: string): Promise<void> {
  const db = admin.firestore();
  const bucket = getStorage().bucket();

  let xmlBuffer: Buffer;
  try {
    [xmlBuffer] = await bucket.file(`companies/${companyId}/xml/gr-${waybillId}.xml`).download();
  } catch {
    throw new Error('XML de la guía de remisión no encontrado en Storage.');
  }
  let certBuffer: Buffer;
  try {
    [certBuffer] = await bucket.file(`companies/${companyId}/certificates/signing.p12`).download();
  } catch {
    throw new Error('Certificado .p12 no encontrado en Storage.');
  }
  const companySnap = await db.doc(`companies/${companyId}`).get();
  const legacy: string | undefined = (companySnap.data() as any)?.['sri']?.['certificatePassword'];
  const certPassword = await readCertificatePassword(companyId, legacy);
  if (!certPassword) console.warn('[onWaybillEmit] Sin contraseña de certificado — se intenta con vacía.');

  const signedXml = signXmlContent(xmlBuffer.toString('utf8'), certBuffer, certPassword);
  const signedPath = `companies/${companyId}/xml/gr-${waybillId}-signed.xml`;
  const signedFile = bucket.file(signedPath);
  await signedFile.save(Buffer.from(signedXml, 'utf8'), { metadata: { contentType: 'application/xml' } });
  await signedFile.makePublic(); // como el resto de comprobantes (decisión D4, abierta)
  await db.doc(`companies/${companyId}/waybills/${waybillId}`).update({
    xmlUrl: `https://storage.googleapis.com/${bucket.name}/${signedPath}`,
    sriStatus: 'signed',
    updatedAt: admin.firestore.Timestamp.now(),
  });
}

/** Cuenta la guía en el uso del mes (no bloquea): remissionsEmitted y el total. */
async function countUsage(db: admin.firestore.Firestore, companyId: string): Promise<void> {
  const d = new Date();
  const period = usagePeriod(d);
  const ref = db.doc(`companies/${companyId}/usage/${period}`);
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const cur = snap.exists ? snap.data()! : {};
    tx.set(ref, {
      remissionsEmitted: ((cur['remissionsEmitted'] as number) ?? 0) + 1,
      totalSriDocsEmitted: ((cur['totalSriDocsEmitted'] as number) ?? 0) + 1,
      updatedAt: admin.firestore.Timestamp.now(),
      ...(snap.exists ? {} : {
        period, year: d.getFullYear(), month: d.getMonth() + 1, createdAt: admin.firestore.Timestamp.now(),
      }),
    }, { merge: true });
  });
}

/** RIDE y correo una sola vez: se reclama con rideStartedAt en una transacción. */
async function afterAuthorization(db: admin.firestore.Firestore, path: string, waybillId: string, companyId: string) {
  const ref = db.doc(path);
  const won = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists || !isWaybillAuthorizedWithoutRide(snap.data() as Record<string, any>)) return false;
    tx.update(ref, { rideStartedAt: admin.firestore.Timestamp.now() });
    return true;
  });
  if (!won) return;
  // Se espera: una promesa suelta muere cuando la function termina.
  try {
    await generateWaybillPdfInternal(waybillId, companyId);
  } catch (err) {
    console.error('[onWaybillEmit] RIDE (no crítico):', err);
    try {
      await ref.update({ pdfError: err instanceof Error ? err.message : 'Error generando el RIDE' });
    } catch { /* nada más que hacer */ }
    return;
  }
  try {
    await sendWaybillEmailInternal(waybillId, companyId);
  } catch (err) {
    console.warn('[onWaybillEmit] Correo (no crítico):', err);
  }
}

export const onWaybillEmit = onDocumentWritten(
  { document: 'companies/{companyId}/waybills/{waybillId}', timeoutSeconds: 300 },
  async (event) => {
    if (!event.data?.after.exists) return;
    const after = event.data.after.data() as Record<string, any>;
    const { companyId, waybillId } = event.params;
    const db = admin.firestore();
    const path = `companies/${companyId}/waybills/${waybillId}`;

    // ── Autorizada (por el envío o por checkSriStatus) → RIDE y correo ────────
    if (isWaybillAuthorizedWithoutRide(after)) {
      await afterAuthorization(db, path, waybillId, companyId);
      return;
    }

    // ── Emitida y sin estado del SRI: emisión nueva o reintento ──────────────
    if (!isWaybillReadyToEmit(after)) return;
    const before = event.data.before.exists ? (event.data.before.data() as Record<string, any>) : undefined;
    const retry = before?.['status'] === 'issued';
    console.log('[onWaybillEmit]', retry ? 'Reintento:' : 'Emisión:', { companyId, waybillId });

    try {
      if (!(await claimSriProcessing(db, path, isWaybillReadyToEmit))) {
        console.log('[onWaybillEmit] Ya la procesa otra ejecución — se omite.');
        return;
      }
    } catch (err) {
      console.error('[onWaybillEmit] Error marcando pending:', err);
      return;
    }

    // El uso del mes cuenta la emisión, no cada reintento.
    if (!retry) {
      try {
        await countUsage(db, companyId);
      } catch (e) {
        console.error('[onWaybillEmit] Error en el contador de uso:', e);
      }
    }

    // Defensa: emitWaybill ya validó, pero el documento pudo cambiar después.
    const problem = waybillProblem(after);
    if (problem) {
      await db.doc(path).update({
        sriStatus: 'invalid_data', sriError: problem, updatedAt: admin.firestore.Timestamp.now(),
      });
      return;
    }

    // ── Plan sin facturación electrónica: sin SRI, solo el RIDE ──────────────
    const companySnap = await db.doc(`companies/${companyId}`).get();
    if (!isElectronicInvoicingEnabled(companySnap.data())) {
      console.log('[onWaybillEmit] Plan sin facturación electrónica — modo sin SRI.');
      await db.doc(path).update({ sriStatus: SRI_NOT_REQUIRED, updatedAt: admin.firestore.Timestamp.now() });
      try {
        await generateWaybillPdfInternal(waybillId, companyId);
      } catch (err) {
        console.warn('[onWaybillEmit] RIDE sin SRI (no crítico):', err);
      }
      // Sin correo: sendWaybillEmailInternal exige una guía autorizada.
      return;
    }

    try {
      await generateWaybillXmlInternal(waybillId, companyId);
      await signWaybillXml(waybillId, companyId);
      const result = await sendToSriInternal(waybillId, companyId, 'waybill');
      console.log('[onWaybillEmit] sriStatus:', result.sriStatus);
      // Autorizada: la escritura del SRI vuelve a disparar este trigger, que
      // entra por isWaybillAuthorizedWithoutRide (RIDE y correo).
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error inesperado';
      console.error('[onWaybillEmit] Error en el pipeline:', err);
      try {
        await db.doc(path).update({ sriStatus: 'rejected', sriError: msg, updatedAt: admin.firestore.Timestamp.now() });
      } catch { /* nada más que hacer */ }
    }
  },
);
