// ─── XML de la guía de remisión (codDoc 06) desde la guía guardada ───────────
//
// 2026-12-23. Lee la guía que numeró `emitWaybill`, arma el XML con el
// constructor puro (utils/sri-waybill-xml.ts) y lo deja en Storage como
// `xml/gr-{id}.xml`. Guarda la clave de acceso en `accessKey` (la lee
// send-to-sri y checkSriStatus).
//
// Fecha de la clave de acceso: la FECHA DE EMISIÓN de la guía (`date`, que
// escribe emitWaybill), no la del inicio del transporte. Fuente: ficha técnica
// offline v2.34 (docs/), tabla 1 «Fecha de emisión ddmmaaaa», campo 1 de la
// clave para todos los comprobantes, y error 82 «Error en la fecha de inicio
// de transporte: cuando la fecha de inicio de transporte es menor a la fecha
// de emisión de la guía de remisión». Como la guía no tiene <fechaEmision>,
// el SRI toma esa fecha de la clave.

import { rimpeLegend } from '../utils/tax-regime';
import * as admin from 'firebase-admin';
import { getStorage } from 'firebase-admin/storage';
import { buildWaybillXml, WaybillXmlRecipient } from '../utils/sri-waybill-xml';
import { formatFechaClaveAccesoEC } from '../utils/sri-date';
import { generateAccessKey, assertValidAccessKey } from '../utils/sri-access-key';
import { resolveEmissionSeries, resolveEstablishmentAddress } from '../utils/establishments';
import { buildAdditionalInfo } from '../utils/additional-info';
import { resolveSoftwareProviderRuc } from '../utils/software-provider';
import { toDate, waybillRecipientEmails } from './waybill-logic';

function genCodigo(): string {
  return String(Math.floor(Math.random() * 100000000)).padStart(8, '0');
}

const s = (v: unknown) => String(v ?? '').trim();

/** Los destinatarios guardados → los del constructor del XML. */
export function waybillRecipientsForXml(raw: unknown): WaybillXmlRecipient[] {
  const list = Array.isArray(raw) ? raw : [];
  return list.map((r: Record<string, any>) => {
    const fecha = toDate(r['fechaEmisionDocSustento']);
    const numero = s(r['numDocSustento']);
    return {
      identificacion: s(r['identificacionDestinatario']),
      razonSocial: s(r['razonSocialDestinatario']),
      direccion: s(r['dirDestinatario']),
      motivoTraslado: s(r['motivoTraslado']),
      docAduaneroUnico: s(r['docAduaneroUnico']) || undefined,
      codEstabDestino: s(r['codEstabDestino']) || undefined,
      ruta: s(r['ruta']) || undefined,
      sustento: numero && fecha
        ? { codDoc: s(r['codDocSustento']) || '01', numero, autorizacion: s(r['numAutDocSustento']), fecha }
        : undefined,
      items: (Array.isArray(r['detalles']) ? r['detalles'] : []).map((i: Record<string, any>) => ({
        codigoInterno: s(i['codigoInterno']) || undefined,
        codigoAdicional: s(i['codigoAdicional']) || undefined,
        descripcion: s(i['descripcion']),
        cantidad: Number(i['cantidad'] ?? 0),
      })),
    };
  });
}

