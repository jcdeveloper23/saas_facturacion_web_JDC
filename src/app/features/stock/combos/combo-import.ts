import { PriceTier } from '../../products/models/price-list';
import { Category } from '../categories/category.model';
import { parseNumber } from '../categories/category-import';
import { downloadSheet, normalizeHeader, SheetField, SheetRow } from '../shared/sheet-io';
import { ImportPreviewRow } from '../shared/sheet-import-dialog.component';
import { ProductUnit } from '../units/units.service';
import { ComboDetails, emptyComboDetails, marginsAgainst, parseVatRate } from './combo-details';
import { ComboItem, ComboProduct, comboMetrics, comboProblem, notAllowedAsComponent } from './combo.model';

/**
 * Importar combos desde Excel (réplica de `combo_import.dart`).
 * Una fila por componente: las filas con el mismo «Código combo» forman un
 * combo, y sus datos se toman de su primera fila. Si ya hay un artículo con
 * ese código, se omite. Un error en cualquier fila rechaza el combo entero.
 * P2-P4 vacíos valen lo de P1; «Desc. máx. %» vale para las 4 listas.
 * Los precios van sin IVA; IVA vacío = 15 %.
 */
export interface ComboImportItem {
  sku: string; name: string; taxRate: number; items: ComboItem[]; details: ComboDetails; cost: number;
}

export const COMBO_DEFAULT_VAT = 15;

export function downloadComboTemplate(): void {
  downloadSheet('Plantilla combos.xlsx', [{
    name: 'Combos',
    headers: ['Código combo', 'Nombre combo', 'Código de barras', 'IVA %', 'Precio P1', 'Precio P2', 'Precio P3', 'Precio P4',
      'Desc. máx. %', 'Comisión %', 'Unidad', 'Categoría', 'Turismo', 'Código componente', 'Cantidad'],
    rows: [
      ['DESAY1', 'Combo desayuno', '7861234567890', 15, 4.5, 4.2, 4, 3.8, 10, 0, 'UND', 'BEB', 'No', 'CAFE01', 1],
      ['DESAY1', '', '', '', '', '', '', '', '', '', '', '', '', 'SAND01', 1],
    ],
  }]);
}

export const COMBO_IMPORT_FIELDS: SheetField[] = [
  { key: 'combo', label: 'Código combo', required: true, aliases: ['codigo combo', 'combo', 'sku combo'] },
  { key: 'nombre', label: 'Nombre combo', aliases: ['nombre combo', 'nombre', 'descripcion'] },
  { key: 'barras', label: 'Código de barras', aliases: ['codigo de barras', 'ean', 'barras'] },
  { key: 'iva', label: 'IVA', aliases: ['iva %', 'iva', 'tarifa iva'] },
  { key: 'p1', label: 'Precio P1', aliases: ['precio p1', 'p1', 'pvp', 'precio'] },
  { key: 'p2', label: 'Precio P2', aliases: ['precio p2', 'p2'] },
  { key: 'p3', label: 'Precio P3', aliases: ['precio p3', 'p3'] },
  { key: 'p4', label: 'Precio P4', aliases: ['precio p4', 'p4'] },
  { key: 'desc', label: 'Desc. máx. %', aliases: ['desc max %', 'descuento maximo', 'desc max'] },
  { key: 'comision', label: 'Comisión %', aliases: ['comision %', 'comision'] },
  { key: 'unidad', label: 'Unidad', aliases: ['unidad', 'unidad venta'] },
  { key: 'categoria', label: 'Categoría', aliases: ['categoria', 'codigo categoria', 'familia'] },
  { key: 'turismo', label: 'Turismo', aliases: ['turismo'] },
  { key: 'componente', label: 'Código componente', required: true, aliases: ['codigo componente', 'componente', 'codigo articulo', 'articulo'] },
  { key: 'cantidad', label: 'Cantidad', required: true, aliases: ['cantidad', 'cant'] },
];

