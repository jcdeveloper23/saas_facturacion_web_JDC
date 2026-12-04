/**
 * El rol general impreso (NOMINA_ROL_PAGO.md §5, 2026-12-04): la tabla de toda
 * la nómina del mes con su fila de totales, como el «Rol de Pago» del sistema
 * actual. Hoja oficio horizontal; las columnas que no caben siguen en otra hoja.
 * ⛔ Sin URL ni makePublic(): devuelve los bytes en base64, como getPayslipPdf.
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import PDFDocument from 'pdfkit';
import { readCompanyId, readId, requirePayrollModule, requirePayrollRole } from './payroll-auth';
import { CompanyHeader, companyHeader } from './payroll-pdf';

type Slip = Record<string, any>;
const sumOf = (lines: any[] | undefined, concepts: string[]) =>
  (lines ?? []).filter((l) => concepts.includes(String(l.concept))).reduce((s, l) => s + Number(l.amountCents ?? 0), 0);
const allOf = (lines: any[] | undefined) => (lines ?? []).reduce((s: number, l: any) => s + Number(l.amountCents ?? 0), 0);

export interface RunColumn { label: string; width: number; text?: (s: Slip, bank: string) => string; cents?: (s: Slip) => number }

/**
 * Como el sistema actual: lo acumulado (13.º, 14.º, fondos en el IESS) y la
 * provisión de vacaciones suman en Ingresos y vuelven a restar en Egresos; el
 * neto no cambia (García, oct. 2026: 924,34 − 476,74 = 447,60).
 */
const ACCRUED = ['thirteenthAccrued', 'fourteenthAccrued', 'reserveFundIess', 'vacationAccrued'];

/** Cuotas de préstamos de un tipo (la empresa no los usa: salen en cero, como su impreso). */
const loanOf = (s: Slip, types: string[]) => (s.deductions ?? [])
  .filter((l: any) => l.concept === 'loan' && types.includes(String(l.loanType ?? 'companyLoan')))
  .reduce((t: number, l: any) => t + Number(l.amountCents ?? 0), 0);

/** Las columnas, en el orden del impreso del sistema actual (préstamos incluidos, aunque estén en cero). */
export const RUN_COLUMNS: RunColumn[] = [
  { label: 'Colaborador', width: 100, text: (s) => String(s.employee?.name ?? '') },
  { label: '# Identificación', width: 44, text: (s) => String(s.employee?.taxId ?? '') },
  { label: 'Correo', width: 70, text: (s) => String(s.employee?.email ?? '') },
  { label: '# Cuenta bancaria', width: 42, text: (_s, bank) => bank },
  { label: 'Sueldo', width: 32, cents: (s) => Number(s.employee?.salaryCents ?? 0) },
  { label: 'Días', width: 16, text: (s) => String(s.workedDays ?? '') },
  { label: 'Sueldo neto', width: 32, cents: (s) => sumOf(s.earnings, ['salary']) },
  { label: 'VH25', width: 26, cents: (s) => sumOf(s.earnings, ['nightShift']) },
  { label: 'VH50', width: 26, cents: (s) => sumOf(s.earnings, ['overtime50']) },
  { label: 'VH100', width: 26, cents: (s) => sumOf(s.earnings, ['overtime100', 'weekend']) },
  { label: 'Comisión', width: 30, cents: (s) => sumOf(s.earnings, ['commission']) },
  { label: 'Bono', width: 26, cents: (s) => sumOf(s.earnings, ['bonusTaxable', 'bonusNonTaxable']) },
  { label: 'Base imponible', width: 34, cents: (s) => Number(s.taxableCents ?? 0) },
  { label: 'XIII', width: 28, cents: (s) => sumOf(s.earnings, ['thirteenthMonthly']) + sumOf(s.provisions, ['thirteenthAccrued']) },
  { label: 'XIV', width: 28, cents: (s) => sumOf(s.earnings, ['fourteenthMonthly']) + sumOf(s.provisions, ['fourteenthAccrued']) },
  { label: 'Fondo reserva', width: 30, cents: (s) => sumOf(s.earnings, ['reserveFundMonthly']) + sumOf(s.provisions, ['reserveFundIess']) },
  { label: 'Vacaciones pagar', width: 30, cents: (s) => sumOf(s.provisions, ['vacationAccrued']) },
  { label: 'Otros ingresos', width: 28, cents: (s) => sumOf(s.earnings, ['otherIncome']) },
  { label: 'Ingresos', width: 34, cents: (s) => allOf(s.earnings) + sumOf(s.provisions, ACCRUED) },
  { label: 'IESS', width: 28, cents: (s) => sumOf(s.deductions, ['iessPersonal']) },
  { label: 'Anticipo', width: 30, cents: (s) => sumOf(s.deductions, ['advance']) },
  { label: 'Ant. LP', width: 24, cents: (s) => loanOf(s, ['longTermAdvance']) },
  { label: 'Multa', width: 24, cents: (s) => sumOf(s.deductions, ['fine']) },
  { label: 'Otro egreso', width: 28, cents: (s) => sumOf(s.deductions, ['otherDeduction']) },
  { label: 'Prést. IESS', width: 28, cents: (s) => loanOf(s, ['iessQuirografario']) },
  { label: 'Prest. IESS H.', width: 28, cents: (s) => loanOf(s, ['iessHipotecario']) },
  { label: 'Prést.', width: 24, cents: (s) => loanOf(s, ['companyLoan']) },
  { label: 'Imp.', width: 26, cents: (s) => sumOf(s.deductions, ['incomeTax']) },
  { label: 'XIII acumulado', width: 30, cents: (s) => sumOf(s.provisions, ['thirteenthAccrued']) },
  { label: 'XIV', width: 28, cents: (s) => sumOf(s.provisions, ['fourteenthAccrued']) },
  { label: 'Fon. res.', width: 28, cents: (s) => sumOf(s.provisions, ['reserveFundIess']) },
  { label: 'Vacaciones', width: 30, cents: (s) => sumOf(s.provisions, ['vacationAccrued']) },
  { label: 'Egresos', width: 34, cents: (s) => allOf(s.deductions) + sumOf(s.provisions, ACCRUED) },
  { label: 'Cobrar', width: 34, cents: (s) => Number(s.netCents ?? 0) },
  { label: 'Aporte patronal', width: 32, cents: (s) => sumOf(s.employerCosts, ['iessEmployer', 'iece', 'secap', 'iessPersonalAssumed']) },
];

