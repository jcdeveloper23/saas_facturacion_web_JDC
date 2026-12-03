/**
 * Valor en letras, como el sistema actual: 501079 centavos → «CINCO MIL DIEZ 79/100». Puro.
 */

const UNITS = ['', 'UNO', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE', 'DIEZ',
  'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE', 'VEINTE',
  'VEINTIUNO', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO',
  'VEINTINUEVE'];
const TENS = ['', '', '', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
const HUNDREDS = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS',
  'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

/** 0–999 en letras ('' para 0). */
function upTo999(n: number): string {
  if (n === 0) return '';
  if (n === 100) return 'CIEN';
  const h = Math.floor(n / 100), r = n % 100;
  const rest = r < 30 ? UNITS[r] : TENS[Math.floor(r / 10)] + (r % 10 ? ` Y ${UNITS[r % 10]}` : '');
  return [HUNDREDS[h], rest].filter(Boolean).join(' ');
}

/** Entero en letras ('CERO' para 0). «UNO» se apocopa a «UN» delante de MIL y MILLÓN(ES). */
export function integerInWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return 'CERO';
  const apocope = (s: string) => s.replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/UNO$/, 'UN');
  const millions = Math.floor(n / 1_000_000), thousands = Math.floor((n % 1_000_000) / 1000), rest = n % 1000;
  const parts: string[] = [];
  if (millions) parts.push(millions === 1 ? 'UN MILLÓN' : `${apocope(integerInWords(millions))} MILLONES`);
  if (thousands) parts.push(thousands === 1 ? 'MIL' : `${apocope(upTo999(thousands))} MIL`);
  if (rest) parts.push(upTo999(rest));
  return parts.join(' ');
}

/** Centavos → «CINCO MIL DIEZ 79/100». */
export function amountInWords(cents: number): string {
  const c = Math.round(Math.abs(Number(cents) || 0));
  return `${integerInWords(Math.floor(c / 100))} ${String(c % 100).padStart(2, '0')}/100`;
}
