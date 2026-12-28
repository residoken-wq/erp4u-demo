import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    chunkProductIds,
    extractProductIds,
    formatProductLabel,
    getMissingProductIds,
    isLatestSearchResponse,
    mapProductsToSelectOptions,
    mergeProductOptions,
} from '../productSearchSelectHelpers.ts';

describe('productSearchSelectHelpers', () => {
    it('ghép nhãn theo định dạng SKU — Tên', () => {
        assert.equal(formatProductLabel({ sku: 'SP-001', name: 'Áo thun mẫu' }), 'SP-001 — Áo thun mẫu');
        assert.equal(formatProductLabel({ code: 'SP-002', name: 'Quần jean mẫu' }), 'SP-002 — Quần jean mẫu');
        assert.equal(formatProductLabel({ sku: '  ', name: 'Sản phẩm không mã' }), 'Sản phẩm không mã');

        const options = mapProductsToSelectOptions([
            { id: 10, sku: 'SP-010', name: 'Sản phẩm Demo 10' },
            { id: 11, sku: 'SP-011', name: 'Sản phẩm Demo 11' },
        ]);
        assert.deepEqual(options, [
            { value: 10, label: 'SP-010 — Sản phẩm Demo 10' },
            { value: 11, label: 'SP-011 — Sản phẩm Demo 11' },
        ]);
    });

    it('lọc phản hồi cũ khi có lượt tìm kiếm mới hơn', () => {
        assert.equal(isLatestSearchResponse(3, 3), true);
        assert.equal(isLatestSearchResponse(2, 3), false);
        assert.equal(isLatestSearchResponse(1, 5), false);
    });

    it('xác định các id chưa có nhãn và bỏ qua id đã thử hoặc không hợp lệ', () => {
        assert.deepEqual(extractProductIds(10), [10]);
        assert.deepEqual(extractProductIds([10, 11, 10, 0, -1]), [10, 11]);
        assert.deepEqual(extractProductIds(null), []);

        const known = new Map<number, string>([[10, 'SP-010 — Sản phẩm 10']]);
        const attempted = new Set<number>([99]);
        assert.deepEqual(getMissingProductIds([10, 11, 12, 99], known, attempted), [11, 12]);
        assert.deepEqual(chunkProductIds([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    });

    it('giữ nhãn giá trị đã chọn (kể cả sản phẩm đã ngừng) khi gộp với kết quả tìm kiếm mới', () => {
        const known = new Map<number, string>([
            [10, 'SP-010 — Sản phẩm hoạt động'],
            [25, 'SP-025 — Sản phẩm đã ngừng'],
        ]);
        const searchOptions = [
            { value: 10, label: 'SP-010 — Sản phẩm hoạt động' },
            { value: 30, label: 'SP-030 — Sản phẩm mới' },
        ];
        assert.deepEqual(mergeProductOptions(searchOptions, [10, 25], known), [
            { value: 10, label: 'SP-010 — Sản phẩm hoạt động' },
            { value: 30, label: 'SP-030 — Sản phẩm mới' },
            { value: 25, label: 'SP-025 — Sản phẩm đã ngừng' },
        ]);
    });
});
