import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    buildComboSavePayload,
    calculateComboPreviewMetrics,
    prepareProductSavePayload,
} from '../comboCostHelper.ts';

describe('comboCostHelper', () => {
    it('calculateComboPreviewMetrics computes rounded reference cost and profit preview', () => {
        const metrics = calculateComboPreviewMetrics(
            [
                { sku: 'DEMO-A', quantity: 2 },
                { sku: 'DEMO-B', quantity: 1 },
            ],
            {
                'DEMO-A': { price: 150000, cost: 80000.4 },
                'DEMO-B': { price: 100000, cost: 50000 },
            },
            350000,
        );

        assert.deepEqual(metrics, {
            totalRefSell: 400000,
            totalRefCost: 210001,
            diff: -50000,
            profit: 139999,
        });
    });

    it('matches the server combo cost when a component is semi-finished', () => {
        const metrics = calculateComboPreviewMetrics(
            [
                { sku: 'DEMO-SP-1', quantity: 2 },
                { sku: 'DEMO-SP-2', quantity: 1 },
                { sku: 'DEMO-BTP', quantity: 1 },
            ],
            {
                'DEMO-SP-1': { price: 20000, cost: 12000.4, product_type: 'STANDARD' },
                'DEMO-SP-2': { price: 10000, cost: 5000, product_type: 'STANDARD' },
                'DEMO-BTP': { price: 100000, cost: 90000, product_type: 'SEMI_FINISHED' },
            },
            150000,
        );

        assert.deepEqual(metrics, {
            totalRefCost: 29001,
            totalRefSell: 150000,
            diff: 0,
            profit: 120999,
        });
    });

    it('buildComboSavePayload omits cost_price so server computes it', () => {
        const payload = buildComboSavePayload({
            sku: 'COMBO-DEMO-01',
            name: 'Combo Demo 01',
            base_price: '450000',
        });

        assert.deepEqual(payload, {
            sku: 'COMBO-DEMO-01',
            name: 'Combo Demo 01',
            base_price: 450000,
            product_type: 'COMBO',
            is_active: true,
        });
        assert.equal('cost_price' in payload, false);
    });

    it('prepareProductSavePayload strips cost_price for COMBO but keeps it for STANDARD when allowed', () => {
        const comboPayload = prepareProductSavePayload(
            { sku: 'C1', product_type: 'COMBO', cost_price: 123456, profit_margin: 30 },
            { canViewCost: true },
        );
        assert.equal('cost_price' in comboPayload, false);
        assert.equal(comboPayload.profit_margin, 30);

        const editingComboPayload = prepareProductSavePayload(
            { name: 'Combo Updated', cost_price: 123456 },
            { canViewCost: true, editingProductType: 'COMBO' },
        );
        assert.equal('cost_price' in editingComboPayload, false);

        const standardPayload = prepareProductSavePayload(
            { sku: 'S1', product_type: 'STANDARD', cost_price: 50000, profit_margin: 25 },
            { canViewCost: true },
        );
        assert.equal(standardPayload.cost_price, 50000);
        assert.equal(standardPayload.profit_margin, 25);

        const restrictedPayload = prepareProductSavePayload(
            { sku: 'S1', product_type: 'STANDARD', cost_price: 50000, profit_margin: 25 },
            { canViewCost: false },
        );
        assert.equal('cost_price' in restrictedPayload, false);
        assert.equal('profit_margin' in restrictedPayload, false);
    });
});
