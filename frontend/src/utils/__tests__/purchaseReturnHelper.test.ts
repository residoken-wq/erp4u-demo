import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PURCHASE_RETURN_STATUS_META,
  allocatePooledReturnByChildPo,
  aggregateSupplierReturnMetrics,
  buildPooledChildItemOptions,
  computeDisplayReturnableQty,
  computePurchaseReturnSettlementPreview,
  formatPooledChildItemLabel,
  getPurchaseReturnAvailableActions,
  validateMaterialReturnDraftSelection,
  validateVendorReturnDraftSelection,
} from '../purchaseReturnHelper.ts';

test('computeDisplayReturnableQty computes remaining returnable for PO and min with supplier stock for NPL return', () => {
  assert.equal(computeDisplayReturnableQty(100, 35.5), 64.5);
  assert.equal(computeDisplayReturnableQty(50, 60), 0);
  // OUTSOURCING_MATERIAL_RETURN: min(100 - 20 = 80, supplierStock = 45) = 45
  assert.equal(computeDisplayReturnableQty(100, 20, 45), 45);
  // supplierStock = 120 > remaining 80 => 80
  assert.equal(computeDisplayReturnableQty(100, 20, 120), 80);
  // supplierStock = 0 => 0
  assert.equal(computeDisplayReturnableQty(100, 20, 0), 0);
});

test('validateVendorReturnDraftSelection enforces reason, qty bounds, cumulative cap, and POOLED allocation', () => {
  const baseLine = {
    key: 'gri-1',
    label: 'Vải Cotton 100%',
    child_po_id: 11,
    child_po_code: 'PO-CON-01',
    po_item_id: 101,
    goods_receipt_item_id: 201,
    returnable_quantity: 10,
    selected: true,
    quantity: 4,
  };

  assert.match(
    validateVendorReturnDraftSelection({ lines: [baseLine], reason: '  ' }) || '',
    /lý do trả hàng/,
  );
  assert.match(
    validateVendorReturnDraftSelection({
      lines: [{ ...baseLine, selected: false }],
      reason: 'Lỗi dệt',
    }) || '',
    /ít nhất 1 dòng/,
  );
  assert.match(
    validateVendorReturnDraftSelection({
      lines: [{ ...baseLine, quantity: 11 }],
      reason: 'Lỗi dệt',
    }) || '',
    /vượt quá/,
  );
  // POOLED without child_po_id or po_item_id must fail
  assert.match(
    validateVendorReturnDraftSelection({
      lines: [{ ...baseLine, child_po_id: null }],
      reason: 'Lỗi dệt',
      isPooled: true,
    }) || '',
    /PO gộp bắt buộc phân bổ/,
  );
  assert.equal(
    validateVendorReturnDraftSelection({
      lines: [baseLine],
      reason: 'Lỗi dệt',
      isPooled: true,
    }),
    null,
  );
});

test('allocatePooledReturnByChildPo validates child PO item caps and groups by child PO', () => {
  const childPos = [
    {
      id: 11,
      po_code: 'PO-CON-01',
      items: [{ po_item_id: 101, returnable_quantity: 8 }],
    },
    {
      id: 12,
      po_code: 'PO-CON-02',
      items: [{ po_item_id: 102, returnable_quantity: 5 }],
    },
  ];

  const valid = allocatePooledReturnByChildPo(
    [
      {
        key: 'r1',
        label: 'Vải A (PNK-1)',
        child_po_id: 11,
        child_po_code: 'PO-CON-01',
        po_item_id: 101,
        goods_receipt_item_id: 201,
        returnable_quantity: 5,
        selected: true,
        quantity: 3,
      },
      {
        key: 'r2',
        label: 'Vải A (PNK-2)',
        child_po_id: 12,
        child_po_code: 'PO-CON-02',
        po_item_id: 102,
        goods_receipt_item_id: 202,
        returnable_quantity: 5,
        selected: true,
        quantity: 4,
      },
    ],
    childPos,
  );
  assert.equal(valid.error, null);
  assert.equal(valid.allocations.length, 2);
  assert.equal(valid.allocations[0].total_quantity, 3);
  assert.equal(valid.allocations[1].total_quantity, 4);

  // Exceeds po_item_id limit when summed across 2 receipts for same po_item_id
  const overCap = allocatePooledReturnByChildPo(
    [
      {
        key: 'r1',
        label: 'Vải A (PNK-1)',
        child_po_id: 11,
        po_item_id: 101,
        goods_receipt_item_id: 201,
        returnable_quantity: 6,
        selected: true,
        quantity: 5,
      },
      {
        key: 'r2',
        label: 'Vải A (PNK-2)',
        child_po_id: 11,
        po_item_id: 101,
        goods_receipt_item_id: 202,
        returnable_quantity: 6,
        selected: true,
        quantity: 4,
      },
    ],
    childPos,
  );
  assert.match(overCap.error || '', /vượt quá/);
});

