import type { CostSnapshot } from './snapshot';

export type Charge = {
  kind: 'COMPONENT' | 'OUTSOURCING' | 'LOGISTICS';
  document_id: number;
  item_id: number;
  quantity: number;
  amount: number | null;
  product_id?: number;
};
export interface Settlement {
  status: 'FINAL' | 'PENDING_RECONCILE' | 'PROVISIONAL';
  total: number | null;
  documented_material: number | null;
  charges: Charge[];
  estimates: string[];
}

export const round4 = (v: number) => Math.round(v * 10000) / 10000;

// Work in ten-thousandths of currency and hundredths of units. Never allocate a negative residual.
export function distribute(total: number | null, received: number, quantities: number[]) {
  const units = quantities.map(q => Math.round(q * 100));
  const sum = units.reduce((a, b) => a + b, 0);
  if (!sum || units.some(q => q <= 0) || sum !== Math.round(received * 100)) return null;
  if (total == null) return quantities.map(() => null);
  const money = BigInt(Math.round(total * 10000));
  const divisor = BigInt(sum);
  let left = money;
  return units.map((q, i) => {
    const share = (money * BigInt(q) + divisor / 2n) / divisor;
    const amount = i === units.length - 1 || share > left ? left : share;
    left -= amount;
    return Number(amount) / 10000;
  });
}

type Order = {
  id: number; product_id: number; pfo_id?: number; status: string;
  actual_quantity: number; actual_material_cost: number;
  cost_snapshot: { version: number; settlement?: Settlement } | null;
};
export function closedCost(order: Order) {
  const snap = order.cost_snapshot;
  const data = snap?.version === 3 ? snap.settlement : null;
  const total = snap?.version === 2 && order.actual_material_cost != null
    ? Number(order.actual_material_cost) : data?.total ?? null;
  const quantity = Number(order.actual_quantity);
  const label = snap?.version === 2 ? 'chỉ vật liệu'
    : data?.status === 'PENDING_RECONCILE' ? 'chờ đối soát'
    : total == null ? 'chưa chốt'
    : data.estimates.length ? 'tạm tính, còn thiếu chi phí' : 'theo chứng từ';
  return { total, label, unit_cost: total != null && quantity > 0 ? round4(total / quantity) : null };
}

export function reportOrders<T extends Order>(orders: T[]) {
  const groups = new Map<string, { amount: number; qty: number; totalQty: number; version: number; complete: boolean; labels: Set<string> }>();
  const seen = new Set<number>();
  const groupKey = (o: T) => o.pfo_id + '/' + o.product_id;
  for (const o of orders) {
    if (o.pfo_id == null || o.status !== 'COMPLETED' || seen.has(o.id)) continue;
    seen.add(o.id);
    const key = groupKey(o);
    const version = o.cost_snapshot?.version;
    const g = groups.get(key) ?? { amount: 0, qty: 0, totalQty: 0, version, complete: true, labels: new Set<string>() };
    const qty = Number(o.actual_quantity);
    if (Number.isFinite(qty) && qty > 0) g.totalQty += qty;
    if (version !== g.version) g.complete = false;
    const cost = closedCost(o);
    g.labels.add(cost.label);
    if (Number.isFinite(cost.unit_cost) && Number.isFinite(qty) &&
        (version === 2 || (version === 3 && o.cost_snapshot?.settlement?.status === 'FINAL'))) {
      g.amount += cost.total;
      g.qty += qty;
    } else g.complete = false;
    groups.set(key, g);
  }
  return orders.map(o => {
    const g = groups.get(groupKey(o));
    const pfo_sku_cost = g && {
      label: [...g.labels].join(' / '), total: g.complete ? round4(g.amount) : null,
      quantity: round4(g.totalQty), costed_qty: round4(g.qty), total_qty: round4(g.totalQty),
      unit_cost: g.complete && g.qty ? round4(g.amount / g.qty) : null,
    };
    return { ...o, closed_cost: closedCost(o), pfo_sku_cost };
  });
}

export function confirmedEstimate(items: { expected_cost_snapshot?: CostSnapshot }[]) {
  let total = 0;
  const missing = { total: null, label: 'chưa chốt' };
  if (!items?.length) return missing;
  for (const item of items) {
    const s = item.expected_cost_snapshot;
    if (s?.version !== 3 || !s.components?.length) return missing;
    for (const part of s.components) {
      if (part.estimated || !Number.isFinite(part.amount)) return missing;
      total += part.amount;
    }
  }
  return { total: round4(total), label: 'dự toán đã chốt' };
}
