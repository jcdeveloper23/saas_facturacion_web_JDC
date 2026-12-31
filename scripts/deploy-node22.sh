#!/usr/bin/env bash
# FacturaEc a Node 22 — deploy en tandas (generado el 2026-09-30 de functions:list)
# desde saas_facturacion_web_JDC · proyecto accounting-system-a5c9f · NUNCA deploy general (publicaría getAuthToken)
set -euo pipefail
# Correr UNA tanda a la vez, a mano, copiando su línea: si una falla, se lee su log
# antes de seguir. La 4 (pipeline del SRI) al final, y después emitir una factura de
# prueba en la empresa OG4ydEyOAhtsNmkOjc1P (ambiente de pruebas) y comprobar el correo.
# Verificar al terminar: firebase functions:list --project accounting-system-a5c9f --json
#   -> las 104 en nodejs22 (agrupar por "hash" dice qué salió en qué tanda).
# Las 104 = todo lo que exporta functions/src/index.ts menos getAuthToken. Al
# agregar una function nueva, sumarla a una tanda: la tanda 5 faltó hasta el
# 2026-10-06 y un redeploy con este script habría dejado fuera 9 functions.
# Ojo: cada tanda despliega el código de HEAD de esas functions, no solo el runtime.
cd functions && npm run build && cd ..

# Tanda 1-contabilidad (21)
firebase deploy --project accounting-system-a5c9f --only functions:auditLogAccountingPeriods,functions:auditLogChartOfAccounts,functions:auditLogJournalEntries,functions:closeAccountingPeriod,functions:generateAccountingPdf,functions:generateAts,functions:generateJournalEntryFromCreditNote,functions:generateJournalEntryFromDebitNote,functions:generateJournalEntryFromInvoice,functions:generateJournalEntryFromInvoicePayment,functions:generateJournalEntryFromPurchase,functions:generateJournalEntryFromPurchasePayment,functions:generateJournalEntryFromRetention,functions:generateOpeningEntry,functions:generateReversalFromDebitNote,functions:generateReversalFromInvoice,functions:generateReversalFromPurchase,functions:generateReversalFromRetention,functions:disposeFixedAsset,functions:previewDepreciation,functions:reverseDepreciation,functions:reverseFixedAssetDisposal,functions:regenerateJournalEntry,functions:runDepreciationForMonth,functions:runMonthlyDepreciation 2>&1 | tee deploy-node22-1-contabilidad.log

# Tanda 2-otros (15)
firebase deploy --project accounting-system-a5c9f --only functions:detectOverdueTasksScheduled,functions:downloadDocument,functions:generateWeeklyReport,functions:onMarketplaceSettingsChange,functions:onPosSaleComplete,functions:onProductPublicSync,functions:onPurchaseReceive,functions:onTaskStatusChanged,functions:onTimesheetCreated,functions:onTimesheetDeleted,functions:schoolConfirmRecharge,functions:schoolGenerateStudentQr,functions:schoolProcessPurchase,functions:schoolScanQr,functions:serveApiDocs 2>&1 | tee deploy-node22-2-otros.log

# Tanda 3-empresas-usuarios-portal (25)
firebase deploy --project accounting-system-a5c9f --only functions:portalGetCompany,functions:portalGetSmtp,functions:portalListCompanies,functions:portalListPackages,functions:portalListPlans,functions:portalSaveSmtp,functions:portalSetAddon,functions:portalSetCompanyStatus,functions:portalUpdateCompany,functions:portalUpsertPlan,functions:portalWhoAmI,functions:manageChannelAdmin,functions:assignPlanToCompany,functions:checkPlanLimit,functions:onPlanUpdated,functions:setUserCustomClaims,functions:setupFirstAdmin,functions:setupCompany,functions:createCompanyUser,functions:updateCompanyUser,functions:deleteCompanyUser,functions:exchangeToken,functions:saveCompanySmtp,functions:uploadCertificate,functions:backfillNotRequiredInvoices 2>&1 | tee deploy-node22-3-empresas-usuarios-portal.log

