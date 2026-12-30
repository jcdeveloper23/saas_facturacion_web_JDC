import * as admin from 'firebase-admin';
import { FIXED_CODES, MAPPING_LABELS, effectiveMapping } from './accounting-setup';
import { TRANSIT_ACCOUNT_NAME } from './generate-journal-entry-from-stock-document';
import { CUSTOMER_CREDIT_ACCOUNT, RECEIVED_RETENTION_FALLBACKS } from './utils/received-retention';
import { DEFAULT_PAYROLL_ACCOUNTS, PAYROLL_ACCOUNT_LABELS } from '../payroll/payroll-entry';
import { hasPayrollModule } from '../payroll/payroll-auth';

/**
 * account-usage.ts — dónde está puesta una cuenta del plan (2026-12-24).
 *
 * Pedido del usuario: al inactivar una cuenta, avisar dónde sigue elegida; y
 * poder eliminarla cuando ya no se usa en nada. Las dos callables
 * (`account-callables.ts`) preguntan aquí, para que el aviso y el borrado
 * nunca digan cosas distintas.
 *
 * SI SE AÑADE UN CAMPO NUEVO QUE GUARDE UNA CUENTA DEL PLAN, HAY QUE AÑADIRLO
 * AQUÍ: si no, se podría eliminar una cuenta que todavía se usa.
 */

/** Un lugar donde está la cuenta. `area` la traduce Conectate a su menú. */
export interface AccountUse {
  area: AccountUseArea;
  /** Los primeros nombres, para enseñarlos. */
  items: string[];
  /** Cuántos hay en total (los de `items` y el resto). */
  count: number;
}

export type AccountUseArea =
  | 'system' | 'mapping' | 'payrollAccounts' | 'payrollGroups' | 'payrollLoans' | 'payrollNovelties'
  | 'bankAccounts' | 'pettyCash' | 'pettyCashExpenses' | 'products' | 'categories' | 'suppliers'
  | 'purchases' | 'stockDocuments' | 'fixedAssets' | 'budgets';

/** Cuántos nombres se devuelven por lugar. */
export const MAX_ITEMS = 5;

type Data = Record<string, any>;
type Docs = admin.firestore.QueryDocumentSnapshot[];

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Las cuentas que los asientos automáticos usan fijas en el código. */
export function systemUses(code: string, name: string): string[] {
  const out: string[] = [];
  if (FIXED_CODES[code]) out.push(FIXED_CODES[code]);
  if (code === CUSTOMER_CREDIT_ACCOUNT.code) out.push('Saldo a favor de clientes');
  for (const f of Object.values(RECEIVED_RETENTION_FALLBACKS)) {
    if (f.code === code) out.push(`Retenciones recibidas (${f.name})`);
  }
  if (name === TRANSIT_ACCOUNT_NAME) out.push('Movimientos de inventario sin contrapartida');
  return out;
}

/** Los conceptos de la configuración contable que van a la cuenta (guardada o por defecto). */
export function mappingUses(code: string, saved: Data | undefined): string[] {
  return Object.entries(effectiveMapping(saved)).filter(([, c]) => c === code).map(([k]) => MAPPING_LABELS[k] ?? k);
}

/** Los conceptos de un mapa clave → código de nómina que van a la cuenta. */
export function payrollMapUses(code: string, accounts: Data | undefined): string[] {
  return Object.entries(accounts ?? {}).filter(([, c]) => text(c) === code)
    .map(([k]) => (PAYROLL_ACCOUNT_LABELS as Record<string, string>)[k] ?? k);
}

/** Las cuentas de nómina de la empresa: las sugeridas y, encima, las guardadas. */
export function effectivePayroll(saved: Data | undefined): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULT_PAYROLL_ACCOUNTS };
  for (const [k, v] of Object.entries(saved ?? {})) if (text(v)) out[k] = text(v);
  return out;
}

export function linesUse(code: string, lines: unknown, field: string): boolean {
  return Array.isArray(lines) && lines.some((l) => text(l?.[field]) === code);
}

const use = (area: AccountUseArea, names: string[]): AccountUse[] =>
  names.length ? [{ area, items: names.slice(0, MAX_ITEMS), count: names.length }] : [];

