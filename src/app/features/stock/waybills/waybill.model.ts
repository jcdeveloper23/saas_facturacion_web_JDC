import { Timestamp } from '@angular/fire/firestore';

import { num } from '../shared/inventory-math';

/**
 * Guía de remisión (codDoc 06, XSD v1.1.0 del SRI). Contrato compartido con
 * Conectate (`inventory/waybills/`, 2026-12-23): vive en
 * `companies/{cid}/waybills`; el cliente la guarda en borrador
 * (`status: 'draft'`, sin número) y la callable `emitWaybill` la numera
 * (`counters/waybills`), la pasa a `issued` y el servidor genera el XML,
 * firma, envía al SRI, arma el RIDE y la manda por correo. Los campos del SRI
 * llevan el nombre de su etiqueta del XSD. No lleva precios ni mueve stock.
 */

/** Tabla 6 del SRI: tipos de identificación. */
export const WAYBILL_ID_TYPES: Record<string, string> = {
  '04': 'RUC', '05': 'Cédula', '06': 'Pasaporte', '08': 'Identificación del exterior',
};
export const WAYBILL_ID_TYPE_CODES = Object.keys(WAYBILL_ID_TYPES);

export const FREQUENT_TRANSFER_REASONS = [
  'Venta', 'Traslado entre establecimientos de la empresa', 'Devolución', 'Consignación', 'Exportación', 'Importación',
];

export function waybillIdTypeCode(raw: string): string {
  const t = raw.trim().toUpperCase();
  if (WAYBILL_ID_TYPES[t]) return t;
  if (t === 'RUC') return '04';
  if (['CI', 'CEDULA', 'CÉDULA'].includes(t)) return '05';
  if (['PASAPORTE', 'PASSPORT'].includes(t)) return '06';
  if (['EXTERIOR', 'FOREIGN'].includes(t)) return '08';
  return '05';
}

export function waybillIdProblem(type: string, id: string, who: string): string | null {
  const v = id.trim();
  if (!v) return `Falta la identificación ${who}.`;
  if (v.length > 20) return `La identificación ${who} pasa de 20 caracteres.`;
  if (type === '04' && !/^\d{13}$/.test(v)) return `El RUC ${who} tiene que tener 13 dígitos.`;
  if (type === '05' && !/^\d{10}$/.test(v)) return `La cédula ${who} tiene que tener 10 dígitos.`;
  return null;
}

/** El SRI admite hasta seis decimales en la cantidad. */
export const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export function toDateOrNull(v: unknown): Date | null {
  if (!v) return null;
  if (v instanceof Date) return v;
  if (v instanceof Timestamp) return v.toDate();
  if (typeof (v as any)?.toDate === 'function') return (v as any).toDate();
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? null : d;
}

/** Solo el día, a mediodía: el SRI pide `dd/mm/aaaa`. */
export const waybillDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12);

export interface WaybillItem {
  codigoInterno: string;
  codigoAdicional: string;
  descripcion: string;
  cantidad: number;
  productId: string;
}

export const blankItem = (): WaybillItem => ({ codigoInterno: '', codigoAdicional: '', descripcion: '', cantidad: 0, productId: '' });
export const isBlankItem = (i: WaybillItem) => !i.descripcion.trim() && !i.codigoInterno.trim() && i.cantidad === 0;

export function itemProblem(i: WaybillItem): string | null {
  const d = i.descripcion.trim();
  if (!d) return 'Cada artículo necesita su descripción.';
  if (d.length > 300) return `La descripción de «${d.substring(0, 20)}…» pasa de 300 caracteres.`;
  if (i.codigoInterno.trim().length > 25) return `El código de «${d}» pasa de 25 caracteres.`;
  if (i.codigoAdicional.trim().length > 25) return `El código adicional de «${d}» pasa de 25 caracteres.`;
  if (i.cantidad <= 0) return `La cantidad de «${d}» tiene que ser mayor que cero.`;
  return null;
}

