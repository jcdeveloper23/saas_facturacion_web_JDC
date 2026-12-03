/** Rol Pago como el sistema actual (NOMINA_ROL_PAGO.md): otros ingresos, multa, impuesto a la renta e impreso. */
import { calculatePayslip } from '../payroll/payroll-calc';
import { buildPayrollEntryLines, DEFAULT_PAYROLL_ACCOUNTS, entryTotals } from '../payroll/payroll-entry';
import { payslipPrintRows } from '../payroll/payroll-pdf';
import { validateNovelty } from '../payroll/payroll-run-logic';
import { PayrollEmployeeInput, PayrollNoveltyInput, PayrollParameters } from '../payroll/payroll-types';

const P: PayrollParameters = {
  year: 2026, version: 1, status: 'published', validFrom: '2026-01-01', validTo: '2026-12-31', sbu: 482,
  iess: { personalPct: 9.45, employerPct: 11.15, iecePct: 0.5, secapPct: 0.5 }, reserveFund: { pct: 8.33 },
  thirteenth: { divisor: 12 }, fourteenth: { divisor: 12 },
  overtime: { hoursDivisor: 240, supplementaryPct: 50, nightSupplementaryPct: 100, weekendPct: 100, nightShiftPct: 25, maxPerDay: 4, maxPerWeek: 12 },
  vacation: { baseDays: 15, divisor: 24 }, advanceCapPct: 10,
};
const emp: PayrollEmployeeInput = { id: 'e1', name: 'ANA', salaryCents: 48200, hireDate: '2024-03-01', endDate: null, workdayType: 'full',
  region: 'sierra', expenseGroup: 'admin', thirteenthMode: 'accumulated', fourteenthMode: 'accumulated', reserveFundMode: 'accumulated' };
const nov = (type: any, amountCents: number, extra = {}): PayrollNoveltyInput => ({ employeeId: 'e1', type, amountCents, ...extra });
const calc = (n: PayrollNoveltyInput[]) => calculatePayslip({ params: P, year: 2026, month: 10, employee: emp, novelties: n })!;
const accts = { ...DEFAULT_PAYROLL_ACCOUNTS, otherDeductions: '2.1.01.009' };

describe('conceptos nuevos del rol', () => {
  const r = calc([nov('otherIncome', 10000), nov('fine', 500), nov('incomeTax', 1200, { grossCents: 1500, discountCents: 300 })]);
  it('otros ingresos aporta: sube la base del IESS', () => {
    expect(r.taxableCents).toBe(58200);
    expect(r.deductions.find((l) => l.concept === 'iessPersonal')!.amountCents).toBe(Math.round(58200 * 0.0945));
  });
  it('multa e impuesto a la renta descuentan; el IR guarda bruto y descuento', () => {
    expect(r.deductions.find((l) => l.concept === 'fine')!.amountCents).toBe(500);
    expect(r.deductions.find((l) => l.concept === 'incomeTax')).toMatchObject({ amountCents: 1200, grossCents: 1500, discountCents: 300 });
  });
  it('asiento: IR a 2.1.04.003, multa a la de otros descuentos; cuadra', () => {
    const lines = buildPayrollEntryLines([r], () => accts);
    const t = entryTotals(lines);
    expect(t.debitCents).toBe(t.creditCents);
    expect(lines.find((l) => l.accountCode === '2.1.04.003')!.creditCents).toBe(1200);
    expect(lines.find((l) => l.accountCode === '2.1.01.009')!.creditCents).toBe(500);
  });
  it('sin cuenta de multas ni de otros descuentos: pide configurarla', () => {
    expect(() => buildPayrollEntryLines([r], () => DEFAULT_PAYROLL_ACCOUNTS)).toThrow(/Multas/);
  });
  it('impreso: filas fijas y totales que cuadran', () => {
    const slip = { netCents: r.netCents, earnings: r.earnings, deductions: r.deductions, parametersSnapshot: { iess: { personalPct: 9.45 } } };
    const p = payslipPrintRows(slip);
    expect(p.ingresos.map((x) => x[0])).toEqual(['SUELDO', 'HORAS EXTRAS', 'BONO CUMPLIMIENTO', 'COMISION', 'OTROS INGRESOS']);
    expect(p.egresos.find((x) => x[0] === 'MULTAS')![1]).toBe(500);
    expect(p.egresos.find((x) => x[0] === 'IMPUESTO A LA RENTA')![1]).toBe(1200);
    expect(p.totalIngresos - p.totalEgresos).toBe(p.neto);
  });
});

describe('validar la novedad del impuesto a la renta', () => {
  it('monto = bruto − descuento', () => {
    expect(validateNovelty({ employeeId: 'e1', type: 'incomeTax', amountCents: 1200, grossCents: 1500, discountCents: 300 }).ok).toBe(true);
    expect(validateNovelty({ employeeId: 'e1', type: 'incomeTax', amountCents: 1300, grossCents: 1500, discountCents: 300 }).ok).toBe(false);
    expect(validateNovelty({ employeeId: 'e1', type: 'fine', amountCents: 500 }).ok).toBe(true);
    expect(validateNovelty({ employeeId: 'e1', type: 'otherIncome', amountCents: 0 }).ok).toBe(false);
  });
});
