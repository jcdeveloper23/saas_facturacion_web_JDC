// ─── RIDE de la guía de remisión (codDoc 06) ─────────────────────────────────
//
// 2026-12-23. Mismo estilo que el RIDE de la liquidación de compra.
// `buildWaybillPdf` es puro (recibe todo resuelto) para probarlo sin
// Firestore; el «Internal» lee la guía, lo arma, lo sube a `pdf/gr-{id}.pdf`
// y guarda `pdfUrl`. Sin precios ni impuestos: la guía no los lleva.

import * as admin from 'firebase-admin';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import { getStorage } from 'firebase-admin/storage';
import { drawLogo, loadCompanyLogo } from '../utils/company-logo';
import { contributorTypeLabel } from '../utils/contributor-type';
import { rimpeLegend } from '../utils/tax-regime';
import { resolveEstablishmentAddress } from '../utils/establishments';
import { WaybillXmlRecipient } from '../utils/sri-waybill-xml';
import { toDate } from './waybill-logic';
import { waybillRecipientsForXml } from './generate-waybill-xml';

export interface WaybillPdfData {
  fullNumber: string;
  date: Date;
  accessKey?: string;
  authorizationNumber?: string;
  authorizedAt?: Date;
  ambiente: 'PRUEBAS' | 'PRODUCCIÓN';
  dirPartida: string;
  carrierName: string;
  carrierIdType: string;
  carrierId: string;
  placa: string;
  fechaIniTransporte: Date;
  fechaFinTransporte: Date;
  recipients: WaybillXmlRecipient[];
  additionalInfo?: Array<{ nombre: string; valor: string }>;
}

export interface WaybillIssuerPdf {
  razonSocial: string;
  nombreComercial?: string;
  ruc: string;
  direccionMatriz: string;
  direccionEstablecimiento?: string;
  telefono?: string;
  obligadoContabilidad?: string;
  contribuyenteEspecial?: string;
  tipoContribuyente?: string;
  /** Leyenda RIMPE; vacía en el régimen general. */
  leyendaRimpe?: string;
}

const ID_TYPE_LABELS: Record<string, string> = { '04': 'RUC', '05': 'Cédula', '06': 'Pasaporte', '08': 'Id. exterior' };
const fmtQty = (n: number) => String(Math.round((Number(n) || 0) * 1e6) / 1e6);

function fmtDate(d: Date | undefined): string {
  if (!d) return '';
  return d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Guayaquil' });
}

function fmtDatetime(d: Date): string {
  return d.toLocaleString('es-EC', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false, timeZone: 'America/Guayaquil',
  });
}

