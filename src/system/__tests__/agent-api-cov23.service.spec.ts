import { NotFoundException } from '@nestjs/common';
import { AgentApiService } from '../agent-api.service';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('AgentApiService (cov23)', () => {
  let service: AgentApiService;
  let mockOrderRepo: any;
  let mockStockRepo: any;
  let mockPlanRepo: any;
  let mockCustomerRepo: any;
  let mockProductRepo: any;
  let mockMaterialRepo: any;

  const createQb = (manyResult: any[] = []) => ({
    leftJoinAndSelect: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    take: jest.fn().mockReturnThis(),
    getMany: jest.fn().mockResolvedValue(manyResult),
  });

  beforeEach(() => {
    const emptyRepo = { find: jest.fn().mockResolvedValue([]) };
    mockOrderRepo = {
      createQueryBuilder: jest.fn(() => createQb()),
      findOne: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
      manager: { getRepository: jest.fn(() => emptyRepo) },
    };
    mockStockRepo = {
      createQueryBuilder: jest.fn(() => createQb()),
      find: jest.fn().mockResolvedValue([]),
    };
    mockPlanRepo = {
      createQueryBuilder: jest.fn(() => createQb()),
    };
    mockCustomerRepo = {
      createQueryBuilder: jest.fn(() => createQb()),
    };
    mockProductRepo = {
      find: jest.fn().mockResolvedValue([]),
    };
    mockMaterialRepo = {
      find: jest.fn().mockResolvedValue([]),
    };

    service = new AgentApiService(
      mockOrderRepo,
      mockStockRepo,
      mockPlanRepo,
      mockCustomerRepo,
      mockProductRepo,
      mockMaterialRepo,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('getOrders & mapOrderStatus', () => {
    it.each([
      [SalesOrderStatus.QUOTATION, 'pending'],
      [SalesOrderStatus.SO_PENDING, 'pending'],
      [SalesOrderStatus.SO_CONFIRMED, 'pending'],
      [SalesOrderStatus.SAMPLE_APPROVED, 'pending'],
      [SalesOrderStatus.DEPOSITED, 'processing'],
      [SalesOrderStatus.IN_PRODUCTION, 'processing'],
      [SalesOrderStatus.PLANNED, 'ready'],
      [SalesOrderStatus.PARTIAL_DELIVERY, 'ready'],
      [SalesOrderStatus.DELIVERED, 'delivered'],
      [SalesOrderStatus.COMPLETED, 'delivered'],
      [SalesOrderStatus.CANCELLED, 'cancelled'],
      ['UNEXPECTED_STATUS', 'pending'],
    ])('maps system status %s to bot status %s without filters', async (systemStatus, expectedBotStatus) => {
      const qb = createQb([
        {
          id: 1,
          order_code: 'SO-COV23-01',
          customer_id: 10,
          customer_name: 'Khách hàng Test 01',
          order_date: '2026-12-01',
          delivery_date: '2026-12-10',
          status: systemStatus,
          payment_status: 'UNPAID',
          total_amount: '150000',
          paid_amount: '0',
          assigned_to: null,
          note: '',
          items: [],
        },
      ]);
      mockOrderRepo.createQueryBuilder.mockReturnValue(qb);

      const orders = await service.getOrders({});

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(orders).toHaveLength(1);
      expect(orders[0].status).toBe(expectedBotStatus);
      expect(orders[0].assigned_to).toBeNull();
    });
  });

  describe('getOrderDetail', () => {
    it('throws NotFoundException for non-existent order id', async () => {
      mockOrderRepo.findOne.mockResolvedValue(null);

      await expect(service.getOrderDetail(0)).rejects.toThrow(NotFoundException);
    });

    it('formats assigned_to full_name and handles empty items array', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 22,
        order_code: 'SO-COV23-22',
        customer_id: 2,
        customer_name: 'Khách hàng Test 02',
        status: SalesOrderStatus.PLANNED,
        payment_status: 'DEPOSITED',
        total_amount: '0',
        paid_amount: '0',
        assigned_to: { full_name: 'Nhân viên Test 01' },
        note: null,
        items: [],
      });

      const detail = await service.getOrderDetail(22);

      expect(detail.status).toBe('ready');
      expect(detail.assigned_to).toBe('Nhân viên Test 01');
      expect(detail.items).toEqual([]);
    });
  });

  describe('getInventory', () => {
    it('returns empty array when no stock rows exist and no filters provided', async () => {
      const qb = createQb([]);
      mockStockRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getInventory({});

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(mockProductRepo.find).not.toHaveBeenCalled();
      expect(mockMaterialRepo.find).not.toHaveBeenCalled();
      expect(res).toEqual([]);
    });

    it('caps returned items at 100 and leaves missing product metadata unset', async () => {
      const rows = Array.from({ length: 105 }, (_, idx) => ({
        item_type: 'PRODUCT',
        item_id: idx + 1,
        warehouse_code: 'KHO_01',
        quantity: idx === 0 ? '-5' : '10',
      }));
      const qb = createQb(rows);
      mockStockRepo.createQueryBuilder.mockReturnValue(qb);
      mockProductRepo.find.mockResolvedValue([]);

      const all = await service.getInventory({});
      expect(all).toHaveLength(100);
      expect(all[0].item_name).toBeUndefined();

      const lowStock = await service.getInventory({ low_stock: 'true' });
      expect(lowStock).toHaveLength(1);
      expect(lowStock[0].total_stock).toBe(-5);
    });
  });

  describe('getMrpNeeds', () => {
    it('applies optional filters and handles empty or non-array mrp_data with sufficient/shortage status', async () => {
      const qb = createQb([
        {
          id: 10,
          name: 'Kế hoạch Test 01',
          status: 'DRAFT',
          mrp_data: null,
        },
        {
          id: 11,
          name: 'Kế hoạch Test 02',
          status: 'CONFIRMED',
          mrp_data: [
            {
              material_id: 1,
              material_code: 'NPL-01',
              material_name: 'Vải Test 01',
              gross_requirement: '100',
              available_stock: '120',
              net_requirement: '0',
              unit: 'Mét',
              wastage_percent: undefined,
              supplier_name: 'NCC Test 01',
            },
            {
              material_id: 2,
              material_code: 'NPL-02',
              material_name: 'Chỉ Test 02',
              gross_requirement: '50',
              available_stock: '10',
              net_requirement: '40',
              unit: 'Cuộn',
              wastage_percent: '5',
              supplier_name: 'NCC Test 02',
            },
          ],
        },
      ]);
      mockPlanRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getMrpNeeds({ pfo_id: 11, plan_status: 'CONFIRMED' });

      expect(qb.andWhere).toHaveBeenCalledWith('plan.id = :pfoId', { pfoId: 11 });
      expect(qb.andWhere).toHaveBeenCalledWith('plan.status = :status', { status: 'CONFIRMED' });
      expect(res[0]).toEqual({
        pfo_id: 10,
        plan_name: 'Kế hoạch Test 01',
        plan_status: 'DRAFT',
        materials: [],
      });
      expect(res[1].materials[0]).toMatchObject({
        wastage_percent: 0,
        status: 'sufficient',
      });
      expect(res[1].materials[1]).toMatchObject({
        wastage_percent: 5,
        status: 'shortage',
      });
    });
  });

  describe('getCustomers', () => {
    it('supports unfiltered query and formats customer numbers and nullable assigned_to', async () => {
      const qb = createQb([
        {
          id: 1,
          code: 'KH-01',
          name: 'Khách hàng Test 01',
          type: 'VIP',
          phone: '0900000001',
          email: 'khach01@example.com',
          address: 'Số 1 Đường Test',
          tax_code: '0100000001',
          credit_limit: '5000000',
          current_debt: '0',
          lead_status: 'QUALIFIED',
          lead_source: 'WEB',
          potential_value: '10000000',
          assigned_to: { full_name: 'NV Kinh Doanh Test 01' },
        },
        {
          id: 2,
          code: 'KH-02',
          name: 'Khách hàng Test 02',
          type: 'NORMAL',
          phone: '0900000002',
          email: 'khach02@example.com',
          address: '',
          tax_code: '',
          credit_limit: '0',
          current_debt: '0',
          lead_status: 'NEW',
          lead_source: 'DIRECT',
          potential_value: '0',
          assigned_to: null,
        },
      ]);
      mockCustomerRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getCustomers({});

      expect(qb.andWhere).not.toHaveBeenCalled();
      expect(res[0]).toMatchObject({
        name: 'Khách hàng Test 01',
        credit_limit: 5000000,
        current_debt: 0,
        potential_value: 10000000,
        assigned_to_name: 'NV Kinh Doanh Test 01',
      });
      expect(res[1].assigned_to_name).toBeNull();
    });
  });
});
