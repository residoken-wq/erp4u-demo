import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canCompleteProductionOrder,
  canRecordConsumptionForOrder,
  canStartProductionOrder,
  classifyProductionListError,
  formatConsumptionVariance,
  generateClientIdempotencyKey,
  getCompletionValidationError,
  getCloseShortValidationError,
  getProductionActualCostSummary,
  getConsumptionLineValidationError,
  getProductionOrderCreateValidationError,
  getProductionOrderStatusMeta,
  summarizeWorkOrderSteps,
} from '../productionOrderHelpers.ts';

import { classifyListError } from '../fetchFallback.ts';

describe('classifyListError', () => {
  it('uses the package label on HTTP 402', () => {
    const expected = {
      data: [],
      unavailableMessage: 'Tính năng yêu cầu gói Sản xuất. Liên hệ quản trị viên để nâng cấp.',
    };
    assert.deepEqual(classifyListError({
      response: { status: 402, data: { package: 'PRODUCTION' } },
    }), expected);
    assert.deepEqual(classifyListError({
      response: { status: 402, data: { requiredPackage: 'PRODUCTION' } },
    }), expected);
  });

  it('uses a generic upgrade message on HTTP 402 without a package', () => {
    assert.deepEqual(classifyListError({ response: { status: 402 } }), {
      data: [],
      unavailableMessage: 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.',
    });
  });

  it('explains missing permission on HTTP 403', () => {
    assert.deepEqual(classifyListError({ response: { status: 403 } }), {
      data: [],
      unavailableMessage: 'Bạn không có quyền xem dữ liệu này',
    });
  });

  it('keeps the empty fallback on HTTP 500 and network errors', () => {
    const expected = { data: [], unavailableMessage: null };
    assert.deepEqual(classifyListError({ response: { status: 500 } }), expected);
    assert.deepEqual(classifyListError(new Error('Network Error')), expected);
  });
});

describe('classifyProductionListError', () => {
  it('locks the list on HTTP 402 and includes the required package label', () => {
    assert.deepEqual(classifyProductionListError({
      response: { status: 402, data: { code: 'PACKAGE_REQUIRED', package: 'PRODUCTION' } },
    }), {
      data: [],
      lockedMessage: 'Tính năng yêu cầu gói Sản xuất. Liên hệ quản trị viên để nâng cấp.',
    });
  });

  it('uses a generic upgrade message when HTTP 402 has no package', () => {
    assert.deepEqual(classifyProductionListError({ response: { status: 402 } }), {
      data: [],
      lockedMessage: 'Tính năng yêu cầu nâng cấp gói dịch vụ. Liên hệ quản trị viên để nâng cấp.',
    });
  });

  it('keeps the empty-list fallback for other HTTP errors and network errors', () => {
    const empty = { data: [], lockedMessage: null };
    assert.deepEqual(classifyProductionListError({ response: { status: 403 } }), empty);
    assert.deepEqual(classifyProductionListError(new Error('Network Error')), empty);
  });
});

