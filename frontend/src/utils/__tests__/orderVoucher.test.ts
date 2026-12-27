import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultExternalOrder, orderKind } from '../orderVoucher.ts';

test('default payment direction for SO and PO', () => {
    const so = orderKind(['SO-DEMO']);
    const po = orderKind(['PO-DEMO']);
    assert.equal(defaultExternalOrder('INCOME', so), false);
    assert.equal(defaultExternalOrder('EXPENSE', so), true);
    assert.equal(defaultExternalOrder('INCOME', po), true);
    assert.equal(defaultExternalOrder('EXPENSE', po), false);
    assert.equal(orderKind(['SO-1', 'SO-2']), undefined);
    assert.equal(orderKind(['HD-1']), undefined);
});
