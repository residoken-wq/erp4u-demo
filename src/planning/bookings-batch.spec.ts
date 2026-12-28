import { BookingStatus } from '../sales/sales-order-item.entity';
import { InventoryService } from '../inventory/inventory.service';
import { ProductsService } from '../products/products.service';
import { PlanningService } from './planning.service';

type RawStockRow = {
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  warehouse_code: string;
  quantity: number;
};

function createStockRepoMock(rawStocks: RawStockRow[]) {
  const queryCalls: Array<{
    selects: Array<[string, string | undefined]>;
    wheres: Array<[string, Record<string, unknown> | undefined]>;
    groupBys: string[];
    queriedIds: number[];
  }> = [];

  const createQueryBuilder = jest.fn(() => {
    const call = {
      selects: [] as Array<[string, string | undefined]>,
      wheres: [] as Array<[string, Record<string, unknown> | undefined]>,
      groupBys: [] as string[],
      queriedIds: [] as number[],
    };
    queryCalls.push(call);

    let filterItemType: string | undefined;
    let filterIds: number[] = [];
    let excludedWarehouse: string | undefined;

    const qb = {
      select: jest.fn((expr: string, alias?: string) => {
        call.selects.push([expr, alias]);
        return qb;
      }),
      addSelect: jest.fn((expr: string, alias?: string) => {
        call.selects.push([expr, alias]);
        return qb;
      }),
      where: jest.fn((clause: string, params?: Record<string, unknown>) => {
        call.wheres.push([clause, params]);
        if (params?.itemType) filterItemType = String(params.itemType);
        return qb;
      }),
      andWhere: jest.fn((clause: string, params?: Record<string, unknown>) => {
        call.wheres.push([clause, params]);
        if (Array.isArray(params?.ids)) {
          filterIds = params.ids.map(Number);
          call.queriedIds.push(...filterIds);
        }
        if (params?.sampleWarehouse) {
          excludedWarehouse = String(params.sampleWarehouse);
        }
        return qb;
      }),
      groupBy: jest.fn((col: string) => {
        call.groupBys.push(col);
        return qb;
      }),
      getRawMany: jest.fn(async () => {
        const totals = new Map<number, number>();
        for (const row of rawStocks) {
          if (filterItemType && row.item_type !== filterItemType) continue;
          if (!filterIds.includes(row.item_id)) continue;
          if (excludedWarehouse && row.warehouse_code === excludedWarehouse) continue;
          totals.set(row.item_id, (totals.get(row.item_id) || 0) + Number(row.quantity));
        }
        return [...totals.entries()].map(([item_id, total_quantity]) => ({
          item_id: String(item_id),
          total_quantity: String(total_quantity),
        }));
      }),
    };

    return qb;
  });

  return { stockRepo: { createQueryBuilder }, queryCalls };
}

