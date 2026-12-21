import { getMetadataArgsStorage } from 'typeorm';
import { PlanningService } from '../planning.service';
import { PfoDemandService } from '../pfo-demand.service';
import { ProductionFulfillmentOrder, PfoStatus } from '../pfo.entity';
import { PfoMaterialRequirement } from '../pfo-material-requirement.entity';
import { SalesOrder, SalesOrderStatus } from '../../sales/sales-order.entity';
import { SalesOrderItem, BookingStatus } from '../../sales/sales-order-item.entity';
import { SalesDelivery } from '../../sales/sales-delivery.entity';
import { SalesDeliveryItem } from '../../sales/sales-delivery-item.entity';
import { Product } from '../../products/product.entity';
import { ProductComponent } from '../../products/product-component.entity';
import { Customer } from '../../customers/customer.entity';
import { User } from '../../users/entities/user.entity';

const ENTITY_BY_NAME: Record<string, Function> = {
  SalesOrder,
  SalesOrderItem,
  SalesDelivery,
  SalesDeliveryItem,
  ProductionFulfillmentOrder,
  PfoMaterialRequirement,
  Product,
  ProductComponent,
  Customer,
  User,
};

function resolveRelationTarget(typeFnOrStr: any): Function | null {
  if (typeof typeFnOrStr === 'string') {
    return ENTITY_BY_NAME[typeFnOrStr] || null;
  }
  if (typeof typeFnOrStr === 'function') {
    try {
      const resolved = typeFnOrStr();
      if (typeof resolved === 'function') return resolved;
      if (typeof resolved === 'string') return ENTITY_BY_NAME[resolved] || null;
    } catch {
      return typeFnOrStr;
    }
  }
  return null;
}

function assertValidRelations(rootEntity: Function, relations?: string[]) {
  if (!relations || !relations.length) return;
  const storage = getMetadataArgsStorage();
  for (const relPath of relations) {
    let currentEntity: Function | null = rootEntity;
    for (const segment of relPath.split('.')) {
      if (!currentEntity) break;
      const rel = storage.relations.find(
        (r) => r.target === currentEntity && r.propertyName === segment,
      );
      if (!rel) {
        throw new Error(
          `Property "${segment}" was not found in "${currentEntity.name}".`,
        );
      }
      currentEntity = resolveRelationTarget(rel.type);
    }
  }
}

function assertValidWhereProperties(rootEntity: Function, where: Record<string, any>) {
  if (!where || typeof where !== 'object') return;
  const storage = getMetadataArgsStorage();
  for (const key of Object.keys(where)) {
    const hasColumn = storage.columns.some(
      (c) => c.target === rootEntity && c.propertyName === key,
    );
    const hasRelation = storage.relations.some(
      (r) => r.target === rootEntity && r.propertyName === key,
    );
    if (!hasColumn && !hasRelation) {
      throw new Error(
        `Property "${key}" was not found in "${rootEntity.name}".`,
      );
    }
  }
}

