import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSION_KEY, RBAC_KEY } from '../../auth/permissions.decorator';
import { PermissionsGuard } from '../../auth/permissions.guard';
import { ProductsService } from '../products.service';
import { ProductsController } from '../products.controller';
import { escapeLike, parseProductPageQuery } from '../products-page.util';

describe('GET /products?page= (PAGING-PR3) validate', () => {
  const parse = (raw: any, inactive = false, cost = false) => parseProductPageQuery(raw, inactive, cost);

  it('defaults and parses valid input', () => {
    expect(parse({ page: '1' })).toMatchObject({
      page: 1, pageSize: 20, q: '', sortField: 'id', sortDir: 'DESC', activeOnly: true, kind: 'ALL',
    });
    expect(parse({ page: '3', page_size: '100', sort: 'name:asc', kind: 'combo', category_id: '7' }, true)).toMatchObject({
      page: 3, pageSize: 100, sortField: 'name', sortDir: 'ASC', activeOnly: false, kind: 'COMBO', categoryId: 7,
    });
  });

  it('accepts the largest integer page and category with the maximum page size', () => {
    expect(parse({ page: '2147483647', category_id: '2147483647', page_size: '100' }))
      .toMatchObject({ page: 2147483647, categoryId: 2147483647, pageSize: 100 });
  });

  it.each([
    [{ page: '2147483648' }], [{ page: '99999999999999999999', page_size: '100' }],
    [{ page: '1', category_id: '0' }], [{ page: '1', category_id: '2147483648' }],
    [{ page: '1', page_size: '2147483648' }],
    [{ page: '0' }], [{ page: '-1' }], [{ page: '1.5' }], [{ page: 'abc' }], [{ page: '' }],
    [{ page: '1', page_size: '0' }], [{ page: '1', page_size: '101' }], [{ page: '1', page_size: 'x' }],
    [{ page: '1', sort: 'cost_price:asc' }], [{ page: '1', sort: 'booking_stock:desc' }],
    [{ page: '1', category_ids: '1,x' }], [{ page: '1', category_ids: '1,,2' }], [{ page: '1', category_ids: '0' }],
    [{ page: '1', category_ids: Array.from({ length: 51 }, (_, i) => i + 1).join(',') }],
    [{ page: '1', sort: 'name:up' }], [{ page: '1', sort: 'name:asc:x' }],
    [{ page: '1', kind: 'BOGUS' }], [{ page: '1', category_id: 'a' }],
    [{ page: '1', lite: '1' }], [{ page: '1', compact: 'true' }], [{ page: '1', limit: '5' }],
  ])('rejects %j with 400', (raw) => {
    expect(() => parse(raw)).toThrow(BadRequestException);
  });

  it('accepts numeric sorts; cost sort needs permission', () => {
    expect(parse({ page: '1', sort: 'base_price:desc' })).toMatchObject({ sortField: 'base_price', sortDir: 'DESC' });
    expect(parse({ page: '1', sort: 'quantity_in_stock' })).toMatchObject({ sortField: 'quantity_in_stock', sortDir: 'ASC' });
  });

  it('merges category_ids and category_id without duplicates', () => {
    expect(parse({ page: '1', category_ids: '3,1,3' }).categoryIds).toEqual([3, 1]);
    expect(parse({ page: '1', category_ids: '3,1', category_id: '1' }).categoryIds).toEqual([3, 1]);
    expect(parse({ page: '1', category_ids: '3', category_id: '9' }).categoryIds).toEqual([3, 9]);
    expect(parse({ page: '1', category_id: '9' }).categoryIds).toBeUndefined();
    expect(parse({ page: '1', category_ids: Array.from({ length: 50 }, (_, i) => i + 1).join(',') }).categoryIds).toHaveLength(50);
  });

  it('escapes LIKE metacharacters', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });
});

