/** So sánh hai phiên bản báo giá (data_snapshot) — hàm thuần, không phụ thuộc UI. */
export interface QuoteRevisionLike {
  version_number?: number;
  created_at?: string | null;
  created_by?: string | number | null;
  data_snapshot?: any;
}

export type QuoteItemChangeKind = 'added' | 'removed' | 'qty' | 'price' | 'qty_price';

export interface QuoteItemChange {
  kind: QuoteItemChangeKind;
  sku: string;
  qtyBefore?: number;
  qtyAfter?: number;
  priceBefore?: number;
  priceAfter?: number;
}

export interface QuoteRevisionDiff {
  items: QuoteItemChange[];
  termsChanged: boolean;
  total: { before: number; after: number; changed: boolean };
  creator: { before: string; after: string; changed: boolean };
  date: { before: string; after: string; changed: boolean };
  hasChanges: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** dd/MM/yyyy HH:mm (giờ máy); thiếu/sai ⇒ "—". */
export function formatQuoteRevisionDate(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function itemMap(snapshot: any): Map<string, { qty: number; price: number }> {
  const map = new Map<string, { qty: number; price: number }>();
  const seen = new Map<string, number>();
  const items: any[] = Array.isArray(snapshot?.items) ? snapshot.items : [];
  for (const it of items) {
    const sku = String(it?.sku ?? '').trim();
    if (!sku) continue;
    // Khoá so khớp: SKU + thứ tự xuất hiện trong cùng SKU (dòng thứ n của SKU).
    const n = (seen.get(sku) ?? 0) + 1;
    seen.set(sku, n);
    map.set(n === 1 ? sku : `${sku}#${n}`, { qty: Number(it.quantity) || 0, price: Number(it.unit_price) || 0 });
  }
  return map;
}

const norm = (s: any) => String(s ?? '').trim();
const creatorText = (v: any) => {
  const t = v == null ? '' : String(v).trim();
  return !t || t === 'undefined' || t === 'null' ? '—' : t;
};

export function diffQuoteRevisions(a: QuoteRevisionLike, b: QuoteRevisionLike): QuoteRevisionDiff {
  const sa = a?.data_snapshot || {};
  const sb = b?.data_snapshot || {};
  const ma = itemMap(sa);
  const mb = itemMap(sb);
  const items: QuoteItemChange[] = [];
  for (const [key, before] of ma) {
    const sku = key.replace(/#\d+$/, '');
    const after = mb.get(key);
    if (!after) { items.push({ kind: 'removed', sku, qtyBefore: before.qty, priceBefore: before.price }); continue; }
    const qtyChanged = before.qty !== after.qty;
    const priceChanged = before.price !== after.price;
    if (qtyChanged || priceChanged) {
      items.push({
        kind: qtyChanged && priceChanged ? 'qty_price' : qtyChanged ? 'qty' : 'price',
        sku, qtyBefore: before.qty, qtyAfter: after.qty, priceBefore: before.price, priceAfter: after.price,
      });
    }
  }
  for (const [key, after] of mb) {
    const sku = key.replace(/#\d+$/, '');
    if (!ma.has(key)) items.push({ kind: 'added', sku, qtyAfter: after.qty, priceAfter: after.price });
  }
  const termsChanged = norm(sa.terms_content) !== norm(sb.terms_content);
  const tb = Number(sa.total_amount) || 0;
  const ta = Number(sb.total_amount) || 0;
  const creator = { before: creatorText(a?.created_by), after: creatorText(b?.created_by), changed: false };
  creator.changed = creator.before !== creator.after;
  const date = { before: formatQuoteRevisionDate(a?.created_at), after: formatQuoteRevisionDate(b?.created_at), changed: false };
  date.changed = date.before !== date.after;
  const total = { before: tb, after: ta, changed: tb !== ta };
  return { items, termsChanged, total, creator, date, hasChanges: items.length > 0 || termsChanged || total.changed || creator.changed || date.changed };
}
