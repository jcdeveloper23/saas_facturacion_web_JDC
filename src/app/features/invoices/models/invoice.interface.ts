import { Timestamp } from '@angular/fire/firestore';

// ─── SRI Electronic Document Status ──────────────────────────────────────────
export type SriDocumentStatus =
  | 'pending'                // emitida, pendiente de envío a SRI
  | 'authorized'             // autorizada por SRI, tiene authorizationNumber
  | 'rejected'               // rechazada por SRI, ver sriError
  | 'not_required'           // borrador, o plan sin electronicInvoicing — no requiere SRI, sí contabiliza
  | 'xml_generated'          // XML generado, pendiente de firma
  | 'signed'                 // XML firmado, pendiente de envío a SRI
  | 'plan_limit_reached'     // límite mensual de documentos SRI del plan alcanzado — bloqueado, no se generó XML
  | 'invalid_data'           // datos inválidos (p. ej. identificación del proveedor de una retención): NO se envió al SRI, ver sriError (2026-10-13)
  | 'plan_feature_disabled'; // @deprecated legado: pre-fix del plan sin electronicInvoicing.
                              // El pipeline ya no escribe este valor (usa 'not_required'); se
                              // conserva en el tipo solo para que documentos antiguos aún sin
                              // migrar (ver backfillNotRequiredInvoices) no rompan el badge.

// ─── Status ──────────────────────────────────────────────────────────────────

export type InvoiceStatus = 'draft' | 'issued' | 'paid' | 'void' | 'credit_note';

export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  draft:       'Borrador',
  issued:      'Emitida',
  paid:        'Pagada',
  void:        'Anulada',
  credit_note: 'Nota de crédito'  
};

export const INVOICE_STATUS_COLORS: Record<InvoiceStatus, string> = {
  draft:       'secondary',
  issued:      'primary',
  paid:        'success',
  void:        'danger',
  credit_note: 'warning'
};

export const SRI_STATUS_LABELS: Record<SriDocumentStatus, string> = {
  pending:               'Pendiente SRI',
  authorized:            'Autorizada',
  rejected:              'Rechazada SRI',
  not_required:          '—',
  xml_generated:         'XML generado',
  signed:                'Firmado',
  plan_limit_reached:    'Límite del plan alcanzado',
  invalid_data:          'No enviada (datos)',
  plan_feature_disabled: 'Sin SRI (plan)', // legado — ver backfillNotRequiredInvoices
};

export const SRI_STATUS_COLORS: Record<SriDocumentStatus, string> = {
  pending:               'warning',
  authorized:            'success',
  rejected:              'danger',
  not_required:          'secondary',
  xml_generated:         'secondary',
  signed:                'secondary',
  plan_limit_reached:    'warning',
  invalid_data:          'danger',
  plan_feature_disabled: 'secondary',
};

// ─── Line ─────────────────────────────────────────────────────────────────────

export interface InvoiceLine {
  id: string;
  productId?: string;
  productSku?: string;
  description: string;
  quantity: number;
  unitPrice: number;
  discountPct: number;       // % descuento por línea
  subtotal: number;          // quantity * unitPrice * (1 - discountPct/100)
  vatPct: number;            // 0 | 5 | 8 | 15
  vatAmount: number;         // subtotal * vatPct / 100
  total: number;             // subtotal + vatAmount
  warehouseCode?: string;    // override por línea si es necesario
  notes?: string;
  sriTaxCode?: string;  // código SRI: '2'=IVA 0%, '3'=IVA 15%, '5'=IVA 5%, '6'=Exento
  averageCost?: number; // costo promedio al momento de la venta — para COGS
  unit?: string;        // unidad de medida (ej: 'UNIDAD', 'KG', 'LT', 'CAJA') — default 'UNIDAD'
  skuAlt?: string;      // código adicional (código de barras, referencia del proveedor, etc.)
  priceList?: number;   // lista de precios (1-4) con que se puso el precio; ausente si no salió del catálogo
}

// ─── VAT summary breakdown ────────────────────────────────────────────────────

export interface VatSummaryLine {
  vatPct: number;
  taxableBase: number;
  vatAmount: number;
}

// ─── SRI Payment Methods ─────────────────────────────────────────────────────

export interface SriPaymentMethod {
  code: string;        // código SRI: '01', '16', '19', etc.
  name: string;        // nombre para display
  amount: number;      // monto pagado con este método
  deadline?: number;   // plazo (solo para crédito)
  timeUnit?: string;   // 'dias' | 'meses' | 'años'
}

