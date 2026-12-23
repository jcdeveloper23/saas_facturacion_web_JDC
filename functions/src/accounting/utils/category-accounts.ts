/**
 * category-accounts.ts — la cuenta de cada artículo en un asiento (2026-12-23).
 *
 * Inventario › Categorías guarda en `families/{id}.accounts` seis cuentas del
 * plan: mercadería, venta y costo, cada una para artículos con IVA (> 0,
 * «Taxed») y con IVA 0% («Zero»). Para un artículo en un asiento la cuenta sale
 * en cascada:
 *
 *   1. la cuenta propia del artículo, si la tiene (solo existe para inventario:
 *      `purchaseAccountCode`, la «cuenta contable compras» de la web, que la
 *      compra ya usa como cuenta de inventario del artículo);
 *   2. la de su categoría, según el IVA de la línea;
 *   3. la de la configuración contable de la empresa (lo de siempre).
 *
 * Un código que no existe en el plan, está inactivo o es agrupador se salta y
 * se baja al nivel siguiente; queda en `warnings` (el asiento lo guarda en
 * `accountWarnings`). Sin categorías con cuentas ni artículos con cuenta
 * propia, el resultado es exactamente el de antes.
 *
 * Aquí no hay Firestore: lo lee `category-accounts-loader.ts`.
 */

export interface AccountRef { code: string; name: string; }

export type AccountRole = 'inventory' | 'sales' | 'cost';

export interface FamilyAccounts {
  inventoryTaxed?: string;
  inventoryZero?: string;
  salesTaxed?: string;
  salesZero?: string;
  costTaxed?: string;
  costZero?: string;
}

export interface FamilyForAccounts { name?: string; accounts?: FamilyAccounts; }

export interface ProductForAccounts {
  familyId?: string;
  purchaseAccountCode?: string;
  taxRate?: number;
  taxRateCode?: string;
}

export interface CategoryDefaults {
  inventory: AccountRef;
  cogs: AccountRef;
  sales15: AccountRef;
  sales0: AccountRef;
  salesExempt: AccountRef;
}

export type AccountSource = 'product' | 'family' | 'default';

export interface ResolvedAccount { account: AccountRef; source: AccountSource; }

/** La clave de `families.accounts` para un papel y un IVA. */
export function familyAccountKey(role: AccountRole, vatPct: number): keyof FamilyAccounts {
  const suffix = vatPct > 0 ? 'Taxed' : 'Zero';
  return `${role}${suffix}` as keyof FamilyAccounts;
}

/** La cuenta de la empresa para un papel (la de antes de las categorías). */
export function defaultAccount(role: AccountRole, vatPct: number, d: CategoryDefaults): AccountRef {
  if (role === 'inventory') return d.inventory;
  if (role === 'cost') return d.cogs;
  if (vatPct > 0) return d.sales15;
  if (vatPct === 0) return d.sales0;
  return d.salesExempt;
}

/**
 * El IVA del artículo cuando la línea no lo trae (documentos de stock):
 * `taxRate`; si falta, `VAT0` → 0; si tampoco, con IVA (el valor por defecto
 * de los artículos nuevos es 15).
 */
export function productVatPct(p: ProductForAccounts | undefined): number {
  const rate = Number(p?.taxRate);
  if (p && typeof p.taxRate === 'number' && Number.isFinite(rate)) return rate;
  if (String(p?.taxRateCode ?? '').toUpperCase() === 'VAT0') return 0;
  return 15;
}

const clean = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Los códigos que habría que validar contra el plan (propios y de categoría). */
export function candidateCodes(
  products: Map<string, ProductForAccounts>,
  families: Map<string, FamilyForAccounts>,
): string[] {
  const out = new Set<string>();
  for (const p of products.values()) {
    const c = clean(p.purchaseAccountCode);
    if (c) out.add(c);
  }
  for (const f of families.values()) {
    for (const v of Object.values(f.accounts ?? {})) {
      const c = clean(v);
      if (c) out.add(c);
    }
  }
  return [...out];
}

export class CategoryAccountResolver {
  private readonly warningSet = new Set<string>();

