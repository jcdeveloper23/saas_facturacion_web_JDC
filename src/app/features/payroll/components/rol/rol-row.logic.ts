/**
 * Rol Pago (NOMINA_ROL_PAGO.md §3): las filas de la tabla ancha y, al guardar,
 * las novedades que cambian. Puro: sin Firestore.
 *
 * Lo que se escribe (✎) sale de las novedades del mes; lo calculado, del rol
 * que devolvió el servidor. Guardar = borrar las novedades de ese tipo y
 * empleado (menos las de un anticipo) y agregar la nueva.
 */

import { NoveltyType, PayrollNovelty, Payslip, sumLines } from '../../models/payroll.models';
import { sumConcepts } from '../../models/payroll-reports.models';

/** Las celdas que se escriben. */
export type EditKey = 'days' | 'h50' | 'h100' | 'h25' | 'commission' | 'bonus' | 'otherIncome' | 'fine'
  | 'otherDeduction' | 'taxGross' | 'taxDiscount';
export type RowEdits = Record<EditKey, string>;

const QTY_TYPES: Partial<Record<EditKey, NoveltyType>> = { h50: 'overtime50', h100: 'overtime100', h25: 'nightShift' };
const AMOUNT_TYPES: Partial<Record<EditKey, NoveltyType>> = {
  commission: 'commission', bonus: 'bonusTaxable', otherIncome: 'otherIncome', fine: 'fine', otherDeduction: 'otherDeduction',
};
export const MONEY_KEYS: EditKey[] = ['commission', 'bonus', 'otherIncome', 'fine', 'otherDeduction', 'taxGross', 'taxDiscount'];

export interface RolRow {
  slip: Payslip;
  /** Días del mes que tocan antes de los permisos sin sueldo (trabajados + permisos). */
  baseDays: number;
  /** Lo que hay guardado (para saber qué cambió). */
  original: RowEdits;
  /** Columnas calculadas por el servidor, en centavos. */
  calc: Record<string, number>;
}

const novOf = (list: PayrollNovelty[], employeeId: string, type: NoveltyType) =>
  list.filter((n) => n.employeeId === employeeId && n.type === type);
const qtySum = (l: PayrollNovelty[]) => l.reduce((s, n) => s + Number(n.qty || 0), 0);
const amtSum = (l: PayrollNovelty[]) => l.reduce((s, n) => s + Number(n.amountCents || 0), 0);
export const centsText = (c: number) => (c ? (c / 100).toFixed(2) : '0');
const qtyText = (q: number) => (q ? String(Math.round(q * 100) / 100) : '0');

export function buildRow(slip: Payslip, novelties: PayrollNovelty[]): RolRow {
  const id = slip.employeeId;
  const unpaid = qtySum(novOf(novelties, id, 'unpaidLeave'));
  const tax = novOf(novelties, id, 'incomeTax');
  const original = {
    days: String(slip.workedDays),
    taxGross: centsText(tax.reduce((s, n) => s + Number(n.grossCents ?? n.amountCents ?? 0), 0)),
    taxDiscount: centsText(tax.reduce((s, n) => s + Number(n.discountCents ?? 0), 0)),
  } as RowEdits;
  for (const [k, t] of Object.entries(QTY_TYPES)) original[k as EditKey] = qtyText(qtySum(novOf(novelties, id, t!)));
  for (const [k, t] of Object.entries(AMOUNT_TYPES)) original[k as EditKey] = centsText(amtSum(novOf(novelties, id, t!)));
  const e = slip.earnings, d = slip.deductions, c = slip.employerCosts, p = slip.provisions;
  const taxLine = d.find((l) => l.concept === 'incomeTax');
  return {
    slip, baseDays: slip.workedDays + unpaid, original,
    calc: {
      salaryContract: slip.employee.salaryCents, salary: sumConcepts(e, ['salary']),
      v50: sumConcepts(e, ['overtime50']), v100: sumConcepts(e, ['overtime100']), v25: sumConcepts(e, ['nightShift']),
      commission: sumConcepts(e, ['commission']), bonus: sumConcepts(e, ['bonusTaxable']),
      taxable: slip.taxableCents, thirteenth: sumConcepts(e, ['thirteenthMonthly']),
      fourteenth: sumConcepts(e, ['fourteenthMonthly']), reserve: sumConcepts(e, ['reserveFundMonthly']),
      otherIncome: sumConcepts(e, ['otherIncome']), assumed: sumConcepts(c, ['iessPersonalAssumed']),
      earnings: sumLines(e), iess: sumConcepts(d, ['iessPersonal']), advance: sumConcepts(d, ['advance']),
      fine: sumConcepts(d, ['fine']), otherDeduction: sumConcepts(d, ['otherDeduction']),
      taxGross: Number(taxLine?.grossCents ?? taxLine?.amountCents ?? 0), taxDiscount: Number(taxLine?.discountCents ?? 0),
      tax: sumConcepts(d, ['incomeTax']), thirteenthAcc: sumConcepts(p, ['thirteenthAccrued']),
      fourteenthAcc: sumConcepts(p, ['fourteenthAccrued']), reserveAcc: sumConcepts(p, ['reserveFundIess']),
      vacation: sumConcepts(p, ['vacationAccrued']), deductions: sumLines(d), net: slip.netCents,
      employer: sumConcepts(c, ['iessEmployer']),
    },
  };
}

