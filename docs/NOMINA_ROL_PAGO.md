# Nómina (Ecuador) — Rol Pago como el sistema actual de la empresa

> 2026-12-03 · rama `feat/nomina_conectate` · servidor en commit `4d7eba5` (y `f87bd73`, tiempo parcial), **sin desplegar**.
> Antes: `NOMINA_COLABORADOR.md`. El formulario «Rol Pago» del sistema actual: Periodo, Mes, Fecha, Grupo Colaborador,
> «Generar Rol», una tabla ancha por colaborador y el detalle del elegido abajo; y su impreso «ROL DE PAGOS».

## 1. Decisiones del usuario

- **Grupo Colaborador = filtro de la tabla.** El rol se genera para toda la empresa (un rol y un asiento por mes).
- **Otros Ingresos aporta al IESS** (entra en la base imponible).
- **Impuesto a la renta**: columnas visibles en 0; si hay valores, el contador los escribe en la tabla antes de guardar
  (E6 lo calculará después).
- **Préstamos, anticipo a largo plazo y vacaciones a pagar: no se muestran** (la empresa no usa préstamos).
- **Tiempo parcial**: el tipo de colaborador «Tiempo parcial» permite sueldo < SBU y hace proporcional el 14.º
  (`NOMINA_COLABORADOR.md` §7).

## 2. Servidor (ya hecho)

**Novedades nuevas** (`savePayrollNovelties`, `add: [{employeeId, type, amountCents, …}]`):

| Columna del sistema actual | Novedad (`type`) | Cantidad | Efecto |
|---|---|---|---|
| H50 / VH50 | `overtime50` | `qty` horas | ingreso aportable (ya existía) |
| H100 / VH100 | `overtime100` | `qty` horas | ídem |
| H25 / VH25 | `nightShift` | `qty` horas | recargo nocturno 25 % (ya existía) |
| Comisión | `commission` | `amountCents` | ingreso aportable (ya existía) |
| Bono | `bonusTaxable` | `amountCents` | ingreso aportable (ya existía) |
| Otros Ingresos | **`otherIncome`** | `amountCents` | **ingreso aportable**, cuenta `otherTaxable` |
| Multa | **`fine`** | `amountCents` | descuento, cuenta `fines` (cae a `otherDeductions`) |
| Otro Egreso | `otherDeduction` | `amountCents` | descuento (ya existía) |
| Imp. Renta Bruto / Desc. Discapacidad / Imp. Renta | **`incomeTax`** | `amountCents` = bruto − descuento, con `grossCents` y `discountCents` | descuento, cuenta `incomeTaxWithholding` (sugerida `2.1.04.003` Retenciones IR por Pagar). El servidor rechaza si no cuadra |
| Días | `unpaidLeave` | `qty` días sin sueldo | días trabajados = días del mes − permisos (ya existía) |
| Anticipo | — | — | **solo lectura**: viene de Anticipos (`advance` con `advanceId`) |

Una novedad con `advanceId` no se borra desde aquí. Para «cambiar» un valor: borrar las novedades de ese tipo y empleado
del mes y agregar la nueva, en el mismo `savePayrollNovelties` (`add` + `delete`, hasta 200 cambios), y después
`recalculatePayrollRun`.

En el rol (`payslips`): líneas `otherIncome` en `earnings`; `fine` e `incomeTax` (con `grossCents`, `discountCents`) en
`deductions`. Rótulos en `label`. `fourteenthFactor` en tiempo parcial.

**Fecha del rol**: `createPayrollRun({companyId, period, date?})` y `recalculatePayrollRun({companyId, runId, date?})`
aceptan `date: 'AAAA-MM-DD'` (un día del mes de la nómina) → `payrollRuns.entryDate`, que es la fecha del asiento al
aprobar y la «FECHA» del impreso. Vacía = último día del mes.

**Cuentas nuevas** (25 → 27 claves): `fines` («Multas», sin sugerida, cae a `otherDeductions`),
`incomeTaxWithholding` («Retención de impuesto a la renta por pagar», sugerida `2.1.04.003`).

**Impreso** (`getPayslipPdf`, `sendPayslipEmails`): formato «ROL DE PAGOS» de la empresa: logo a la derecha; NOMBRE,
CARGO, DÍAS TRABAJADOS, PERIODO, MES, FECHA; recuadro INGRESOS (SUELDO, HORAS EXTRAS, BONO CUMPLIMIENTO, COMISIÓN, OTROS
INGRESOS, y décimos/fondos mensualizados solo si hay) | EGRESOS (APORTE PERSONAL 9.45%, PRÉSTAMOS IESS, ANTICIPOS,
PRÉSTAMOS EMPRESA, IMPUESTO A LA RENTA, MULTAS, OTROS EGRESOS); TOTAL INGRESOS, TOTAL EGRESOS, TOTAL A RECIBIR; firmas
RECIBÍ CONFORME (CI del colaborador) y ENTREGUÉ CONFORME (RUC de la empresa). `payslipPrintRows` lo arma (probado).

## 3. Pantalla (Conectate y web)

**Arriba:** Periodo (año), Mes, Fecha, Grupo Colaborador (NINGUNO = todos) y «Generar Rol» (crea el borrador del mes con
la fecha; si ya existe, lo abre).