  /**
   * @param chart los códigos válidos (existen, activos, de movimiento) → nombre.
   *   Solo hace falta que traiga los de `candidateCodes`.
   */
  constructor(
    private readonly products: Map<string, ProductForAccounts>,
    private readonly families: Map<string, FamilyForAccounts>,
    private readonly chart: Map<string, string>,
    private readonly defaults: CategoryDefaults,
  ) {}

  get warnings(): string[] { return [...this.warningSet]; }

  product(productId: string | null | undefined): ProductForAccounts | undefined {
    return productId ? this.products.get(String(productId)) : undefined;
  }

  /** La cuenta de [role] para el artículo [productId] en una línea con [vatPct]. */
  resolve(role: AccountRole, productId: string | null | undefined, vatPct: number): ResolvedAccount {
    const fallback = defaultAccount(role, vatPct, this.defaults);
    // Las ventas exentas (vatPct < 0) no tienen cuenta de categoría.
    if (role === 'sales' && vatPct < 0) return { account: fallback, source: 'default' };
    const p = this.product(productId);
    if (!p) return { account: fallback, source: 'default' };

    if (role === 'inventory') {
      const own = clean(p.purchaseAccountCode);
      if (own) {
        const name = this.chart.get(own);
        if (name !== undefined) return { account: { code: own, name }, source: 'product' };
        this.warningSet.add(`Cuenta del artículo ${productId} (${own}) inexistente, inactiva o agrupadora: se usó la siguiente.`);
      }
    }

    const familyId = clean(p.familyId);
    const family = familyId ? this.families.get(familyId) : undefined;
    if (family) {
      const key = familyAccountKey(role, vatPct);
      const code = clean(family.accounts?.[key]);
      if (code) {
        const name = this.chart.get(code);
        if (name !== undefined) return { account: { code, name }, source: 'family' };
        this.warningSet.add(`Cuenta ${key} de la categoría ${family.name ?? familyId} (${code}) inexistente, inactiva o agrupadora: se usó la de la empresa.`);
      }
    }
    return { account: fallback, source: 'default' };
  }
}

/**
 * Reparte `total` (en dólares) entre los pesos, al centavo y sin perder ni
 * sumar un centavo (resto mayor). Si todos los pesos son cero, no reparte.
 * (La misma que usa el asiento de compra para el IVA sin crédito.)
 */
export function prorate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0);
  if (!(sum > 0)) return weights.map(() => 0);
  const cents = Math.round(total * 100);
  const raw = weights.map((w) => (cents * w) / sum);
  const out = raw.map(Math.floor);
  let resto = cents - out.reduce((s, n) => s + n, 0);
  const orden = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; resto > 0 && k < orden.length; k++, resto--) out[orden[k][1]] += 1;
  return out.map((n) => n / 100);
}

export interface SalesLineLike { productId?: string | null; vatPct: number; base: number; }

/**
 * La base de una tarifa de IVA (`vatSummary`), repartida entre las cuentas de
 * venta de sus líneas según el peso de cada una. Si todas van a la misma
 * cuenta —el caso de siempre— sale una sola parte con la base entera.
 */
export function splitSalesBase(
  vatPct: number,
  taxableBase: number,
  lines: SalesLineLike[],
  resolver: CategoryAccountResolver,
): { account: AccountRef; amount: number }[] {
  const groups = new Map<string, { account: AccountRef; weight: number }>();
  for (const l of lines) {
    if (Number(l.vatPct) !== vatPct || !(l.base > 0)) continue;
    const { account } = resolver.resolve('sales', l.productId, vatPct);
    const g = groups.get(account.code);
    if (g) g.weight += l.base;
    else groups.set(account.code, { account, weight: l.base });
  }
  const list = [...groups.values()];
  if (list.length === 0) {
    return [{ account: resolver.resolve('sales', null, vatPct).account, amount: taxableBase }];
  }
  if (list.length === 1) return [{ account: list[0].account, amount: taxableBase }];
  const parts = prorate(taxableBase, list.map((g) => g.weight));
  return list.map((g, i) => ({ account: g.account, amount: parts[i] })).filter((p) => p.amount !== 0);
}
