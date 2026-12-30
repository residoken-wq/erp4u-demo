import { PurchasingService } from '../../purchasing/purchasing.service';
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
    items: [{ id, quantity: total }],
  });
  const receipt = (poId: number, amount: number) => ({
    id: poId, po_id: poId, status: GoodsReceiptStatus.COMPLETED, shipping_fee: 0,
    items: [{ id: poId, po_item_id: poId, quantity: amount, return_snapshot: { unit_price: 1, vat_rate: 0 } }],
  });

  let repos: Record<string, ReturnType<typeof makeRepo>>;
  let service: any;
  let manager: any;

  const setup = (orders: any[], returns: any[] = [], allocations: any[] = []) => {
    repos = {
      PurchaseOrder: makeRepo(orders),
      GoodsIssue: makeRepo([]),
      GoodsReceipt: makeRepo(orders.map((po) => receipt(po.id, po.total_amount))),
      PurchaseReturn: makeRepo(returns),
      PurchaseReturnItem: makeRepo([]),
      PurchaseReturnDebtAllocation: makeRepo(allocations),
    };
    manager = { getRepository: (entity: any) => repos[entity?.name] };
    service = Object.assign(Object.create(PurchaseReturnsService.prototype), {
      dataSource: { transaction: async (_level, work) => work(manager) },
      financeService: { getTransactionsForPoReferences: async () => [] },
      getPurchaseVatBasis: async () => 'POST_VAT',
    });
    const builder = (rows: any[]) => {
      const qb: any = { getMany: async () => rows.filter(row => row.type !== 'POOLED') };
      for (const method of ['leftJoin', 'leftJoinAndSelect', 'select', 'where', 'andWhere']) qb[method] = () => qb;
      return qb;
    };
    for (const name of ['PurchaseOrder', 'GoodsReceipt', 'PurchaseReturn']) {
      (repos[name] as any).createQueryBuilder = () => builder(repos[name].rows);
    }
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

  const checkBalances = async (expected: number[], pooledTotal?: number) => {
    const purchasing = Object.assign(Object.create(PurchasingService.prototype), { purchaseReturnsService: service });
    const balances = await service.getSupplierPurchaseBalances();
    const individual = await Promise.all(repos.PurchaseOrder.rows.map(po => purchasing.getPoNetPayable(po, manager)));
    expect([balances.map(row => row.remaining), individual]).toEqual([
      expected, pooledTotal == null ? expected : [...expected, pooledTotal],
    ]);
  };

  const completedReturn = (amount: number, shipping = 0, po_id = 1) => ({
    id: 30, po_id, supplier_id: 1, status: 'COMPLETED', return_type: 'VENDOR_RETURN',
    shipping_fee_refund: shipping, total_amount: amount + shipping,
    items: [{ id: 1, po_item_id: po_id, quantity: amount, subtotal: amount, unit_price: 1, source_vat_rate: 0 }],
  });

  it.each([
    [11006, 11006, 0, 0, 11006],
    [11006, 0, 0, 0, 0],
    [4000, 0, 2000, 0, 5006],
    [4000, 2000, 2000, 0, 7006],
    [4000, 4000, 2000, 100, 8906],
    [4000, 0, 8000, 100, 0],
  ])('returned %i, replaced %i, paid %i, refunded shipping %i => %i', async (goods, replacement, paid, shipping, expected) => {
    setup([order(1, 11006, paid, '2026-01-01')], [completedReturn(goods, shipping)]);
    if (replacement) repos.GoodsReceipt.rows.push({ ...receipt(1, replacement), id: 11 });
    await checkBalances([expected]);
  });

  it('keeps the original cap for a discounted PO with no replacement', async () => {
    const po = { ...order(1, 100, 0, '2026-01-01'), items: [{ id: 1, quantity: 120 }] };
    setup([po], [completedReturn(60)]);
    repos.GoodsReceipt.rows.splice(0, 1, receipt(1, 60), { ...receipt(1, 60), id: 11 });
    await checkBalances([40]);
  });

  it('applies incoming credit after capping replacement receipts, including during allocation', async () => {
    const credit = { ...completedReturn(30, 0, 2), id: 31 };
    setup([order(1, 100, 0, '2026-01-01'), order(2, 100, 70, '2026-01-02')],
      [completedReturn(40), credit], [{ purchase_return_id: 31, po_id: 1, amount: 30 }]);
    repos.GoodsReceipt.rows.push({ ...receipt(1, 50), id: 11 });
    await checkBalances([70, 0]);
    await settle({ id: 32, po_id: 2, supplier_id: 1 }, 100, 100, 70);
    expect(amounts().at(-1)).toEqual({ po_id: 1, amount: 70 });
  });

  it('reserves the source reduction when the replacement is returned again', async () => {
    setup([order(1, 100, 0, '2026-01-01'), order(2, 100, 0, '2026-01-02')], [completedReturn(100)]);
    repos.GoodsReceipt.rows.push({ ...receipt(1, 100), id: 11 });
    await settle({ id: 32, po_id: 1, supplier_id: 1 }, 100, 100, 0);
    expect(amounts()).toEqual([{ po_id: 1, amount: 100 }]);
  });

  it('reopens the paid source after its payment moved to another PO and goods were replaced', async () => {
    setup([order(1, 11006, 11006, '2026-01-01'), order(2, 12000, 0, '2026-01-02')]);
    const ret = completedReturn(11006);
    await settle(ret, 11006, 11006, 11006);
    repos.PurchaseReturn.rows.push(ret);
    expect(amounts()).toEqual([{ po_id: 2, amount: 11006 }]);
    await checkBalances([0, 994]);
    repos.GoodsReceipt.rows.push({ ...receipt(1, 11006), id: 11 });
    await checkBalances([11006, 994]);
  });

  it('counts a replacement on a pooled receipt only against its child', async () => {
    const child = { ...order(1, 100, 0, '2026-01-01'), parent_po_id: 3 };
    const pool = { ...order(3, 100, 0, '2026-01-01'), type: 'POOLED', child_pos: [child] };
    const ret = completedReturn(100, 0, 3);
    Object.assign(ret.items[0], { child_po_id: 1, po_item_id: 1 });
    setup([child, pool], [ret]);
    repos.GoodsReceipt.rows.splice(0, 2, ...[1, 2].map(id => ({ ...receipt(1, 100), po_id: 3, id })));
    await checkBalances([100], 100);
  });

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
    expect(inputs.returned.get(1)).toBe(20);
    expect(inputs.returned.get(2) ?? 0).toBe(0);
  });

  it('subtracts stored allocations per receiving PO in supplier balances', async () => {
    const settled = {
      id: 20, po_id: 1, supplier_id: 1, status: 'COMPLETED', return_type: 'VENDOR_RETURN',
      shipping_fee_refund: 0, items: [{ id: 1, quantity: 1, subtotal: 30, unit_price: 30, source_vat_rate: 0 }],
    };
    setup([order(1, 100, 70, '2026-01-01'), order(2, 50, 0, '2026-01-02')], [settled], [
      { id: 1, purchase_return_id: 20, po_id: 2, amount: 30 },
    ]);
    const balances = await service.getSupplierPurchaseBalances();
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

  describe('receipt price higher than PO with partial return and replacement', () => {
    const pricedPo = (id: number, qty: number, poPrice: number, total = qty * poPrice, parent_po_id?: number) => ({
      id,
      supplier_id: 1,
      type: 'MATERIAL',
      status: 'CONFIRMED',
      po_code: 'PO-PRICE-' + id,
      total_amount: total,
      paid_amount: 0,
      created_at: new Date('2026-02-01'),
      ...(parent_po_id ? { parent_po_id } : {}),
      items: [{ id: id * 10, quantity: qty, unit_price: poPrice }],
    });
    const pricedReceipt = (id: number, poId: number, poItemId: number, qty: number, unitPrice: number, shipping = 0) => ({
      id,
      po_id: poId,
      status: GoodsReceiptStatus.COMPLETED,
      shipping_fee: shipping,
      payable_amount: qty * unitPrice,
      items: [{ id: id * 100, po_item_id: poItemId, quantity: qty, return_snapshot: { unit_price: unitPrice, vat_rate: 0 } }],
    });
    const pricedReturn = (id: number, poId: number, poItemId: number, qty: number, unitPrice: number, shippingRefund = 0, childPoId?: number) => ({
      id,
      po_id: poId,
      supplier_id: 1,
      status: 'COMPLETED',
      return_type: 'VENDOR_RETURN',
      shipping_fee_refund: shippingRefund,
      total_amount: qty * unitPrice + shippingRefund,
      total_goods_amount: qty * unitPrice,
      items: [{ id: id * 100, po_item_id: poItemId, ...(childPoId ? { child_po_id: childPoId } : {}), quantity: qty, unit_price: unitPrice, subtotal: qty * unitPrice, source_vat_rate: 0 }],
    });

    it.each([
      {
        name: 'PO 10x100, nhập 10x120, không trả => 1000',
        receipts: [[10, 120, 0]],
        returns: [],
        expected: 1000,
      },
      {
        name: 'PO 10x100, nhập 10x120, trả 4x120, chưa nhập bù => 720',
        receipts: [[10, 120, 0]],
        returns: [[4, 120, 0]],
        expected: 720,
      },
      {
        name: 'PO 10x100, nhập 10x120, trả 4x120, nhập bù 4x120 => 1000',
        receipts: [[10, 120, 0], [4, 120, 0]],
        returns: [[4, 120, 0]],
        expected: 1000,
      },
      {
        name: 'PO 10x100, nhập 10x120, trả 4x120, nhập bù giá PO 4x100 => 1000',
        receipts: [[10, 120, 0], [4, 100, 0]],
        returns: [[4, 120, 0]],
        expected: 1000,
      },
      {
        name: 'nhập nhiều lần: 6x120, trả 4x120, nhập bù 4x120 => 720',
        receipts: [[6, 120, 0], [4, 120, 0]],
        returns: [[4, 120, 0]],
        expected: 720,
      },
      {
        name: 'nhập nhiều lần + bù giá PO: 6x120, trả 4x120, nhập bù 4x100 => 640',
        receipts: [[6, 120, 0], [4, 100, 0]],
        returns: [[4, 120, 0]],
        expected: 640,
      },
      {
        name: 'giá thấp hơn PO: 10x80, trả 4x80, nhập bù 4x80 => 800',
        receipts: [[10, 80, 0], [4, 80, 0]],
        returns: [[4, 80, 0]],
        expected: 800,
      },
      {
        name: 'có ship PNK & ship hoàn: 6x120 (ship 50), trả 4x120 (hoàn ship 30), nhập bù 4x120 => 690',
        receipts: [[6, 120, 50], [4, 120, 0]],
        returns: [[4, 120, 30]],
        expected: 690,
      },
    ])('$name', async ({ receipts, returns, expected }) => {
      const po = pricedPo(1, 10, 100);
      setup(
        [po],
        returns.map(([qty, price, ship], idx) => pricedReturn(30 + idx, 1, 10, qty, price, ship)),
      );
      repos.GoodsReceipt.rows.splice(
        0,
        1,
        ...receipts.map(([qty, price, ship], idx) => pricedReceipt(1 + idx, 1, 10, qty, price, ship)),
      );
      await checkBalances([expected]);
    });

    it.each([
      ['2026-12-30T10:00:00+07:00', 520],
      ['2026-12-31T00:00:00+07:00', 720],
    ])('phiếu trả hoàn tất %s => nợ %i (đơn cũ giữ nguyên số)', async (completed_at, expected) => {
      setup([pricedPo(1, 10, 100)], [{ ...pricedReturn(30, 1, 10, 4, 120), completed_at: new Date(completed_at) }]);
      repos.GoodsReceipt.rows.splice(0, 1, pricedReceipt(1, 1, 10, 10, 120));
      await checkBalances([expected]);
    });

    it('PO gộp: nhập gộp giá cao hơn PO, trả 1 phần và nhập bù vẫn khớp nợ từng PO con', async () => {
      const child1 = pricedPo(1, 10, 100, 1000, 3);
      const child2 = pricedPo(2, 10, 100, 1000, 3);
      const pool = { ...pricedPo(3, 0, 0, 2000), type: 'POOLED', items: [], child_pos: [child1, child2] };
      setup(
        [child1, child2, pool],
        [pricedReturn(40, 3, 10, 4, 120, 0, 1)],
      );
      repos.GoodsReceipt.rows.splice(
        0,
        repos.GoodsReceipt.rows.length,
        {
          id: 1,
          po_id: 3,
          status: GoodsReceiptStatus.COMPLETED,
          shipping_fee: 0,
          payable_amount: 1720,
          items: [
            { id: 101, po_item_id: 10, quantity: 6, return_snapshot: { unit_price: 120, vat_rate: 0 } },
            { id: 102, po_item_id: 20, quantity: 10, return_snapshot: { unit_price: 100, vat_rate: 0 } },
          ],
        },
        pricedReceipt(2, 3, 10, 4, 120, 0),
      );
      await checkBalances([720, 1000], 1720);
    });
  });
});
