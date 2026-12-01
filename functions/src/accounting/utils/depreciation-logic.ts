// ─── Depreciación mensual (lógica pura) ───────────────────────────────────────
//
// Fecha del asiento, mes a procesar y consolidación de líneas por cuenta y
// centro de costo. La usan runMonthlyDepreciation (programada) y
// runDepreciationForMonth (callable) a través de processDepreciationForCompany.

import { ecuadorNoon } from '../../utils/sri-xml-import';

export interface DepreciableAsset {
  expenseAccountCode: string;
  expenseAccountName: string;
  accDepreciationAccountCode: string;
  accDepreciationAccountName: string;
  costCenterId?: string | null;
  costCenterName?: string | null;
}

export interface DepreciationLine {
  id: string;
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  costCenterId: string | null;
  costCenterName: string | null;
  description: string;
}

function round2(n: number): number { return Math.round(n * 100) / 100; }

/** 'YYYY-MM' */
export function depreciationMonthKey(year: number, month: number): string {
  return year + '-' + String(month).padStart(2, '0');
}

/**
 * Fecha del asiento: el ÚLTIMO día del mes depreciado a las 12:00 de Ecuador
 * (17:00 UTC), igual que el resto de asientos (`ecuadorNoon`). Antes se usaba
 * `new Date(year, month - 1, 1)` en hora del servidor (UTC): en Ecuador el
 * asiento de noviembre salía el 31/10 a las 19:00 y caía en el mes anterior.
 */
export function depreciationEntryDate(year: number, month: number): Date {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return ecuadorNoon({ y: year, m: month, d: lastDay });
}

/**
 * Mes a procesar por la programada: el anterior al mes en curso EN ECUADOR
 * (UTC-5 fijo, sin horario de verano). A la hora de la programada (día 1,
 * 06:00 Ecuador = 11:00 UTC) da lo mismo que en UTC; así no depende del reloj
 * del servidor.
 */
export function previousMonthInEcuador(now: Date): { year: number; month: number; monthKey: string } {
  const ec = new Date(now.getTime() - 5 * 3_600_000);
  const prev = new Date(Date.UTC(ec.getUTCFullYear(), ec.getUTCMonth() - 1, 1));
  const year = prev.getUTCFullYear();
  const month = prev.getUTCMonth() + 1;
  return { year, month, monthKey: depreciationMonthKey(year, month) };
}

/**
 * Líneas del asiento de depreciación, agrupadas por (cuenta, centro de costo):
 *   - Débito: gasto de depreciación, una línea por (cuenta de gasto, centro).
 *   - Crédito: depreciación acumulada, una línea por (cuenta, centro).
 * Antes se agrupaba solo por cuenta y la línea tomaba el centro del primer
 * activo, así que el gasto de los demás centros quedaba imputado al primero.
 * Cuando todos los activos de una cuenta comparten centro el resultado es el
 * mismo de antes (mismas líneas, mismo orden: débitos y luego créditos, en el
 * orden en que aparece cada grupo).
 */
export function buildDepreciationLines(
  items: Array<{ asset: DepreciableAsset; actualDep: number }>,
  description: string,
  newId: () => string = () => crypto.randomUUID()
): DepreciationLine[] {
  type Group = { accountCode: string; accountName: string; costCenterId: string | null; costCenterName: string | null; amount: number };
  const debitMap  = new Map<string, Group>();
  const creditMap = new Map<string, Group>();

  const add = (map: Map<string, Group>, accountCode: string, accountName: string, asset: DepreciableAsset, amount: number) => {
    const costCenterId = asset.costCenterId ?? null;
    const key = JSON.stringify([accountCode, costCenterId]);
    const existing = map.get(key);
    if (existing) {
      existing.amount = round2(existing.amount + amount);
    } else {
      map.set(key, { accountCode, accountName, costCenterId, costCenterName: asset.costCenterName ?? null, amount });
    }
  };

  for (const { asset, actualDep } of items) {
    add(debitMap,  asset.expenseAccountCode,         asset.expenseAccountName,         asset, actualDep);
    add(creditMap, asset.accDepreciationAccountCode, asset.accDepreciationAccountName, asset, actualDep);
  }

  const lines: DepreciationLine[] = [];
  for (const g of debitMap.values()) {
    lines.push({ id: newId(), accountCode: g.accountCode, accountName: g.accountName, debit: g.amount, credit: 0,
      costCenterId: g.costCenterId, costCenterName: g.costCenterName, description });
  }
  for (const g of creditMap.values()) {
    lines.push({ id: newId(), accountCode: g.accountCode, accountName: g.accountName, debit: 0, credit: g.amount,
      costCenterId: g.costCenterId, costCenterName: g.costCenterName, description });
  }
  return lines;
}

/** Ejecuta `fn` sobre `items` con a lo sumo `n` en vuelo; conserva el orden de los resultados. */
export async function mapWithConcurrency<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}
