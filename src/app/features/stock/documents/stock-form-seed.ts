import { Injectable } from '@angular/core';

import { StockAttachment, StockDocType, StockDocument } from './stock-document.model';
import { StockLineSeed, StockRelatedDoc } from './stock-lookups.service';

/**
 * Con qué abre el formulario de ingreso o baja: «Modificar» (un documento
 * anulado que se rehace) y «Generar baja» desde un ingreso. Réplica de
 * Conectate `models/stock_form_seed.dart`.
 */
export interface StockFormSeed {
  type: StockDocType;
  warehouseCode: string;
  date: Date | null;
  reason: string;
  notes: string;
  accountCode: string;
  accountName: string;
  supplierId: string;
  supplierName: string;
  related: StockRelatedDoc | null;
  replacesId: string;
  replacesNumber: string;
  attachments: StockAttachment[];
  lines: StockLineSeed[];
}

const seedLines = (d: StockDocument): StockLineSeed[] => d.lines.map(l => ({
  productId: l.productId, qty: l.qty, unitCost: l.unitCost,
  unitCode: l.unitCode, unitName: l.unitName, unitFactor: l.unitFactor, note: l.note,
}));

/** «Modificar»: los mismos datos que `d`, que ya quedó anulado. */
export function seedReplacing(d: StockDocument): StockFormSeed {
  return {
    type: d.type,
    warehouseCode: d.warehouseCode,
    date: d.date,
    reason: d.reason,
    notes: d.notes,
    accountCode: d.accountCode,
    accountName: d.accountName,
    supplierId: d.supplierId,
    supplierName: d.supplierName,
    related: d.relatedDocId
      ? { type: d.relatedDocType === 'purchase' ? 'purchase' : 'receipt', id: d.relatedDocId,
          number: d.relatedDocNumber, date: null, party: '', total: 0, lines: [] }
      : null,
    replacesId: d.id,
    replacesNumber: d.number,
    attachments: d.attachments,
    lines: seedLines(d),
  };
}

/** «Generar baja» desde el ingreso `receipt`: sus líneas y el ingreso como relacionado. */
export function seedIssueFromReceipt(receipt: StockDocument): StockFormSeed {
  return {
    type: 'issue',
    warehouseCode: receipt.warehouseCode,
    date: null,
    reason: '',
    notes: '',
    accountCode: receipt.accountCode,
    accountName: receipt.accountName,
    supplierId: '',
    supplierName: '',
    related: {
      type: 'receipt', id: receipt.id, number: receipt.number, date: receipt.date,
      party: receipt.supplierName, total: receipt.totalCost, lines: [],
    },
    replacesId: '',
    replacesNumber: '',
    attachments: [],
    lines: seedLines(receipt),
  };
}

/**
 * Pasa la semilla de la ficha al formulario nuevo: la ficha la deja aquí antes
 * de navegar y el formulario la toma (una sola vez) al abrir.
 */
@Injectable({ providedIn: 'root' })
export class StockFormSeedStore {
  private pending: StockFormSeed | null = null;

  set(seed: StockFormSeed): void { this.pending = seed; }

  take(type: StockDocType): StockFormSeed | null {
    const s = this.pending;
    this.pending = null;
    return s && s.type === type ? s : null;
  }
}
