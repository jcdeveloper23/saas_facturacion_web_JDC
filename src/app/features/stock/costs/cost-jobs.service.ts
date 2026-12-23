import { Injectable, inject } from '@angular/core';
import { addDoc, getDoc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp } from '@angular/fire/firestore';

import { InventoryAccessService } from '../shared/inventory-access.service';
import { InventoryDb } from '../shared/inventory-db.service';
import { COST_JOB_STATUS_LABELS, CostJobScope, CostRecalcJob, costJobFrom } from './cost-job.model';

const NO_EDIT = 'Tu rol no tiene permiso para encargar ni cancelar recálculos de costos (Inventario › Editar).';

/** `companies/{cid}/cost-recalc-jobs` (réplica de `CostJobsRepository`). Con `getDocs`: se refresca con «Actualizar». */
@Injectable({ providedIn: 'root' })
export class CostJobsService {
  static readonly LIST_LIMIT = 50;
  static readonly MAX_PRODUCTS = 200;
  private db = inject(InventoryDb);
  private access = inject(InventoryAccessService);

  async load(): Promise<CostRecalcJob[]> {
    const snap = await getDocs(query(this.db.col('cost-recalc-jobs'), orderBy('createdAt', 'desc'), limit(CostJobsService.LIST_LIMIT)));
    return snap.docs.map(d => costJobFrom(d.id, d.data()));
  }

  async loadOne(id: string): Promise<CostRecalcJob | null> {
    const d = await getDoc(this.db.ref('cost-recalc-jobs', id));
    return d.exists() ? costJobFrom(d.id, d.data()) : null;
  }

  /** Encarga un recálculo; el servidor lo procesa. */
  async create(req: { scope: CostJobScope; familyId?: string; familyName?: string; productIds?: string[] }): Promise<void> {
    if (!this.access.canEditStock()) throw new Error(NO_EDIT);
    await addDoc(this.db.col('cost-recalc-jobs'), {
      status: 'pending',
      scope: req.scope,
      ...(req.scope === 'family' ? { familyId: req.familyId ?? '', familyName: req.familyName ?? '' } : {}),
      ...(req.scope === 'products' ? { productIds: (req.productIds ?? []).slice(0, CostJobsService.MAX_PRODUCTS) } : {}),
      createdBy: this.access.uid(),
      createdByName: this.access.userName(),
      createdAt: serverTimestamp(),
    });
  }

  /** Solo si sigue pendiente o en curso: la transacción lo vuelve a mirar. */
  cancel(id: string): Promise<void> {
    if (!this.access.canEditStock()) return Promise.reject(new Error(NO_EDIT));
    const ref = this.db.ref('cost-recalc-jobs', id);
    return runTransaction(this.db.firestore, async tx => {
      const d = await tx.get(ref);
      const status = String(d.data()?.['status'] ?? '');
      if (status !== 'pending' && status !== 'running') {
        throw new Error(`La ejecución ya está ${(COST_JOB_STATUS_LABELS[status] ?? status).toLowerCase()}.`);
      }
      tx.update(ref, { status: 'cancelled', cancelledAt: serverTimestamp() });
    });
  }
}
