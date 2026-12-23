import { FamilyAccounts } from '../../products/models/product.interface';

/**
 * Una categoría de artículos: la `Family` (`companies/{cid}/families`).
 * Réplica de Conectate (`inventory/categories/product_family.dart`): mismos
 * campos y mismo `toMap` (null al vaciar la madre o el producto del POS).
 *
 * Desde el 2026-12-23 (como Migo) lleva el tipo por defecto de sus artículos,
 * el % de ganancia de las 4 listas, la comisión, el producto simple por
 * defecto del POS y sus seis cuentas contables. Todo opcional.
 */
export type CategoryProductType = 'product' | 'service';
export type FamilyAccountKey = keyof FamilyAccounts;

export interface Category {
  id: string;
  code: string;
  name: string;
  parentId: string;
  parentCode: string;
  isActive: boolean;
  productType: CategoryProductType;
  marginPcts: number[];
  commissionPct: number;
  posDefaultProductId: string;
  posDefaultProductName: string;
  accounts: FamilyAccounts;
}

export interface CategoryNode { cat: Category; depth: number; }

/** Un hueco de cuenta: clave en Firestore, etiqueta, grupo y dígito con que empiezan las cuentas ofrecidas. */
export interface FamilyAccountSlot { key: FamilyAccountKey; label: string; group: string; prefix: string; }

export const FAMILY_ACCOUNT_SLOTS: FamilyAccountSlot[] = [
  { key: 'inventoryTaxed', label: 'Mercadería gravada', group: 'Mercadería (inventario)', prefix: '1' },
  { key: 'inventoryZero', label: 'Mercadería 0%', group: 'Mercadería (inventario)', prefix: '1' },
  { key: 'salesTaxed', label: 'Venta gravada', group: 'Venta', prefix: '4' },
  { key: 'salesZero', label: 'Venta 0%', group: 'Venta', prefix: '4' },
  { key: 'costTaxed', label: 'Costo gravado', group: 'Costo de venta', prefix: '5' },
  { key: 'costZero', label: 'Costo 0%', group: 'Costo de venta', prefix: '5' },
];

export function emptyCategory(): Category {
  return {
    id: '', code: '', name: '', parentId: '', parentCode: '', isActive: true,
    productType: 'product', marginPcts: [0, 0, 0, 0], commissionPct: 0,
    posDefaultProductId: '', posDefaultProductName: '', accounts: {},
  };
}

function toNum(v: unknown): number {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  const n = parseFloat(String(v ?? '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

function accountsFrom(raw: unknown): FamilyAccounts {
  const out: FamilyAccounts = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const s of FAMILY_ACCOUNT_SLOTS) {
    const v = String((raw as any)[s.key] ?? '').trim();
    if (v) out[s.key] = v;
  }
  return out;
}

export function categoryFrom(id: string, m: any): Category {
  const margins = [0, 0, 0, 0];
  if (Array.isArray(m?.marginPcts)) for (let i = 0; i < 4 && i < m.marginPcts.length; i++) margins[i] = toNum(m.marginPcts[i]);
  return {
    id,
    code: String(m?.code ?? '').trim(),
    name: String(m?.name ?? '').trim(),
    parentId: String(m?.parentId ?? '').trim(),
    parentCode: String(m?.parentCode ?? '').trim(),
    isActive: m?.isActive !== false,
    productType: m?.productType === 'service' ? 'service' : 'product',
    marginPcts: margins,
    commissionPct: toNum(m?.commissionPct),
    posDefaultProductId: String(m?.posDefaultProductId ?? '').trim(),
    posDefaultProductName: String(m?.posDefaultProductName ?? '').trim(),
    accounts: accountsFrom(m?.accounts),
  };
}

/** Lo que escribe Conectate (`ProductFamily.toMap`). `accountingCode` e `imageUrl` no se tocan. */
export function categoryFields(c: Category): Record<string, unknown> {
  const accounts: Record<string, string> = {};
  for (const s of FAMILY_ACCOUNT_SLOTS) {
    const v = String(c.accounts?.[s.key] ?? '').trim();
    if (v) accounts[s.key] = v;
  }
  return {
    code: c.code.trim().toUpperCase(),
    name: c.name.trim(),
    parentId: c.parentId || null,
    parentCode: c.parentId ? c.parentCode : null,
    isActive: c.isActive,
    productType: c.productType,
    marginPcts: [0, 1, 2, 3].map(i => toNum(c.marginPcts?.[i])),
    commissionPct: toNum(c.commissionPct),
    posDefaultProductId: c.posDefaultProductId || null,
    posDefaultProductName: c.posDefaultProductId ? c.posDefaultProductName : null,
    accounts,
  };
}

export function categoryProblem(c: Category): string | null {
  const code = c.code.trim();
  if (!code) return 'La categoría necesita un código.';
  if (code.length > 8) return 'El código no puede pasar de 8 caracteres.';
  if (!c.name.trim()) return 'La categoría necesita un nombre.';
  if (c.parentId && c.parentId === c.id) return 'Una categoría no puede ser su propia madre.';
  for (const m of c.marginPcts) if (m < 0 || m > 1000) return 'Cada % de ganancia va de 0 a 1000.';
  if (c.commissionPct < 0 || c.commissionPct > 100) return 'La comisión va de 0 a 100 %.';
  return null;
}

/** Madres primero, hijas debajo, por nombre; las huérfanas al final como raíces. */
export function categoryTree(all: Category[]): CategoryNode[] {
  const out: CategoryNode[] = [];
  const seen = new Set<string>();
  const byName = (a: Category, b: Category) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'es');
  const add = (c: Category, depth: number) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    out.push({ cat: c, depth });
    all.filter(x => x.parentId === c.id).sort(byName).forEach(ch => add(ch, depth + 1));
  };
  all.filter(x => !x.parentId).sort(byName).forEach(c => add(c, 0));
  [...all].sort(byName).forEach(c => add(c, 0));
  return out;
}

/** [id] y todas sus descendientes (para no elegir una hija como madre). */
export function descendants(id: string, all: Category[]): Set<string> {
  const out = new Set([id]);
  let added = true;
  while (added) {
    added = false;
    for (const c of all) {
      if (c.parentId && out.has(c.parentId) && !out.has(c.id)) { out.add(c.id); added = true; }
    }
  }
  return out;
}

/** «Servicio», «SERV», «S» → servicio; lo demás, artículo (`parseProductType`). */
export function parseProductType(text: string): CategoryProductType {
  const t = String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  return t.startsWith('serv') || t === 's' ? 'service' : 'product';
}
