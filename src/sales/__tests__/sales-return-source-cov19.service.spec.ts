jest.mock('../../finance/finance.service', () => ({
  FinanceService: class {},
}));
jest.mock('../../inventory/inventory.service', () => ({
  InventoryService: class {},
}));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesOrderStatus } from '../sales-order.entity';
import {
  SalesReturnSourceService,
  computeOrderReturnProgressStatus,
} from '../sales-return-source.service';

function makeSourceService(overrides: Record<string, any> = {}) {
  const repos: Record<string, any> = {
    SalesIssueAllocation: {
      find: jest.fn().mockResolvedValue([]),
      findOne: jest.fn().mockResolvedValue(null),
      create: jest.fn((d) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d) =>
        Array.isArray(d)
          ? d.map((x, idx) => ({ id: x.id ?? idx + 1, ...x }))
          : { id: d.id ?? 1, ...d },
      ),
    },
    SalesReturnStockLine: {
      find: jest.fn().mockResolvedValue([]),
      create: jest.fn((d) => (Array.isArray(d) ? d.map((x) => ({ ...x })) : { ...d })),
      save: jest.fn(async (d) => d),
    },
    SalesOrder: {
      findOne: jest.fn().mockResolvedValue(null),
    },
    SalesOrderItem: {
      find: jest.fn().mockResolvedValue([]),
    },
    SalesDelivery: {
      find: jest.fn().mockResolvedValue([]),
    },
    Product: {
      find: jest.fn().mockResolvedValue([]),
    },
    ProductComponent: {
      find: jest.fn().mockResolvedValue([]),
    },
    ...(overrides.repos || {}),
  };

  const manager: any = {
    getRepository: jest.fn((entity: any) => {
      const name = typeof entity === 'string' ? entity : entity?.name;
      return repos[name];
    }),
  };

  const service = new SalesReturnSourceService(
    repos.SalesIssueAllocation,
    repos.SalesReturnStockLine,
    repos.SalesOrder,
    repos.SalesOrderItem,
    repos.SalesDelivery,
    repos.Product,
    repos.ProductComponent,
    overrides.inventoryService,
    overrides.financeService,
  );

  return { service, repos, manager };
}