# Tanda 4-pipeline-sri (20)
firebase deploy --project accounting-system-a5c9f --only functions:createAndEmitInvoice,functions:onInvoiceEmit,functions:onInvoiceStock,functions:onRetentionEmit,functions:onDebitNoteEmit,functions:signXml,functions:sendToSri,functions:checkSriStatus,functions:generateInvoiceXml,functions:generateCreditNoteXml,functions:generateDebitNoteXml,functions:generateRetentionXml,functions:generatePdf,functions:generateCreditNotePdf,functions:generateDebitNotePdf,functions:generateRetentionPdf,functions:sendInvoiceEmail,functions:sendCreditNoteEmail,functions:sendDebitNoteEmail,functions:sendRetentionEmail 2>&1 | tee deploy-node22-4-pipeline-sri.log

# Tanda 5-puesta-en-marcha-importacion-smtp (9) — agregada el 2026-10-06
firebase deploy --project accounting-system-a5c9f --only functions:accountingSetupStatus,functions:seedChartOfAccounts,functions:openAccountingPeriod,functions:saveOpeningBalances,functions:regenerateJournalEntries,functions:importInvoices,functions:portalListCompanyUsers,functions:getPlatformSmtp,functions:savePlatformSmtp 2>&1 | tee deploy-node22-5-puesta-en-marcha-importacion-smtp.log

# Tanda 6-sincronizacion-canal (2) — agregada el 2026-10-07: avisan al canal (Conecta)
# cuando cambia un dato fiscal de una persona o un artículo. Apagadas hasta que un
# super admin escriba channels/{channelId}.masterDataSync = {enabled: true, url}.
# Llevan retry: true, así que el CLI exige --force (siempre con --only y nombres).
firebase deploy --project accounting-system-a5c9f --only functions:onPersonaWrittenNotifyChannel,functions:onProductWrittenNotifyChannel 2>&1 | tee deploy-node22-6-sincronizacion-canal.log

# Tanda 7-retenciones-recibidas (2) — agregada el 2026-10-08: asiento y reversa de
# las retenciones que los clientes le hacen a la empresa (companies/{cid}/receivedRetentions).
firebase deploy --project accounting-system-a5c9f --only functions:generateJournalEntryFromReceivedRetention,functions:generateReversalFromReceivedRetention 2>&1 | tee deploy-node22-7-retenciones-recibidas.log

# Tanda 8-rehacer-asiento (1) — agregada el 2026-10-14: «Rehacer asiento» de una
# compra (callable, admin y contador).
firebase deploy --project accounting-system-a5c9f --only functions:redoPurchaseEntry 2>&1 | tee deploy-node22-8-rehacer-asiento.log

# Tanda 9-anticipos (4) — agregada el 2026-10-14: anticipos de clientes (E1).
# Callables con transacción: registran, aplican, desaplican y anulan.
firebase deploy --project accounting-system-a5c9f --only functions:registerAdvance,functions:applyAdvance,functions:unapplyAdvance,functions:voidAdvance 2>&1 | tee deploy-node22-9-anticipos.log

# Tanda 10-comprobantes (2) — agregada el 2026-10-16: comprobantes de egreso y
# recibos de caja (companies/{cid}/cashVouchers). Callables con transacción.
firebase deploy --project accounting-system-a5c9f --only functions:registerCashVoucher,functions:voidCashVoucher,functions:collectInvoicePayment 2>&1 | tee deploy-node22-10-comprobantes.log

# Tanda 11-compras-desde-sri (1) — agregada el 2026-10-22: baja del SRI los XML
# autorizados de las facturas recibidas (claves del TXT de «Comprobantes recibidos»).
firebase deploy --project accounting-system-a5c9f --only functions:fetchReceivedDocuments 2>&1 | tee deploy-node22-11-compras-desde-sri.log

# Tanda 12-anular-compra (1) — agregada el 2026-10-28: anula una compra recibida
# (reversa del asiento en una transacción). Callable, admin y contador.
firebase deploy --project accounting-system-a5c9f --only functions:voidReceivedPurchase 2>&1 | tee deploy-node22-12-anular-compra.log

