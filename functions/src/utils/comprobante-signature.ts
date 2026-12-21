/**
 * comprobante-signature.ts
 *
 * Comprobar la firma electrónica (XAdES-BES) de un comprobante que **firmó otro
 * sistema**, para importarlo cuando el SRI ya no deja consultarlo.
 *
 * Desde finales de 2026 el servicio de autorización del SRI responde
 * «ERROR EN LA ESTRUCTURA DE LA CLAVE DE ACCESO — la fecha de emisión está
 * fuera del rango permitido» para los comprobantes de hace más de unos meses
 * (medido el 2026-12-21: solo el mes en curso y los dos anteriores). Sin esa
 * consulta, lo que prueba que la factura es de la empresa y no se tocó es su
 * firma: el SRI solo autoriza lo firmado con el certificado del emisor, y
 * cambiar un solo valor del comprobante la rompe.
 *
 * Qué se exige:
 *   1. una sola `ds:Signature`, hija del comprobante, que firma el comprobante
 *      entero (`URI="#<id del raíz>"` con la transformada enveloped);
 *   2. que verifique criptográficamente: el valor de la firma y los digests de
 *      todas sus referencias (comprobante, certificado y SignedProperties), con
 *      canonicalización C14N estándar (`xml-crypto`). El verificador de
 *      `sign-xml-helper` no sirve aquí: compara cadenas a la manera de nuestro
 *      firmador y no admite la forma de escribir de otros;
 *   3. que el certificado no sea autofirmado, que lleve **el RUC de la
 *      empresa** (o la cédula, si es persona natural) y que estuviera vigente
 *      el día de la emisión. Que hoy esté vencido da igual: firmó cuando valía.
 *
 * No comprueba la cadena hasta la entidad certificadora: no hay un almacén de
 * raíces ecuatorianas en el servidor. Por eso la factura queda marcada como
 * verificada por firma (`verifiedBy: 'signature'`) y no por el SRI.
 */

import * as forge from 'node-forge';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { SignedXml } from 'xml-crypto';

const DS_NS = 'http://www.w3.org/2000/09/xmldsig#';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';

export interface SignatureCheck {
  ok: boolean;
  /** Por qué no vale, en palabras para el usuario. */
  reason?: string;
  /** Huella SHA-1 (hex) del certificado, como la guarda `uploadCertificate`. */
  certThumbprint?: string;
  /** El titular del certificado (CN). */
  signer?: string;
}

type Node = any;

const elementos = (n: Node): Node[] =>
  Array.from((n?.childNodes ?? []) as ArrayLike<Node>).filter((c) => c.nodeType === 1);
const todos = (n: Node): Node[] => elementos(n).flatMap((c) => [c, ...todos(c)]);

function parse(xml: string): Node {
  const errores: string[] = [];
  const doc = new DOMParser({
    onError: (nivel: string, msg: string) => { if (nivel !== 'warning') errores.push(msg); },
  }).parseFromString(xml, 'text/xml');
  if (errores.length > 0 || !doc?.documentElement) throw new Error('No es un XML bien formado.');
  return doc;
}

/**
 * El comprobante tal como se firmó, a partir del archivo subido: el texto del
 * CDATA de `<autorizacion><comprobante>` o, si es un comprobante suelto, el
 * archivo entero. La firma se comprueba sobre este texto exacto.
 */
export function signedComprobanteText(fileXml: string): string {
  const doc = parse(fileXml.trim());
  const raiz = doc.documentElement;
  if (raiz.localName !== 'autorizacion') return fileXml.trim();
  const nodo = todos(raiz).find((e) => e.localName === 'comprobante');
  if (!nodo) throw new Error('La autorización no trae el comprobante dentro.');
  const hijo = elementos(nodo)[0];
  if (hijo) return new XMLSerializer().serializeToString(hijo);
  return String(nodo.textContent ?? '').trim();
}

const idDe = (e: Node): string => e.getAttribute('id') || e.getAttribute('Id') || e.getAttribute('ID') || '';

/** El RUC, o la cédula de una persona natural (tercer dígito < 6), dentro del certificado. */
function certificadoDeLaEmpresa(der: string, ruc: string): boolean {
  if (der.includes(ruc)) return true;
  const personaNatural = /^\d{13}$/.test(ruc) && Number(ruc[2]) < 6 && ruc.endsWith('001');
  return personaNatural && der.includes(ruc.slice(0, 10));
}

