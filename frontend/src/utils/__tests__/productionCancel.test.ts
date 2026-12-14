import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCancelProductionBody,
  canCancelProductionOrder,
  getCancelProductionValidationError,
  getCancelledOrderReason,
} from '../productionCancel.ts';

describe('productionCancel helpers', () => {
  it('allows cancel button only when user has PRODUCTION update permission and order is not COMPLETED or CANCELLED', () => {
    assert.equal(canCancelProductionOrder('PLANNED', true), true);
    assert.equal(canCancelProductionOrder('IN_PROGRESS', true), true);
    assert.equal(canCancelProductionOrder('in_progress', true), true);

    assert.equal(canCancelProductionOrder('COMPLETED', true), false);
    assert.equal(canCancelProductionOrder('CANCELLED', true), false);
    assert.equal(canCancelProductionOrder('completed', true), false);
    assert.equal(canCancelProductionOrder('cancelled', true), false);

    assert.equal(canCancelProductionOrder('PLANNED', false), false);
    assert.equal(canCancelProductionOrder('IN_PROGRESS', false), false);
    assert.equal(canCancelProductionOrder(null, true), false);
    assert.equal(canCancelProductionOrder('', true), false);
  });

  it('validates that cancellation reason is required and non-whitespace', () => {
    assert.ok(getCancelProductionValidationError({ reason: '' }));
    assert.ok(getCancelProductionValidationError({ reason: '   ' }));
    assert.ok(getCancelProductionValidationError({ reason: null }));
    assert.equal(getCancelProductionValidationError({ reason: 'Khách huỷ đơn' }), null);
  });

  it('builds CancelProductionOrderDto body with trimmed reason and default return_materials=true', () => {
    assert.deepEqual(
      buildCancelProductionBody({ reason: '  Đổi kế hoạch SX  ' }),
      { reason: 'Đổi kế hoạch SX', return_materials: true },
    );
    assert.deepEqual(
      buildCancelProductionBody({ reason: 'Sai định mức', return_materials: true }),
      { reason: 'Sai định mức', return_materials: true },
    );
    assert.deepEqual(
      buildCancelProductionBody({ reason: 'Sai định mức', return_materials: false }),
      { reason: 'Sai định mức', return_materials: false },
    );
  });

  it('extracts cancellation_reason tooltip only for CANCELLED orders with non-empty reason', () => {
    assert.equal(
      getCancelledOrderReason({ status: 'CANCELLED', cancellation_reason: '  Thiếu vải  ' }),
      'Thiếu vải',
    );
    assert.equal(
      getCancelledOrderReason({ status: 'CANCELLED', cancellation_reason: '   ' }),
      null,
    );
    assert.equal(
      getCancelledOrderReason({ status: 'IN_PROGRESS', cancellation_reason: 'Thiếu vải' }),
      null,
    );
    assert.equal(getCancelledOrderReason(null), null);
  });
});
