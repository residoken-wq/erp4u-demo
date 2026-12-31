import { isExportedDeliveryStatus } from '../sales/delivery-status';
import { InventoryService } from '../inventory/inventory.service';
import { ProductsService } from '../products/products.service';
import { PfoDemandService } from './pfo-demand.service';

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
    params: Record<string, unknown>;
    groupBys: string[];
    queriedIds: number[];
  }> = [];

  const createQueryBuilder = jest.fn(() => {
    const call = {
      selects: [] as Array<[string, string | undefined]>,
      wheres: [] as Array<[string, Record<string, unknown> | undefined]>,
      params: {} as Record<string, unknown>,
      groupBys: [] as string[],
      queriedIds: [] as number[],
    };
    queryCalls.push(call);

    let filterItemType: string | undefined;
    let filterIds: number[] = [];
    let excludedWarehouse: string | undefined;
    let tpWarehouse = 'KHO_TP';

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
      setParameter: jest.fn((key: string, value: unknown) => {
        call.params[key] = value;
        if (key === 'tpWarehouse') tpWarehouse = String(value);
        return qb;
      }),
      groupBy: jest.fn((col: string) => {
        call.groupBys.push(col);
        return qb;
      }),
      getRawMany: jest.fn(async () => {
        const totals = new Map<number, { tp: number; all: number }>();
        for (const row of rawStocks) {
          if (filterItemType && row.item_type !== filterItemType) continue;
          if (!filterIds.includes(row.item_id)) continue;
          if (excludedWarehouse && row.warehouse_code === excludedWarehouse) continue;
          const entry = totals.get(row.item_id) || { tp: 0, all: 0 };
          if (row.warehouse_code === tpWarehouse) {
            entry.tp += Number(row.quantity);
          }
          entry.all += Number(row.quantity);
          totals.set(row.item_id, entry);
        }
        return [...totals.entries()].map(([item_id, entry]) => ({
          item_id: String(item_id),
          tp_quantity: String(entry.tp),
          all_quantity: String(entry.all),
        }));
      }),
    };

    return qb;
  });

  return { stockRepo: { createQueryBuilder }, queryCalls };
}

function cloneOrders<T>(orders: T): T {
  return JSON.parse(JSON.stringify(orders));
}

function project(row: any, select: any): any {
  if (row == null || select === true) return row;
  if (Array.isArray(row)) return row.map(value => project(value, select));
  return Object.fromEntries(Object.keys(select).map(key => [key, project(row[key], select[key])]));
}