export const SRI_PAYMENT_METHODS: { code: string; name: string }[] = [
  { code: '01', name: 'Efectivo' },
  { code: '15', name: 'Compensación de deudas' },
  { code: '16', name: 'Tarjeta de débito' },
  { code: '17', name: 'Dinero electrónico' },
  { code: '18', name: 'Tarjeta prepago' },
  { code: '19', name: 'Tarjeta de crédito' },
  { code: '20', name: 'Otros (sistema financiero)' },
  { code: '21', name: 'Endoso de títulos' },
];

// ─── Datos de exportación (solo si la venta es una exportación) ──────────────
// Alimenta la sección <exportaciones> del ATS (Anexo Transaccional Simplificado).
// Todos los campos aduaneros son opcionales porque no toda exportación tiene
// DAU (ej. exportación de servicios) — ver ats.xsd, detalleExportacionesType.

export const SRI_EXPORT_TYPES: { code: string; name: string }[] = [
  { code: '01', name: 'Definitiva' },
  { code: '02', name: 'Temporal con reimportación en el mismo estado' },
  { code: '03', name: 'Temporal para perfeccionamiento pasivo' },
  { code: '04', name: 'Reexportación' },
  { code: '05', name: 'Exportación de servicios' },
  { code: '06', name: 'Envíos de socorro' },
  { code: '07', name: 'Envío postal internacional' },
];

export interface InvoiceExportData {
  exportType: string;          // código exportacionDe (SRI_EXPORT_TYPES)
  destinationCountry: string;  // código de país (tabla SRI)
  shipmentDate: Timestamp;     // fechaEmbarque
  fobValue: number;            // valorFOB
  // Datos aduaneros (DAU) — opcionales
  customsDistrict?: string;    // distAduanero (3 dígitos)
  customsYear?: string;        // año DAU (4 dígitos)
  customsRegime?: string;      // régimen (2 dígitos)
  customsCorrelative?: string; // correlativo (6-8 dígitos)
  customsVerifier?: string;    // dígito verificador (1 dígito)
  transportDoc?: string;       // documento de transporte
  fue?: string;                // Formulario Único de Exportación (13 dígitos)
}

// ─── Main Invoice document ────────────────────────────────────────────────────
// Stored at: /companies/{companyId}/invoices/{invoiceId}

export interface Invoice {
  id: string;

  // ── Numbering ───────────────────────────────────────────────────────────────
  seriesCode: string;            // e.g. "A" — links to DocumentSeries.code
  seriesEstablishment: string;   // "001"
  seriesEmissionPoint: string;   // "001"
  number: number;                // auto-increment per series+fiscalYear
  fullNumber: string;            // SRI format "001-001-000000001"
  fiscalYear: string;            // "2025"

  // ── Dates ───────────────────────────────────────────────────────────────────
  date: Timestamp;
  dueDate: Timestamp;

  // ── Customer snapshot (copied at emit time) ─────────────────────────────────
  customerId: string;
  customerCode: string;
  customerName: string;
  customerTaxId: string;
  customerTaxIdType: string;     // RUC | CI | PASAPORTE | EXTERIOR
  customerAddress?: string;
  customerCity?: string;
  customerProvince?: string;
  customerEmail?: string;

  // ── Commerce ────────────────────────────────────────────────────────────────
  warehouseCode: string;
  paymentTermCode: string;
  currency: string;              // "USD"
  exchangeRate: number;          // 1.0 for USD
  agentCode?: string;
  // Centro de costo — precargado desde CustomerData.defaultCostCenterId al
  // seleccionar el cliente, editable en el formulario. Alimenta las líneas
  // del asiento contable generado (generate-journal-entry-from-invoice.ts).
  costCenterId?: string;
  costCenterName?: string;
  // Referencia del cliente (número de orden de compra / PO)
  customerReference?: string;
  paymentMethods?: SriPaymentMethod[];  // formas de pago SRI (requerido para XML)
  exportData?: InvoiceExportData;       // solo si esta venta es una exportación (ATS)

  // ── Lines (embedded) ────────────────────────────────────────────────────────
  lines: InvoiceLine[];

  // ── Totals ──────────────────────────────────────────────────────────────────
  grossAmount: number;           // sum of line subtotals before global discount
  globalDiscountPct: number;     // % descuento global (dtopor1)
  discountAmount: number;        // grossAmount * globalDiscountPct / 100
  netAmount: number;             // grossAmount - discountAmount (total base imponible)
  vatSummary: VatSummaryLine[];  // breakdown by vatPct
  vatAmount: number;             // total IVA
  total: number;                 // netAmount + vatAmount

