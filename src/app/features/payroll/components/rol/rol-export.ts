import { ReportColumn, ReportRow, downloadCsv } from '../../models/payroll-reports.models';
import { ROL_COLUMNS } from './rol-columns';
import { RolRow } from './rol-row.logic';

/**
 * «Excel» del Rol Pago: la tabla en pantalla (con el filtro de grupo) y su
 * fila de totales, en el CSV de los reportes (BOM, «;», coma decimal).
 */
export function exportRolCsv(rows: RolRow[], fileName: string): void {
  const columns: ReportColumn[] = [
    { key: 'name', label: 'Colaborador' }, { key: 'taxId', label: 'Identificación' },
    ...ROL_COLUMNS.map((c, i) => ({ key: `c${i}`, label: c.label, kind: c.hours ? 'number' as const : 'money' as const })),
  ];
  const data: ReportRow[] = rows.map((r) => {
    const out: ReportRow = { name: r.slip.employee.name, taxId: r.slip.employee.taxId };
    ROL_COLUMNS.forEach((c, i) => {
      out[`c${i}`] = c.hours ? (c.edit === 'days' ? r.slip.workedDays : Number(r.original[c.edit!] || 0)) : Number(r.calc[c.calc!] ?? 0);
    });
    return out;
  });
  const totals: ReportRow = { name: 'Total', taxId: '' };
  ROL_COLUMNS.forEach((c, i) => {
    totals[`c${i}`] = c.edit === 'days' ? '' : data.reduce((s, r) => s + Number(r[`c${i}`] || 0), 0);
  });
  downloadCsv(fileName, columns, [...data, totals]);
}
