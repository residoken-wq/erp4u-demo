import { EntityManager, In } from 'typeorm';
import { loadOrderPaymentSummaryMap } from '../finance/order-payment';

/** Tên entity (dùng theo tên để module khác không import trực tiếp entity). */
export const CUSTOMER_OPENING_BALANCE_ENTITY = 'CustomerOpeningBalance';
/**
 * Phiếu thu khoản đầu kỳ: phiếu thu tiền khách thông thường (reference_type SALES,
 * tính vào sổ quỹ) với mã khoản đầu kỳ dùng khi đối chiếu sổ chi tiết.
 */

export interface CustomerOpeningOutstanding {
  id: number;
  customer_id: number;
  customer_code: string | null;
  customer_name: string | null;
  code: string;
  amount: number;
  paid_amount: number;
  remaining_amount: number;
  as_of_date: string;
  document: string | null;
  note: string | null;
}

export function buildCustomerOpeningCode(customerId: number): string {
  return `DKKH-${customerId}`;
}

function getRepoByName(manager: EntityManager | undefined | null, name: string): any | null {
  if (!manager || typeof (manager as any).getRepository !== 'function') return null;
  try {
    const repo = (manager as any).getRepository(name);
    return repo && typeof repo.find === 'function' ? repo : null;
  } catch {
    // Metadata chưa đăng ký (vd test mock) -> coi như không có dữ liệu đầu kỳ
    return null;
  }
}

const round2 = (n: number) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Số dư công nợ đầu kỳ còn phải thu theo khách: amount - tổng phiếu thu
 * (COMPLETED) có mã tham chiếu = mã khoản đầu kỳ. Không âm.
 */
export async function loadCustomerOpeningOutstanding(
  manager: EntityManager | undefined | null,
  customerIds?: number[],
): Promise<Map<number, CustomerOpeningOutstanding>> {
  const result = new Map<number, CustomerOpeningOutstanding>();
  const repo = getRepoByName(manager, CUSTOMER_OPENING_BALANCE_ENTITY);
  if (!repo) return result;
  if (Array.isArray(customerIds) && customerIds.length === 0) return result;

  const rows: any[] = await repo.find({
    where: Array.isArray(customerIds) ? { customer_id: In(customerIds) } : {},
    relations: ['customer'],
    order: { customer_id: 'ASC' },
  });
  if (!rows || rows.length === 0) return result;

  const txRepo = getRepoByName(manager, 'Transaction');
  const payments = txRepo
    ? await loadOrderPaymentSummaryMap(txRepo, rows.map((r) => r.code))
    : new Map<string, { paid_amount: number }>();

  for (const row of rows) {
    const amount = round2(Number(row.amount || 0));
    const paid = round2(payments.get(row.code)?.paid_amount || 0);
    result.set(Number(row.customer_id), {
      id: row.id,
      customer_id: Number(row.customer_id),
      customer_code: row.customer?.code ?? null,
      customer_name: row.customer?.name ?? null,
      code: row.code,
      amount,
      paid_amount: paid,
      remaining_amount: Math.max(0, round2(amount - paid)),
      as_of_date: String(row.as_of_date),
      document: row.document ?? null,
      note: row.note ?? null,
    });
  }
  return result;
}
