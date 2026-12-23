import { formatQty, round2 } from '../shared/inventory-math';
import { STOCK_DOC_TYPES, StockDocument, costPerLineUnit, lineValue } from './stock-document.model';
import { relatedTypeLabel } from './stock-lookups.service';

const esc = (s: string) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const money = (v: number) => `$ ${v.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d: Date | null) => (d ? d.toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-');

/**
 * Imprime un documento de inventario con la vista de impresión del navegador.
 * Mismo contenido que el PDF de Conectate (`stock_document_pdf.dart`): empresa,
 * número, datos, líneas con unidad y detalle, total y firmas; anulado en rojo.
 */
export function printStockDocument(d: StockDocument, company: { name: string; ruc: string }): void {
  const label = STOCK_DOC_TYPES[d.type].label;
  const isCount = d.type === 'physicalCount';
  const data: [string, string][] = [
    ['Fecha', day(d.date)],
    ['Almacén', d.warehouseName ? `${d.warehouseCode} ${d.warehouseName}` : d.warehouseCode],
    ['Motivo', d.reason],
    ...(d.supplierName ? [['Proveedor', d.supplierName] as [string, string]] : []),
    ...(d.relatedDocNumber ? [['Relacionado', `${relatedTypeLabel(d.relatedDocType)} ${d.relatedDocNumber}`] as [string, string]] : []),
    ...(d.accountCode ? [['Cuenta contable', `${d.accountCode} ${d.accountName}`] as [string, string]] : []),
    ...(d.replacesNumber ? [['Reemplaza a', d.replacesNumber] as [string, string]] : []),
    ...(d.notes ? [[d.type === 'receipt' ? 'Observación' : 'Notas', d.notes] as [string, string]] : []),
    ['Hecho por', d.createdByName || '-'],
  ];
  const rows = d.lines.map(l => `<tr>
    <td>${esc(l.sku)}</td>
    <td>${esc(l.name)}${l.note ? `<br><small>${esc(l.note)}</small>` : ''}</td>
    <td>${esc(l.unitName || '-')}</td>
    <td class="r">${formatQty(l.qty)}</td>
    <td class="r">${money(costPerLineUnit(l))}</td>
    <td class="r">${money(round2(lineValue(l)))}</td></tr>`).join('');

  const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>${esc(label)} ${esc(d.number)}</title>
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 10px; color: #111; }
  header { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #FF9800; padding-bottom: 6px; margin-bottom: 10px; }
  h1 { font-size: 14px; margin: 0; text-align: right; } h2 { font-size: 12px; margin: 0; text-align: right; }
  .muted { color: #6B7280; } .void { color: #DC2626; font-weight: bold; font-size: 12px; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; } td, th { padding: 3px 4px; vertical-align: top; }
  .data td:first-child { font-weight: bold; width: 110px; }
  .lines { margin-top: 10px; } .lines th { background: #F3F4F7; text-align: left; }
  .lines tr + tr td { border-top: 0.5px solid #DBDFE6; } .r { text-align: right; }
  .total { text-align: right; font-weight: bold; font-size: 12px; margin-top: 8px; }
  .signs { display: flex; justify-content: space-around; margin-top: 60px; }
  .signs div { width: 170px; border-top: 1px solid #000; text-align: center; padding-top: 3px; }
</style></head><body>
<header>
  <div><strong style="font-size:12px">${esc(company.name || 'Empresa')}</strong>${company.ruc ? `<div class="muted">RUC ${esc(company.ruc)}</div>` : ''}</div>
  <div><h1>${esc(label.toUpperCase())}</h1><h2>${esc(d.number)}</h2></div>
</header>
${d.status === 'void' ? `<div class="void">ANULADO${d.voidedAt ? ' el ' + day(d.voidedAt) : ''}: ${esc(d.voidReason)}</div>` : ''}
<table class="data">${data.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>
<table class="lines"><thead><tr><th>Código</th><th>Nombre / detalle</th><th>Unidad</th>
  <th class="r">${isCount ? 'Contado' : 'Cantidad'}</th><th class="r">Costo u.</th><th class="r">Total</th></tr></thead>
<tbody>${rows}</tbody></table>
<div class="total">${isCount ? 'Valor neto de las diferencias' : 'Total'}: ${money(d.totalCost)}</div>
<div class="signs"><div>Elaborado por</div><div>Revisado por</div><div>${d.type === 'receipt' ? 'Recibido por' : 'Entregado por'}</div></div>
<p class="muted" style="margin-top:24px">Emitido el ${day(new Date())}</p>
</body></html>`;

  const w = window.open('', '_blank', 'width=900,height=1100');
  if (!w) throw new Error('El navegador bloqueó la ventana de impresión: permite las ventanas emergentes.');
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
