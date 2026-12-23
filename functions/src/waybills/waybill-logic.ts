// ─── Guía de remisión (codDoc 06): lógica pura ───────────────────────────────
//
// 2026-12-23. Sin Firestore, para probarla sola. La usan `emitWaybill`, el
// trigger `onWaybillEmit` y el generador del XML.
//
// El borrador lo guarda Conectate en `companies/{cid}/waybills/{id}`
// (weworkcloudweb, lib/features/accounting/inventory/waybills/). Los campos
// del SRI llevan el nombre de su etiqueta en el XSD v1.1.0; los demás, los de
// las otras colecciones de FacturaEc (seriesEstablishment, status, isVoid…).
//
// Reglas: ficha técnica offline v2.34 (docs/), «Formato XML guía de remisión»
// versión 1.1.0 y tabla 15. Más estrictas que el cliente en dos puntos:
//  · rucTransportista: máximo 13 caracteres (XSD), no 20.
//  · identificacionDestinatario: obligatoria (ficha y tabla 15), también con
//    pasaporte o identificación del exterior.
//  · fechaIniTransporte no puede ser anterior a la fecha de emisión (error 82
//    del SRI, «Error en la fecha de inicio de transporte»).

export const WAYBILL_ROLES = ['admin', 'accountant', 'seller'] as const;

/** Tabla 6 del SRI admitida para transportista y destinatario. */
export const WAYBILL_ID_TYPES = ['04', '05', '06', '08'] as const;

/** Tabla 3: comprobantes que pueden sustentar el traslado. */
export const WAYBILL_SUPPORT_DOC_CODES = ['01', '03', '04', '05', '07'] as const;

export function canIssueWaybill(role: string | undefined): boolean {
  return role === 'super_admin' || (WAYBILL_ROLES as readonly string[]).includes(String(role ?? ''));
}

/** Clave del contador `counters/waybills`: por punto y año, `{estab}_{pto}_{año}`. */
export function waybillCounterKey(establishment: string, emissionPoint: string, year: number): string {
  return `${establishment}_${emissionPoint}_${year}`;
}

export function waybillFullNumber(establishment: string, emissionPoint: string, sequential: number): string {
  return `${establishment}-${emissionPoint}-${String(sequential).padStart(9, '0')}`;
}

