import { BadRequestException } from '@nestjs/common';
import { ProductsController } from '../products.controller';
import { escapeLike, parseProductPageQuery } from '../products-page.util';

describe('GET /products?page= (PAGING-PR3) validate', () => {
  const parse = (raw: any, inactive = false) => parseProductPageQuery(raw, inactive);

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
    [{ page: '1', sort: 'cost_price:asc' }], [{ page: '1', sort: 'quantity_in_stock:desc' }],
    [{ page: '1', sort: 'name:up' }], [{ page: '1', sort: 'name:asc:x' }],
    [{ page: '1', kind: 'BOGUS' }], [{ page: '1', category_id: 'a' }],
    [{ page: '1', lite: '1' }], [{ page: '1', compact: 'true' }], [{ page: '1', limit: '5' }],
  ])('rejects %j with 400', (raw) => {
    expect(() => parse(raw)).toThrow(BadRequestException);
  });

  it('escapes LIKE metacharacters', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });
});

describe('ProductsController.findAll with page', () => {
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
  it.each(['2026-13', '2026-1', '202611', '2026-11-01', 'x'])('rejects month %s', (m) => {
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
    expect(service.findPage.mock.calls[0][1]).toEqual({ withBooking: want });
    expect(service.findPage.mock.calls[0][0].month).toBe('2026-11');
  });
  it('no entitlement provider or no user -> no booking', async () => {
    const service: any = { findPage: jest.fn().mockResolvedValue({ items: [], total: 0 }) };
    const permCache: any = { canViewCostPrice: jest.fn().mockResolvedValue(true), hasAny: jest.fn().mockResolvedValue(true) };
    await new ProductsController(service, permCache).findAll({ user: { groupId: 3 } }, undefined, undefined, '1');
    expect(service.findPage.mock.calls[0][1]).toEqual({ withBooking: false });
  });
});