/** Las filas y los totales (puro, para probar sin PDF). */
export function runTable(slips: Slip[], bankOf: (s: Slip) => string) {
  const rows = [...slips].sort((a, b) => String(a.employee?.name ?? '').localeCompare(String(b.employee?.name ?? '')))
    .map((s) => RUN_COLUMNS.map((c) => (c.cents ? c.cents(s) : c.text!(s, bankOf(s)))));
  const totals = RUN_COLUMNS.map((c, i) => (c.cents ? rows.reduce((t, r) => t + (r[i] as number), 0) : ''));
  return { rows, totals };
}

const n2 = (c: number) => (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function buildRunPdf(run: Slip, slips: Slip[], bankOf: (s: Slip) => string, company: CompanyHeader): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LEGAL', layout: 'landscape', margin: 24, info: { Title: `Rol general ${run.period}` } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 24;
    const usable = doc.page.width - 48;
    const { rows, totals } = runTable(slips, bankOf);
    // Todas en una hoja: los anchos se ajustan a la hoja oficio horizontal.
    const total = RUN_COLUMNS.reduce((t, c) => t + c.width, 0);
    const k = Math.min(1, usable / total);
    const widthOf = (i: number) => RUN_COLUMNS[i].width * k;
    const pages: number[][] = [RUN_COLUMNS.map((_, i) => i)];
    const period = String(run.period ?? '');
    const fecha = String(run.entryDate ?? '');

    pages.forEach((cols, pi) => {
      if (pi > 0) doc.addPage();
      doc.font('Helvetica-Bold').fontSize(11).text(`ROL DE PAGOS — ${company.razonSocial.toUpperCase()}`, left, 24);
      doc.fontSize(8).font('Helvetica')
        .text(`PERIODO: ${period.slice(0, 4)}    MES: ${Number(period.slice(5, 7)) || ''}    FECHA: ${fecha || period}` +
          `${run.status === 'reversed' ? '    REVERSADO — SIN VALIDEZ' : run.status === 'draft' ? '    BORRADOR' : ''}`, left, 40);
      let y = 56;
      const rowH = 14;
      const drawRow = (cells: Array<string | number>, bold: boolean, h = rowH) => {
        let x = left;
        doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(h > rowH ? 4.8 : 5.8);
        for (const i of cols) {
          const c = { ...RUN_COLUMNS[i], width: widthOf(i) };
          const v = cells[i];
          const txt = typeof v === 'number' && c.cents ? n2(v) : String(v ?? '');
          doc.rect(x, y, c.width, h).lineWidth(0.4).stroke();
          doc.text(txt, x + 1.5, y + 3, h > rowH
            ? { width: c.width - 3, height: h - 2, align: c.cents ? 'right' : 'left' }
            : { width: c.width - 3, height: h - 2, align: c.cents ? 'right' : 'left', ellipsis: true, lineBreak: false });
          x += c.width;
        }
        y += h;
      };
      const header = () => drawRow(RUN_COLUMNS.map((c) => c.label), true, 20);
      header();
      for (const r of rows) {
        if (y + rowH * 2 > doc.page.height - 24) { doc.addPage(); y = 24; header(); }
        drawRow(r, false);
      }
      drawRow(totals.map((t, i) => (i === 0 ? `Totales (${rows.length})` : t)), true);
    });
    doc.end();
  });
}

/** El rol general de una nómina en PDF. Entrada: {companyId, runId}. Devuelve {base64, fileName}. */
export const getPayrollRunPdf = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requirePayrollRole(request, companyId);
  const db = admin.firestore();
  const company = await requirePayrollModule(db, companyId);
  const runId = readId(data, 'runId', 'la nómina');
  const base = `companies/${companyId}`;
  const runSnap = await db.doc(`${base}/payrollRuns/${runId}`).get();
  if (!runSnap.exists) throw new HttpsError('not-found', 'La nómina no existe.');
  const run = runSnap.data()!;
  const slips = (await db.collection(`${base}/payslips`).where('runId', '==', runId).get()).docs.map((d) => d.data());
  const empRefs = [...new Set(slips.map((s) => String(s.employeeId)))].map((id) => db.doc(`${base}/payrollEmployees/${id}`));
  const emps = new Map((empRefs.length ? await db.getAll(...empRefs) : []).map((e) => [e.id, e.data() ?? {}]));
  const header = await companyHeader(db, companyId, company);
  const pdf = await buildRunPdf(run, slips, (s) => String(emps.get(String(s.employeeId))?.bankAccount ?? ''), header);
  return { base64: pdf.toString('base64'), fileName: `rol-general-${run.period}-v${run.version ?? 1}.pdf` };
});