/** Timestamp de Firestore, Date o texto ISO → Date (o null). */
export function toDate(v: unknown): Date | null {
  if (v == null || v === '') return null;
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  const anyV = v as any;
  if (typeof anyV?.toDate === 'function') {
    const d = anyV.toDate();
    return d instanceof Date && !isNaN(d.getTime()) ? d : null;
  }
  if (typeof v === 'string' || typeof v === 'number') {
    const d = new Date(v);
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** El día en Ecuador como número AAAAMMDD, para comparar fechas sin hora. */
export function ecuadorDayKey(d: Date): number {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d); // AAAA-MM-DD
  return Number(p.replace(/-/g, ''));
}

/** El año en Ecuador (UTC−5), no el del servidor. */
export function ecuadorYear(d: Date): number {
  return Math.floor(ecuadorDayKey(d) / 10000);
}

const s = (v: unknown) => String(v ?? '').trim();
const num = (v: unknown) => (typeof v === 'number' ? v : Number(String(v ?? '').replace(',', '.')));

function idProblem(type: string, id: string, who: string): string | null {
  if (!id) return `Falta la identificación ${who}.`;
  if (!(WAYBILL_ID_TYPES as readonly string[]).includes(type)) {
    return `El tipo de identificación ${who} no es válido (04 RUC, 05 cédula, 06 pasaporte, 08 exterior).`;
  }
  if (type === '04' && !/^\d{13}$/.test(id)) return `El RUC ${who} tiene que tener 13 dígitos.`;
  if (type === '05' && !/^\d{10}$/.test(id)) return `La cédula ${who} tiene que tener 10 dígitos.`;
  return null;
}

function tooLong(value: string, max: number, label: string): string | null {
  return value.length > max ? `${label} pasa de ${max} caracteres.` : null;
}

/**
 * Qué impide emitir la guía, o null si cumple el XSD 1.1.0.
 *
 * [issueDate] es la fecha de emisión (la que va en la clave de acceso). Si se
 * omite no se compara con el inicio del transporte (el trigger revalida una
 * guía ya numerada, cuyo día de emisión ya quedó fijo).
 */
export function waybillProblem(d: Record<string, any>, issueDate?: Date): string | null {
  if (!/^\d{3}$/.test(s(d['seriesEstablishment'])) || !/^\d{3}$/.test(s(d['seriesEmissionPoint']))) {
    return 'Elige el punto de emisión.';
  }

  const dirPartida = s(d['dirPartida']);
  if (!dirPartida) return 'Falta la dirección de partida.';
  const p1 = tooLong(dirPartida, 300, 'La dirección de partida'); if (p1) return p1;

  const transportista = s(d['razonSocialTransportista']);
  if (!transportista) return 'Falta el nombre del transportista.';
  const p2 = tooLong(transportista, 300, 'El nombre del transportista'); if (p2) return p2;
  const rucT = s(d['rucTransportista']);
  const p3 = idProblem(s(d['tipoIdentificacionTransportista']), rucT, 'del transportista'); if (p3) return p3;
  if (rucT.length > 13) return 'La identificación del transportista pasa de 13 caracteres (límite del SRI).';

  const placa = s(d['placa']);
  if (!placa) return 'Falta la placa del vehículo.';
  const p4 = tooLong(placa, 20, 'La placa'); if (p4) return p4;

  const ini = toDate(d['fechaIniTransporte']);
  const fin = toDate(d['fechaFinTransporte']);
  if (!ini) return 'Falta la fecha de inicio del transporte.';
  if (!fin) return 'Falta la fecha de fin del transporte.';
  if (ecuadorDayKey(fin) < ecuadorDayKey(ini)) {
    return 'La fecha de fin del transporte no puede ser anterior a la de inicio.';
  }
  if (issueDate && ecuadorDayKey(ini) < ecuadorDayKey(issueDate)) {
    return 'La fecha de inicio del transporte no puede ser anterior a hoy (fecha de emisión de la guía). Cámbiala y vuelve a emitir.';
  }

  const notes = s(d['notes']);
  const p5 = tooLong(notes, 300, 'La observación'); if (p5) return p5;

  const destinatarios = Array.isArray(d['destinatarios']) ? d['destinatarios'] : [];
  if (!destinatarios.length) return 'Agrega al menos un destinatario.';
  for (const r of destinatarios) {
    const e = recipientProblem(r ?? {});
    if (e) return e;
  }
  return null;
}

function recipientProblem(r: Record<string, any>): string | null {
  const nombre = s(r['razonSocialDestinatario']);
  if (!nombre) return 'Falta la razón social de un destinatario.';
  const p0 = tooLong(nombre, 300, `La razón social de «${nombre.slice(0, 30)}»`); if (p0) return p0;

  const id = s(r['identificacionDestinatario']);
  if (!id) return `Falta la identificación de «${nombre}».`;
  if (id.length > 20) return `La identificación de «${nombre}» pasa de 20 caracteres.`;
  const tipo = s(r['tipoIdentificacionDestinatario']);
  if (tipo) {
    const p = idProblem(tipo, id, `de «${nombre}»`);
    if (p) return p;
  }

  const dir = s(r['dirDestinatario']);
  if (!dir) return `Falta la dirección de destino de «${nombre}».`;
  const p1 = tooLong(dir, 300, `La dirección de «${nombre}»`); if (p1) return p1;
  const motivo = s(r['motivoTraslado']);
  if (!motivo) return `Falta el motivo del traslado de «${nombre}».`;
  const p2 = tooLong(motivo, 300, `El motivo de «${nombre}»`); if (p2) return p2;
  const p3 = tooLong(s(r['ruta']), 300, `La ruta de «${nombre}»`); if (p3) return p3;
  const est = s(r['codEstabDestino']);
  if (est && !/^\d{3}$/.test(est)) return `El establecimiento de destino de «${nombre}» son tres dígitos (p. ej. 001).`;
  const dau = s(r['docAduaneroUnico']);
  if (dau && dau.length > 20) return `El documento aduanero de «${nombre}» pasa de 20 caracteres.`;

  const numDoc = s(r['numDocSustento']);
  if (numDoc) {
    const cod = s(r['codDocSustento']) || '01';
    if (!(WAYBILL_SUPPORT_DOC_CODES as readonly string[]).includes(cod)) {
      return `El tipo de documento de sustento de «${nombre}» no es válido.`;
    }
    if (!/^\d{3}-\d{3}-\d{9}$/.test(numDoc)) {
      return `El número de la factura de «${nombre}» tiene la forma 001-001-000000001.`;
    }
    if (!/^(\d{10}|\d{37}|\d{49})$/.test(s(r['numAutDocSustento']))) {
      return `La factura de «${nombre}» no tiene un número de autorización válido.`;
    }
    if (!toDate(r['fechaEmisionDocSustento'])) return `Falta la fecha de la factura de «${nombre}».`;
  }

  const detalles = Array.isArray(r['detalles']) ? r['detalles'] : [];
  if (!detalles.length) return `Agrega al menos un artículo para «${nombre}».`;
  for (const i of detalles) {
    const desc = s(i?.['descripcion']);
    if (!desc) return 'Cada artículo necesita su descripción.';
    if (desc.length > 300) return `La descripción de «${desc.slice(0, 20)}…» pasa de 300 caracteres.`;
    if (s(i?.['codigoInterno']).length > 25) return `El código de «${desc}» pasa de 25 caracteres.`;
    if (s(i?.['codigoAdicional']).length > 25) return `El código adicional de «${desc}» pasa de 25 caracteres.`;
    const q = num(i?.['cantidad']);
    if (!isFinite(q) || q <= 0) return `La cantidad de «${desc}» tiene que ser mayor que cero.`;
    if (q >= 1e12) return `La cantidad de «${desc}» es demasiado grande.`;
  }
  return null;
}

/** Los correos de los destinatarios, sin repetir. Admite varios separados por coma o punto y coma. */
export function waybillRecipientEmails(d: Record<string, any>): string[] {
  const out = new Set<string>();
  for (const r of Array.isArray(d['destinatarios']) ? d['destinatarios'] : []) {
    for (const e of s(r?.['emailDestinatario']).split(/[,;\s]+/)) {
      const v = e.trim().toLowerCase();
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) out.add(v);
    }
  }
  return [...out];
}

