/**
 * comprobante-signature.test.ts
 *
 * Importar un comprobante que el SRI ya no deja consultar (2026-12-21): la
 * respuesta «fuera del rango» del SRI y la verificación de la firma XAdES
 * de un comprobante firmado por otro sistema.
 *
 * Los certificados se generan en memoria: una CA de prueba y, firmado por
 * ella, el de la empresa. Los XML son sintéticos; los reales no entran al repo.
 */

import * as forge from 'node-forge';
import { signXmlContent } from '../utils/sign-xml-helper';
import { calculateModulo11 } from '../utils/sri-access-key';
import { signedComprobanteText, verifyComprobanteSignature } from '../utils/comprobante-signature';
import { isOutOfRangeMessage, parseSriAuthorizationResponse } from '../utils/sri-authorization';
import { buildImportedInvoiceDoc, parseSriXml } from '../utils/sri-xml-import';

jest.setTimeout(60000); // generar llaves RSA tarda unos segundos

const RUC = '0190434990001';
const PASSWORD = 'test1234';
const EMISION = { y: 2026, m: 1, d: 30 };

function clave(): string {
  const k48 = `30012026` + `01` + RUC + `2` + `001003` + `000001241` + `12345678` + `1`;
  return k48 + calculateModulo11(k48);
}

const FACTURA = `<?xml version="1.0" encoding="UTF-8"?><factura id="comprobante" version="2.1.0">
<infoTributaria><ambiente>2</ambiente><tipoEmision>1</tipoEmision><razonSocial>EMPRESA DE PRUEBA</razonSocial>
<ruc>${RUC}</ruc><claveAcceso>${clave()}</claveAcceso><codDoc>01</codDoc><estab>001</estab><ptoEmi>003</ptoEmi>
<secuencial>000001241</secuencial></infoTributaria>
<infoFactura><fechaEmision>30/01/2026</fechaEmision><tipoIdentificacionComprador>05</tipoIdentificacionComprador>
<razonSocialComprador>CLIENTE</razonSocialComprador><identificacionComprador>0914218854</identificacionComprador>
<totalSinImpuestos>260.00</totalSinImpuestos><totalDescuento>0.00</totalDescuento>
<totalConImpuestos><totalImpuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><baseImponible>226.09</baseImponible><valor>33.91</valor></totalImpuesto></totalConImpuestos>
<importeTotal>260.00</importeTotal><pagos><pago><formaPago>20</formaPago><total>260.00</total><plazo>30</plazo><unidadTiempo>dias</unidadTiempo></pago></pagos></infoFactura>
<detalles><detalle><codigoPrincipal>S-1</codigoPrincipal><descripcion>Servicio</descripcion><cantidad>1</cantidad>
<precioUnitario>226.09</precioUnitario><descuento>0</descuento><precioTotalSinImpuesto>226.09</precioTotalSinImpuesto>
<impuestos><impuesto><codigo>2</codigo><codigoPorcentaje>4</codigoPorcentaje><tarifa>15</tarifa><baseImponible>226.09</baseImponible><valor>33.91</valor></impuesto></impuestos></detalle></detalles>
</factura>`;

interface Ca { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey }

function nuevaCa(): Ca {
  const keys = forge.pki.rsa.generateKeyPair(1024); // 1024 solo por velocidad del test
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.UTC(2020, 0, 1));
  cert.validity.notAfter = new Date(Date.UTC(2035, 0, 1));
  const attrs = [{ name: 'commonName', value: 'CA DE PRUEBA' }, { name: 'countryName', value: 'EC' }];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { cert, key: keys.privateKey };
}

/** El .p12 de un firmante; `ca` null = autofirmado. */
function p12(o: { ca: Ca | null; ruc?: string; desde?: Date; hasta?: Date }): Buffer {
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = '1a2b';
  cert.validity.notBefore = o.desde ?? new Date(Date.UTC(2024, 9, 14));
  cert.validity.notAfter = o.hasta ?? new Date(Date.UTC(2026, 9, 14)); // ya vencido: firmó cuando valía
  cert.setSubject([
    { name: 'commonName', value: 'JUAN PRUEBA' },
    { type: '2.5.4.97', value: `VATEC-${o.ruc ?? RUC}` },
    { name: 'countryName', value: 'EC' },
  ]);
  cert.setIssuer(o.ca ? o.ca.cert.subject.attributes : cert.subject.attributes);
  cert.sign(o.ca ? o.ca.key : keys.privateKey, forge.md.sha256.create());
  const asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], PASSWORD, { algorithm: '3des' });
  return Buffer.from(forge.asn1.toDer(asn1).getBytes(), 'binary');
}

