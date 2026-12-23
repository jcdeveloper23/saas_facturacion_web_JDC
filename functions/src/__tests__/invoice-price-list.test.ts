/**
 * invoice-price-list.test.ts — descuento máximo por lista de precios en
 * createAndEmitInvoice (utils/invoice-price-list.ts, 2026-12-23).
 */

import {
  maxDiscountForList, normalizePriceList, priceListDiscountProblem,
} from '../utils/invoice-price-list';

const prices = [
  { list: 1, price: 10, marginPct: 20, maxDiscountPct: 0 },
  { list: 2, price: 9, marginPct: 10, maxDiscountPct: 5 },
  { list: 3, price: 8, marginPct: 5, maxDiscountPct: 12.5 },
  { list: 4, price: 7, marginPct: 0, maxDiscountPct: '3,5' },
];

describe('normalizePriceList', () => {
  it('ausente = undefined (sin validar)', () => {
    expect(normalizePriceList(undefined)).toBeUndefined();
    expect(normalizePriceList(null)).toBeUndefined();
    expect(normalizePriceList('')).toBeUndefined();
  });
  it('1..4 válidos, también como texto', () => {
    expect(normalizePriceList(1)).toBe(1);
    expect(normalizePriceList(4)).toBe(4);
    expect(normalizePriceList('3')).toBe(3);
  });
  it('fuera de rango o no entero = null', () => {
    for (const v of [0, 5, -1, 2.5, 'x', NaN]) expect(normalizePriceList(v)).toBeNull();
  });
});

describe('maxDiscountForList', () => {
  it('lee el tope de cada lista', () => {
    expect(maxDiscountForList(prices, 1)).toBe(0);
    expect(maxDiscountForList(prices, 2)).toBe(5);
    expect(maxDiscountForList(prices, 3)).toBe(12.5);
    expect(maxDiscountForList(prices, 4)).toBe(3.5);
  });
  it('sin `prices` (artículo viejo) = sin tope', () => {
    expect(maxDiscountForList(undefined, 2)).toBe(0);
    expect(maxDiscountForList(null, 2)).toBe(0);
    expect(maxDiscountForList('basura', 2)).toBe(0);
  });
  it('`list` ausente = posición + 1; repetida vale la primera', () => {
    expect(maxDiscountForList([{ maxDiscountPct: 1 }, { maxDiscountPct: 2 }], 2)).toBe(2);
    expect(maxDiscountForList([{ list: 2, maxDiscountPct: 4 }, { list: 2, maxDiscountPct: 9 }], 2)).toBe(4);
  });
  it('tope negativo o inválido = sin tope', () => {
    expect(maxDiscountForList([{ list: 1, maxDiscountPct: -5 }], 1)).toBe(0);
    expect(maxDiscountForList([{ list: 1, maxDiscountPct: 'x' }], 1)).toBe(0);
  });
});

describe('priceListDiscountProblem', () => {
  const line = (over: object) => ({ description: 'Cemento', discountPct: 0, ...over });

  it('igual al tope pasa; por encima se rechaza con mensaje', () => {
    expect(priceListDiscountProblem([line({ priceList: 2, discountPct: 5, productPrices: prices })])).toBeNull();
    expect(priceListDiscountProblem([line({ priceList: 2, discountPct: 5.01, productPrices: prices })]))
      .toBe('El descuento de «Cemento» supera el máximo de la lista 2 (5%).');
  });
  it('tope decimal en el mensaje', () => {
    expect(priceListDiscountProblem([line({ priceList: 3, discountPct: 13, productPrices: prices })]))
      .toBe('El descuento de «Cemento» supera el máximo de la lista 3 (12.5%).');
  });
  it('tope 0 = sin tope', () => {
    expect(priceListDiscountProblem([line({ priceList: 1, discountPct: 100, productPrices: prices })])).toBeNull();
  });
  it('sin priceList (web, POS, API) no se valida', () => {
    expect(priceListDiscountProblem([line({ discountPct: 90, productPrices: prices })])).toBeNull();
  });
  it('sin artículo encontrado no se valida', () => {
    expect(priceListDiscountProblem([line({ priceList: 2, discountPct: 90 })])).toBeNull();
  });
  it('artículo sin listas no se rechaza', () => {
    expect(priceListDiscountProblem([line({ priceList: 2, discountPct: 90, productPrices: null })])).toBeNull();
  });
  it('informa la primera línea que se pasa', () => {
    expect(priceListDiscountProblem([
      line({ description: 'A', priceList: 2, discountPct: 1, productPrices: prices }),
      line({ description: 'B', priceList: 4, discountPct: 4, productPrices: prices }),
      line({ description: 'C', priceList: 2, discountPct: 50, productPrices: prices }),
    ])).toBe('El descuento de «B» supera el máximo de la lista 4 (3.5%).');
  });
});
