import { PayrollNovelty, PayrollRun } from '../../models/payroll.models';
import { PayrollService } from '../../services/payroll.service';
import { NoveltyChanges, RolRow, RowEdits, rowChanges } from './rol-row.logic';

const MAX_CHANGES = 200;

/** Último día del mes 'AAAA-MM' como 'AAAA-MM-DD' (la fecha del rol por defecto). */
export function lastDayOf(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

/** La fecha del rol guardada (o la de por defecto). */
export const runDate = (run: PayrollRun) => run.entryDate || lastDayOf(run.period);

/** Todos los cambios de la tabla, por empleado; o el primer error. */
export function collectChanges(rows: RolRow[], edits: Record<string, RowEdits>, novelties: PayrollNovelty[]): NoveltyChanges[] | string {
  const out: NoveltyChanges[] = [];
  for (const r of rows) {
    const e = edits[r.slip.employeeId];
    if (!e) continue;
    const c = rowChanges(r, e, novelties);
    if (typeof c === 'string') return c;
    if (c.add.length || c.del.length) out.push(c);
  }
  return out;
}

/**
 * «Guardar» del Rol Pago: manda las novedades (borrar + agregar del mismo
 * empleado juntos, en tandas de hasta 200 cambios) y recalcula con la fecha.
 * Devuelve cuántos empleados cambiaron.
 */
export async function saveRol(svc: PayrollService, run: PayrollRun, changes: NoveltyChanges[], date: string): Promise<number> {
  let batch: NoveltyChanges = { add: [], del: [] };
  const flush = async () => {
    if (batch.add.length || batch.del.length) await svc.saveNovelties(run.period, batch.add, batch.del);
    batch = { add: [], del: [] };
  };
  for (const c of changes) {
    if (batch.add.length + batch.del.length + c.add.length + c.del.length > MAX_CHANGES) await flush();
    batch.add.push(...c.add);
    batch.del.push(...c.del);
  }
  await flush();
  await svc.recalculate(run.id, date !== runDate(run) ? date : undefined);
  return changes.length;
}