describe('productionOrderHelpers (PRD-015)', () => {
  it('validates product_id, positive quantity, and start/due date order', () => {
    assert.ok(getProductionOrderCreateValidationError({ product_id: 0, quantity: 10 }));
    assert.ok(getProductionOrderCreateValidationError({ product_id: 1, quantity: 0 }));
    assert.ok(
      getProductionOrderCreateValidationError({
        product_id: 1,
        quantity: 10,
        start_date: '2026-12-10',
        due_date: '2026-12-05',
      }),
    );
    assert.equal(
      getProductionOrderCreateValidationError({
        product_id: 1,
        quantity: 20,
        start_date: '2026-12-03',
        due_date: '2026-12-10',
      }),
      null,
    );
  });

  it('allows starting only when status is PLANNED and maps statuses', () => {
    assert.equal(canStartProductionOrder('PLANNED'), true);
    assert.equal(canStartProductionOrder('IN_PROGRESS'), false);
    assert.equal(canStartProductionOrder('COMPLETED'), false);
    assert.equal(getProductionOrderStatusMeta('PLANNED').color, 'geekblue');
  });

  it('summarizes WorkOrder steps across linked work orders', () => {
    const summary = summarizeWorkOrderSteps([
      {
        id: 11,
        steps: [
          { id: 1, status: 'COMPLETED' },
          { id: 2, status: 'IN_PROGRESS' },
          { id: 3, status: 'PENDING' },
        ],
      },
    ]);
    assert.deepEqual(summary, {
      workOrderCount: 1,
      totalSteps: 3,
      completedSteps: 1,
      inProgressSteps: 1,
    });
  });

  it('validates consumption eligibility, source remaining cap, and variance formatting (PRD-019)', () => {
    assert.equal(canRecordConsumptionForOrder({ status: 'IN_PROGRESS', assigned_supplier_id: null }), true);
    assert.equal(canRecordConsumptionForOrder({ status: 'IN_PROGRESS', assigned_supplier_id: 7 }), false);
    assert.equal(canRecordConsumptionForOrder({ status: 'PLANNED', assigned_supplier_id: null }), false);

    assert.ok(getConsumptionLineValidationError({ goods_issue_item_id: 0, quantity: 10 }));
    assert.ok(getConsumptionLineValidationError({ goods_issue_item_id: 5, quantity: 0 }));
    assert.ok(
      getConsumptionLineValidationError({
        goods_issue_item_id: 5,
        quantity: 25,
        remaining_quantity: 20,
      }),
    );
    assert.equal(
      getConsumptionLineValidationError({
        goods_issue_item_id: 5,
        quantity: 20,
        remaining_quantity: 20,
      }),
      null,
    );

    assert.equal(formatConsumptionVariance(5).color, 'red');
    assert.equal(formatConsumptionVariance(-3).color, 'green');
    assert.equal(formatConsumptionVariance(0).color, 'default');
  });

  it('validates completion eligibility, receipt reconciliation, and idempotency keys (PRD-028)', () => {
    assert.equal(canCompleteProductionOrder('IN_PROGRESS'), true);
    assert.equal(canCompleteProductionOrder('PLANNED'), false);
    assert.equal(canCompleteProductionOrder('COMPLETED'), false);

    assert.ok(
      getCompletionValidationError({
        received_quantity: 10,
        warehouse_code: 'KHO_TP',
        block_reasons: ['Còn phiếu xuất NPL nháp'],
      }),
    );
    assert.ok(
      getCompletionValidationError({
        received_quantity: 10,
        warehouse_code: 'KHO_TP',
        requires_reconciliation: true,
        receipt_id: null,
      }),
    );
    assert.equal(
      getCompletionValidationError({
        received_quantity: 10,
        warehouse_code: 'KHO_TP',
        requires_reconciliation: true,
        receipt_id: 77,
      }),
      null,
    );
    assert.ok(
      getCompletionValidationError({
        received_quantity: 0,
        warehouse_code: 'KHO_TP',
        requires_reconciliation: true,
        receipt_ids: [],
      }),
    );
    assert.equal(
      getCompletionValidationError({
        received_quantity: 100,
        warehouse_code: 'KHO_TP',
        requires_reconciliation: true,
        receipt_ids: [11, 12],
      }),
      null,
    );
    assert.ok(
      getCompletionValidationError({
        received_quantity: 0,
        warehouse_code: 'KHO_TP',
      }),
    );
    assert.equal(
      getCompletionValidationError({
        received_quantity: 50,
        warehouse_code: 'KHO_TP',
      }),
      null,
    );

    const k1 = generateClientIdempotencyKey('COMPLETE', 12);
    assert.ok(k1.startsWith('COMPLETE-12-'));
  });
});