function legacyComputeBookings(
  items: any[],
  allStocks: RawStockRow[],
  componentsBySku: Map<string, any[]>,
) {
  const stockMap = new Map<number, number>();
  for (const s of allStocks) {
    if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
      const key = Number(s.item_id);
      stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
    }
  }

  const results = [];
  for (const item of items) {
    const product = item.product;
    let comboComponents: any[] = [];
    let minRealStock = Infinity;
    let minApprovedBooking = Infinity;
    let minAvailableStock = Infinity;
    let minBookingStock = Infinity;
    const realStock = product ? stockMap.get(product.id) || 0 : 0;
    const approvedBooking = Number(product?.approved_booking_stock || 0);
    const bookingStockTotal = Number(product?.booking_stock || 0);
    const availableStock = Math.max(0, realStock - approvedBooking);

    if (product?.product_type === 'COMBO') {
      const components = componentsBySku.get(product.sku) || [];
      comboComponents = components.map(c => {
        const childStock = c.child_product ? stockMap.get(c.child_product.id) || 0 : 0;
        const childApproved = Number(c.child_product?.approved_booking_stock || 0);
        const childAvailable = Math.max(0, childStock - childApproved);
        const childBooking = Number(c.child_product?.booking_stock || 0);
        const reqQty = Number(c.quantity) || 1;

        const possibleStock = Math.floor(childStock / reqQty);
        const possibleApproved = Math.floor(childApproved / reqQty);
        const possibleAvailable = Math.floor(childAvailable / reqQty);
        const possibleBooking = Math.floor(childBooking / reqQty);

        if (possibleStock < minRealStock) minRealStock = possibleStock;
        if (possibleApproved < minApprovedBooking) minApprovedBooking = possibleApproved;
        if (possibleAvailable < minAvailableStock) minAvailableStock = possibleAvailable;
        if (possibleBooking < minBookingStock) minBookingStock = possibleBooking;

        return {
          sku: c.child_product?.sku || '',
          name: c.child_product?.name || '',
          quantity_per_combo: Number(c.quantity),
          total_needed: Number(item.booked_quantity || 0) * Number(c.quantity),
          real_stock: childStock,
          approved_booking_stock: childApproved,
          available_stock: childAvailable,
        };
      });
    }

    const finalRealStock =
      product?.product_type === 'COMBO' ? (minRealStock === Infinity ? 0 : minRealStock) : realStock;
    const finalApprovedBooking =
      product?.product_type === 'COMBO'
        ? minApprovedBooking === Infinity
          ? 0
          : minApprovedBooking
        : approvedBooking;
    const finalAvailableStock =
      product?.product_type === 'COMBO'
        ? minAvailableStock === Infinity
          ? 0
          : minAvailableStock
        : availableStock;
    const finalBookingStock =
      product?.product_type === 'COMBO'
        ? minBookingStock === Infinity
          ? 0
          : minBookingStock
        : bookingStockTotal;

    const pfos = Array.isArray(item.order?.pfos) ? item.order.pfos : [];
    const latestPfo =
      pfos.length > 0 ? [...pfos].sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0))[0] : null;

    results.push({
      id: item.id,
      sku: item.sku,
      product_name: product?.name || '',
      product_type: product?.product_type || 'STANDARD',
      quantity: Number(item.quantity),
      booked_quantity: Number(item.booked_quantity || 0),
      booking_status: item.booking_status,
      booking_expires_at: item.booking_expires_at,
      order_code: item.order?.order_code || '',
      customer_name: item.order?.customer_name || item.order?.customer?.name || '',
      delivery_date: item.order?.delivery_date,
      assigned_to_name: item.order?.assigned_to?.full_name || '',
      plan_code: latestPfo?.code || '',
      order_id: item.order?.id,
      real_stock: finalRealStock,
      approved_booking_stock: finalApprovedBooking,
      booking_stock: finalBookingStock,
      available_stock: finalAvailableStock,
      combo_components: comboComponents.length > 0 ? comboComponents : undefined,
    });
  }
  return results;
}

