import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractBtpProductIds, buildPoSemiFinishedProductsPayload } from '../pfoBtpPayload.ts';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

describe('pfoBtpPayload', () => {
    it('extracts product IDs from object entries and deduplicates', () => {
        assert.deepEqual(
            extractBtpProductIds([
                { product_id: 101, btp_name: 'Thân áo' },
                { product_id: 102, btp_name: 'Tay áo' },
                { product_id: 101 },
                { product_id: null },
            ]),
            [101, 102],
        );
        assert.deepEqual(extractBtpProductIds(null), []);
    });

    it('preserves existing BTP config and builds DTO objects for newly selected BTPs', () => {
        const existing = [
            {
                id: 'btp-custom-101',
                product_id: 101,
                btp_code: 'BTP-101',
                btp_name: 'Thân áo A',
                output_quantity: 50,
                unit: 'tấm',
                components: [{ material_id: 9, material_name: 'Vải cotton', quantity: 25, unit: 'm' }],
            },
        ];
        const availableBtps = [
            {
                product_id: 101,
                planned_quantity: 40,
                product: { sku: 'BTP-101', name: 'Thân áo A', unit: 'tấm' },
            },
            {
                product_id: 202,
                planned_quantity: 120,
                product: { sku: 'BTP-202', name: 'Cổ áo B', unit: 'cái' },
            },
        ];

        const payload = buildPoSemiFinishedProductsPayload([101, 202], availableBtps, existing);
        assert.equal(payload.length, 2);
        assert.deepEqual(payload[0], existing[0]);
        assert.deepEqual(payload[1], {
            id: 'btp-202',
            product_id: 202,
            btp_code: 'BTP-202',
            btp_name: 'Cổ áo B',
            product_name: 'Cổ áo B',
            output_quantity: 120,
            unit: 'cái',
            components: [],
        });
    });

    it('frontend fixed call sites no longer reference dead routes', () => {
        const pfoDetailTabs = readFileSync(resolve(srcRoot, 'components/planning/PfoDetailTabs.tsx'), 'utf8');
        assert.equal(pfoDetailTabs.includes('/semi-finished-products'), false);
        assert.ok(pfoDetailTabs.includes('api.put(`/purchasing/${selectedPoGc.id}`'));

        const priceListPage = readFileSync(resolve(srcRoot, 'pages/PriceListPage.tsx'), 'utf8');
        assert.equal(priceListPage.includes('/sku`'), false);
        assert.ok(priceListPage.includes('api.get(`/products/${prod.id}`)'));

        const purchasingPage = readFileSync(resolve(srcRoot, 'pages/PurchasingPage.tsx'), 'utf8');
        assert.equal(purchasingPage.includes('api.get(`/planning/${pfoId}`)'), false);
        assert.ok(purchasingPage.includes('api.get(`/planning/pfo/${pfoId}`)'));
    });
});
