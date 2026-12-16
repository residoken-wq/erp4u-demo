import { DataSource, QueryRunner } from 'typeorm';
import { ENTITIES } from '../../database/entities';
import { PurchaseReturnSettleFingerprint1795728820000 } from '../../database/migrations/1795728820000-PurchaseReturnSettleFingerprint';
import { POStatus } from '../../purchasing/entities/purchase-order.entity';
import { recomputePooledParentTotal } from '../../purchasing/pooled-po-total.util';
import { SalesReturnService } from '../../sales/sales-return.service';
import { SalesOrder } from '../../sales/sales-order.entity';
import { SalesOrderItem } from '../../sales/sales-order-item.entity';
import { settleRequestFingerprint } from '../purchase-returns.service';

describe('GOLIVE-PUR-REVIEW-FIX', () => {
  describe('2: recomputePooledParentTotal', () => {
    function makeRepo(rows: any[]) {
      return {
        findOne: jest.fn(async ({ where }: any) => {
          const parent = rows.find((r) => r.id === where.id);
          return parent ? { ...parent, child_pos: rows.filter((r) => r.parent_po_id === parent.id).map((r) => ({ ...r })) } : null;
        }),
        find: jest.fn(async ({ where }: any) => rows.filter((r) => r.parent_po_id === where.parent_po_id)),
        save: jest.fn(async (row: any) => row),
      } as any;
    }

    it('sums only non-cancelled children and applies in-memory child overrides', async () => {
      const rows = [
        { id: 1, total_amount: 999, status: POStatus.CONFIRMED },
        { id: 2, parent_po_id: 1, total_amount: 100000, status: POStatus.CONFIRMED },
        { id: 3, parent_po_id: 1, total_amount: 50000, status: POStatus.CONFIRMED },
        { id: 4, parent_po_id: 1, total_amount: 70000, status: POStatus.CANCELLED },
      ];
      const repo = makeRepo(rows);

      const saved = await recomputePooledParentTotal(repo, 1, [{ id: 3, total_amount: 55000, status: POStatus.CONFIRMED }]);
      expect(saved?.total_amount).toBe(155000);

      // Huỷ PO con -> loại khỏi tổng PO cha
      const afterCancel = await recomputePooledParentTotal(repo, 1, [{ id: 2, total_amount: 100000, status: POStatus.CANCELLED }]);
      expect(afterCancel?.total_amount).toBe(50000);
    });

    it('returns null and does not save when the parent has no children', async () => {
      const repo = makeRepo([{ id: 9, total_amount: 1000, status: POStatus.CONFIRMED }]);
      expect(await recomputePooledParentTotal(repo, 9)).toBeNull();
      expect(repo.save).not.toHaveBeenCalled();
    });
  });

  describe('3: settleRequestFingerprint', () => {
    it('is stable across key order / price order / whitespace and ignores note', () => {
      const a = settleRequestFingerprint({
        settlement_method: 'DEBT_OFFSET',
        document_prices: [
          { item_id: 2, unit_price: 1000, vat_rate: 8, document: ' HD-02 ' },
          { item_id: 1, unit_price: 500.5, vat_rate: 10, document: 'HD-01' },
        ],
        shipping_fee_refund: 20000,
        note: 'Ghi chú A',
        request_key: 'k-1',
      });
      const b = settleRequestFingerprint({
        request_key: 'k-1',
        note: 'Ghi chú B',
        shipping_fee_refund: '20000' as any,
        document_prices: [
          { document: 'HD-01', vat_rate: 10, unit_price: 500.5, item_id: 1 },
          { item_id: 2, unit_price: 1000, vat_rate: 8, document: 'HD-02' },
        ],
        settlement_method: 'DEBT_OFFSET',
      });
      expect(a).toBe(b);
      expect(a).toMatch(/^[0-9a-f]{64}$/);
    });

    it('changes when a decisive input changes', () => {
      const base = { settlement_method: 'DEBT_OFFSET' as const, shipping_fee_refund: 20000 };
      const fp = settleRequestFingerprint(base);
      expect(settleRequestFingerprint({ ...base, settlement_method: 'CASH_REFUND' })).not.toBe(fp);
      expect(settleRequestFingerprint({ ...base, shipping_fee_refund: 20001 })).not.toBe(fp);
      expect(settleRequestFingerprint({ ...base, document_prices: [{ item_id: 1, unit_price: 1, vat_rate: 0, document: 'HD' }] })).not.toBe(fp);
    });
  });

  describe('3: migration 1795728820000', () => {
    it('registers settle_request_fingerprint as the last purchase_returns column', async () => {
      const ds = new DataSource({ type: 'postgres', entities: ENTITIES });
      await (ds as any).buildMetadatas();
      const meta = ds.getMetadata('purchase_returns');
      const cols = meta.columns.map((c) => c.databaseName);
      expect(cols[cols.length - 1]).toBe('settle_request_fingerprint');
      const col = meta.columns.find((c) => c.databaseName === 'settle_request_fingerprint');
      expect(col?.isNullable).toBe(true);
      expect(col?.length).toBe('64');
    });

    it('adds and drops the column', async () => {
      const queries: string[] = [];
      const runner = { query: async (sql: string) => { queries.push(sql); return []; } } as unknown as QueryRunner;
      const migration = new PurchaseReturnSettleFingerprint1795728820000();
      await migration.up(runner);
      await migration.down(runner);
      expect(queries).toEqual([
        'ALTER TABLE "purchase_returns" ADD "settle_request_fingerprint" character varying(64)',
        'ALTER TABLE "purchase_returns" DROP COLUMN "settle_request_fingerprint"',
      ]);
    });
  });

  describe('4: sales return draft customer name with locked order', () => {
    it('loads the customer by customer_id after FOR UPDATE (no relation join)', async () => {
      const orderRepo = {
        findOne: jest.fn(async () => ({
          id: 7, customer_id: 33, customer_name: 'Tên cũ trên đơn', status: 'COMPLETED',
        })),
      };
      const orderItemRepo = { find: jest.fn(async () => []) };
      const customerRepo = { findOne: jest.fn(async () => ({ id: 33, name: 'Khách hàng Test 01' })) };
      const manager: any = {
        getRepository: jest.fn((entity: any) => {
          if (entity === SalesOrder) return orderRepo;
          if (entity === SalesOrderItem) return orderItemRepo;
          if (entity === 'Customer') return customerRepo;
          return null;
        }),
      };
      const service = Object.create(SalesReturnService.prototype) as any;
      service.sourceService = {
        getReturnableSummary: jest.fn(async () => ({ has_issue_snapshots: true })),
      };

      const { order } = await service.ensureOrderAndSummary(7, manager, true);

      expect(orderRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ lock: { mode: 'pessimistic_write' } }));
      expect(customerRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 33 } }));
      expect(order.customer?.name).toBe('Khách hàng Test 01');
    });
  });
});
