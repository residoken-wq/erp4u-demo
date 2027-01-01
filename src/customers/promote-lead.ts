import { EntityManager } from 'typeorm';
import { Customer, CustomerType } from './customer.entity';

/**
 * Khách tiềm năng tự thành khách hàng khi đơn đầu tiên được xác nhận.
 * Một câu UPDATE có điều kiện, chạy trong cùng transaction với đơn. Khách đã là CUSTOMER thì không ghi gì.
 * lead_status giữ giá trị đang có (null -> NEW) để báo cáo tỷ lệ chuyển đổi vẫn tính khách này là từ lead.
 */
export async function promoteLeadToCustomer(
  manager: EntityManager,
  customerId: number | null | undefined,
): Promise<void> {
  const id = Number(customerId);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  await manager.getRepository(Customer)
    .createQueryBuilder()
    .update()
    .set({
      type: CustomerType.CUSTOMER,
      lead_status: () => `COALESCE(lead_status, 'NEW')`,
    })
    .where('id = :id AND type = :lead', { id, lead: CustomerType.LEAD })
    .execute();
}