export async function generateWaybillXmlInternal(
  waybillId: string,
  companyId: string,
): Promise<{ accessKey: string; xmlUrl: string }> {
  const db = admin.firestore();
  const ref = db.doc(`companies/${companyId}/waybills/${waybillId}`);
  const snap = await ref.get();
  if (!snap.exists) throw new Error(`Guía de remisión no encontrada: ${waybillId}`);
  const w = snap.data() as Record<string, any>;
  if (w['status'] !== 'issued') throw new Error('La guía no está emitida.');

  const company = (await db.doc(`companies/${companyId}`).get()).data() as Record<string, any> | undefined;
  if (!company) throw new Error(`Empresa no encontrada: ${companyId}`);
  const sri = company['sri'] ?? {};
  if (!sri.ruc) throw new Error('La empresa no tiene RUC en su configuración SRI.');
  const sriConfigSnap = await db.doc(`companies/${companyId}/configuration/sri`).get();
  if (!sriConfigSnap.exists) throw new Error(`Configuración SRI no encontrada: ${companyId}`);
  const sriConfig = sriConfigSnap.data() as Record<string, any>;

  const series = resolveEmissionSeries(w, sri);
  const dirEstablecimiento = await resolveEstablishmentAddress(
    db, companyId, series.establishment, sriConfig['direccionEstablecimiento'],
  );

  const issueDate = toDate(w['date']);
  if (!issueDate) throw new Error('La guía no tiene fecha de emisión.');
  const ini = toDate(w['fechaIniTransporte']);
  const fin = toDate(w['fechaFinTransporte']);
  if (!ini || !fin) throw new Error('La guía no tiene las fechas del transporte.');

  const ruc = String(sri.ruc);
  const ambiente: '1' | '2' = sri.environment === 'production' ? '2' : '1';
  const secuencial = String(w['number'] ?? '').padStart(9, '0');
  if (!/^\d{9}$/.test(secuencial) || secuencial === '000000000') throw new Error('La guía no tiene secuencial.');
  const codigoNumerico: string = w['codigoNumerico'] ?? genCodigo();
  const accessKey = generateAccessKey({
    fechaEmision: formatFechaClaveAccesoEC(issueDate),
    tipoComprobante: '06',
    ruc,
    ambiente,
    establecimiento: series.establishment,
    puntoEmision: series.emissionPoint,
    secuencial,
    codigoNumerico,
    tipoEmision: '1',
  });
  assertValidAccessKey(accessKey);

  // infoAdicional: los campos de la empresa, los de la guía, la observación,
  // el correo si hay uno solo, y el «RUC Proveedor» del sistema al final.
  const emails = waybillRecipientEmails(w);
  const docFields = [
    ...(Array.isArray(w['additionalInfo']) ? w['additionalInfo'] : []),
    ...(s(w['notes']) ? [{ nombre: 'Observación', valor: s(w['notes']) }] : []),
  ];
  const additionalInfo = buildAdditionalInfo({
    companyFields: sriConfig['additionalInfoFields'],
    docFields,
    doc: { ...w, customerEmail: emails.length === 1 ? emails[0] : '' },
    company: { name: sriConfig['razonSocial'], ruc },
    providerRuc: await resolveSoftwareProviderRuc(company as any),
  });

  const xml = buildWaybillXml({
    issuer: {
      ambiente,
      razonSocial: sriConfig['razonSocial'],
      nombreComercial: sriConfig['nombreComercial'],
      ruc,
      accessKey,
      establishment: series.establishment,
      emissionPoint: series.emissionPoint,
      secuencial,
      dirMatriz: sriConfig['direccionMatriz'],
      contribuyenteRimpe: rimpeLegend(sri.regimen),
      dirEstablecimiento,
      contribuyenteEspecial: sri.contribuyenteEspecial,
      obligadoContabilidad: sriConfig['obligadoContabilidad'] ?? (sri.accountingRequired ? 'SI' : 'NO'),
    },
    dirPartida: s(w['dirPartida']),
    carrier: {
      razonSocial: s(w['razonSocialTransportista']),
      tipoIdentificacion: s(w['tipoIdentificacionTransportista']),
      identificacion: s(w['rucTransportista']),
      placa: s(w['placa']),
    },
    fechaIniTransporte: ini,
    fechaFinTransporte: fin,
    recipients: waybillRecipientsForXml(w['destinatarios']),
    additionalInfo,
  });

  const bucket = getStorage().bucket();
  const xmlPath = `companies/${companyId}/xml/gr-${waybillId}.xml`;
  await bucket.file(xmlPath).save(Buffer.from(xml, 'utf8'), { metadata: { contentType: 'application/xml' } });
  const xmlUrl = `https://storage.googleapis.com/${bucket.name}/${xmlPath}`;

  await ref.update({
    codigoNumerico,
    accessKey,
    sriStatus: 'xml_generated',
    updatedAt: admin.firestore.Timestamp.now(),
  });
  return { accessKey, xmlUrl };
}
