import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PurchasingService, distributePooledPaymentCents } from '../purchasing.service';
import { PurchaseOrder, POStatus, POType } from '../entities/purchase-order.entity';

describe('Purchasing Payment & Pooling Logic', () => {
  describe('distributePooledPaymentCents', () => {
    it('returns empty array when childRows is empty', () => {
      expect(distributePooledPaymentCents(10000, [], 10000)).toEqual([]);
    });

    it('returns 0 cents for every child sorted by id when amountCents is 0', () => {
      const result = distributePooledPaymentCents(0, [
        { id: 20, po_code: 'PO-20', total_amount: 300000 },
        { id: 10, po_code: 'PO-10', total_amount: 700000 },
      ]);
      expect(result).toEqual([
        { po_id: 10, poCode: 'PO-10', cents: 0 },
        { po_id: 20, poCode: 'PO-20', cents: 0 },
      ]);
    });

    it('distributes indivisible cents via largest-remainder rounding without losing cents', () => {
      const result = distributePooledPaymentCents(100, [
        { id: 3, po_code: 'PO-3', total_amount: 1000 },
        { id: 1, po_code: 'PO-1', total_amount: 1000 },
        { id: 2, po_code: 'PO-2', total_amount: 1000 },
      ]);
      expect(result).toEqual([
        { po_id: 1, poCode: 'PO-1', cents: 34 },
        { po_id: 2, poCode: 'PO-2', cents: 33 },
        { po_id: 3, poCode: 'PO-3', cents: 33 },
      ]);
      expect(result.reduce((s, r) => s + r.cents, 0)).toBe(100);
    });

    it('falls back to equal split when all child weights and fallback total are 0', () => {
      const result = distributePooledPaymentCents(
        100,
        [
          { id: 1, po_code: 'PO-1', total_amount: 0 },
          { id: 2, po_code: 'PO-2', total_amount: 0 },
        ],
        0,
      );
      expect(result).toEqual([
        { po_id: 1, poCode: 'PO-1', cents: 50 },
        { po_id: 2, poCode: 'PO-2', cents: 50 },
      ]);
    });

    it('handles negative reversal amounts and proportional weights accurately', () => {
      const result = distributePooledPaymentCents(-1000, [
        { id: 1, po_code: 'PO-1', total_amount: 300 },
        { id: 2, po_code: 'PO-2', total_amount: 700 },
      ]);
      expect(result).toEqual([
        { po_id: 1, poCode: 'PO-1', cents: -300 },
        { po_id: 2, poCode: 'PO-2', cents: -700 },
      ]);
    });
  });

  describe('PurchasingService.updatePayments & getPooledAggregate', () => {
    let service: PurchasingService;
    let ordersMap: Map<number, any>;
    let mockPoRepo: any;

    function seedOrders(orders: any[]) {
      ordersMap = new Map(orders.map((o) => [o.id, o]));
    }

    beforeEach(() => {
      ordersMap = new Map();

      const findInMap = (where: any) => {
        if (!where) return null;
        if (where.id !== undefined) return ordersMap.get(where.id) ?? null;
        if (where.po_code !== undefined) {
          for (const o of ordersMap.values()) {
            if (o.po_code === where.po_code) return o;
          }
        }
        return null;
      };

      const txPoRepo: any = {
        findOne: jest.fn(async ({ where }: any) => findInMap(where)),
        save: jest.fn(async (entity: any) => {
          ordersMap.set(entity.id, entity);
          return entity;
        }),
      };

      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === PurchaseOrder) return txPoRepo;
          return {};
        }),
      };

      mockPoRepo = {
        findOne: jest.fn(async ({ where }: any) => findInMap(where)),
        save: jest.fn(async (entity: any) => {
          ordersMap.set(entity.id, entity);
          return entity;
        }),
        manager: {
          ...manager,
          transaction: jest.fn(async (cb: any) => cb(manager)),
        },
      };

      service = new PurchasingService(
        mockPoRepo,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        undefined,
        { getPurchaseReversalBalance: async (id: number) => ({
          received_payable_amount: ordersMap.get(id).received ?? ordersMap.get(id).total_amount,
          returned_payable_amount: ordersMap.get(id).returned ?? 0,
        }) } as any,
      );
    });

    describe('updatePayments', () => {
      it('32-05A: caps a short-closed PO at receipts less returns and prior payments', async () => {
        const po = {
          id: 1, po_code: 'PO-DEMO-03', type: POType.MATERIAL, status: POStatus.DELIVERED,
          total_amount: 100, received: 80, returned: 15, paid_amount: 10,
          delivery_info: { short_close: true },
        };
        seedOrders([po]);
        await expect(service.updatePayments([{ code: po.po_code, amount: 55.01 }]))
          .rejects.toMatchObject({ status: 400, message: 'Số tiền vượt quá công nợ còn phải trả của PO.' });
        expect(po.paid_amount).toBe(10);
        await service.updatePayments([{ code: po.po_code, amount: 55 }]);
        expect(po.paid_amount).toBe(65);
      });

      it('rejects payment beyond the remaining PO value on a regular PO', async () => {
        const po = {
          id: 1, po_code: 'PO-DEMO-01', type: POType.MATERIAL, status: POStatus.ORDERED,
          total_amount: 100, received: 80, returned: 15, paid_amount: 10,
        };
        seedOrders([po]);
        await expect(service.updatePayments([{ id: 1, amount: 90.01 }]))
          .rejects.toMatchObject({ status: 400, message: 'Số tiền vượt quá công nợ còn phải trả của PO.' });
        expect(po.paid_amount).toBe(10);
        await service.updatePayments([{ id: 1, amount: 90 }]);
        expect(po.paid_amount).toBe(100);
      });

      it('allows prepayment on an ordered PO before any goods are received', async () => {
        const po = {
          id: 1, po_code: 'PO-DEMO-02', type: POType.MATERIAL, status: POStatus.ORDERED,
          total_amount: 100, received: 0, returned: 0, paid_amount: 0,
        };
        seedOrders([po]);
        await service.updatePayments([{ id: 1, amount: 30 }]);
        expect(po.paid_amount).toBe(30);
      });

      it.each([POStatus.DRAFT, POStatus.CANCELLED])(
        'rejects positive payment when PO is in %s status',
        async (status) => {
          seedOrders([
            {
              id: 1,
              po_code: 'PO-001',
              type: POType.MATERIAL,
              status,
              total_amount: 500000,
              paid_amount: 0,
            },
          ]);

          await expect(service.updatePayments([{ id: 1, amount: 100000 }])).rejects.toThrow(
            BadRequestException,
          );
        },
      );

      it('throws when PO is missing for positive amount, but skips missing PO when amount <= 0', async () => {
        seedOrders([]);
        await expect(service.updatePayments([{ code: 'PO-MISSING', amount: 50000 }])).rejects.toThrow(
          BadRequestException,
        );

        const res = await service.updatePayments([{ code: 'PO-MISSING', amount: 0 }]);
        expect(res.childAllocationsByRef.size).toBe(0);
      });

      it('splits payment proportionally across pooled child POs and returns childAllocationsByRef', async () => {
        const child1 = {
          id: 11,
          po_code: 'PO-C1',
          type: POType.MATERIAL,
          status: POStatus.ORDERED,
          parent_po_id: 10,
          total_amount: 100000,
          paid_amount: 0,
          received: 40000,
          returned: 10000,
        };
        const child2 = {
          id: 12,
          po_code: 'PO-C2',
          type: POType.MATERIAL,
          status: POStatus.ORDERED,
          parent_po_id: 10,
          total_amount: 200000,
          paid_amount: 0,
        };
        const pooled = {
          id: 10,
          po_code: 'POOLED-10',
          type: POType.POOLED,
          status: POStatus.ORDERED,
          total_amount: 300000,
          paid_amount: 0,
          child_pos: [child1, child2],
        };
        seedOrders([pooled, child1, child2]);

        const res = await service.updatePayments([{ id: 10, amount: 150000 }]);

        expect(pooled.paid_amount).toBe(150000);
        expect(child1.paid_amount).toBe(19565.22);
        expect(child2.paid_amount).toBe(130434.78);
        expect(res.childAllocationsByRef.get('id:10')).toEqual([
          { po_id: 11, poCode: 'PO-C1', amount: 19565.22 },
          { po_id: 12, poCode: 'PO-C2', amount: 130434.78 },
        ]);
      });

      it('applies explicit childAllocations on pooled PO when provided', async () => {
        const child1 = {
          id: 21,
          po_code: 'PO-C21',
          type: POType.MATERIAL,
          status: POStatus.CONFIRMED,
          parent_po_id: 20,
          total_amount: 100000,
          paid_amount: 0,
        };
        const child2 = {
          id: 22,
          po_code: 'PO-C22',
          type: POType.MATERIAL,
          status: POStatus.CONFIRMED,
          parent_po_id: 20,
          total_amount: 200000,
          paid_amount: 10000,
        };
        const pooled = {
          id: 20,
          po_code: 'POOLED-20',
          type: POType.POOLED,
          status: POStatus.CONFIRMED,
          total_amount: 300000,
          paid_amount: 10000,
          child_pos: [child1, child2],
        };
        seedOrders([pooled, child1, child2]);

        const res = await service.updatePayments([
          {
            code: 'POOLED-20',
            amount: 80000,
            childAllocations: [
              { id: 21, amount: 80000 },
              { code: 'PO-C22', amount: 0 },
            ],
          },
        ]);

        expect(pooled.paid_amount).toBe(90000);
        expect(child1.paid_amount).toBe(80000);
        expect(child2.paid_amount).toBe(10000);
        expect(res.childAllocationsByRef.get('code:POOLED-20')).toEqual([
          { po_id: 21, poCode: 'PO-C21', amount: 80000 },
          { po_id: 22, poCode: 'PO-C22', amount: 0 },
        ]);
      });

      it('clamps negative reversal payments to 0 and syncs parent PO when paying a child PO directly', async () => {
        const child = {
          id: 31,
          po_code: 'PO-C31',
          type: POType.MATERIAL,
          status: POStatus.ORDERED,
          parent_po_id: 30,
          total_amount: 100000,
          paid_amount: 20000,
        };
        const parent = {
          id: 30,
          po_code: 'POOLED-30',
          type: POType.POOLED,
          status: POStatus.ORDERED,
          total_amount: 100000,
          paid_amount: 20000,
          child_pos: [child],
        };
        seedOrders([parent, child]);

        await service.updatePayments([{ id: 31, amount: -50000 }]);

        expect(child.paid_amount).toBe(0);
        expect(parent.paid_amount).toBe(0);
      });
    });

    describe('getPooledAggregate', () => {
      it('throws NotFoundException when PO does not exist', async () => {
        seedOrders([]);
        await expect(service.getPooledAggregate(999)).rejects.toThrow(NotFoundException);
      });

      it('throws BadRequestException when PO is not POType.POOLED', async () => {
        seedOrders([
          { id: 40, po_code: 'PO-40', type: POType.MATERIAL, status: POStatus.DRAFT },
        ]);
        await expect(service.getPooledAggregate(40)).rejects.toThrow(BadRequestException);
      });

      it('splits items with different prices across child POs, keeps real subtotals, and merges packing lists', async () => {
        seedOrders([
          {
            id: 50,
            po_code: 'POOLED-50',
            type: POType.POOLED,
            total_amount: 750000,
            supplier: { id: 1, name: 'NCC Test 01' },
            packing_list_details: [],
            child_pos: [
              {
                id: 51,
                po_code: 'PO-51',
                items: [
                  {
                    material_id: 101,
                    material: { name: 'Vải Cotton Test', code: 'MAT-101', unit: 'm', conversion_factor: 1 },
                    quantity: 10,
                    unit_price: 20000,
                    subtotal: 200000,
                  },
                  {
                    material_id: null,
                    product_id: null,
                    description: 'Phụ liệu đóng gói',
                    quantity: 5,
                    unit_price: 10000,
                    subtotal: 50000,
                  },
                ],
                packing_list_details: [
                  { material_id: 101, material_name: 'Vải Cotton Test', quantity: 10, n1: '2', note: 'Lô A' },
                ],
              },
              {
                id: 52,
                po_code: 'PO-52',
                items: [
                  {
                    material_id: 101,
                    material: { name: 'Vải Cotton Test', code: 'MAT-101', unit: 'm', conversion_factor: 1 },
                    quantity: 20,
                    unit_price: 25000,
                    subtotal: 500000,
                  },
                ],
                packing_list_details: [
                  { material_id: 101, material_name: 'Vải Cotton Test', quantity: 20, n1: '3', note: 'Lô B' },
                ],
              },
            ],
          },
        ]);

        const agg = await service.getPooledAggregate(50);

        expect(agg.pooled_po.child_count).toBe(2);
        expect(agg.aggregated_items).toHaveLength(3);

        const lowItem = agg.aggregated_items.find((i: any) => i.material_id === 101 && i.unit_price === 20000);
        const highItem = agg.aggregated_items.find((i: any) => i.material_id === 101 && i.unit_price === 25000);
        expect(lowItem).toMatchObject({
          total_ordered: 10,
          total_subtotal: 200000,
          unit_price: 20000,
          remaining: 10,
          po_sources: ['PO-51'],
        });
        expect(highItem).toMatchObject({
          total_ordered: 20,
          total_subtotal: 500000,
          unit_price: 25000,
          remaining: 20,
          po_sources: ['PO-52'],
        });

        expect(agg.aggregated_packing_list).toHaveLength(1);
        expect(agg.aggregated_packing_list[0]).toMatchObject({
          material_id: 101,
          quantity: 30,
          n1: '5',
          note: 'Lô A; Lô B',
        });
      });

      it('splits items with different prices, merges same-price items, computes real delivered from COMPLETED receipts, and preserves subtotal', async () => {
        const mockGrRepo = {
          find: jest.fn().mockResolvedValue([
            {
              id: 700,
              po_id: 50,
              status: 'COMPLETED',
              items: [
                { po_item_id: 511, material_id: 101, quantity: 4 },
                { po_item_id: 521, material_id: 101, quantity: 5 },
                { po_item_id: 531, material_id: 101, quantity: 3 },
              ],
            },
          ]),
        };
        (service as any).grRepo = mockGrRepo;
        seedOrders([
          {
            id: 50,
            po_code: 'POOLED-50',
            type: POType.POOLED,
            total_amount: 950000,
            supplier: { id: 1, name: 'NCC Test 01' },
            packing_list_details: [],
            child_pos: [
              {
                id: 51,
                po_code: 'PO-51',
                items: [
                  {
                    id: 511,
                    material_id: 101,
                    material: { name: 'Vải Cotton Test', code: 'MAT-101', unit: 'm', conversion_factor: 1 },
                    quantity: 10,
                    unit_price: 20000,
                    subtotal: 200000,
                  },
                ],
                packing_list_details: [
                  { material_id: 101, material_name: 'Vải Cotton Test', quantity: 10, n1: '2', note: 'Lô A' },
                ],
              },
              {
                id: 52,
                po_code: 'PO-52',
                items: [
                  {
                    id: 521,
                    material_id: 101,
                    material: { name: 'Vải Cotton Test', code: 'MAT-101', unit: 'm', conversion_factor: 1 },
                    quantity: 20,
                    unit_price: 25000,
                    subtotal: 500000,
                  },
                ],
                packing_list_details: [
                  { material_id: 101, material_name: 'Vải Cotton Test', quantity: 20, n1: '3', note: 'Lô B' },
                ],
              },
              {
                id: 53,
                po_code: 'PO-53',
                items: [
                  {
                    id: 531,
                    material_id: 101,
                    material: { name: 'Vải Cotton Test', code: 'MAT-101', unit: 'm', conversion_factor: 1 },
                    quantity: 10,
                    unit_price: 25000,
                    subtotal: 250000,
                  },
                ],
              },
            ],
          },
        ]);

        const agg = await service.getPooledAggregate(50);
        expect(agg.aggregated_items).toHaveLength(2);
        const lowPriceRow = agg.aggregated_items.find((i: any) => i.unit_price === 20000);
        const highPriceRow = agg.aggregated_items.find((i: any) => i.unit_price === 25000);
        expect(lowPriceRow).toMatchObject({
          unit_price: 20000,
          total_ordered: 10,
          total_subtotal: 200000,
          total_delivered: 4,
          remaining: 6,
          po_sources: ['PO-51'],
        });
        expect(highPriceRow).toMatchObject({
          unit_price: 25000,
          total_ordered: 30,
          total_subtotal: 750000,
          total_delivered: 8,
          remaining: 22,
          po_sources: ['PO-52', 'PO-53'],
        });
        const totalSub = agg.aggregated_items.reduce((s: number, i: any) => s + Number(i.total_subtotal), 0);
        expect(totalSub).toBe(950000);
      });

      it('returns empty aggregated arrays when pooled PO has no child_pos', async () => {
        seedOrders([
          {
            id: 60,
            po_code: 'POOLED-60',
            type: POType.POOLED,
            total_amount: 0,
            child_pos: [],
            packing_list_details: null,
          },
        ]);

        const agg = await service.getPooledAggregate(60);
        expect(agg.pooled_po.child_count).toBe(0);
        expect(agg.aggregated_items).toEqual([]);
        expect(agg.aggregated_packing_list).toEqual([]);
      });
    });
  });
});