export interface WaybillRecipient {
  identificacionDestinatario: string;
  tipoIdentificacionDestinatario: string;
  razonSocialDestinatario: string;
  dirDestinatario: string;
  emailDestinatario: string;
  motivoTraslado: string;
  ruta: string;
  codEstabDestino: string;
  /** Sustento: una factura de la empresa ya autorizada (codDoc 01). */
  invoiceId: string;
  numDocSustento: string;
  numAutDocSustento: string;
  fechaEmisionDocSustento: Date | null;
  items: WaybillItem[];
}

export const blankRecipient = (): WaybillRecipient => ({
  identificacionDestinatario: '', tipoIdentificacionDestinatario: '05', razonSocialDestinatario: '', dirDestinatario: '',
  emailDestinatario: '', motivoTraslado: '', ruta: '', codEstabDestino: '', invoiceId: '', numDocSustento: '',
  numAutDocSustento: '', fechaEmisionDocSustento: null, items: [blankItem()],
});

const s = (v: unknown) => (v == null ? '' : String(v));

export function recipientFromMap(m: any): WaybillRecipient {
  return {
    identificacionDestinatario: s(m?.identificacionDestinatario),
    tipoIdentificacionDestinatario: s(m?.tipoIdentificacionDestinatario) || '05',
    razonSocialDestinatario: s(m?.razonSocialDestinatario),
    dirDestinatario: s(m?.dirDestinatario),
    emailDestinatario: s(m?.emailDestinatario),
    motivoTraslado: s(m?.motivoTraslado),
    ruta: s(m?.ruta),
    codEstabDestino: s(m?.codEstabDestino),
    invoiceId: s(m?.invoiceId),
    numDocSustento: s(m?.numDocSustento),
    numAutDocSustento: s(m?.numAutDocSustento),
    fechaEmisionDocSustento: toDateOrNull(m?.fechaEmisionDocSustento),
    items: (Array.isArray(m?.detalles) ? m.detalles : []).map((i: any) => ({
      codigoInterno: s(i?.codigoInterno), codigoAdicional: s(i?.codigoAdicional), descripcion: s(i?.descripcion),
      cantidad: num(i?.cantidad), productId: s(i?.productId),
    })),
  };
}

/** Cliente y líneas de una factura autorizada (`customer*`, `lines[].sku/description/quantity`). */
export function recipientFromInvoice(invoiceId: string, f: any): WaybillRecipient {
  const items: WaybillItem[] = (Array.isArray(f?.lines) ? f.lines : [])
    .filter((l: any) => s(l?.description).trim())
    .map((l: any) => {
      const sku = s(l?.productSku ?? l?.sku).trim();
      return {
        codigoInterno: sku === 'SIN-CODIGO' ? '' : sku, codigoAdicional: '',
        descripcion: s(l.description).trim(), cantidad: num(l?.quantity), productId: s(l?.productId),
      };
    });
  return {
    ...blankRecipient(),
    identificacionDestinatario: s(f?.customerTaxId),
    tipoIdentificacionDestinatario: waybillIdTypeCode(s(f?.customerTaxIdType)),
    razonSocialDestinatario: s(f?.customerName),
    dirDestinatario: s(f?.customerAddress),
    emailDestinatario: s(f?.customerEmail),
    motivoTraslado: 'Venta',
    invoiceId,
    numDocSustento: s(f?.fullNumber),
    numAutDocSustento: s(f?.authorizationNumber),
    fechaEmisionDocSustento: toDateOrNull(f?.date),
    items: items.length ? items : [blankItem()],
  };
}

export const filledItems = (r: WaybillRecipient) => r.items.filter(i => !isBlankItem(i));
export const hasSustento = (r: WaybillRecipient) => !!r.numDocSustento.trim();