describe('PLANNING-FIX1 regressions', () => {
  describe('Bug 1: getAllBookings & revertBooking use SalesOrder.pfos instead of non-existent production_plan', () => {
    it('getAllBookings loads valid SalesOrder relations and maps plan_code from order.pfos', async () => {
      const orderItemRepo: any = {
        find: jest.fn(async (opts: any) => {
          assertValidRelations(SalesOrderItem, opts?.relations);
          return [
            {
              id: 11,
              sku: 'SP-DEMO-01',
              quantity: 5,
              booked_quantity: 5,
              booking_status: BookingStatus.CONFIRMED,
              booking_expires_at: null,
              product: { id: 101, name: 'SP Demo', product_type: 'STANDARD', approved_booking_stock: 5, booking_stock: 5 },
              order: {
                id: 21,
                order_code: 'SO-DEMO-01',
                customer_name: 'Khách hàng Demo 01',
                assigned_to: { full_name: 'Nhân viên Demo' },
                pfos: [{ id: 301, code: 'PFO-DEMO-01' }],
              },
            },
          ];
        }),
      };

      const service = new PlanningService(
        {} as any,
        {} as any,
        {} as any,
        orderItemRepo,
        {} as any,
        {} as any,
        {} as any,
        { getComboComponents: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
        { getAllStocks: jest.fn().mockResolvedValue([{ item_type: 'PRODUCT', item_id: 101, warehouse_code: 'KHO_TP', quantity: 20 }]) } as any,
        {} as any,
      );

      const rows = await service.getAllBookings();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        id: 11,
        order_code: 'SO-DEMO-01',
        plan_code: 'PFO-DEMO-01',
      });
    });

    it('revertBooking loads valid SalesOrder relations and invalidates cache for order.pfos', async () => {
      const booking = {
        id: 12,
        order_id: 22,
        sku: 'SP-DEMO-02',
        booking_status: BookingStatus.CONFIRMED,
        booked_quantity: 3,
        product: { id: 102, product_type: 'STANDARD' },
        order: {
          id: 22,
          deliveries: [],
          pfos: [{ id: 401, code: 'PFO-DEMO-02' }],
        },
      };
      const itemsRepo: any = {
        findOneBy: jest.fn().mockResolvedValue({ id: 12, order_id: 22 }),
        findOne: jest.fn(async (opts: any) => {
          assertValidRelations(SalesOrderItem, opts?.relations);
          return booking;
        }),
        update: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const ordersRepo: any = {
        findOneOrFail: jest.fn().mockResolvedValue({ id: 22, status: SalesOrderStatus.PLANNED }),
      };
      const productQb = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 }),
      };
      const productsRepo: any = { createQueryBuilder: jest.fn(() => productQb) };
      const repos = new Map<unknown, unknown>([
        [SalesOrderItem, itemsRepo],
        [SalesOrder, ordersRepo],
        [Product, productsRepo],
      ]);
      const planRepo: any = { update: jest.fn().mockResolvedValue({ affected: 1 }) };
      const service = new PlanningService(
        planRepo,
        {} as any,
        {} as any,
        { manager: { transaction: (cb: any) => cb({ getRepository: (e: unknown) => repos.get(e) }) } } as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await service.revertBooking(12);
      expect(res.message).toContain('SP-DEMO-02');
      expect(planRepo.update).toHaveBeenCalledWith(401, {
        mrp_data: null,
        outsourcing_data: null,
        logistics_data: null,
      });
    });
  });

  describe('Bug 2: getSuggestion queries valid SalesOrder properties and excludes orders with existing PFOs', () => {
    it('does not query non-existent pfo_id column on SalesOrder and filters out orders with pfos', async () => {
      const orderRepo: any = {
        find: jest.fn(async (opts: any) => {
          assertValidWhereProperties(SalesOrder, opts?.where);
          assertValidRelations(SalesOrder, opts?.relations);
          return [
            {
              id: 1,
              order_code: 'SO-UNPLANNED',
              customer: { name: 'Khách hàng Demo 01' },
              pfos: [],
              deliveries: [],
              items: [{ quantity: 2, product: { id: 10, sku: 'SP-1', product_type: 'STANDARD', approved_booking_stock: 0 } }],
            },
            {
              id: 2,
              order_code: 'SO-ALREADY-PLANNED',
              customer: { name: 'Khách hàng Demo 02' },
              pfos: [{ id: 99, code: 'PFO-99' }],
              deliveries: [],
              items: [{ quantity: 2, product: { id: 10, sku: 'SP-1', product_type: 'STANDARD', approved_booking_stock: 0 } }],
            },
          ];
        }),
      };

      const service = new PlanningService(
        {} as any,
        {} as any,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        { getComboComponents: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
        { getAllStocks: jest.fn().mockResolvedValue([]) } as any,
        {} as any,
      );

      const res = await service.getSuggestion();
      expect(res).toHaveLength(1);
      expect(res[0].order_code).toBe('SO-UNPLANNED');
    });
  });

  describe('Bug 3a: requestAdditionalMaterial updates pfo_material_requirements when mrp_data is null', () => {
    it('increments planned_quantity & actual_order_quantity in PfoMaterialRequirement', async () => {
      const matReq = {
        id: 77,
        pfo_id: 10,
        material_id: 50,
        planned_quantity: 100,
        actual_order_quantity: 100,
        note: null as string | null,
      };
      const reqRepo = {
        save: jest.fn(async (r) => r),
      };
      const planRepo: any = {
        findOne: jest.fn().mockResolvedValue({
          id: 10,
          code: 'PFO-10',
          mrp_data: null,
          material_requirements: [matReq],
        }),
        save: jest.fn(async (p) => p),
        manager: {
          getRepository: jest.fn((entity: any) => (entity === PfoMaterialRequirement ? reqRepo : undefined)),
        },
      };

      const service = new PlanningService(
        planRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
      );

      const res = await service.requestAdditionalMaterial(10, {
        material_id: 50,
        requested_qty: 25,
        note: 'Thiếu vải',
      });

      expect(matReq.planned_quantity).toBe(125);
      expect(matReq.actual_order_quantity).toBe(125);
      expect(matReq.note).toContain('Bổ sung: 25 - Thiếu vải');
      expect(reqRepo.save).toHaveBeenCalledWith(matReq);
      expect(res).toMatchObject({
        message: 'Đã cập nhật yêu cầu bổ sung NPL vào Lệnh SX',
      });
    });
  });

  describe('Bug 3b: generatePfo preserves sales_order_id when updating SalesOrder status', () => {
    it('does not detach sales_order_id via TypeORM OneToMany pfos sync on orderRepo.save', async () => {
      const pfoStore = new Map<number, any>();
      const orderRow = {
        id: 88,
        order_code: 'SO-DEMO-88',
        status: SalesOrderStatus.SO_PENDING,
      };

      const pfoRepo: any = {
        create: jest.fn((data) => ({ ...data })),
        save: jest.fn(async (data) => {
          const saved = { id: 501, ...data, sales_order_id: data.sales_order_id ?? data.sales_order?.id ?? null };
          pfoStore.set(saved.id, { ...saved });
          return saved;
        }),
      };

      const orderRepo: any = {
        findOne: jest.fn(async (opts: any) => {
          const cloned: any = { ...orderRow };
          // Simulate TypeORM loading pfos: [] when relations includes 'pfos'
          if (Array.isArray(opts?.relations) && opts.relations.includes('pfos')) {
            cloned.pfos = [];
          }
          return cloned;
        }),
        save: jest.fn(async (orderToSave: any) => {
          // Simulate TypeORM OneToMany relation sync: any persisted PFO for this order
          // not present in loaded orderToSave.pfos gets sales_order_id set to NULL.
          if (Array.isArray(orderToSave.pfos)) {
            const keptIds = new Set(orderToSave.pfos.map((p: any) => p.id));
            for (const pfo of pfoStore.values()) {
              if (pfo.sales_order_id === orderToSave.id && !keptIds.has(pfo.id)) {
                pfo.sales_order_id = null;
              }
            }
          }
          return orderToSave;
        }),
      };

      const demandSvc = new PfoDemandService(
        pfoRepo,
        orderRepo,
        {} as any,
        {} as any,
        {} as any,
      );

      const saved = await demandSvc.generatePfo({
        orderCode: 'SO-DEMO-88',
        code: 'CUSTOM-PFO-88',
      });

      expect(saved.sales_order_id).toBe(88);
      expect(pfoStore.get(saved.id)?.sales_order_id).toBe(88);
    });
  });
});
