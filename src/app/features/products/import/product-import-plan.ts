import { SheetRow } from '../../stock/shared/sheet-io';
import { ProductUnit, SUGGESTED_UNITS } from '../../stock/units/units.service';
import { TaxRate, Warehouse } from '../../settings/models/settings.interfaces';
import { baseCost, pricesPayload } from '../models/price-list';
import { Family, Product } from '../models/product.interface';
import {
  DEFAULT_VAT_RATE, PRODUCT_VAT_RATES, fmtQty, parseCellNumber, parseFlag, parseProductType, parseVatCell, round6,
  taxRateFor,
} from './product-import-parse';
import { existingProductPrices, newProductPrices } from './product-import-prices';

export interface ProductImportContext {
  products: Product[];
  families: Family[];
  units: ProductUnit[];
  warehouses: Warehouse[];
  taxRates: TaxRate[];
}

export interface ProductImportOptions {
  /** Los precios del archivo llevan el IVA dentro. */
  pricesIncludeVat: boolean;
  /** Actualizar los artículos que ya existen (si no, se omiten). */
  updateExisting: boolean;
}

export type ProductImportStatus = 'new' | 'update' | 'skip' | 'error';

export interface ProductImportRow {
  number: number;
  code: string;
  name: string;
  category: string;
  price: number | null;
  stock: number;
  status: ProductImportStatus;
  errors: string[];
  warnings: string[];
  /** Campos del artículo: completos si es nuevo; solo lo que trae la fila si se actualiza. */
  data?: Record<string, any>;
  existingId?: string;
  /** Existencia inicial (solo nuevos) y su bodega. */
  initialStock: number;
  warehouse?: { code: string; name: string };
  /** Unidades estándar que usa la fila y la empresa aún no tiene: se crean antes de los artículos. */
  newUnits?: ProductUnit[];
}

/** Las unidades que creará la importación, sin repetir. */
export function unitsToCreate(rows: ProductImportRow[]): ProductUnit[] {
  const writable = rows.filter(r => r.status === 'new' || r.status === 'update');
  return [...new Map(writable.flatMap(r => r.newUnits ?? []).map(u => [u.code, u])).values()];
}

const LEGACY_FLAGS = ['isSold', 'isPurchased', 'isPublic', 'isBlocked', 'isActive'] as const;
const NO_STOCK_CHANGE = 'Para cambiar el stock usa Ingreso de inventario o Toma física.';

