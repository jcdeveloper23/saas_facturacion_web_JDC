/**
 * sri-waybill-xml.test.ts
 *
 * XML de la guía de remisión (codDoc 06, versión 1.1.0), 2026-12-23.
 * El XSD GuiaRemision_V1.1.0 no está en el repo: el orden de los nodos se
 * comprueba contra la ficha técnica offline v2.34 (docs/), «Formato XML guía
 * de remisión» versión 1.1.0.
 */

import { DOMParser } from '@xmldom/xmldom';
import { buildWaybillXml, WaybillXmlInput } from '../utils/sri-waybill-xml';
import { generateAccessKey, validateAccessKey } from '../utils/sri-access-key';
import { formatFechaClaveAccesoEC } from '../utils/sri-date';

// Todo inventado: emisor, transportista y destinatarios no son de nadie.
const issueDate = new Date('2026-12-23T23:30:00Z'); // 18:30 en Ecuador
const accessKey = generateAccessKey({
  fechaEmision: formatFechaClaveAccesoEC(issueDate),
  tipoComprobante: '06',
  ruc: '1790000000001',
  ambiente: '1',
  establecimiento: '001',
  puntoEmision: '002',
  secuencial: '000000007',
  codigoNumerico: '12345678',
  tipoEmision: '1',
});

function baseInput(): WaybillXmlInput {
  return {
    issuer: {
      ambiente: '1',
      razonSocial: 'EMPRESA INVENTADA S.A.',
      nombreComercial: 'INVENTADA',
      ruc: '1790000000001',
      accessKey,
      establishment: '001',
      emissionPoint: '002',
      secuencial: '000000007',
      dirMatriz: 'CALLE FALSA 123',
      dirEstablecimiento: 'BODEGA NORTE',
      contribuyenteEspecial: '5368',
      obligadoContabilidad: 'SI',
    },
    dirPartida: 'Bodega norte, Quito',
    carrier: { razonSocial: 'TRANSPORTES INVENTADOS', tipoIdentificacion: '04', identificacion: '1790000000001', placa: 'pbc-1234' },
    fechaIniTransporte: new Date('2026-12-24T17:00:00Z'),
    fechaFinTransporte: new Date('2026-12-26T17:00:00Z'),
    recipients: [
      {
        identificacion: '1700000000',
        razonSocial: 'CLIENTE INVENTADO',
        direccion: 'Av. Siempre Viva 742\nGuayaquil',
        motivoTraslado: 'Venta',
        codEstabDestino: '001',
        ruta: 'Quito – Guayaquil',
        sustento: {
          codDoc: '01',
          numero: '001-001-000000123',
          autorizacion: '2212202601179000000000110010010000001231234567813',
          fecha: new Date('2026-12-22T17:00:00Z'),
        },
        items: [
          { codigoInterno: 'SKU-1', codigoAdicional: 'AUX-1', descripcion: 'Cemento', cantidad: 10 },
          { descripcion: 'Arena (m3)', cantidad: 2.1234567 },
        ],
      },
      {
        identificacion: 'AB123456',
        razonSocial: 'OTRO CLIENTE',
        direccion: 'Cuenca',
        motivoTraslado: 'Consignación',
        items: [{ descripcion: 'Varilla', cantidad: 5 }],
      },
    ],
    additionalInfo: [
      { nombre: 'Observación', valor: 'Frágil' },
      { nombre: 'Vacío', valor: '' },
      { nombre: 'RUC Proveedor', valor: '0190434990001' },
    ],
  };
}

function parse(xml: string): any {
  return new DOMParser().parseFromString(xml, 'text/xml');
}

/** Los nombres de los hijos elemento, en orden. */
function children(el: any): string[] {
  const out: string[] = [];
  for (let n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) out.push(n.nodeName);
  return out;
}

function first(doc: any, tag: string): any {
  return doc.getElementsByTagName(tag)[0];
}

describe('clave de acceso de la guía', () => {
  it('49 dígitos, tipo 06 y fecha de EMISIÓN en hora de Ecuador', () => {
    expect(accessKey).toMatch(/^\d{49}$/);
    expect(accessKey.slice(8, 10)).toBe('06');
    expect(accessKey.slice(0, 8)).toBe('23122026'); // 23:30 UTC = 18:30 del 23 en Ecuador
    expect(validateAccessKey(accessKey).valid).toBe(true);
  });
});