test('validateMaterialReturnDraftSelection checks reason and returnable cap', () => {
  assert.match(
    validateMaterialReturnDraftSelection({
      lines: [
        {
          goods_issue_item_id: 1,
          label: 'Chỉ may',
          returnable_quantity: 10,
          selected: true,
          quantity: 12,
        },
      ],
      reason: 'Dư sau sản xuất',
    }) || '',
    /vượt quá/,
  );
  assert.equal(
    validateMaterialReturnDraftSelection({
      lines: [
        {
          goods_issue_item_id: 1,
          label: 'Chỉ may',
          returnable_quantity: 10,
          selected: true,
          quantity: 5,
        },
      ],
      reason: 'Dư sau sản xuất',
    }),
    null,
  );
});

test('getPurchaseReturnAvailableActions enforces status and RBAC gates for Purchase, Inventory, and Finance', () => {
  assert.equal(PURCHASE_RETURN_STATUS_META.PENDING_STOCK.color, 'orange');

  const draftPurchase = getPurchaseReturnAvailableActions('DRAFT', {
    canUpdatePurchase: true,
    canDeletePurchase: true,
  });
  assert.deepEqual(draftPurchase, {
    canEditDraft: true,
    canSubmit: true,
    canConfirmStock: false,
    canSettle: false,
    canConvertToDebtOffset: false,
    canCancel: true,
    canDeleteDraft: true,
  });

  const pendingInventory = getPurchaseReturnAvailableActions('PENDING_STOCK', {
    canCreateInventory: true,
    canDeleteInventory: true,
  });
  assert.deepEqual(pendingInventory, {
    canEditDraft: false,
    canSubmit: false,
    canConfirmStock: true,
    canSettle: false,
    canConvertToDebtOffset: false,
    canCancel: true,
    canDeleteDraft: false,
  });

  // Inventory viewer without INVENTORY:create cannot confirmStock
  const pendingInventoryViewer = getPurchaseReturnAvailableActions('PENDING_STOCK', {
    canUpdateInventory: true,
  });
  assert.equal(pendingInventoryViewer.canConfirmStock, false);

  const confirmedFinance = getPurchaseReturnAvailableActions('STOCK_CONFIRMED', {
    canCreateFinance: true,
  });
  assert.deepEqual(confirmedFinance, {
    canEditDraft: false,
    canSubmit: false,
    canConfirmStock: false,
    canSettle: true,
    canConvertToDebtOffset: false,
    canCancel: false,
    canDeleteDraft: false,
  });

  const confirmedPurchase = getPurchaseReturnAvailableActions('STOCK_CONFIRMED', {
    canUpdatePurchase: true,
  });
  assert.equal(confirmedPurchase.canCancel, true);

  const completedAll = getPurchaseReturnAvailableActions('COMPLETED', {
    canUpdatePurchase: true,
    canCreateInventory: true,
    canCreateFinance: true,
    canDeletePurchase: true,
  });
  assert.deepEqual(completedAll, {
    canEditDraft: false,
    canSubmit: false,
    canConfirmStock: false,
    canSettle: false,
    canConvertToDebtOffset: false,
    canCancel: false,
    canDeleteDraft: false,
  });
});