/** Dinero de una celda: '' o 0 = 0; null si no se entiende. */
function cents(s: string): number | null {
  const t = String(s ?? '').trim().replace(/\s|\$/g, '').replace(',', '.');
  if (!t) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
function qty(s: string): number | null {
  const t = String(s ?? '').trim().replace(',', '.');
  if (!t) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  return Number(t);
}

export interface NoveltyChanges { add: Record<string, unknown>[]; del: string[] }

/** Lo que hay que mandar por empleado, o el primer error. */
export function rowChanges(row: RolRow, edits: RowEdits, novelties: PayrollNovelty[]): NoveltyChanges | string {
  const id = row.slip.employeeId, name = row.slip.employee.name;
  const out: NoveltyChanges = { add: [], del: [] };
  const changed = (k: EditKey) => String(edits[k] ?? '').trim() !== row.original[k];
  const replace = (type: NoveltyType, add?: Record<string, unknown>) => {
    out.del.push(...novOf(novelties, id, type).filter((n) => !n.advanceId).map((n) => n.id));
    if (add) out.add.push({ employeeId: id, type, ...add });
  };
  if (changed('days')) {
    const days = qty(edits.days);
    if (days === null || days > row.baseDays) return `${name}: los días van de 0 a ${row.baseDays}.`;
    const unpaid = Math.round((row.baseDays - days) * 100) / 100;
    replace('unpaidLeave', unpaid > 0 ? { qty: unpaid } : undefined);
  }
  for (const [k, t] of Object.entries(QTY_TYPES) as [EditKey, NoveltyType][]) {
    if (!changed(k)) continue;
    const q = qty(edits[k]);
    if (q === null || q > 300) return `${name}: las horas tienen que ser un número (hasta dos decimales).`;
    replace(t, q > 0 ? { qty: q } : undefined);
  }
  for (const [k, t] of Object.entries(AMOUNT_TYPES) as [EditKey, NoveltyType][]) {
    if (!changed(k)) continue;
    const c = cents(edits[k]);
    if (c === null) return `${name}: escribe el valor con hasta dos decimales.`;
    replace(t, c > 0 ? { amountCents: c } : undefined);
  }
  if (changed('taxGross') || changed('taxDiscount')) {
    const g = cents(edits.taxGross), d = cents(edits.taxDiscount);
    if (g === null || d === null) return `${name}: escribe el impuesto a la renta con hasta dos decimales.`;
    if (d > g) return `${name}: el descuento por discapacidad no puede ser mayor que el impuesto bruto.`;
    replace('incomeTax', g - d > 0 ? { amountCents: g - d, grossCents: g, discountCents: d } : undefined);
  }
  return out;
}
