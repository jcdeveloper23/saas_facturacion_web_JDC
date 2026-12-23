// ─── Correo de la guía de remisión a sus destinatarios ───────────────────────
//
// 2026-12-23. Solo autorizada. Un correo por dirección (los destinatarios de
// una guía pueden ser clientes distintos: no se ven entre ellos), con el RIDE
// y el XML firmado adjuntos. Deja constancia en la guía (emailSent, emailTo,
// emailSentAt, emailError). Si el RIDE falta, lo genera antes.
//
// Callable `sendWaybillEmail({companyId, waybillId})`: el reenvío de Conectate
// (WaybillsService.sendEmail). Como en emitWaybill, una guía que no existe
// responde `failed-precondition`, no `not-found` (Conectate lee `not-found`
// como «función no disponible»).

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { createSmtpTransporter, resolveSender } from '../utils/smtp-helper';
import { EmailAttachment, fetchStorageAttachment } from '../utils/email-attachments';
import { escapeHtml } from '../purchases/settlement/send-settlement-email';
import { requireCompanyRole } from '../utils/callable-auth';
import { WAYBILL_ROLES, waybillRecipientEmails } from './waybill-logic';
import { generateWaybillPdfInternal } from './generate-waybill-pdf';

async function recordResult(ref: admin.firestore.DocumentReference, r: { sent: boolean; to: string; error?: string }) {
  try {
    await ref.update({
      emailSent: r.sent,
      emailTo: r.to,
      emailSentAt: r.sent ? admin.firestore.Timestamp.now() : admin.firestore.FieldValue.delete(),
      emailError: r.error ?? admin.firestore.FieldValue.delete(),
    });
  } catch (err) {
    console.error('[sendWaybillEmail] No se pudo anotar el envío:', err);
  }
}

export async function sendWaybillEmailInternal(waybillId: string, companyId: string): Promise<{ sent: boolean; to: string }> {
  const db = admin.firestore();
  const ref = db.doc(`companies/${companyId}/waybills/${waybillId}`);
  let snap = await ref.get();
  if (!snap.exists) throw new Error(`Guía de remisión no encontrada: ${waybillId}`);
  let w = snap.data() as Record<string, any>;
  if (w['sriStatus'] !== 'authorized') throw new Error('Solo se envía una guía autorizada por el SRI.');

  const recipients = waybillRecipientEmails(w);
  if (!recipients.length) {
    console.log('[sendWaybillEmail] Ningún destinatario tiene correo — no se envía:', waybillId);
    await recordResult(ref, { sent: false, to: '', error: 'Ningún destinatario tiene correo.' });
    return { sent: false, to: '' };
  }

  if (!w['pdfUrl']) {
    await generateWaybillPdfInternal(waybillId, companyId);
    snap = await ref.get();
    w = snap.data() as Record<string, any>;
  }

  const company = (await db.doc(`companies/${companyId}`).get()).data() as Record<string, any> | undefined;
  const sriCfg = (await db.doc(`companies/${companyId}/configuration/sri`).get()).data() as Record<string, any> | undefined;
  const razonSocial: string = sriCfg?.['razonSocial'] ?? company?.['settings']?.['companyName'] ?? 'La empresa';
  const ruc: string = company?.['sri']?.['ruc'] ?? '';
  const fullNumber: string = w['fullNumber'] ?? waybillId;

  const row = (label: string, value: string, shade: boolean) => `
    <tr${shade ? ' style="background:#f8f9fa"' : ''}>
      <td style="padding:8px;border:1px solid #dee2e6;font-weight:bold;width:45%">${label}</td>
      <td style="padding:8px;border:1px solid #dee2e6">${value}</td>
    </tr>`;

  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"></head>
<body style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#333">
  <div style="background:#fff8f0;border-left:4px solid #c47a1a;padding:16px;border-radius:4px;margin-bottom:20px">
    <h2 style="margin:0;color:#c47a1a;font-size:18px">Guía de remisión electrónica autorizada</h2>
    <p style="margin:4px 0 0;color:#6c757d;font-size:13px">${escapeHtml(razonSocial)} — RUC: ${escapeHtml(ruc)}</p>
  </div>
  <p>Le enviamos la <strong>guía de remisión</strong> que ampara el traslado de la mercadería,
     <strong>autorizada por el SRI</strong>. Va adjunta en PDF y XML.</p>
  <table style="width:100%;border-collapse:collapse;margin:16px 0">
    ${row('Número', `<span style="font-family:monospace">${escapeHtml(fullNumber)}</span>`, true)}
    ${row('Autorización SRI', `<span style="font-family:monospace;font-size:11px">${escapeHtml(w['authorizationNumber'])}</span>`, false)}
    ${row('Transportista', escapeHtml(w['razonSocialTransportista']), true)}
    ${row('Placa', escapeHtml(w['placa']), false)}
    ${row('Punto de partida', escapeHtml(w['dirPartida']), true)}
  </table>
  <p style="font-size:12px;color:#6c757d;margin-top:24px;border-top:1px solid #dee2e6;padding-top:12px">
    Correo generado automáticamente por el sistema de facturación electrónica de ${escapeHtml(razonSocial)}.
  </p>
</body></html>`;

  const attachments = (await Promise.all([
    fetchStorageAttachment(w['pdfUrl'], `guia-remision-${fullNumber}.pdf`, 'application/pdf'),
    fetchStorageAttachment(w['xmlUrl'], `guia-remision-${fullNumber}.xml`, 'application/xml'),
  ])).filter((a): a is EmailAttachment => a !== null);

  const transporter = await createSmtpTransporter(companyId);
  const sender = await resolveSender(companyId, { razonSocial, replyTo: company?.['email'] });
  const sentTo: string[] = [];
  const errors: string[] = [];
  for (const to of recipients) {
    try {
      await transporter.sendMail({
        ...sender,
        to,
        subject: `Guía de remisión ${fullNumber} autorizada — ${razonSocial}`,
        html,
        attachments,
      });
      sentTo.push(to);
    } catch (err) {
      errors.push(`${to}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const sent = sentTo.length > 0;
  await recordResult(ref, { sent, to: sentTo.join(', '), error: errors.length ? errors.join(' · ') : undefined });
  if (!sent) throw new Error(`No se pudo enviar el correo: ${errors.join(' · ')}`);
  console.log('[sendWaybillEmail] Enviado:', { waybillId, to: sentTo, failed: errors.length });
  return { sent, to: sentTo.join(', ') };
}

export const sendWaybillEmail = onCall({ timeoutSeconds: 120 }, async (request) => {
  const { waybillId, companyId } = (request.data ?? {}) as { waybillId?: unknown; companyId?: unknown };
  if (typeof waybillId !== 'string' || !waybillId || waybillId.includes('/') || typeof companyId !== 'string' || !companyId) {
    throw new HttpsError('invalid-argument', 'waybillId y companyId son requeridos.');
  }
  requireCompanyRole(request, companyId, [...WAYBILL_ROLES]);

  const snap = await admin.firestore().doc(`companies/${companyId}/waybills/${waybillId}`).get();
  if (!snap.exists) throw new HttpsError('failed-precondition', 'La guía de remisión ya no existe.');
  if (snap.get('sriStatus') !== 'authorized') {
    throw new HttpsError('failed-precondition', 'Solo se envía por correo una guía autorizada por el SRI.');
  }

  try {
    return await sendWaybillEmailInternal(waybillId, companyId);
  } catch (err) {
    console.error('[sendWaybillEmail] Error:', err);
    throw new HttpsError('internal', err instanceof Error ? err.message : 'Error enviando el correo.');
  }
});