describe('ProductsController.findAll with page', () => {
  const handler = ProductsController.prototype.findAll;
  it('retains both permission rules on the GET handler', () => {
    const modules = ['PRODUCT', 'PURCHASE', 'PRODUCTION', 'SALES', 'INVENTORY'];
    expect(Reflect.getMetadata(PERMISSION_KEY, handler)).toEqual({
      any: modules.map(moduleCode => ({ moduleCode, action: 'can_view' })),
    });
    expect(Reflect.getMetadata(RBAC_KEY, handler)).toEqual({
      tier: 'PERM', any: modules.map(module => ({ module, action: 'view' })),
    });
  });

  it.each([{}, { page: '1' }])('denies authenticated users without read access for %j', async query => {
    const guard = new PermissionsGuard(new Reflector(), { find: async () => [] } as any, null);
    await expect(guard.canActivate({
      getHandler: () => handler,
      getClass: () => ProductsController,
      switchToHttp: () => ({ getRequest: () => ({ query, user: { id: 1, groupId: 3 } }) }),
    } as any)).rejects.toThrow(ForbiddenException);
  });
  const rows = { items: [{ id: 1, cost_price: 5, profit_margin: 3, combo_components: [{ child_id: 2, cost_price: 9 }] }], total: 41 };
  const make = (canCost: boolean) => {
    const service: any = { findPage: jest.fn().mockResolvedValue(JSON.parse(JSON.stringify(rows))), findAll: jest.fn() };
    const perm: any = { canViewCostPrice: jest.fn().mockResolvedValue(canCost) };
    return { service, perm, controller: new ProductsController(service, perm) };
  };

  it('strips cost fields (incl. nested) without cost permission, keeps total', async () => {
    const { controller, service } = make(false);
    const res: any = await controller.findAll({ user: { id: 1 } }, undefined, undefined, '1');
    expect(service.findAll).not.toHaveBeenCalled();
    expect(res.total).toBe(41);
    expect(JSON.stringify(res)).not.toMatch(/cost_price|profit_margin/);
  });

  it.each(['cost_price', 'quantity_in_stock'])('forwards both directions for %s', async field => {
    const { controller, service } = make(field === 'cost_price');
    for (const direction of ['asc', 'desc']) {
      await controller.findAll({ user: { id: 1 } }, 'true', undefined, '2', '6', undefined, `${field}:${direction}`);
      expect(service.findPage.mock.calls[service.findPage.mock.calls.length - 1][0]).toEqual(expect.objectContaining({
        sortField: field, sortDir: direction.toUpperCase(), page: 2, pageSize: 6,
      }));
    }
  });

  it('keeps cost fields with permission', async () => {
    const { controller } = make(true);
    const res: any = await controller.findAll({ user: { id: 1 } }, 'true', undefined, '1', '10');
    expect(res.items[0].cost_price).toBe(5);
  });

  it('rejects page combined with lite and never touches the service', async () => {
    const { controller, service } = make(true);
    await expect(controller.findAll({}, undefined, '1', '1')).rejects.toThrow(BadRequestException);
    expect(service.findPage).not.toHaveBeenCalled();
  });
});

describe('PAGING-PR4 month/booking params and gating', () => {
  const parse = (raw: any) => parseProductPageQuery({ page: '1', ...raw }, false);
  it('parses month and booking sorts', () => {
    expect(parse({ month: '2026-11', sort: 'booking:desc' })).toMatchObject({ month: '2026-11', sortField: 'booking', sortDir: 'DESC' });
    expect(parse({}).month).toBeUndefined();
  });
  it.each(['0000-01', '2026-00', '2026-13', '2026-1', '202611', '2026-11-01', 'x'])('rejects month %s', (m) => {
    expect(() => parse({ month: m })).toThrow(BadRequestException);
  });
  const make = (pkg: boolean, perm: boolean) => {
    const service: any = { findPage: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    const permCache: any = { canViewCostPrice: jest.fn().mockResolvedValue(true), hasAny: jest.fn().mockResolvedValue(perm) };
    const ent: any = { isEnabled: jest.fn().mockResolvedValue(pkg) };
    return { service, permCache, ctrl: new ProductsController(service, permCache, ent) };
  };
  it.each([[true, true, true], [false, true, false], [true, false, false]])('pkg=%s perm=%s -> withBooking=%s', async (pkg, perm, want) => {
    const { ctrl, service } = make(pkg, perm);
    await ctrl.findAll({ user: { id: 1, groupId: 3 } }, undefined, undefined, '1', undefined, undefined, undefined, undefined, undefined, '2026-11');
    expect(service.findPage.mock.calls[0][1]).toMatchObject({ withBooking: want });
    expect(service.findPage.mock.calls[0][0].month).toBe('2026-11');
  });
  it.each([[false, true], [true, false]])('hides all booking values in JSON for pkg=%s perm=%s', async (pkg, perm) => {
    const qb = {
      andWhere: jest.fn().mockReturnThis(), select: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(), offset: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(),
      getCount: async () => 2, getRawMany: async () => [{ id: 2 }, { id: 1 }],
    };
    const repo = {
      createQueryBuilder: () => qb,
      find: async () => [{ id: 1, booking_stock: 20, approved_booking_stock: 10 }, { id: 2, product_type: 'COMBO' }],
    };
    const components = { find: async () => [{ parent_product: 2, quantity: 2, child_product: (await repo.find())[0] }] };
    const service = new ProductsService(repo as any, null, components as any, null, null, null, null, null, null, null);
    const ctrl = new ProductsController(service, {
      canViewCostPrice: async () => true, hasAny: async () => perm,
    } as any, { isEnabled: async () => pkg } as any);
    const req = { user: { groupId: 3 } };
    const result = await ctrl.findAll(req, undefined, undefined, '1');
    expect(result).toMatchObject({ total: 2, items: [{ id: 2 }, { id: 1 }] });
    expect(JSON.stringify(result)).not.toContain('booking_stock');
    const unpagedHidden = await ctrl.findAll(req);
    expect(JSON.stringify(unpagedHidden)).not.toContain('booking_stock');
    expect(JSON.stringify(unpagedHidden)).not.toContain('approved_booking_stock');
  });
  it('no entitlement provider or no user -> no booking', async () => {
    const service: any = { findPage: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    const permCache: any = { canViewCostPrice: jest.fn().mockResolvedValue(true), hasAny: jest.fn().mockResolvedValue(true) };
    await new ProductsController(service, permCache).findAll({ user: { groupId: 3 } }, undefined, undefined, '1');
    expect(service.findPage.mock.calls[0][1]).toMatchObject({ withBooking: false });
  });
});