function legacyComputeDemandSuggestions(
  orders: any[],
  allStocks: RawStockRow[],
  componentsBySku: Map<string, any[]>,
) {
  const filteredOrders = orders.filter(o => {
    if (o.pfos && o.pfos.length > 0) return false;
    if (o.items && o.items.length > 0) {
      let allDelivered = true;
      for (const item of o.items) {
        let deliveredQty = 0;
        if (o.deliveries) {
          for (const d of o.deliveries) {
            if (isExportedDeliveryStatus(d.status) && d.items) {
              for (const deliveryItem of d.items) {
                if (deliveryItem.sku === item.sku) deliveredQty += Number(deliveryItem.quantity);
              }
            }
          }
        }
        if (deliveredQty < Number(item.quantity)) {
          allDelivered = false;
          break;
        }
      }
      if (allDelivered) return false;
    }
    return true;
  });

  const stockMap = new Map<string, number>();
  const stockMapAll = new Map<string, number>();
  allStocks.forEach(s => {
    if (s.item_type === 'PRODUCT' && s.warehouse_code === 'KHO_TP') {
      const key = String(s.item_id);
      stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
    }
    if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
      const key = String(s.item_id);
      stockMapAll.set(key, (stockMapAll.get(key) || 0) + Number(s.quantity));
    }
  });

  const enrichedOrders = [];
  for (const o of filteredOrders) {
    let canFulfill = true;
    let totalItems = 0;
    const enrichedItems = [];

    for (const item of o.items) {
      let stock = 0;
      let totalStock = 0;
      let availableStock = 0;
      const product = item.product;
      const approvedBooking = Number(product?.approved_booking_stock || 0);
      const bookingStock = Number(product?.booking_stock || 0);

      if (product) {
        if (product.product_type === 'COMBO') {
          const components = componentsBySku.get(product.sku) || [];
          if (components.length > 0) {
            let minStockTp = Infinity;
            let minStockAll = Infinity;
            let minAvailableAll = Infinity;
            for (const c of components) {
              if (c.child_product) {
                const childId = String(c.child_product.id);
                const childStockTp = stockMap.get(childId) || 0;
                const childStockAll = stockMapAll.get(childId) || 0;
                const childApproved = Number(c.child_product.approved_booking_stock || 0);
                const childAvailable = Math.max(0, childStockAll - childApproved);
                const reqQty = Number(c.quantity) || 1;

                const possibleTp = Math.floor(childStockTp / reqQty);
                const possibleAll = Math.floor(childStockAll / reqQty);
                const possibleAvailable = Math.floor(childAvailable / reqQty);

                if (possibleTp < minStockTp) minStockTp = possibleTp;
                if (possibleAll < minStockAll) minStockAll = possibleAll;
                if (possibleAvailable < minAvailableAll) minAvailableAll = possibleAvailable;
              }
            }
            stock = minStockTp === Infinity ? 0 : minStockTp;
            totalStock = minStockAll === Infinity ? 0 : minStockAll;
            availableStock = minAvailableAll === Infinity ? 0 : minAvailableAll;
          }
        } else {
          stock = stockMap.get(String(product.id)) || 0;
          totalStock = stockMapAll.get(String(product.id)) || 0;
          availableStock = Math.max(0, totalStock - approvedBooking);
        }
      }

      totalItems++;
      if (availableStock < Number(item.quantity)) canFulfill = false;

      enrichedItems.push({
        ...item,
        available_stock_tp: stock,
        total_stock: totalStock,
        approved_booking_stock: approvedBooking,
        booking_stock: bookingStock,
        available_stock: availableStock,
      });
    }

    if (!o.customer_name && o.customer) {
      o.customer_name = o.customer.name;
    }
    const has_pending_export = o.deliveries && o.deliveries.some((d: any) => d.status === 'PENDING_EXPORT');
    enrichedOrders.push({
      ...o,
      items: enrichedItems,
      can_fulfill_stock: totalItems > 0 && canFulfill,
      has_pending_export,
    });
  }

  return enrichedOrders;
}

