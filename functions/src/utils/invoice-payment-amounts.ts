/**
 * invoice-payment-amounts.ts — varias formas de pago en una factura (2026-12-29).
 *
 * Con una sola forma no se comprueba nada, como siempre: quien factura desde
 * fuera puede no mandar el valor y se usa el total. Con dos o más, cada una
 * lleva el suyo y tienen que sumar el total: van tal cual en `<pagos>` del XML,
 * en el RIDE y en los informes por forma de pago.
 */

const toCents = (n: number) => Math.round(n * 100);

/** Mensaje de error de los valores, o null si están bien. */
export function paymentAmountsProblem(
  methods: Array<{ amount?: number | null }> | undefined,
  total: number,
): string | null {
  if (!methods || methods.length < 2) return null;
  let sum = 0;
  for (const [i, pm] of methods.entries()) {
    const amount = Number(pm.amount ?? NaN);
    if (!Number.isFinite(amount) || toCents(amount) <= 0) {
      return `paymentMethods[${i}].amount debe ser mayor a 0 cuando hay varias formas de pago.`;
    }
    sum += toCents(amount);
  }
  // Un centavo de tolerancia: el total lo recalcula el servidor.
  if (Math.abs(sum - toCents(total)) > 1) {
    return `Las formas de pago suman ${(sum / 100).toFixed(2)} y el total de la factura es ${total.toFixed(2)}.`;
  }
  return null;
}
