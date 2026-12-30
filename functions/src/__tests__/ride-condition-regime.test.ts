import { paymentConditionLabel } from '../invoices/generate-pdf';
import { rimpeLegend } from '../utils/tax-regime';

describe('Condición del RIDE', () => {
  it('sin código de plazo, sale del plazo de las formas de pago', () => {
    expect(paymentConditionLabel(undefined, undefined, [{ code: '20', deadline: 30, timeUnit: 'dias' }])).toBe('Crédito 30 días');
    expect(paymentConditionLabel(undefined, undefined, [{ code: '01', deadline: 0 }, { code: '20', deadline: 2, timeUnit: 'meses' }]))
      .toBe('Crédito 60 días');
    expect(paymentConditionLabel(undefined, undefined, [{ code: '20', deadline: 1 }])).toBe('Crédito 1 día');
  });
  it('sin plazo es de contado', () => {
    expect(paymentConditionLabel(undefined, undefined, [{ code: '01', deadline: 0 }])).toBe('Contado');
    expect(paymentConditionLabel()).toBe('Contado');
  });
  it('respeta lo que ya traía la factura', () => {
    expect(paymentConditionLabel('contado', undefined, [{ code: '20', deadline: 30 }])).toBe('Contado');
    expect(paymentConditionLabel('30D', 30)).toBe('Crédito 30 días');
    expect(paymentConditionLabel('CREDITO')).toBe('Crédito');
  });
});

describe('rimpeLegend', () => {
  it('según el régimen, como lo escriben Conectate y FacturaEc', () => {
    for (const v of ['RIMPE_EMPRENDEDOR', 'rimpe_emprendedor']) expect(rimpeLegend(v)).toBe('CONTRIBUYENTE RÉGIMEN RIMPE');
    for (const v of ['RIMPE_NEGOCIO_POPULAR', 'rimpe_negocio_popular']) {
      expect(rimpeLegend(v)).toBe('CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE');
    }
  });
  it('el general no lleva leyenda', () => {
    for (const v of ['GENERAL', 'general', '', undefined]) expect(rimpeLegend(v)).toBe('');
  });
});
