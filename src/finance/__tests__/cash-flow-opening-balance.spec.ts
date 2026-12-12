import { CashFlowService } from '../cash-flow.service';
import { agingBucketForDays } from '../../sales/sales.service';

function managerWithOpenings(openings: any[], transactions: any[] = []) {
  return {
    getRepository: (name: any) => {
      if (name === 'CustomerOpeningBalance') return { find: jest.fn().mockResolvedValue(openings) };
      if (name === 'Transaction') return { find: jest.fn().mockResolvedValue(transactions) };
      throw new Error('no metadata');
    },
  };
}

describe('Công nợ đầu kỳ khách trong dòng tiền & aging', () => {
  it('getReceivables cộng khoản đầu kỳ còn phải thu vào khách (kể cả khách chưa có đơn)', async () => {
    const manager = managerWithOpenings(
      [
        { id: 1, customer_id: 7, code: 'DKKH-7', amount: '5000000', as_of_date: '2026-11-30', customer: { code: 'KH-TEST-07', name: 'Khách Test 07' } },
        { id: 2, customer_id: 8, code: 'DKKH-8', amount: '1000000', as_of_date: '2026-11-30', customer: { code: 'KH-TEST-08', name: 'Khách Test 08' } },
      ],
      [
        { id: 9, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-7', amount: 2000000 },
        { id: 10, type: 'INCOME', status: 'COMPLETED', reference_code: 'DKKH-8', amount: 1000000 },
      ],
    );
    const salesRepo: any = { find: jest.fn().mockResolvedValue([]), manager };
    const service = new CashFlowService({} as any, salesRepo, {} as any, {} as any);

    const rows = await service.getReceivables();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ customer_id: 7, customer_name: 'Khách Test 07', remaining: 3000000, overdue_count: 0 });
    expect(rows[0].orders[0]).toMatchObject({ order_code: 'DKKH-7', remaining: 3000000 });
  });

  it('agingBucketForDays chia nhóm tuổi nợ', () => {
    expect(agingBucketForDays(0)).toBe('0-30');
    expect(agingBucketForDays(31)).toBe('31-60');
    expect(agingBucketForDays(61)).toBe('61-90');
    expect(agingBucketForDays(120)).toBe('>90');
  });
});
