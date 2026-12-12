import assert from 'node:assert/strict';
import { test } from 'node:test';
import { geocodeAndQuoteLalamove, initializeLalamoveDropoff } from '../lalamoveBooking.ts';

test('opening a booking leaves coordinates and quote empty until the user requests them', async () => {
    const address = 'Địa chỉ Demo 01';
    const coordinates = { lat: '10.8', lng: '106.6' };
    const calls: unknown[] = [];
    const click = (dropoff: ReturnType<typeof initializeLalamoveDropoff>) =>
        geocodeAndQuoteLalamove(
            dropoff.address,
            async requestedAddress => {
                calls.push(['geocode', requestedAddress]);
                return coordinates;
            },
            async result => {
                calls.push(['quote', result]);
            },
        );

    const dropoff = initializeLalamoveDropoff(address);
    assert.deepEqual(dropoff, { address, lat: '', lng: '', quotation: null });
    assert.deepEqual(calls, []);

    assert.equal(await click(dropoff), true);
    assert.deepEqual(calls, [['geocode', address], ['quote', coordinates]]);
});

test('a geocode result without coordinates does not request a quote', async () => {
    const found = await geocodeAndQuoteLalamove(
        'Địa chỉ Demo 01',
        async () => undefined,
        async () => assert.fail('Quotation requires coordinates'),
    );
    assert.equal(found, false);
});