/** Decide qué se hará con cada fila. No escribe nada. */
export function planProductImport(rows: SheetRow[], ctx: ProductImportContext, opt: ProductImportOptions): ProductImportRow[] {
  const bySku = new Map(ctx.products.map(p => [String(p.sku ?? '').trim().toUpperCase(), p]));
  const famByCode = new Map(ctx.families.map(f => [String(f.code ?? '').trim().toUpperCase(), f]));
  const famByName = new Map(ctx.families.map(f => [String(f.name ?? '').trim().toLowerCase(), f]));
  const units = new Map(ctx.units.map(u => [u.code.toUpperCase(), u]));
  const whs = new Map(ctx.warehouses.map(w => [String(w.code ?? '').trim().toUpperCase(), w]));
  const mainWh = ctx.warehouses.find(w => w.isMain) ?? ctx.warehouses[0];
  const seen = new Map<string, number>();

  return rows.map(r => {
    const v = (k: string) => String(r.values[k] ?? '').trim();
    const code = v('code').toUpperCase();
    const errors: string[] = [];
    const warnings: string[] = [];
    const out: ProductImportRow = {
      number: r.number, code, name: v('name').replace(/\s+/g, ' '), category: v('category'),
      price: null, stock: 0, status: 'error', errors, warnings, initialStock: 0,
    };
    const num = (k: string, label: string): number | null => {
      const n = parseCellNumber(v(k));
      if (n != null && isNaN(n)) { errors.push(`${label} «${v(k)}» no es un número.`); return null; }
      if (n != null && n < 0) { errors.push(`${label} no puede ser negativo.`); return null; }
      return n;
    };

    if (!code) { errors.push('Falta el código.'); return out; }
    if (code.length > 18) errors.push('El código no puede pasar de 18 caracteres.');
    const before = seen.get(code);
    if (before) { errors.push(`Código repetido en el archivo (fila ${before}).`); return out; }
    seen.set(code, r.number);

    const existing = bySku.get(code);
    if (existing?.isCombo) { errors.push('Es un combo: impórtalo en Inventario › Combos.'); return out; }
    if (existing && !opt.updateExisting) {
      out.status = 'skip';
      warnings.push('Ya existe: se omite.');
      out.name ||= existing.name;
      return out;
    }
    if (!existing && !out.name) errors.push('Falta el nombre (obligatorio en un artículo nuevo).');

    // Tipo, categoría, IVA
    const type = parseProductType(v('type'));
    let family: Family | undefined;
    if (out.category) {
      family = famByCode.get(out.category.toUpperCase()) ?? famByName.get(out.category.toLowerCase());
      if (!family) errors.push(`No existe la categoría «${out.category}».`);
    }
    const finalType = type ?? existing?.type ?? family?.productType ?? 'product';

    const vatCell = parseVatCell(v('iva'), ctx.taxRates);
    if (vatCell != null && (isNaN(vatCell) || !PRODUCT_VAT_RATES.includes(vatCell))) {
      errors.push(`No se entiende el IVA «${v('iva')}» (debe ser 0, 5 o 15 %).`);
    }
    const rate = vatCell ?? existing?.taxRate ?? DEFAULT_VAT_RATE;
    if (vatCell == null && !existing) warnings.push(`Sin IVA: va con el ${DEFAULT_VAT_RATE} %.`);

    // Números
    const cost = num('cost', 'El costo');
    const rawPrices = ['p1', 'p2', 'p3', 'p4'].map((k, i) => num(k, `El precio P${i + 1}`));
    const discounts = ['d1', 'd2', 'd3', 'd4'].map((k, i) => {
      const d = num(k, `El desc. máx. P${i + 1}`);
      if (d != null && d > 100) { errors.push(`El desc. máx. P${i + 1} va de 0 a 100 %.`); return null; }
      return d;
    });
    const min = num('min', 'El stock mínimo');
    const max = num('max', 'El stock máximo');
    const factor = num('factor', 'El factor');
    const stock = parseCellNumber(v('stock'));
    if (stock != null && isNaN(stock)) errors.push(`La existencia «${v('stock')}» no es un número.`);

    // Unidades
    const saleCode = v('saleUnit').toUpperCase();
    const purchCode = v('purchaseUnit').toUpperCase();
    // Una unidad estándar (UND, CAJA…) que falta se crea al importar; otro
    // código desconocido puede ser una errata y rechaza la fila.
    const newUnits: ProductUnit[] = [];
    const findUnit = (c: string): ProductUnit | undefined => {
      if (!c) return undefined;
      const found = units.get(c);
      if (found?.isActive) return found;
      const standard = found ? undefined : SUGGESTED_UNITS.find(u => u.code === c);
      if (standard) {
        if (!newUnits.includes(standard)) newUnits.push(standard);
        return standard;
      }
      const error = found
        ? `La unidad «${c}» está inactiva: actívala en Inventario › Unidades.`
        : `No existe la unidad «${c}»: créala en Inventario › Unidades.`;
      // La de venta y la de compra suelen ser la misma: se avisa una vez.
      if (!errors.includes(error)) errors.push(error);
      return undefined;
    };
    const saleUnit = findUnit(saleCode);
    const purchUnit = findUnit(purchCode);
    if (factor != null && factor < 1) errors.push('El factor no puede ser menor que 1.');
    if (saleCode || purchCode || factor != null) {
      const s = saleCode || existing?.saleUnitCode || '';
      const p = purchCode || existing?.purchaseUnitCode || '';
      const f = factor ?? existing?.purchaseUnitFactor ?? 1;
      if (s && p && s !== p && f <= 1) errors.push('El factor debe ser mayor que 1 si la unidad de compra es distinta de la de venta.');
    }

    // Precios (sin IVA)
    const prices = rawPrices.map(p => (p == null ? null : opt.pricesIncludeVat ? round6(p / (1 + rate / 100)) : p));
    const costForMargin = existing ? baseCost(existing.averageCost ?? 0, cost ?? existing.costPrice ?? 0) : (cost ?? 0);
    const pricePlan = existing
      ? existingProductPrices(existing, { prices, discounts, cost: costForMargin }, cost != null)
      : newProductPrices({ prices, discounts, cost: costForMargin, familyMargins: family?.marginPcts });
    if (pricePlan.error) errors.push(pricePlan.error);
    if (pricePlan.warning) warnings.push(pricePlan.warning);
    out.price = pricePlan.tiers ? pricePlan.tiers[0].price : null;

    // Bodega y existencia inicial
    const whCode = v('warehouse').toUpperCase();
    const wh = whCode ? whs.get(whCode) : mainWh;
    if (whCode && !wh) errors.push(`No existe la bodega «${whCode}».`);
    out.stock = stock != null && !isNaN(stock) ? stock : 0;
    if (out.stock !== 0) {
      if (existing) warnings.push(`Existencia ignorada (${fmtQty(out.stock)}). ${NO_STOCK_CHANGE}`);
      else if (finalType === 'service') warnings.push(`Es un servicio: no lleva existencias (${fmtQty(out.stock)}).`);
      else if (out.stock < 0) warnings.push(`Existencia negativa (${fmtQty(out.stock)}): no se carga.`);
      else if (!wh) warnings.push('No hay bodegas: la existencia no se carga.');
      else { out.initialStock = out.stock; out.warehouse = { code: wh.code, name: wh.name }; }
    }

    if (errors.length) return out;

    // Campos a escribir: lo que trae la fila (en un nuevo, además, los valores por defecto).
    const d: Record<string, any> = {};
    if (out.name) d['name'] = out.name;
    if (type || !existing) { d['type'] = finalType; d['noStock'] = finalType === 'service'; }
    if (family) Object.assign(d, { familyId: family.id, familyCode: family.code, familyName: family.name });
    if (v('barcode')) d['barcode'] = v('barcode');
    if (vatCell != null || !existing) {
      const t = taxRateFor(rate, ctx.taxRates);
      Object.assign(d, { taxRateCode: t.code, taxRateName: t.name, taxRate: rate });
    }
    if (cost != null) d['costPrice'] = cost;
    if (pricePlan.tiers) Object.assign(d, pricesPayload(pricePlan.tiers));
    if (saleUnit) Object.assign(d, { saleUnitCode: saleUnit.code, saleUnitName: saleUnit.name });
    if (purchUnit) Object.assign(d, { purchaseUnitCode: purchUnit.code, purchaseUnitName: purchUnit.name });
    if (factor != null) d['purchaseUnitFactor'] = factor;
    if (min != null) d['stockMin'] = min;
    if (max != null) d['stockMax'] = max;
    if (v('shortName')) d['shortName'] = v('shortName');
    if (v('notes')) d['notes'] = v('notes');
    const track = parseFlag(v('trackStock'));
    if (track != null) d['trackStock'] = track && finalType !== 'service';
    for (const k of LEGACY_FLAGS) {
      const f = parseFlag(v(k));
      if (f != null) d[k] = f;
    }

    if (existing) {
      out.status = 'update';
      out.existingId = existing.id;
      out.name ||= existing.name;
      if (Object.keys(d).length === 0) { out.status = 'skip'; warnings.push('La fila no trae cambios.'); }
    } else {
      out.status = 'new';
      Object.assign(d, {
        sku: code,
        isSold: d['isSold'] ?? true, isPurchased: d['isPurchased'] ?? true,
        isPublic: d['isPublic'] ?? false, isBlocked: d['isBlocked'] ?? false, isActive: d['isActive'] ?? true,
        costPrice: cost ?? 0, averageCost: cost ?? 0,
        trackStock: d['trackStock'] ?? finalType !== 'service',
        stockMin: min ?? 0, stockMax: max ?? 0,
        stockQty: out.initialStock, stockReserved: 0, stockAvailable: out.initialStock,
        hasVariants: false, traceable: false,
      });
    }
    out.data = d;
    if (newUnits.length) out.newUnits = newUnits;
    return out;
  });
}
