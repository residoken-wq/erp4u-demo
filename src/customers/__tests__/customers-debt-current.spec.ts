jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { CustomersService } from '../customers.service';
describe('CustomersService Debt Calculation Current Behavior (TEST-COV12)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;
  let mockTransRepo: any;

  beforeEach(() => {
    jest.clearAllMocks();
    mockCustomerRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockTransRepo = { find: jest.fn().mockResolvedValue([]) };
    service = new CustomersService(
      mockCustomerRepo,
      {} as any,
      {} as any,
      {} as any,
      mockTransRepo,
      {} as any,
      undefined,
    );
  });

  it('trừ phiếu thu đã duyệt khỏi công nợ của đơn hợp lệ', async () => {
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
    mockTransRepo.find.mockResolvedValueOnce([
      { type: 'INCOME', status: 'COMPLETED', reference_code: 'SO-01', amount: 200000 },
    ]);

    const result: any[] = await service.findAll({});

    expect(mockTransRepo.find.mock.calls[0][0].where[0].reference_code.value).toEqual(['SO-01']);
    expect(result).toHaveLength(1);
    expect(result[0].total_revenue).toBe(1000000);
    expect(result[0].current_debt).toBe(800000);
  });

  it('làm tròn tổng công nợ đến hai chữ số thập phân', async () => {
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

    const result: any[] = await service.findAll({});

    expect(result[0].total_revenue).toBe(0.30000000000000004);
    expect(result[0].current_debt).toBe(0.3);
  });

});