/** Todos los lugares donde está puesta la cuenta. Vacío: no se usa en ninguno. */
export async function findAccountUses(
  company: admin.firestore.DocumentReference, code: string, name: string,
): Promise<AccountUse[]> {
  const col = (c: string) => company.collection(c);
  const docs = async (q: admin.firestore.Query): Promise<Docs> => (await q.get()).docs;
  const byCode = (c: string, field: string) => docs(col(c).where(field, '==', code));

  const [
    companySnap, settings, groups, loans, novelties, banks, funds, expenses, products, families,
    suppliers, openPurchases, failedPurchases, stockDocs, assets, depreciations, assetExpenses, budgets,
  ] = await Promise.all([
    company.get(),
    col('settings').doc('accounting').get(),
    docs(col('payrollGroups')),
    byCode('payrollLoans', 'accountCode'),
    byCode('payrollNovelties', 'accountCode'),
    byCode('bank_accounts', 'linkedGlCode'),
    byCode('petty_cash_funds', 'linkedGlCode'),
    byCode('petty_cash_movements', 'expenseAccountCode'),
    byCode('products', 'purchaseAccountCode'),
    docs(col('families')),
    byCode('personas', 'supplierExpenseAccount.code'),
    // Las compras contabilizadas ya cuentan como movimiento; aquí, las que
    // todavía van a generar su asiento.
    docs(col('purchases').where('status', 'in', ['draft', 'sent'])),
    docs(col('purchases').where('accountingError', '>', '')),
    byCode('stock-documents', 'accountCode'),
    byCode('fixed_assets', 'assetAccountCode'),
    byCode('fixed_assets', 'accDepreciationAccountCode'),
    byCode('fixed_assets', 'expenseAccountCode'),
    docs(col('budgets')),
  ]);

  // Una novedad de un mes ya aprobado no vuelve a generar asiento.
  const periods = [...new Set(novelties.map((d) => text(d.get('period'))).filter((p) => p && !p.includes('/')))];
  const approved = new Set<string>();
  await Promise.all(periods.map(async (p) => {
    if ((await col('payrollPeriods').doc(p).get()).get('status') === 'approved') approved.add(p);
  }));

  const unique = (...lists: Docs[]): Docs => [...new Map(lists.flat().map((d) => [d.id, d])).values()];
  const names = (list: Docs, ...fields: string[]): string[] =>
    list.map((d) => fields.map((f) => text(d.get(f))).find(Boolean) ?? d.id);
  const payroll = hasPayrollModule(companySnap.data()) || !!settings.get('payrollAccounts');

  return [
    ...use('system', systemUses(code, name)),
    ...use('mapping', mappingUses(code, settings.get('accountMapping'))),
    ...use('payrollAccounts', payroll ? payrollMapUses(code, effectivePayroll(settings.get('payrollAccounts'))) : []),
    ...use('payrollGroups', names(groups.filter((d) => payrollMapUses(code, d.get('accounts')).length > 0), 'name')),
    ...use('payrollLoans', names(loans.filter((d) => d.get('status') === 'active'), 'employeeName', 'number')),
    ...use('payrollNovelties', names(novelties.filter((d) => !approved.has(text(d.get('period')))), 'employeeName', 'period')),
    ...use('bankAccounts', banks.map((d) =>
      [text(d.get('bankName')), text(d.get('accountNumber'))].filter(Boolean).join(' ') || d.id)),
    ...use('pettyCash', names(funds.filter((d) => d.get('isActive') !== false), 'name')),
    ...use('pettyCashExpenses', names(expenses.filter((d) => d.get('reimbursed') !== true), 'description')),
    ...use('products', names(products, 'name', 'sku')),
    ...use('categories', names(families.filter((d) =>
      Object.values((d.get('accounts') ?? {}) as Data).some((c) => text(c) === code)), 'name')),
    ...use('suppliers', names(suppliers, 'name', 'businessName', 'taxId')),
    ...use('purchases', names(unique(openPurchases, failedPurchases)
      .filter((d) => d.get('status') !== 'cancelled' && linesUse(code, d.get('lines'), 'expenseAccountCode')),
    'fullNumber', 'supplierName')),
    ...use('stockDocuments', names(stockDocs.filter((d) =>
      d.get('status') === 'draft' || (d.get('status') === 'applied' && !d.get('journalEntryId'))), 'number')),
    ...use('fixedAssets', names(unique(assets, depreciations, assetExpenses)
      .filter((d) => d.get('isActive') !== false), 'name', 'code')),
    ...use('budgets', budgets
      .filter((d) => ((d.get('lines') ?? []) as Data[]).some((l) => text(l?.accountCode) === code && Number(l?.amount ?? 0) !== 0))
      .map((d) => text(d.get('periodName')) || String(d.get('year') ?? d.id))),
  ];
}

/** Cuántos asientos se leen por vuelta al buscar en los que no tienen `accountCodes`. */
const SCAN_PAGE = 1000;

/**
 * ¿Hay algún asiento con la cuenta, en el estado que sea? Primero por
 * `accountCodes`; si no sale, se recorren todos, porque los de facturas, notas
 * y retenciones no guardan ese campo. Es caro, pero solo se hace al eliminar.
 */
export async function hasJournalEntries(company: admin.firestore.DocumentReference, code: string): Promise<boolean> {
  const entries = company.collection('journal_entries');
  if (!(await entries.where('accountCodes', 'array-contains', code).limit(1).get()).empty) return true;
  let after: admin.firestore.QueryDocumentSnapshot | null = null;
  for (;;) {
    let q = entries.orderBy(admin.firestore.FieldPath.documentId()).select('lines').limit(SCAN_PAGE);
    if (after) q = q.startAfter(after);
    const page: admin.firestore.QuerySnapshot = await q.get();
    if (page.docs.some((d) => linesUse(code, d.get('lines'), 'accountCode'))) return true;
    if (page.size < SCAN_PAGE) return false;
    after = page.docs[page.size - 1];
  }
}
