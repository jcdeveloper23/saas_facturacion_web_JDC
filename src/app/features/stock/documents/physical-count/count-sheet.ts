import { ImportPreviewRow } from '../../shared/sheet-import-dialog.component';
import { SheetField, SheetRow, cellNum, datedName, downloadSheet } from '../../shared/sheet-io';
import { CountLine } from './count.model';

/**
 * La planilla de la toma física (`count_sheet.dart`): Código, Nombre, Stock
 * sistema y **Contado** vacío para llenarlo en el almacén. Al cargarla se usa
 * Código y Contado; Nombre y Stock sistema son de referencia.
 */
export const COUNT_SHEET_FIELDS: SheetField[] = [
  { key: 'sku', label: 'Código', aliases: ['codigo', 'referencia', 'sku', 'cod', 'codigo producto', 'codigo de barras'], required: true },
  { key: 'counted', label: 'Contado', aliases: ['contado', 'cantidad contada', 'conteo', 'stock contado', 'fisico', 'stock fisico'], required: true },
  { key: 'name', label: 'Nombre', aliases: ['nombre', 'descripcion', 'producto'] },
];

/** Descarga lo que hay en pantalla; lo ya contado sale escrito. */
export function downloadCountSheet(title: string, lines: CountLine[]): void {
  downloadSheet(datedName(title), [{
    name: 'Toma física',
    headers: ['Código', 'Nombre', 'Stock sistema', 'Contado'],
    rows: lines.map(l => [l.item.sku, l.item.name, l.system, l.counted ?? '']),
  }]);
}

/** Una fila útil de la planilla. */
export interface CountSheetValue { sku: string; counted: number; }

/**
 * Valida las filas: sin código o con el contado vacío se marcan como «no
 * contado» (error suave, no se usan); un contado que no es número o negativo,
 * o un código repetido, se informa. La búsqueda del artículo la hace la pantalla.
 */
export function validateCountSheet(rows: SheetRow[]): ImportPreviewRow<CountSheetValue>[] {
  const seen = new Set<string>();
  return rows.map(r => {
    const sku = (r.values['sku'] ?? '').trim();
    const raw = (r.values['counted'] ?? '').trim();
    const cells = COUNT_SHEET_FIELDS.map(f => r.values[f.key] ?? '');
    const errors: string[] = [];
    const n = cellNum(raw);
    if (!sku) errors.push('Sin código.');
    else if (!raw) errors.push('Sin contar: no se usa.');
    else if (n === null) errors.push(`«${raw}» no es una cantidad.`);
    else if (n < 0) errors.push('Lo contado no puede ser negativo.');
    else if (seen.has(sku)) errors.push(`El código ${sku} está repetido; vale la primera fila.`);
    if (!errors.length) seen.add(sku);
    return { number: r.number, cells, errors, value: errors.length ? undefined : { sku, counted: n! } };
  });
}