export function buildWaybillPdf(opts: {
  data: WaybillPdfData;
  issuer: WaybillIssuerPdf;
  qrBuffer?: Buffer | null;
  logoBuffer?: Buffer | null;
}): Promise<Buffer> {
  const { data, issuer, qrBuffer, logoBuffer } = opts;

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: {
      Title: `Guía de remisión ${data.fullNumber}`, Author: issuer.razonSocial,
    } });
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const PW = doc.page.width - 80;
    const LEFT = 40;
    const GRAY = '#555555';
    const DARK = '#111111';
    const ACCENT = '#c47a1a';
    const LGRAY = '#cccccc';
    const BOTTOM = doc.page.height - 60;
    const hr = (y: number, lw = 1) => {
      doc.moveTo(LEFT, y).lineTo(LEFT + PW, y).strokeColor(LGRAY).lineWidth(lw).stroke();
    };
    const center = (text: string) => doc.text(text, LEFT, doc.y, { width: PW, align: 'center' });
    const line = (label: string, value: string | undefined) => {
      if (!value) return;
      if (doc.y > BOTTOM) doc.addPage();
      doc.font('Helvetica-Bold').fillColor(DARK).fontSize(8).text(`${label}: `, LEFT, doc.y, { continued: true, width: PW })
        .font('Helvetica').text(value);
      doc.moveDown(0.15);
    };

    // ── Emisor ────────────────────────────────────────────────────────────────
    const LOGO_W = 200;
    const logoH = drawLogo(doc, logoBuffer, LEFT + (PW - LOGO_W) / 2, 40, LOGO_W, 60, 'center');
    const headerTop = logoH > 0 ? 40 + logoH + 6 : 40;
    doc.fontSize(15).fillColor(ACCENT).font('Helvetica-Bold')
      .text(issuer.razonSocial.toUpperCase(), LEFT, headerTop, { width: PW, align: 'center' });
    if (issuer.nombreComercial) { doc.moveDown(0.2).fontSize(10).fillColor(GRAY).font('Helvetica'); center(issuer.nombreComercial); }
    doc.moveDown(0.3).fontSize(8).fillColor(GRAY).font('Helvetica');
    center(`RUC: ${issuer.ruc}`);
    doc.moveDown(0.2); center(`Dirección matriz: ${issuer.direccionMatriz}`);
    if (issuer.direccionEstablecimiento && issuer.direccionEstablecimiento !== issuer.direccionMatriz) {
      doc.moveDown(0.2); center(`Dirección establecimiento: ${issuer.direccionEstablecimiento}`);
    }
    if (issuer.telefono) { doc.moveDown(0.2); center(`Tel: ${issuer.telefono}`); }
    if (issuer.contribuyenteEspecial) { doc.moveDown(0.2); center(`Contribuyente especial Nro.: ${issuer.contribuyenteEspecial}`); }
    if (issuer.obligadoContabilidad) { doc.moveDown(0.2); center(`Obligado a llevar contabilidad: ${issuer.obligadoContabilidad}`); }
    if (issuer.tipoContribuyente) { doc.moveDown(0.2); center(`Tipo de contribuyente: ${issuer.tipoContribuyente}`); }
    if (issuer.leyendaRimpe) { doc.moveDown(0.2); center(issuer.leyendaRimpe); }

    doc.moveDown(0.8).fontSize(12).fillColor(DARK).font('Helvetica-Bold');
    center('GUÍA DE REMISIÓN');
    doc.moveDown(0.3).fontSize(10).font('Helvetica'); center(`No. ${data.fullNumber}`);
    doc.moveDown(0.25); center(`Fecha de emisión: ${fmtDate(data.date)}`);
    doc.moveDown(0.25).fontSize(8).fillColor(GRAY); center(`Ambiente: ${data.ambiente} · Emisión: NORMAL`);
    hr(doc.y + 6); doc.y = doc.y + 14;

    // ── Autorización y clave ─────────────────────────────────────────────────
    if (data.authorizationNumber) {
      doc.fontSize(8).fillColor(GRAY).font('Helvetica-Bold').text('NÚMERO DE AUTORIZACIÓN SRI:', LEFT, doc.y);
      doc.moveDown(0.2).font('Helvetica').fillColor(DARK).text(data.authorizationNumber, LEFT, doc.y, { width: PW });
      if (data.authorizedAt) {
        doc.moveDown(0.2).fillColor(GRAY).font('Helvetica-Bold').text('FECHA/HORA AUTORIZACIÓN:', LEFT, doc.y);
        doc.moveDown(0.2).font('Helvetica').fillColor(DARK).text(fmtDatetime(data.authorizedAt), LEFT, doc.y);
      }
      doc.moveDown(0.5);
    }
    if (data.accessKey) {
      doc.fontSize(8).fillColor(GRAY).font('Helvetica-Bold').text('CLAVE DE ACCESO:', LEFT, doc.y);
      doc.moveDown(0.2).font('Courier').fillColor(DARK).fontSize(7).text(data.accessKey, LEFT, doc.y, { width: PW - 80 });
      if (qrBuffer) doc.image(qrBuffer, LEFT + PW - 72, doc.y - 12, { width: 70, height: 70 });
      doc.moveDown(0.5);
    }
    hr(doc.y + 2, 0.5); doc.y = doc.y + 10;

    // ── Transporte ───────────────────────────────────────────────────────────
    doc.fontSize(8).fillColor(GRAY).font('Helvetica-Bold').text('TRANSPORTE', LEFT, doc.y);
    doc.moveDown(0.3);
    line('Punto de partida', data.dirPartida);
    line('Transportista', data.carrierName);
    line(ID_TYPE_LABELS[data.carrierIdType] ?? 'Identificación', data.carrierId);
    line('Placa', data.placa);
    line('Inicio del transporte', fmtDate(data.fechaIniTransporte));
    line('Fin del transporte', fmtDate(data.fechaFinTransporte));
    doc.moveDown(0.3); hr(doc.y, 0.5); doc.y = doc.y + 8;

    // ── Destinatarios, cada uno con sus artículos ────────────────────────────
    const COL = { qty: PW * 0.12, desc: PW * 0.52, code: PW * 0.18, extra: PW * 0.18 };
    const header = (y: number) => {
      doc.rect(LEFT, y, PW, 14).fill('#fbefdf');
      doc.fillColor(DARK).font('Helvetica-Bold').fontSize(7);
      let x = LEFT + 2;
      const cells: Array<[string, number, 'left' | 'right']> = [
        ['Cantidad', COL.qty, 'right'], ['Descripción', COL.desc, 'left'],
        ['Código principal', COL.code, 'left'], ['Código auxiliar', COL.extra, 'left'],
      ];
      for (const [t, w, align] of cells) { doc.text(t, x, y + 3, { width: w - 4, lineBreak: false, align }); x += w; }
      doc.y = y + 16;
    };

    data.recipients.forEach((r, idx) => {
      if (doc.y > BOTTOM - 80) doc.addPage();
      doc.fontSize(8).fillColor(ACCENT).font('Helvetica-Bold')
        .text(`DESTINATARIO ${data.recipients.length > 1 ? idx + 1 : ''}`.trim(), LEFT, doc.y);
      doc.moveDown(0.3);
      line('Razón social', r.razonSocial);
      line('Identificación', r.identificacion);
      line('Destino', r.direccion);
      line('Motivo del traslado', r.motivoTraslado);
      line('Ruta', r.ruta);
      line('Establecimiento de destino', r.codEstabDestino);
      line('Documento aduanero', r.docAduaneroUnico);
      if (r.sustento) {
        line('Comprobante de venta', `Factura ${r.sustento.numero} del ${fmtDate(r.sustento.fecha)}`);
        line('Autorización del comprobante', r.sustento.autorizacion);
      }
      doc.moveDown(0.3);
      header(doc.y);
      doc.font('Helvetica').fontSize(7).fillColor(DARK);
      let even = false;
      for (const it of r.items) {
        const descH = doc.heightOfString(it.descripcion, { width: COL.desc - 4 });
        const rowH = Math.max(14, descH + 6);
        if (doc.y + rowH > BOTTOM) { doc.addPage(); header(40); doc.font('Helvetica').fontSize(7).fillColor(DARK); }
        const y = doc.y;
        if (even) { doc.rect(LEFT, y, PW, rowH).fill('#fdf8f1'); doc.fillColor(DARK); }
        even = !even;
        let x = LEFT + 2;
        doc.text(fmtQty(it.cantidad), x, y + 3, { width: COL.qty - 4, lineBreak: false, align: 'right' }); x += COL.qty;
        doc.text(it.descripcion, x, y + 3, { width: COL.desc - 4 }); x += COL.desc;
        doc.text(it.codigoInterno ?? '', x, y + 3, { width: COL.code - 4, lineBreak: false }); x += COL.code;
        doc.text(it.codigoAdicional ?? '', x, y + 3, { width: COL.extra - 4, lineBreak: false });
        doc.y = y + rowH;
      }
      hr(doc.y, 0.5); doc.moveDown(0.8);
    });

    // ── Información adicional ────────────────────────────────────────────────
    const info = (data.additionalInfo ?? []).filter((f) => f.nombre && f.valor);
    if (info.length) {
      if (doc.y > BOTTOM - 40) doc.addPage();
      doc.fontSize(8).fillColor(GRAY).font('Helvetica-Bold').text('INFORMACIÓN ADICIONAL', LEFT, doc.y);
      doc.moveDown(0.3);
      for (const f of info) line(f.nombre, f.valor);
    }

    doc.moveDown(1.2); hr(doc.y); doc.moveDown(0.4);
    doc.fontSize(9).fillColor(ACCENT).font('Helvetica-Bold');
    center(data.authorizationNumber ? 'DOCUMENTO AUTORIZADO POR EL SRI' : 'DOCUMENTO SIN AUTORIZACIÓN DEL SRI');
    doc.end();
  });
}

