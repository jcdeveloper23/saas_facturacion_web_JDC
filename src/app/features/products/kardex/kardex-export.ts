import { downloadSheet, datedName } from '../../stock/shared/sheet-io';
import { KardexLine, kardexTypeLabel } from './kardex-entry';
import { KardexDocInfo, kardexDetail } from './kardex.service';

const HEADERS = [
  'Fecha', 'Bodega', 'Detalle', 'Proveedor / Cliente', 'Tipo',
  'Entrada', 'Salida', 'Precio', 'Existencia', 'Costo unit.', 'Total',
];

/** dd/mm/aaaa, como `feDate` de Conectate. */
export function kardexDate(d: Date | null): string {
  if (!d) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

/** El kardex en Excel, con las filas que se ven con los filtros (réplica de kardex_export.dart). */
export function exportKardexExcel(
  title: string, period: string, lines: KardexLine[], docs: Map<string, KardexDocInfo>,
): void {
  const rows = lines.map(l => [
    kardexDate(l.move.date),
    l.move.warehouseName || l.move.warehouseCode,
    kardexDetail(l.move, docs.get(l.move.sourceDocId)),
    docs.get(l.move.sourceDocId)?.party ?? '',
    kardexTypeLabel(l.move),
    l.qtyIn === 0 ? null : l.qtyIn,
    l.qtyOut === 0 ? null : l.qtyOut,
    l.price,
    l.balanceQty,
    l.balanceUnitCost,
    l.balanceTotal,
  ]);
  downloadSheet(datedName(`${title} ${period}`), [
    { name: 'Kardex', headers: HEADERS, rows },
  ]);
}
