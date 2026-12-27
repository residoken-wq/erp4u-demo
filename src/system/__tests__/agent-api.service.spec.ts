import { NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import { AgentApiService } from '../agent-api.service';
import { customerPhoneHash } from '../../customers/customer-phone-hash';
import { SalesOrderStatus } from '../../sales/sales-order.entity';

describe('AgentApiService', () => {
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
    mockOrderRepo = {
      createQueryBuilder: jest.fn(() => createQb()),
      findOne: jest.fn(),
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

  describe('getOrders', () => {
    it.each([
      ['pending', [SalesOrderStatus.QUOTATION, SalesOrderStatus.SO_PENDING, SalesOrderStatus.SO_CONFIRMED, SalesOrderStatus.SAMPLE_APPROVED]],
      ['processing', [SalesOrderStatus.DEPOSITED, SalesOrderStatus.IN_PRODUCTION]],
      ['ready', [SalesOrderStatus.PLANNED, SalesOrderStatus.PARTIAL_DELIVERY]],
      ['delivered', [SalesOrderStatus.DELIVERED, SalesOrderStatus.COMPLETED]],
      ['cancelled', [SalesOrderStatus.CANCELLED]],
    ])('filters simplified status "%s" to system statuses and applies deadline filters', async (status, expectedStatuses) => {
      const qb = createQb([]);
      mockOrderRepo.createQueryBuilder.mockReturnValue(qb);

      await service.getOrders({
        status,
        deadline_from: '2026-12-01',
        deadline_to: '2026-12-31',
      });

      expect(qb.andWhere).toHaveBeenCalledWith('order.status IN (:...statuses)', { statuses: expectedStatuses });
      expect(qb.andWhere).toHaveBeenCalledWith('order.delivery_date >= :from', { from: '2026-12-01' });
      expect(qb.andWhere).toHaveBeenCalledWith('order.delivery_date <= :to', { to: '2026-12-31' });
      expect(qb.take).toHaveBeenCalledWith(100);
    });

    it('filters by exact system status and formats order fields with status mapping', async () => {
      const qb = createQb([
        {
          id: 1,
          order_code: 'SO-TEST-01',
          customer_id: 10,
          customer_name: 'Khách hàng Test 01',
          order_date: '2026-12-01',
          delivery_date: '2026-12-10',
          status: SalesOrderStatus.IN_PRODUCTION,
          payment_status: 'PARTIAL',
          total_amount: '500000',
          paid_amount: '100000',
          assigned_to: { full_name: 'Nhân viên Test 01' },
          note: 'Ghi chú',
          items: [{ sku: 'SP-01', quantity: '10', unit_price: '50000', subtotal: '500000' }],
        },
        {
          id: 2,
          order_code: 'SO-TEST-02',
          customer_id: 11,
          customer_name: 'Khách hàng Test 02',
          status: 'UNKNOWN_STATUS',
          total_amount: '0',
          paid_amount: '0',
          assigned_to: null,
          items: [],
        },
      ]);
      mockOrderRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getOrders({ status: SalesOrderStatus.IN_PRODUCTION });

      expect(qb.andWhere).toHaveBeenCalledWith('order.status = :status', { status: SalesOrderStatus.IN_PRODUCTION });
      expect(res[0]).toMatchObject({
        order_code: 'SO-TEST-01',
        system_status: SalesOrderStatus.IN_PRODUCTION,
        status: 'processing',
        total_amount: 500000,
        paid_amount: 100000,
        assigned_to: 'Nhân viên Test 01',
        items: [{ sku: 'SP-01', quantity: 10, unit_price: 50000, subtotal: 500000 }],
      });
      expect(res[1].status).toBe('pending');
      expect(res[1].assigned_to).toBeNull();
    });
  });

  describe('getOrderDetail', () => {
    it('throws NotFoundException when order does not exist', async () => {
      mockOrderRepo.findOne.mockResolvedValue(null);

      await expect(service.getOrderDetail(404)).rejects.toThrow(NotFoundException);
    });

    it('aggregates warehouse stock per product and defaults to 0 for missing product master', async () => {
      mockOrderRepo.findOne.mockResolvedValue({
        id: 5,
        order_code: 'SO-TEST-05',
        customer_id: 1,
        customer_name: 'Khách hàng Test 01',
        status: SalesOrderStatus.DELIVERED,
        payment_status: 'PAID',
        total_amount: '200000',
        paid_amount: '200000',
        assigned_to: null,
        items: [
          { sku: 'SP-01', quantity: '2', unit_price: '100000', subtotal: '200000' },
          { sku: 'SP-MISSING', quantity: '0', unit_price: '0', subtotal: '0' },
        ],
      });
      mockProductRepo.find.mockResolvedValue([
        { id: 100, sku: 'SP-01', name: 'Sản phẩm Test 01', unit: 'Cái' },
      ]);
      mockStockRepo.find.mockResolvedValue([
        { item_type: 'PRODUCT', item_id: 100, quantity: '15' },
        { item_type: 'PRODUCT', item_id: 100, quantity: '5' },
      ]);

      const detail = await service.getOrderDetail(5);

      expect(mockProductRepo.find).toHaveBeenCalledWith({ where: { sku: In(['SP-01', 'SP-MISSING']) } });
      expect(mockStockRepo.find).toHaveBeenCalledWith({ where: { item_type: 'PRODUCT', item_id: In([100]) } });
      expect(detail.status).toBe('delivered');
      expect(detail.items).toEqual([
        {
          sku: 'SP-01',
          product_name: 'Sản phẩm Test 01',
          unit: 'Cái',
          quantity: 2,
          unit_price: 100000,
          subtotal: 200000,
          warehouse_stock: 20,
        },
        {
          sku: 'SP-MISSING',
          product_name: '',
          unit: '',
          quantity: 0,
          unit_price: 0,
          subtotal: 0,
          warehouse_stock: 0,
        },
      ]);
    });
  });

  describe('getInventory', () => {
    it('aggregates stock across warehouses, attaches product & material metadata, and supports low_stock filter', async () => {
      const qb = createQb([
        { item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_TP', quantity: '12' },
        { item_type: 'PRODUCT', item_id: 1, warehouse_code: 'KHO_2', quantity: '8' },
        { item_type: 'MATERIAL', item_id: 2, warehouse_code: 'KHO_NPL', quantity: '0' },
        { item_type: 'MATERIAL', item_id: 999, warehouse_code: 'KHO_NPL', quantity: '5' },
      ]);
      mockStockRepo.createQueryBuilder.mockReturnValue(qb);
      mockProductRepo.find.mockResolvedValue([{ id: 1, sku: 'SP-01', name: 'Áo Test', unit: 'Cái' }]);
      mockMaterialRepo.find.mockResolvedValue([{ id: 2, code: 'NPL-02', name: 'Vải Test', unit: 'Mét' }]);

      const all = await service.getInventory({ type: 'PRODUCT' });
      expect(qb.andWhere).toHaveBeenCalledWith('stock.item_type = :type', { type: 'PRODUCT' });
      expect(all).toHaveLength(3);
      expect(all[0]).toMatchObject({
        item_type: 'PRODUCT',
        item_id: 1,
        item_code: 'SP-01',
        item_name: 'Áo Test',
        unit: 'Cái',
        total_stock: 20,
        by_warehouse: [
          { warehouse_code: 'KHO_TP', quantity: 12 },
          { warehouse_code: 'KHO_2', quantity: 8 },
        ],
      });
      expect(all[1]).toMatchObject({
        item_type: 'MATERIAL',
        item_code: 'NPL-02',
        total_stock: 0,
      });

      const lowStockOnly = await service.getInventory({ low_stock: 'true' });
      expect(lowStockOnly).toHaveLength(1);
      expect(lowStockOnly[0].item_id).toBe(2);
    });

    it('skips product/material lookups when stock list is empty and caps output at 100 items', async () => {
      const emptyQb = createQb([]);
      mockStockRepo.createQueryBuilder.mockReturnValue(emptyQb);
      expect(await service.getInventory({})).toEqual([]);
      expect(mockProductRepo.find).not.toHaveBeenCalled();
      expect(mockMaterialRepo.find).not.toHaveBeenCalled();

      const manyStocks = Array.from({ length: 120 }, (_, i) => ({
        item_type: 'PRODUCT',
        item_id: i + 1,
        warehouse_code: 'KHO_TP',
        quantity: '1',
      }));
      mockStockRepo.createQueryBuilder.mockReturnValue(createQb(manyStocks));
      const capped = await service.getInventory({});
      expect(capped).toHaveLength(100);
    });
  });

  describe('getMrpNeeds', () => {
    it('filters by pfo_id & plan_status and classifies shortage vs sufficient materials', async () => {
      const qb = createQb([
        {
          id: 7,
          name: 'Plan Test 07',
          status: 'DRAFT',
          mrp_data: [
            {
              material_id: 1,
              material_code: 'NPL-01',
              material_name: 'Vải A',
              gross_requirement: 100,
              available_stock: 40,
              net_requirement: 60,
              unit: 'm',
              supplier_name: 'NCC Test 01',
            },
            {
              material_id: 2,
              material_code: 'NPL-02',
              material_name: 'Chỉ B',
              gross_requirement: 50,
              available_stock: 50,
              net_requirement: 0,
              unit: 'cuộn',
              wastage_percent: 5,
            },
          ],
        },
        {
          id: 8,
          name: 'Plan No MRP',
          status: 'DRAFT',
          mrp_data: null,
        },
      ]);
      mockPlanRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getMrpNeeds({ pfo_id: 7, plan_status: 'DRAFT' });

      expect(qb.andWhere).toHaveBeenCalledWith('plan.id = :pfoId', { pfoId: 7 });
      expect(qb.andWhere).toHaveBeenCalledWith('plan.status = :status', { status: 'DRAFT' });
      expect(res[0].materials[0]).toMatchObject({ status: 'shortage', wastage_percent: 0 });
      expect(res[0].materials[1]).toMatchObject({ status: 'sufficient', wastage_percent: 5 });
      expect(res[1].materials).toEqual([]);
    });
  });

  describe('getCustomers', () => {
    it('filters by type & search and formats customer records', async () => {
      const qb = createQb([
        {
          id: 1,
          code: 'KH-01',
          name: 'Khách hàng Test 01',
          type: 'B2B',
          phone: '0900000001',
          email: 'test01@example.com',
          address: 'Số 1 Đường Test',
          tax_code: '0100000001',
          credit_limit: '10000000',
          current_debt: '2500000',
          lead_status: 'QUALIFIED',
          lead_source: 'REFERRAL',
          potential_value: '50000000',
          assigned_to: { full_name: 'Sales Test 01' },
        },
        {
          id: 2,
          code: 'KH-02',
          name: 'Khách hàng Test 02',
          credit_limit: 0,
          current_debt: 0,
          potential_value: 0,
          assigned_to: null,
        },
      ]);
      mockCustomerRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.getCustomers({ type: 'B2B', search: 'Test' });

      expect(qb.andWhere).toHaveBeenCalledWith('customer.type = :type', { type: 'B2B' });
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(customer.name ILIKE :search OR customer.phone_hash = :phoneHash)',
        { search: '%Test%', phoneHash: null },
      );
      expect(res[0]).toMatchObject({
        name: 'Khách hàng Test 01',
        email: 'test01@example.com',
        phone: '0900000001',
        credit_limit: 10000000,
        current_debt: 2500000,
        potential_value: 50000000,
        assigned_to_name: 'Sales Test 01',
      });
      expect(res[1].assigned_to_name).toBeNull();

      await service.getCustomers({ search: '+84 900 000 001' });

      expect(qb.andWhere).toHaveBeenLastCalledWith(
        '(customer.name ILIKE :search OR customer.phone_hash = :phoneHash)',
        { search: '%+84 900 000 001%', phoneHash: customerPhoneHash('0900000001') },
      );
    });
  });
});
