import { BadRequestException } from '@nestjs/common';
import { CustomersController, parseCustomerPageQuery } from '../customers.controller';
import { CustomersService } from '../customers.service';

describe('parseCustomerPageQuery', () => {
  it('returns null without page (legacy mode keeps lite/compact/limit)', () => {
    expect(parseCustomerPageQuery({ lite: '1', limit: '5' })).toBeNull();
  });
  it('parses defaults and bounds', () => {
    expect(parseCustomerPageQuery({ page: '2' })).toEqual({ page: 2, pageSize: 20, q: '', sort: 'id:desc' });
    expect(parseCustomerPageQuery({ page: '1', page_size: '100', sort: 'id:asc', q: ' a ' }))
      .toEqual({ page: 1, pageSize: 100, q: ' a ', sort: 'id:asc' });
  });
  it.each([
    [{ page: '0' }], [{ page: '-1' }], [{ page: '1.5' }], [{ page: 'abc' }], [{ page: '' }],
    [{ page: '1', page_size: '0' }], [{ page: '1', page_size: '101' }], [{ page: '1', page_size: 'x' }],
    [{ page: '1', sort: 'name:asc' }], [{ page: '1', sort: 'id' }],
    [{ page: '1', lite: '1' }], [{ page: '1', compact: 'true' }], [{ page: '1', limit: '5' }],
    [{ page: ['1', '2'] as any }],
  ])('rejects %j with 400', (raw) => {
    expect(() => parseCustomerPageQuery(raw as any)).toThrow(BadRequestException);
  });
});

describe('CustomersService.escapeLike', () => {
  it('escapes %, _ and backslash', () => {
    expect(CustomersService.escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
  });
});

describe('CustomersController paging', () => {
  const rows = [{ id: 2, name: 'Khách hàng Demo 02', credit_balance: 5 }];
  const make = (allow: boolean) => {
    const s: any = { findPage: jest.fn().mockResolvedValue({ items: rows, total: 7 }), findAll: jest.fn() };
    const perm: any = { hasAny: jest.fn().mockResolvedValue(allow) };
    return { s, c: new CustomersController(s, perm) };
  };
  const req = { user: { id: 1, groupId: 3 } };

  it('strips credit_balance without FINANCE:view, keeps total, passes user', async () => {
    const { s, c } = make(false);
    const out: any = await c.findAll(undefined, undefined, undefined, req, undefined, undefined, '1', '10', 'demo', 'id:asc');
    expect(out.total).toBe(7);
    expect(out.items[0]).not.toHaveProperty('credit_balance');
    expect(s.findPage).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 10, q: 'demo', sort: 'id:asc' }), req.user);
    expect(s.findAll).not.toHaveBeenCalled();
  });
  it('keeps credit_balance with FINANCE:view and passes null actor when no user', async () => {
    const { s, c } = make(true);
    const out: any = await c.findAll(undefined, undefined, undefined, req, undefined, undefined, '1');
    expect(out.items[0].credit_balance).toBe(5);
    await c.findAll(undefined, undefined, undefined, {}, undefined, undefined, '1');
    expect(s.findPage.mock.calls[1][1]).toBeNull();
  });
  it('400 when page combined with lite', async () => {
    const { c } = make(true);
    await expect(c.findAll(undefined, undefined, undefined, req, undefined, '1', '1')).rejects.toThrow(BadRequestException);
  });
});

describe('parseCustomerPageQuery q (PAGING-PR1-FIX)', () => {
  it('keeps q untrimmed, accepts 200 chars, rejects > 200 with 400', () => {
    expect(parseCustomerPageQuery({ page: '1', q: '  a  ' }).q).toBe('  a  ');
    expect(parseCustomerPageQuery({ page: '1', q: 'x'.repeat(200) }).q).toHaveLength(200);
    expect(() => parseCustomerPageQuery({ page: '1', q: 'x'.repeat(201) })).toThrow('q tối đa 200');
  });
});
