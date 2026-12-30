// ─── XML de la guía de remisión (codDoc 06, versión 1.1.0) ───────────────────
//
// Constructor puro (2026-12-23): recibe los datos ya resueltos y devuelve el
// XML sin firmar, para probarlo sin Firestore.
//
// El XSD GuiaRemision_V1.1.0 NO está en el repo (docs/ solo trae los de
// factura y liquidación). El orden de los nodos sale de la ficha técnica
// offline v2.34 (docs/), «ANEXO 3 – Formato XML guía de remisión» v1.1.0, y
// lo fijan las pruebas de __tests__/sri-waybill-xml.test.ts:
//
//   guiaRemision
//     infoTributaria (como las demás)
//     infoGuiaRemision: dirEstablecimiento?, dirPartida,
//       razonSocialTransportista, tipoIdentificacionTransportista,
//       rucTransportista, rise?, obligadoContabilidad?, contribuyenteEspecial?,
//       fechaIniTransporte, fechaFinTransporte, placa
//     destinatarios/destinatario+: identificacionDestinatario,
//       razonSocialDestinatario, dirDestinatario, motivoTraslado,
//       docAduaneroUnico?, codEstabDestino?, ruta?, codDocSustento?,
//       numDocSustento?, numAutDocSustento?, fechaEmisionDocSustento?,
//       detalles/detalle+: codigoInterno?, codigoAdicional?, descripcion,
//       cantidad
//     infoAdicional?
//
// La guía NO tiene <fechaEmision>: la fecha de emisión es la de la clave de
// acceso (tabla 1, campo 1). El SRI rechaza con el error 82 si
// fechaIniTransporte es anterior a esa fecha.

import { create } from 'xmlbuilder2';
import { formatFechaEmisionEC } from './sri-date';

export const WAYBILL_XML_VERSION = '1.1.0';
export const WAYBILL_COD_DOC = '06';

export interface WaybillIssuer {
  ambiente: '1' | '2';
  razonSocial: string;
  nombreComercial?: string;
  ruc: string;
  accessKey: string;
  establishment: string;
  emissionPoint: string;
  secuencial: string;
  dirMatriz: string;
  /** Leyenda RIMPE (utils/tax-regime.ts); vacía en el régimen general. */
  contribuyenteRimpe?: string;
  dirEstablecimiento?: string;
  contribuyenteEspecial?: string;
  obligadoContabilidad?: 'SI' | 'NO';
}

export interface WaybillCarrier {
  razonSocial: string;
  tipoIdentificacion: string;   // tabla 6
  identificacion: string;       // máx. 13
  placa: string;
}

export interface WaybillXmlItem {
  codigoInterno?: string;
  codigoAdicional?: string;
  descripcion: string;
  cantidad: number;
}

export interface WaybillXmlRecipient {
  identificacion: string;
  razonSocial: string;
  direccion: string;
  motivoTraslado: string;
  docAduaneroUnico?: string;
  codEstabDestino?: string;
  ruta?: string;
  sustento?: { codDoc: string; numero: string; autorizacion: string; fecha: Date };
  items: WaybillXmlItem[];
}

export interface WaybillXmlInput {
  issuer: WaybillIssuer;
  dirPartida: string;
  carrier: WaybillCarrier;
  fechaIniTransporte: Date;
  fechaFinTransporte: Date;
  recipients: WaybillXmlRecipient[];
  additionalInfo: Array<{ nombre: string; valor: string }>;
}

const q6 = (n: number) => (Math.round((Number(n) || 0) * 1e6) / 1e6).toFixed(6);

/** Lo que el XSD permite en un texto: sin saltos de línea y con su tope. */
function txt(value: string | undefined, max = 300): string {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
}

