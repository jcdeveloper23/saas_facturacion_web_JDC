import { Injectable, computed, inject, signal } from '@angular/core';

import { round2 } from '../../shared/inventory-math';
import { StockItem, WarehouseRef, valuationCost } from '../stock-document.model';
import { FamilyOption, StockDocumentsService } from '../stock-documents.service';
import { isoToDate, todayIso } from '../stock-header-fields.component';
import { StockAccount, StockLookupsService } from '../stock-lookups.service';
import { CountLine, countDiff, countLinesOf } from './count.model';
import { CountRepositoryService } from './count-repository.service';
import { CountActionResult, CountTransactionsService } from './count-transactions.service';

const isoOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Estado de una toma física en pantalla (réplica de `count_controller.dart`):
 * cabecera, artículos y lo contado. Los cambios se marcan como `dirty` para
 * que, al guardar, solo esos pisen lo que haya guardado otra persona.
 */
@Injectable()
export class CountFormState {
  private repo = inject(CountRepositoryService);
  private tx = inject(CountTransactionsService);
  private svc = inject(StockDocumentsService);
  private lookups = inject(StockLookupsService);

  readonly warehouses = signal<WarehouseRef[]>([]);
  readonly families = signal<FamilyOption[]>([]);
  readonly accounts = signal<StockAccount[]>([]);
  readonly warehouseCode = signal('');
  readonly familyId = signal('');
  readonly quick = signal(false);
  readonly date = signal(todayIso());
  readonly notes = signal('');
  readonly account = signal<StockAccount | null>(null);
  readonly noDefaultAccount = signal(false);

  readonly docId = signal<string | null>(null);
  readonly number = signal('');
  readonly status = signal('draft');
  readonly lines = signal<CountLine[]>([]);
  readonly dirty = new Set<string>();
  private pickableCache: StockItem[] | null = null;

  readonly loading = signal(true);
  readonly loadingItems = signal(false);
  readonly busy = signal(false);

  readonly saved = computed(() => this.docId() !== null);
  readonly editable = computed(() => this.status() === 'draft' && !this.busy());
  readonly itemsLoaded = computed(() => this.quick() || this.lines().length > 0);
  readonly countedLines = computed(() => this.lines().filter(l => l.counted !== null));
  readonly diffLines = computed(() => this.countedLines().filter(l => countDiff(l) !== 0));
  readonly netValue = computed(() => round2(this.diffLines().reduce((s, l) => s + countDiff(l)! * valuationCost(l.item), 0)));
  readonly warehouse = computed(() => this.warehouses().find(w => w.code === this.warehouseCode()) ?? null);

  async init(id: string | null): Promise<void> {
    try {
      const [w, f, accounts] = await Promise.all([
        this.svc.warehouses(), this.svc.families(), this.lookups.accounts().catch(() => [] as StockAccount[]),
      ]);
      this.warehouses.set(w);
      this.families.set(f);
      this.accounts.set(accounts);
      this.warehouseCode.set(w[0]?.code ?? '');
      if (id) {
        const d = await this.repo.read(id);
        if (!d) throw new Error('la toma ya no existe');
        this.docId.set(d.id);
        this.number.set(d.number);
        this.status.set(d.status);
        this.quick.set(d.quick);
        this.familyId.set(d.familyId);
        this.warehouseCode.set(d.warehouseCode);
        this.date.set(d.date ? isoOf(d.date) : todayIso());
        this.notes.set(d.notes);
        this.account.set(d.accountCode ? { code: d.accountCode, name: d.accountName } : null);
        if (!d.quick) await this.loadItems();
        this.overlay(countLinesOf(d));
        if (d.quick) await this.refreshSystem();
      } else {
        const def = StockLookupsService.defaultAccount(accounts);
        this.account.set(def);
        this.noDefaultAccount.set(!def);
      }
    } finally {
      this.loading.set(false);
    }
  }

