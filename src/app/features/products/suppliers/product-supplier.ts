import { kardexNum } from '../kardex/kardex-entry';

/**
 * Un proveedor del artículo (`products/{id}/suppliers/{id}`), interfaz
 * `ProductSupplier` de FacturaEc (réplica de product_supplier.dart). Desde
 * Conectate y aquí el id de un documento nuevo es el de la persona proveedora:
 * un proveedor por artículo, e importar dos veces actualiza en vez de duplicar.
 */
export interface ProductSupplierDoc {
  id: string;
  /** Id de la persona en `personas`. */
  supplierCode: string;
  supplierName: string;
  supplierTaxId: string;
  /** El código con que el proveedor conoce este artículo. */
  supplierRef: string;
  description: string;
  price: number;
  discountPct: number;
  currency: string;
  isPreferred: boolean;
}

export function productSupplierFromMap(id: string, m: Record<string, any>): ProductSupplierDoc {
  return {
    id,
    supplierCode: String(m['supplierCode'] ?? ''),
    supplierName: String(m['supplierName'] ?? ''),
    supplierTaxId: String(m['supplierTaxId'] ?? ''),
    supplierRef: String(m['supplierRef'] ?? ''),
    description: String(m['description'] ?? ''),
    price: kardexNum(m['price']),
    discountPct: kardexNum(m['discountPct']),
    currency: String(m['currency'] ?? 'USD'),
    isPreferred: m['isPreferred'] === true,
  };
}

export function productSupplierToMap(s: ProductSupplierDoc): Record<string, any> {
  return {
    supplierCode: s.supplierCode,
    supplierName: s.supplierName.trim(),
    ...(s.supplierTaxId ? { supplierTaxId: s.supplierTaxId.trim() } : {}),
    supplierRef: s.supplierRef.trim(),
    description: s.description.trim(),
    price: s.price,
    discountPct: s.discountPct,
    currency: s.currency,
    isPreferred: s.isPreferred,
  };
}

/** Precio con el descuento aplicado. */
export function supplierNetPrice(s: ProductSupplierDoc): number {
  return Math.round(s.price * (1 - s.discountPct / 100) * 1000000) / 1000000;
}

export function emptyProductSupplier(): ProductSupplierDoc {
  return {
    id: '', supplierCode: '', supplierName: '', supplierTaxId: '', supplierRef: '', description: '',
    price: 0, discountPct: 0, currency: 'USD', isPreferred: false,
  };
}

/** Proveedor (persona con rol `supplier`) para el buscador y la importación. */
export interface SupplierPersona { id: string; name: string; taxId: string; code: string; }
