/**
 * Lógica pura de inventario compartida por onInvoiceStock y onPurchaseReceive.
 *
 * Sin Firestore: aquí se decide QUÉ mover (expansión de combos, almacén,
 * acumulado por artículo y almacén, conversión de unidades de compra). Los
 * disparadores solo leen todo primero (fase A) y escriben después (fase B),
 * porque una transacción del Admin SDK lanza
 * «Firestore transactions require all reads to be executed before all writes»
 * si se hace un `tx.get` después de un `tx.set/update`.
 */

export type Doc = Record<string, any>;

/** Redondeo a 6 decimales para que 0.1 × 3 no deje 0.30000000000000004. */
export const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;

/** Redondeo a 4 decimales (costos). */
export const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

export const stockKey = (productId: string, warehouseCode: string): string =>
  `${productId}|${warehouseCode}`;

/** Primer almacén no vacío de la cascada. */
export function resolveWarehouse(...candidates: (string | undefined | null)[]): string | undefined {
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim() !== '') return c;
  }
  return undefined;
}

/** Un artículo cuyo stock se mueve: lleva existencias, no es servicio ni combo. */
export function isStockTracked(product: Doc | undefined): boolean {
  if (!product) return false;
  return product['trackStock'] === true
    && product['noStock'] !== true
    && product['type'] !== 'service'
    && product['isCombo'] !== true;
}

export function isCombo(product: Doc | undefined): boolean {
  return !!product && product['isCombo'] === true && Array.isArray(product['comboItems']);
}

export interface ComboItem { productId: string; sku: string; name: string; qty: number; }

/** Componentes válidos de un combo (sin vacíos, sin cantidades ≤ 0, sin sí mismo). */
export function comboItemsOf(comboId: string, combo: Doc): ComboItem[] {
  const raw = Array.isArray(combo['comboItems']) ? combo['comboItems'] as Doc[] : [];
  const out: ComboItem[] = [];
  for (const it of raw) {
    const productId = typeof it?.['productId'] === 'string' ? it['productId'] : '';
    const qty = Number(it?.['qty'] ?? 0);
    if (!productId || productId === comboId || !(qty > 0)) continue;
    out.push({ productId, sku: String(it['sku'] ?? ''), name: String(it['name'] ?? ''), qty });
  }
  return out;
}

// ─── Facturas ────────────────────────────────────────────────────────────────

/**
 * Lo que una factura movió (o moverá) por cada aporte, antes de acumular.
 * Se guarda tal cual en `invoice.stockLines` para que la anulación devuelva
 * exactamente lo mismo aunque la receta del combo cambie después.
 */
export interface StockLine {
  productId: string;
  warehouseCode: string;
  qty: number;
  comboProductId?: string;
}

/** Datos de combo de un aporte, solo para el movimiento (no se guardan en stockLines). */
export interface ComboRef { comboProductId: string; comboSku: string; comboQty: number; }

export interface Contribution extends StockLine { combo?: ComboRef; }

/** Combos de las líneas de la factura: SKU y cantidad total de combos vendidos. */
export function comboInfoFromLines(lines: Doc[]): Map<string, { sku: string; qty: number }> {
  const out = new Map<string, { sku: string; qty: number }>();
  for (const l of lines) {
    const pid = l['productId'];
    if (typeof pid !== 'string' || !pid) continue;
    const qty = Number(l['quantity'] ?? 0);
    const prev = out.get(pid);
    const sku = String(l['productSku'] ?? l['sku'] ?? prev?.sku ?? '');
    out.set(pid, { sku, qty: round6((prev?.qty ?? 0) + (qty > 0 ? qty : 0)) });
  }
  return out;
}

/** IDs de componentes de combos que hay que leer además de los de las líneas. */
export function comboComponentIds(lines: Doc[], products: Map<string, Doc>): string[] {
  const ids = new Set<string>();
  for (const line of lines) {
    const pid = line['productId'];
    if (typeof pid !== 'string' || !pid) continue;
    const p = products.get(pid);
    if (!isCombo(p)) continue;
    for (const it of comboItemsOf(pid, p!)) {
      if (!products.has(it.productId)) ids.add(it.productId);
    }
  }
  return [...ids];
}

export interface ExpandResult {
  contributions: Contribution[];
  /** Avisos para el log (líneas omitidas y por qué). */
  skipped: { productId: string; reason: string; comboProductId?: string }[];
}

