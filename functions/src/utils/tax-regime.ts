/**
 * La leyenda del régimen RIMPE del emisor (2026-12-30): va en el RIDE y en el
 * XML de todos los comprobantes, en `<contribuyenteRimpe>`, la última etiqueta de
 * `<infoTributaria>` (ficha técnica offline v2.34, anexo 22).
 *
 * `companies/{cid}.sri.regimen` llega como `RIMPE_EMPRENDEDOR` (alta desde
 * Conectate) o `rimpe_emprendedor` (web de FacturaEc). El régimen general no
 * lleva leyenda: devuelve ''.
 *
 * Ojo: los XSD de docs/ son anteriores y solo admiten el texto del emprendedor;
 * el de negocio popular sale de la ficha.
 */
export function rimpeLegend(raw: unknown): string {
  const v = String(raw ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (v === 'RIMPE_EMPRENDEDOR') return 'CONTRIBUYENTE RÉGIMEN RIMPE';
  if (v === 'RIMPE_NEGOCIO_POPULAR') return 'CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE';
  return '';
}
