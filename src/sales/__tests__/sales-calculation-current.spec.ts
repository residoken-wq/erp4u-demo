jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { calculateOrderTotals } from '../sales-calculation.util';
import { calculateOrderTotals as calculateFrontendOrderTotals } from '../../../frontend/src/utils/salesCalculation';
import { EasyInvoiceService } from '../easyinvoice.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../sales-order.entity';
import { SalesOrderItem } from '../sales-order-item.entity';
import { Customer } from '../../customers/customer.entity';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { Transaction } from '../../finance/transaction.entity';

describe('Sales Calculation Current Behavior (TEST-COV12)', () => {
  describe('sales-calculation.util vs frontend/src/utils/salesCalculation', () => {
    it('làm tròn tổng hàng, chiết khấu cố định, VAT trên phần chịu thuế đã làm tròn và phí riêng về đồng', () => {
      // Ví dụ GAP-CHECK11: tổng hàng 104,6; CK cố định 0,6; VAT 10%; phí 0,4 -> BE lưu 114 (FE form thô: 114,8)
      const input = {
        items: [{ quantity: 1, unit_price: 104.6 }],
        discount_amount: 0.6,
        vat_rate: 10,
        shipping_fee: 0.4,
      };

      const beResult = calculateOrderTotals(input);
      const feResult = calculateFrontendOrderTotals(input);

      expect(beResult).toEqual({
        itemsSubtotal: 105,
        discountAmount: 1,
        taxableAmount: 104,
        vatAmount: 10,
        shippingFee: 0,
        totalAmount: 114,
      });
      expect(feResult).toEqual(beResult);
    });

    it('làm tròn chiết khấu theo tỷ lệ trên tổng hàng đã làm tròn rồi tính VAT trên tổng đã trừ chiết khấu', () => {
      // Ví dụ GAP-CHECK11: tổng thô 104,6 -> làm tròn 105; CK 10% = Math.round(10,5) = 11 -> chịu thuế 94; VAT 10% = 9 -> tổng 103
      const input = {
        items: [{ quantity: 1, unit_price: 104.6 }],
        discount_rate: 10,
        vat_rate: 10,
      };

      const beResult = calculateOrderTotals(input);
      const feResult = calculateFrontendOrderTotals(input);

      expect(beResult).toEqual({
        itemsSubtotal: 105,
        discountAmount: 11,
        taxableAmount: 94,
        vatAmount: 9,
        shippingFee: 0,
        totalAmount: 103,
      });
      expect(feResult).toEqual(beResult);
    });

    it('BE từ chối dòng có số lượng âm hoặc 0 bằng BadRequestException, còn đơn giá rỗng coi như 0', () => {
      expect(() =>
        calculateOrderTotals({
          items: [
            { quantity: 2, unit_price: 100000 },
            { quantity: -1, unit_price: 100000 },
          ],
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        calculateOrderTotals({
          items: [{ quantity: 0, unit_price: 100000 }],
        }),
      ).toThrow(BadRequestException);

      const beMissingPrice = calculateOrderTotals({
        items: [{ quantity: 3, unit_price: undefined }],
      });
      expect(beMissingPrice.itemsSubtotal).toBe(0);
      expect(beMissingPrice.totalAmount).toBe(0);

      expect(calculateFrontendOrderTotals({
        items: [
          { quantity: 2, unit_price: 100000 },
          { quantity: -1, unit_price: 100000 },
        ],
      }).totalAmount).toBe(100000);
    });

    it('FE và BE cho cùng kết quả khi chạy helper calculateOrderTotals với cùng bộ input', () => {
      const cases = [
        { items: [{ quantity: 1, unit_price: 1000000 }], discount_amount: 100000, vat_rate: 10, shipping_fee: 20000 },
        { items: [{ quantity: 1, unit_price: 100.49 }, { quantity: 1, unit_price: 100.49 }], discount_rate: 5, vat_rate: 8, shipping_fee: 1500.4 },
        { items: [{ quantity: 0.001, unit_price: 1000 }] },
      ];

      for (const c of cases) {
        expect(calculateFrontendOrderTotals(c)).toEqual(calculateOrderTotals(c));
      }
    });

    it.skip('BUG: từ chối dòng đơn bán có số lượng âm/0 hoặc thiếu đơn giá thay vì cộng vào tổng', () => {
      expect(() =>
        calculateOrderTotals({
          items: [
            { quantity: 2, unit_price: 100000 },
            { quantity: -1, unit_price: 100000 },
          ],
        }),
      ).toThrow();
    });

    it.skip('BUG: thống nhất quy tắc làm tròn tổng báo giá giữa form SalesOrderDetail FE (114,8) và BE (114)', () => {
      const input = {
        items: [{ quantity: 1, unit_price: 104.6 }],
        discount_amount: 0.6,
        vat_rate: 10,
        shipping_fee: 0.4,
      };
      expect(calculateOrderTotals(input).totalAmount).toBe(114.8);
    });
  });

  describe('SalesService createOrder, posCheckout & issueVatInvoice', () => {
    let service: SalesService;
    let mockOrderRepo: any;
    let mockItemRepo: any;
    let mockProductsService: any;
    let mockInventoryService: any;
    let mockSystemService: any;
    let mockCustomerRepo: any;
    let mockTransRepo: any;
    let mockStockRepo: any;
    let mockDataSource: any;
    let mockManager: any;

    beforeEach(() => {
      const savedOrders: any[] = [];
      mockCustomerRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách hàng Test 01' }),
      };
      mockStockRepo = {
        findOne: jest.fn().mockResolvedValue({ quantity: 1000 }),
      };

      const makeQb = () => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        leftJoin: jest.fn().mockReturnThis(),
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
        getMany: jest.fn().mockResolvedValue([]),
      });

      mockOrderRepo = {
        findOne: jest.fn().mockResolvedValue(null),
        create: jest.fn((o) => ({ id: savedOrders.length + 1, ...o })),
        save: jest.fn(async (o) => {
          const item = { id: o.id || savedOrders.length + 1, ...o };
          savedOrders.push(item);
          return item;
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
        createQueryBuilder: jest.fn(() => makeQb()),
        manager: null as any,
      };

      mockItemRepo = {
        create: jest.fn((i) => ({ id: Math.floor(Math.random() * 1000) + 1, ...i })),
        save: jest.fn(async (items) => items),
        createQueryBuilder: jest.fn(() => makeQb()),
      };

      mockTransRepo = {
        create: jest.fn((t) => ({ id: 1, ...t })),
        save: jest.fn(async (t) => ({ id: 1, ...t })),
        find: jest.fn().mockResolvedValue([]),
      };

      mockProductsService = {
        findOne: jest.fn(async (id) => ({
          id,
          sku: `SKU-${id}`,
          name: `Sản phẩm Test ${id}`,
          base_price: 100.49,
          cost_price: 0,
          product_type: 'STANDARD',
          unit: 'Cái',
        })),
        findOneBySku: jest.fn(async (sku) => ({
          id: 101,
          sku,
          name: `Sản phẩm ${sku}`,
          base_price: 100000,
          cost_price: 0,
          product_type: 'STANDARD',
          unit: 'Cái',
        })),
        getComboComponents: jest.fn().mockResolvedValue([]),
      };

      mockInventoryService = {
        adjustStock: jest.fn(async () => ({ id: 1 })),
        getStockQuantity: jest.fn().mockResolvedValue(1000),
      };

      mockSystemService = {
        getValue: jest.fn(async (key: string) => {
          if (key === 'POS_SHIFT_REQUIRED') return 'false';
          if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'false';
          if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
          return null;
        }),
        logAction: jest.fn(async () => ({})),
        getEasyInvoiceConfig: jest.fn().mockResolvedValue({}),
      };

      mockManager = {
        getRepository: jest.fn((entity: any) => {
          if (entity === Customer) return mockCustomerRepo;
          if (entity === InventoryStock) return mockStockRepo;
          if (entity === SalesOrder) return mockOrderRepo;
          if (entity === SalesOrderItem) return mockItemRepo;
          if (entity === Transaction) return mockTransRepo;
          return {
            findOne: jest.fn(),
            save: jest.fn(async (x) => x),
            create: jest.fn((x) => x),
          };
        }),
        create: jest.fn((_entity: any, data: any) => ({ ...data })),
        query: jest.fn(),
      };
      mockOrderRepo.manager = mockManager;

      mockDataSource = {
        options: { type: 'better-sqlite3' },
        transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(mockManager)),
      };

      const checklistRepo = {
        findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
        create: jest.fn((c) => ({ id: 1, ...c })),
        save: jest.fn(async (c) => ({ id: 1, ...c })),
      };
      const checklistItemRepo = {
        create: jest.fn((i) => ({ id: 1, ...i })),
        save: jest.fn(async (i) => i),
        find: jest.fn().mockResolvedValue([]),
      };

      const realEasyInvoice = new EasyInvoiceService(
        { request: jest.fn() } as any,
        mockSystemService,
        { guard: jest.fn().mockReturnValue(true) } as any,
      );

      service = new SalesService(
        mockOrderRepo,
        mockItemRepo,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        checklistRepo as any,
        checklistItemRepo as any,
        mockSystemService,
        mockTransRepo,
        {} as any,
        {} as any,
        {} as any,
        { delete: jest.fn() } as any,
        {} as any,
        mockCustomerRepo,
        mockProductsService,
        mockInventoryService,
        {} as any,
        { create: jest.fn() } as any,
        { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
        {} as any,
        realEasyInvoice,
        {} as any,
        undefined,
        undefined,
        undefined,
        { hasAny: jest.fn().mockResolvedValue(false) } as any,
        mockDataSource as any,
      );
    });

    it('createOrder từ chối dòng có SL âm hoặc 0 bằng BadRequestException', async () => {
      await expect(
        service.createOrder({
          customer_id: 1,
          customer_name: 'Khách hàng Test 01',
          items: [
            { sku: 'SKU-A', quantity: 2, unit_price: 100000 },
            { sku: 'SKU-B', quantity: -1, unit_price: 100000 },
          ],
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.createOrder({
          customer_id: 1,
          customer_name: 'Khách hàng Test 01',
          items: [{ sku: 'SKU-C', quantity: 0, unit_price: 50000 }],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('createOrder chặn tạo đơn mới cho khách hàng / sản phẩm đã ngừng sử dụng (DEL-SOFT)', async () => {
      mockCustomerRepo.findOne.mockResolvedValueOnce({ id: 1, code: 'KH-TEST-01', name: 'Khách hàng Test 01', is_active: false });
      const errCustomer: any = await service
        .createOrder({ customer_id: 1, customer_name: 'Khách hàng Test 01', items: [{ sku: 'SKU-A', quantity: 1, unit_price: 1000 }] })
        .catch((e) => e);
      expect(errCustomer).toBeInstanceOf(BadRequestException);
      expect(errCustomer.message).toContain('Khách hàng KH-TEST-01 đã ngừng sử dụng');

      mockProductsService.findOneBySku.mockResolvedValueOnce({ id: 102, sku: 'SKU-OFF', name: 'Sản phẩm Test ngừng', is_active: false });
      const errProduct: any = await service
        .createOrder({ customer_id: 1, items: [{ sku: 'SKU-OFF', quantity: 1, unit_price: 1000 }] })
        .catch((e) => e);
      expect(errProduct).toBeInstanceOf(BadRequestException);
      expect(errProduct.message).toContain('Sản phẩm SKU-OFF đã ngừng sử dụng');
    });

    it('tổng POS dòng lưu subtotal làm tròn từng dòng nhưng header tính từ tích thô rồi mới làm tròn', async () => {
      // Ví dụ GAP-CHECK11: hai dòng 1 x 100,49 -> subtotal mỗi dòng lưu 100 (tổng dòng 200), header tính từ 200,98 -> 201
      const order = await service.posCheckout({
        items: [
          { product_id: 1, quantity: 1 },
          { product_id: 2, quantity: 1 },
        ],
        payments: [{ method: 'CASH', amount: 201 }],
      });

      const savedSubtotals = order.items.map((i: any) => i.subtotal);
      const sumOfLineSubtotals = savedSubtotals.reduce((s: number, v: number) => s + v, 0);

      expect(savedSubtotals).toEqual([100, 100]);
      expect(sumOfLineSubtotals).toBe(200);
      expect(order.total_amount).toBe(201);
    });

    it('POS cho phép quantity 0.001 trong DTO tính ra subtotal 1 đồng trước khi DB scale(10,2) làm tròn thành 0.00', async () => {
      // Ví dụ GAP-CHECK11: SL 0,001 x 1.000 = 1 đồng trước lưu
      mockProductsService.findOne.mockResolvedValueOnce({
        id: 3,
        sku: 'SKU-3',
        name: 'Sản phẩm Test 3',
        base_price: 1000,
        cost_price: 0,
        product_type: 'STANDARD',
      });

      const order = await service.posCheckout({
        items: [{ product_id: 3, quantity: 0.001 }],
        payments: [{ method: 'CASH', amount: 1 }],
      });

      expect(order.items[0].quantity).toBe(0.001);
      expect(order.items[0].subtotal).toBe(1);
      expect(order.total_amount).toBe(1);
    });

    it('tạo nháp hóa đơn VAT tính VAT trên tổng giá × SL chưa trừ chiết khấu và bỏ qua phí vận chuyển', async () => {
      // Ví dụ GAP-CHECK11: 1 x 1.000.000, CK 100.000, VAT 10%, phí 20.000 -> đơn bán 1.010.000, hóa đơn nháp 1.100.000
      const orderEntity: Partial<SalesOrder> = {
        id: 50,
        order_code: 'SO-TEST-01',
        status: SalesOrderStatus.SO_PENDING,
        payment_status: PaymentStatus.UNPAID,
        vat_company_name: 'Công ty Test 01',
        vat_tax_code: '0100000001',
        vat_address: 'Địa chỉ Test',
        vat_email: 'ketoan@example.com',
        vat_rate: 10,
        discount_amount: 100000,
        shipping_fee: 20000,
        total_amount: 1010000,
        items: [
          {
            id: 1,
            sku: 'SKU-1M',
            quantity: 1,
            unit_price: 1000000,
            subtotal: 1000000,
            product: { id: 1, sku: 'SKU-1M', name: 'Sản phẩm 1M', unit: 'Cái' } as any,
          } as any,
        ],
      };

      const orderTotals = calculateOrderTotals({
        items: orderEntity.items,
        discount_amount: orderEntity.discount_amount,
        vat_rate: orderEntity.vat_rate,
        shipping_fee: orderEntity.shipping_fee,
      });
      expect(orderTotals.totalAmount).toBe(1010000);

      mockOrderRepo.findOne.mockResolvedValueOnce(orderEntity);
      const res = await service.issueVatInvoice(50);

      expect(res.success).toBe(true);
      expect(res.newInvoice).toMatchObject({
        totalAmount: 1000000,
        vatAmount: 100000,
        grandTotal: 1100000,
      });
    });

    it.skip('BUG: tổng header POS phải bằng tổng subtotal các dòng đã lưu (200 thay vì 201) và chặn SL dưới scale 2', async () => {
      const order = await service.posCheckout({
        items: [
          { product_id: 1, quantity: 1 },
          { product_id: 2, quantity: 1 },
        ],
        payments: [{ method: 'CASH', amount: 200 }],
      });
      const lineSum = order.items.reduce((s: number, i: any) => s + Number(i.subtotal), 0);
      expect(order.total_amount).toBe(lineSum);
    });

    it.skip('BUG: tạo nháp hóa đơn VAT phải trừ chiết khấu trước khi tính VAT và khớp tổng đơn bán (1.010.000 thay vì 1.100.000)', async () => {
      const res = await service.issueVatInvoice(50);
      expect(res.newInvoice?.grandTotal).toBe(1010000);
    });
  });
});
