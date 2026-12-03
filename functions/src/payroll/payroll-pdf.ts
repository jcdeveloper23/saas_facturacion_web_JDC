/**
 * El rol de pago en PDF (PLAN_NOMINA.md §5.5, E3).
 *
 * ⛔ Sin makePublic() y sin URL: getPayslipPdf devuelve los bytes en base64 y
 * sendPayslipEmails los adjunta como buffer. Nadie obtiene un enlace
 * reutilizable. Se lee SOLO de `payslips` (la copia congelada al aprobar).
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import PDFDocument from 'pdfkit';
import { drawLogo, loadCompanyLogo } from '../utils/company-logo';
import { fail, readCompanyId, readId, requirePayrollModule, requirePayrollRole } from './payroll-auth';

export interface CompanyHeader { razonSocial: string; ruc: string }


const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre'];
export const periodName = (period: string) => {
  const [y, m] = period.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} de ${y}`;
};

/** Nombre del archivo: rol-2026-11-0102030405.pdf (sin nombres ni montos). */
export const payslipFileName = (period: string, taxId: string) =>
  `rol-${period}-${String(taxId || 'empleado').replace(/[^0-9A-Za-z]/g, '')}.pdf`;

/** Suma de las líneas de ciertos conceptos (y, en préstamos, de ciertos tipos). */
function pick(lines: any[], concepts: string[], loanTypes?: string[]): number {
  return (lines ?? [])
    .filter((l) => concepts.includes(String(l.concept)) && (!loanTypes || loanTypes.includes(String(l.loanType ?? 'companyLoan'))))
    .reduce((s, l) => s + Number(l.amountCents ?? 0), 0);
}

const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const lastDay = (period: string) => {
  const [y, m] = period.split('-').map(Number);
  return `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};

/**
 * Las filas del rol como el impreso de la empresa (NOMINA_ROL_PAGO.md §3): fijas,
 * en ese orden y en cero si no hay; los décimos y fondos mensualizados solo si
 * se pagaron, para que los totales cuadren con el rol.
 */
export function payslipPrintRows(slip: Record<string, any>) {
  const e = slip.earnings ?? [];
  const d = slip.deductions ?? [];
  const pct = Number(slip.parametersSnapshot?.iess?.personalPct ?? 9.45);
  const ingresos: Array<[string, number]> = [
    ['SUELDO', pick(e, ['salary'])],
    ['HORAS EXTRAS', pick(e, ['overtime50', 'overtime100', 'weekend', 'nightShift'])],
    ['BONO CUMPLIMIENTO', pick(e, ['bonusTaxable', 'bonusNonTaxable'])],
    ['COMISION', pick(e, ['commission'])],
    ['OTROS INGRESOS', pick(e, ['otherIncome'])],
  ];
  for (const [label, c] of [['DECIMO TERCERO', 'thirteenthMonthly'], ['DECIMO CUARTO', 'fourteenthMonthly'],
    ['FONDOS DE RESERVA', 'reserveFundMonthly']] as const) {
    const v = pick(e, [c]);
    if (v > 0) ingresos.push([label, v]);
  }
  const egresos: Array<[string, number]> = [
    [`APORTE PERSONAL ${pct}%`, pick(d, ['iessPersonal'])],
    ['PRESTAMOS IESS', pick(d, ['loan'], ['iessQuirografario', 'iessHipotecario'])],
    ['ANTICIPOS', pick(d, ['advance']) + pick(d, ['loan'], ['longTermAdvance'])],
    ['PRESTAMOS EMPRESA', pick(d, ['loan'], ['companyLoan'])],
    ['IMPUESTO A LA RENTA', pick(d, ['incomeTax'])],
    ['MULTAS', pick(d, ['fine'])],
    ['OTROS EGRESOS', pick(d, ['otherDeduction'])],
  ];
  const totalIngresos = e.reduce((s: number, l: any) => s + Number(l.amountCents ?? 0), 0);
  const totalEgresos = d.reduce((s: number, l: any) => s + Number(l.amountCents ?? 0), 0);
  return { ingresos, egresos, totalIngresos, totalEgresos, neto: Number(slip.netCents ?? totalIngresos - totalEgresos) };
}

/** Arma el PDF del rol con el formato del impreso de la empresa. */
export function buildPayslipPdf(
  slip: Record<string, any>, company: CompanyHeader, logo: Buffer | null, opts: { date?: string | null } = {},
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Rol de pagos ${slip.period}` } });
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const left = 40;
    const width = doc.page.width - 80;
    const n2 = (c: number) => (c / 100).toFixed(2);
    // Título y empresa al centro; logo a la derecha.
    drawLogo(doc as any, logo, left + width - 140, 30, 140, 60);
    doc.font('Helvetica-Bold').fontSize(15).text('ROL DE PAGOS', left, 40, { width: width - 150, align: 'center' });
    doc.fontSize(10).text(company.razonSocial.toUpperCase(), left, 62, { width: width - 150, align: 'center' });
    if (slip.status === 'reversed') {
      doc.fillColor('#c0392b').fontSize(10)
        .text('REVERSADO — SIN VALIDEZ. Vale la versión emitida después.', left, 78, { width: width - 150, align: 'center' })
        .fillColor('#000');
    }

    // Datos del colaborador.
    const e = slip.employee ?? {};
    const period = String(slip.period ?? '');
    const datos: Array<[string, string]> = [
      ['NOMBRE', String(e.name ?? '')],
      ['CARGO', String(e.position ?? '')],
      ['DIAS TRABAJADOS', String(slip.workedDays ?? '')],
      ['PERIODO', period.slice(0, 4)],
      ['MES', String(Number(period.slice(5, 7)) || '')],
      ['FECHA', dmy(opts.date || lastDay(period))],
    ];
    let y = 100;
    doc.font('Helvetica').fontSize(10);
    for (const [k, v] of datos) {
      doc.text(k, left, y, { width: 120 }).text(':', left + 125, y).text(v, left + 140, y, { width: width - 290 });
      y += 15;
    }

    // Recuadro: INGRESOS | VALOR | EGRESOS | VALOR.
    const r = payslipPrintRows(slip);
    const col = { inL: left + 10, inV: left + width / 2 - 90, egL: left + width / 2 + 10, egV: left + width - 90 };
    const boxTop = y + 4;
    doc.font('Helvetica-Bold').fontSize(10);
    doc.text('INGRESOS', col.inL, boxTop + 4, { width: 200, align: 'center' }).text('VALOR', col.inV, boxTop + 4, { width: 80, align: 'right' });
    doc.text('EGRESOS', col.egL, boxTop + 4, { width: 160, align: 'left' }).text('VALOR', col.egV, boxTop + 4, { width: 80, align: 'right' });
    doc.moveTo(left, boxTop + 18).lineTo(left + width, boxTop + 18).stroke();
    doc.font('Helvetica').fontSize(10);
    const rows = Math.max(r.ingresos.length, r.egresos.length);
    let ry = boxTop + 24;
    for (let i = 0; i < rows; i++) {
      const a = r.ingresos[i];
      const b = r.egresos[i];
      if (a) doc.text(a[0], col.inL + 10, ry, { width: 200 }).text(n2(a[1]), col.inV, ry, { width: 80, align: 'right' });
      if (b) doc.text(b[0], col.egL, ry, { width: 200 }).text(n2(b[1]), col.egV, ry, { width: 80, align: 'right' });
      ry += 16;
    }
    ry += 10;
    doc.font('Helvetica-Bold');
    doc.text('TOTAL INGRESOS:', col.inL + 10, ry).text(n2(r.totalIngresos), col.inV, ry, { width: 80, align: 'right' });
    doc.text('TOTAL EGRESOS:', col.egL, ry).text(n2(r.totalEgresos), col.egV, ry, { width: 80, align: 'right' });
    ry += 18;
    doc.moveTo(left, ry).lineTo(left + width, ry).stroke();
    doc.text('TOTAL A RECIBIR:', col.inL + 10, ry + 6).text(n2(r.neto), col.inV, ry + 6, { width: 80, align: 'right' });
    const boxBottom = ry + 24;
    doc.rect(left, boxTop, width, boxBottom - boxTop).stroke();

    // Firmas.
    const fy = boxBottom + 80;
    doc.font('Helvetica').fontSize(10);
    doc.moveTo(left + 60, fy).lineTo(left + 240, fy).stroke();
    doc.moveTo(left + width - 240, fy).lineTo(left + width - 60, fy).stroke();
    doc.text('RECIBI CONFORME', left + 60, fy + 6).text(`CI: ${String(e.taxId ?? '')}`, left + 60, fy + 24);
    doc.text('ENTREGUE CONFORME', left + width - 240, fy + 6).text(`CI: ${company.ruc}`, left + width - 240, fy + 24);
    doc.end();
  });
}

