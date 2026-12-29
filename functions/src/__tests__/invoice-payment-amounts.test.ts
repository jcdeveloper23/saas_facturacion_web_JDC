import { paymentAmountsProblem } from '../utils/invoice-payment-amounts';

describe('valores de las formas de pago de la factura', () => {
  it('con una o ninguna no comprueba nada', () => {
    expect(paymentAmountsProblem(undefined, 115)).toBeNull();
    expect(paymentAmountsProblem([], 115)).toBeNull();
    expect(paymentAmountsProblem([{}], 115)).toBeNull();
  });
  it('dos que suman el total', () => {
    expect(paymentAmountsProblem([{ amount: 81.67 }, { amount: 33.33 }], 115)).toBeNull();
    expect(paymentAmountsProblem([{ amount: 0.1 }, { amount: 0.2 }], 0.3)).toBeNull();
  });
  it('tolera un centavo, no dos', () => {
    expect(paymentAmountsProblem([{ amount: 50 }, { amount: 65.01 }], 115)).toBeNull();
    expect(paymentAmountsProblem([{ amount: 50 }, { amount: 65.02 }], 115)).toContain('suman 115.02');
  });
  it('cada una necesita su valor', () => {
    expect(paymentAmountsProblem([{ amount: 115 }, {}], 115)).toContain('paymentMethods[1]');
    expect(paymentAmountsProblem([{ amount: 120 }, { amount: -5 }], 115)).toContain('paymentMethods[1]');
  });
});