describe('PfoDemandService.getDemandSuggestions batching and stock aggregation', () => {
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

    const orders = [
      {
        id: 501,
        status: 'SO_CONFIRMED',
        total_amount: '12000',
        shipping_address: 'Địa chỉ Demo 01',
        receiver_name: 'Khách hàng Demo 01',
        receiver_phone: '0900000001',
        order_code: 'SO-DEMO-01',
        customer_name: 'Khách hàng Demo 01',
        delivery_date: '2026-12-30',
        pfos: [],
        deliveries: [
          { status: 'DELIVERED', items: [{ sku: 'SP-DEMO-01', quantity: 5 }] },
          { status: 'PENDING_EXPORT', items: [{ sku: 'CB-DEMO-01', quantity: 2 }] },
        ],
        items: [
          { id: 101, sku: 'SP-DEMO-01', quantity: '15', product: stdProduct, product_id: 10, booking_status: 'CONFIRMED' },
          { id: 102, sku: 'CB-DEMO-01', quantity: '5', product: comboProduct },
        ],
      },
      {
        id: 502,
        status: 'SO_PENDING',
        order_code: 'SO-DEMO-02',
        customer_name: '',
        customer: { name: 'Khách hàng Demo 02' },
        delivery_date: '2026-12-31',
        pfos: [],
        deliveries: [],
        items: [
          { id: 103, sku: 'CB-DEMO-01', quantity: '3', product: comboProduct },
        ],
      },
      {
        id: 503,
        status: 'DEPOSITED',
        order_code: 'SO-DEMO-03',
        customer_name: 'Khách hàng Demo 03',
        delivery_date: '2027-01-01',
        pfos: [{ id: 1, code: 'PFO-01' }],
        deliveries: [],
        items: [
          {
            id: 104,
            sku: 'SP-PLANNED',
            quantity: '2',
            product: { id: 888, sku: 'SP-PLANNED', product_type: 'STANDARD' },
          },
        ],
      },
      {
        id: 504,
        status: 'SAMPLE_APPROVED',
        order_code: 'SO-DEMO-04',
        customer_name: 'Khách hàng Demo 04',
        delivery_date: '2027-01-02',
        pfos: [],
        deliveries: [
          { status: 'SHIPPED', items: [{ sku: 'SP-DONE', quantity: 4 }] },
        ],
        items: [
          {
            id: 105,
            sku: 'SP-DONE',
            quantity: '4',
            product: { id: 777, sku: 'SP-DONE', product_type: 'STANDARD' },
          },
        ],
      },
      { id: 505, status: 'CANCELLED', items: [], deliveries: [], pfos: [] },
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
      { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_BTP', quantity: 2 },
      { item_type: 'PRODUCT', item_id: 21, warehouse_code: 'KHO_MAU', quantity: 50 },
      { item_type: 'PRODUCT', item_id: 22, warehouse_code: 'KHO_TP', quantity: 25 },
      { item_type: 'PRODUCT', item_id: 22, warehouse_code: 'KHO_BTP', quantity: 6 },
      { item_type: 'PRODUCT', item_id: 777, warehouse_code: 'KHO_TP', quantity: 40 },
      { item_type: 'PRODUCT', item_id: 888, warehouse_code: 'KHO_TP', quantity: 40 },
      { item_type: 'PRODUCT', item_id: 999, warehouse_code: 'KHO_TP', quantity: 500 },
      { item_type: 'MATERIAL', item_id: 10, warehouse_code: 'KHO_TP', quantity: 100 },
    ];

    const productRepo = {
      find: jest.fn(async () => [{ id: 20, sku: 'CB-DEMO-01' }]),
    };
    const componentRepo = {
      find: jest.fn(async ({ select }) => project(rawComponents, select)),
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
    const getStockSpy = jest.spyOn(inventoryService, 'getProductStockTotalsWithTp');

    const orderRepo = {
      find: jest.fn(async ({ where, select, order }) => {
        expect(order).toEqual({ delivery_date: 'ASC', id: 'ASC' });
        expect(where.status.value).toEqual(['SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED']);
        return project(orders.filter(o => where.status.value.includes(o.status)), select);
      }),
    };

    const pfoDemandService = Object.assign(Object.create(PfoDemandService.prototype), {
      orderRepo,
      productsService,
      inventoryService,
    });

    return {
      pfoDemandService,
      orderRepo,
      orders,
      rawStocks,
      rawComponents,
      productRepo,
      componentRepo,
      getComboSpy,
      getStockSpy,
      queryCalls,
    };
  }

  it('loads combo components once per distinct combo SKU', async () => {
    const { pfoDemandService, productRepo, componentRepo, getComboSpy } = setupFixture();

    await pfoDemandService.getDemandSuggestions();

    expect(getComboSpy).toHaveBeenCalledTimes(1);
    expect(getComboSpy).toHaveBeenCalledWith(['CB-DEMO-01'], true);
    expect(productRepo.find).toHaveBeenCalledTimes(1);
    expect(componentRepo.find).toHaveBeenCalledTimes(1);
  });

  it('queries stock totals only for needed product IDs with KHO_TP and excludes KHO_MAU', async () => {
    const { pfoDemandService, getStockSpy, queryCalls } = setupFixture();

    await pfoDemandService.getDemandSuggestions();

    expect(getStockSpy).toHaveBeenCalledTimes(1);
    const requestedIds = (getStockSpy.mock.calls[0][0] as number[]).slice().sort((a, b) => a - b);
    expect(requestedIds).toEqual([10, 20, 21, 22]);
    expect(requestedIds).not.toContain(777);
    expect(requestedIds).not.toContain(888);
    expect(requestedIds).not.toContain(999);

    expect(queryCalls).toHaveLength(1);
    const sqlCall = queryCalls[0];
    expect(sqlCall.selects).toEqual([
      ['s.item_id', 'item_id'],
      ['COALESCE(SUM(CASE WHEN s.warehouse_code = :tpWarehouse THEN s.quantity ELSE 0 END), 0)', 'tp_quantity'],
      ['COALESCE(SUM(s.quantity), 0)', 'all_quantity'],
    ]);
    expect(sqlCall.wheres).toEqual([
      ['s.item_type = :itemType', { itemType: 'PRODUCT' }],
      ['s.item_id IN (:...ids)', { ids: expect.arrayContaining([10, 20, 21, 22]) }],
      ['s.warehouse_code <> :sampleWarehouse', { sampleWarehouse: 'KHO_MAU' }],
    ]);
    expect(sqlCall.params).toEqual({ tpWarehouse: 'KHO_TP' });
    expect(sqlCall.groupBys).toEqual(['s.item_id']);
  });

  it.each([1, 100])('keeps query counts fixed for %i orders with the same products', async count => {
    const { orders, pfoDemandService, orderRepo, productRepo, componentRepo, queryCalls } = setupFixture();
    const sample = orders[0];
    orders.splice(0, orders.length, ...Array.from({ length: count }, (_, id) => ({ ...sample, id })));
    expect(await pfoDemandService.getDemandSuggestions()).toHaveLength(count);
    for (const repo of [orderRepo, productRepo, componentRepo]) expect(repo.find).toHaveBeenCalledTimes(1);
    expect(queryCalls).toHaveLength(1);
  });

  it('preserves legacy lines, stock and UI fields for partial, complete, planned and cancelled orders', async () => {
    const { pfoDemandService, orders, rawStocks, rawComponents } = setupFixture();

    const actual = await pfoDemandService.getDemandSuggestions();
    const expected = legacyComputeDemandSuggestions(
      cloneOrders(orders.filter(o => o.status !== 'CANCELLED')),
      rawStocks,
      new Map([['CB-DEMO-01', rawComponents]]),
    );

    expect(actual).toEqual(expected.map(({ pfos, deliveries, items, ...order }) => ({
      ...order,
      items: items.map(({ product, ...line }) => ({
        ...line, product: { id: product.id, name: product.name },
      })),
    })));
    expect(actual).toHaveLength(2);
    expect(actual[0]).toMatchObject({
      id: 501,
      can_fulfill_stock: false,
      has_pending_export: true,
    });
    expect(actual[0].items[0]).toMatchObject({
      sku: 'SP-DEMO-01',
      available_stock_tp: 12,
      total_stock: 15,
      available_stock: 11,
    });
    expect(actual[0].items[1]).toMatchObject({
      sku: 'CB-DEMO-01',
      available_stock_tp: 8,
      total_stock: 10,
      available_stock: 8,
    });
    expect(actual[1]).toMatchObject({
      id: 502,
      customer_name: 'Khách hàng Demo 02',
      can_fulfill_stock: true,
      has_pending_export: false,
    });
  });

  it('returns empty array without querying combos or stock when no eligible orders exist', async () => {
    const { pfoDemandService, orderRepo, getComboSpy, getStockSpy } = setupFixture();
    orderRepo.find.mockResolvedValue([]);

    await expect(pfoDemandService.getDemandSuggestions()).resolves.toEqual([]);
    expect(getComboSpy).not.toHaveBeenCalled();
    expect(getStockSpy).not.toHaveBeenCalled();
  });
});
