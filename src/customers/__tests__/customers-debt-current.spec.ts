jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { CustomersService } from '../customers.service';
import { loadOrderPaymentSummaryMap } from '../../finance/order-payment';

jest.mock('../../finance/order-payment', () => ({
  loadOrderPaymentSummaryMap: jest.fn(),
}));

describe('CustomersService Debt Calculation Current Behavior (TEST-COV12)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCustomerRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    service = new CustomersService(
      mockCustomerRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
    );
  });

  it('tính total_revenue và current_debt bằng tổng total_amount đơn hợp lệ trừ paid_amount từ helper thanh toán', async () => {
    // Ví dụ GAP-CHECK11: đơn chưa thu 1.000.000 (kể cả khi có hàng trả 200.000 ở luồng khác, danh sách KH cộng trực tiếp total_amount - paid)
    mockCustomerRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        name: 'Khách hàng Test 01',
        email: 'kh01@example.com',
        orders: [
          { order_code: 'SO-01', status: 'DELIVERED', total_amount: '1000000.00' },
          { order_code: 'SO-CANCEL', status: 'CANCELLED', total_amount: '500000.00' },
          { order_code: 'BG-01', status: 'QUOTATION', total_amount: '300000.00' },
        ],
      },
    ]);
    (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValueOnce(
      new Map([['SO-01', { paid_amount: 0 }]]),
    );

    const result: any[] = await service.findAll({});

    expect(loadOrderPaymentSummaryMap).toHaveBeenCalledWith(expect.anything(), ['SO-01']);
    expect(result).toHaveLength(1);
    expect(result[0].total_revenue).toBe(1000000);
    expect(result[0].current_debt).toBe(1000000);
  });

  it('cộng dồn chuỗi numeric bằng JS Number gây sai số dấu phẩy động 0.10 + 0.20', async () => {
    // Ví dụ GAP-CHECK11: cộng số dư 0,10 và 0,20 cho 0,30000000000000004
    mockCustomerRepo.find.mockResolvedValueOnce([
      {
        id: 2,
        name: 'Khách hàng Test 02',
        email: 'kh02@example.com',
        orders: [
          { order_code: 'SO-A', status: 'COMPLETED', total_amount: '0.10' },
          { order_code: 'SO-B', status: 'COMPLETED', total_amount: '0.20' },
        ],
      },
    ]);
    (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValueOnce(new Map());

    const result: any[] = await service.findAll({});

    expect(result[0].total_revenue).toBe(0.30000000000000004);
    expect(result[0].current_debt).toBe(0.30000000000000004);
  });

  it.skip('BUG: cộng số dư công nợ khách hàng theo đơn vị nguyên nhỏ nhất để tránh sai số dấu phẩy động (0.3 thay vì 0.30000000000000004)', async () => {
    mockCustomerRepo.find.mockResolvedValueOnce([
      {
        id: 3,
        name: 'Khách hàng Test 03',
        orders: [
          { order_code: 'SO-C', status: 'COMPLETED', total_amount: '0.10' },
          { order_code: 'SO-D', status: 'COMPLETED', total_amount: '0.20' },
        ],
      },
    ]);
    (loadOrderPaymentSummaryMap as jest.Mock).mockResolvedValueOnce(new Map());

    const result: any[] = await service.findAll({});
    expect(result[0].current_debt).toBe(0.3);
  });
});
