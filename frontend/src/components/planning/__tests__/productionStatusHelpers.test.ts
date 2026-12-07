import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    getCurrentStepIndex,
    getWorkOrderStepAntdStatus,
    normalizeWorkOrders,
    sortWorkOrderSteps,
} from '../productionStatusHelpers.ts';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

describe('productionStatusHelpers', () => {
    it('normalizes work order arrays and wrapped payloads safely', () => {
        const wo = { id: 10, code: 'WO-001', product_sku: 'SKU-A', steps: [] };
        assert.deepEqual(normalizeWorkOrders([wo]), [wo]);
        assert.deepEqual(normalizeWorkOrders({ workOrders: [wo] }), [wo]);
        assert.deepEqual(normalizeWorkOrders(null), []);
        assert.deepEqual(normalizeWorkOrders({}), []);
    });

    it('sorts work order steps by order_index ascending without mutating input', () => {
        const input = [
            { id: 3, step_name: 'Đóng gói', order_index: 3, status: 'PENDING' },
            { id: 1, step_name: 'Cắt vải', order_index: 1, status: 'COMPLETED' },
            { id: 2, step_name: 'May', order_index: 2, status: 'IN_PROGRESS' },
        ];
        const sorted = sortWorkOrderSteps(input);
        assert.deepEqual(sorted.map((s) => s.id), [1, 2, 3]);
        assert.deepEqual(input.map((s) => s.id), [3, 1, 2]);
        assert.deepEqual(sortWorkOrderSteps(undefined), []);
    });

    it('maps step status and computes current step index', () => {
        assert.equal(getWorkOrderStepAntdStatus('COMPLETED'), 'finish');
        assert.equal(getWorkOrderStepAntdStatus('IN_PROGRESS'), 'process');
        assert.equal(getWorkOrderStepAntdStatus('PENDING'), 'wait');

        assert.equal(getCurrentStepIndex([]), 0);
        assert.equal(
            getCurrentStepIndex([
                { id: 1, step_name: 'A', order_index: 1, status: 'COMPLETED' },
                { id: 2, step_name: 'B', order_index: 2, status: 'IN_PROGRESS' },
            ]),
            1,
        );
        assert.equal(
            getCurrentStepIndex([
                { id: 1, step_name: 'A', order_index: 1, status: 'COMPLETED' },
                { id: 2, step_name: 'B', order_index: 2, status: 'COMPLETED' },
            ]),
            2,
        );
    });

    it('ProductionStatusTab uses live production work-orders route and removes dead routes', () => {
        const tabSrc = readFileSync(resolve(srcRoot, 'components/planning/ProductionStatusTab.tsx'), 'utf8');
        assert.equal(tabSrc.includes('/production-status'), false);
        assert.equal(tabSrc.includes('/init-production'), false);
        assert.ok(tabSrc.includes('/production/work-orders/plan/${planId}'));
        assert.ok(tabSrc.includes("usePermission('PRODUCTION')"));
        assert.ok(tabSrc.includes('Tạo Lệnh SX'));
    });
});
