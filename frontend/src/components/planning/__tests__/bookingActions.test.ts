import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRevertBooking } from '../bookingActions.ts';

test('only a user with update permission can revert a confirmed booking', () => {
    assert.equal(canRevertBooking(true, 'CONFIRMED'), true);
    assert.equal(canRevertBooking(false, 'CONFIRMED'), false);
    assert.equal(canRevertBooking(true, 'TEMPORARY'), false);
});
