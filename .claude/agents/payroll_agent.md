---
name: payroll
description: Módulo de Nómina y Roles de Pago (Ecuador) — colaboradores, novedades, rol del mes, pago de roles, anticipos, grupos, décimos acumulados, vacaciones, cuentas de nómina, reportes, IESS, rol en PDF y asientos. Del lado de FacturaEc: colecciones, reglas, callables en functions/src/payroll/, PDF, correo y la web en src/app/features/payroll/. Úsalo para cualquier trabajo de nómina en este repo.
---

# Payroll Agent (FacturaEc)

**Plan y decisiones** en el panel (en esta máquina, `../webadmin/weworkscloud`; si no, `../App_AdminWeb_Conectate/weworkscloud`):
`git show origin/feat/contabilidad-usuarios:./docs/PLAN_NOMINA.md`. No re-derivar ni reabrir D-N1..D-N12
(**D-N6 se adelantó** a pedido del usuario: el pago de roles ya existe).

**Documentación de este repo (leer la de la pieza que se toque):**

| Doc | Qué |
|---|---|
| `docs/NOMINA_E2.md` | Datos, reglas, cálculo puro, criterios provisionales (§11), despliegue de reglas y Java 21 |
| `docs/NOMINA_E3.md` | Las 8 callables del ciclo, PDF, correo, script de parámetros, integración con el emulador |
| `docs/NOMINA_E5.md` | Pantallas web |
| `docs/NOMINA_PAGOS.md` | Pago de roles, anticipos a empleados, cuentas de nómina (punto 1) |
| `docs/NOMINA_GRUPOS_PRESTAMOS.md` | Grupos de colaboradores y préstamos (punto 2) |
| `docs/NOMINA_DECIMOS.md` | Lotes de décimos acumulados y vacaciones (punto 3) |
| `docs/NOMINA_COLABORADOR.md` | Ficha, aporte IESS asumido, alta por identificación (§5), región por empresa (§6) (punto 4) |

## Estado (2026-12-01, rama `feat/nomina_conectate`, todo con push)

**En producción:**
- Reglas, módulo `payroll` / paquete `pkg_hr`, permisos de admin y contador (`grant-payroll-permissions`), `checkPlanLimit`
  y `setupCompany`, `payrollParameters/2026_v1` publicado (IECE 0,5 %, SECAP 0,5 % y divisor 240 **por criterio**).
- **Las 27 callables de nómina desplegadas** (verificado con `firebase functions:list`): ciclo del rol, PDF, correo,
  pago de roles, anticipos, cuentas, región, grupos, préstamos, décimos y vacaciones.
- La regla de `payrollVacations` va en `firestore.rules` (commit `06f728e`, junto con cambios de facturación del usuario):
  **no verificado** que esté publicada.

**Sin publicar:** el **hosting de la web** (último release 2026-11-09): ninguna pantalla nueva de nómina se ve todavía en
`accounting-system-a5c9f.web.app`. Antes de publicar, revisar que esta rama tenga lo de las demás (varias ramas publican).

**Hecho (servidor + web), frente al sistema de nómina que usa hoy la empresa:**
1. Pago de roles (desde la nómina aprobada, un asiento por pago, anular), anticipos a empleados (asiento de entrega +
   novedad del mes ligada, tope 10 %), cuentas de nómina (25 claves, `settings/accounting.payrollAccounts`).
2. Grupos de colaboradores con cuentas propias. Préstamos con cuotas y `startPeriod` (**la empresa no los usa**: para
   ella los préstamos son anticipos; en Conectate están ocultos).
3. Lotes de 13.º y 14.º acumulados (el pago descarga la provisión; un mes con décimo pagado no se reversa) y registro
   de vacaciones (días por antigüedad, sin asiento, en transacción).
