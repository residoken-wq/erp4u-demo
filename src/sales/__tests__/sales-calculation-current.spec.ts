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
        client_request_id: 'REQ-CALC-1',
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
        client_request_id: 'REQ-CALC-2',
        items: [{ product_id: 3, quantity: 0.001 }],
        payments: [{ method: 'CASH', amount: 1 }],
      });

      expect(order.items[0].quantity).toBe(0.001);
      expect(order.items[0].subtotal).toBe(1);
      expect(order.total_amount).toBe(1);
    });

    it('EINV-MATCH: tạo nháp hóa đơn VAT trừ chiết khấu, có dòng phí vận chuyển và khớp tổng đơn bán', async () => {
      // Ví dụ GAP-CHECK11: 1 x 1.000.000, CK 100.000, VAT 10%, phí 20.000 -> đơn bán 1.010.000, hóa đơn nháp 1.010.000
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
        totalAmount: 918182,
        vatAmount: 91818,
        grandTotal: 1010000,
      });
      expect(res.newInvoice.grandTotal).toBe(orderTotals.totalAmount);
    });

    describe('issueVatInvoice với payload giống giao diện (luôn gửi { items })', () => {
      // 2 x 5.000, CK 1.000, VAT 10%, phí ship 500 -> tổng đơn 10.400
      const makeOrder = (extra: Partial<SalesOrder> = {}): Partial<SalesOrder> => ({
        id: 60,
        order_code: 'SO-TEST-UI-01',
        status: SalesOrderStatus.SO_PENDING,
        payment_status: PaymentStatus.UNPAID,
        vat_company_name: 'Công ty Test 01',
        vat_rate: 10,
        discount_amount: 1000,
        shipping_fee: 500,
        total_amount: '10400.00' as any,
        vat_invoice_data: null as any,
        items: [
          {
            id: 7,
            sku: 'SKU-TEST-UI',
            quantity: '2.00' as any,
            unit_price: '5000.00' as any,
            subtotal: 10000,
            product: { id: 7, sku: 'SKU-TEST-UI', name: 'Sản phẩm Test UI', unit: 'Cái' } as any,
          } as any,
        ],
        ...extra,
      });
      // Giống confirmIssueInvoiceDraft trong SalesOrderDetail.tsx
      const uiItem = (quantity: number, extra: Record<string, unknown> = {}) => ({
        id: 7,
        key: 'draft-0',
        sku: 'SKU-TEST-UI',
        productName: 'Sản phẩm Test UI',
        unit: 'Cái',
        unit_price: 5000,
        order_quantity: 2,
        already_invoiced_quantity: 0,
        remaining_quantity: 2,
        quantity,
        total: quantity * 5000,
        ...extra,
      });

      it('đủ mọi dòng, đủ SL, chưa có hoá đơn: gồm chiết khấu tổng đơn và phí ship, tổng bằng tổng đơn', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder());
        const res = await service.issueVatInvoice(60, { items: [uiItem(2)] });

        expect(res.success).toBe(true);
        expect(res.newInvoice.grandTotal).toBe(10400);
        expect(res.newInvoice.items.map((i: any) => i.kind)).toEqual(['GOODS', 'DISCOUNT', 'SHIPPING']);
      });

      it('bỏ qua đơn giá, thuế suất, chiết khấu dòng do client gửi; lấy từ dòng đơn', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder());
        const res = await service.issueVatInvoice(60, {
          items: [uiItem(2, { unit_price: 1, vat_rate: 0, discount_amount: 5000, discount_rate: 50, total: 2 })],
        });

        expect(res.success).toBe(true);
        expect(res.newInvoice.grandTotal).toBe(10400);
        expect(res.newInvoice.items[0]).toMatchObject({ kind: 'GOODS', unit_price: 5000, total: 10000, vatRate: 10, vatAmount: 1000 });
      });

      it('xuất một phần SL: giữ cách cũ, không có chiết khấu tổng đơn và phí ship', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder());
        const res = await service.issueVatInvoice(60, { items: [uiItem(1)] });

        expect(res.success).toBe(true);
        expect(res.newInvoice).toMatchObject({ totalAmount: 5000, vatAmount: 500, grandTotal: 5500 });
        expect(res.newInvoice.items.map((i: any) => i.kind)).toEqual(['GOODS']);
      });

      it('đơn đã có hoá đơn còn hiệu lực: không cộng lại chiết khấu và phí ship; hoá đơn đã huỷ không tính', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder({
          vat_invoice_data: [{ ikey: 'SO-TEST-UI-01', invoiceStatus: 1 }] as any,
        }));
        const partial = await service.issueVatInvoice(60, { items: [uiItem(2)] });
        expect(partial.newInvoice.grandTotal).toBe(11000);

        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder({
          vat_invoice_data: [{ ikey: 'SO-TEST-UI-01', invoiceStatus: 5 }] as any,
        }));
        const whole = await service.issueVatInvoice(60, { items: [uiItem(2)] });
        expect(whole.newInvoice.grandTotal).toBe(10400);
      });

      describe('hoá đơn từng phần cuối', () => {
        const line = (id: number, sku: string, quantity = 1, unit_price = 10005) =>
          ({ id, sku, quantity, unit_price, product: { id, sku, name: `Hàng Test ${id}`, unit: 'Cái' } }) as any;
        const split = (extra: Partial<SalesOrder>) =>
          makeOrder({ discount_amount: 0, shipping_fee: 0, total_amount: 22011 as any, items: [line(1, 'SKU-A'), line(2, 'SKU-B')], ...extra });
        const prior = (sku: string, invoiceStatus: number, quantity = 1, grandTotal = 11006) =>
          ({ ikey: 'SO-TEST-UI-01', invoiceStatus, grandTotal, items: [{ kind: 'GOODS', sku, quantity }] });
        const issue = async (order: Partial<SalesOrder>, items: any[]) => {
          mockOrderRepo.findOne.mockResolvedValueOnce(order);
          return (await service.issueVatInvoice(60, { items })).newInvoice;
        };

        it('bù để tổng hai hoá đơn bằng tổng đơn', async () => {
          const inv = await issue(split({ vat_invoice_data: [prior('SKU-A', 1)] as any }), [{ id: 2, quantity: 1 }]);
          expect(inv.grandTotal).toBe(11005);
        });

        it.each([3, 5])('hoá đơn trước trạng thái %i không tính là đã xuất', async (status) => {
          const inv = await issue(split({ vat_invoice_data: [prior('SKU-A', status), prior('SKU-X', 1)] as any }), [{ id: 2, quantity: 1 }]);
          expect(inv.grandTotal).toBe(11006);
        });

        it('đơn có hai dòng trùng SKU: chỉ bù khi đã đủ tổng số lượng', async () => {
          const items = [line(1, 'SKU-A', 2), line(2, 'SKU-A', 1)];
          const total = 33017 as any;
          const notYet = await issue(split({ items, total_amount: total, vat_invoice_data: [prior('SKU-A', 1)] as any }), [{ id: 1, quantity: 1 }]);
          expect(notYet.grandTotal).toBe(11006);
          const done = await issue(split({ items, total_amount: total, vat_invoice_data: [prior('SKU-A', 1, 2, 22012)] as any }), [{ id: 2, quantity: 1 }]);
          expect(done.grandTotal).toBe(11005);
        });

        it('đơn VAT 0% không bị cộng thuế để bù', async () => {
          const inv = await issue(split({ vat_rate: 0, total_amount: 20011 as any, vat_invoice_data: [prior('SKU-A', 1, 1, 10005)] as any }), [{ id: 2, quantity: 1 }]);
          expect(inv).toMatchObject({ vatAmount: 0, grandTotal: 10005 });
        });
      });

      it('tổng đơn đã lưu khác tổng tính lại: trả lỗi 400, không tạo nháp', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder({ total_amount: 10500 }));
        mockOrderRepo.update.mockClear();

        await expect(service.issueVatInvoice(60, { items: [uiItem(2)] }))
          .rejects.toMatchObject({ status: 400, message: expect.stringContaining('khác tổng đơn đã lưu') });
        expect(mockOrderRepo.update).not.toHaveBeenCalled();
      });

      it('dòng không thuộc đơn hoặc SL vượt SL đơn: trả lỗi 400', async () => {
        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder());
        await expect(service.issueVatInvoice(60, { items: [{ id: 999, sku: 'SKU-KHAC', quantity: 1, unit_price: 1 }] }))
          .rejects.toMatchObject({ status: 400 });

        mockOrderRepo.findOne.mockResolvedValueOnce(makeOrder());
        await expect(service.issueVatInvoice(60, { items: [uiItem(3)] }))
          .rejects.toMatchObject({ status: 400 });
      });
    });

    it.skip('BUG: tổng header POS phải bằng tổng subtotal các dòng đã lưu (200 thay vì 201) và chặn SL dưới scale 2', async () => {
      const order = await service.posCheckout({
        client_request_id: 'REQ-CALC-3',
        items: [
          { product_id: 1, quantity: 1 },
          { product_id: 2, quantity: 1 },
        ],
        payments: [{ method: 'CASH', amount: 200 }],
      });
      const lineSum = order.items.reduce((s: number, i: any) => s + Number(i.subtotal), 0);
      expect(order.total_amount).toBe(lineSum);
    });
  });
});
