import { EntityManager, In } from 'typeorm';
import { Charge, distribute, round4, Settlement } from '../common/cost-snapshot/settlement';
import type { CostSnapshot } from '../common/cost-snapshot/snapshot';
import { ProductionOrderReceiptAllocation } from './entities/production-order-receipt-allocation.entity';
import { StockHistory } from './stock-history.entity';
import type { ProductionMaterialCostLine } from './inventory.service';

type Order = {
  id: number; code: string; product_id: number; assigned_supplier_id?: number;
  actual_received_quantity: number; standard_cost_snapshot?: CostSnapshot;
  bom_snapshot?: { material_id: number }[];
};
type Evidence = { materials: ProductionMaterialCostLine[]; returns: ProductionMaterialCostLine[]; components?: Charge[] };

export function receiptCharges(row: ProductionOrderReceiptAllocation, priorQty: number): Charge[] {
  const receipt = row.receipt;
  const item = receipt?.items?.find(x => x.id === row.goods_receipt_item_id);
  const quantity = Number(row.allocated_quantity);
  const ref = { document_id: row.goods_receipt_id, item_id: row.goods_receipt_item_id, quantity };
  const charges: Charge[] = [];
  if (!item || !(Number(item.quantity) > 0)) return charges;
  // Cumulative shares also conserve the fee when different orders close at different times.
  const share = (amount: number) => round4(round4(amount * (priorQty + quantity) / Number(item.quantity))
    - round4(amount * priorQty / Number(item.quantity)));
  if (['OUTSOURCING', 'POOLED'].includes(receipt.purchase_order?.type)) {
    const price = item.receipt_cost_snapshot?.unit_price;
    charges.push({ ...ref, kind: 'OUTSOURCING', amount: price == null ? null : share(Number(price) * Number(item.quantity)) });
  }
  const fee = item.receipt_cost_snapshot?.shipping_fee;
  if (Number(receipt.shipping_fee) > 0 || fee > 0) {
    charges.push({ ...ref, kind: 'LOGISTICS', amount: fee == null ? null : share(fee) });
  }
  return charges;
}

export async function settleProductionCost(order: Order, evidence: Evidence, manager: EntityManager): Promise<Settlement> {
  const allocations = manager.getRepository(ProductionOrderReceiptAllocation);
  const histories = manager.getRepository(StockHistory);
  const rows = await allocations.find({
    where: { production_order_id: order.id, product_id: order.product_id },
    relations: ['receipt', 'receipt.items', 'receipt.purchase_order'],
    order: { id: 'ASC' },
  });
  const imports = await histories.find({
    where: { reference_code: order.code, type: 'IMPORT', item_type: 'PRODUCT', item_id: order.product_id },
    order: { id: 'ASC' },
  });
  const direct = imports.filter(h => h.production_cost_snapshot?.production_order_id === order.id);
  const siblings = rows.length ? await allocations.find({
    where: { goods_receipt_item_id: In(rows.map(r => r.goods_receipt_item_id)) },
  }) : [];
  const charges = [...(evidence?.components ?? [])];
  for (const row of rows) {
    const prior = siblings.filter(r => r.goods_receipt_item_id === row.goods_receipt_item_id && r.id < row.id)
      .reduce((s, r) => s + Number(r.allocated_quantity), 0);
    charges.push(...receiptCharges(row, prior));
  }
  const materials = evidence?.materials ?? [];
  const returns = evidence?.returns ?? [];
  const documented = (lines: ProductionMaterialCostLine[]) => lines.filter(l => l.cost_source === 'STOCK_HISTORY');
  const sum = (lines: { amount: number }[]) => lines.reduce((s, l) => s + l.amount, 0);
  const material = documented(materials).length
    ? round4(Math.max(0, sum(documented(materials)) - sum(documented(returns)))) : null;
  const estimates = new Set<string>();
  for (const line of [...materials, ...returns]) {
    if (line.cost_source !== 'STOCK_HISTORY') estimates.add('MATERIAL:' + line.material_id);
  }
  for (const bom of order.bom_snapshot ?? []) {
    if (!materials.some(m => m.material_id === bom.material_id)) estimates.add('MATERIAL:' + bom.material_id);
  }
  for (const c of charges) if (c.amount == null) estimates.add(c.kind + ':' + c.item_id);
  if (order.assigned_supplier_id && !charges.some(c => c.kind === 'OUTSOURCING')) estimates.add('OUTSOURCING');
  // F2 (FIX-V0317): lệnh thiếu định mức đã chốt → không FINAL, không hồi tố giá hiện tại.
  const standardParts = order.standard_cost_snapshot?.components;
  if (!standardParts) estimates.add('STANDARD_SNAPSHOT');
  else if (!standardParts.some(p => p.type === 'ROUTING')) {
    // Snapshot không có công đoạn nhưng sản phẩm có công đoạn bắt buộc → thiếu chi phí công đoạn.
    const routings = await manager.getRepository('ProductRouting')
      .find({ where: { product_id: order.product_id, is_required: true } });
    for (const r of routings ?? []) estimates.add('ROUTING:' + (r as { id: number }).id);
  }
  for (const part of standardParts ?? []) {
    if (part.type === 'ROUTING') estimates.add('ROUTING:' + part.ref_id);
    if (part.type === 'COMPONENT' && !charges.some(c => c.kind === 'COMPONENT' && c.product_id === part.ref_id))
      estimates.add('COMPONENT:' + part.ref_id);
    if (part.type === 'LOGISTICS' && !charges.some(c => c.kind === 'LOGISTICS')) estimates.add('LOGISTICS');
  }
  const priced = charges.filter(c => c.amount != null);
  const total = material == null && !priced.length ? null : round4((material ?? 0) + sum(priced));
  const amounts = distribute(total, Number(order.actual_received_quantity),
    [...direct.map(h => Number(h.quantity)), ...rows.map(r => Number(r.allocated_quantity))]);
  const status = !amounts ? 'PENDING_RECONCILE' : total == null || estimates.size ? 'PROVISIONAL' : 'FINAL';
  for (const [i, h] of direct.entries()) {
    if (h.production_cost_snapshot.allocated_cost != null) continue;
    await histories.update(h.id, { production_cost_snapshot: {
      production_order_id: order.id, allocated_cost: amounts?.[i] ?? null, cost_status: status,
    } });
  }
  for (const [i, row] of rows.entries()) {
    if (row.allocated_cost != null) continue;
    await allocations.update(row.id, { allocated_cost: amounts?.[direct.length + i] ?? null, cost_status: status });
  }
  return { status, total, documented_material: material, charges, estimates: [...estimates] };
}