  // ── Status ──────────────────────────────────────────────────────────────────
  status: InvoiceStatus;
  isPaid: boolean;
  paidAt?: Timestamp;
  paymentBankAccountId?: string; // cuenta bancaria que recibió el pago — alimenta el asiento de Cobro (conciliación)
  paymentEntryId?: string;       // id del asiento de Cobro en journal_entries (distinto de accountingEntryId, el de emisión)
  isVoid: boolean;
  voidedAt?: Timestamp;
  isCreditNote: boolean;
  rectifiedInvoiceId?: string;
  rectifiedInvoiceNumber?: string;
  rectifiedInvoiceAuthNumber?: string;  // numAutDocSustento — N° autorización SRI de la factura original
  rectifiedInvoiceDate?: Timestamp | string; // fechaEmisionDocSustento — fecha de la factura original
  creditNoteMotivo?: string;            // motivo de la nota de crédito (texto libre, máx 300 chars)

  // ── Notes & audit ───────────────────────────────────────────────────────────
  notes?: string;
  createdBy: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
  updatedBy?: string;

  // ── SRI Electronic Document ─────────────────────────────────────────────────
  sriStatus?: SriDocumentStatus;     // estado en el proceso SRI
  accessKey?: string;                // clave de acceso 49 dígitos
  codigoNumerico?: string;           // 8 dígitos aleatorios (parte de accessKey)
  authorizationNumber?: string;      // número autorización retornado por SRI
  authorizedAt?: Timestamp;          // fecha/hora de autorización SRI
  sriError?: string;                 // mensaje de error si sriStatus === 'rejected'
  sriReceptionResponse?: string;     // SOAP crudo de RecepcionComprobantesOffline
  sriAuthorizationResponse?: string; // SOAP crudo de AutorizacionComprobantesOffline
  sriMessages?: Array<{              // todos los <mensaje> devueltos por el SRI (no solo el primero)
    identificador?: string;
    mensaje: string;
    informacionAdicional?: string;
    tipo?: string;
  }>;
  xmlUrl?: string;                   // Cloud Storage URL del XML firmado
  pdfUrl?: string;                   // Cloud Storage URL del PDF (RIDE)

  // ── Stock (maintained by onInvoiceStock Cloud Function) ─────────────────────
  stockProcessed?:   boolean;    // true = CF descontó stock al emitir
  stockProcessedAt?: Timestamp;
  stockRestored?:    boolean;    // true = CF restauró stock al anular
  stockRestoredAt?:  Timestamp;
  stockError?:       string;     // mensaje si onInvoiceStock falló

  // ── Contabilidad (generado por Cloud Function) ───────────────────────────────
  accountingEntryId?: string;  // id del asiento en journal_entries, si ya se generó
  reversalEntryId?:   string;  // id del asiento de reversa, si el documento fue anulado
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

export function buildFullNumber(establishment: string, emissionPoint: string, number: number): string {
  return `${establishment.padStart(3, '0')}-${emissionPoint.padStart(3, '0')}-${String(number).padStart(9, '0')}`;
}

export function calcLine(line: Partial<InvoiceLine>): Pick<InvoiceLine, 'subtotal' | 'vatAmount' | 'total'> {
  const qty    = line.quantity    ?? 0;
  const price  = line.unitPrice   ?? 0;
  const disc   = line.discountPct ?? 0;
  const vatPct = line.vatPct      ?? 0;
  // Compute net and vat at full precision before rounding, so that total
  // reflects the original price without double-rounding artifact.
  // (same approach as calcCartItem in pos.interface.ts)
  const net    = qty * price * (1 - disc / 100);
  const vat    = net * vatPct / 100;
  return { subtotal: round2(net), vatAmount: round2(vat), total: round2(net + vat) };
}

export function calcInvoiceTotals(lines: InvoiceLine[], globalDiscountPct: number) {
  const gross  = round2(lines.reduce((s, l) => s + l.subtotal, 0));
  const disc   = round2(gross * globalDiscountPct / 100);
  const net    = round2(gross - disc);
  const factor = gross > 0 ? net / gross : 1;

  const vatMap = new Map<number, VatSummaryLine>();
  for (const l of lines) {
    const base = round2(l.subtotal * factor);
    // Use the stored vatAmount (computed from full-precision net) scaled by the
    // global-discount factor, rather than recomputing from the already-rounded base.
    // This matches calcCartTotals in pos.interface.ts and avoids double-rounding.
    const va   = round2(l.vatAmount * factor);
    const entry = vatMap.get(l.vatPct) ?? { vatPct: l.vatPct, taxableBase: 0, vatAmount: 0 };
    entry.taxableBase = round2(entry.taxableBase + base);
    entry.vatAmount   = round2(entry.vatAmount   + va);
    vatMap.set(l.vatPct, entry);
  }

  const vatSummary = [...vatMap.values()].sort((a, b) => a.vatPct - b.vatPct);
  const vatAmount  = round2(vatSummary.reduce((s, v) => s + v.vatAmount, 0));
  return { grossAmount: gross, discountAmount: disc, netAmount: net, vatSummary, vatAmount, total: round2(net + vatAmount) };
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