/** Lo que el trigger exige para mandarla al SRI: emitida y sin estado del SRI. */
export function isWaybillReadyToEmit(d: Record<string, any>): boolean {
  return d['status'] === 'issued' && d['isVoid'] !== true && !d['sriStatus'];
}

/** Autorizada y sin RIDE ni nadie haciéndolo: toca RIDE y correo. */
export function isWaybillAuthorizedWithoutRide(d: Record<string, any>): boolean {
  return d['status'] === 'issued'
    && d['isVoid'] !== true
    && d['sriStatus'] === 'authorized'
    && !d['pdfUrl']
    && !d['rideStartedAt'];
}

/**
 * ¿Deja el plan emitir otra guía este mes?
 * Convención de checkPlanLimit: -1 ilimitado, 0 no incluido, >0 tope mensual;
 * sin planLimits (empresa antigua) o sin el campo, se permite.
 */
export function waybillPlanProblem(
  planLimits: Record<string, any> | null | undefined,
  usage: Record<string, any> | null | undefined,
): string | null {
  if (!planLimits) return null;
  const sri = planLimits['sri'] ?? {};
  const remissions = sri['remissionsPerMonth'];
  if (typeof remissions === 'number') {
    if (remissions === 0) return 'Tu plan no incluye guías de remisión.';
    const used = Number(usage?.['remissionsEmitted'] ?? 0);
    if (remissions > 0 && used >= remissions) {
      return `Llegaste al límite de tu plan: ${used}/${remissions} guías de remisión este mes.`;
    }
  }
  const total = sri['totalSriDocsPerMonth'];
  if (typeof total === 'number' && total > 0) {
    const used = Number(usage?.['totalSriDocsEmitted'] ?? 0);
    if (used >= total) return `Llegaste al límite de comprobantes electrónicos de tu plan: ${used}/${total} este mes.`;
  }
  return null;
}

/** Periodo del contador de uso (`usage/{AAAA-MM}`), igual que los demás triggers. */
export function usagePeriod(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}
