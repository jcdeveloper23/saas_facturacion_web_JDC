import { downloadSheet, normalizeHeader, SheetField, SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow } from '../shared/sheet-import-dialog.component';
import { ProductUnit, unitProblem } from './units.service';

/**
 * Importar unidades desde Excel (réplica de `unit_import.dart`). La unidad se
 * identifica por su código (el id del documento): si ya existe, la fila se
 * omite. Columnas: Código, Nombre y, opcional, Activa (Sí/No).
 */
export const UNIT_IMPORT_FIELDS: SheetField[] = [
  { key: 'codigo', label: 'Código', required: true, aliases: ['codigo', 'cod', 'unidad', 'abreviatura'] },
  { key: 'nombre', label: 'Nombre', required: true, aliases: ['nombre', 'descripcion', 'detalle'] },
  { key: 'activa', label: 'Activa', aliases: ['activa', 'activo', 'estado', 'activa si no'] },
];

export function downloadUnitTemplate(): void {
  downloadSheet('Plantilla unidades.xlsx', [{
    name: 'Unidades', headers: ['Código', 'Nombre', 'Activa'],
    rows: [['UND', 'Unidad', 'Sí'], ['CAJA12', 'Caja x 12', 'Sí']],
  }]);
}

export function planUnitImport(rows: SheetRow[], existing: ProductUnit[]): ImportPreviewRow<ProductUnit>[] {
  const byCode = new Map(existing.map(u => [u.code, u]));
  const seen = new Map<string, number>();
  const out: ImportPreviewRow<ProductUnit>[] = [];
  for (const r of rows) {
    const v = r.values;
    const code = v['codigo'].trim().toUpperCase();
    const name = v['nombre'].replace(/\s+/g, ' ').trim();
    if (!code && !name) continue;
    const active = normalizeHeader(v['activa']);
    const u: ProductUnit = { id: code, code, name, isActive: !(active === 'no' || active === 'n' || active.startsWith('inactiv')) };
    const errors: string[] = [];
    const problem = unitProblem(u);
    if (problem) errors.push(problem);
    else {
      const before = seen.get(code);
      const already = byCode.get(code);
      if (before != null) errors.push(`Se omite: código repetido en el archivo, vale la fila ${before}.`);
      else {
        seen.set(code, r.number);
        if (already) errors.push(`Se omite: ya existe la unidad ${code} («${already.name}»).`);
      }
    }
    out.push({ number: r.number, cells: UNIT_IMPORT_FIELDS.map(f => v[f.key] ?? ''), errors, value: errors.length ? undefined : u });
  }
  return out;
}