/** Firma como el día de la emisión: nuestro firmador no firma con un certificado vencido. */
function firmar(buf: Buffer, cuando = '2026-01-30T23:31:01Z'): string {
  jest.useFakeTimers({ now: new Date(cuando) });
  try {
    return signXmlContent(FACTURA, buf, PASSWORD);
  } finally {
    jest.useRealTimers();
  }
}
const autorizacion = (firmado: string, estado = 'AUTORIZADO', numero = clave()) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<autorizacion>\n<estado>${estado}</estado>\n` +
  `<numeroAutorizacion>${numero}</numeroAutorizacion>\n<fechaAutorizacion>2026-01-30T18:31:02-05:00</fechaAutorizacion>\n` +
  `<comprobante>\n<![CDATA[ ${firmado} ]]>\n</comprobante>\n<mensajes/>\n</autorizacion>\n`;

describe('verifyComprobanteSignature', () => {
  let ca: Ca;
  let empresa: Buffer;
  beforeAll(() => {
    ca = nuevaCa();
    empresa = p12({ ca });
  });

  it('acepta la firma de la empresa, aunque hoy el certificado esté vencido', () => {
    const r = verifyComprobanteSignature(firmar(empresa), { ruc: RUC, issueDate: EMISION });
    expect(r).toMatchObject({ ok: true, signer: 'JUAN PRUEBA' });
    expect(r.certThumbprint).toMatch(/^[0-9a-f]{40}$/);
  });

  it('la saca de la autorización con el comprobante en CDATA', () => {
    const texto = signedComprobanteText(autorizacion(firmar(empresa)));
    expect(verifyComprobanteSignature(texto, { ruc: RUC, issueDate: EMISION }).ok).toBe(true);
  });

  it('rechaza el comprobante modificado después de firmar', () => {
    const tocado = firmar(empresa).replace('<importeTotal>260.00', '<importeTotal>26.00');
    const r = verifyComprobanteSignature(tocado, { ruc: RUC, issueDate: EMISION });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/modificó/);
  });

  it('rechaza el certificado de otro RUC', () => {
    const r = verifyComprobanteSignature(firmar(p12({ ca, ruc: '1790012345001' })), { ruc: RUC, issueDate: EMISION });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/no es del RUC/);
  });

  it('rechaza un certificado autofirmado', () => {
    const r = verifyComprobanteSignature(firmar(p12({ ca: null })), { ruc: RUC, issueDate: EMISION });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/autofirmado/);
  });

  it('rechaza un certificado que no valía el día de la emisión', () => {
    const tarde = p12({ ca, desde: new Date(Date.UTC(2026, 1, 1)), hasta: new Date(Date.UTC(2028, 1, 1)) });
    // Firmado en marzo con un certificado de febrero: el 30/01 todavía no existía.
    const r = verifyComprobanteSignature(firmar(tarde, '2026-03-01T12:00:00Z'), { ruc: RUC, issueDate: EMISION });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/vigente/);
  });

  it('rechaza un comprobante sin firma', () => {
    expect(verifyComprobanteSignature(FACTURA, { ruc: RUC, issueDate: EMISION }).reason).toMatch(/no trae firma/);
  });

  it('rechaza una firma que no cubre el comprobante entero', () => {
    const otra = firmar(empresa).replace('URI="#comprobante"', 'URI="#otro"');
    expect(verifyComprobanteSignature(otra, { ruc: RUC, issueDate: EMISION }).ok).toBe(false);
  });
});

describe('el SRI ya no deja consultar por la fecha', () => {
  const respuesta = (adicional: string, identificador = '80') =>
    `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>` +
    `<ns2:autorizacionComprobanteResponse xmlns:ns2="http://ec.gob.sri.ws.autorizacion"><RespuestaAutorizacionComprobante>` +
    `<claveAccesoConsultada>${clave()}</claveAccesoConsultada><autorizaciones><autorizacion><estado>RECHAZADA</estado>` +
    `<mensajes><mensaje><identificador>${identificador}</identificador><mensaje>ERROR EN LA ESTRUCTURA DE LA CLAVE DE ACCESO</mensaje>` +
    `<informacionAdicional>${adicional}</informacionAdicional></mensaje></mensajes></autorizacion></autorizaciones>` +
    `</RespuestaAutorizacionComprobante></ns2:autorizacionComprobanteResponse></soap:Body></soap:Envelope>`;

  it('lo reconoce y enseña la información adicional', () => {
    const r = parseSriAuthorizationResponse(respuesta(
      'No es posible validar la clave de acceso ya que la fecha de emision esta fuera del rango permitido.'));
    expect(r).toMatchObject({ found: true, estado: 'RECHAZADA', outOfRange: true });
    expect(r.mensaje).toBe('ERROR EN LA ESTRUCTURA DE LA CLAVE DE ACCESO ' +
      '(No es posible validar la clave de acceso ya que la fecha de emision esta fuera del rango permitido.)');
  });

  it('un error de clave de verdad no es «fuera del rango»', () => {
    expect(parseSriAuthorizationResponse(respuesta('El dígito verificador no es correcto.')).outOfRange).toBe(false);
    expect(isOutOfRangeMessage('43', 'fuera del rango')).toBe(false);
  });
});

describe('buildImportedInvoiceDoc verificada por firma', () => {
  it('lo deja dicho en la factura', () => {
    const d = parseSriXml(autorizacion(FACTURA));
    const doc = buildImportedInvoiceDoc(d, {
      uid: 'u1', fileName: 'f.xml', customerId: null, productIdsBySku: {},
      verification: { by: 'signature', certThumbprint: 'abc', signer: 'JUAN PRUEBA' },
    });
    expect(doc).toMatchObject({
      sriStatus: 'authorized', authorizationVerified: true, verifiedWithSri: false, verifiedBy: 'signature',
      signatureCertThumbprint: 'abc', signatureSigner: 'JUAN PRUEBA', imported: true,
    });
  });

  it('por defecto la verificó el SRI', () => {
    const d = parseSriXml(autorizacion(FACTURA));
    const doc = buildImportedInvoiceDoc(d, { uid: 'u1', fileName: 'f.xml', customerId: null, productIdsBySku: {} });
    expect(doc).toMatchObject({ verifiedWithSri: true, verifiedBy: 'sri' });
    expect(doc.signatureCertThumbprint).toBeUndefined();
  });
});
