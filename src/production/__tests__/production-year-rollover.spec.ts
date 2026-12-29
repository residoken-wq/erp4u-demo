import { ProductionService } from '../production.service';
import { ProductionOrder } from '../entities/production-order.entity';
import { ProductionConsumption } from '../entities/production-consumption.entity';
import { ProductionConsumptionItem } from '../entities/production-consumption-item.entity';
import { WorkOrder } from '../work-order.entity';
import { Product } from '../../products/product.entity';
import { ProductionFulfillmentOrder } from '../../planning/pfo.entity';

describe('ProductionService — Vietnam time at year rollover (2026-12-31T18:00:00Z)', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-31T18:00:00Z')); // 2027-01-01 01:00:00 VN
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('generates LSX-270101-* and defaults start_date/due_date to 2027-01-01', async () => {
    const createdOrders: any[] = [];
    const prodRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (where?.id) return createdOrders[0] || null;
        return null;
      }),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => {
        const saved = { id: 1, ...d };
        createdOrders.push(saved);
        return saved;
      }),
    };
    const woRepo = {
      findOne: jest.fn(async () => null),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => ({ id: 10, ...d })),
    };
    const productRepo = {
      findOne: jest.fn(async () => ({ id: 1, sku: 'SP-01', name: 'Áo Demo' })),
    };
    const pfoRepo = {
      findOne: jest.fn(async () => null),
    };
    const manager = {
      getRepository: jest.fn((entity: any) => {
        if (entity === ProductionOrder) return prodRepo;
        if (entity === WorkOrder) return woRepo;
        if (entity === Product) return productRepo;
        if (entity === ProductionFulfillmentOrder) return pfoRepo;
        return { find: jest.fn(async () => []), findOne: jest.fn(async () => null) };
      }),
      createQueryBuilder: jest.fn(() => ({
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getMany: jest.fn(async () => []),
      })),
    };

    const service = new ProductionService(
      { manager: { transaction: jest.fn(async (cb: any) => cb(manager)) } } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { getRoutings: jest.fn(async () => []) } as any,
    );

    const order = await service.createOrder({ product_id: 1, quantity: 10 });
    expect(order.code).toMatch(/^LSX-270101-[A-Z0-9]{6}$/);
    expect(order.start_date).toBe('2027-01-01');
    expect(order.due_date).toBe('2027-01-01');
  });

  it('generates TH-<order>-270101010000-* using Vietnam YYMMDDHHmmss', async () => {
    const prodRepo = {
      findOne: jest.fn(async () => ({
        id: 5,
        code: 'LSX-270101-DEMO01',
        product_id: 1,
        quantity: 10,
        status: 'IN_PROGRESS',
        assigned_supplier_id: null,
        bom_snapshot: [],
      })),
    };
    const consRepo = {
      findOne: jest.fn(async () => null),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (d: any) => ({ id: 99, ...d })),
    };
    const consItemRepo = {
      find: jest.fn(async () => []),
      create: jest.fn((d: any) => ({ ...d })),
      save: jest.fn(async (items: any[]) => items),
    };
    const manager = {
      connection: { options: { type: 'postgres' } },
      query: jest.fn(async () => []),
      getRepository: jest.fn((entity: any) => {
        if (entity === ProductionOrder) return prodRepo;
        if (entity === ProductionConsumption) return consRepo;
        if (entity === ProductionConsumptionItem) return consItemRepo;
        return { findOne: jest.fn(async () => null), find: jest.fn(async () => []) };
      }),
    };

    const lockedSourceMap = new Map([
      [
        77,
        {
          issue: { code: 'PXK-270101-DEMO01' },
          lineQuantity: 5,
          item: {
            id: 77,
            quantity: 5,
            material_id: 20,
            product_id: null,
            material: { code: 'NPL-01', name: 'Vải Demo', unit: 'm' },
          },
        },
      ],
    ]);

    const service = new ProductionService(
      { manager: { transaction: jest.fn(async (cb: any) => cb(manager)) } } as any,
      {} as any,
      {} as any,
      {} as any,
      { lockAndFetchConfirmedIssueItemsForOrder: jest.fn(async () => lockedSourceMap) } as any,
      {} as any,
    );

    const voucher = await service.recordConsumption(5, {
      items: [{ goods_issue_item_id: 77, quantity: 2 }],
    });
    expect(voucher.code).toMatch(/^TH-LSX-270101-DEMO01-270101010000-\d{3}$/);
    expect(voucher.consumption_date).toBe('2027-01-01');
  });

  it('chuỗi giờ không kèm múi giờ giữ nguyên phần ngày', () => {
    const norm = (v: any) => (ProductionService.prototype as any).normalizeDateOnly.call({}, v);
    expect(norm('2026-12-31 23:30:00')).toBe('2026-12-31');
    expect(norm('2026-12-31T23:30:00')).toBe('2026-12-31');
    expect(norm('2026-12-31T18:00:00Z')).toBe('2027-01-01');
    expect(norm('2026-12-31')).toBe('2026-12-31');
  });
});
