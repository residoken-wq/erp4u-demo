import { SalesReturnService } from '../sales-return.service';
import { FinanceController } from '../../finance/finance.controller';

type SR = { id: number; status: string; created_at: Date; return_code: string; order_code: string; customer_name: string; items?: any[] };
const mkSr = (n: number, status: string, base = 0): SR[] =>
  Array.from({ length: n }, (_, i) => ({
    id: base + i + 1, status, created_at: new Date(2026, 0, 1, 0, 0, base + i),
    return_code: 'RT-' + (base + i + 1), order_code: 'SO-1', customer_name: 'Khách hàng Demo 01',
  }));

function makeFinanceSvc(rows: SR[], settledIds: number[] = [], pendingVatIds: number[] = []) {
  const svc: any = Object.create(SalesReturnService.prototype);
  const sorted = () => [...rows].sort((a, b) => b.created_at.getTime() - a.created_at.getTime() || b.id - a.id);
  svc.ownerScope = undefined;
  svc.returnRepo = {
    find: jest.fn(async (opts: any) => {
      const ids: number[] | undefined = opts.where?.id?._value;
      return sorted().filter((r) => !ids || ids.includes(r.id)).map((r) => ({ ...r }));
    }),
  };
  svc.settlementRepo = {
    find: jest.fn(async ({ where }: any) =>
      (where.sales_return_id._value as number[]).filter((id) => settledIds.includes(id))
        .map((id) => ({ id, sales_return_id: id, status: 'SETTLED', amount: 1000, receivable_offset_amount: 0 }))),
  };
  svc.vatLinkRepo = {
    find: jest.fn(async ({ where }: any) =>
      (where.sales_return_id._value as number[]).filter((id) => pendingVatIds.includes(id))
        .map((id) => ({ id, sales_return_id: id, handling_status: 'NEEDS_ACTION' }))),
  };
  return svc;
}

describe('SalesReturnService.listForFinanceLimited', () => {
  it('cuts settled returns to the newest ones and flags truncation', async () => {
    const rows = mkSr(600, 'COMPLETED');
    const svc = makeFinanceSvc(rows, rows.map((r) => r.id));
    const res = await svc.listForFinanceLimited();
    expect(res.items).toHaveLength(500);
    expect(res.total).toBe(600);
    expect(res.truncated).toBe(true);
    expect(res.items[0].id).toBe(600);
  });

  it('keeps every unsettled / pending-VAT / RECEIVED return even above 500', async () => {
    const settled = mkSr(100, 'COMPLETED');
    const unsettled = mkSr(520, 'COMPLETED', 1000);
    const received = mkSr(5, 'RECEIVED', 2000);
    const vat = mkSr(3, 'COMPLETED', 3000);
    const svc = makeFinanceSvc([...settled, ...unsettled, ...received, ...vat],
      [...settled, ...vat].map((r) => r.id), vat.map((r) => r.id));
    const res = await svc.listForFinanceLimited();
    const ids = new Set(res.items.map((r: SR) => r.id));
    for (const r of [...unsettled, ...received, ...vat]) expect(ids.has(r.id)).toBe(true);
    expect(res.items).toHaveLength(528);
    expect(res.total).toBe(628);
    expect(res.truncated).toBe(true);
  });

  it('applies the search filter to the total and rows', async () => {
    const svc = makeFinanceSvc(mkSr(5, 'COMPLETED'), [1, 2, 3, 4, 5]);
    const res = await svc.listForFinanceLimited({ search: 'rt-3' });
    expect(res.total).toBe(1);
    expect(res.items.map((r: SR) => r.id)).toEqual([3]);
  });
});

describe('FinanceController.listSalesReturnsForFinance limit_mode', () => {
  const make = () => {
    const salesReturnService = {
      listForFinance: jest.fn(async () => []),
      listForFinanceLimited: jest.fn(async () => ({ items: [], total: 0, limit: 500, truncated: false })),
      countForFinance: jest.fn(async () => ({ count: 0 })),
    };
    const ctrl: any = Object.create(FinanceController.prototype);
    ctrl.salesReturnService = salesReturnService;
    return { ctrl, salesReturnService };
  };

  it('without limit_mode the response is the legacy array', async () => {
    const { ctrl, salesReturnService } = make();
    expect(await ctrl.listSalesReturnsForFinance('RECEIVED', 'abc', { user: { id: 1 } })).toEqual([]);
    expect(salesReturnService.listForFinance).toHaveBeenCalledWith({ status: 'RECEIVED', search: 'abc' }, { id: 1 });
    expect(salesReturnService.listForFinanceLimited).not.toHaveBeenCalled();
  });

  it('limit_mode=1 uses the capped path; count_only still counts', async () => {
    const { ctrl, salesReturnService } = make();
    await ctrl.listSalesReturnsForFinance(undefined, undefined, { user: { id: 1 } }, undefined, '1');
    expect(salesReturnService.listForFinanceLimited).toHaveBeenCalledTimes(1);
    await ctrl.listSalesReturnsForFinance(undefined, undefined, { user: { id: 1 } }, '1', '1');
    expect(salesReturnService.countForFinance).toHaveBeenCalledTimes(1);
  });
});