describe('getProductionActualCostSummary', () => {
  it('returns null for non-completed orders or when cost fields are hidden', () => {
    assert.equal(getProductionActualCostSummary(null), null);
    assert.equal(getProductionActualCostSummary({ status: 'IN_PROGRESS', actual_unit_cost: '100' }), null);
    assert.equal(getProductionActualCostSummary({ status: 'COMPLETED', actual_quantity: '10' }), null);
  });

  it('v3: missing material prices suppress variance', () => {
    for (const [standard, estimates, expected] of [[100, [], 0], [null, [], null], [100, ['MATERIAL:1'], null]]) {
      const summary = getProductionActualCostSummary({ status: 'COMPLETED', actual_unit_cost: 100,
        cost_snapshot: { version: 3, standard_material_unit_cost: standard, settlement: { estimates } } });
      assert.equal(summary?.variance, expected);
    }
  });

  it('v2: computes variance against the material standard, not the full standard cost', () => {
    const s = getProductionActualCostSummary({
      status: 'COMPLETED',
      actual_unit_cost: '22000.0000',
      cost_snapshot: { version: 2, standard_unit_cost: 50000, standard_material_unit_cost: 20000 },
    });
    assert.deepEqual(s, {
      actualUnitCost: 22000,
      standardMaterialUnitCost: 20000,
      standardUnitCost: 50000,
      variance: 2000,
      variancePercent: 10,
    });
    const equal = getProductionActualCostSummary({
      status: 'COMPLETED',
      actual_unit_cost: 20000,
      cost_snapshot: { version: 2, standard_unit_cost: 50000, standard_material_unit_cost: '20000' },
    });
    assert.equal(equal?.variance, 0);
  });

  it('v1 snapshot or missing material standard: hides variance, keeps full standard as reference', () => {
    assert.deepEqual(
      getProductionActualCostSummary({ status: 'COMPLETED', actual_unit_cost: 20000, cost_snapshot: { version: 1, standard_unit_cost: 50000 } }),
      { actualUnitCost: 20000, standardMaterialUnitCost: null, standardUnitCost: 50000, variance: null, variancePercent: null },
    );
    assert.deepEqual(
      getProductionActualCostSummary({
        status: 'COMPLETED',
        actual_unit_cost: 20000,
        cost_snapshot: { version: 2, standard_unit_cost: 50000, standard_material_unit_cost: null },
      }),
      { actualUnitCost: 20000, standardMaterialUnitCost: null, standardUnitCost: 50000, variance: null, variancePercent: null },
    );
    assert.deepEqual(
      getProductionActualCostSummary({ status: 'COMPLETED', actual_unit_cost: 5000, cost_snapshot: null }),
      { actualUnitCost: 5000, standardMaterialUnitCost: null, standardUnitCost: null, variance: null, variancePercent: null },
    );
  });

  it('handles a zero material standard', () => {
    assert.deepEqual(
      getProductionActualCostSummary({
        status: 'COMPLETED',
        actual_unit_cost: 5000,
        cost_snapshot: { version: 2, standard_unit_cost: 0, standard_material_unit_cost: 0 },
      }),
      { actualUnitCost: 5000, standardMaterialUnitCost: 0, standardUnitCost: 0, variance: 5000, variancePercent: null },
    );
  });
  it('supports step_summary from lite orders identically to full steps array', () => {
    const full = summarizeWorkOrderSteps([
      {
        id: 1,
        steps: [
          { status: 'COMPLETED' },
          { status: 'IN_PROGRESS' },
          { status: 'PENDING' },
        ],
      },
      {
        id: 2,
        steps: [{ status: 'COMPLETED' }],
      },
    ]);
    const lite = summarizeWorkOrderSteps([
      { id: 1, step_summary: { total: 3, completed: 1, in_progress: 1 } },
      { id: 2, step_summary: { total: 1, completed: 1, in_progress: 0 } },
    ]);
    assert.deepEqual(lite, full);
    assert.deepEqual(lite, {
      workOrderCount: 2,
      totalSteps: 4,
      completedSteps: 2,
      inProgressSteps: 1,
    });
  });
});

describe('getCloseShortValidationError (GOLIVE-FIX6-REVIEW)', () => {
  it('requires a reason of at least 5 characters', () => {
    assert.match(String(getCloseShortValidationError({ reason: ' abc ', can_close_short: true })), /tối thiểu 5/);
  });
  it('close without new quantity needs can_close_short', () => {
    assert.equal(getCloseShortValidationError({ reason: 'Thiếu NPL test', can_close_short: true }), null);
    assert.ok(getCloseShortValidationError({ reason: 'Thiếu NPL test', can_close_short: false }));
  });
  it('close with a final quantity needs can_complete', () => {
    assert.equal(
      getCloseShortValidationError({ reason: 'Thiếu NPL test', received_quantity: 5, can_complete: true }),
      null,
    );
    assert.ok(getCloseShortValidationError({ reason: 'Thiếu NPL test', received_quantity: 5, can_complete: false }));
  });
});
