import { SRI_STATUS_COLORS, SRI_STATUS_LABELS } from '../../invoices/models/invoice.interface';

/** `draft`, `progress`, `authorized`, `rejected` o `void`: los grupos de la lista (como `WaybillView.group`). */
export type WaybillGroup = 'draft' | 'progress' | 'authorized' | 'rejected' | 'void';

export function waybillGroup(d: any): WaybillGroup {
  const status = String(d?.status ?? 'draft');
  const sri = String(d?.sriStatus ?? '');
  if (status === 'void' || d?.isVoid === true) return 'void';
  if (status === 'draft') return 'draft';
  if (sri === 'authorized') return 'authorized';
  if (sri === 'rejected' || sri === 'invalid_data') return 'rejected';
  return 'progress';
}

export const WAYBILL_GROUP_LABELS: Record<WaybillGroup, string> = {
  draft: 'Borradores', progress: 'En trámite', authorized: 'Autorizadas', rejected: 'Rechazadas', void: 'Anuladas',
};

/** Etiqueta y color de una guía: borrador y anulada son suyos; lo demás, el estado del SRI. */
export function waybillBadge(d: any): { label: string; color: string } {
  const g = waybillGroup(d);
  if (g === 'void') return { label: 'Anulada', color: 'danger' };
  if (g === 'draft') return { label: 'Borrador', color: 'secondary' };
  const sri = String(d?.sriStatus ?? '') as keyof typeof SRI_STATUS_LABELS;
  if (!sri) return { label: 'Enviando al SRI', color: 'info' };
  return { label: SRI_STATUS_LABELS[sri] ?? sri, color: SRI_STATUS_COLORS[sri] ?? 'secondary' };
}

/** Los mensajes del SRI en texto. */
export function sriMessages(d: any): string[] {
  return (Array.isArray(d?.sriMessages) ? d.sriMessages : []).map((m: any) =>
    m && typeof m === 'object'
      ? [m.identificador, m.mensaje, m.informacionAdicional].filter(t => t != null && String(t).trim()).join(' · ')
      : String(m));
}

export function recipientsLabel(d: any): string {
  const names: string[] = (Array.isArray(d?.recipientNames) ? d.recipientNames : []).map(String);
  if (!names.length) return '';
  return names.length === 1 ? names[0] : `${names[0]} y ${names.length - 1} más`;
}
