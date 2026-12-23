import { datedName, downloadSheet } from '../shared/sheet-io';
import { round2 } from '../shared/inventory-math';
import { ComboProduct, comboMetrics, unitCostOf } from './combo.model';

/**
 * Exporta los combos a Excel (réplica de `combo_export.dart`): hoja «Combos»
 * (una fila por combo con sus 4 listas) y «Componentes» (una por componente).
 * Con `withTax` («Descargar con impuestos») los precios salen con IVA.
 */
export function exportCombos(combos: ComboProduct[], components: Map<string, ComboProduct>, withTax = false): void {
  const price = (p: number, tax: number) => (withTax ? round2(p * (1 + tax / 100)) : p);
  const tag = withTax ? 'con IVA' : 'sin IVA';
  const rows: (string | number | null)[][] = [];
  const lines: (string | number | null)[][] = [];
  for (const c of combos) {
    const d = c.details;
    const m = comboMetrics(c.items, components);
    rows.push([
      c.sku, d.barcode, c.name, d.familyCode ? `${d.familyCode} · ${d.familyName}` : '', d.saleUnitCode, c.taxRate,
      ...d.prices.map(p => price(p.price, c.taxRate)), ...d.prices.map(p => p.maxDiscountPct),
      m.cost, d.commissionPct, d.isTourism ? 'Sí' : 'No', c.isActive ? 'Activo' : 'Inactivo',
    ]);
    for (const it of c.items) {
      const p = components.get(it.productId);
      lines.push([
        c.sku, c.name, it.sku, it.name, it.qty,
        p ? price(p.salePrice, p.taxRate) : null, p ? p.taxRate : null,
        p ? unitCostOf(p) : null, p ? round2(it.qty * unitCostOf(p)) : null,
      ]);
    }
  }
  downloadSheet(datedName(withTax ? 'Combos con impuestos' : 'Combos'), [
    {
      name: 'Combos',
      headers: ['Código', 'Código de barras', 'Nombre', 'Categoría', 'Unidad', 'IVA %',
        ...[1, 2, 3, 4].map(i => `Precio P${i} (${tag})`), ...[1, 2, 3, 4].map(i => `Desc. máx. P${i} %`),
        'Costo', 'Comisión %', 'Turismo', 'Estado'],
      rows,
    },
    {
      name: 'Componentes',
      headers: ['Código combo', 'Combo', 'Código artículo', 'Artículo', 'Cantidad', `Precio (${tag})`, 'IVA %', 'Costo unitario', 'Costo total'],
      rows: lines,
    },
  ]);
}