/**
 * Convierte las líneas de una factura en aportes de stock (cantidades positivas;
 * el signo lo pone quien llama). Combos: cada componente con
 * `line.quantity × item.qty` en el almacén de la línea, sin recursión.
 *
 * `expandCombos = false` reproduce el comportamiento anterior (el combo se
 * salta): se usa al anular facturas emitidas antes de este cambio, que nunca
 * descontaron a los componentes.
 */
export function expandInvoiceLines(
  lines: Doc[],
  products: Map<string, Doc>,
  opts: { invoiceWarehouse?: string; defaultWarehouse?: string; expandCombos: boolean },
): ExpandResult {
  const contributions: Contribution[] = [];
  const skipped: ExpandResult['skipped'] = [];

  for (const line of lines) {
    const productId = line['productId'];
    if (typeof productId !== 'string' || !productId) continue;

    const product = products.get(productId);
    if (!product) { skipped.push({ productId, reason: 'product_not_found' }); continue; }

    const qty = Number(line['quantity'] ?? 0);
    if (!(qty > 0)) continue;

    const warehouseCode = resolveWarehouse(line['warehouseCode'], opts.invoiceWarehouse, opts.defaultWarehouse);

    // El combo se mira ANTES del filtro por trackStock/noStock (el combo
    // siempre lleva trackStock:false, noStock:true).
    if (isCombo(product)) {
      if (!opts.expandCombos) continue;
      if (!warehouseCode) { skipped.push({ productId, reason: 'warehouse_unresolved' }); continue; }
      const combo: ComboRef = { comboProductId: productId, comboSku: String(product['sku'] ?? ''), comboQty: qty };
      for (const it of comboItemsOf(productId, product)) {
        const comp = products.get(it.productId);
        if (!comp) { skipped.push({ productId: it.productId, reason: 'product_not_found', comboProductId: productId }); continue; }
        if (!isStockTracked(comp)) continue;
        contributions.push({
          productId: it.productId, warehouseCode, qty: round6(qty * it.qty), comboProductId: productId, combo,
        });
      }
      continue;
    }

    if (!isStockTracked(product)) continue;
    if (!warehouseCode) { skipped.push({ productId, reason: 'warehouse_unresolved' }); continue; }
    contributions.push({ productId, warehouseCode, qty: round6(qty) });
  }

  return { contributions, skipped };
}

/** Relee `invoice.stockLines` (lo que de verdad se movió al emitir). */
export function parseStockLines(raw: unknown): Contribution[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: Contribution[] = [];
  for (const r of raw as Doc[]) {
    const productId = r?.['productId'];
    const warehouseCode = r?.['warehouseCode'];
    const qty = Number(r?.['qty'] ?? 0);
    if (typeof productId !== 'string' || !productId || typeof warehouseCode !== 'string' || !warehouseCode || !(qty > 0)) continue;
    const c: Contribution = { productId, warehouseCode, qty };
    if (typeof r['comboProductId'] === 'string' && r['comboProductId']) c.comboProductId = r['comboProductId'];
    out.push(c);
  }
  return out;
}

/** Para guardar en la factura: sin el objeto `combo` (solo trazabilidad del movimiento). */
export function toStockLines(contribs: Contribution[]): StockLine[] {
  return contribs.map(c => {
    const s: StockLine = { productId: c.productId, warehouseCode: c.warehouseCode, qty: c.qty };
    if (c.comboProductId) s.comboProductId = c.comboProductId;
    return s;
  });
}

export interface AggregatedKey {
  key: string;
  productId: string;
  warehouseCode: string;
  qty: number;
  /** Combos que aportaron a esta clave (uno por combo, sumado). */
  combos: ComboRef[];
  /** Si además hubo una línea directa del mismo artículo y almacén. */
  hasDirect: boolean;
}

