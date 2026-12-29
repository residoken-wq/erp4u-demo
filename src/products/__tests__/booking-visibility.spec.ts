import { ProductsController } from '../products.controller';
import { ProductsService } from '../products.service';
import { SalesController } from '../../sales/sales.controller';

describe('BOOKING-HIDE: hide raw booking fields without permission, return available_stock', () => {
  const buildProductsHarness = () => {
    const rows: any[] = [
      {
        id: 1,
        sku: 'SP-ROOT',
        name: 'Áo Demo 01',
        category_id: 1,
        product_type: 'SINGLE',
        base_price: 100000,
        cost_price: 60000,
        quantity_in_stock: 10,
        booking_stock: 6,
        approved_booking_stock: 4,
        is_active: true,
      },
      {
        id: 2,
        sku: 'SP-ROOT_RED',
        name: 'Áo Demo 01 Đỏ',
        category_id: 1,
        product_type: 'SINGLE',
        base_price: 100000,
        cost_price: 60000,
        quantity_in_stock: 10,
        booking_stock: 0,
        approved_booking_stock: 0,
        is_active: true,
      },
      {
        id: 3,
        sku: 'SP-CHILD-LOW',
        name: 'Thành phần Thiếu',
        category_id: 1,
        product_type: 'SINGLE',
        base_price: 50000,
        cost_price: 30000,
        quantity_in_stock: 10,
        booking_stock: 10,
        approved_booking_stock: 10,
        is_active: true,
      },
      {
        id: 4,
        sku: 'CB-DEMO',
        name: 'Áo Demo Combo',
        category_id: 1,
        product_type: 'COMBO',
        base_price: 150000,
        cost_price: 90000,
        quantity_in_stock: 0,
        booking_stock: 0,
        approved_booking_stock: 0,
        is_active: true,
      },
    ];

    const components: any[] = [
      { parent_product: 4, quantity: 1, sort_order: 1, child_product: rows[1] }, // avail 10
      { parent_product: 4, quantity: 1, sort_order: 2, child_product: rows[2] }, // avail 0
    ];

    const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

    const productRepo: any = {
      find: jest.fn(async (opts?: any) => {
        let list = rows.slice();
        if (opts?.where?.is_active === true) list = list.filter((r) => r.is_active);
        if (opts?.where?.id?._value) {
          const ids: number[] = opts.where.id._value;
          list = list.filter((r) => ids.includes(r.id));
        }
        if (opts?.order?.id === 'DESC') list.sort((a, b) => b.id - a.id);
        if (Array.isArray(opts?.select)) {
          list = list.map((r) => {
            const picked: Record<string, any> = {};
            for (const key of opts.select) {
              if (key in r) picked[key] = r[key];
            }
            return picked;
          });
        }
        return clone(list);
      }),
      findOne: jest.fn(async (opts?: any) => {
        const where = opts?.where || {};
        const found = rows.find((r) =>
          (where.id !== undefined ? r.id === Number(where.id) : true) &&
          (where.sku !== undefined ? r.sku === where.sku : true),
        );
        return found ? clone(found) : null;
      }),
      createQueryBuilder: jest.fn(() => {
        let onlyPrefix: string | undefined;
        let excludeSku: string | undefined;
        const qb: any = {
          andWhere: jest.fn((sql: string, params?: any) => {
            if (sql.includes('LIKE :prefix') && params?.prefix) {
              onlyPrefix = String(params.prefix).replace(/%$/, '').replace(/\\/g, '');
            }
            if (sql.includes('ownSku') && params?.ownSku) {
              excludeSku = params.ownSku;
            }
            return qb;
          }),
          select: jest.fn().mockReturnThis(),
          orderBy: jest.fn().mockReturnThis(),
          addOrderBy: jest.fn().mockReturnThis(),
          offset: jest.fn().mockReturnThis(),
          limit: jest.fn().mockReturnThis(),
          getCount: jest.fn(async () => rows.length),
          getRawMany: jest.fn(async () => {
            let filtered = rows.slice();
            if (excludeSku) filtered = filtered.filter((r) => r.sku !== excludeSku);
            if (onlyPrefix) filtered = filtered.filter((r) => r.sku.startsWith(onlyPrefix!));
            return filtered.map((r) => ({ id: r.id }));
          }),
        };
        return qb;
      }),
    };

    const componentRepo: any = {
      find: jest.fn(async (opts?: any) => {
        const ids: number[] = opts?.where?.parent_product?.id?._value
          ?? (opts?.where?.parent_product?.id !== undefined ? [Number(opts.where.parent_product.id)] : []);
        return clone(components.filter((c) => ids.includes(Number(c.parent_product))));
      }),
    };

    const service = new ProductsService(
      productRepo,
      null as any,
      componentRepo,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
      null as any,
    );

    const makeController = (pkgEnabled: boolean, canViewProd: boolean) => {
      const permCache: any = {
        canViewCostPrice: jest.fn().mockResolvedValue(true),
        hasAny: jest.fn().mockResolvedValue(canViewProd),
      };
      const entitlements: any = {
        isEnabled: jest.fn().mockResolvedValue(pkgEnabled),
      };
      return new ProductsController(service, permCache, entitlements);
    };

    return { rows, service, makeController };
  };

  it('computes combo available_stock by component availability (0 when one child is fully booked)', async () => {
    const { makeController } = buildProductsHarness();
    const hidden = makeController(false, false);
    const list: any = await hidden.findAll({ user: { id: 1, groupId: 2 } });

    const single = list.find((p: any) => p.id === 1);
    const combo = list.find((p: any) => p.id === 4);
    expect(single.available_stock).toBe(4); // 10 - max(6, 4)
    expect(combo.available_stock).toBe(0); // min(floor(10/1), floor(0/1)) = 0
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('GET /products (unpaged, lite, compact, paged) pkg=%s perm=%s -> seeBooking=%s', async (pkg, perm, seeBooking) => {
    const { makeController } = buildProductsHarness();
    const ctrl = makeController(pkg, perm);
    const req = { user: { id: 1, groupId: 2 } };

    const unpaged: any = await ctrl.findAll(req);
    const compact: any = await ctrl.findAll(req, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, '1', '10');
    const lite: any = await ctrl.findAll(req, undefined, '1');
    const paged: any = await ctrl.findAll(req, undefined, undefined, '1', '10');

    for (const items of [unpaged, compact, paged.items]) {
      expect(items.find((x: any) => x.id === 1).available_stock).toBe(4);
      expect(items.find((x: any) => x.id === 4).available_stock).toBe(0);
      if (seeBooking) {
        expect(items.find((x: any) => x.id === 1)).toMatchObject({ booking_stock: 6, approved_booking_stock: 4 });
      } else {
        expect(JSON.stringify(items)).not.toContain('booking_stock');
        expect(JSON.stringify(items)).not.toContain('approved_booking_stock');
      }
    }
    expect(JSON.stringify(lite)).not.toContain('booking_stock');
  });

  it.each([true, false])('GET /products/:id, /:id/variants, /:id/descendants, /similar, /combo/:sku (seeBooking=%s)', async (seeBooking) => {
    const { makeController } = buildProductsHarness();
    const ctrl = makeController(seeBooking, seeBooking);
    const req = { user: { id: 1, groupId: 2 } };

    const one: any = await ctrl.findOne(1, req);
    const oneCombo: any = await ctrl.findOne(4, req);
    const variants: any = await ctrl.getVariants('1', req);
    const descendants: any = await ctrl.getDescendants('1', req);
    const similar: any = await ctrl.getSimilar(req, 'Áo Demo', '999', '30');
    const comboComps: any = await ctrl.getCombo('CB-DEMO', req);

    expect(one.available_stock).toBe(4);
    expect(oneCombo.available_stock).toBe(0);
    expect(variants[0].available_stock).toBe(10);
    expect(descendants[0].available_stock).toBe(10);
    expect(similar.items.find((m: any) => m.product.id === 1).product.available_stock).toBe(4);
    expect(similar.items.find((m: any) => m.product.id === 4).product.available_stock).toBe(0);
    expect(comboComps.find((c: any) => c.child_product.id === 3).child_product.available_stock).toBe(0);

    for (const payload of [one, oneCombo, variants, descendants, similar, comboComps]) {
      const json = JSON.stringify(payload);
      if (seeBooking) {
        expect(json).toContain('booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
      }
    }
  });

  it.each([true, false])('SalesController GET /sales/:idOrCode and /sales/portal/:uuid (seeBooking=%s)', async (seeBooking) => {
    const makeOrder = () => ({
      id: 99,
      order_code: 'SO-DEMO-01',
      items: [
        {
          id: 1,
          sku: 'SP-01',
          product: { id: 1, sku: 'SP-01', quantity_in_stock: 10, booking_stock: 6, approved_booking_stock: 4, available_stock: 4 },
        },
      ],
    });
    const salesService: any = {
      findOne: jest.fn(async () => makeOrder()),
      getQuoteByUuid: jest.fn(async () => makeOrder()),
    };
    const permCache: any = { hasAny: jest.fn().mockResolvedValue(seeBooking) };
    const entitlements: any = { isEnabled: jest.fn().mockResolvedValue(seeBooking) };
    const salesCtrl = new SalesController(salesService, permCache, entitlements);
    const req = { user: { id: 1, groupId: 2 } };

    const order: any = await salesCtrl.findOne('99', req);
    const portal: any = await salesCtrl.getPortal('uuid-demo', req);

    for (const res of [order, portal]) {
      expect(res.items[0].product.available_stock).toBe(4);
      if (seeBooking) {
        expect(res.items[0].product).toMatchObject({ booking_stock: 6, approved_booking_stock: 4 });
      } else {
        expect(res.items[0].product).not.toHaveProperty('booking_stock');
        expect(res.items[0].product).not.toHaveProperty('approved_booking_stock');
      }
    }
  });
});