describe('buildWaybillXml', () => {
  const xml = buildWaybillXml(baseInput());
  const doc = parse(xml);

  it('raíz guiaRemision 1.1.0 con id comprobante', () => {
    const root: any = doc.documentElement;
    expect(root.nodeName).toBe('guiaRemision');
    expect(root.getAttribute('version')).toBe('1.1.0');
    expect(root.getAttribute('id')).toBe('comprobante');
    expect(children(root)).toEqual(['infoTributaria', 'infoGuiaRemision', 'destinatarios', 'infoAdicional']);
  });

  it('infoTributaria en el orden de la ficha y codDoc 06', () => {
    expect(children(first(doc, 'infoTributaria'))).toEqual([
      'ambiente', 'tipoEmision', 'razonSocial', 'nombreComercial', 'ruc', 'claveAcceso',
      'codDoc', 'estab', 'ptoEmi', 'secuencial', 'dirMatriz',
    ]);
    expect(first(doc, 'codDoc').textContent).toBe('06');
    expect(first(doc, 'claveAcceso').textContent).toBe(accessKey);
    expect(first(doc, 'ptoEmi').textContent).toBe('002');
  });

  it('infoGuiaRemision en el orden de la ficha, fechas dd/mm/aaaa y placa en mayúsculas', () => {
    expect(children(first(doc, 'infoGuiaRemision'))).toEqual([
      'dirEstablecimiento', 'dirPartida', 'razonSocialTransportista', 'tipoIdentificacionTransportista',
      'rucTransportista', 'obligadoContabilidad', 'contribuyenteEspecial',
      'fechaIniTransporte', 'fechaFinTransporte', 'placa',
    ]);
    expect(first(doc, 'fechaIniTransporte').textContent).toBe('24/12/2026');
    expect(first(doc, 'fechaFinTransporte').textContent).toBe('26/12/2026');
    expect(first(doc, 'placa').textContent).toBe('PBC-1234');
    // La guía no tiene fechaEmision: va en la clave de acceso.
    expect(doc.getElementsByTagName('fechaEmision').length).toBe(0);
  });

  it('destinatario con sustento: orden completo de la ficha', () => {
    const dests = doc.getElementsByTagName('destinatario');
    expect(dests.length).toBe(2);
    expect(children(dests[0])).toEqual([
      'identificacionDestinatario', 'razonSocialDestinatario', 'dirDestinatario', 'motivoTraslado',
      'codEstabDestino', 'ruta', 'codDocSustento', 'numDocSustento', 'numAutDocSustento',
      'fechaEmisionDocSustento', 'detalles',
    ]);
    expect(first(dests[0], 'fechaEmisionDocSustento').textContent).toBe('22/12/2026');
    expect(first(dests[0], 'dirDestinatario').textContent).toBe('Av. Siempre Viva 742 Guayaquil');
  });

  it('destinatario sin sustento ni opcionales: solo los obligatorios', () => {
    const d = doc.getElementsByTagName('destinatario')[1];
    expect(children(d)).toEqual([
      'identificacionDestinatario', 'razonSocialDestinatario', 'dirDestinatario', 'motivoTraslado', 'detalles',
    ]);
  });

  it('detalle: codigoInterno, codigoAdicional, descripcion, cantidad con 6 decimales', () => {
    const det = doc.getElementsByTagName('detalle');
    expect(children(det[0])).toEqual(['codigoInterno', 'codigoAdicional', 'descripcion', 'cantidad']);
    expect(first(det[0], 'cantidad').textContent).toBe('10.000000');
    expect(children(det[1])).toEqual(['descripcion', 'cantidad']);
    expect(first(det[1], 'cantidad').textContent).toBe('2.123457');
  });

  it('infoAdicional sin campos vacíos', () => {
    const campos = doc.getElementsByTagName('campoAdicional');
    expect(campos.length).toBe(2);
    expect(campos[0].getAttribute('nombre')).toBe('Observación');
    expect(campos[1].getAttribute('nombre')).toBe('RUC Proveedor');
  });

  it('sin nombreComercial, dirEstablecimiento ni contribuyente especial: no salen los nodos', () => {
    const input = baseInput();
    input.issuer.nombreComercial = '';
    input.issuer.dirEstablecimiento = '';
    input.issuer.contribuyenteEspecial = '';
    input.additionalInfo = [];
    const d = parse(buildWaybillXml(input));
    expect(children(d.documentElement)).toEqual(['infoTributaria', 'infoGuiaRemision', 'destinatarios']);
    expect(children(first(d, 'infoGuiaRemision'))[0]).toBe('dirPartida');
    expect(d.getElementsByTagName('contribuyenteEspecial').length).toBe(0);
    expect(d.getElementsByTagName('nombreComercial').length).toBe(0);
  });

  it('la leyenda RIMPE cierra infoTributaria (ficha v2.34, anexo 22)', () => {
    const input = baseInput();
    input.issuer.contribuyenteRimpe = 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
    expect(buildWaybillXml(input)).toMatch(/<\/dirMatriz>\s*<contribuyenteRimpe>CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE<\/contribuyenteRimpe>\s*<\/infoTributaria>/);
  });

  it('rucTransportista se corta a 13 caracteres (XSD)', () => {
    const input = baseInput();
    input.carrier.tipoIdentificacion = '06';
    input.carrier.identificacion = 'PASAPORTE12345678';
    const d = parse(buildWaybillXml(input));
    expect(first(d, 'rucTransportista').textContent).toHaveLength(13);
  });
});
