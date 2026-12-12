import { BadRequestException, NotFoundException } from '@nestjs/common';
import { PurchaseReturnsService } from '../purchase-returns.service';
import { PurchaseReturn } from '../entities/purchase-return.entity';
import { PurchaseReturnItem } from '../entities/purchase-return-item.entity';

describe('PurchaseReturnsService — Valuation, Proportional Split, Cancel & Open Check (TEST-COV4)', () => {
  function createHarness(overrides?: {
    returns?: any[];
    returnItems?: any[];
  }) {
    const returns = (overrides?.returns ?? []).map((r) => ({ ...r }));
    const returnItems = (overrides?.returnItems ?? []).map((i) => ({ ...i }));

    const returnRepo: any = {
      findOne: jest.fn(async ({ where }: any) => returns.find((r) => r.id === where?.id) ?? null),
      find: jest.fn(async ({ where }: any = {}) => {
        return returns.filter((r) => {
          if (where?.po_id?._value && !where.po_id._value.includes(r.po_id)) return false;
          if (where?.status?._value && !where.status._value.includes(r.status)) return false;
          return true;
        });
      }),
      save: jest.fn(async (r: any) => {
        const idx = returns.findIndex((x) => x.id === r.id);
        if (idx >= 0) returns[idx] = { ...returns[idx], ...r };
        return r;
      }),
    };

    const returnItemRepo: any = {
      find: jest.fn(async ({ where }: any = {}) => {
        if (where?.child_po_id?._value) {
          return returnItems.filter((it) => where.child_po_id._value.includes(it.child_po_id));
        }
        return returnItems;
      }),
    };

    const dataSource: any = {
      transaction: jest.fn(async (cb: (m: any) => Promise<any>) =>
        cb({
          getRepository: (entity: any) => {
            if (entity === PurchaseReturn) return returnRepo;
            if (entity === PurchaseReturnItem) return returnItemRepo;
            throw new Error(`Unexpected entity ${entity?.name}`);
          },
        }),
      ),
    };

    const service: PurchaseReturnsService = Object.assign(
      Object.create(PurchaseReturnsService.prototype),
      {
        dataSource,
        returnRepo,
        returnItemRepo,
        getDetail: jest.fn(async (id: number) => returns.find((r) => r.id === id) ?? null),
      },
    );

    return { service, returns, returnRepo, returnItemRepo };
  }

  describe('computeGoodsValuationWithVat (pure VAT & rounding)', () => {
    it('returns zeroes when items are empty or have no linked PO', () => {
      const { service } = createHarness();
      const empty = (service as any).computeGoodsValuationWithVat([], null);
      expect(empty.pre_vat_goods_amount).toBe(0);
      expect(empty.vat_amount).toBe(0);
      expect(empty.total_goods_amount).toBe(0);
      expect(empty.by_po.size).toBe(0);

      const noPo = (service as any).computeGoodsValuationWithVat(
        [{ quantity: 2, unit_price: 50000.335, source_vat_rate: 10 }],
        null,
      );
      // lineSub = round2(2 * 50000.335) = 100000.67, no PO id so vat_amount = 0
      expect(noPo.pre_vat_goods_amount).toBe(100000.67);
      expect(noPo.vat_amount).toBe(0);
      expect(noPo.total_goods_amount).toBe(100000.67);
    });

    it('aggregates multiple lines per child PO with mixed VAT rates and subtotal fallback', () => {
      const { service } = createHarness();
      const res = (service as any).computeGoodsValuationWithVat(
        [
          { child_po_id: 10, quantity: 3, unit_price: 33.33, source_vat_rate: 8 },
          { child_po_id: 10, subtotal: 50, source_vat_rate: 10 },
          { quantity: 0, unit_price: 100, source_vat_rate: 10 },
        ],
        20,
      );

      // PO 10: 99.99 (vat 8.00) + 50 (vat 5.00) = 149.99 pre-vat, 13.00 vat, 162.99 total
      expect(res.by_po.get(10)).toEqual({
        pre_vat: 149.99,
        vat_rate: 8.67,
        vat_amount: 13,
        total_with_vat: 162.99,
      });
      // Fallback PO 20: 0 pre-vat -> 0% vat_rate
      expect(res.by_po.get(20)).toEqual({
        pre_vat: 0,
        vat_rate: 0,
        vat_amount: 0,
        total_with_vat: 0,
      });
      expect(res.pre_vat_goods_amount).toBe(149.99);
      expect(res.vat_amount).toBe(13);
      expect(res.total_goods_amount).toBe(162.99);
    });
  });

  describe('distributeAmountProportionally (pure proportional rounding)', () => {
    it('returns zeros for non-positive total or empty weights', () => {
      const { service } = createHarness();
      const zeroMap = (service as any).distributeAmountProportionally(0, [
        { key: 1, weight: 50 },
        { key: 2, weight: 50 },
      ]);
      expect(Array.from(zeroMap.entries())).toEqual([
        [1, 0],
        [2, 0],
      ]);
      expect((service as any).distributeAmountProportionally(100, []).size).toBe(0);
    });

    it('falls back to equal split when all weights are zero and reconciles rounding remainder on the last entry', () => {
      const { service } = createHarness();
      const equalZeroWeights = (service as any).distributeAmountProportionally(100, [
        { key: 1, weight: 0 },
        { key: 2, weight: 0 },
        { key: 3, weight: 0 },
      ]);
      expect(Array.from(equalZeroWeights.entries())).toEqual([
        [1, 33.33],
        [2, 33.33],
        [3, 33.34],
      ]);

      const weighted = (service as any).distributeAmountProportionally(100, [
        { key: 10, weight: 1 },
        { key: 20, weight: 2 },
      ]);
      expect(Array.from(weighted.entries())).toEqual([
        [10, 33.33],
        [20, 66.67],
      ]);
    });
  });

  describe('cancelReturn & hasOpenReturnsForPos', () => {
    it('throws NotFoundException when missing and BadRequestException after stock confirmation', async () => {
      const { service } = createHarness({
        returns: [{ id: 1, status: 'STOCK_CONFIRMED' }],
      });

      await expect(service.cancelReturn(999)).rejects.toThrow(NotFoundException);
      await expect(service.cancelReturn(1, { cancel_reason: 'Hủy nhầm' })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('cancels a PENDING_STOCK return with actor and reason', async () => {
      const { service, returns } = createHarness({
        returns: [{ id: 2, status: 'PENDING_STOCK' }],
      });

      const updated = await service.cancelReturn(
        2,
        { cancel_reason: 'NCC báo đổi hàng' },
        { username: 'kho.demo' },
      );
      expect(updated).toMatchObject({
        id: 2,
        status: 'CANCELLED',
        cancelled_by: 'kho.demo',
        cancel_reason: 'NCC báo đổi hàng',
      });
      expect(returns[0].cancelled_at).toBeInstanceOf(Date);
    });

    it('checks both direct po_id and child_po_id for open returns', async () => {
      const empty = createHarness();
      expect(await empty.service.hasOpenReturnsForPos([])).toBe(false);
      expect(empty.returnRepo.find).not.toHaveBeenCalled();

      const viaChild = createHarness({
        returns: [],
        returnItems: [
          { id: 1, child_po_id: 55, purchase_return: { status: 'COMPLETED' } },
          { id: 2, child_po_id: 56, purchase_return: { status: 'PENDING_STOCK' } },
        ],
      });
      expect(await viaChild.service.hasOpenReturnsForPos([55])).toBe(false);
      expect(await viaChild.service.hasOpenReturnsForPos([56])).toBe(true);
    });
  });
});