test('computePurchaseReturnSettlementPreview updates total and overpaid refund when shipping_fee_refund changes', () => {
  const preview = computePurchaseReturnSettlementPreview(
    {
      return_type: 'VENDOR_RETURN',
      total_goods_amount: 1100000,
      po_breakdown: [
        {
          po_id: 1,
          po_code: 'PO-01',
          po_total_amount: 2000000,
          po_paid_amount: 1500000,
          prior_returned_amount: 0,
          goods_amount_with_vat: 1100000,
        },
      ],
    },
    100000,
  );
  // net_po_after = 2,000,000 - 1,200,000 = 800,000; paid = 1,500,000 => overpaid = 700,000; unpaid = 500,000
  assert.equal(preview.totalAmount, 1200000);
  assert.equal(preview.totalOverpaidAmount, 700000);
  assert.equal(preview.totalUnpaidOffsetAmount, 500000);
  assert.deepEqual(preview.eligibleMethods, ['DEBT_OFFSET', 'CASH_REFUND']);
});

test('aggregateSupplierReturnMetrics sums debt offset, awaiting settlement, and pending cash refunds per supplier', () => {
  const metrics = aggregateSupplierReturnMetrics(
    [
      {
        id: 1,
        supplier_id: 10,
        return_type: 'VENDOR_RETURN',
        status: 'COMPLETED',
        settlement_method: 'DEBT_OFFSET',
        debt_reduced_amount: 500000,
        refund_amount: 0,
      },
      {
        id: 2,
        supplier_id: 10,
        return_type: 'VENDOR_RETURN',
        status: 'COMPLETED',
        settlement_method: 'CASH_REFUND',
        debt_reduced_amount: 100000,
        refund_amount: 300000,
        finance_transaction_id: 88,
      },
      {
        id: 3,
        supplier_id: 10,
        return_type: 'VENDOR_RETURN',
        status: 'STOCK_CONFIRMED',
        total_amount: 250000,
      },
      {
        id: 4,
        supplier_id: 10,
        return_type: 'VENDOR_RETURN',
        status: 'CANCELLED',
        total_amount: 999999,
      },
    ],
    new Set([88]),
  );

  assert.deepEqual(metrics[10], {
    debtReducedAmount: 600000,
    pendingRefundAmount: 300000,
    awaitingSettlementAmount: 250000,
    awaitingSettlementCount: 1,
    totalReturnsCount: 3,
  });
});

test('buildPooledChildItemOptions splits child PO lines by po_item_id and formats PO con + unit price', () => {
  const options = buildPooledChildItemOptions(
    { material_id: 20, product_id: null },
    [
      {
        id: 101,
        po_code: 'PO-CON-1',
        items: [
          { po_item_id: 111, material_id: 20, unit_price: 20000, received_quantity: 10, returnable_quantity: 10 },
          { po_item_id: 119, material_id: 99, unit_price: 50000, received_quantity: 5, returnable_quantity: 5 },
        ],
      },
      {
        id: 102,
        po_code: 'PO-CON-2',
        items: [
          { po_item_id: 112, material_id: 20, unit_price: 25000, received_quantity: 6, returnable_quantity: 6 },
        ],
      },
    ],
  );
  assert.equal(options.length, 2);
  assert.deepEqual(
    options.map((o) => ({ value: o.value, child_po_id: o.child_po_id, unit_price: o.unit_price, label: o.label })),
    [
      { value: 111, child_po_id: 101, unit_price: 20000, label: formatPooledChildItemLabel('PO-CON-1', 20000) },
      { value: 112, child_po_id: 102, unit_price: 25000, label: formatPooledChildItemLabel('PO-CON-2', 25000) },
    ],
  );
});
