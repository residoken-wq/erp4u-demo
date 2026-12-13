import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    CATALOG_IN_USE_FALLBACK,
    catalogActivePath,
    catalogDebtWarning,
    catalogStockWarning,
    catalogDeleteErrorMessage,
    catalogListParams,
    isCatalogInactive,
    isCatalogInUseError,
    withCurrentCatalogOption,
} from '../catalogLifecycle.ts';

const inUse = (message?: unknown) => ({ response: { status: 409, data: { code: 'CATALOG_IN_USE', message } } });

describe('catalogLifecycle (DEL-SOFT)', () => {
    it('nhận diện lỗi 409 khi xoá danh mục đã phát sinh chứng từ', () => {
        assert.equal(isCatalogInUseError(inUse('x')), true);
        assert.equal(isCatalogInUseError({ response: { status: 400 } }), false);
        assert.equal(isCatalogInUseError(undefined), false);
    });

    it('ưu tiên thông báo của máy chủ, thiếu thì dùng câu gợi ý Ngừng sử dụng', () => {
        const msg = 'Khách hàng KH-TEST-01 đã phát sinh đơn bán/báo giá nên không thể xoá.';
        assert.equal(catalogDeleteErrorMessage(inUse(msg)), msg);
        assert.equal(catalogDeleteErrorMessage(inUse()), CATALOG_IN_USE_FALLBACK);
        assert.match(CATALOG_IN_USE_FALLBACK, /Ngừng sử dụng/);
    });

    it('lỗi khác 409 dùng thông báo máy chủ hoặc câu mặc định truyền vào', () => {
        assert.equal(catalogDeleteErrorMessage({ response: { status: 500, data: {} } }, 'Lỗi xóa'), 'Lỗi xóa');
        assert.equal(catalogDeleteErrorMessage({ response: { status: 404, data: { message: 'Không tồn tại' } } }), 'Không tồn tại');
        assert.equal(catalogDeleteErrorMessage({ response: { status: 400, data: { message: ['a', 'b'] } } }), 'a, b');
    });

    it('đường dẫn ngừng dùng / kích hoạt lại', () => {
        assert.equal(catalogActivePath('customers', 3, false), '/customers/3/deactivate');
        assert.equal(catalogActivePath('materials', '9', true), '/materials/9/reactivate');
    });

    it('trạng thái và tham số danh sách', () => {
        assert.equal(isCatalogInactive({ is_active: false }), true);
        assert.equal(isCatalogInactive({ is_active: true }), false);
        assert.equal(isCatalogInactive({}), false);
        assert.equal(isCatalogInactive(null), false);
        assert.deepEqual(catalogListParams(false), {});
        assert.deepEqual(catalogListParams(true), { include_inactive: 'true' });
    });

    it('cảnh báo ngừng dùng khi còn tồn kho hoặc công nợ, không cảnh báo khi bằng 0', () => {
        assert.equal(catalogStockWarning({ quantity_in_stock: 0 }), null);
        assert.equal(catalogStockWarning(null), null);
        assert.match(catalogStockWarning({ quantity_in_stock: '50' }) ?? '', /còn tồn 50/);
        assert.match(catalogStockWarning({ quantity_in_stock: -3 }) ?? '', /còn tồn -3/);
        assert.equal(catalogDebtWarning(0), null);
        assert.equal(catalogDebtWarning(undefined), null);
        assert.match(catalogDebtWarning(1500000) ?? '', /Còn công nợ/);
    });
    it('gộp giá trị hiện tại của chứng từ cũ vào danh sách lựa chọn, gắn nhãn ngừng dùng', () => {
        const options = [{ label: 'NCC Test 01', value: 1 }];
        assert.equal(withCurrentCatalogOption(options, 1, { name: 'NCC Test 01' }), options);
        assert.equal(withCurrentCatalogOption(options, undefined, null), options);
        assert.deepEqual(withCurrentCatalogOption(options, 9, { name: 'NCC Test 09', is_active: false }), [
            ...options,
            { label: 'NCC Test 09 (ngừng dùng)', value: 9 },
        ]);
        // Thiếu trong danh sách nhưng không rõ ngừng dùng (vd. lọc theo phạm vi) thì chỉ hiện tên
        assert.deepEqual(withCurrentCatalogOption(options, 'SP-TEST-02', { name: 'Sản phẩm Test 02' })[1], {
            label: 'Sản phẩm Test 02',
            value: 'SP-TEST-02',
        });
        assert.deepEqual(withCurrentCatalogOption(options, 7)[1], { label: '7', value: 7 });
    });
});
