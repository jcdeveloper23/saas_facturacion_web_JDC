import * as fs from 'fs';
import { buildRunPdf, runTable, RUN_COLUMNS } from '../payroll/payroll-run-pdf';
const L = (concept: string, amountCents: number) => ({ concept, label: concept, amountCents });
const slip = (name: string, sal: number, extra: any = {}) => ({
  employeeId: name, workedDays: 30, taxableCents: sal, netCents: sal - Math.round(sal * 0.0945),
  employee: { name, taxId: '0102030400', salaryCents: sal },
  earnings: [L('salary', sal)], deductions: [L('iessPersonal', Math.round(sal * 0.0945))],
  provisions: [L('thirteenthAccrued', Math.round(sal / 12))], employerCosts: [L('iessEmployer', Math.round(sal * 0.1215))], ...extra,
});
const slips = [slip('PUCHI PUNIN ANTHONY MATEO', 30000), slip('GARCIA SANCHEZ ANGEL JEFFESON', 48200, {
  earnings: [L('salary', 48200), L('commission', 24975)], netCents: 44760,
  deductions: [L('iessPersonal', 6915), L('advance', 20000), L('otherDeduction', 1500)] })];
it('tabla, orden por nombre y totales', () => {
  const { rows, totals } = runTable(slips, () => '2200112233');
  const col = (l: string) => RUN_COLUMNS.findIndex((c) => c.label === l);
  expect(rows[0][0]).toBe('GARCIA SANCHEZ ANGEL JEFFESON');
  // Como el sistema actual: los acumulados suman en ingresos y restan en egresos.
  expect(rows[0][col('Ingresos')]).toBe(73175 + 4017);
  expect(rows[0][col('Egresos')]).toBe(28415 + 4017);
  expect(totals[col('Cobrar')]).toBe(44760 + 30000 - 2835);
  expect(totals[col('Sueldo')]).toBe(78200);
});
it('pdf', async () => {
  const pdf = await buildRunPdf({ period: '2026-10', entryDate: '2026-10-31', status: 'approved' }, slips, () => '2200112233',
    { razonSocial: 'Weconnect Corp Cia Ltda', ruc: '0190434990001' });
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, pdf);
});

it('García, octubre 2026, como el impreso del sistema actual: 924,34 − 476,74 = 447,60', () => {
  const g = slip('GARCIA SANCHEZ ANGEL JEFFESON', 48200, {
    taxableCents: 73175, netCents: 44760,
    earnings: [L('salary', 48200), L('commission', 24975)],
    deductions: [L('iessPersonal', 6915), L('advance', 20000), L('otherDeduction', 1500)],
    provisions: [L('thirteenthAccrued', 6098), L('fourteenthAccrued', 4017), L('reserveFundIess', 6095), L('vacationAccrued', 3049)],
  });
  const { rows } = runTable([g], () => '380866017');
  const v = (l: string) => rows[0][RUN_COLUMNS.findIndex((c) => c.label === l)];
  expect([v('XIII'), v('Fondo reserva'), v('Vacaciones pagar'), v('Ingresos'), v('Egresos'), v('Cobrar')])
    .toEqual([6098, 6095, 3049, 92434, 47674, 44760]);
});

it('columnas de préstamos como el impreso (en cero si no hay)', () => {
  const labels = RUN_COLUMNS.map((c) => c.label);
  for (const l of ['Ant. LP', 'Prést. IESS', 'Prest. IESS H.', 'Prést.']) expect(labels).toContain(l);
  const { rows } = runTable([slip('A', 30000)], () => '');
  expect(rows[0][labels.indexOf('Prést. IESS')]).toBe(0);
});