/** Una fila de vista previa por combo (la primera fila del grupo). */
export function planComboImport(
  rows: SheetRow[], products: ComboProduct[], families: Category[], units: ProductUnit[],
): ImportPreviewRow<ComboImportItem>[] {
  const bySku = new Map(products.map(p => [p.sku.trim().toUpperCase(), p]));
  const famByCode = new Map(families.map(f => [f.code.toUpperCase(), f]));
  const unitByCode = new Map(units.map(u => [u.code, u]));
  const groups = new Map<string, SheetRow[]>();
  for (const r of rows) {
    const code = r.values['combo'].trim().toUpperCase();
    if (!code && !r.values['componente'].trim()) continue;
    groups.set(code, [...(groups.get(code) ?? []), r]);
  }

  const out: ImportPreviewRow<ComboImportItem>[] = [];
  for (const [code, group] of groups) {
    const first = group[0];
    const v = first.values;
    const cells = COMBO_IMPORT_FIELDS.map(f => f.key === 'componente' ? group.map(g => g.values['componente']).join(', ') : v[f.key] ?? '');
    const name = v['nombre'].replace(/\s+/g, ' ').trim();
    const errors: string[] = [];
    const warnings: string[] = [];
    const push = (value?: ComboImportItem) => out.push({ number: first.number, cells, errors, warnings, value });
    if (!code) { errors.push('Filas con componente pero sin «Código combo».'); push(); continue; }
    const existing = bySku.get(code);
    if (existing) { errors.push(`Se omite: ya existe un artículo con el código ${code} («${existing.name}»).`); push(); continue; }

    const number = (r: SheetRow, key: string, label: string, empty = 0) => {
      const t = (r.values[key] ?? '').trim();
      if (!t) return empty;
      const n = parseNumber(t);
      if (n == null) errors.push(`Fila ${r.number}: ${label} «${t}» no es un número.`);
      return n ?? empty;
    };
    const tax = parseVatRate(v['iva'], COMBO_DEFAULT_VAT);
    if (tax == null) errors.push(`No se entiende el IVA «${v['iva']}».`);
    const rate = tax ?? COMBO_DEFAULT_VAT;
    const p1 = number(first, 'p1', 'El precio P1');
    const disc = number(first, 'desc', 'El descuento máximo');
    const listPrices = [p1, ...['p2', 'p3', 'p4'].map(k => number(first, k, `El precio ${k.toUpperCase()}`, p1))];
    if (p1 === 0) warnings.push('El combo queda con precio 0.');

    const items: ComboItem[] = [];
    const comps = new Map<string, ComboProduct>();
    for (const r of group) {
      const c = r.values['componente'].trim().toUpperCase();
      const qty = number(r, 'cantidad', 'La cantidad');
      const p = bySku.get(c);
      if (!p) { errors.push(`Fila ${r.number}: no existe el artículo ${c}.`); continue; }
      const why = notAllowedAsComponent(p);
      if (why) errors.push(`Fila ${r.number} (${c}): ${why}`);
      comps.set(p.id, p);
      items.push({ productId: p.id, sku: p.sku, name: p.name, qty });
    }
    const famCode = v['categoria'].trim().toUpperCase();
    const fam = famByCode.get(famCode);
    if (famCode && !fam) warnings.push(`No existe la categoría ${famCode}: queda sin categoría.`);
    const unitCode = v['unidad'].trim().toUpperCase();
    const unit = unitByCode.get(unitCode);
    if (unitCode && !unit) warnings.push(`No existe la unidad ${unitCode}: queda sin unidad.`);
    const tourism = normalizeHeader(v['turismo']);
    const commission = number(first, 'comision', 'La comisión');
    const cost = comboMetrics(items, comps).cost;
    const prices: PriceTier[] = marginsAgainst(
      listPrices.map((price, i) => ({ list: i + 1, price, marginPct: 0, maxDiscountPct: disc })), cost);
    if (!errors.length) {
      const p = comboProblem({ sku: code, name, taxRate: rate, items, components: comps, prices, commissionPct: commission });
      if (p) errors.push(p);
    }
    if (errors.length) { push(); continue; }
    push({
      sku: code, name, taxRate: rate, items, cost,
      details: {
        ...emptyComboDetails(),
        barcode: v['barras'].trim(), prices, commissionPct: commission,
        saleUnitCode: unit?.code ?? '', saleUnitName: unit?.name ?? '',
        familyId: fam?.id ?? '', familyCode: fam?.code ?? '', familyName: fam?.name ?? '',
        isTourism: tourism === 'si' || tourism === 's',
      },
    });
  }
  return out;
}
