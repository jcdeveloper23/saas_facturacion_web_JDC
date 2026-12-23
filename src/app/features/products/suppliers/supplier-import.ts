import { SheetField, SheetRow, cellNum, downloadSheet } from '../../stock/shared/sheet-io';
import { ImportPreviewRow } from '../../stock/shared/sheet-import-dialog.component';
import { ProductSupplierDoc, SupplierPersona, emptyProductSupplier } from './product-supplier';

/**
 * Importar los proveedores de los artículos desde Excel (supplier_import.dart):
 * código del artículo, RUC (o código) del proveedor, código del proveedor,
 * precio y descuento. El proveedor tiene que existir como persona proveedora.
 * Repetir la importación actualiza: el documento lleva el id de la persona.
 */
export const SUPPLIER_IMPORT_FIELDS: SheetField[] = [
  { key: 'sku', label: 'Código artículo', required: true,
    aliases: ['codigo del articulo', 'codigo articulo', 'codigo producto', 'codigo', 'sku', 'referencia'] },
  { key: 'supplier', label: 'RUC proveedor', required: true,
    aliases: ['ruc o codigo del proveedor', 'ruc', 'identificacion', 'codigo proveedor', 'proveedor', 'cedula'] },
  { key: 'ref', label: 'Código del proveedor',
    aliases: ['codigo del proveedor para el articulo', 'referencia proveedor', 'ref proveedor', 'codigo en proveedor'] },
  { key: 'price', label: 'Precio compra', aliases: ['precio', 'costo', 'precio de compra'] },
  { key: 'discount', label: 'Descuento', aliases: ['descuento %', 'dto', '% descuento'] },
];

export interface SupplierImportItem { productId: string; supplier: ProductSupplierDoc; }

export function downloadSupplierTemplate(): void {
  downloadSheet('Plantilla proveedores de artículos.xlsx', [{
    name: 'Proveedores',
    headers: SUPPLIER_IMPORT_FIELDS.map(f => f.label),
    rows: [['ART-001', '1790012345001', 'PRV-778', 4.5, 0]],
  }]);
}

/** Índice RUC → persona, y código de proveedor → persona si el RUC no lo ocupa. */
export function indexSuppliers(list: SupplierPersona[]): Map<string, SupplierPersona> {
  const r = new Map<string, SupplierPersona>();
  for (const p of list) if (p.taxId) r.set(p.taxId, p);
  for (const p of list) if (p.code && !r.has(p.code)) r.set(p.code, p);
  return r;
}

/** Valida cada fila contra los artículos y proveedores ya leídos. */
export function planSupplierImport(
  rows: SheetRow[],
  products: Map<string, { id: string; name: string }>,
  suppliers: Map<string, SupplierPersona>,
): ImportPreviewRow<SupplierImportItem>[] {
  const seen = new Set<string>();
  return rows.map(r => {
    const v = r.values;
    const sku = (v['sku'] ?? '').toUpperCase();
    const key = v['supplier'] ?? '';
    const cells = SUPPLIER_IMPORT_FIELDS.map(f => v[f.key] ?? '');
    const product = products.get(sku);
    const persona = suppliers.get(key);
    const fail = (msg: string): ImportPreviewRow<SupplierImportItem> => ({ number: r.number, cells, errors: [msg] });
    if (!sku) return fail('Falta el código del artículo');
    if (!product) return fail(`No hay ningún artículo con el código ${sku}`);
    if (!key) return fail('Falta el RUC o código del proveedor');
    if (!persona) return fail(`No hay ningún proveedor con ${key}`);
    if (seen.has(`${product.id}|${persona.id}`)) return fail('Repetido en el archivo: vale la primera fila');
    seen.add(`${product.id}|${persona.id}`);
    const price = cellNum(v['price']) ?? 0;
    const discountPct = cellNum(v['discount']) ?? 0;
    if (price < 0) return fail('El precio no puede ser negativo');
    if (discountPct < 0 || discountPct > 100) return fail('El descuento va de 0 a 100 %');
    return {
      number: r.number,
      cells: [`${sku} · ${product.name}`, persona.name, ...cells.slice(2)],
      errors: [],
      value: {
        productId: product.id,
        supplier: {
          ...emptyProductSupplier(),
          id: persona.id,
          supplierCode: persona.id,
          supplierName: persona.name,
          supplierTaxId: persona.taxId,
          supplierRef: v['ref'] ?? '',
          price,
          discountPct,
        },
      },
    };
  });
}