/**
 * Comprueba la firma de [comprobanteXml] (el texto que devuelve
 * [signedComprobanteText]) para la empresa [ruc] y la fecha de emisión
 * [issueDate].
 */
export function verifyComprobanteSignature(
  comprobanteXml: string,
  o: { ruc: string; issueDate: { y: number; m: number; d: number } },
): SignatureCheck {
  let doc: Node;
  try {
    doc = parse(comprobanteXml);
  } catch {
    return { ok: false, reason: 'El comprobante no es un XML bien formado.' };
  }
  const raiz = doc.documentElement;

  // 1. Una sola firma, hija del raíz, que firma el raíz entero.
  const firmas = todos(raiz).filter((e) => e.namespaceURI === DS_NS && e.localName === 'Signature');
  if (firmas.length === 0) return { ok: false, reason: 'El comprobante no trae firma electrónica.' };
  if (firmas.length > 1 || firmas[0].parentNode !== raiz) {
    return { ok: false, reason: 'La firma electrónica no tiene la forma de un comprobante del SRI.' };
  }
  const firma = firmas[0];
  const idRaiz = idDe(raiz);
  const conEseId = [raiz, ...todos(raiz)].filter((e) => idDe(e) === idRaiz);
  const referencias = todos(firma).filter((e) => e.namespaceURI === DS_NS && e.localName === 'Reference');
  const alRaiz = referencias.find((r) => r.getAttribute('URI') === `#${idRaiz}`);
  const envuelta = alRaiz && todos(alRaiz).some((t) => t.localName === 'Transform' && t.getAttribute('Algorithm') === ENVELOPED);
  if (!idRaiz || conEseId.length !== 1 || !envuelta) {
    return { ok: false, reason: 'La firma electrónica no cubre el comprobante completo.' };
  }

  // El certificado del firmante.
  const b64 = String(todos(firma).find((e) => e.namespaceURI === DS_NS && e.localName === 'X509Certificate')?.textContent ?? '')
    .replace(/\s+/g, '');
  if (!b64) return { ok: false, reason: 'La firma no trae el certificado del firmante.' };
  let cert: forge.pki.Certificate;
  let der: string;
  try {
    der = forge.util.decode64(b64);
    cert = forge.pki.certificateFromAsn1(forge.asn1.fromDer(der));
  } catch {
    return { ok: false, reason: 'No se pudo leer el certificado de la firma.' };
  }
  const md = forge.md.sha1.create();
  md.update(der);
  const certThumbprint = md.digest().toHex();
  const cn = cert.subject.getField('CN');
  const signer = typeof cn?.value === 'string' ? cn.value : '';

  // 2. Criptografía: valor de la firma y digests de todas las referencias.
  const pem = `-----BEGIN CERTIFICATE-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`;
  let valida = false;
  try {
    const sx = new SignedXml({ publicCert: pem, getCertFromKeyInfo: () => null });
    sx.loadSignature(firma);
    valida = sx.checkSignature(comprobanteXml);
  } catch {
    valida = false;
  }
  if (!valida) {
    return { ok: false, certThumbprint, signer,
      reason: 'La firma electrónica no es válida: el comprobante se modificó después de firmarse.' };
  }

  // 3. El certificado: de una entidad certificadora, de la empresa y vigente al emitir.
  if (cert.issuer.hash === cert.subject.hash) {
    return { ok: false, certThumbprint, signer, reason: 'Está firmado con un certificado autofirmado.' };
  }
  if (!certificadoDeLaEmpresa(der, o.ruc)) {
    return { ok: false, certThumbprint, signer,
      reason: `Está firmado con un certificado de ${signer || 'otra persona'}, que no es del RUC ${o.ruc}.` };
  }
  const { y, m, d } = o.issueDate;
  const inicioDia = new Date(Date.UTC(y, m - 1, d, 5));        // 00:00 en Ecuador
  const finDia = new Date(Date.UTC(y, m - 1, d + 1, 5) - 1);  // 23:59:59 en Ecuador
  if (cert.validity.notBefore > finDia || cert.validity.notAfter < inicioDia) {
    return { ok: false, certThumbprint, signer,
      reason: 'El certificado de la firma no estaba vigente en la fecha de emisión.' };
  }
  return { ok: true, certThumbprint, signer };
}

