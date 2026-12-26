import { test, describe } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getRuleTiers, selectPriceTier, calcPromoExample, findOverlappingPromotions } from '../pricingPromo.ts';

const list = { id: 1, name: 'BG Demo', valid_from: '2026-12-01', valid_to: '2026-12-31', is_active: true };
const rule = { product_sku: 'SKU-DEMO-01', price_100: 80, price_50: 90, price_30: 100, min_price: 85 };

describe('selectPriceTier', () => {
    test('tiers sorted ascending', () => {
        assert.deepStrictEqual(getRuleTiers(rule).map(t => t.minQty), [30, 50, 100]);
    });
    test('boundaries 30/50/100', () => {
        assert.strictEqual(selectPriceTier(list, rule, 30, '2026-12-15').unitPrice, 100);
        assert.strictEqual(selectPriceTier(list, rule, 49, '2026-12-15').unitPrice, 100);
        assert.strictEqual(selectPriceTier(list, rule, 50, '2026-12-15').unitPrice, 90);
        assert.strictEqual(selectPriceTier(list, rule, 99, '2026-12-15').unitPrice, 90);
        assert.strictEqual(selectPriceTier(list, rule, 100, '2026-12-15').unitPrice, 80);
        assert.strictEqual(selectPriceTier(list, rule, 100, '2026-12-15').belowMinPrice, true);
    });
    test('below lowest tier', () => {
        const r = selectPriceTier(list, rule, 29, '2026-12-15');
        assert.strictEqual(r.applied, false);
        assert.strictEqual(r.reason, 'BELOW_MIN_TIER');
    });
    test('out of validity and edge dates', () => {
        assert.strictEqual(selectPriceTier(list, rule, 50, '2027-01-01').reason, 'OUT_OF_VALIDITY');
        assert.strictEqual(selectPriceTier(list, rule, 50, '2026-11-30').reason, 'OUT_OF_VALIDITY');
        assert.strictEqual(selectPriceTier(list, rule, 50, '2026-12-31').applied, true);
    });
    test('no rule / inactive', () => {
        assert.strictEqual(selectPriceTier(list, undefined, 50, '2026-12-15').reason, 'NO_RULE');
        assert.strictEqual(selectPriceTier({ ...list, is_active: false }, rule, 50, '2026-12-15').reason, 'INACTIVE');
    });
});

describe('calcPromoExample', () => {
    test('percentage', () => {
        const r = calcPromoExample({ discountType: 'PERCENTAGE', discountValue: 10, exampleQty: 10, exampleUnitPrice: 100000 });
        assert.deepStrictEqual([r.eligible, r.subtotal, r.discount], [true, 1000000, 100000]);
    });
    test('fixed amount capped by subtotal', () => {
        const r = calcPromoExample({ discountType: 'FIXED_AMOUNT', discountValue: 5000000, exampleQty: 1, exampleUnitPrice: 200000 });
        assert.strictEqual(r.discount, 200000);
    });
    test('percentage clamped to 100', () => {
        const r = calcPromoExample({ discountType: 'PERCENTAGE', discountValue: 150, exampleQty: 1, exampleUnitPrice: 1000 });
        assert.strictEqual(r.discount, 1000);
    });
    test('min conditions explain why', () => {
        const r = calcPromoExample({ discountType: 'PERCENTAGE', discountValue: 10, minQuantity: 20, minOrderValue: 5000000, exampleQty: 10, exampleUnitPrice: 100000 });
        assert.strictEqual(r.eligible, false);
        assert.strictEqual(r.discount, 0);
        assert.strictEqual(r.reasons.length, 2);
    });
    test('buy x get y not computed', () => {
        assert.strictEqual(calcPromoExample({ discountType: 'BUY_X_GET_Y', discountValue: 1, exampleQty: 1, exampleUnitPrice: 1 }).eligible, false);
    });
});

describe('findOverlappingPromotions', () => {
    const base = { id: 1, name: 'A', is_active: true, start_date: '2026-12-01', end_date: '2026-12-31', applicable_customer_ids: [] as number[], applicable_product_ids: [] as number[] };
    test('overlap in time and scope', () => {
        const other = { ...base, id: 2, name: 'B', start_date: '2026-12-31', end_date: '2027-01-10' };
        assert.deepStrictEqual(findOverlappingPromotions(base, [base, other]).map(p => p.id), [2]);
    });
    test('product scope: disjoint products do not overlap, all-products does', () => {
        const p1 = { ...base, id: 6, applicable_product_ids: [1] };
        const p2 = { ...base, id: 7, applicable_product_ids: [2] };
        assert.strictEqual(findOverlappingPromotions(p1, [p2]).length, 0);
        assert.strictEqual(findOverlappingPromotions(p1, [base]).length, 1);
    });
    test('ignores inactive, disjoint dates, disjoint customers', () => {
        const inactive = { ...base, id: 2, is_active: false };
        const later = { ...base, id: 3, start_date: '2027-01-01', end_date: '2027-01-31' };
        const c1 = { ...base, id: 4, applicable_customer_ids: [1] };
        const c2 = { ...base, id: 5, applicable_customer_ids: [2] };
        assert.deepStrictEqual(findOverlappingPromotions(base, [inactive, later]).length, 0);
        assert.deepStrictEqual(findOverlappingPromotions(c1, [c2]).length, 0);
        assert.deepStrictEqual(findOverlappingPromotions(c1, [base]).length, 1);
    });
});

describe('PriceListPage Vietnamese sentence case', () => {
    test('uses Vietnamese sentence case title without English Price Lists / Min labels', () => {
        const src = readFileSync(resolve(import.meta.dirname, '../../pages/PriceListPage.tsx'), 'utf8');
        assert.ok(src.includes('Bảng giá theo nhóm khách hàng'));
        assert.strictEqual(src.includes('Quản Lý Bảng Giá Theo Nhóm'), false);
        assert.strictEqual(src.includes('Price Lists'), false);
        assert.strictEqual(src.includes('Margin Min'), false);
        assert.strictEqual(src.includes('Giá Min'), false);
    });
});
