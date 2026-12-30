// ─── Depreciación mensual (lógica pura) ───────────────────────────────────────
//
// Fecha del asiento, mes a procesar y consolidación de líneas por cuenta y
// centro de costo. La usan runMonthlyDepreciation (programada) y
// runDepreciationForMonth (callable) a través de processDepreciationForCompany.

import { ecuadorNoon } from '../../utils/sri-xml-import';
import { ecuadorDay } from '../advances/advance-logic';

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

/** El mes en curso en Ecuador, 'YYYY-MM'. */
export function currentMonthKeyInEcuador(now: Date): string {
  return ecuadorDay(now).slice(0, 7);
}

// ─── Qué le toca a cada activo ────────────────────────────────────────────────

export interface FixedAssetData extends DepreciableAsset {
  name?: string;
  acquisitionDate?: { toDate(): Date } | null;
  acquisitionCost?: number;
  residualValue?: number;
  usefulLifeMonths?: number;
  accumulatedDepreciation?: number;
  remainingValue?: number;
  isActive?: boolean;
  /** false: no se deprecia nunca (terrenos). */
  depreciable?: boolean;
  /** El mes más reciente ya depreciado, 'YYYY-MM'. */
  lastDepreciationMonthKey?: string;
  /** Cada mes ya depreciado por el sistema. */
  depreciatedMonths?: string[];
  /**
   * Hasta este mes, incluido, el activo ya venía depreciado: la depreciación
   * acumulada con la que se registró un activo en uso. No se vuelve a depreciar.
   */
  depreciatedThroughMonthKey?: string | null;
}

/**
 * Hasta qué mes se da por depreciado sin mirar `depreciatedMonths`. Un activo
 * de antes de esa lista solo guarda el último mes: todo lo anterior se da por
 * hecho, para no depreciarlo dos veces.
 */
export function depreciatedThrough(a: FixedAssetData): string {
  if (a.depreciatedThroughMonthKey) return a.depreciatedThroughMonthKey;
  return a.depreciatedMonths ? '' : (a.lastDepreciationMonthKey ?? '');
}

/**
 * ¿Ya se depreció ese mes? Se mira mes por mes y no solo el último: un activo
 * registrado tarde puede tener hecho diciembre y pendiente noviembre.
 */
export function isMonthDepreciated(a: FixedAssetData, monthKey: string): boolean {
  return (a.depreciatedMonths ?? []).includes(monthKey) || monthKey <= depreciatedThrough(a);
}

/** Lo que se deprecia del activo ese mes (0 = nada). Empieza el mes siguiente al de compra. */
export function monthlyDepreciationFor(a: FixedAssetData, monthKey: string): number {
  if (a.isActive !== true || a.depreciable === false || isMonthDepreciated(a, monthKey)) return 0;
  if (a.acquisitionDate && ecuadorDay(a.acquisitionDate.toDate()).slice(0, 7) >= monthKey) return 0;

  const residual = a.residualValue ?? 0;
  const pending = round2((a.remainingValue ?? 0) - residual);
  if (!(pending > 0)) return 0;

  // Sin vida útil no hay cuota: antes contaba como 1 mes y se iba todo de una vez.
  const life = a.usefulLifeMonths ?? 0;
  if (!(life > 0)) return 0;
  const monthly = round2(((a.acquisitionCost ?? 0) - residual) / life);
  if (!(monthly > 0)) return 0;

  // El redondeo de la cuota deja unos centavos al final (100 / 3 = 33,33 × 3 = 99,99):
  // van en la última cuota, no en un mes más.
  const left = round2(pending - monthly);
  return left < monthly && left <= life * 0.005 ? pending : monthly;
}

/** Cuentas que le faltan al activo para poder contabilizarlo. */
export function missingAccounts(a: FixedAssetData): string[] {
  const out: string[] = [];
  if (!a.expenseAccountCode) out.push('gasto de depreciación');
  if (!a.accDepreciationAccountCode) out.push('depreciación acumulada');
  return out;
}

export interface PlannedDepreciation { id: string; asset: FixedAssetData; actualDep: number }
export interface AssetProblem { assetId: string; name: string; problem: string }

/**
 * Qué activos tocan ese mes y por cuánto. La usan la depreciación y su vista
 * previa: las dos tienen que dar lo mismo.
 */
export function planDepreciation(
  assets: Array<{ id: string; asset: FixedAssetData }>, monthKey: string,
): { items: PlannedDepreciation[]; problems: AssetProblem[] } {
  const items: PlannedDepreciation[] = [];
  const problems: AssetProblem[] = [];
  for (const { id, asset } of assets) {
    const actualDep = monthlyDepreciationFor(asset, monthKey);
    if (actualDep <= 0) continue;
    const missing = missingAccounts(asset);
    if (missing.length) {
      problems.push({ assetId: id, name: asset.name ?? '', problem: `Falta la cuenta de ${missing.join(' y de ')}` });
    } else {
      items.push({ id, asset, actualDep });
    }
  }
  return { items, problems };
}

export function plannedTotal(items: PlannedDepreciation[]): number {
  return round2(items.reduce((s, i) => s + i.actualDep, 0));
}

