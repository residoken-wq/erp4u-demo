import { allocatePurchaseDebtReduction } from '../../purchasing/purchase-payable.query';
import { GoodsReceiptStatus } from '../entities/goods-receipt.entity';
import { PurchaseReturnsService } from '../purchase-returns.service';

const matches = (row: any, where: any = {}) =>
  Object.entries(where).every(([key, expected]: [string, any]) =>
    expected && typeof expected === 'object' && Array.isArray(expected.value)
      ? expected.value.includes(row[key])
      : row[key] === expected,
  );

const makeRepo = (rows: any[]) => ({
  rows,
  find: jest.fn(async ({ where }: any = {}) => rows.filter((row) => matches(row, where))),
  findOne: jest.fn(async ({ where }: any = {}) => rows.find((row) => matches(row, where)) ?? null),
  create: (data: any) => ({ ...data }),
  save: jest.fn(async (data: any) => {
    const list = Array.isArray(data) ? data : [data];
    for (const item of list) {
      item.id = rows.length + 1;
      rows.push(item);
    }
    return data;
  }),
});

describe('Purchase return debt allocations', () => {
  const order = (id: number, total: number, paid: number, createdAt: string) => ({
    id, supplier_id: 1, type: 'MATERIAL', status: 'CONFIRMED', po_code: 'PO-TEST-0' + id,
    total_amount: total, paid_amount: paid, created_at: new Date(createdAt),
  });
  const receipt = (poId: number, amount: number) => ({
    id: poId, po_id: poId, status: GoodsReceiptStatus.COMPLETED, shipping_fee: 0,
    items: [{ id: poId, po_item_id: poId, quantity: 1, return_snapshot: { unit_price: amount, vat_rate: 0 } }],
  });

  let repos: Record<string, ReturnType<typeof makeRepo>>;
  let service: any;
  let manager: any;

  const setup = (orders: any[], returns: any[] = [], allocations: any[] = []) => {
    repos = {
      PurchaseOrder: makeRepo(orders),
      GoodsReceipt: makeRepo(orders.map((po) => receipt(po.id, po.total_amount))),
      PurchaseReturn: makeRepo(returns),
      PurchaseReturnItem: makeRepo([]),
      PurchaseReturnDebtAllocation: makeRepo(allocations),
    };
    manager = { getRepository: (entity: any) => repos[entity?.name] };
    service = Object.assign(Object.create(PurchaseReturnsService.prototype), {
      getPurchaseVatBasis: async () => 'POST_VAT',
    });
  };

  const settle = async (ret: any, returnAmount: number, debtReduced: number, paidReduced: number) => {
    const plan = { po_breakdown: [{ po_id: ret.po_id, return_amount: returnAmount }] };
    const inputs = await service.loadDebtAllocationInputs(ret, plan, manager);
    const source = repos.PurchaseOrder.rows.find((po) => po.id === ret.po_id);
    source.paid_amount -= paidReduced;
    return service.persistDebtAllocations(
      ret, plan.po_breakdown, debtReduced, inputs, new Map([[ret.po_id, paidReduced]]), manager,
    );
  };

  const amounts = () =>
    repos.PurchaseReturnDebtAllocation.rows.map(({ po_id, amount }) => ({ po_id, amount }));

  it('allocates the reduction to the oldest other open PO when the source PO is fully paid', async () => {
    setup([order(1, 100, 100, '2026-01-03'), order(2, 50, 0, '2026-01-01'), order(3, 40, 0, '2026-01-02')]);
    const ret = { id: 10, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    await settle(ret, 30, 30, 30);
    expect(amounts()).toEqual([{ po_id: 2, amount: 30 }]);

    ret.status = 'COMPLETED';
    repos.PurchaseReturn.rows.push(ret);
    const byPo = await service.loadDebtAllocationsByPo([1, 2, 3], manager);
    expect(Array.from(byPo)).toEqual([[2, 30]]);
  });

  it('gives the source PO its remaining payable first and the rest to other POs', async () => {
    setup([order(1, 100, 80, '2026-01-01'), order(2, 50, 0, '2026-01-02')]);
    const ret = { id: 11, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    await settle(ret, 30, 30, 10);
    expect(amounts()).toEqual([{ po_id: 1, amount: 20 }, { po_id: 2, amount: 10 }]);

    ret.status = 'COMPLETED';
    repos.PurchaseReturn.rows.push(ret);
    const byPo = await service.loadDebtAllocationsByPo([1, 2], manager);
    expect(Array.from(byPo)).toEqual([[2, 10]]);
  });

  it('leaves the part no open PO can absorb unallocated', async () => {
    setup([order(1, 100, 100, '2026-01-01'), order(2, 50, 0, '2026-01-02'), order(3, 40, 10, '2026-01-02')]);
    const ret = { id: 12, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    await settle(ret, 100, 100, 100);
    expect(amounts()).toEqual([{ po_id: 2, amount: 50 }, { po_id: 3, amount: 30 }]);
    expect(allocatePurchaseDebtReduction(100, [{ po_id: 1, capacity: 0 }], [
      { po_id: 2, capacity: 50 }, { po_id: 3, capacity: 30 },
    ])).toEqual({ allocations: [{ po_id: 2, amount: 50 }, { po_id: 3, amount: 30 }], remainder: 20 });
  });

  it('does not create rows again when settlement allocation is retried', async () => {
    setup([order(1, 100, 100, '2026-01-01'), order(2, 50, 0, '2026-01-02')]);
    const ret = { id: 13, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    await settle(ret, 30, 30, 30);
    const inputs = await service.loadDebtAllocationInputs(ret, { po_breakdown: [{ po_id: 1 }] }, manager);
    await service.persistDebtAllocations(ret, [{ po_id: 1, return_amount: 30 }], 30, inputs, new Map(), manager);
    expect(repos.PurchaseReturnDebtAllocation.save).toHaveBeenCalledTimes(1);
    expect(amounts()).toEqual([{ po_id: 2, amount: 30 }]);
  });

  it('keeps legacy completed returns without allocation rows attributed to their source PO', async () => {
    const legacy = {
      id: 14, po_id: 1, supplier_id: 1, status: 'COMPLETED', return_type: 'VENDOR_RETURN',
      shipping_fee_refund: 0, items: [{ id: 1, quantity: 1, subtotal: 20, unit_price: 20, source_vat_rate: 0 }],
    };
    setup([order(1, 100, 0, '2026-01-01'), order(2, 50, 0, '2026-01-02')], [legacy]);
    expect((await service.loadDebtAllocationsByPo([1, 2], manager)).size).toBe(0);

    const ret = { id: 15, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    const inputs = await service.loadDebtAllocationInputs(ret, { po_breakdown: [{ po_id: 1 }] }, manager);
    expect(inputs.reduced.get(1)).toBe(20);
    expect(inputs.reduced.get(2)).toBe(0);
  });

  it('subtracts stored allocations per receiving PO in supplier balances', async () => {
    const settled = {
      id: 20, po_id: 1, supplier_id: 1, status: 'COMPLETED', return_type: 'VENDOR_RETURN',
      shipping_fee_refund: 0, items: [{ id: 1, quantity: 1, subtotal: 30, unit_price: 30, source_vat_rate: 0 }],
    };
    setup([order(1, 100, 70, '2026-01-01'), order(2, 50, 0, '2026-01-02')], [settled], [
      { id: 1, purchase_return_id: 20, po_id: 2, amount: 30 },
    ]);
    const builder = (rows: any[]) => {
      const qb: any = { getMany: async () => rows };
      for (const method of ['leftJoin', 'leftJoinAndSelect', 'select', 'where', 'andWhere']) qb[method] = () => qb;
      return qb;
    };
    for (const name of ['PurchaseOrder', 'GoodsReceipt', 'PurchaseReturn']) {
      (repos[name] as any).createQueryBuilder = () => builder(repos[name].rows);
    }
    const balances = await service.loadSupplierPurchaseBalances(manager, 'POST_VAT');
    expect(balances.map((row: any) => [row.po_code, row.remaining])).toEqual([
      ['PO-TEST-01', 0],
      ['PO-TEST-02', 20],
    ]);
  });

  it('skips allocation when the allocation table is not available', async () => {
    setup([order(1, 100, 100, '2026-01-01')]);
    delete (repos as any).PurchaseReturnDebtAllocation;
    const ret = { id: 16, po_id: 1, supplier_id: 1, status: 'STOCK_CONFIRMED', items: [] };
    expect(await service.loadDebtAllocationInputs(ret, { po_breakdown: [{ po_id: 1 }] }, manager)).toBeNull();
  });
});