export function buildWaybillXml(input: WaybillXmlInput): string {
  const i = input.issuer;
  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('guiaRemision', { id: 'comprobante', version: WAYBILL_XML_VERSION });

  const it = root.ele('infoTributaria');
  it.ele('ambiente').txt(i.ambiente);
  it.ele('tipoEmision').txt('1');
  it.ele('razonSocial').txt(txt(i.razonSocial));
  if (txt(i.nombreComercial)) it.ele('nombreComercial').txt(txt(i.nombreComercial));
  it.ele('ruc').txt(i.ruc);
  it.ele('claveAcceso').txt(i.accessKey);
  it.ele('codDoc').txt(WAYBILL_COD_DOC);
  it.ele('estab').txt(i.establishment);
  it.ele('ptoEmi').txt(i.emissionPoint);
  it.ele('secuencial').txt(i.secuencial);
  it.ele('dirMatriz').txt(txt(i.dirMatriz));
  if (i.contribuyenteRimpe) it.ele('contribuyenteRimpe').txt(i.contribuyenteRimpe);

  const info = root.ele('infoGuiaRemision');
  if (txt(i.dirEstablecimiento)) info.ele('dirEstablecimiento').txt(txt(i.dirEstablecimiento));
  info.ele('dirPartida').txt(txt(input.dirPartida));
  info.ele('razonSocialTransportista').txt(txt(input.carrier.razonSocial));
  info.ele('tipoIdentificacionTransportista').txt(input.carrier.tipoIdentificacion);
  info.ele('rucTransportista').txt(txt(input.carrier.identificacion, 13));
  if (i.obligadoContabilidad) info.ele('obligadoContabilidad').txt(i.obligadoContabilidad);
  const especial = txt(i.contribuyenteEspecial, 13);
  if (especial.length >= 3) info.ele('contribuyenteEspecial').txt(especial);
  info.ele('fechaIniTransporte').txt(formatFechaEmisionEC(input.fechaIniTransporte));
  info.ele('fechaFinTransporte').txt(formatFechaEmisionEC(input.fechaFinTransporte));
  info.ele('placa').txt(txt(input.carrier.placa, 20).toUpperCase());

  const dests = root.ele('destinatarios');
  for (const r of input.recipients) {
    const d = dests.ele('destinatario');
    d.ele('identificacionDestinatario').txt(txt(r.identificacion, 20));
    d.ele('razonSocialDestinatario').txt(txt(r.razonSocial));
    d.ele('dirDestinatario').txt(txt(r.direccion));
    d.ele('motivoTraslado').txt(txt(r.motivoTraslado));
    if (txt(r.docAduaneroUnico, 20)) d.ele('docAduaneroUnico').txt(txt(r.docAduaneroUnico, 20));
    if (txt(r.codEstabDestino, 3)) d.ele('codEstabDestino').txt(txt(r.codEstabDestino, 3));
    if (txt(r.ruta)) d.ele('ruta').txt(txt(r.ruta));
    if (r.sustento) {
      d.ele('codDocSustento').txt(r.sustento.codDoc);
      d.ele('numDocSustento').txt(r.sustento.numero);
      d.ele('numAutDocSustento').txt(r.sustento.autorizacion);
      d.ele('fechaEmisionDocSustento').txt(formatFechaEmisionEC(r.sustento.fecha));
    }
    const detalles = d.ele('detalles');
    for (const item of r.items) {
      const det = detalles.ele('detalle');
      if (txt(item.codigoInterno, 25)) det.ele('codigoInterno').txt(txt(item.codigoInterno, 25));
      if (txt(item.codigoAdicional, 25)) det.ele('codigoAdicional').txt(txt(item.codigoAdicional, 25));
      det.ele('descripcion').txt(txt(item.descripcion));
      det.ele('cantidad').txt(q6(item.cantidad));
    }
  }

  const usable = input.additionalInfo.filter((f) => txt(f.nombre) && txt(f.valor)).slice(0, 15);
  if (usable.length) {
    const ia = root.ele('infoAdicional');
    for (const f of usable) ia.ele('campoAdicional', { nombre: txt(f.nombre) }).txt(txt(f.valor));
  }

  return root.end({ prettyPrint: true });
}