# Tanda 13-liquidacion-compra (2) — agregada el 2026-11-05: liquidación de compra
# (codDoc 03). La callable numera y crea la compra; el trigger hace XML, firma y SRI.
firebase deploy --project accounting-system-a5c9f --only functions:issuePurchaseSettlement,functions:onPurchaseSettlementEmit 2>&1 | tee deploy-node22-13-liquidacion-compra.log

# Tanda 14-nomina (8) — agregada el 2026-11-10: nómina y roles de pago (PLAN_NOMINA.md E3).
# Callables con transacción; solo admin y contador (requirePayrollRole). Van DESPUÉS de las
# reglas de nómina y de seed-payroll-module / grant-payroll-permissions.
firebase deploy --project accounting-system-a5c9f --only functions:upsertPayrollEmployee,functions:savePayrollNovelties,functions:createPayrollRun,functions:recalculatePayrollRun,functions:approvePayrollRun,functions:reversePayrollRun,functions:getPayslipPdf,functions:sendPayslipEmails 2>&1 | tee deploy-node22-14-nomina.log

# Tanda 15-nomina-pagos (9) — agregada el 2026-11-18: pago de roles, anticipos a empleados y
# cuentas de nómina (docs/NOMINA_PAGOS.md). Van DESPUÉS de las reglas (payrollPayments,
# payrollAdvances) y JUNTO con la tanda 14 otra vez: approvePayrollRun, reversePayrollRun y
# savePayrollNovelties cambiaron.
firebase deploy --project accounting-system-a5c9f --only functions:payPayrollRun,functions:voidPayrollPayment,functions:registerPayrollAdvance,functions:voidPayrollAdvance,functions:getPayrollAccounts,functions:savePayrollAccounts,functions:approvePayrollRun,functions:reversePayrollRun,functions:savePayrollNovelties 2>&1 | tee deploy-node22-15-nomina-pagos.log

# Tanda 16-nomina-grupos (5 + 3) — agregada el 2026-11-18: grupos de colaboradores y préstamos
# (docs/NOMINA_GRUPOS_PRESTAMOS.md). Las reglas no cambian (payrollGroups y payrollLoans ya
# estaban). Se redespliegan las del cálculo porque ahora el préstamo empieza en startPeriod.
firebase deploy --project accounting-system-a5c9f --only functions:upsertPayrollGroup,functions:deletePayrollGroup,functions:createPayrollLoan,functions:updatePayrollLoan,functions:cancelPayrollLoan,functions:createPayrollRun,functions:recalculatePayrollRun,functions:approvePayrollRun 2>&1 | tee deploy-node22-16-nomina-grupos.log

# Tanda 17-nomina-decimos (7 + 1) — agregada el 2026-11-18: pago de décimos acumulados y registro de
# vacaciones (docs/NOMINA_DECIMOS.md). Antes, las reglas (payrollVacations). reversePayrollRun
# cambió (no se reversa un mes con décimo pagado); createPayrollLoan, por el tope del anticipo a largo plazo.
firebase deploy --project accounting-system-a5c9f --only functions:createPayrollBonusRun,functions:recalculatePayrollBonusRun,functions:payPayrollBonusRun,functions:voidPayrollBonusRun,functions:getPayrollVacationBalance,functions:registerPayrollVacation,functions:voidPayrollVacation,functions:reversePayrollRun,functions:createPayrollLoan 2>&1 | tee deploy-node22-17-nomina-decimos.log

# Tanda 18-nomina-colaborador (6) — agregada el 2026-11-18: ficha del colaborador y aporte IESS asumido
# (docs/NOMINA_COLABORADOR.md). Sin reglas nuevas. Cambian el alta del empleado, el cálculo y la clave
# de cuentas assumedIessExpense.
firebase deploy --project accounting-system-a5c9f --only functions:upsertPayrollEmployee,functions:createPayrollRun,functions:recalculatePayrollRun,functions:approvePayrollRun,functions:savePayrollAccounts,functions:getPayrollAccounts,functions:savePayrollRegion,functions:payPayrollBonusRun,functions:createPayrollBonusRun,functions:recalculatePayrollBonusRun 2>&1 | tee deploy-node22-18-nomina-colaborador.log
