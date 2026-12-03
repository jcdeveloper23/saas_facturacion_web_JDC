import { EditKey } from './rol-row.logic';

/**
 * Las columnas de la tabla del Rol Pago, en el orden del sistema actual
 * (NOMINA_ROL_PAGO.md §3). `edit` = se escribe en la celda (✎); `calc` = la
 * calcula el servidor (centavos); `hours` = se muestra como cantidad.
 */
export interface RolColumn { label: string; edit?: EditKey; calc?: string; hours?: boolean }

export const ROL_COLUMNS: RolColumn[] = [
  { label: 'Sueldo', calc: 'salaryContract' },
  { label: 'Días', edit: 'days', hours: true },
  { label: 'Sueldo neto', calc: 'salary' },
  { label: 'H50', edit: 'h50', hours: true },
  { label: 'VH50', calc: 'v50' },
  { label: 'H100', edit: 'h100', hours: true },
  { label: 'VH100', calc: 'v100' },
  { label: 'H25', edit: 'h25', hours: true },
  { label: 'VH25', calc: 'v25' },
  { label: 'Comisión', edit: 'commission', calc: 'commission' },
  { label: 'Bono', edit: 'bonus', calc: 'bonus' },
  { label: 'Base imponible', calc: 'taxable' },
  { label: 'XIII', calc: 'thirteenth' },
  { label: 'XIV', calc: 'fourteenth' },
  { label: 'Fondo reserva', calc: 'reserve' },
  { label: 'Otros ingresos', edit: 'otherIncome', calc: 'otherIncome' },
  { label: 'Aporte asumido', calc: 'assumed' },
  { label: 'Ingresos', calc: 'earnings' },
  { label: 'IESS', calc: 'iess' },
  { label: 'Anticipo', calc: 'advance' },
  { label: 'Multa', edit: 'fine', calc: 'fine' },
  { label: 'Otro egreso', edit: 'otherDeduction', calc: 'otherDeduction' },
  { label: 'Imp. renta bruto', edit: 'taxGross', calc: 'taxGross' },
  { label: 'Desc. discapacidad', edit: 'taxDiscount', calc: 'taxDiscount' },
  { label: 'Imp. renta', calc: 'tax' },
  { label: 'XIII acum.', calc: 'thirteenthAcc' },
  { label: 'XIV acum.', calc: 'fourteenthAcc' },
  { label: 'Fon. res. acum.', calc: 'reserveAcc' },
  { label: 'Vacaciones prov.', calc: 'vacation' },
  { label: 'Egresos', calc: 'deductions' },
  { label: 'Cobrar', calc: 'net' },
  { label: 'Aporte patronal', calc: 'employer' },
];

/** El detalle de abajo: los casilleros del sistema actual. */
export const ROL_DETAIL: { label: string; calc: string }[] = [
  { label: 'Sueldo neto', calc: 'salary' }, { label: 'Valor 50H', calc: 'v50' }, { label: 'Valor 100H', calc: 'v100' },
  { label: 'Valor 25H', calc: 'v25' }, { label: 'Comisión', calc: 'commission' }, { label: 'Bono', calc: 'bonus' },
  { label: 'Otros ingresos', calc: 'otherIncome' }, { label: 'Aporte asumido', calc: 'assumed' },
  { label: 'Base imponible', calc: 'taxable' }, { label: 'XIII', calc: 'thirteenth' }, { label: 'XIV', calc: 'fourteenth' },
  { label: 'Fondo reserva', calc: 'reserve' }, { label: 'IESS', calc: 'iess' }, { label: 'Anticipo', calc: 'advance' },
  { label: 'Multa', calc: 'fine' }, { label: 'Otros egresos', calc: 'otherDeduction' },
  { label: 'Aporte patronal', calc: 'employer' }, { label: 'Impuesto renta', calc: 'tax' },
  { label: 'XIII acumulado', calc: 'thirteenthAcc' }, { label: 'XIV acumulado', calc: 'fourteenthAcc' },
  { label: 'Fondos acumulado', calc: 'reserveAcc' }, { label: 'Provisión vacaciones', calc: 'vacation' },
  { label: 'A cobrar', calc: 'net' },
];
