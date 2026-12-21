/**
 * duplicate-number.test.ts
 *
 * Un número de factura repetido con otra clave de acceso entra con un sufijo
 * solo para la pantalla (2026-12-21); la misma clave sigue siendo duplicado.
 */

import { NumberTaken, decideNumber, displayNumberOf, takeNumber } from '../utils/duplicate-number';

describe('número repetido', () => {
  it('un número libre entra tal cual', () => {
    expect(decideNumber(undefined, 'K1')).toEqual({ kind: 'new' });
  });

  it('la misma clave es la misma factura', () => {
    const m = new Map<string, NumberTaken>();
    takeNumber(m, 'invoice|001-003-000001401', 'K1', 0);
    expect(decideNumber(m.get('invoice|001-003-000001401'), 'K1')).toEqual({ kind: 'duplicate' });
  });

  it('otra clave con el mismo número entra con .1, y la siguiente con .2', () => {
    const m = new Map<string, NumberTaken>();
    takeNumber(m, 'n', 'OCTUBRE', 0);
    const a = decideNumber(m.get('n'), 'SEPTIEMBRE');
    expect(a).toEqual({ kind: 'suffixed', suffix: 1 });
    takeNumber(m, 'n', 'SEPTIEMBRE', 1);
    expect(decideNumber(m.get('n'), 'OTRA')).toEqual({ kind: 'suffixed', suffix: 2 });
    expect(decideNumber(m.get('n'), 'SEPTIEMBRE')).toEqual({ kind: 'duplicate' });
  });

  it('se enseña con el sufijo; sin sufijo, el número fiscal', () => {
    expect(displayNumberOf('001-003-000001401', 1)).toBe('001-003-000001401.1');
    expect(displayNumberOf('001-003-000001401', 0)).toBe('001-003-000001401');
  });
});
