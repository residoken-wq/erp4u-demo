import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  canStartProductionOrder,
  getProductionOrderCreateValidationError,
  getProductionOrderStatusMeta,
  summarizeWorkOrderSteps,
} from '../productionOrderHelpers.ts';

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
});