describe('PlanningService.getAllBookings batching and stock aggregation', () => {
  function setupFixture() {
    const stdProduct = {
      id: 10,
      sku: 'SP-DEMO-01',
      name: 'Sản phẩm Demo 01',
      product_type: 'STANDARD',
      approved_booking_stock: 4,
      booking_stock: 9,
    };
    const childA = {
      id: 21,
      sku: 'TP-DEMO-A',
      name: 'Thành phần Demo A',
      product_type: 'STANDARD',
      approved_booking_stock: 3,
      booking_stock: 7,
    };
    const childB = {
      id: 22,
      sku: 'TP-DEMO-B',
      name: 'Thành phần Demo B',
      product_type: 'STANDARD',
      approved_booking_stock: 5,
      booking_stock: 11,
    };
    const comboProduct = {
      id: 20,
      sku: 'CB-DEMO-01',
      name: 'Combo Demo 01',
      product_type: 'COMBO',
      approved_booking_stock: 0,
      booking_stock: 0,
    };

    const items = [
      {
        id: 101,
        sku: 'SP-DEMO-01',
        quantity: '15',
        booked_quantity: '6',
        booking_status: BookingStatus.CONFIRMED,
        booking_expires_at: null,
        product: stdProduct,
        order: {
          id: 501,
          order_code: 'SO-DEMO-01',
          customer_name: 'Khách hàng Demo 01',
          delivery_date: '2026-12-30',
          assigned_to: { full_name: 'Nhân viên Demo 01' },
          pfos: [{ id: 1, code: 'PFO-01' }, { id: 3, code: 'PFO-03' }],
        },
      },
      {
        id: 102,
        sku: 'CB-DEMO-01',
        quantity: '5',
        booked_quantity: '4',
        booking_status: BookingStatus.TEMPORARY,
        booking_expires_at: new Date('2026-12-29T10:00:00Z'),
        product: comboProduct,
        order: {
          id: 502,
          order_code: 'SO-DEMO-02',
          customer_name: '',
          customer: { name: 'Khách hàng Demo 02' },
          delivery_date: '2026-12-31',
          assigned_to: { full_name: 'Nhân viên Demo 02' },
          pfos: [],
        },
      },
      {
        id: 103,
        sku: 'CB-DEMO-01',
        quantity: '3',
        booked_quantity: '2',
        booking_status: BookingStatus.CONFIRMED,
        booking_expires_at: null,
        product: comboProduct,
        order: {
          id: 503,
          order_code: 'SO-DEMO-03',
          customer_name: 'Khách hàng Demo 03',
          delivery_date: '2027-01-02',
          assigned_to: null,
          pfos: [{ id: 7, code: 'PFO-07' }],
        },
      },
    ];

    const rawComponents = [
      { id: 1, parent_product: 20, child_product: childA, quantity: '2', sort_order: 1 },
      { id: 2, parent_product: 20, child_product: childB, quantity: '3', sort_order: 2 },
    ];

    const rawStocks: RawStockRow[] = [
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_TP', quantity: 12 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_BTP', quantity: 3 },
      { item_type: 'PRODUCT', item_id: 10, warehouse_code: 'KHO_MAU', quantity: 99 },
      { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_TP', quantity: 19 },
      { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_MAU', quantity: 50 },
      { item_type: 'PRODUCT', item_id: 22, warehouse_code: 'KHO_TP', quantity: 25 },
      { item_type: 'PRODUCT', item_id: 22, warehouse_code: 'KHO_BTP', quantity: 6 },
      { item_type: 'PRODUCT', item_id: 999, warehouse_code: 'KHO_TP', quantity: 500 },
      { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_NPL', quantity: 100 },
    ];

    const productRepo = {
      find: jest.fn(async () => [{ id: 20, sku: 'CB-DEMO-01' }]),
    };
    const componentRepo = {
      find: jest.fn(async () => rawComponents),
    };
    const productsService = Object.assign(Object.create(ProductsService.prototype), {
      productRepo,
      componentRepo,
    });
    const getComboSpy = jest.spyOn(productsService, 'getComboComponentsBySkus');

    const { stockRepo, queryCalls } = createStockRepoMock(rawStocks);
    const inventoryService = Object.assign(Object.create(InventoryService.prototype), {
      stockRepo,
    });
    const getStockSpy = jest.spyOn(inventoryService, 'getProductStockTotals');

    const orderItemRepo = {
      find: jest.fn(async () => items),
    };

    const planningService = Object.assign(Object.create(PlanningService.prototype), {
      orderItemRepo,
      productsService,
      inventoryService,
    });

    return {
      planningService,
      orderItemRepo,
      items,
      rawStocks,
      rawComponents,
      productRepo,
      componentRepo,
      getComboSpy,
      getStockSpy,
      queryCalls,
    };
  }

  it('fetches combo components once for duplicate combo SKUs (a)', async () => {
    const { planningService, productRepo, componentRepo, getComboSpy } = setupFixture();

    await planningService.getAllBookings();

    expect(getComboSpy).toHaveBeenCalledTimes(1);
    expect(getComboSpy).toHaveBeenCalledWith(['CB-DEMO-01']);
    expect(productRepo.find).toHaveBeenCalledTimes(1);
    expect(componentRepo.find).toHaveBeenCalledTimes(1);
  });

  it('queries stock totals only for needed product IDs and excludes KHO_MAU (b)', async () => {
    const { planningService, getStockSpy, queryCalls } = setupFixture();

    await planningService.getAllBookings();

    expect(getStockSpy).toHaveBeenCalledTimes(1);
    const requestedIds = (getStockSpy.mock.calls[0][0] as number[]).slice().sort((a, b) => a - b);
    expect(requestedIds).toEqual([10, 20, 21, 22]);
    expect(requestedIds).not.toContain(999);

    expect(queryCalls).toHaveLength(1);
    const sqlCall = queryCalls[0];
    expect(sqlCall.selects).toEqual([
      ['s.item_id', 'item_id'],
      ['COALESCE(SUM(s.quantity), 0)', 'total_quantity'],
    ]);
    expect(sqlCall.wheres).toEqual([
      ['s.item_type = :itemType', { itemType: 'PRODUCT' }],
      ['s.item_id IN (:...ids)', { ids: expect.arrayContaining([10, 20, 21, 22]) }],
      ['s.warehouse_code <> :sampleWarehouse', { sampleWarehouse: 'KHO_MAU' }],
    ]);
    expect(sqlCall.groupBys).toEqual(['s.item_id']);
  });

  it('returns response identical to the legacy calculation (c)', async () => {
    const { planningService, items, rawStocks, rawComponents } = setupFixture();

    const actual = await planningService.getAllBookings();
    const expected = legacyComputeBookings(
      items,
      rawStocks,
      new Map([['CB-DEMO-01', rawComponents]]),
    );

    expect(actual).toEqual(expected);
  });

  it('returns empty array without querying combos or stock when there are no bookings', async () => {
    const { planningService, orderItemRepo, getComboSpy, getStockSpy } = setupFixture();
    orderItemRepo.find.mockResolvedValue([]);

    await expect(planningService.getAllBookings()).resolves.toEqual([]);
    expect(getComboSpy).not.toHaveBeenCalled();
    expect(getStockSpy).not.toHaveBeenCalled();
  });
});
