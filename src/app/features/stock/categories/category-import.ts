import { downloadSheet, normalizeHeader, SheetField, SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow } from '../shared/sheet-import-dialog.component';
import { Category, FAMILY_ACCOUNT_SLOTS, categoryProblem, emptyCategory, parseProductType } from './category.model';

/**
 * Importar categorías desde Excel (réplica de `family_import.dart`).
 *  · Se identifican por su código (mayúsculas, máx. 8). Si ya existe, la fila se
 *    omite; repetida en el archivo, vale la primera.
 *  · «Código madre» puede existir ya o venir en el mismo archivo.
 *  · Una cuenta que no es de movimiento en el plan se descarta con aviso.
 */
export interface CategoryImportItem { family: Category; parentCode: string; }

const HEADERS = [
  'Código', 'Nombre', 'Código madre', 'Tipo',
  '% ganancia P1', '% ganancia P2', '% ganancia P3', '% ganancia P4', 'Comisión %',
  ...FAMILY_ACCOUNT_SLOTS.map(s => `Cuenta ${s.label.toLowerCase()}`),
];

export function downloadCategoryTemplate(): void {
  downloadSheet('Plantilla categorías.xlsx', [{
    name: 'Categorías',
    headers: HEADERS,
    rows: [
      ['BEB', 'Bebidas', '', 'Artículo', 30, 25, 20, 15, 2, '', '', '', '', '', ''],
      ['GAS', 'Gaseosas', 'BEB', 'Artículo', 35, 30, 25, 20, 0, '', '', '', '', '', ''],
    ],
  }]);
}

export const CATEGORY_IMPORT_FIELDS: SheetField[] = [
  { key: 'codigo', label: 'Código', required: true, aliases: ['codigo', 'cod', 'codigo categoria'] },
  { key: 'nombre', label: 'Nombre', required: true, aliases: ['nombre', 'categoria', 'descripcion', 'familia'] },
  { key: 'madre', label: 'Código madre', aliases: ['codigo madre', 'madre', 'categoria padre', 'padre', 'codigo padre'] },
  { key: 'tipo', label: 'Tipo', aliases: ['tipo', 'tipo producto'] },
  ...[1, 2, 3, 4].map(i => ({
    key: `ganancia${i}`, label: `% ganancia P${i}`,
    aliases: [`% ganancia p${i}`, `ganancia p${i}`, `ganancia ${i}`, `utilidad ${i}`, `margen ${i}`],
  })),
  { key: 'comision', label: 'Comisión %', aliases: ['comision %', 'comision'] },
  ...FAMILY_ACCOUNT_SLOTS.map(s => ({
    key: s.key, label: `Cuenta ${s.label.toLowerCase()}`, aliases: [normalizeHeader(`Cuenta ${s.label}`)],
  })),
];

/** `parseNumber` de Conectate: el separador que va último es el decimal. */
export function parseNumber(text: string): number | null {
  let s = String(text ?? '').trim().replace(/[\s$%]/g, '');
  if (!s) return null;
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) s = comma > dot ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (comma >= 0) s = (s.match(/,/g)?.length ?? 0) > 1 ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(s);
  return s && isFinite(n) ? n : null;
}

function inCycle(code: string, parentOf: Map<string, string>): boolean {
  const visited = new Set([code]);
  let cur = parentOf.get(code);
  while (cur != null) {
    if (visited.has(cur)) return true;
    visited.add(cur);
    cur = parentOf.get(cur);
  }
  return false;
}

/** Convierte las filas leídas en filas de vista previa (con `value` si se importan). */
export function planCategoryImport(
  rows: SheetRow[], existing: Category[], movementCodes: Set<string> | null,
): ImportPreviewRow<CategoryImportItem>[] {
  const byCode = new Map(existing.map(f => [f.code.toUpperCase(), f]));
  const inFile = new Set(rows.map(r => r.values['codigo'].trim().toUpperCase()).filter(Boolean));
  const seen = new Map<string, number>();
  const parentOf = new Map<string, string>();
  const out: ImportPreviewRow<CategoryImportItem>[] = [];

  for (const r of rows) {
    const v = r.values;
    const cells = CATEGORY_IMPORT_FIELDS.map(f => v[f.key] ?? '');
    const code = v['codigo'].trim().toUpperCase();
    const name = v['nombre'].replace(/\s+/g, ' ').trim();
    if (!code && !name) continue;
    const errors: string[] = [];
    const warnings: string[] = [];
    const pct = (key: string, label: string) => {
      const t = v[key] ?? '';
      if (!t.trim()) return 0;
      const n = parseNumber(t);
      if (n == null) errors.push(`${label} «${t}» no es un número.`);
      return n ?? 0;
    };
    const margins = [1, 2, 3, 4].map(i => pct(`ganancia${i}`, `El % de ganancia P${i}`));
    const commission = pct('comision', 'La comisión');
    const accounts: Category['accounts'] = {};
    for (const s of FAMILY_ACCOUNT_SLOTS) {
      const c = (v[s.key] ?? '').trim();
      if (!c) continue;
      if (movementCodes && movementCodes.size && !movementCodes.has(c)) {
        warnings.push(`La cuenta ${c} (${s.label.toLowerCase()}) no es una cuenta de movimiento del plan: se omite.`);
        continue;
      }
      accounts[s.key] = c;
    }
    const parentCode = v['madre'].trim().toUpperCase();
    if (parentCode && !byCode.has(parentCode) && !inFile.has(parentCode)) {
      errors.push(`La categoría madre ${parentCode} no existe ni viene en el archivo.`);
    }
    if (parentCode && parentCode === code) errors.push('Una categoría no puede ser su propia madre.');
    const family: Category = {
      ...emptyCategory(), code, name,
      parentId: byCode.get(parentCode)?.id ?? '', parentCode,
      productType: parseProductType(v['tipo']), marginPcts: margins, commissionPct: commission, accounts,
    };
    const problem = categoryProblem(family);
    if (problem) errors.unshift(problem);
    if (!errors.length) {
      const before = seen.get(code);
      const already = byCode.get(code);
      if (before != null) errors.push(`Se omite: código repetido en el archivo, vale la fila ${before}.`);
      else if (already) errors.push(`Se omite: ya existe la categoría ${code} («${already.name}»).`);
      else {
        seen.set(code, r.number);
        if (parentCode) parentOf.set(code, parentCode);
      }
    }
    out.push({ number: r.number, cells, errors, warnings, value: errors.length ? undefined : { family, parentCode } });
  }

  // Un ciclo entre filas nuevas no se escribe, ni la hija de una madre nueva rechazada.
  for (const p of out) {
    if (p.value && inCycle(p.value.family.code, parentOf)) {
      p.errors.push('Las categorías madre forman un círculo.');
      p.value = undefined;
    }
  }
  let changed = true;
  while (changed) {
    changed = false;
    const created = new Set(out.filter(p => p.value).map(p => p.value!.family.code));
    for (const p of out) {
      const parent = p.value?.parentCode ?? '';
      if (!p.value || !parent || byCode.has(parent) || created.has(parent)) continue;
      p.errors.push(`Su categoría madre ${parent} no se importa.`);
      p.value = undefined;
      changed = true;
    }
  }
  return out;
}
