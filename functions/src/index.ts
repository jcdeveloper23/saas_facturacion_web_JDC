import * as admin from 'firebase-admin';

admin.initializeApp();

// Auth
export { setUserCustomClaims } from './auth/set-custom-claims';
export { setupFirstAdmin } from './auth/setup-first-admin'; // TODO: remove after first admin created
export { exchangeToken } from './auth/exchange-token';

// Tenants
export { setupCompany }          from './tenants/setup-company';
export { assignPlanToCompany }   from './tenants/assign-plan-to-company';
export { onPlanUpdated }         from './tenants/on-plan-updated';
export { checkPlanLimit }        from './tenants/check-plan-limit';
export { manageChannelAdmin }    from './tenants/manage-channel-admin';

// Portal de canal (apps de cada canal, vía su gateway)
export {
  portalListCompanies, portalGetCompany, portalListCompanyUsers, portalSetCompanyStatus, portalUpdateCompany,
  portalSetAddon,
  portalListPlans, portalUpsertPlan, portalListPackages, portalWhoAmI,
} from './channel-portal/portal-callables';
// Mi Buseta: importa al libro lo que el SRI ya autorizó (F-2, sincronización 1b)
export { portalImportDocuments }   from './channel-portal/portal-import-documents';
export { portalCollectInvoices, portalListBankAccounts } from './channel-portal/portal-collect-invoices';

// Invoices / SRI
export { uploadCertificate }        from './invoices/upload-certificate';
export { createAndEmitInvoice }     from './invoices/create-and-emit-invoice';
export { importInvoices }           from './invoices/import-invoices';
export { fetchReceivedDocuments }   from './purchases/fetch-received-documents';
export {
  accountingSetupStatus, seedChartOfAccounts, openAccountingPeriod,
  saveOpeningBalances, regenerateJournalEntries,
} from './accounting/accounting-setup';
export { generateInvoiceXml }       from './invoices/generate-invoice-xml';
export { generateCreditNoteXml } from './invoices/generate-credit-note-xml';
export { signXml }              from './invoices/sign-xml';
export { sendToSri }            from './invoices/send-to-sri';
export { checkSriStatus }       from './invoices/check-sri-status';
export { generatePdf }              from './invoices/generate-pdf';
export { saveCompanySmtp }          from './settings/company-smtp';
export { getCompanyLogo }           from './settings/company-logo-callable';
export { getPlatformSmtp, savePlatformSmtp } from './settings/platform-smtp';
export { portalGetSmtp, portalSaveSmtp } from './channel-portal/portal-callables';
export { sendInvoiceEmail }         from './invoices/send-invoice-email';
export { generateCreditNotePdf }    from './invoices/generate-credit-note-pdf';
export { sendCreditNoteEmail }      from './invoices/send-credit-note-email';
export { onInvoiceEmit }            from './invoices/on-invoice-emit';

// Retentions / SRI
export { generateRetentionXml } from './retentions/generate-retention-xml';
export { generateRetentionPdf } from './retentions/generate-retention-pdf';
export { sendRetentionEmail }   from './retentions/send-retention-email';
export { onRetentionEmit }      from './retentions/on-retention-emit';

// Debit Notes / SRI
export { generateDebitNoteXml }  from './debit-notes/generate-debit-note-xml';
export { generateDebitNotePdf }  from './debit-notes/generate-debit-note-pdf';
export { sendDebitNoteEmail }    from './debit-notes/send-debit-note-email';
export { onDebitNoteEmit }       from './debit-notes/on-debit-note-emit';
// Liquidación de compra (codDoc 03, 2026-11-05): vive en purchases.
export { issuePurchaseSettlement }  from './purchases/settlement/issue-purchase-settlement';
export { onPurchaseSettlementEmit } from './purchases/settlement/on-purchase-settlement-emit';
// Guía de remisión (codDoc 06, 2026-12-23): vive en waybills; Conectate guarda el borrador.
export { emitWaybill }      from './waybills/emit-waybill';
export { onWaybillEmit }    from './waybills/on-waybill-emit';
export { sendWaybillEmail } from './waybills/send-waybill-email';

// POS
export { onPosSaleComplete } from './pos/on-pos-sale-complete';

// Stock
export { onInvoiceStock }    from './stock/on-invoice-stock';
export { onPurchaseReceive } from './stock/on-purchase-receive';
export { reprocessStock }    from './stock/reprocess-stock';
export { warehouseStockReport } from './stock/warehouse-stock-report';
// Inventario ola 3 (2026-12-23): asiento de Ingreso/Baja/Toma física y recálculo de costos en segundo plano.
export { generateJournalEntryFromStockDocument } from './accounting/generate-journal-entry-from-stock-document';
export { runCostRecalcJob }  from './stock/run-cost-recalc-job';

// Marketplace
export { onMarketplaceSettingsChange } from './marketplace/on-marketplace-settings-change';
export { onProductPublicSync }         from './marketplace/on-product-public-sync';

// Sincronización de datos maestros con el canal (FacturaEc → Conecta, 2026-10-07)
export { onPersonaWrittenNotifyChannel, onProductWrittenNotifyChannel } from './channel-sync/notify-channel';

// Team Management
export { onTimesheetCreated }          from './team-management/on-timesheet-created';
export { onTimesheetDeleted }          from './team-management/on-timesheet-deleted';
export { onTaskStatusChanged }         from './team-management/on-task-status-changed';
export { detectOverdueTasksScheduled } from './team-management/detect-overdue-tasks-scheduled';
export { generateWeeklyReport }        from './team-management/generate-weekly-report';

