/**
 * duplicate-number.ts
 *
 * Un número de factura repetido con **otra clave de acceso** (2026-12-21).
 *
 * Pasa cuando Conectate siguió una serie desde un número que el sistema
 * anterior ya había usado: el SRI autorizó las dos y las dos son reales. La
 * importada entra con su número fiscal intacto (`fullNumber`, el del XML, el
 * que va al ATS, a las declaraciones y al asiento) y con un sufijo solo para
 * enseñarla en pantalla: `001-003-000001401.1`, `.2`… (`numberSuffix` y
 * `displayNumber`). La misma clave dos veces sigue siendo un duplicado.
 */

/** Lo que ya ocupa un número en la empresa. */
export interface NumberTaken {
  /** Claves de acceso que ya llevan ese número. */
  accessKeys: Set<string>;
  /** El sufijo más alto en uso; 0 = solo el original. */
  maxSuffix: number;
}

export type NumberDecision =
  | { kind: 'duplicate' }
  | { kind: 'new' }
  | { kind: 'suffixed'; suffix: number };

/** Qué hacer con un comprobante de clave [accessKey] cuyo número ya ocupa [taken]. */
export function decideNumber(taken: NumberTaken | undefined, accessKey: string): NumberDecision {
  if (!taken) return { kind: 'new' };
  if (taken.accessKeys.has(accessKey)) return { kind: 'duplicate' };
  return { kind: 'suffixed', suffix: taken.maxSuffix + 1 };
}

/** Anota en [map] que [numberKey] queda ocupado por [accessKey] con [suffix]. */
export function takeNumber(map: Map<string, NumberTaken>, numberKey: string, accessKey: string, suffix: number): void {
  const t = map.get(numberKey) ?? { accessKeys: new Set<string>(), maxSuffix: 0 };
  if (accessKey) t.accessKeys.add(accessKey);
  t.maxSuffix = Math.max(t.maxSuffix, suffix);
  map.set(numberKey, t);
}

/** Cómo se enseña: `001-003-000001401.1`. */
export const displayNumberOf = (fullNumber: string, suffix: number): string =>
  suffix > 0 ? `${fullNumber}.${suffix}` : fullNumber;
