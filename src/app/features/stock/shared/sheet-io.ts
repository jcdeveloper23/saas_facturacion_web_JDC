import * as XLSX from 'xlsx';

/**
 * Plantillas y lectura de Excel del módulo Inventario (réplica de
 * `catalog_xlsx.dart` e `import/import_table.dart` de Conectate).
 *
 * Uso típico en una pantalla:
 *   downloadSheet('Plantilla categorías.xlsx', [{ name: 'Categorías', headers, rows: [ejemplo] }]);
 *   const rows = await readSheetFile(file, FIELDS);   // filas con las claves de FIELDS
 */

/** Una hoja: encabezados en la fila 1 y luego las filas (num → número). */
export interface SheetSpec {
  name: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
}

/** Descarga un `.xlsx` con una o varias hojas. */
export function downloadSheet(fileName: string, sheets: SheetSpec[]): void {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet([s.headers, ...s.rows.map(r => r.map(v => v ?? ''))]);
    ws['!cols'] = s.headers.map(() => ({ wch: 18 }));
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  const name = fileName.replace(/[\\/:*?"<>|]/g, ' ');
  XLSX.writeFile(wb, name.endsWith('.xlsx') ? name : `${name}.xlsx`);
}

/** `Kardex` → `Kardex 2026-12-23.xlsx`. */
export function datedName(base: string): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${base} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`;
}

/** Un dato que se puede importar. `aliases` ya normalizados (ver `normalizeHeader`). */
export interface SheetField {
  key: string;
  label: string;
  aliases: string[];
  required?: boolean;
}

/** Una fila leída: su número en Excel (desde 1) y los valores por clave de campo. */
export interface SheetRow {
  number: number;
  values: Record<string, string>;
}

/** Minúsculas, sin tildes ni signos: «Código de barras» → «codigo de barras». */
export function normalizeHeader(h: unknown): string {
  return String(h ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9%]+/g, ' ').trim();
}

/**
 * Lee la primera hoja de un archivo y empareja columnas con `fields`. Busca la
 * fila de encabezados en las primeras 15 (los listados de otros sistemas traen
 * títulos arriba) y descarta filas vacías y las que repiten el encabezado.
 * Lanza un Error con un mensaje para el usuario si falta un campo obligatorio.
 */
export async function readSheetFile(file: File, fields: SheetField[]): Promise<SheetRow[]> {
  const data = new Uint8Array(await file.arrayBuffer());
  const wb = XLSX.read(data, { type: 'array' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error('El archivo no tiene hojas.');
  const aoa: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true });

  const matchCol = (headers: string[], f: SheetField) => {
    const names = [normalizeHeader(f.label), normalizeHeader(f.key), ...f.aliases.map(normalizeHeader)];
    return headers.findIndex(h => h && names.includes(h));
  };

  let headerIdx = -1;
  let best = 0;
  for (let i = 0; i < Math.min(15, aoa.length); i++) {
    const headers = (aoa[i] ?? []).map(normalizeHeader);
    const hits = fields.filter(f => matchCol(headers, f) >= 0).length;
    if (hits > best) { best = hits; headerIdx = i; }
  }
  if (headerIdx < 0) throw new Error('No se encontró la fila de encabezados. Usa la plantilla.');

  const headers = (aoa[headerIdx] ?? []).map(normalizeHeader);
  const cols = new Map(fields.map(f => [f.key, matchCol(headers, f)]));
  const missing = fields.filter(f => f.required && (cols.get(f.key) ?? -1) < 0);
  if (missing.length) throw new Error(`Faltan columnas: ${missing.map(f => f.label).join(', ')}.`);

  const out: SheetRow[] = [];
  for (let i = headerIdx + 1; i < aoa.length; i++) {
    const cells = aoa[i] ?? [];
    if (cells.every(c => String(c ?? '').trim() === '')) continue;
    if (cells.map(normalizeHeader).join('|') === headers.join('|')) continue;
    const values: Record<string, string> = {};
    for (const f of fields) {
      const c = cols.get(f.key) ?? -1;
      values[f.key] = c >= 0 ? String(cells[c] ?? '').trim() : '';
    }
    out.push({ number: i + 1, values });
  }
  return out;
}

/** Número de una celda (acepta coma decimal y «12 %»). Vacío o inválido → null. */
export function cellNum(v: string | undefined): number | null {
  const t = String(v ?? '').replace('%', '').replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return isFinite(n) ? n : null;
}

/** «sí», «si», «x», «1», «true», «activo» → true. */
export function cellBool(v: string | undefined, fallback = false): boolean {
  const t = normalizeHeader(v);
  if (!t) return fallback;
  return ['si', 's', 'x', '1', 'true', 'yes', 'activo', 'verdadero'].includes(t);
}