**Tabla ancha**, una fila por colaborador del grupo, con desplazamiento horizontal; columnas en este orden:
Colaborador · Sueldo · Días✎ · Sueldo neto (sueldo del mes) · H50✎ · VH50 · H100✎ · VH100 · H25✎ · VH25 · Comisión✎ ·
Bono✎ · Base imponible · XIII · XIV · Fondo reserva · Otros ingresos✎ · Aporte asumido · Ingresos · IESS · Anticipo ·
Multa✎ · Otro egreso✎ · Imp. renta bruto✎ · Desc. discapacidad✎ · Imp. renta · XIII acum. · XIV acum. · Fon. res. acum. ·
Vacaciones prov. · Egresos · Cobrar · Aporte patronal. (✎ = se escribe en la celda; el resto lo calcula el servidor.)
XIII/XIV/fondos: lo pagado en el mes (mensualizado); «acum.»: la provisión del mes (acumulado).

**Abajo:** el detalle del colaborador elegido con los mismos casilleros del sistema actual (Sueldo neto, Valor 50H,
Valor 100H, Valor 25H, Comisión, Bono, Otros ingresos, Aporte asumido, Base imponible, XIII, XIV, Fondo reserva, IESS,
Anticipo, Multa, Otros egresos, Aporte patronal, Impuesto renta, XIII/XIV/Fondos acumulado, Provisión vacaciones,
A cobrar), solo lectura.

**Guardar:** manda los cambios de la tabla como novedades (borrar + agregar) y recalcula; los valores mostrados salen
del rol recalculado. Con el rol aprobado, la tabla es solo lectura. Aprobar, reversar, pagar, PDF y correo siguen como
estaban.

## 4. Pago de roles como el sistema actual (2026-12-03)

**Pantalla principal:** la lista de pagos (`payrollPayments`, más recientes primero: número, fecha, rol, forma, total,
estado) con **«Nuevo»** y, por fila, ver y anular.

**«Nuevo»** (modal):
- **Rol**: selector de nóminas **aprobadas con saldo** («Rol Octubre 2026 · v1»).
- **Tabla** de los roles de esa nómina: casilla, Fecha (del rol), Identificación, Nombre, Total a pagar (neto), Saldo
  (lo que falta); todos marcados por defecto los que tienen saldo. **Total** de lo marcado.
- **Forma de pago** (`paymentForm`):
  - **Efectivo** (`cash`): cuenta de caja (cargo a cuenta contable, `paymentMode: 'account'`, `creditAccountCode` = la
    caja elegida); sin código del SRI.
  - **Transferencia bancaria** (`transfer`): **Banco origen** (cuenta de `bank_accounts`, `paymentMode: 'bank'`,
    `paymentMethodCode: '20'`), **Número comprobante** (`reference`) y **Número cuenta destino**
    (`destinationAccount`; por defecto la del colaborador si se paga a uno solo).
  - **Cheque** (`cheque`): banco origen + `chequeNumber`, código `20`.
- **Fecha** del pago (no futura, no antes del mes del rol), **Valor en texto** (el total en letras, «CINCO MIL DIEZ
  79/100»), **Observación** (`notes`).
- **Pagar** → `payPayrollRun({companyId, runId, payslipIds, date, …origen, reference, notes, paymentForm,
  destinationAccount})`. Un asiento por pago (Debe sueldos por pagar / Haber caja o banco).

Servidor: `payPayrollRun` guarda `paymentForm` (`cash|transfer|cheque|other`) y `destinationAccount` en el pago.

## 5. Rol general impreso (2026-12-04)

`getPayrollRunPdf({companyId, runId})` → `{base64, fileName}` (`payroll-run-pdf.ts`): la tabla de toda la nómina del mes
con la fila de **Totales**, como el «Rol de Pago» del sistema actual: oficio horizontal, una hoja (los anchos se ajustan),
encabezado con PERIODO, MES y FECHA (y BORRADOR o REVERSADO si aplica). Columnas: Colaborador, # Identificación,
# Cuenta bancaria (de la ficha), Sueldo, Días, Sueldo neto, VH50, VH100, VH25, Comisión, Bono, Otros ingresos, Base
imponible, XIII, XIV, Fondo reserva, Ingresos, IESS, Anticipo, Multa, Otros egresos, Imp. renta, Egresos, Cobrar, XIII
acum., XIV acum., F. res. acum., Vacaciones, Aporte patronal. Sin préstamos. Se puede imprimir en borrador (para revisar).
`runTable` (puro) arma filas y totales; probado en `payroll-run-pdf.test.ts`. Excel de la misma tabla: en cada app.

**Ajuste 2026-12-04 (comparado con el impreso de la empresa):** columnas Correo y «Vacaciones pagar» agregadas; XIII, XIV
y Fondo reserva muestran lo mensualizado + lo acumulado; **Ingresos y Egresos suman lo acumulado y la provisión de
vacaciones** (en los dos lados, el neto no cambia), como el sistema actual: García oct. 2026 = 924,34 − 476,74 = 447,60
(probado en `payroll-run-pdf.test.ts`). Con las columnas de préstamos (Ant. LP, Préstamo IESS, Prest. IESS H., Préstamo) aunque estén en cero, como
el impreso (pedido del usuario).
