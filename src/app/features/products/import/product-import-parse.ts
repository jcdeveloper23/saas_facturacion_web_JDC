import { normalizeHeader } from '../../stock/shared/sheet-io';
import { TaxRate } from '../../settings/models/settings.interfaces';
import { ProductType } from '../models/product.interface';

/** Las tarifas de IVA que admite un artículo (como Conectate). */
export const PRODUCT_VAT_RATES = [0, 5, 15];
export const DEFAULT_VAT_RATE = 15;

export interface TaxRateRef { code: string; name: string; rate: number; }

/** Si la empresa no tiene el catálogo `taxRates`, los de `setupCompany`. */
const DEFAULT_TAX_RATES: TaxRateRef[] = [
  { code: 'VAT15', name: 'IVA 15%', rate: 15 },
  { code: 'VAT5', name: 'IVA 5%', rate: 5 },
  { code: 'VAT0', name: 'IVA 0%', rate: 0 },
];

/**
 * La tarifa escrita en una celda: `15`, `15%`, `0.15`, `IVA 15%`, `SI`, `NO`,
 * `Exento`, o el código de una tarifa de la empresa (`VAT15`, export anterior).
 * Vacía → null (la decide quien llama). `NaN` si no se entiende.
 */
export function parseVatCell(text: string, taxRates: TaxRate[]): number | null {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const byCode = taxRates.find(t => t.code?.toUpperCase() === raw.toUpperCase());
  if (byCode) return byCode.rate;
  const t = normalizeHeader(raw);
  if (['si', 's', 'gravado', 'graba'].includes(t)) return DEFAULT_VAT_RATE;
  if (['no', 'n'].includes(t) || t.includes('exento') || t.includes('no objeto')) return 0;
  const m = raw.replace(/\s/g, '').match(/\d+([.,]\d+)?/);
  if (!m) return NaN;
  let v = Number(m[0].replace(',', '.'));
  if (!isFinite(v)) return NaN;
  if (v > 0 && v < 1) v = Math.round(v * 100 * 10000) / 10000;
  return v;
}

/** La tarifa de la empresa con ese porcentaje (la predeterminada si hay varias). */
export function taxRateFor(rate: number, taxRates: TaxRate[]): TaxRateRef {
  const list: TaxRateRef[] = taxRates.length ? taxRates : DEFAULT_TAX_RATES;
  const hits = list.filter(t => t.rate === rate);
  const t = hits.find(x => (x as TaxRate).isDefault) ?? hits[0];
  return t ? { code: t.code, name: t.name, rate } : { code: `VAT${rate}`, name: `IVA ${rate}%`, rate };
}

/** `Servicio`, `SERV`, `S`, `service` → servicio; vacío → null; lo demás, artículo. */
export function parseProductType(text: string): ProductType | null {
  const t = normalizeHeader(text);
  if (!t) return null;
  return t.startsWith('serv') || t === 's' ? 'service' : 'product';
}

/** «S», «sí», «x», «1»… → true; «N», «no», «0» → false; vacío → null. */
export function parseFlag(text: string): boolean | null {
  const t = normalizeHeader(text);
  if (!t) return null;
  return ['si', 's', 'x', '1', 'true', 'yes', 'activo', 'verdadero'].includes(t);
}

/** Número de una celda; vacío → null; texto que no es número → NaN. */
export function parseCellNumber(text: string): number | null {
  const t = String(text ?? '').replace('%', '').replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  return isFinite(n) ? n : NaN;
}

export const round6 = (n: number) => Math.round(n * 1_000_000) / 1_000_000;

export function fmtQty(n: number): string {
  return Number.isInteger(n) ? String(n) : String(round6(n));
}