describe('SalesReturnSourceService (cov19 rejection & edge cases)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('computeOrderReturnProgressStatus', () => {
    it('returns NONE when returnedQuantity <= 0, PARTIAL_RETURNED, and FULLY_RETURNED', () => {
      expect(
        computeOrderReturnProgressStatus({
          orderedQuantity: 5,
          issuedQuantity: 5,
          returnedQuantity: 0,
          reservedQuantity: 0,
          returnableQuantity: 5,
        }),
      ).toBe('NONE');

      expect(
        computeOrderReturnProgressStatus({
          orderedQuantity: 5,
          issuedQuantity: 5,
          returnedQuantity: 2,
          reservedQuantity: 0,
          returnableQuantity: 3,
        }),
      ).toBe('PARTIAL_RETURNED');

      expect(
        computeOrderReturnProgressStatus({
          orderedQuantity: 5,
          issuedQuantity: 5,
          returnedQuantity: 5,
          reservedQuantity: 0,
          returnableQuantity: 0,
        }),
      ).toBe('FULLY_RETURNED');
    });
  });

  describe('recordDeliveryExport & recordPosExport', () => {
    it('splits delivery export across multiple matching SO items, handles overflow and unmatched SKU, and skips invalid lines', async () => {
      const { service, repos, manager } = makeSourceService();

      repos.SalesIssueAllocation.find.mockResolvedValueOnce([
        {
          id: 1,
          allocation_key: 'DEL:90:LINE:0:SOI:11:COMP:100',
          issue_group_key: 'DEL:90:SOI:11:LINE:0',
          sales_order_item_id: 11,
          sales_delivery_id: 90,
          sold_quantity: 2,
        },
      ]);
      repos.SalesOrderItem.find.mockResolvedValueOnce([
        { id: 11, order_id: 1, sku: 'SKU-01', quantity: 3 },
        { id: 12, order_id: 1, sku: 'SKU-01', quantity: 2 },
      ]);
      repos.SalesDelivery.find.mockResolvedValueOnce([
        { id: 90, items: [{ sku: 'SKU-01', quantity: 2 }] },
        { id: 91, items: [{ sku: 'SKU-01', quantity: 5 }] },
      ]);

      const created = await service.recordDeliveryExport(manager, {
        orderId: 1,
        deliveryId: 91,
        deliveryCode: 'PG-91',
        warehouseCode: 'KHO_TP',
        lines: [
          // Invalid lines skipped
          { sku: 'SKU-01', soldQuantity: 0, productId: 100, soldUnitCost: 10, components: [] },
          { sku: 'SKU-01', soldQuantity: 2, productId: 100, soldUnitCost: 10, components: [] },
          // Unmatched SKU -> salesOrderItemId: null
          {
            sku: 'SKU-NO-SO',
            soldQuantity: 1,
            productId: 101,
            soldUnitCost: 50,
            components: [
              {
                componentProductId: 101,
                componentSku: 'SKU-NO-SO',
                isComboComponent: false,
                comboRatio: 1,
                componentQuantity: 1,
                componentUnitCostHint: 50,
                stockHistoryId: 10,
              },
            ],
          },
          // Splits across SO item 11 (cap 1 left) + SO item 12 (cap 2) + overflow (+2) onto SO item 12
          {
            sku: 'SKU-01',
            soldQuantity: 5,
            productId: 100,
            soldUnitCost: 100,
            components: [
              {
                componentProductId: 100,
                componentSku: 'SKU-01',
                isComboComponent: false,
                comboRatio: 1,
                componentQuantity: 5,
                componentUnitCostHint: 100,
                stockHistoryId: 11,
              },
            ],
          },
        ],
      });

      expect(created.length).toBe(3);
      expect(created[0].sales_order_item_id).toBeNull();
      expect(created[1].sales_order_item_id).toBe(11);
      expect(created[1].sold_quantity).toBe(1);
      expect(created[2].sales_order_item_id).toBe(12);
      expect(created[2].sold_quantity).toBe(4);
    });

    it('recordPosExport skips lines with soldQuantity <= 0 or missing components', async () => {
      const { service, repos, manager } = makeSourceService();
      repos.SalesIssueAllocation.find.mockResolvedValueOnce([]);

      const saved = await service.recordPosExport(manager, {
        orderId: 5,
        orderCode: 'POS-5',
        lines: [
          {
            salesOrderItemId: 1,
            sku: 'SKU-01',
            soldQuantity: 0,
            productId: 1,
            soldUnitCost: 10,
            components: [
              {
                componentProductId: 1,
                componentSku: 'SKU-01',
                isComboComponent: false,
                comboRatio: 1,
                componentQuantity: 0,
                componentUnitCostHint: 10,
                stockHistoryId: null,
              },
            ],
          },
          {
            salesOrderItemId: 2,
            sku: 'SKU-02',
            soldQuantity: 1,
            productId: 2,
            soldUnitCost: 10,
            components: [],
          },
        ],
      });
      expect(saved).toEqual([]);
    });
  });

  describe('calculateReturnCostReversal & recordReturnLedgerLines rejections', () => {
    it('rejects non-positive returnSoldQuantity and missing issueGroupKey', async () => {
      const { service, repos, manager } = makeSourceService();

      await expect(
        service.calculateReturnCostReversal({
          salesOrderId: 1,
          issueGroupKey: 'DEL:1:SOI:1:LINE:0',
          returnSoldQuantity: 0,
        }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        service.calculateReturnCostReversal({
          salesOrderId: 1,
          issueGroupKey: 'DEL:1:SOI:1:LINE:0',
          returnSoldQuantity: -2,
        }),
      ).rejects.toThrow(BadRequestException);

      repos.SalesIssueAllocation.find.mockResolvedValueOnce([]);
      await expect(
        service.calculateReturnCostReversal({
          salesOrderId: 1,
          issueGroupKey: 'MISSING',
          returnSoldQuantity: 1,
        }),
      ).rejects.toThrow(NotFoundException);

      repos.SalesIssueAllocation.find.mockResolvedValueOnce([]);
      await expect(
        service.recordReturnStockLines(manager, {
          salesOrderId: 1,
          issueGroupKey: 'MISSING',
          returnSoldQuantity: 1,
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('reconstructLegacyIssuesForOrder edges', () => {
    it('throws NotFoundException when order missing and returns empty for QUOTATION/CANCELLED', async () => {
      const { service, repos } = makeSourceService();

      repos.SalesOrder.findOne.mockResolvedValueOnce(null);
      await expect(service.reconstructLegacyIssuesForOrder(999)).rejects.toThrow(
        NotFoundException,
      );

      repos.SalesOrder.findOne.mockResolvedValueOnce({
        id: 2,
        status: SalesOrderStatus.QUOTATION,
      });
      const qRes = await service.reconstructLegacyIssuesForOrder(2);
      expect(qRes.created_count).toBe(0);
      expect(qRes.allocations).toEqual([]);

      repos.SalesOrder.findOne.mockResolvedValueOnce({
        id: 3,
        status: SalesOrderStatus.CANCELLED,
      });
      const cRes = await service.reconstructLegacyIssuesForOrder(3);
      expect(cRes.created_count).toBe(0);
    });

    it('reconstructs combo 1-to-1 matched & multi-component legacy delivery, ambiguous SO items, multiple COGS, and skips existing keys', async () => {
      const inventoryService = {
        getExportStockHistoryByReferenceCodes: jest.fn(),
        getPosCheckoutStockHistories: jest.fn(),
      };
      const financeService = {
        getTransactionsByRefCodes: jest.fn(),
      };
      const { service, repos } = makeSourceService({
        inventoryService,
        financeService,
      });

      // Single-component combo MATCHED + already-existing key skip
      repos.SalesOrder.findOne.mockResolvedValueOnce({
        id: 10,
        status: SalesOrderStatus.COMPLETED,
        order_source: 'SALES_ORDER',
      });
      repos.SalesOrderItem.find.mockResolvedValueOnce([
        { id: 101, order_id: 10, sku: 'CB-1' },
      ]);
      repos.SalesIssueAllocation.find.mockResolvedValueOnce([]);
      repos.SalesDelivery.find.mockResolvedValueOnce([
        {
          id: 201,
          code: 'PG-201',
          status: 'DELIVERED',
          items: [{ id: 301, sku: 'CB-1', quantity: 2 }],
        },
      ]);
      inventoryService.getExportStockHistoryByReferenceCodes.mockResolvedValueOnce([
        { id: 501, reference_code: 'PG-201', item_id: 2001, quantity: 4, warehouse: 'KHO_TP' },
      ]);
      financeService.getTransactionsByRefCodes.mockResolvedValueOnce([
        {
          reference_code: 'PG-201',
          reference_type: 'GOODS_ISSUE_PRODUCT',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 400000,
        },
      ]);
      repos.Product.find.mockResolvedValueOnce([{ id: 1001, sku: 'CB-1' }]);
      repos.ProductComponent.find.mockResolvedValueOnce([
        { quantity: 2, child_product: { id: 2001, sku: 'SP-A' } },
      ]);

      const singleCombo = await service.reconstructLegacyIssuesForOrder(10);
      expect(singleCombo.created_count).toBe(1);
      expect(singleCombo.allocations[0].reconciliation_status).toBe('MATCHED');
      expect(singleCombo.allocations[0].allocated_cost_total).toBe(400000);

      // Multi-component combo + ambiguous SO item + multiple COGS + existing key skip on second item
      repos.SalesOrder.findOne.mockResolvedValueOnce({
        id: 11,
        status: SalesOrderStatus.COMPLETED,
        order_source: 'SALES_ORDER',
      });
      repos.SalesOrderItem.find.mockResolvedValueOnce([
        { id: 111, order_id: 11, sku: 'CB-2' },
        { id: 112, order_id: 11, sku: 'CB-2' },
      ]);
      repos.SalesIssueAllocation.find.mockResolvedValueOnce([
        { allocation_key: 'LEGACY:DELIVERY:202:ITEM:302:COMP:2002', issue_group_key: 'G1' },
      ]);
      repos.SalesDelivery.find.mockResolvedValueOnce([
        {
          id: 202,
          code: 'PG-202',
          status: 'DELIVERED',
          items: [{ id: 302, sku: 'CB-2', quantity: 1 }],
        },
        {
          id: 203,
          code: 'PG-203',
          status: 'DELIVERED',
          items: [
            { id: 303, sku: 'SKU-UNKNOWN', quantity: 1 },
            { id: 304, sku: 'SKU-EXTRA', quantity: 1 },
          ],
        },
      ]);
      inventoryService.getExportStockHistoryByReferenceCodes.mockResolvedValueOnce([
        { id: 502, reference_code: 'PG-202', item_id: 2002, quantity: 1, warehouse: 'KHO_TP' },
        { id: 503, reference_code: 'PG-202', item_id: 2003, quantity: 2, warehouse: 'KHO_TP' },
        { id: 504, reference_code: 'PG-203', item_id: 9999, quantity: 1, warehouse: 'KHO_TP' },
      ]);
      financeService.getTransactionsByRefCodes.mockResolvedValueOnce([
        {
          reference_code: 'PG-202',
          reference_type: 'GOODS_ISSUE_PRODUCT',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 150000,
        },
        {
          reference_code: 'PG-202',
          reference_type: 'GOODS_ISSUE_PRODUCT',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 50000,
        },
        {
          reference_code: 'PG-203',
          reference_type: 'GOODS_ISSUE_PRODUCT',
          type: 'EXPENSE',
          status: 'COMPLETED',
          amount: 80000,
        },
      ]);
      repos.Product.find.mockResolvedValueOnce([{ id: 1002, sku: 'CB-2' }]);
      repos.ProductComponent.find
        .mockResolvedValueOnce([
          { quantity: 1, child_product: { id: 2002, sku: 'SP-B1' } },
          { quantity: 2, child_product: { id: 2003, sku: 'SP-B2' } },
        ]);

      const multiCombo = await service.reconstructLegacyIssuesForOrder(11);
      expect(multiCombo.skipped_existing_count).toBe(1);
      expect(multiCombo.needs_reconciliation_count).toBe(3);

      // POS legacy order skips already-reconstructed key
      repos.SalesOrder.findOne.mockResolvedValueOnce({
        id: 12,
        status: SalesOrderStatus.COMPLETED,
        order_source: 'POS',
        order_date: '2026-12-08T00:00:00Z',
      });
      repos.SalesOrderItem.find.mockResolvedValueOnce([
        { id: 121, order_id: 12, sku: 'SP-POS', quantity: 1 },
      ]);
      repos.SalesIssueAllocation.find.mockResolvedValueOnce([
        { allocation_key: 'LEGACY:POS:12:SOI:121:COMP:3001', issue_group_key: 'POSG' },
      ]);
      inventoryService.getPosCheckoutStockHistories.mockResolvedValueOnce([]);
      repos.Product.find.mockResolvedValueOnce([{ id: 3001, sku: 'SP-POS' }]);

      const posSkip = await service.reconstructLegacyIssuesForOrder(12);
      expect(posSkip.created_count).toBe(0);
      expect(posSkip.skipped_existing_count).toBe(1);
    });
  });

  describe('getOrderReturnProgressMap', () => {
    it('returns empty map when no allocations exist and aggregates RESERVED ledger lines', async () => {
      const { service, repos } = makeSourceService();

      repos.SalesIssueAllocation.find.mockResolvedValueOnce([]);
      const emptyMap = await service.getOrderReturnProgressMap([50]);
      expect(emptyMap.size).toBe(0);

      repos.SalesIssueAllocation.find.mockResolvedValueOnce([
        {
          id: 1,
          sales_order_id: 51,
          issue_group_key: 'DEL:1:SOI:1:LINE:0',
          sold_quantity: 4,
          component_quantity: 4,
          combo_ratio: 1,
        },
      ]);
      repos.SalesReturnStockLine.find.mockResolvedValueOnce([
        { issue_allocation_id: 1, ledger_status: 'RESERVED', component_quantity: 2 },
      ]);
      repos.SalesOrderItem.find.mockResolvedValueOnce([
        { order_id: 51, quantity: 4 },
      ]);

      const progressMap = await service.getOrderReturnProgressMap([51]);
      expect(progressMap.get(51)).toMatchObject({
        issued_quantity: 4,
        returned_quantity: 0,
        reserved_quantity: 2,
        returnable_quantity: 2,
        return_progress_status: 'NONE',
      });
    });
  });
});
