import { CashFlowService } from '../cash-flow.service';

describe('CashFlowService Receivables Current Behavior (TEST-COV12)', () => {
  function createService(salesOrders: any[]) {
    const transRepo: any = { createQueryBuilder: jest.fn() };
    const salesRepo: any = {
      find: jest.fn().mockResolvedValue(salesOrders),
    };
    const poRepo: any = { find: jest.fn().mockResolvedValue([]) };
    const systemService: any = { getValue: jest.fn().mockResolvedValue(null) };

    return new CashFlowService(transRepo, salesRepo, poRepo, systemService);
  }

  it('tính công nợ phải thu từ total_amount trừ paid_amount trên đơn bán, chưa trừ hàng trả', async () => {
    // Ví dụ GAP-CHECK11: đơn chưa thu 1.000.000 (dù có hàng trả 200.000), báo cáo dòng tiền vẫn còn 1.000.000
    const service = createService([
      {
        order_code: 'SO-RET-01',
        customer_id: 1,
        customer: { name: 'Khách hàng Test 01' },
        total_amount: '1000000.00',
        paid_amount: '0.00',
        delivery_date: null,
      },
    ]);

    const receivables = await service.getReceivables();

    expect(receivables).toEqual([
      {
        customer_id: 1,
        customer_name: 'Khách hàng Test 01',
        total_amount: 1000000,
        paid_amount: 0,
        remaining: 1000000,
        overdue_count: 0,
        orders: [
          {
            order_code: 'SO-RET-01',
            amount: 1000000,
            remaining: 1000000,
            delivery_date: null,
          },
        ],
      },
    ]);
  });

  it('cộng dồn công nợ phải thu bằng JS Number với chuỗi 0.10 và 0.20 cho 0.30000000000000004', async () => {
    // Ví dụ GAP-CHECK11: cộng số dư 0,10 và 0,20 cho 0,30000000000000004
    const service = createService([
      {
        order_code: 'SO-DEC-01',
        customer_id: 2,
        customer: { name: 'Khách hàng Test 02' },
        total_amount: '0.10',
        paid_amount: '0.00',
        delivery_date: null,
      },
      {
        order_code: 'SO-DEC-02',
        customer_id: 2,
        customer: { name: 'Khách hàng Test 02' },
        total_amount: '0.20',
        paid_amount: '0.00',
        delivery_date: null,
      },
    ]);

    const receivables = await service.getReceivables();

    expect(receivables).toHaveLength(1);
    expect(receivables[0].total_amount).toBe(0.30000000000000004);
    expect(receivables[0].remaining).toBe(0.30000000000000004);
  });

  it.skip('BUG: báo cáo dòng tiền phải thu cần trừ giá trị hàng trả bán để khớp tổng thu ròng tài chính (800.000 thay vì 1.000.000)', async () => {
    const service = createService([
      {
        order_code: 'SO-RET-01',
        customer_id: 1,
        customer: { name: 'Khách hàng Test 01' },
        total_amount: 1000000,
        paid_amount: 0,
        returned_amount: 200000,
        delivery_date: null,
      },
    ]);

    const receivables = await service.getReceivables();
    expect(receivables[0].remaining).toBe(800000);
  });
});