export async function generateWaybillPdfInternal(waybillId: string, companyId: string): Promise<{ pdfUrl: string }> {
  const db = admin.firestore();
  const ref = db.doc(`companies/${companyId}/waybills/${waybillId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new Error(`Guía de remisión no encontrada: ${waybillId}`);
  const w = snap.data() as Record<string, any>;
  if (w['status'] !== 'issued') throw new Error('La guía no está emitida.');

  const companyData = (await db.doc(`companies/${companyId}`).get()).data() as Record<string, any>;
  const sriCfg = ((await db.doc(`companies/${companyId}/configuration/sri`).get()).data() ?? {}) as Record<string, any>;
  const sri = companyData?.['sri'] ?? {};
  const dirEstablecimiento = await resolveEstablishmentAddress(
    db, companyId, String(w['seriesEstablishment'] ?? ''), sriCfg['direccionEstablecimiento'],
  );

  let qrBuffer: Buffer | null = null;
  if (w['accessKey']) {
    try {
      qrBuffer = await QRCode.toBuffer(w['accessKey'], { type: 'png', width: 150, margin: 1, errorCorrectionLevel: 'M' });
    } catch (err) {
      console.warn('[generate-waybill-pdf] No se pudo generar el QR:', err);
    }
  }
  const logoBuffer = await loadCompanyLogo(companyId, companyData, 'generate-waybill-pdf');

  const pdf = await buildWaybillPdf({
    data: {
      fullNumber: String(w['fullNumber'] ?? ''),
      date: toDate(w['date']) ?? new Date(),
      accessKey: w['accessKey'],
      authorizationNumber: w['authorizationNumber'],
      authorizedAt: toDate(w['authorizedAt']) ?? undefined,
      ambiente: sri.environment === 'production' ? 'PRODUCCIÓN' : 'PRUEBAS',
      dirPartida: String(w['dirPartida'] ?? ''),
      carrierName: String(w['razonSocialTransportista'] ?? ''),
      carrierIdType: String(w['tipoIdentificacionTransportista'] ?? ''),
      carrierId: String(w['rucTransportista'] ?? ''),
      placa: String(w['placa'] ?? ''),
      fechaIniTransporte: toDate(w['fechaIniTransporte']) ?? new Date(),
      fechaFinTransporte: toDate(w['fechaFinTransporte']) ?? new Date(),
      recipients: waybillRecipientsForXml(w['destinatarios']),
      additionalInfo: [
        ...(Array.isArray(w['additionalInfo']) ? w['additionalInfo'] : []),
        ...(w['notes'] ? [{ nombre: 'Observación', valor: String(w['notes']) }] : []),
      ],
    },
    issuer: {
      razonSocial: sriCfg['razonSocial'] ?? '',
      nombreComercial: sriCfg['nombreComercial'],
      ruc: sri.ruc ?? '',
      direccionMatriz: sriCfg['direccionMatriz'] ?? '',
      direccionEstablecimiento: dirEstablecimiento || sriCfg['direccionEstablecimiento'],
      telefono: sriCfg['telefono'],
      obligadoContabilidad: sriCfg['obligadoContabilidad'] ?? (sri.accountingRequired ? 'SI' : 'NO'),
      contribuyenteEspecial: sri.contribuyenteEspecial,
      tipoContribuyente: contributorTypeLabel(sri.contributorType),
      leyendaRimpe: rimpeLegend(sri.regimen),
    },
    qrBuffer,
    logoBuffer,
  });

  const file = getStorage().bucket().file(`companies/${companyId}/pdf/gr-${waybillId}.pdf`);
  await file.save(pdf, { metadata: { contentType: 'application/pdf' } });
  await file.makePublic(); // como el resto de RIDE (decisión D4, abierta)
  const pdfUrl = `https://storage.googleapis.com/${file.bucket.name}/${file.name}`;
  await ref.update({ pdfUrl, pdfError: admin.firestore.FieldValue.delete(), updatedAt: admin.firestore.Timestamp.now() });
  return { pdfUrl };
}