export async function companyHeader(db: admin.firestore.Firestore, companyId: string, company: Record<string, any>): Promise<CompanyHeader> {
  const sri = (await db.doc(`companies/${companyId}/configuration/sri`).get()).data() ?? {};
  return {
    razonSocial: String(sri['razonSocial'] ?? company?.settings?.companyName ?? company?.name ?? ''),
    ruc: String(company?.sri?.ruc ?? sri['ruc'] ?? ''),
  };
}

/** El PDF de un rol aprobado (o reversado, para consulta). Entrada: {companyId, payslipId}. */
export const getPayslipPdf = onCall(async (request) => {
  const data = request.data ?? {};
  const companyId = readCompanyId(data);
  requirePayrollRole(request, companyId);
  const db = admin.firestore();
  const company = await requirePayrollModule(db, companyId);
  const id = readId(data, 'payslipId', 'el rol');
  const snap = await db.doc(`companies/${companyId}/payslips/${id}`).get();
  if (!snap.exists) throw new HttpsError('not-found', 'El rol no existe.');
  const slip = snap.data() as Record<string, any>;
  if (slip.status === 'draft') fail('La nómina está en borrador: el rol todavía no tiene PDF válido.');
  const [header, logo] = await Promise.all([companyHeader(db, companyId, company), loadCompanyLogo(companyId, company, 'payslip-pdf')]);
  const run = slip.runId ? (await db.doc(`companies/${companyId}/payrollRuns/${slip.runId}`).get()).data() : undefined;
  const pdf = await buildPayslipPdf(slip, header, logo, { date: run?.entryDate ?? null });
  return { base64: pdf.toString('base64'), fileName: payslipFileName(String(slip.period), String(slip.employee?.taxId ?? '')) };
});