export function depreciationDescription(monthKey: string, complementary: boolean): string {
  return `Depreciación mensual ${monthKey}${complementary ? ' (complementaria)' : ''}`;
}

/** Cómo queda el activo después de depreciar `amount` en `monthKey`. */
export function depreciationPatch(a: FixedAssetData, monthKey: string, amount: number) {
  const through = depreciatedThrough(a);
  const last = a.lastDepreciationMonthKey ?? '';
  return {
    accumulatedDepreciation:  round2((a.accumulatedDepreciation ?? 0) + amount),
    remainingValue:           round2((a.remainingValue ?? 0) - amount),
    lastDepreciationMonthKey: monthKey > last ? monthKey : last,
    depreciatedMonths:        [...(a.depreciatedMonths ?? []), monthKey].sort(),
    ...(through ? { depreciatedThroughMonthKey: through } : {}),
  };
}

/** Cómo queda el activo al deshacer un mes: vuelve a estar pendiente. */
export function undoDepreciationPatch(a: FixedAssetData, monthKey: string, amount: number) {
  const months = (a.depreciatedMonths ?? []).filter((m) => m !== monthKey);
  return {
    accumulatedDepreciation:  round2((a.accumulatedDepreciation ?? 0) - amount),
    remainingValue:           round2((a.remainingValue ?? 0) + amount),
    depreciatedMonths:        months,
    lastDepreciationMonthKey: months.length ? [...months].sort()[months.length - 1] : '',
  };
}

// ─── Baja o venta ─────────────────────────────────────────────────────────────

export interface DisposalAccount { code: string; name: string }
export interface DisposalAmounts { cost: number; accumulated: number; bookValue: number; proceeds: number; result: number }

/** Resultado = lo recibido menos el valor en libros (positivo, utilidad). */
export function disposalAmounts(a: FixedAssetData, proceeds: number): DisposalAmounts {
  const cost = round2(a.acquisitionCost ?? 0);
  const accumulated = round2(a.accumulatedDepreciation ?? 0);
  const bookValue = round2(cost - accumulated);
  return { cost, accumulated, bookValue, proceeds: round2(proceeds), result: round2(proceeds - bookValue) };
}

/**
 * El asiento de la baja: sale el costo y su depreciación acumulada, entra lo
 * recibido y la diferencia va a utilidad o pérdida.
 */
export function buildDisposalLines(
  a: FixedAssetData & { assetAccountCode?: string; assetAccountName?: string },
  m: DisposalAmounts, proceedsAccount: DisposalAccount | null, resultAccount: DisposalAccount | null, description: string,
) {
  const line = (acc: DisposalAccount, debit: number, credit: number, withCenter = false) => ({
    accountCode: acc.code, accountName: acc.name || acc.code, debit, credit, description,
    costCenterId: withCenter ? (a.costCenterId ?? null) : null,
    costCenterName: withCenter ? (a.costCenterName ?? null) : null,
  });
  const lines = [];
  if (m.accumulated > 0) lines.push(line({ code: a.accDepreciationAccountCode, name: a.accDepreciationAccountName }, m.accumulated, 0));
  if (m.proceeds > 0) lines.push(line(proceedsAccount!, m.proceeds, 0));
  if (m.result < 0) lines.push(line(resultAccount!, -m.result, 0, true));
  lines.push(line({ code: a.assetAccountCode ?? '', name: a.assetAccountName ?? '' }, 0, m.cost));
  if (m.result > 0) lines.push(line(resultAccount!, 0, m.result, true));
  return lines;
}

/**
 * Por qué no se puede dar de baja con esa fecha, o null. `isOpenYear`: si el
 * ejercicio admite asientos; lo pendiente de uno cerrado ya no se puede hacer.
 */
export function disposalProblem(a: FixedAssetData, date: Date, isOpenYear: (year: number) => boolean): string | null {
  const key = ecuadorDay(date).slice(0, 7);
  if (a.acquisitionDate && ecuadorDay(a.acquisitionDate.toDate()) > ecuadorDay(date)) {
    return 'La fecha de la baja es anterior a la compra.';
  }
  const last = [...(a.depreciatedMonths ?? []), depreciatedThrough(a)].sort().pop() ?? '';
  if (last > key) return `El activo ya está depreciado hasta ${last}, después de la baja. Usa otra fecha o deshaz esos meses.`;

  const pending: string[] = [];
  const start = a.acquisitionDate ? ecuadorDay(a.acquisitionDate.toDate()).slice(0, 7) : key;
  for (let y = Number(start.slice(0, 4)); y <= Number(key.slice(0, 4)); y++) {
    if (!isOpenYear(y)) continue;
    for (let m = 1; m <= 12; m++) {
      const k = depreciationMonthKey(y, m);
      if (k < key && monthlyDepreciationFor(a, k) > 0) pending.push(k);
    }
  }
  return pending.length
    ? `Antes de la baja faltan por depreciar ${pending.length === 1 ? pending[0] : `${pending.length} meses, desde ${pending[0]}`}.`
    : null;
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
      map.set(key, { accountCode, accountName: accountName || accountCode, costCenterId, costCenterName: asset.costCenterName ?? null, amount });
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
