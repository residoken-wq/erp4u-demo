jest.mock('../../inventory/inventory-lock.helper', () => require('../../inventory/__tests__/mock-warehouse-locks').mockWarehouseLockQueries());

import { randomUUID } from 'crypto';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SalesService, escapeSqlLikePattern } from '../sales.service';
import { PosCheckoutDto } from '../dto/pos-checkout.dto';
import { TenantContext } from '../../common/tenancy/tenant-context';
import { SalesOrderStatus, PaymentStatus } from '../sales-order.entity';
import { BadRequestException } from '@nestjs/common';
import { Customer } from '../../customers/customer.entity';
import { InventoryService } from '../../inventory/inventory.service';
import { InventoryStock } from '../../inventory/inventory-stock.entity';
import { SalesOrder } from '../sales-order.entity';
import { SalesOrderItem, BookingStatus } from '../sales-order-item.entity';
import { Transaction } from '../../finance/transaction.entity';
import { Product } from '../../products/product.entity';
import { POS_CHECKOUT_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';

describe('POS Checkout Transactional Flow (TASK SALES-R1-r2)', () => {
  let service: SalesService;
  let mockOrderRepo: any;
  let mockItemRepo: any;
  let mockProductsService: any;
  let mockInventoryService: any;
  let mockSystemService: any;
  let mockTransRepo: any;
  let mockDataSource: any;
  let mockManager: any;
  let mockStockRepo: any;
  let mockCustomerRepo: any;
  let mockPermCache: any;

  beforeEach(() => {
    mockCustomerRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 10, name: 'Khách VIP' }),
    };

    mockStockRepo = {
      findOne: jest.fn().mockResolvedValue({ quantity: 100 }),
    };

    mockPermCache = {
      hasAny: jest.fn().mockResolvedValue(true),
    };

    const savedOrders: any[] = [];
    mockOrderRepo = {
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((o) => ({ id: savedOrders.length + 1, ...o })),
      save: jest.fn(async (o) => {
        const item = { id: o.id || savedOrders.length + 1, ...o };
        savedOrders.push(item);
        return item;
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
      })),
    };

    mockItemRepo = {
      create: jest.fn((i) => ({ id: Math.floor(Math.random() * 1000), ...i })),
      save: jest.fn(async (i) => i),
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
        name: `Sản phẩm ${id}`,
        base_price: 50000,
        product_type: 'STANDARD',
      })),
      findOneBySku: jest.fn(async (sku) => ({
        id: 101,
        sku,
        name: `Sản phẩm ${sku}`,
        base_price: 50000,
        product_type: 'STANDARD',
      })),
      getComboComponents: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
    };

    mockInventoryService = {
      adjustStock: jest.fn(async () => ({})),
      getAllStocks: jest.fn().mockResolvedValue([]),
      getStockQuantity: jest.fn().mockResolvedValue(100),
    };

    mockSystemService = {
      getValue: jest.fn(async (key: string) => {
        if (key === 'POS_SHIFT_REQUIRED') return 'false';
        if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'false';
        if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
        return null;
      }),
      logAction: jest.fn(async () => ({})),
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
      query: jest.fn(),
    };

    mockDataSource = {
      options: { type: 'better-sqlite3' },
      transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => {
        return await cb(mockManager);
      }),
    };

    const mockChecklistRepo = {
      findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }),
      create: jest.fn((c) => ({ id: 1, ...c })),
      save: jest.fn(async (c) => ({ id: 1, ...c })),
      delete: jest.fn(),
    };
    const mockChecklistItemRepo = {
      create: jest.fn((i) => ({ id: 1, ...i })),
      save: jest.fn(async (i) => i),
      delete: jest.fn(),
      find: jest.fn().mockResolvedValue([]),
    };

    service = new SalesService(
      mockOrderRepo,
      mockItemRepo,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      mockChecklistRepo as any,
      mockChecklistItemRepo as any,
      mockSystemService,
      mockTransRepo,
      {} as any,
      {} as any,
      {} as any,
      { delete: jest.fn() } as any,
      {} as any,
      {} as any,
      mockProductsService,
      mockInventoryService,
      {} as any,
      { create: jest.fn() } as any,
      { createSOProject: jest.fn(), cancelSOProject: jest.fn() } as any,
      {} as any,
      {} as any,
      {} as any,
      undefined,
      undefined,
      undefined,
      mockPermCache,
      mockDataSource as any,
    );
  });

  describe('POS Checkout Success Flow', () => {
    it('locks the SO prefix first, then products and stock by ascending id before deductions', async () => {
      const events: string[] = [];
      mockDataSource.options.type = 'postgres';
      mockManager.query.mockImplementation(async (sql: string, params: unknown[]) => {
        if (sql.includes('pg_advisory_xact_lock') && /^SO-\d{4}-$/.test(String(params[1]))) {
          events.push('SO');
        }
      });
      const originalGetRepository = mockManager.getRepository.getMockImplementation();
      mockManager.getRepository.mockImplementation(entity => entity === Product ? {
        findOne: jest.fn(async ({ where: { id }, lock }) => {
          if (lock) events.push(`product:${id}`);
          return { id };
        }),
      } : originalGetRepository(entity));
      mockStockRepo.findOne.mockImplementation(async ({ where, lock }) => {
        if (lock) events.push(`stock:${where.item_id}`);
        return { quantity: 100 };
      });
      mockInventoryService.lockStocksInOrder = InventoryService.prototype.lockStocksInOrder;
      mockInventoryService.adjustStock.mockImplementation(async (_kind, _type, id) => {
        events.push(`deduct:${id}`);
      });

      await service.posCheckout({
        client_request_id: 'REQ-LOCK-ORDER',
        items: [{ product_id: 20, quantity: 1 }, { product_id: 10, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 100000 }],
      });

      expect(events).toEqual(['SO', 'product:10', 'product:20', 'stock:10', 'stock:20', 'deduct:20', 'deduct:10']);
    });

    it('creates 1 order (COMPLETED, PAID) + receipts + inventory deducted', async () => {
      const dto = {
        customer_name: 'Khách lẻ Test',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 2 }],
        payments: [{ method: 'CASH', amount: 100000 }],
        client_request_id: 'REQ-SUCCESS-01',
      };

      const result = await service.posCheckout(dto, { id: 11, username: 'cashier1' });

      expect(result).toBeDefined();
      expect(result.status).toBe(SalesOrderStatus.COMPLETED);
      expect(result.payment_status).toBe(PaymentStatus.PAID);
      expect(result.paid_amount).toBe(100000);
      expect(result.total_amount).toBe(100000);
      expect(result.pos_shift_id).toBeNull();
      expect(result.assigned_to_id).toBe(11);
      expect(result.items[0].expected_cost_snapshot).toMatchObject({
        captured_on: 'POS', price_source: 'PRODUCT_COST_PRICE', booked_quantity: 2, production_quantity: 0,
        components: [{ type: 'STOCK', quantity: 2, unit_price: null, estimated: true }],
      });

      // Verify transaction / receipt created
      expect(mockTransRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'INCOME',
          status: 'COMPLETED',
          amount: 100000,
          payment_method: 'CASH',
          reference_code: expect.any(String),
          partner_name: 'Khách lẻ Test',
        }),
      );
      expect(mockTransRepo.save).toHaveBeenCalled();

      // Verify stock export deducted in KHO_TP within transaction manager
      expect(mockInventoryService.adjustStock).toHaveBeenCalledWith(
        'EXPORT',
        'PRODUCT',
        101,
        2,
        'POS-CHECKOUT',
        expect.any(String),
        'KHO_TP',
        'cashier1',
        mockManager,
      );
    });
  });

  describe('POS Checkout Fail Midway & Rollback', () => {
    it('rolls back completely when stock deduction fails on item 2', async () => {
      // First item succeeds, second item fails during adjustStock
      mockInventoryService.adjustStock
        .mockResolvedValueOnce({}) // item 1 succeeds
        .mockRejectedValueOnce(new Error('Lỗi trừ kho vật lý')); // item 2 fails

      const dto = {
        customer_name: 'Khách lẻ Test',
        items: [
          { product_id: 101, sku: 'SKU-101', quantity: 1 },
          { product_id: 102, sku: 'SKU-102', quantity: 1 },
        ],
        payments: [{ method: 'CASH', amount: 100000 }],
        client_request_id: 'REQ-FAIL-01',
      };

      await expect(service.posCheckout(dto, { username: 'cashier1' })).rejects.toThrow(
        BadRequestException,
      );

      // Verify order save did not complete after failure
      expect(mockTransRepo.save).not.toHaveBeenCalled();
    });
  });

  describe('Negative stock policy check', () => {
    it('throws 400 and prevents checkout when stock is insufficient and ALLOW_NEGATIVE_STOCK_POS=false', async () => {
      mockInventoryService.getStockQuantity.mockResolvedValueOnce(2); // only 2 in stock
      mockSystemService.getValue.mockImplementation(async (key: string) => {
        if (key === 'POS_SHIFT_REQUIRED') return 'false';
        if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'false';
        if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
        return null;
      });

      const dto = {
        customer_name: 'Khách lẻ',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 10 }], // requested 10
        payments: [{ method: 'CASH', amount: 500000 }],
        client_request_id: 'REQ-STOCK-01',
      };

      await expect(service.posCheckout(dto)).rejects.toThrow(BadRequestException);
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('allows checkout when ALLOW_NEGATIVE_STOCK_POS=true even if stock is insufficient', async () => {
      mockInventoryService.getStockQuantity.mockResolvedValueOnce(2);
      mockSystemService.getValue.mockImplementation(async (key: string) => {
        if (key === 'POS_SHIFT_REQUIRED') return 'false';
        if (key === 'ALLOW_NEGATIVE_STOCK_POS') return 'true';
        if (key === 'POS_MAX_DISCOUNT_RATE') return '10';
        return null;
      });

      const dto = {
        customer_name: 'Khách lẻ',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 10 }],
        payments: [{ method: 'CASH', amount: 500000 }],
        client_request_id: 'REQ-STOCK-ALLOW-01',
      };

      const result = await service.posCheckout(dto);
      expect(result.status).toBe(SalesOrderStatus.COMPLETED);
      expect(mockInventoryService.adjustStock).toHaveBeenCalled();
    });
  });

  describe('Idempotency with client_request_id', () => {
    it('returns existing order on duplicate client_request_id without creating a new order', async () => {
      mockDataSource.options.type = 'postgres';
      const dto = {
        customer_name: 'Khách lẻ Test Idempotency',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: 'IDEMPOTENCY-KEY-001',
      };

      const order1 = await service.posCheckout(dto);
      expect(order1).toBeDefined();
      expect(mockManager.query).toHaveBeenCalledWith(
        "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        [POS_CHECKOUT_LOCK_NAMESPACE, dto.client_request_id],
      );

      const order2 = await service.posCheckout(dto);
      expect(order2).toBe(order1);

      // Inventory adjust was called only once for the first execution
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });

    it('isolates posIdempotencyCache by user within the same tenant', async () => {
      const requestId = randomUUID();
      const tenant = { tenantId: 'tenant-alpha', schema: 'tenant_alpha' };

      const orderUser1 = await TenantContext.run(tenant, () =>
        service.posCheckout(
          {
            items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
            payments: [{ method: 'CASH', amount: 50000 }],
            client_request_id: requestId,
          },
          { id: 101, username: 'cashier-a' },
        ),
      );

      const orderUser2 = await TenantContext.run(tenant, () =>
        service.posCheckout(
          {
            items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
            payments: [{ method: 'CASH', amount: 50000 }],
            client_request_id: requestId,
          },
          { id: 202, username: 'cashier-b' },
        ),
      );

      expect(orderUser2).not.toBe(orderUser1);
      expect(orderUser2.id).not.toBe(orderUser1.id);
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(2);
    });

    it('isolates posIdempotencyCache by tenant for the same user and client_request_id', async () => {
      const requestId = randomUUID();
      const actor = { id: 101, username: 'cashier-a' };

      const orderTenantA = await TenantContext.run(
        { tenantId: 'tenant-alpha', schema: 'tenant_alpha' },
        () =>
          service.posCheckout(
            {
              items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
              payments: [{ method: 'CASH', amount: 50000 }],
              client_request_id: requestId,
            },
            actor,
          ),
      );

      const orderTenantB = await TenantContext.run(
        { tenantId: 'tenant-beta', schema: 'tenant_beta' },
        () =>
          service.posCheckout(
            {
              items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
              payments: [{ method: 'CASH', amount: 50000 }],
              client_request_id: requestId,
            },
            actor,
          ),
      );

      expect(orderTenantB).not.toBe(orderTenantA);
      expect(orderTenantB.id).not.toBe(orderTenantA.id);
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(2);
    });

    it('returns cached order on retry by the same user in the same tenant', async () => {
      const requestId = randomUUID();
      const tenant = { tenantId: 'tenant-alpha', schema: 'tenant_alpha' };
      const actor = { id: 101, username: 'cashier-a' };
      const dto = {
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: requestId,
      };

      const first = await TenantContext.run(tenant, () => service.posCheckout(dto, actor));
      const retry = await TenantContext.run(tenant, () => service.posCheckout(dto, actor));

      expect(retry).toBe(first);
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });

    it('skips in-memory cache and relies on DB lookup when tenant cannot be resolved', async () => {
      const prevStrict = process.env.TENANCY_STRICT;
      process.env.TENANCY_STRICT = 'true';
      try {
        const requestId = randomUUID();
        const actor = { id: 101, username: 'cashier-a' };
        const dto = {
          items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
          payments: [{ method: 'CASH', amount: 50000 }],
          client_request_id: requestId,
        };

        const first = await service.posCheckout(dto, actor);
        mockOrderRepo.findOne.mockResolvedValueOnce(first);

        const second = await service.posCheckout(dto, actor);
        expect(second).toBe(first);
        expect(mockOrderRepo.findOne).toHaveBeenCalledTimes(2);
        expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(1);
      } finally {
        if (prevStrict === undefined) {
          delete process.env.TENANCY_STRICT;
        } else {
          process.env.TENANCY_STRICT = prevStrict;
        }
      }
    });

    it('uses ESCAPE backslash in DB LIKE query and escapes %, _, \\ characters', async () => {
      expect(escapeSqlLikePattern('abc_%\\123')).toBe('abc\\_\\%\\\\123');

      const requestId = randomUUID();
      await TenantContext.run({ tenantId: 'tenant-alpha', schema: 'tenant_alpha' }, () =>
        service.posCheckout(
          {
            items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
            payments: [{ method: 'CASH', amount: 50000 }],
            client_request_id: requestId,
          },
          { id: 101, username: 'cashier-a' },
        ),
      );

      expect(mockOrderRepo.findOne).toHaveBeenCalledTimes(1);
      const findArg = mockOrderRepo.findOne.mock.calls[0][0];
      const paymentNoteOperator = findArg.where[0].payment_note;
      expect(paymentNoteOperator.type).toBe('raw');
      expect(paymentNoteOperator.getSql('order.payment_note')).toContain("LIKE :clientRequestPattern ESCAPE '\\'");
      expect(paymentNoteOperator.objectLiteralParameters).toEqual({
        clientRequestPattern: `%[client_request_id:${requestId}]%`,
      });
    });
  });

  describe('Payment validation', () => {
    it('throws 400 when payments are missing or total paid is less than final total', async () => {
      const dtoNoPayments = {
        client_request_id: 'REQ-NO-PAYMENT',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [],
      };
      await expect(service.posCheckout(dtoNoPayments as any)).rejects.toThrow(
        BadRequestException,
      );

      const dtoInsufficientPayment = {
        client_request_id: 'REQ-UNDERPAID',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 2 }], // 100,000
        payments: [{ method: 'CASH', amount: 40000 }], // only 40,000
      };
      await expect(service.posCheckout(dtoInsufficientPayment as any)).rejects.toThrow(
        BadRequestException,
      );
    });
  });

  describe('Server pricing enforcement', () => {
    it('ignores client unit_price for regular user and uses server base_price', async () => {
      mockPermCache.hasAny.mockResolvedValue(false);
      const dto = {
        client_request_id: 'REQ-STAFF-PRICE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1, unit_price: 1000 }], // Client says 1,000
        payments: [{ method: 'CASH', amount: 1000 }], // Client only pays 1,000, but server base_price is 50,000
      };

      // Regular staff should not be able to override price, so total is 50,000 and 1,000 is insufficient
      await expect(
        service.posCheckout(dto as any, { role: 'staff', username: 'staff1', groupId: 2 }),
      ).rejects.toThrow(/Số tiền thanh toán không đủ/);
    });

    it('uses server base_price when user has username: admin but does not have price override permission', async () => {
      mockPermCache.hasAny.mockResolvedValue(false);

      const dto = {
        client_request_id: 'REQ-ADMIN-PRICE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1, unit_price: 1000 }], // Client says 1,000
        payments: [{ method: 'CASH', amount: 1000 }], // Pays 1,000, server price 50,000
      };

      // User has username 'admin' but no SALES:update permission in their group -> server base_price must be used
      await expect(
        service.posCheckout(dto as any, { role: 'admin', username: 'admin', groupId: 99 }),
      ).rejects.toThrow(/Số tiền thanh toán không đủ/);
    });

    it('allows client unit_price when user has price override permission', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);

      const dto = {
        customer_name: 'Khách VIP',
        client_request_id: 'REQ-OVERRIDE-PRICE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1, unit_price: 30000 }],
        payments: [{ method: 'CASH', amount: 30000 }],
      };

      const result = await service.posCheckout(dto as any, { username: 'manager1', groupId: 1 });
      expect(result.total_amount).toBe(30000);
      expect(result.items[0].unit_price).toBe(30000);
    });
  });

  describe('POS Discount rate limit (TASK SALES-R1-r3)', () => {
    it('throws 400 when regular user gives 50% discount exceeding max 10%, and does not create order or deduct stock', async () => {
      mockPermCache.hasAny.mockResolvedValue(false);

      const dto = {
        customer_name: 'Khách lẻ',
        client_request_id: 'REQ-STAFF-RATE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }], // 50,000
        discount_rate: 50, // 50% discount
        payments: [{ method: 'CASH', amount: 25000 }],
      };

      await expect(
        service.posCheckout(dto as any, { username: 'cashier1', groupId: 2 }),
      ).rejects.toThrow(/vượt quá hạn mức/i);

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
      expect(mockTransRepo.save).not.toHaveBeenCalled();
    });

    it('throws 400 when regular user gives discount_amount exceeding max 10%', async () => {
      mockPermCache.hasAny.mockResolvedValue(false);

      const dto = {
        customer_name: 'Khách lẻ',
        client_request_id: 'REQ-STAFF-AMOUNT',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }], // 50,000
        discount_amount: 25000, // 25,000 > 10%
        payments: [{ method: 'CASH', amount: 25000 }],
      };

      await expect(
        service.posCheckout(dto as any, { username: 'cashier1', groupId: 2 }),
      ).rejects.toThrow(/vượt quá hạn mức/i);

      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });

    it('throws 400 when discount rate or discount amount is negative', async () => {
      const dtoNegativeRate = {
        client_request_id: 'REQ-NEGATIVE-RATE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        discount_rate: -10,
        payments: [{ method: 'CASH', amount: 50000 }],
      };
      await expect(service.posCheckout(dtoNegativeRate as any)).rejects.toThrow(/không được âm/i);

      const dtoNegativeAmount = {
        client_request_id: 'REQ-NEGATIVE-AMOUNT',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        discount_amount: -5000,
        payments: [{ method: 'CASH', amount: 50000 }],
      };
      await expect(service.posCheckout(dtoNegativeAmount as any)).rejects.toThrow(/không được âm/i);
    });

    it('allows 50% discount when user has permission (SALES:update)', async () => {
      mockPermCache.hasAny.mockResolvedValue(true);

      const dto = {
        customer_name: 'Khách lẻ',
        client_request_id: 'REQ-MANAGER-RATE',
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }], // 50,000
        discount_rate: 50,
        payments: [{ method: 'CASH', amount: 25000 }],
      };

      const result = await service.posCheckout(dto as any, { username: 'manager1', groupId: 1 });
      expect(result.total_amount).toBe(25000);
      expect(result.discount_amount).toBe(25000);
      expect(mockInventoryService.adjustStock).toHaveBeenCalled();
    });
  });

  describe('client_request_id validation', () => {
    it.each([undefined, '', '   '])('rejects checkout without a request ID (%p) before accessing storage', async client_request_id => {
      await expect(service.posCheckout({
        items: [{ product_id: 101, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id,
      })).rejects.toMatchObject({
        status: 400,
        message: expect.stringContaining('Thiếu mã yêu cầu chống lặp'),
      });
      expect(mockOrderRepo.findOne).not.toHaveBeenCalled();
      expect(mockOrderRepo.save).not.toHaveBeenCalled();
    });

    it('accepts the x-client-request-id header as the only request ID', async () => {
      const order = await service.posCheckout({
        items: [{ product_id: 101, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
      }, { id: 11 }, 'REQ-HEADER-ONLY');
      expect(order.contract_variables).toEqual({ client_request_id: 'REQ-HEADER-ONLY' });
    });

    it('throws 400 when client_request_id contains invalid characters or exceeds 64 characters', async () => {
      const dtoWithInvalidChars = {
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: 'INVALID KEY WITH SPACES @!#',
      };
      await expect(service.posCheckout(dtoWithInvalidChars as any)).rejects.toThrow(
        /client_request_id không hợp lệ/i,
      );

      const dtoWithTooLongId = {
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: 'A'.repeat(65),
      };
      await expect(service.posCheckout(dtoWithTooLongId as any)).rejects.toThrow(
        /client_request_id không hợp lệ/i,
      );
    });

    it('accepts legacy pos_<ts>_<rand> ids (older clients / queued offline orders)', async () => {
      const legacyId = `pos_${Date.now()}_abc123x`;
      const legacyDto = plainToInstance(PosCheckoutDto, {
        items: [{ product_id: 101, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: legacyId,
      });
      expect(await validate(legacyDto)).toHaveLength(0);
      expect(escapeSqlLikePattern(legacyId)).toBe(legacyId.replace(/_/g, '\\_'));
    });

    it('throws 400 when client_request_id contains percent, dot or spaces', async () => {
      const basePrefix = randomUUID().slice(0, 8);
      for (const badId of [`${basePrefix}%1`, `${basePrefix}.1`, `${basePrefix} 1`]) {
        await expect(
          service.posCheckout({
            items: [{ product_id: 101, sku: 'SKU-101', quantity: 1 }],
            payments: [{ method: 'CASH', amount: 50000 }],
            client_request_id: badId,
          } as any),
        ).rejects.toThrow(/client_request_id không hợp lệ/i);
      }
    });

    it('validates PosCheckoutDto client_request_id with @IsOptional() and safe regex', async () => {
      const validOptionalDto = plainToInstance(PosCheckoutDto, {
        items: [{ product_id: 101, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
      });
      expect(await validate(validOptionalDto)).toHaveLength(0);

      const validUuidDto = plainToInstance(PosCheckoutDto, {
        items: [{ product_id: 101, quantity: 1 }],
        payments: [{ method: 'CASH', amount: 50000 }],
        client_request_id: randomUUID(),
      });
      expect(await validate(validUuidDto)).toHaveLength(0);

      const basePrefix = randomUUID().slice(0, 8);
      for (const badId of [`${basePrefix}%1`, `${basePrefix}.1`, `${basePrefix} 1`]) {
        const invalidDto = plainToInstance(PosCheckoutDto, {
          items: [{ product_id: 101, quantity: 1 }],
          payments: [{ method: 'CASH', amount: 50000 }],
          client_request_id: badId,
        });
        const errors = await validate(invalidDto);
        expect(errors.some((e) => e.property === 'client_request_id')).toBe(true);
      }
    });
  });

  describe('R4: POS available stock excludes approved and active temporary bookings', () => {
    it('blocks checkout when physical - approved_booking_stock - non-expired TEMPORARY bookings is insufficient, and shows clear breakdown', async () => {
      const futureDate = new Date(Date.now() + 86400_000);
      const pastDate = new Date(Date.now() - 86400_000);

      mockInventoryService.getStockQuantity.mockResolvedValue(10); // physical = 10
      mockProductsService.findOne.mockResolvedValue({
        id: 101,
        sku: 'SKU-101',
        name: 'Sản phẩm Booking',
        base_price: 50000,
        product_type: 'STANDARD',
        approved_booking_stock: 6, // approved = 6
      });
      mockItemRepo.find = jest.fn().mockResolvedValue([
        // active temporary booking = 2
        {
          id: 1,
          product_id: 101,
          booking_status: BookingStatus.TEMPORARY,
          booked_quantity: 2,
          booking_expires_at: futureDate,
          order: { id: 10, status: SalesOrderStatus.SO_PENDING },
        },
        // expired temporary booking = 5 (should NOT count)
        {
          id: 2,
          product_id: 101,
          booking_status: BookingStatus.TEMPORARY,
          booked_quantity: 5,
          booking_expires_at: pastDate,
          order: { id: 11, status: SalesOrderStatus.SO_PENDING },
        },
        // cancelled order temporary booking = 4 (should NOT count)
        {
          id: 3,
          product_id: 101,
          booking_status: BookingStatus.TEMPORARY,
          booked_quantity: 4,
          booking_expires_at: futureDate,
          order: { id: 12, status: SalesOrderStatus.CANCELLED },
        },
      ]);

      // Available = 10 - 6 - 2 = 2; requesting 3 should fail
      await expect(
        service.posCheckout({
          items: [{ product_id: 101, sku: 'SKU-101', quantity: 3 }],
          payments: [{ method: 'CASH', amount: 150000 }],
          client_request_id: 'REQ-R4-BLOCK',
        }),
      ).rejects.toThrow(/Tồn vật lý: 10.*Đã duyệt booking: 6.*Booking tạm còn hạn: 2.*Khả dụng: 2.*Cần: 3/);
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();

      // Requesting 2 (<= available 2) should succeed
      const okOrder = await service.posCheckout({
        items: [{ product_id: 101, sku: 'SKU-101', quantity: 2 }],
        payments: [{ method: 'CASH', amount: 100000 }],
        client_request_id: 'REQ-R4-OK',
      });
      expect(okOrder.status).toBe(SalesOrderStatus.COMPLETED);
      expect(mockInventoryService.adjustStock).toHaveBeenCalledTimes(1);
    });

    it('checks available stock for COMBO components including active temporary bookings on the component', async () => {
      const futureDate = new Date(Date.now() + 86400_000);
      const childProd = {
        id: 201,
        sku: 'CHILD-201',
        name: 'Thành phần A',
        product_type: 'STANDARD',
        approved_booking_stock: 4,
      };
      mockProductsService.findOne.mockResolvedValue({
        id: 301,
        sku: 'COMBO-301',
        name: 'Combo Test',
        base_price: 100000,
        product_type: 'COMBO',
      });
      mockProductsService.getComboComponents.mockResolvedValue([
        { child_product: childProd, quantity: 2 },
      ]);
      mockInventoryService.getStockQuantity.mockResolvedValue(10); // physical = 10
      mockItemRepo.find = jest.fn().mockResolvedValue([
        {
          id: 9,
          product_id: 201,
          booking_status: BookingStatus.TEMPORARY,
          booked_quantity: 4,
          booking_expires_at: futureDate,
          order: { id: 20, status: SalesOrderStatus.DEPOSITED },
        },
      ]);
      // Component available = 10 - 4 - 4 = 2; 2 combos need 4 -> fail
      const origGetRepo = mockManager.getRepository;
      mockManager.getRepository = jest.fn((entity: any) => {
        if (entity === Product) {
          return { findOne: jest.fn().mockResolvedValue(childProd) };
        }
        return origGetRepo(entity);
      });

      await expect(
        service.posCheckout({
          items: [{ product_id: 301, sku: 'COMBO-301', quantity: 2 }],
          payments: [{ method: 'CASH', amount: 200000 }],
          client_request_id: 'REQ-R4-COMBO-BLOCK',
        }),
      ).rejects.toThrow(/Thành phần A.*Khả dụng: 2.*Cần: 4/);
      expect(mockInventoryService.adjustStock).not.toHaveBeenCalled();
    });
  });
});