export function recipientProblem(r: WaybillRecipient): string | null {
  const name = r.razonSocialDestinatario.trim();
  if (!name) return 'Falta la razón social de un destinatario.';
  if (name.length > 300) return `La razón social de «${name}» pasa de 300 caracteres.`;
  const id = r.identificacionDestinatario.trim();
  if (id.length > 20) return `La identificación de «${name}» pasa de 20 caracteres.`;
  if (r.tipoIdentificacionDestinatario === '04' && !/^\d{13}$/.test(id)) return `El RUC de «${name}» tiene que tener 13 dígitos.`;
  if (r.tipoIdentificacionDestinatario === '05' && !/^\d{10}$/.test(id)) return `La cédula de «${name}» tiene que tener 10 dígitos.`;
  if (!r.dirDestinatario.trim()) return `Falta la dirección de destino de «${name}».`;
  if (r.dirDestinatario.trim().length > 300) return `La dirección de «${name}» pasa de 300 caracteres.`;
  if (!r.motivoTraslado.trim()) return `Falta el motivo del traslado de «${name}».`;
  if (r.motivoTraslado.trim().length > 300) return `El motivo de «${name}» pasa de 300 caracteres.`;
  if (r.ruta.trim().length > 300) return `La ruta de «${name}» pasa de 300 caracteres.`;
  const est = r.codEstabDestino.trim();
  if (est && !/^\d{3}$/.test(est)) return `El establecimiento de destino de «${name}» son tres dígitos (p. ej. 001).`;
  if (hasSustento(r)) {
    if (!/^\d{3}-\d{3}-\d{9}$/.test(r.numDocSustento.trim())) return `El número de la factura de «${name}» tiene la forma 001-001-000000001.`;
    if (!/^(\d{10}|\d{37}|\d{49})$/.test(r.numAutDocSustento.trim())) return `La factura de «${name}» no tiene un número de autorización válido.`;
    if (!r.fechaEmisionDocSustento) return `Falta la fecha de la factura de «${name}».`;
  }
  const items = filledItems(r);
  if (!items.length) return `Agrega al menos un artículo para «${name}».`;
  for (const i of items) { const p = itemProblem(i); if (p) return p; }
  return null;
}

export function recipientToMap(r: WaybillRecipient, newId: () => string): Record<string, unknown> {
  const t = (v: string) => v.trim();
  return {
    id: newId(),
    ...(t(r.identificacionDestinatario) ? {
      identificacionDestinatario: t(r.identificacionDestinatario),
      tipoIdentificacionDestinatario: r.tipoIdentificacionDestinatario,
    } : {}),
    razonSocialDestinatario: t(r.razonSocialDestinatario),
    dirDestinatario: t(r.dirDestinatario),
    ...(t(r.emailDestinatario) ? { emailDestinatario: t(r.emailDestinatario) } : {}),
    motivoTraslado: t(r.motivoTraslado),
    ...(t(r.ruta) ? { ruta: t(r.ruta) } : {}),
    ...(t(r.codEstabDestino) ? { codEstabDestino: t(r.codEstabDestino) } : {}),
    ...(hasSustento(r) ? {
      codDocSustento: '01',
      numDocSustento: t(r.numDocSustento),
      numAutDocSustento: t(r.numAutDocSustento),
      fechaEmisionDocSustento: r.fechaEmisionDocSustento ? Timestamp.fromDate(r.fechaEmisionDocSustento) : null,
      ...(r.invoiceId ? { invoiceId: r.invoiceId } : {}),
    } : {}),
    detalles: filledItems(r).map(i => ({
      id: newId(),
      ...(t(i.codigoInterno) ? { codigoInterno: t(i.codigoInterno) } : {}),
      ...(t(i.codigoAdicional) ? { codigoAdicional: t(i.codigoAdicional) } : {}),
      descripcion: t(i.descripcion),
      cantidad: round6(i.cantidad),
      ...(i.productId ? { productId: i.productId } : {}),
    })),
  };
}
