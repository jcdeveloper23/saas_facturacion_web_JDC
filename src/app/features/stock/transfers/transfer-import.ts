import { StockItem } from '../documents/stock-document.model';
import { ImportPreviewRow } from '../shared/sheet-import-dialog.component';
import { SheetField, SheetRow, cellNum, downloadSheet } from '../shared/sheet-io';
import { MAX_TRANSFER_LINES, TransferLine, TransferWarehouse } from './stock-transfer.model';

/**
 * «Cargar traspasos por plantilla» (`transfer_template.dart`): una fila por
 * artículo con Origen, Destino (código o nombre del almacén), Código,
 * Cantidad y Notas. Las filas con el mismo origen y destino forman un
 * traspaso; todos quedan en **borrador** para revisarlos y aplicarlos.
 */
export const TRANSFER_IMPORT_FIELDS: SheetField[] = [
  { key: 'origin', label: 'Origen', aliases: ['origen', 'bodega origen', 'almacen origen', 'desde'], required: true },
  { key: 'destination', label: 'Destino', aliases: ['destino', 'bodega destino', 'almacen destino', 'hacia'], required: true },
  { key: 'sku', label: 'Código', aliases: ['codigo', 'referencia', 'sku', 'cod'], required: true },
  { key: 'qty', label: 'Cantidad', aliases: ['cantidad', 'cant', 'unidades'], required: true },
  { key: 'notes', label: 'Notas', aliases: ['notas', 'observacion', 'detalle'] },
];

export function downloadTransferTemplate(whs: TransferWarehouse[]): void {
  const a = whs[0]?.code ?? 'BOD1';
  const b = whs[1]?.code ?? 'BOD2';
  downloadSheet('Plantilla traspasos.xlsx', [{
    name: 'Traspasos',
    headers: TRANSFER_IMPORT_FIELDS.map(f => f.label),
    rows: [[a, b, 'PROD-001', 5, 'Ejemplo: borra esta fila']],
  }]);
}

export interface TransferImportValue {
  origin: TransferWarehouse;
  destination: TransferWarehouse;
  line: TransferLine;
}

/** Valida las filas contra los almacenes y los artículos con control de stock. */
export function validateTransferRows(
  rows: SheetRow[], whs: TransferWarehouse[], items: StockItem[],
): ImportPreviewRow<TransferImportValue>[] {
  const bySku = new Map(items.map(i => [i.sku.trim().toLowerCase(), i]));
  const wh = (v: string) => {
    const t = v.trim().toLowerCase();
    return whs.find(w => w.code.toLowerCase() === t || w.name.trim().toLowerCase() === t);
  };
  const seen = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  const out = rows.map(r => {
    const v = r.values;
    const cells = TRANSFER_IMPORT_FIELDS.map(f => v[f.key] ?? '');
    const errors: string[] = [];
    const o = wh(v['origin'] ?? '');
    const d = wh(v['destination'] ?? '');
    const sku = (v['sku'] ?? '').trim();
    const item = bySku.get(sku.toLowerCase());
    const q = cellNum(v['qty']);
    if (!o) errors.push(`El origen «${v['origin'] ?? ''}» no es un almacén.`);
    else if (!d) errors.push(`El destino «${v['destination'] ?? ''}» no es un almacén.`);
    else if (o.code === d.code) errors.push('El origen y el destino son el mismo.');
    else if (!item) errors.push(`No hay un artículo con control de stock con el código «${sku}».`);
    else if (q == null || q <= 0) errors.push('La cantidad tiene que ser un número mayor que cero.');
    if (errors.length || !o || !d || !item || q == null) return { number: r.number, cells, errors };
    const key = `${o.code}>${d.code}`;
    const ids = seen.get(key) ?? new Set<string>();
    if (ids.has(item.id)) return { number: r.number, cells, errors: ['Artículo repetido en este traspaso.'] };
    ids.add(item.id);
    seen.set(key, ids);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    const line: TransferLine = { productId: item.id, sku: item.sku, name: item.name, qty: q, notes: (v['notes'] ?? '').trim(), available: 0 };
    return { number: r.number, cells, errors, value: { origin: o, destination: d, line } };
  });
  // Un traspaso admite hasta 100 artículos: el grupo que se pasa se rechaza entero.
  for (const r of out) {
    const val = (r as ImportPreviewRow<TransferImportValue>).value;
    if (!val) continue;
    if ((counts.get(`${val.origin.code}>${val.destination.code}`) ?? 0) > MAX_TRANSFER_LINES) {
      r.errors.push(`${val.origin.code} → ${val.destination.code} pasa de ${MAX_TRANSFER_LINES} artículos; divídelo.`);
    }
  }
  return out;
}

/** Agrupa las filas válidas por origen → destino: un traspaso por grupo. */
export function groupTransferRows(rows: ImportPreviewRow[]): TransferImportValue[][] {
  const groups = new Map<string, TransferImportValue[]>();
  for (const r of rows) {
    const v = r.value as TransferImportValue | undefined;
    if (!v || r.errors.length) continue;
    const k = `${v.origin.code}>${v.destination.code}`;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  return [...groups.values()];
}
