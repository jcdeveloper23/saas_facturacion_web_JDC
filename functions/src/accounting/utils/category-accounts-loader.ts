import * as admin from 'firebase-admin';
import {
  CategoryAccountResolver, CategoryDefaults, FamilyForAccounts, ProductForAccounts, candidateCodes,
} from './category-accounts';

// ─── Lecturas para la cascada de cuentas (2026-12-23) ─────────────────────────
//
// Una vez por asiento y solo lo necesario: los artículos de las líneas (si el
// llamador no los tiene ya), las categorías de esos artículos (getAll, nunca la
// colección entera) y, del plan, solo los códigos que aparecen (`in` de 30).

const okId = (id: unknown): id is string => typeof id === 'string' && id.trim() !== '' && !id.includes('/');

export async function loadCategoryAccountResolver(
  companyId: string,
  productIds: string[],
  defaults: CategoryDefaults,
  known?: Map<string, ProductForAccounts>,
): Promise<CategoryAccountResolver> {
  const db = admin.firestore();
  const company = db.doc(`companies/${companyId}`);

  const products = new Map<string, ProductForAccounts>();
  const ids = [...new Set(productIds.filter(okId))];
  const missing: string[] = [];
  for (const id of ids) {
    const p = known?.get(id);
    if (p) products.set(id, p);
    else if (!known) missing.push(id);
  }
  if (missing.length) {
    const snaps = await db.getAll(...missing.map((id) => company.collection('products').doc(id)));
    for (const s of snaps) if (s.exists) products.set(s.id, s.data() as ProductForAccounts);
  }

  const familyIds = [...new Set([...products.values()].map((p) => p.familyId).filter(okId))];
  const families = new Map<string, FamilyForAccounts>();
  if (familyIds.length) {
    const snaps = await db.getAll(...familyIds.map((id) => company.collection('families').doc(id)));
    for (const s of snaps) if (s.exists) families.set(s.id, s.data() as FamilyForAccounts);
  }

  const codes = candidateCodes(products, families);
  const chart = new Map<string, string>();
  for (let i = 0; i < codes.length; i += 30) {
    const snap = await company.collection('chart_of_accounts').where('code', 'in', codes.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const c = d.data();
      if (c.allowsMovement === true && c.isActive !== false) chart.set(String(c.code), String(c.name ?? c.code));
    }
  }

  return new CategoryAccountResolver(products, families, chart, defaults);
}