  /** Pone lo contado guardado sobre la lista (y añade lo que no estaba). */
  private overlay(saved: CountLine[]): void {
    const next = [...this.lines()];
    const idx = new Map(next.map((l, i) => [l.item.id, i]));
    for (const s of saved) {
      const i = idx.get(s.item.id);
      if (i === undefined) next.push(s);
      else if (!this.dirty.has(s.item.id)) next[i] = { ...next[i], counted: s.counted };
    }
    this.lines.set(next);
  }

  private async refreshSystem(): Promise<void> {
    const q = await this.svc.qtyInWarehouse(this.lines().map(l => l.item.id), this.warehouseCode());
    this.lines.update(ls => ls.map(l => ({ ...l, system: q.get(l.item.id) ?? 0 })));
  }

  /** Toma completa: los artículos con control de stock (de la categoría) y su existencia. */
  async loadItems(): Promise<void> {
    this.loadingItems.set(true);
    try {
      const items = await this.svc.trackedItems(this.familyId() || undefined);
      const system = await this.svc.qtyInWarehouse(items.map(i => i.id), this.warehouseCode());
      const have = new Set(this.lines().map(l => l.item.id));
      this.lines.update(ls => [...ls, ...items.filter(i => !have.has(i.id))
        .map(item => ({ item, system: system.get(item.id) ?? 0, counted: null }))]);
    } finally {
      this.loadingItems.set(false);
    }
  }

  /** Cambiar almacén, categoría o modo antes de guardar es empezar otra toma. */
  resetHeader(change: () => void): void {
    change();
    this.lines.set([]);
    this.dirty.clear();
    this.pickableCache = null;
  }

  setCounted(productId: string, value: number | null): void {
    this.lines.update(ls => ls.map(l => (l.item.id === productId ? { ...l, counted: value } : l)));
    this.dirty.add(productId);
  }

  /** Suma `qty` a lo contado de `item` (lo añade si no estaba). Con `replace` deja exactamente `qty`. */
  async addCount(item: StockItem, qty: number, replace = false): Promise<void> {
    let line = this.lines().find(l => l.item.id === item.id);
    if (!line) {
      const q = await this.svc.qtyInWarehouse([item.id], this.warehouseCode());
      line = { item, system: q.get(item.id) ?? 0, counted: null };
      this.lines.update(ls => [line!, ...ls]);
    }
    const value = replace ? qty : (line.counted ?? 0) + qty;
    this.setCounted(item.id, value);
  }

  /** Los artículos para elegir a mano en la toma rápida (se leen una vez). */
  async pickable(): Promise<StockItem[]> {
    return this.pickableCache ??= await this.svc.trackedItems(this.familyId() || undefined);
  }

  /** Guarda el borrador y vuelve a leerlo (con lo que hayan contado otros). */
  async save(): Promise<void> {
    const w = this.warehouse();
    const acc = this.account();
    const id = await this.repo.saveDraft({
      id: this.docId(),
      header: {
        warehouseCode: this.warehouseCode(), warehouseName: w?.name ?? '', quick: this.quick(),
        familyId: this.familyId(), familyName: this.families().find(f => f.id === this.familyId())?.name ?? '',
        date: isoToDate(this.date()), accountCode: acc?.code ?? '', accountName: acc?.name ?? '', notes: this.notes(),
      },
      lines: this.lines(),
      dirty: this.dirty,
    });
    this.docId.set(id);
    this.dirty.clear();
    const d = await this.repo.read(id);
    if (d) {
      this.number.set(d.number);
      this.overlay(countLinesOf(d));
    }
  }

  /** Un borrador no movió nada: se borra de verdad. */
  deleteDraft(): Promise<void> {
    return this.repo.deleteDraft(this.docId()!);
  }

  /** Guarda lo pendiente y aplica. */
  async takeAction(): Promise<CountActionResult> {
    if (!this.saved() || this.dirty.size) await this.save();
    const r = await this.tx.takeAction(this.docId()!);
    this.status.set('applied');
    return r;
  }
}