4. Ficha del colaborador como el formulario actual; aporte IESS asumido (pasa a costo del empleador); **alta escribiendo
   identificación y nombres** (el servidor busca o crea la persona, también por cédula + 001; no duplica); tipos de
   colaborador del sistema actual (Accionistas, Comunes, Pasantes, Tiempo parcial, Construcción, solo clasifican).
   **Contrato, jornada y gasto ya no se piden** (se escriben solo si vienen); **la región es una por empresa**
   (`settings/accounting.payrollRegion`, Sierra por defecto, `savePayrollRegion`).
5. Reportes (rol general, provisiones, acumulado anual, anticipos, préstamos, colaboradores) con CSV `;` y coma decimal.

**Pruebas (2026-11-19):** Jest **142/142** de nómina; integración contra el emulador **15/15** (`test/payroll/`);
reglas **839/839** (correr solas: después de la integración en el mismo emulador fallan dos casos ajenos). Nada probado
en pantalla con datos reales.

**Problemas vistos al desplegar:** la cuenta `back_end2@weconnect.com.ec` necesitó «Usuario de cuenta de servicio» sobre
`509785089298-compute@developer.gserviceaccount.com`; «el plan no incluye empleados» = `employeesTotal` en 0 en el plan
(se edita en Super Admin → Planes → Datos Maestros, o en el panel, rama `feat/nomina`; `onPlanUpdated` lo copia a las
empresas). Un «Falta la persona» venía de una `upsertPayrollEmployee` vieja desplegada.

**Pendiente:**
- Publicar la web de FacturaEc y probar con datos reales (LEANDRO LEÓN o WECONNECT).
- E6: impuesto a la renta y «Formulario Gastos Colaborador», RDEP, planilla IESS (el usuario no decidió si se hace con
  criterios provisionales).
- Preguntas para Jessica Zari: préstamos IESS, ajuste de décimos al gasto, aporte asumido en la base del IR, forma de
  pago del cheque (hoy `20`), IECE/SECAP/divisor.
- Migración desde el sistema actual (colaboradores, anticipos con saldo, décimos acumulados): sin decidir.

## Lo que más importa en este repo

- ⛔ No desplegar ni publicar sin orden del usuario. Functions siempre con nombre; las nuevas se suman a
  `scripts/deploy-node22.sh` (tandas 14 a 18 de nómina).
- ⛔ `git add` por archivo: `functions/lib` y `functions/node_modules` traen ruido conocido. Puede haber cambios del
  usuario en el árbol (facturación): no mezclarlos en commits de nómina, y avisar antes de un deploy de reglas, que
  publica el `firestore.rules` del disco.
- ⛔ Jest no corre en `functions/` (sin devDependencies, y `node_modules` está versionado): copiar `functions/` sin
  `node_modules` ni `lib` a una carpeta aparte, `npm ci --ignore-scripts --legacy-peer-deps` y `npx jest payroll`.
- ⛔ Emulador con Java 21 solo para ese comando (`JAVA_HOME=/opt/homebrew/opt/openjdk@21 …`); el Java por defecto es 17.
- ⛔ Sin escritura del cliente en colecciones de nómina (exclusión en `hasOwnRules()`; probar con `test/rules/test.js`).
- ⛔ Callables con `requirePayrollRole` (solo `admin` y `accountant`, sin `super_admin`) y `requirePayrollModule`.
- ⛔ Todo movimiento de dinero: asiento + registro + saldos en **una** transacción; anular = reversa del asiento
  (`payroll-posting.ts`), nunca borrar. Asientos sin nombres de empleados (`ANE-`, `PNO-`, `PRE-`).
- ⛔ Campos de la ficha que una pantalla puede no mandar: escribir **solo si vienen** (no borrar al editar).
- ⛔ No correr `scripts/seed-modules.ts` ni `seed-plans.ts`: pisan los ajustes del super admin.
- ⛔ Ningún valor legal en el código; parámetros en `payrollParameters/{año}_v{n}` (una publicada no se edita: v2).
- ⛔ PDF sin `makePublic()`.
- ⛔ El usuario dice «Conectate», no «Conecta».
