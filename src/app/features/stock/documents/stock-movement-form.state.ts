import { Injectable, computed, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';

import { formatQty } from '../shared/inventory-math';
import {
  MAX_STOCK_DOC_LINES, OTHER_REASON, STOCK_REASONS, StockAttachment, StockDocType, StockItem, WarehouseRef,
  stockDocTypeFrom
} from './stock-document.model';
import { StockDocumentsService } from './stock-documents.service';
import { StockDocumentUpdatesService } from './stock-document-updates.service';
import { StockDocumentWriterService } from './stock-document-writer.service';
import { StockFormSeed } from './stock-form-seed';
import { isoToDate, todayIso } from './stock-header-fields.component';
import { FormLine, lineBaseQty, lineCost, lineQty, newFormLine, toDraft } from './stock-line-units';
import {
  StockAccount, StockLineSeed, StockLookupsService, StockRelatedDoc, StockSupplier
} from './stock-lookups.service';

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Estado y guardado del formulario de ingreso o baja (réplica de Conectate
 * `stock_movement_controller.dart` y `stock_movement_save.dart`). Se provee
 * en el componente: una instancia por formulario.
 */
@Injectable()
export class StockMovementFormState {
  private svc = inject(StockDocumentsService);
  private lookups = inject(StockLookupsService);
  private writer = inject(StockDocumentWriterService);
  private updates = inject(StockDocumentUpdatesService);

  readonly type: StockDocType = stockDocTypeFrom(inject(ActivatedRoute).snapshot.data['docType']);
  readonly isReceipt = this.type === 'receipt';

  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly warehouses = signal<WarehouseRef[]>([]);
  readonly items = signal<StockItem[]>([]);
  readonly accounts = signal<StockAccount[]>([]);
  readonly suppliers = signal<StockSupplier[]>([]);
  readonly noDefaultAccount = signal(false);
  readonly lines = signal<FormLine[]>([]);
  readonly stock = signal(new Map<string, number>());
  readonly warehouseCode = signal('');
  readonly date = signal(todayIso());
  readonly reason = signal(STOCK_REASONS[this.type][0]);
  readonly customReason = signal('');
  readonly notes = signal('');
  readonly account = signal<StockAccount | null>(null);
  readonly supplier = signal<{ id: string; name: string } | null>(null);
  readonly related = signal<StockRelatedDoc | null>(null);
  readonly keptAttachments = signal<StockAttachment[]>([]);
  readonly pendingFiles = signal<File[]>([]);
  readonly replacesId = signal('');
  readonly replacesNumber = signal('');

  readonly lineIds = computed(() => this.lines().map(l => l.item.id));

  async load(seed: StockFormSeed | null): Promise<void> {
    try {
      const [w, items, accounts, suppliers] = await Promise.all([
        this.svc.warehouses(),
        this.svc.trackedItems(),
        // El plan y los proveedores no son imprescindibles: sin ellos se guarda igual.
        this.lookups.accounts().catch(() => [] as StockAccount[]),
        this.isReceipt ? this.lookups.suppliers().catch(() => [] as StockSupplier[]) : Promise.resolve([]),
      ]);
      this.warehouses.set(w);
      this.items.set(items);
      this.accounts.set(accounts);
      this.suppliers.set(suppliers);
      this.warehouseCode.set(w[0]?.code ?? '');
      const def = StockLookupsService.defaultAccount(accounts);
      this.account.set(def);
      this.noDefaultAccount.set(!def);
      if (seed) this.applySeed(seed);
    } finally {
      this.loading.set(false);
    }
    await this.readStock();
  }

  private applySeed(s: StockFormSeed): void {
    if (this.warehouses().some(w => w.code === s.warehouseCode)) this.warehouseCode.set(s.warehouseCode);
    if (s.date) this.date.set(isoOf(s.date));
    if (s.reason) {
      if (STOCK_REASONS[this.type].includes(s.reason)) this.reason.set(s.reason);
      else { this.reason.set(OTHER_REASON); this.customReason.set(s.reason); }
    }
    this.notes.set(s.notes);
    if (s.accountCode) {
      this.account.set(this.accounts().find(a => a.code === s.accountCode) ?? { code: s.accountCode, name: s.accountName });
    }
    if (s.supplierId) this.supplier.set({ id: s.supplierId, name: s.supplierName });
    this.related.set(s.related);
    this.keptAttachments.set(s.attachments);
    this.replacesId.set(s.replacesId);
    this.replacesNumber.set(s.replacesNumber);
    this.addSeedLines(s.lines, false);
  }

  /**
   * Agrega líneas de otro documento o de un Excel; las que ya están o cuyo
   * artículo ya no lleva stock se saltan. Devuelve cuántas entraron.
   */
  addSeedLines(seeds: StockLineSeed[], read = true): number {
    const byId = new Map(this.items().map(i => [i.id, i]));
    const next = [...this.lines()];
    const added: string[] = [];
    for (const l of seeds) {
      if (next.length >= MAX_STOCK_DOC_LINES) break;
      const item = byId.get(l.productId);
      if (!item || next.some(x => x.item.id === item.id)) continue;
      next.push(newFormLine(item, {
        qty: l.qty, saleUnitCost: l.unitCost, unitCode: l.unitCode, unitFactor: l.unitFactor, note: l.note,
      }));
      added.push(item.id);
    }
    this.lines.set(next);
    if (read && added.length) this.readStock(added);
    return added.length;
  }

  addItem(item: StockItem): void {
    this.lines.update(ls => [...ls, newFormLine(item)]);
    this.readStock([item.id]);
  }

  setLine(i: number, line: FormLine): void { this.lines.update(ls => ls.map((l, j) => (j === i ? line : l))); }
  removeLine(i: number): void { this.lines.update(ls => ls.filter((_, j) => j !== i)); }

  addFiles(files: File[]): void { this.pendingFiles.update(f => [...f, ...files]); }
  removePendingFile(i: number): void { this.pendingFiles.update(f => f.filter((_, j) => j !== i)); }
  dropKept(a: StockAttachment): void { this.keptAttachments.update(l => l.filter(x => x.path !== a.path)); }

  changeWarehouse(code: string): void {
    this.warehouseCode.set(code);
    this.stock.set(new Map());
    this.readStock();
  }

  /** Lee lo que hay en el almacén de `ids` (todas las líneas si no se dan). */
  async readStock(ids?: string[]): Promise<void> {
    const code = this.warehouseCode();
    const which = ids ?? this.lineIds();
    if (!code || !which.length) return;
    const q = await this.svc.qtyInWarehouse(which, code);
    if (code !== this.warehouseCode()) return;
    this.stock.update(m => new Map([...m, ...q]));
  }

  finalReason(): string {
    return this.reason() === OTHER_REASON ? this.customReason().trim() : this.reason();
  }

  problem(): string | null {
    if (!this.warehouses().some(w => w.code === this.warehouseCode())) return 'La empresa no tiene ningún almacén activo.';
    if (!this.lines().length) return 'Agrega al menos un artículo.';
    if (!this.finalReason()) return 'Escribe el motivo: es lo que queda en el kardex.';
    if (this.accounts().length && !this.account()) return 'Elige la cuenta contable de la contrapartida.';
    for (const l of this.lines()) {
      if (lineQty(l) <= 0) return `Escribe una cantidad mayor que cero para «${l.item.name}».`;
      if (this.isReceipt && lineCost(l) < 0) return `El costo de «${l.item.name}» no puede ser negativo.`;
      const hay = this.stock().get(l.item.id);
      if (!this.isReceipt && hay !== undefined && lineBaseQty(l) > hay + 1e-9) {
        return `No puedes dejar el stock en negativo: de «${l.item.name}» hay ${formatQty(hay)}.`;
      }
    }
    return null;
  }

  /**
   * Sube los adjuntos elegidos con el id que tendrá el documento y lo aplica
   * en una transacción. Si algo falla, borra lo subido. Devuelve el número.
   */
  async save(): Promise<string> {
    this.saving.set(true);
    const docId = this.writer.newId();
    const uploaded: StockAttachment[] = [];
    try {
      for (const f of this.pendingFiles()) uploaded.push(await this.updates.upload(docId, f));
      const r = this.related();
      const sup = this.supplier();
      const acc = this.account();
      return await this.writer.apply({
        docId,
        type: this.type,
        warehouse: this.warehouses().find(w => w.code === this.warehouseCode())!,
        date: isoToDate(this.date()),
        reason: this.finalReason(),
        notes: this.notes().trim(),
        lines: this.lines().map(l => toDraft(l, this.isReceipt)),
        extras: {
          accountCode: acc?.code ?? '',
          accountName: acc?.name ?? '',
          supplierId: this.isReceipt ? sup?.id ?? '' : '',
          supplierName: this.isReceipt ? sup?.name ?? '' : '',
          relatedDocType: !this.isReceipt && r ? r.type : '',
          relatedDocId: !this.isReceipt && r ? r.id : '',
          relatedDocNumber: !this.isReceipt && r ? r.number : '',
          replacesId: this.replacesId(),
          replacesNumber: this.replacesNumber(),
          attachments: [...this.keptAttachments(), ...uploaded],
        },
      });
    } catch (e) {
      for (const a of uploaded) await this.updates.deleteFile(a).catch(() => undefined);
      throw e;
    } finally {
      this.saving.set(false);
    }
  }
}
