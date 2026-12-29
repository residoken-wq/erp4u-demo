import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ProductsController } from '../products.controller';
import { parseProductPrintQuery } from '../products-page.util';

describe('Products print export (PAGING-PR7)', () => {
  const rows = () => ({
    items: [{ id: 1, sku: 'TEST-001', name: 'Sản phẩm Demo 1', cost_price: 10, profit_margin: 5, base_price: 20, attributes: { variants: [{ cost_price: 3 }] } }],
    total: 1,
  });
  const make = (canView: boolean) => {
    const service: any = { findPrintSet: jest.fn().mockResolvedValue(rows()) };
    const perm: any = { canViewCostPrice: jest.fn().mockResolvedValue(canView) };
    return { service, api: new ProductsController(service, perm) };
  };
  const call = (api: ProductsController, over: Partial<Record<string, string>> = {}) =>
    api.exportPrint({ user: { id: 1 } }, ...(['format', 'price_mode'].map(k => (k in over ? over[k] : k === 'format' ? 'print' : 'full')) as [string, string]));

  it('parses filters like ?page= and rejects page params', () => {
    const p = parseProductPrintQuery({ format: 'print', price_mode: 'hide_prices', sort: 'name:asc', kind: 'combo', q: 'x' }, false);
    expect(p).toMatchObject({ priceMode: 'hide_prices', sortField: 'name', sortDir: 'ASC', kind: 'COMBO', q: 'x', activeOnly: true });
    expect(p).not.toHaveProperty('page');
    expect(() => parseProductPrintQuery({ format: 'print', price_mode: 'full', page: '1' }, true)).toThrow(BadRequestException);
    expect(() => parseProductPrintQuery({ format: 'print', price_mode: 'x' }, true)).toThrow(BadRequestException);
    expect(() => parseProductPrintQuery({ format: 'csv', price_mode: 'full' }, true)).toThrow(BadRequestException);
  });

  it('keeps cost fields for full mode when cost is viewable', async () => {
    const { api, service } = make(true);
    const r: any = await call(api);
    expect(r.items[0].cost_price).toBe(10);
    expect(service.findPrintSet).toHaveBeenCalledTimes(1);
  });

  it('403 for full mode without cost permission and does not query', async () => {
    const { api, service } = make(false);
    await expect(call(api)).rejects.toThrow(ForbiddenException);
    expect(service.findPrintSet).not.toHaveBeenCalled();
  });

  it.each([true, false])('hide_prices strips cost at every level with canViewCost=%s', async canView => {
    const { api } = make(canView);
    const r: any = await call(api, { price_mode: 'hide_prices' });
    expect(JSON.stringify(r)).not.toMatch(/cost_price|profit_margin/);
    expect(r.items[0].base_price).toBe(20);
  });
});
