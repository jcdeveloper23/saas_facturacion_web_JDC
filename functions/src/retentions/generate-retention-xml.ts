import { rimpeLegend } from '../utils/tax-regime';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { create } from 'xmlbuilder2';
import { getStorage } from 'firebase-admin/storage';
import { formatFechaEmisionEC, formatFechaClaveAccesoEC } from '../utils/sri-date';
import { assertValidAccessKey } from '../utils/sri-access-key';
import { resolveEmissionSeries, resolveEstablishmentAddress } from '../utils/establishments';
import { buildAdditionalInfo } from '../utils/additional-info';
import { resolveSoftwareProviderRuc } from '../utils/software-provider';
import { buildSustento, supportDocDigits } from './retention-sustento';
import { retentionSustentoCode } from '../utils/sri-sustento-codes';
import { retainedSubjectIdCheck } from '../utils/sri-id-type';

// ─── Types ────────────────────────────────────────────────────────────────────

interface RetentionTax {
  taxCode:        string;   // '1'=IR, '2'=IVA, '6'=ISD
  pctCode:        string;   // '303', '4', etc. — maps to codigoRetencion
  rate:           number;   // porcentaje de retención
  taxableBase:    number;
  retainedAmount: number;
}

interface Retention {
  seriesEstablishment?: string;
  seriesEmissionPoint?: string;
  number?: number;
  fullNumber?: string;
  date: admin.firestore.Timestamp;
  periodoFiscal: string;
  supplierName: string;
  supplierTaxId: string;
  supplierTaxIdType: string;
  // codSustento: sustento tributario, tabla 5 del ATS (01=crédito tributario IVA, 02=costo o gasto IR…)
  // codDocSustento: tipo de comprobante (01=factura, 04=nota crédito, etc.)
  supportDocType:     string;   // codDocSustento — tipo del comprobante de sustento
  supportDocCodSust?: string;   // codSustento — código de sustento tributario (ej. '01')
  supportDocNumber: string;
  supportDocDate: admin.firestore.Timestamp;
  supportDocAuth?: string;
  supportDocTotal: number;
  // pagoLocExt: '01'=local, '02'=exterior
  pagoLocExt?: string;
  tipoRegi?: string;
  paisEfecPago?: string;
  parteRel?: string;
  taxes: RetentionTax[];
  totalRetained: number;
  codigoNumerico?: string;
  accessKey?: string;
}

interface CompanySri {
  ruc: string;
  businessName: string;
  establishment: string;
  emissionPoint: string;
  environment: 'testing' | 'production';
  accountingRequired: boolean;
  regimen?: string;
  contribuyenteEspecial?: string;
}

interface Company { sri: CompanySri; }