// Accounting
export { runMonthlyDepreciation }               from './accounting/run-monthly-depreciation';
export { runDepreciationForMonth }              from './accounting/run-depreciation-for-month';
export { previewDepreciation }                  from './accounting/preview-depreciation';
export { reverseDepreciation, disposeFixedAsset, reverseFixedAssetDisposal } from './accounting/fixed-asset-callables';
export { generateJournalEntryFromInvoice }      from './accounting/generate-journal-entry-from-invoice';
export { generateJournalEntryFromRetention }    from './accounting/generate-journal-entry-from-retention';
// Retenciones que los clientes le hacen a la empresa (2026-10-08)
export { generateJournalEntryFromReceivedRetention } from './accounting/generate-journal-entry-from-received-retention';
// Anticipos de clientes (E1, 2026-10-14): todo en callables con transacción.
export { registerAdvance, applyAdvance, unapplyAdvance, voidAdvance } from './accounting/advances/advance-callables';
export { registerSupplierAdvance, applySupplierAdvance } from './accounting/advances/supplier-advance-callables';
export { refundAdvance } from './accounting/advances/advance-refund-callables';
export { registerCashVoucher, voidCashVoucher, collectInvoicePayment } from './accounting/cash-vouchers/cash-voucher-callables';
// Corregir fecha, referencia y notas de un cobro o pago (2026-11-16).
export { editPaymentDetails } from './accounting/payments/edit-payment-callables';
// Quitar el cobro de una factura: vuelve a Cuentas por cobrar (2026-12-14).
export { removeInvoicePayment, removePurchasePayment } from './accounting/payments/remove-payment-callables';
export { generateJournalEntryFromCreditNote }   from './accounting/generate-journal-entry-from-credit-note';
export { generateJournalEntryFromDebitNote }    from './accounting/generate-journal-entry-from-debit-note';
export { generateReversalFromInvoice, generateReversalFromDebitNote, generateReversalFromRetention, generateReversalFromPurchase, generateReversalFromReceivedRetention } from './accounting/generate-reversal-entry';
export { generateJournalEntryFromPurchase }     from './accounting/generate-journal-entry-from-purchase';
export { generateJournalEntryFromInvoicePayment }  from './accounting/generate-journal-entry-from-invoice-payment';
export { generateJournalEntryFromPurchasePayment } from './accounting/generate-journal-entry-from-purchase-payment';
export { regenerateJournalEntry }               from './accounting/regenerate-journal-entry';
export { redoPurchaseEntry }                    from './accounting/redo-purchase-entry';
// Cambiar la cuenta de gasto de las líneas de una compra recibida (2026-12-18).
export { updatePurchaseLineAccounts }           from './accounting/purchase-line-accounts';
// Reclasificar una línea de cualquier asiento a otra cuenta, con un ajuste (2026-12-18).
export { reclassifyJournalEntry }               from './accounting/reclassify-entry';
// Dónde se usa una cuenta del plan y eliminarla si no se usa (2026-12-24).
export { chartAccountUsage, deleteChartAccount } from './accounting/account-callables';
export { voidReceivedPurchase }                 from './accounting/void-received-purchase';
export { deleteCancelledPurchase }              from './accounting/delete-cancelled-purchase';
export { backfillNotRequiredInvoices }          from './accounting/backfill-not-required-invoices';
export { closeAccountingPeriod }                from './accounting/close-accounting-period';
export { generateOpeningEntry }                 from './accounting/generate-opening-entry';
export { generateAccountingPdf }                from './accounting/generate-accounting-pdf';
export { generateAts }                          from './accounting/ats/generate-ats';
export { auditLogJournalEntries, auditLogChartOfAccounts, auditLogAccountingPeriods } from './accounting/audit-log-trigger';

// Nómina y roles de pago (PLAN_NOMINA.md E3). Solo admin y contador (requirePayrollRole).
export { upsertPayrollEmployee, savePayrollNovelties } from './payroll/payroll-employee-callables';
export { createPayrollRun, recalculatePayrollRun, approvePayrollRun, reversePayrollRun } from './payroll/payroll-run-callables';
export { getPayslipPdf } from './payroll/payroll-pdf';
export { getPayrollRunPdf } from './payroll/payroll-run-pdf';
export { sendPayslipEmails } from './payroll/payroll-email';
export { payPayrollRun, voidPayrollPayment } from './payroll/payroll-payment-callables';
export {
  registerPayrollAdvance, voidPayrollAdvance, getPayrollAccounts, savePayrollAccounts, savePayrollRegion,
} from './payroll/payroll-advance-callables';
export {
  upsertPayrollGroup, deletePayrollGroup, createPayrollLoan, updatePayrollLoan, cancelPayrollLoan,
} from './payroll/payroll-group-loan-callables';
export {
  createPayrollBonusRun, recalculatePayrollBonusRun, payPayrollBonusRun, voidPayrollBonusRun,
} from './payroll/payroll-bonus-run-callables';
export { getPayrollVacationBalance, registerPayrollVacation, voidPayrollVacation } from './payroll/payroll-vacation-callables';

// Users
export { createCompanyUser } from './users/create-company-user';
export { updateCompanyUser } from './users/update-company-user';
export { deleteCompanyUser } from './users/delete-company-user';

// School Bar
export { schoolGenerateStudentQr } from './school-bar/school-generate-student-qr';
export { schoolProcessPurchase }   from './school-bar/school-process-purchase';
export { schoolConfirmRecharge }   from './school-bar/school-confirm-recharge';
export { schoolScanQr }            from './school-bar/school-scan-qr';

// Utils
export { downloadDocument } from './utils/download-document';
export { getAuthToken }     from './utils/get-auth-token';

// Docs
export { serveApiDocs } from './utils/serve-api-docs';
