import { Repository } from 'typeorm';
import { POStatus, PurchaseOrder } from './entities/purchase-order.entity';

export function pooledParentTotal(children: Array<Pick<PurchaseOrder, 'status' | 'total_amount'>>): number {
  return Math.round(children
    .filter(child => child.status !== POStatus.CANCELLED)
    .reduce((sum, child) => sum + Number(child.total_amount || 0), 0));
}

/**
 * PO gộp: tổng tiền PO cha = Σ total_amount của các PO con chưa huỷ.
 * Phí/ship đã được cộng vào total_amount của từng PO con nên không cộng thêm ở đây.
 * `updatedChildren` ghi đè giá trị PO con vừa sửa trong bộ nhớ (trường hợp repo chưa đọc lại).
 * Trả về PO cha đã lưu, hoặc null nếu không tìm thấy PO cha / PO cha không còn PO con.
 */
export async function recomputePooledParentTotal(
  poRepo: Repository<PurchaseOrder>,
  parentId: number,
  updatedChildren: Array<Pick<PurchaseOrder, 'id' | 'total_amount' | 'status'>> = [],
): Promise<PurchaseOrder | null> {
  const parentPo = await poRepo.findOne({
    where: { id: parentId },
    relations: ['child_pos'],
  });
  if (!parentPo) return null;
  const children = Array.isArray(parentPo.child_pos) && parentPo.child_pos.length > 0
    ? parentPo.child_pos
    : typeof poRepo.find === 'function'
      ? (await poRepo.find({ where: { parent_po_id: parentId } })) || []
      : [];
  if (children.length === 0) return null;
  const overrides = new Map(updatedChildren.map((child) => [child.id, child]));
  parentPo.total_amount = pooledParentTotal(children.map(child => overrides.get(child.id) ?? child));
  return poRepo.save(parentPo);
}