interface SriCompanyConfig {
  razonSocial: string;
  nombreComercial?: string;
  direccionMatriz: string;
  direccionEstablecimiento: string;
  obligadoContabilidad: 'SI' | 'NO';
  contribuyenteEspecial: string;
  additionalInfoFields: Array<{ nombre: string; valor: string }>;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function calcularDigitoVerificador(clave48: string): number {
  const factores = [2, 3, 4, 5, 6, 7];
  let suma = 0;
  for (let i = clave48.length - 1, f = 0; i >= 0; i--, f++) {
    suma += parseInt(clave48[i]) * factores[f % 6];
  }
  const residuo = suma % 11;
  if (residuo === 0) return 0;
  if (residuo === 1) return 1;
  return 11 - residuo;
}

function generarCodigoNumerico(): string {
  return String(Math.floor(Math.random() * 100000000)).padStart(8, '0');
}

function extractSecuencial(fullNumber: string): string {
  const parts = fullNumber.split('-');
  return (parts[parts.length - 1] ?? '000000001').replace(/\D/g, '').padStart(9, '0');
}

// ─── Core logic ───────────────────────────────────────────────────────────────

export async function generateRetentionXmlInternal(
  retentionId: string,
  companyId: string
): Promise<{ accessKey: string; xmlUrl: string }> {
  const db  = admin.firestore();
  const now = admin.firestore.Timestamp.now();

  console.log('[generate-retention-xml] Inicio:', { retentionId, companyId });

  const retSnap = await db.doc(`companies/${companyId}/retentions/${retentionId}`).get();
  if (!retSnap.exists) throw new Error(`Retención no encontrada: ${retentionId}`);
  const retention = retSnap.data() as Retention;

  // Antes de construir la clave: con la identificación del proveedor mal, el
  // SRI la deja NO AUTORIZADA y la clave se pierde (2026-10-13). El tipo va al
  // XML como código del SRI aunque el documento diga 'RUC' o 'passport'.
  const idCheck = retainedSubjectIdCheck(retention.supplierTaxId, retention.supplierTaxIdType);
  if (idCheck.problem || !idCheck.code) {
    throw new Error(idCheck.problem ?? 'Tipo de identificación del proveedor no reconocido.');
  }
  const tipoIdSujeto = idCheck.code;
  const idSujeto     = retention.supplierTaxId.trim();

  const companySnap = await db.doc(`companies/${companyId}`).get();
  if (!companySnap.exists) throw new Error(`Empresa no encontrada: ${companyId}`);
  const company = companySnap.data() as Company;

  const sriConfigSnap = await db.doc(`companies/${companyId}/configuration/sri`).get();
  if (!sriConfigSnap.exists) throw new Error(`Configuración SRI no encontrada: ${companyId}`);
  const sriConfig = sriConfigSnap.data() as SriCompanyConfig;

  // Establecimiento y punto de emisión DEL COMPROBANTE, los de la serie con que
  // se numeró; no los de la empresa. Con dos establecimientos, usar los de la
  // empresa mandaba la sucursal al SRI como si fuera la matriz, con un
  // secuencial que la matriz ya había usado.
  const series = resolveEmissionSeries(retention, company.sri);
  const dirEstablecimiento = await resolveEstablishmentAddress(
    db, companyId, series.establishment, sriConfig.direccionEstablecimiento,
  );

  // Build access key (49 digits)
  const retDate    = retention.date.toDate();
  const fechaStr   = formatFechaClaveAccesoEC(retDate);
  const ruc        = company.sri.ruc;
  const ambiente   = company.sri.environment === 'production' ? '2' : '1';
  const serie      = `${series.establishment}${series.emissionPoint}`;
  const secuencial = extractSecuencial(retention.fullNumber ?? '001-001-000000001');
  const codigoNumerico = retention.codigoNumerico ?? generarCodigoNumerico();
  const tipoEmision    = '1';
  const codDoc         = '07'; // Comprobante de Retención

  const clave48 = fechaStr + codDoc + ruc + ambiente + serie + secuencial + codigoNumerico + tipoEmision;
  if (clave48.length !== 48) {
    throw new Error(`Clave de acceso mal construida, longitud: ${clave48.length}`);
  }
  const accessKey = clave48 + String(calcularDigitoVerificador(clave48));
  assertValidAccessKey(accessKey); // nunca continuar con una clave mal construida
  console.log('[generate-retention-xml] Clave de acceso:', accessKey);

  // Build XML
  const root = create({ version: '1.0', encoding: 'UTF-8' })
    .ele('comprobanteRetencion', { id: 'comprobante', version: '2.0.0' });

  // <infoTributaria>
  const infoTrib = root.ele('infoTributaria');
  infoTrib.ele('ambiente').txt(ambiente);
  infoTrib.ele('tipoEmision').txt(tipoEmision);
  infoTrib.ele('razonSocial').txt(sriConfig.razonSocial);
  if (sriConfig.nombreComercial) infoTrib.ele('nombreComercial').txt(sriConfig.nombreComercial);
  infoTrib.ele('ruc').txt(ruc);
  infoTrib.ele('claveAcceso').txt(accessKey);
  infoTrib.ele('codDoc').txt(codDoc);
  infoTrib.ele('estab').txt(series.establishment);
  infoTrib.ele('ptoEmi').txt(series.emissionPoint);
  infoTrib.ele('secuencial').txt(secuencial);
  infoTrib.ele('dirMatriz').txt(sriConfig.direccionMatriz);
  const leyendaRimpe = rimpeLegend(company.sri.regimen);
  if (leyendaRimpe) infoTrib.ele('contribuyenteRimpe').txt(leyendaRimpe);

  // <infoCompRetencion>
  const infoComp = root.ele('infoCompRetencion');
  infoComp.ele('fechaEmision').txt(formatFechaEmisionEC(retDate));
  infoComp.ele('dirEstablecimiento').txt(dirEstablecimiento);
  if (company.sri.contribuyenteEspecial) {
    infoComp.ele('contribuyenteEspecial').txt(company.sri.contribuyenteEspecial);
  }
  const obligado = sriConfig.obligadoContabilidad ?? (company.sri.accountingRequired ? 'SI' : 'NO');
  infoComp.ele('obligadoContabilidad').txt(obligado);
  infoComp.ele('tipoIdentificacionSujetoRetenido').txt(tipoIdSujeto);
  // parteRel (¿el proveedor es parte relacionada?) es obligatorio en la v2.0.0.
  infoComp.ele('parteRel').txt(retention.parteRel === 'SI' ? 'SI' : 'NO');
  infoComp.ele('razonSocialSujetoRetenido').txt(retention.supplierName);
  infoComp.ele('identificacionSujetoRetenido').txt(idSujeto);
  infoComp.ele('periodoFiscal').txt(retention.periodoFiscal);

  // <docsSustento> — Ficha Técnica v2.32: impuestos van DENTRO de <docSustento><retenciones>
  // El nodo <impuestos> a nivel raíz fue eliminado (era de versiones anteriores al v2.0.0)
  const docsSustento = root.ele('docsSustento');
  const docSustento  = docsSustento.ele('docSustento');

  // codSustento: código de sustento tributario, tabla 5 del ATS
  // (utils/sri-sustento-codes.ts). Vacío → '01'; uno fuera de la tabla → error.
  docSustento.ele('codSustento').txt(retentionSustentoCode(retention.supportDocCodSust));

  // codDocSustento: tipo de comprobante (01=factura, 04=nota crédito, etc.)
  docSustento.ele('codDocSustento').txt(retention.supportDocType);

  // 15 dígitos sin guiones (001-001-000000123 → 001001000000123).
  docSustento.ele('numDocSustento').txt(supportDocDigits(retention.supportDocNumber));
  docSustento.ele('fechaEmisionDocSustento').txt(formatFechaEmisionEC(retention.supportDocDate.toDate()));
  if (retention.supportDocAuth) {
    docSustento.ele('numAutDocSustento').txt(retention.supportDocAuth);
  }

  // pagoLocExt: '01'=local (Ecuador), '02'=exterior. Default '01'.
  const pagoLocExt = retention.pagoLocExt ?? '01';
  docSustento.ele('pagoLocExt').txt(pagoLocExt);

  // tipoRegi y paisEfecPago SOLO cuando pagoLocExt='02' (pago al exterior)
  if (pagoLocExt === '02') {
    docSustento.ele('tipoRegi').txt(retention.tipoRegi ?? '');
    docSustento.ele('paisEfecPago').txt(retention.paisEfecPago ?? '');
  }

  // Total sin impuestos, importe total, impuestos de la factura y pagos: el
  // XSD v2.0.0 exige los cuatro (retention-sustento.ts, 2026-10-06).
  const sustento = buildSustento(retention as unknown as Record<string, any>);
  docSustento.ele('totalSinImpuestos').txt(sustento.totalSinImpuestos.toFixed(2));
  docSustento.ele('importeTotal').txt(sustento.importeTotal.toFixed(2));
  const impuestosDoc = docSustento.ele('impuestosDocSustento');
  for (const imp of sustento.impuestos) {
    const i = impuestosDoc.ele('impuestoDocSustento');
    i.ele('codImpuestoDocSustento').txt(imp.codImpuesto);
    i.ele('codigoPorcentaje').txt(imp.codigoPorcentaje);
    i.ele('baseImponible').txt(imp.baseImponible.toFixed(2));
    i.ele('tarifa').txt(imp.tarifa.toFixed(2));
    i.ele('valorImpuesto').txt(imp.valorImpuesto.toFixed(2));
  }

  // <retenciones> — estructura correcta según Ficha Técnica v2.32
  const retenciones = docSustento.ele('retenciones');
  for (const tax of retention.taxes) {
    const ret = retenciones.ele('retencion');
    ret.ele('codigo').txt(tax.taxCode);                          // tipo impuesto: 1=IR, 2=IVA, 6=ISD
    ret.ele('codigoRetencion').txt(tax.pctCode);                 // código de retención SRI (303, 4, etc.)
    ret.ele('baseImponible').txt(tax.taxableBase.toFixed(2));
    ret.ele('porcentajeRetener').txt(tax.rate.toFixed(2));       // porcentaje (no tarifa)
    ret.ele('valorRetenido').txt(tax.retainedAmount.toFixed(2));
  }

  // <pagos> va después de <retenciones> (y de <reembolsos>, que no usamos).
  const pagos = docSustento.ele('pagos');
  for (const p of sustento.pagos) {
    const pago = pagos.ele('pago');
    pago.ele('formaPago').txt(p.formaPago);
    pago.ele('total').txt(p.total.toFixed(2));
  }

  // <infoAdicional> — los campos de la empresa, sin vacíos, y el «RUC Proveedor»
  // del sistema que exige el SRI desde el 2026-09-26 (utils/additional-info.ts).
  const infoAdicionalFields = buildAdditionalInfo({
    companyFields: sriConfig.additionalInfoFields,
    doc: {},
    company: { name: sriConfig.razonSocial, ruc },
    providerRuc: await resolveSoftwareProviderRuc(company as any),
  });
  if (infoAdicionalFields.length > 0) {
    const infoAd = root.ele('infoAdicional');
    for (const field of infoAdicionalFields) {
      infoAd.ele('campoAdicional', { nombre: field.nombre }).txt(field.valor);
    }
  }

  const xmlString = root.end({ prettyPrint: true });
  console.log('[generate-retention-xml] XML generado, longitud:', xmlString.length);

  // Upload to Storage
  const bucket  = getStorage().bucket();
  const xmlPath = `companies/${companyId}/xml/ret-${retentionId}.xml`;
  const xmlFile = bucket.file(xmlPath);
  await xmlFile.save(Buffer.from(xmlString, 'utf8'), {
    metadata: { contentType: 'application/xml' },
  });

  await xmlFile.makePublic();
  const xmlSignedUrl = `https://storage.googleapis.com/${xmlFile.bucket.name}/${xmlFile.name}`;

  await db.doc(`companies/${companyId}/retentions/${retentionId}`).update({
    codigoNumerico,
    accessKey,
    xmlUrl:    xmlSignedUrl,
    sriStatus: 'xml_generated',
    updatedAt: now,
  });

  return { accessKey, xmlUrl: xmlSignedUrl };
}

// ─── Callable function ────────────────────────────────────────────────────────

export const generateRetentionXml = onCall(async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'Debe estar autenticado.');

  const { retentionId, companyId } = request.data as { retentionId: string; companyId: string };
  if (!retentionId) throw new HttpsError('invalid-argument', 'retentionId es requerido.');
  if (!companyId)   throw new HttpsError('invalid-argument', 'companyId es requerido.');

  const callerCompanyId = request.auth.token['companyId'] as string | undefined;
  const callerRole      = request.auth.token['role']      as string | undefined;
  if (callerRole !== 'super_admin' && callerCompanyId !== companyId) {
    throw new HttpsError('permission-denied', 'No tiene permisos para esta empresa.');
  }

  try {
    return await generateRetentionXmlInternal(retentionId, companyId);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error generando XML de retención';
    throw new HttpsError('internal', message);
  }
});