/** Acumula los aportes por `${productId}|${warehouseCode}`, en orden de aparición. */
export function aggregateByKey(
  contribs: Contribution[],
  comboInfo: Map<string, { sku: string; qty: number }> = new Map(),
): AggregatedKey[] {
  const byKey = new Map<string, AggregatedKey>();
  for (const c of contribs) {
    const key = stockKey(c.productId, c.warehouseCode);
    let agg = byKey.get(key);
    if (!agg) {
      agg = { key, productId: c.productId, warehouseCode: c.warehouseCode, qty: 0, combos: [], hasDirect: false };
      byKey.set(key, agg);
    }
    agg.qty = round6(agg.qty + c.qty);
    const comboId = c.combo?.comboProductId ?? c.comboProductId;
    if (!comboId) { agg.hasDirect = true; continue; }
    const prev = agg.combos.find(x => x.comboProductId === comboId);
    if (c.combo) {
      // Expansión en vivo: cada línea del combo trae su cantidad de combos.
      if (prev) prev.comboQty = round6(prev.comboQty + c.combo.comboQty);
      else agg.combos.push({ ...c.combo });
    } else if (!prev) {
      // Releído de stockLines: el total de combos sale de las líneas de la factura.
      const info = comboInfo.get(comboId);
      agg.combos.push({ comboProductId: comboId, comboSku: info?.sku ?? '', comboQty: info?.qty ?? 0 });
    }
  }
  return [...byKey.values()];
}

/**
 * Campos de trazabilidad del movimiento. Con un solo combo: `comboProductId`,
 * `comboSku`, `comboQty`. Si la misma clave recibe de varios combos (o de un
 * combo y de una línea directa) se añade `comboSources` con el detalle.
 */
export function comboMovementFields(agg: AggregatedKey): Doc {
  if (agg.combos.length === 0) return {};
  const fields: Doc = {};
  if (agg.combos.length === 1) {
    const c = agg.combos[0];
    fields['comboProductId'] = c.comboProductId;
    fields['comboSku'] = c.comboSku;
    if (c.comboQty > 0) fields['comboQty'] = c.comboQty;
  }
  if (agg.combos.length > 1 || agg.hasDirect) {
    fields['comboSources'] = agg.combos.map(c => ({ ...c }));
  }
  return fields;
}

// ─── Compras: unidades de compra ─────────────────────────────────────────────

/**
 * Unidades de venta por unidad de compra para una línea de compra.
 *
 * Hoy ni Conectate ni la web marcan la unidad en la línea (solo `qty` y
 * `unitCost`), y la línea se piensa en unidades de compra (la del proveedor:
 * lo que dice su factura/XML). Por eso, por defecto, se aplica el factor del
 * artículo. Para no aplicarlo dos veces, se respeta lo que la línea declare:
 *   · `line.qtyInSaleUnits === true`              → 1 (ya viene en unidades de venta)
 *   · `line.purchaseUnitFactor` numérico           → ese (foto del factor al registrar)
 *   · `line.unitCode` = unidad de venta del artículo (y ≠ la de compra) → 1
 *   · si no, `product.purchaseUnitFactor` (≥ 1; ausente o < 1 = 1).
 */
export function resolvePurchaseFactor(line: Doc, product: Doc): number {
  if (line['qtyInSaleUnits'] === true) return 1;
  const lineFactor = line['purchaseUnitFactor'];
  if (typeof lineFactor === 'number' && Number.isFinite(lineFactor)) return lineFactor > 1 ? lineFactor : 1;
  const unit = typeof line['unitCode'] === 'string' ? line['unitCode'] : '';
  const saleUnit = typeof product['saleUnitCode'] === 'string' ? product['saleUnitCode'] : '';
  const purchaseUnit = typeof product['purchaseUnitCode'] === 'string' ? product['purchaseUnitCode'] : '';
  if (unit && unit === saleUnit && unit !== purchaseUnit) return 1;
  const f = Number(product['purchaseUnitFactor'] ?? 1);
  return Number.isFinite(f) && f > 1 ? f : 1;
}

export interface ConvertedPurchaseLine {
  /** Cantidad que entra al stock, en unidades de venta. */
  qty: number;
  /** Costo por unidad de venta. */
  unitCost: number;
  factor: number;
  /** Cantidad original de la línea (unidades de compra), solo si factor > 1. */
  purchaseQty?: number;
}

export function convertPurchaseLine(lineQty: number, lineUnitCost: number, factor: number): ConvertedPurchaseLine {
  if (!(factor > 1)) return { qty: lineQty, unitCost: lineUnitCost, factor: 1 };
  return {
    qty: round6(lineQty * factor),
    unitCost: round4(lineUnitCost / factor),
    factor,
    purchaseQty: lineQty,
  };
}

/** Promedio ponderado, redondeado a 4 decimales. Sin costo, se queda el actual. */
export function weightedAverageCost(currentQty: number, currentAvg: number, inQty: number, inUnitCost: number): number {
  const total = currentQty + inQty;
  if (!(inUnitCost > 0) || !(total > 0)) return currentAvg;
  return round4((currentQty * currentAvg + inQty * inUnitCost) / total);
}
