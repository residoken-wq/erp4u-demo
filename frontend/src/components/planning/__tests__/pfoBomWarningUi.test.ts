import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../../');

describe('PFO BOM warning & empty MaterialMatrix guidance', () => {
    it('PlanningPage shows warning toast when calculate-bom returns warning', () => {
        const planningPage = readFileSync(resolve(srcRoot, 'pages/PlanningPage.tsx'), 'utf8');
        assert.ok(planningPage.includes('res.data?.warning'));
        assert.ok(planningPage.includes('message.warning(res.data.warning)'));
    });

    it('MaterialMatrix shows BOM guidance when empty and removes misleading manual/static text', () => {
        const materialMatrix = readFileSync(resolve(srcRoot, 'components/planning/MaterialMatrix.tsx'), 'utf8');
        assert.ok(
            materialMatrix.includes('Sản phẩm chưa có BOM NPL. Khai báo BOM tại Sản phẩm → BOM rồi bấm Tính BOM lại.'),
        );
        assert.ok(materialMatrix.includes('Không có chi tiết bóc tách'));
        assert.equal(materialMatrix.includes('Nhập tay hoặc BOM tĩnh'), false);
    });
});
