import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import { poUpdatePayload } from '../poUpdatePayload.ts';

test('PO delivery date survives JSON save and clear in Vietnam time', () => {
    for (const type of ['POOLED', 'MATERIAL']) {
        for (const [input, expected] of [['2027-01-02', '2027-01-02'], ['2027-01-01T18:00:00Z', '2027-01-02'], [null, null]]) {
            const body = poUpdatePayload({ type, expected_delivery_date: input }, [], []);
            strictEqual(JSON.parse(JSON.stringify(body)).expected_delivery_date, expected);
        }
    }
});
