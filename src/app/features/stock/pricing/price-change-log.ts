import { normalizePriceList } from '../../products/models/price-list';
import {
  PRICE_AMOUNT_TYPE_LABELS, PRICE_BASE_LABELS, PRICE_DIRECTION_LABELS, PriceAmountType, PriceBase, PriceDirection
} from './price-rule';

/**
 * Un cambio masivo ya aplicado (`price-changes/{id}`). Solo se ve: no se
 * modifica ni se anula (como Migo). Réplica de Conectate `price_change_log.dart`:
 * lee también el formato anterior a las listas (`mode`, y por artículo un
 * solo `before`/`after`, que era la lista 1).
 */
export interface PriceChangeLogItem {
  sku: string;
  name: string;
  cost: number;
  /** [lista, antes, después] */
  changes: [number, number, number][];
}

export interface PriceChangeLog {
  id: string;
  createdAt: Date | null;
  createdByName: string;
  summary: string;
  lists: number[];
  count: number;
  truncated: boolean;
  items: PriceChangeLogItem[];
}

const d = (v: unknown) => (typeof v === 'number' ? v : parseFloat(String(v ?? '')) || 0);
const n = (v: number) => (v === Math.round(v) ? v.toFixed(0) : v.toFixed(2));

function summary(m: any): string {
  const v = typeof m?.value === 'number' ? m.value : 0;
  const legacy = String(m?.mode ?? '');
  if (m?.direction == null && legacy) return `${legacy} · ${v}`;
  const dir = PRICE_DIRECTION_LABELS[m?.direction as PriceDirection];
  const type = PRICE_AMOUNT_TYPE_LABELS[m?.amountType as PriceAmountType] ? (m.amountType as PriceAmountType) : null;
  const base = PRICE_BASE_LABELS[m?.base as PriceBase];
  return [
    ...(dir ? [dir] : []),
    type === 'percent' ? `${n(v)} %` : `$${n(v)}`,
    ...(base ? [`sobre ${base.toLowerCase()}`] : []),
  ].join(' · ');
}

function itemFrom(m: any): PriceChangeLogItem {
  const changes: [number, number, number][] = [];
  if (Array.isArray(m?.changes)) {
    for (const c of m.changes) if (c && typeof c === 'object') changes.push([normalizePriceList(c.list), d(c.before), d(c.after)]);
  } else if (m && 'before' in m) {
    changes.push([1, d(m.before), d(m.after)]);
  }
  return { sku: String(m?.sku ?? ''), name: String(m?.name ?? ''), cost: d(m?.cost), changes };
}

export function priceChangeLogFrom(id: string, m: any): PriceChangeLog {
  const ts = m?.createdAt;
  return {
    id,
    createdAt: ts && typeof ts.toDate === 'function' ? ts.toDate() : null,
    createdByName: String(m?.createdByName ?? ''),
    summary: summary(m),
    lists: (Array.isArray(m?.lists) ? m.lists : [1]).map(normalizePriceList),
    count: typeof m?.count === 'number' ? Math.round(m.count) : 0,
    truncated: m?.itemsTruncated === true,
    items: Array.isArray(m?.items) ? m.items.filter((e: any) => e && typeof e === 'object').map(itemFrom) : [],
  };
}
