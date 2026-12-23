import { ImportPreviewRow } from '../shared/sheet-import-dialog.component';
import { SheetField, SheetRow, cellNum, downloadSheet } from '../shared/sheet-io';
import { StockItem } from './stock-document.model';
import { unitFromText } from './stock-line-units';
import { StockLineSeed } from './stock-lookups.service';

/**
 * Importar las líneas de un ingreso o una baja desde Excel o CSV: código,
 * cantidad, costo (solo ingreso) y unidad. Nada se escribe en Firestore: las
 * filas buenas vuelven al formulario. Réplica de `stock_lines_import.dart`.
 */
export function stockLineFields(receipt: boolean): SheetField[] {
  return [
    { key: 'code', label: 'Código', aliases: ['codigo', 'referencia', 'sku', 'cod'], required: true },
    { key: 'qty', label: 'Cantidad', aliases: ['cantidad', 'cant'], required: true },
    ...(receipt ? [{ key: 'cost', label: 'Costo', aliases: ['costo', 'costo unitario', 'precio'] }] : []),
    { key: 'unit', label: 'Unidad', aliases: ['unidad', 'und', 'medida'] },
  ];
}

export function stockLinesHint(receipt: boolean): string {
  return `Columnas: código del artículo y cantidad${receipt ? ', costo unitario' : ''} y, si quieres, la unidad `
    + '(la de venta o la de compra). Los artículos que ya están en el documento se omiten.';
}

/** Valida cada fila contra los artículos con control de stock. `taken`: los que ya están en el documento. */
export function validateStockLines(
  rows: SheetRow[], items: StockItem[], receipt: boolean, taken: Set<string>,
): ImportPreviewRow<StockLineSeed>[] {
  const fields = stockLineFields(receipt);
  const bySku = new Map(items.map(i => [i.sku.trim().toLowerCase(), i]));
  const seen = new Set<string>();
  return rows.map(r => {
    const v = r.values;
    const cells = fields.map(f => v[f.key] ?? '');
    const errors: string[] = [];
    const code = (v['code'] ?? '').trim();
    const item = bySku.get(code.toLowerCase());
    const qty = cellNum(v['qty']);
    let value: StockLineSeed | undefined;
    if (!code) errors.push('Falta el código.');
    else if (!item) errors.push('No hay un artículo con control de stock con ese código.');
    else if (qty === null || qty <= 0) errors.push('La cantidad tiene que ser mayor que cero.');
    else if (taken.has(item.id) || seen.has(item.id)) errors.push('Ya está en el documento o repetido en el archivo.');
    else {
      seen.add(item.id);
      const unit = unitFromText(item, v['unit'] ?? '');
      const cost = receipt ? cellNum(v['cost']) : null;
      if (!unit) errors.push('Unidad desconocida para este artículo.');
      else if (cost !== null && cost < 0) errors.push('El costo no puede ser negativo.');
      else {
        value = {
          productId: item.id, qty, unitCost: cost === null ? 0 : cost / unit.factor,
          unitCode: unit.code, unitName: unit.name, unitFactor: unit.factor,
        };
      }
    }
    return { number: r.number, cells, errors, value };
  });
}

/** La plantilla: encabezados y una fila de ejemplo. */
export function downloadStockLinesTemplate(receipt: boolean): void {
  downloadSheet(receipt ? 'plantilla_ingreso.xlsx' : 'plantilla_baja.xlsx', [{
    name: 'Lineas',
    headers: ['Código', 'Cantidad', ...(receipt ? ['Costo'] : []), 'Unidad'],
    rows: [['ART-001', 10, ...(receipt ? [2.5] : []), '']],
  }]);
}
