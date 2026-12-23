import { SheetField, downloadSheet } from '../../stock/shared/sheet-io';

/**
 * Columnas de la plantilla de Productos. Contrato común con Conectate
 * (`products/product_import.dart`): mismo orden y mismos encabezados, para que
 * un mismo Excel sirva en las dos apps. Los alias conservan lo que ya leía la
 * importación anterior (export de la web y listados de Migo: «P.V.P.»,
 * «precio», «stock actual»…). Alias ya normalizados (`normalizeHeader`).
 */
export const PRODUCT_IMPORT_FIELDS: SheetField[] = [
  { key: 'code', label: 'Código', required: true, aliases: [
    'codigo', 'cod', 'sku', 'referencia', 'ref', 'codigo producto', 'codigo articulo', 'codigo principal'] },
  { key: 'name', label: 'Nombre', aliases: [
    'nombre', 'descripcion', 'producto', 'articulo', 'nombre producto', 'nombre del producto', 'detalle'] },
  { key: 'type', label: 'Tipo', aliases: ['tipo', 'tipo producto', 'tipo de producto', 'clase'] },
  { key: 'category', label: 'Categoría', aliases: [
    'categoria', 'codigo categoria', 'familia', 'codigo familia', 'codigofamilia'] },
  { key: 'barcode', label: 'Código de barras', aliases: [
    'codigo de barras', 'codigo barras', 'codigobarras', 'ean', 'barcode'] },
  { key: 'iva', label: 'IVA %', aliases: [
    'iva', '% iva', 'iva %', 'tarifa iva', 'tarifa', 'impuesto', 'graba iva', 'codigo impuesto', 'codigoimpuesto'] },
  { key: 'cost', label: 'Costo', aliases: [
    'costo producto', 'costo', 'costo unitario', 'precio costo', 'preciocosto'] },
  { key: 'p1', label: 'Precio P1', aliases: [
    'precio de venta', 'precio venta', 'precioventa', 'pvp', 'p v p', 'precio unitario', 'valor unitario',
    'precio', 'precio 1', 'p1', 'lista 1'] },
  { key: 'p2', label: 'Precio P2', aliases: ['precio 2', 'p2', 'lista 2'] },
  { key: 'p3', label: 'Precio P3', aliases: ['precio 3', 'p3', 'lista 3'] },
  { key: 'p4', label: 'Precio P4', aliases: ['precio 4', 'p4', 'lista 4'] },
  { key: 'd1', label: 'Desc. máx. P1', aliases: ['desc max 1', 'descuento maximo p1', 'descuento maximo 1'] },
  { key: 'd2', label: 'Desc. máx. P2', aliases: ['desc max 2', 'descuento maximo p2', 'descuento maximo 2'] },
  { key: 'd3', label: 'Desc. máx. P3', aliases: ['desc max 3', 'descuento maximo p3', 'descuento maximo 3'] },
  { key: 'd4', label: 'Desc. máx. P4', aliases: ['desc max 4', 'descuento maximo p4', 'descuento maximo 4'] },
  { key: 'saleUnit', label: 'Unidad venta', aliases: ['unidad', 'unidad de venta', 'unidad venta'] },
  { key: 'purchaseUnit', label: 'Unidad compra', aliases: ['unidad de compra', 'unidad compra'] },
  { key: 'factor', label: 'Factor', aliases: ['factor conversion', 'factor de conversion'] },
  { key: 'min', label: 'Stock mínimo', aliases: ['stock minimo', 'stockmin', 'minimo'] },
  { key: 'max', label: 'Stock máximo', aliases: ['stock maximo', 'stockmax', 'maximo'] },
  { key: 'warehouse', label: 'Bodega', aliases: ['bodega', 'almacen', 'codigo bodega', 'codigo almacen'] },
  { key: 'stock', label: 'Existencia inicial', aliases: [
    'stock actual', 'stockactual', 'stock', 'existencia', 'existencias', 'saldo', 'inventario', 'cantidad'] },
];

/**
 * Columnas del «Exportar» anterior de la web que no están en la plantilla.
 * No salen en la plantilla; si el archivo las trae, se aplican.
 */
export const PRODUCT_IMPORT_LEGACY_FIELDS: SheetField[] = [
  { key: 'shortName', label: 'Nombre corto', aliases: ['nombrecorto'] },
  { key: 'notes', label: 'Notas', aliases: ['observaciones'] },
  { key: 'trackStock', label: 'Control stock', aliases: ['controlstock'] },
  { key: 'isSold', label: 'Se vende', aliases: ['sevende'] },
  { key: 'isPurchased', label: 'Se compra', aliases: ['secompra'] },
  { key: 'isPublic', label: 'Público', aliases: ['publico'] },
  { key: 'isBlocked', label: 'Bloqueado', aliases: [] },
  { key: 'isActive', label: 'Activo', aliases: [] },
];

export const ALL_PRODUCT_IMPORT_FIELDS = [...PRODUCT_IMPORT_FIELDS, ...PRODUCT_IMPORT_LEGACY_FIELDS];

/** Descarga la plantilla de Productos con una fila de ejemplo. */
export function downloadProductTemplate(): void {
  const example = [
    'ART001', 'Producto de ejemplo', 'Artículo', '', '7861234567890', 15, 2.5,
    4, 3.8, 3.6, 3.5, 0, 5, 10, 10, 'UND', 'CAJA', 12, 5, 100, '', 24,
  ];
  downloadSheet('Plantilla productos.xlsx', [
    { name: 'Productos', headers: PRODUCT_IMPORT_FIELDS.map(f => f.label), rows: [example] },
  ]);
}
