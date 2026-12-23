import { Timestamp } from '@angular/fire/firestore';

import {
  WaybillRecipient, filledItems, recipientFromMap, recipientProblem, recipientToMap, toDateOrNull, waybillDay,
  waybillIdProblem
} from './waybill.model';

/** La cabecera y los destinatarios de una guía en edición (réplica de `WaybillDraft` de Conectate). */
export interface WaybillDraft {
  establishment: string;
  emissionPoint: string;
  dirPartida: string;
  razonSocialTransportista: string;
  tipoIdentificacionTransportista: string;
  rucTransportista: string;
  placa: string;
  fechaIniTransporte: Date;
  fechaFinTransporte: Date;
  notes: string;
  recipients: WaybillRecipient[];
}

export function blankDraft(): WaybillDraft {
  const today = waybillDay(new Date());
  return {
    establishment: '001', emissionPoint: '001', dirPartida: '', razonSocialTransportista: '',
    tipoIdentificacionTransportista: '05', rucTransportista: '', placa: '',
    fechaIniTransporte: today, fechaFinTransporte: today, notes: '', recipients: [],
  };
}

export function draftFromDocument(m: any): WaybillDraft {
  const ini = toDateOrNull(m?.fechaIniTransporte) ?? new Date();
  return {
    establishment: String(m?.seriesEstablishment ?? '001'),
    emissionPoint: String(m?.seriesEmissionPoint ?? '001'),
    dirPartida: String(m?.dirPartida ?? ''),
    razonSocialTransportista: String(m?.razonSocialTransportista ?? ''),
    tipoIdentificacionTransportista: String(m?.tipoIdentificacionTransportista ?? '05'),
    rucTransportista: String(m?.rucTransportista ?? ''),
    placa: String(m?.placa ?? ''),
    fechaIniTransporte: waybillDay(ini),
    fechaFinTransporte: waybillDay(toDateOrNull(m?.fechaFinTransporte) ?? ini),
    notes: String(m?.notes ?? ''),
    recipients: (Array.isArray(m?.destinatarios) ? m.destinatarios : []).map(recipientFromMap),
  };
}

export const pointKey = (d: WaybillDraft) => `${d.establishment}-${d.emissionPoint}`;
export const itemCount = (d: WaybillDraft) => d.recipients.reduce((s, r) => s + filledItems(r).length, 0);

/** Qué falta para emitirla, o null. Las mismas reglas que aplica `emitWaybill`. */
export function draftProblem(d: WaybillDraft): string | null {
  if (!/^\d{3}$/.test(d.establishment) || !/^\d{3}$/.test(d.emissionPoint)) return 'Elige el punto de emisión.';
  if (!d.dirPartida.trim()) return 'Falta la dirección de partida.';
  if (d.dirPartida.trim().length > 300) return 'La dirección de partida pasa de 300 caracteres.';
  if (!d.razonSocialTransportista.trim()) return 'Falta el nombre del transportista.';
  if (d.razonSocialTransportista.trim().length > 300) return 'El nombre del transportista pasa de 300 caracteres.';
  const id = waybillIdProblem(d.tipoIdentificacionTransportista, d.rucTransportista, 'del transportista');
  if (id) return id;
  const p = d.placa.trim();
  if (!p) return 'Falta la placa del vehículo.';
  if (p.length > 20) return 'La placa pasa de 20 caracteres.';
  if (d.fechaFinTransporte < d.fechaIniTransporte) return 'La fecha de fin del transporte no puede ser anterior a la de inicio.';
  if (!d.recipients.length) return 'Agrega al menos un destinatario.';
  for (const r of d.recipients) { const e = recipientProblem(r); if (e) return e; }
  if (d.notes.trim().length > 300) return 'La observación pasa de 300 caracteres.';
  return null;
}

/** Los campos que escribe el cliente. Nada del servidor (número, clave, autorización, `sriStatus`). */
export function draftToDocument(d: WaybillDraft, uid: string, newId: () => string, now: Date): Record<string, unknown> {
  return {
    seriesCode: pointKey(d),
    seriesEstablishment: d.establishment,
    seriesEmissionPoint: d.emissionPoint,
    fiscalYear: String(now.getFullYear()),
    date: Timestamp.fromDate(now),
    dirPartida: d.dirPartida.trim(),
    razonSocialTransportista: d.razonSocialTransportista.trim(),
    tipoIdentificacionTransportista: d.tipoIdentificacionTransportista,
    rucTransportista: d.rucTransportista.trim(),
    placa: d.placa.trim().toUpperCase(),
    fechaIniTransporte: Timestamp.fromDate(waybillDay(d.fechaIniTransporte)),
    fechaFinTransporte: Timestamp.fromDate(waybillDay(d.fechaFinTransporte)),
    destinatarios: d.recipients.map(r => recipientToMap(r, newId)),
    recipientCount: d.recipients.length,
    itemCount: itemCount(d),
    recipientNames: d.recipients.map(r => r.razonSocialDestinatario.trim()),
    invoiceIds: d.recipients.map(r => r.invoiceId).filter(Boolean),
    ...(d.notes.trim() ? { notes: d.notes.trim() } : {}),
    status: 'draft',
    isVoid: false,
    source: 'facturaec',
    updatedBy: uid,
  };
}
