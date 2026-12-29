import { CustomersController } from '../../customers/customers.controller';
import { InventoryController } from '../../inventory/inventory.controller';
import { PurchaseReturnsController } from '../../inventory/purchase-returns.controller';
import { InventorySamplesController } from '../../inventory/samples/inventory-samples.controller';
import { PurchasingController } from '../../purchasing/purchasing.controller';
import { SuppliersController } from '../../suppliers/suppliers.controller';

describe('BOOKING-HIDE-OTHERS: strip booking fields outside products/sales', () => {
  const sampleProduct = () => ({
    id: 10,
    sku: 'SP-DEMO-01',
    name: 'Sản phẩm Demo 01',
    quantity_in_stock: 50,
    booking_stock: 12,
    approved_booking_stock: 8,
    display_booking_stock: 12,
    display_approved_booking_stock: 8,
  });

  const makeAuth = (pkgEnabled: boolean, canViewProd: boolean) => ({
    permCache: {
      hasAny: jest.fn(async (_groupId: number, perms: Array<{ module: string; action: string }>) =>
        perms.some((p) => p.module === 'PRODUCTION' && p.action === 'view') ? canViewProd : false,
      ),
    } as any,
    entitlements: {
      isEnabled: jest.fn().mockResolvedValue(pkgEnabled),
    } as any,
  });

  const req = { user: { id: 1, groupId: 5 } };

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('CustomersController GET /customers/:id/orders & portrait-360 (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const service: any = {
      getOrders: jest.fn(async () => [{ id: 1, order_code: 'SO-01', items: [{ id: 1, product: sampleProduct() }] }]),
      getPortrait360Data: jest.fn(async () => ({
        customer: { id: 1, name: 'Khách hàng Demo 01', credit_balance: 0 },
        salesOrders: [{ id: 1, items: [{ id: 1, product: sampleProduct() }] }],
      })),
    };
    const ctrl = new CustomersController(service, permCache, entitlements);

    const orders: any = await ctrl.getOrders(1, req);
    const portrait: any = await ctrl.getPortrait360(1, req);

    for (const payload of [orders, portrait]) {
      const json = JSON.stringify(payload);
      if (see) {
        expect(json).toContain('booking_stock');
        expect(json).toContain('approved_booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
        expect(json).not.toContain('display_booking_stock');
      }
    }
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('InventoryController GET /inventory/goods-receipt/pending (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const invService: any = {
      countPendingReceipts: jest.fn(async () => ({ count: 1 })),
      getPendingReceipts: jest.fn(async () => [
        {
          id: 1,
          code: 'PNK-01',
          items: [{ id: 1, product: sampleProduct() }],
          purchase_order: { id: 2, items: [{ id: 3, product: sampleProduct() }] },
        },
      ]),
    };
    const ctrl = new InventoryController(invService, undefined, undefined, undefined, permCache, entitlements);

    expect(await ctrl.getPendingGoodsReceipts('1', req)).toEqual({ count: 1 });
    const pending: any = await ctrl.getPendingGoodsReceipts(undefined, req);
    const json = JSON.stringify(pending);
    if (see) {
      expect(json).toContain('booking_stock');
      expect(json).toContain('approved_booking_stock');
    } else {
      expect(json).not.toContain('booking_stock');
      expect(json).not.toContain('approved_booking_stock');
    }
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('PurchaseReturnsController list & detail & mutations (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const detail = () => ({ id: 7, code: 'THNCC-01', items: [{ id: 1, product: sampleProduct() }] });
    const prService: any = {
      countAll: jest.fn(async () => ({ count: 1 })),
      listAll: jest.fn(async () => [detail()]),
      getDetail: jest.fn(async () => detail()),
      createDraft: jest.fn(async () => detail()),
      updateDraft: jest.fn(async () => detail()),
      submitReturn: jest.fn(async () => detail()),
      confirmStock: jest.fn(async () => detail()),
      settleReturn: jest.fn(async () => detail()),
      convertRefundToDebtOffset: jest.fn(async () => detail()),
      cancelReturn: jest.fn(async () => detail()),
    };
    const ctrl = new PurchaseReturnsController(prService, permCache, entitlements);

    const listRes: any = await ctrl.listAll(req);
    const detailRes: any = await ctrl.getDetail(7, req);
    const createdRes: any = await ctrl.createDraft({} as any, { ...req, headers: {} });
    const updatedRes: any = await ctrl.updateDraft(7, {} as any, req);

    for (const payload of [listRes, detailRes, createdRes, updatedRes]) {
      const json = JSON.stringify(payload);
      if (see) {
        expect(json).toContain('booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
      }
    }
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('InventorySamplesController transactions list/detail/mutations (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const tx = () => ({ id: 3, code: 'XHM-01', items: [{ id: 1, product: sampleProduct() }] });
    const samplesService: any = {
      getTransactions: jest.fn(async () => ({ items: [tx()], truncated: false, limit: 500 })),
      getTransaction: jest.fn(async () => tx()),
      createTransaction: jest.fn(async () => tx()),
      updateTransaction: jest.fn(async () => tx()),
      confirmTransaction: jest.fn(async () => tx()),
    };
    const ctrl = new InventorySamplesController(samplesService, permCache, entitlements);

    const listRes: any = await ctrl.getTransactions(undefined, undefined, req);
    const oneRes: any = await ctrl.getTransaction('3', req);
    const createdRes: any = await ctrl.createTransaction({ items: [] } as any, req);

    for (const payload of [listRes, oneRes, createdRes]) {
      const json = JSON.stringify(payload);
      if (see) {
        expect(json).toContain('booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
      }
    }
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('PurchasingController list, detail, and pooled aggregate (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const po = () => ({ id: 11, po_code: 'PO-01', items: [{ id: 1, product: sampleProduct() }] });
    const pService: any = {
      getAllPOs: jest.fn(async () => [po()]),
      getPODetail: jest.fn(async () => po()),
      getPooledAggregate: jest.fn(async () => ({
        pooled_po: { id: 11, child_pos: [po()] },
        aggregated_items: [{ product_id: 10, product: sampleProduct() }],
      })),
    };
    const ctrl = new PurchasingController(pService, permCache, entitlements);

    const listRes: any = await ctrl.findAll(undefined, undefined, undefined, req);
    const detailRes: any = await ctrl.findOne(11, req);
    const aggRes: any = await ctrl.getPooledAggregate(11, req);

    for (const payload of [listRes, detailRes, aggRes]) {
      const json = JSON.stringify(payload);
      if (see) {
        expect(json).toContain('booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
      }
    }
  });

  it.each([
    [true, true, true],
    [false, true, false],
    [true, false, false],
  ])('SuppliersController findOne & update (pkg=%s perm=%s -> see=%s)', async (pkg, perm, see) => {
    const { permCache, entitlements } = makeAuth(pkg, perm);
    const supplier = () => ({
      id: 4,
      name: 'Xưởng Demo',
      routings: [{ id: 1, product: sampleProduct() }],
    });
    const supService: any = {
      findOne: jest.fn(async () => supplier()),
      update: jest.fn(async () => supplier()),
    };
    const ctrl = new SuppliersController(supService, permCache, entitlements);

    const oneRes: any = await ctrl.findOne(4, req);
    const updRes: any = await ctrl.update(4, {}, req);

    for (const payload of [oneRes, updRes]) {
      const json = JSON.stringify(payload);
      if (see) {
        expect(json).toContain('booking_stock');
      } else {
        expect(json).not.toContain('booking_stock');
        expect(json).not.toContain('approved_booking_stock');
      }
    }
  });
});
