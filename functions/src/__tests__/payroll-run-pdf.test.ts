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
  expect(rows[0][col('Ingresos')]).toBe(73175);
  expect(rows[0][col('Egresos')]).toBe(28415);
  expect(totals[col('Cobrar')]).toBe(44760 + 30000 - 2835);
  expect(totals[col('Sueldo')]).toBe(78200);
});
it('pdf', async () => {
  const pdf = await buildRunPdf({ period: '2026-10', entryDate: '2026-10-31', status: 'approved' }, slips, () => '2200112233',
    { razonSocial: 'Weconnect Corp Cia Ltda', ruc: '0190434990001' });
  expect(pdf.subarray(0, 4).toString()).toBe('%PDF');
  if (process.env.OUT) fs.writeFileSync(process.env.OUT, pdf);
});
