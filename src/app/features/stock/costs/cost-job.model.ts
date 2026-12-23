import { Timestamp } from '@angular/fire/firestore';

/**
 * Una ejecución del recálculo de costos en segundo plano (contrato G,
 * réplica de `cost_recalc_job.dart`): `companies/{cid}/cost-recalc-jobs/{id}`.
 * La pantalla la crea en `pending`; un trigger del servidor la procesa
 * (`running` → `done` | `error`). Cancelar = `status: 'cancelled'` mientras
 * esté pendiente o en curso.
 */
export type CostJobStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled';
export type CostJobScope = 'all' | 'family' | 'products';

export interface CostRecalcResult { productId: string; sku: string; name: string; before: number; after: number; }

export interface CostRecalcJob {
  id: string;
  status: string;
  scope: string;
  familyId: string;
  familyName: string;
  productIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt: Date | null;
  startedAt: Date | null;
  processedAt: Date | null;
  total: number | null;
  processed: number | null;
  changed: number | null;
  error: string;
  results: CostRecalcResult[];
}

export const COST_JOB_STATUS_LABELS: Record<string, string> = {
  pending: 'Pendiente', running: 'En proceso', done: 'Terminado', error: 'Error', cancelled: 'Cancelado',
};

export const COST_JOB_STATUS_COLORS: Record<string, string> = {
  pending: 'secondary', running: 'info', done: 'success', error: 'danger', cancelled: 'dark',
};

const date = (v: unknown): Date | null => (v instanceof Timestamp ? v.toDate() : null);
const int = (v: unknown): number | null => (typeof v === 'number' ? Math.trunc(v) : null);
const dbl = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return isFinite(n) ? n : 0;
};

export function costJobFrom(id: string, m: any): CostRecalcJob {
  return {
    id,
    status: String(m?.status ?? 'pending'),
    scope: String(m?.scope ?? 'all'),
    familyId: String(m?.familyId ?? ''),
    familyName: String(m?.familyName ?? ''),
    productIds: Array.isArray(m?.productIds) ? m.productIds.map((p: unknown) => String(p)) : [],
    createdBy: String(m?.createdBy ?? ''),
    createdByName: String(m?.createdByName ?? ''),
    createdAt: date(m?.createdAt),
    startedAt: date(m?.startedAt),
    processedAt: date(m?.processedAt),
    total: int(m?.total),
    processed: int(m?.processed),
    changed: int(m?.changed),
    error: String(m?.error ?? ''),
    results: (Array.isArray(m?.results) ? m.results : []).filter((r: unknown) => r && typeof r === 'object').map((r: any) => ({
      productId: String(r.productId ?? ''), sku: String(r.sku ?? ''), name: String(r.name ?? ''),
      before: dbl(r.before), after: dbl(r.after),
    })),
  };
}

export const canCancelJob = (j: CostRecalcJob) => j.status === 'pending' || j.status === 'running';

export const jobStatusLabel = (j: CostRecalcJob) => COST_JOB_STATUS_LABELS[j.status] ?? j.status;

export function jobScopeLabel(j: CostRecalcJob): string {
  if (j.scope === 'family') return `Categoría ${j.familyName || j.familyId}`;
  if (j.scope === 'products') return `${j.productIds.length} artículo${j.productIds.length === 1 ? '' : 's'}`;
  return 'Todos los artículos';
}

/** «Procesados 120 de 341 · 15 cambiaron», o el error. */
export function jobDetail(j: CostRecalcJob): string {
  if (j.status === 'error' && j.error) return j.error;
  const parts: string[] = [];
  if (j.processed != null || j.total != null) parts.push(`Procesados ${j.processed ?? 0}${j.total == null ? '' : ' de ' + j.total}`);
  if (j.changed != null) parts.push(`${j.changed} cambiaron`);
  if (parts.length) return parts.join(' · ');
  return j.status === 'pending' ? 'En cola' : '—';
}
