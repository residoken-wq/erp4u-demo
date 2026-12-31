import assert from 'node:assert/strict';
import test from 'node:test';
import {
    formatActivityAction,
    formatActivityDescription,
    formatActivityItem,
    formatActivityModule,
} from '../activityLabels.ts';

test('formatActivityAction translates subscriber and logAction codes and keeps unknown verbatim', () => {
    assert.equal(formatActivityAction('CREATE'), 'Tạo mới');
    assert.equal(formatActivityAction('UPDATE'), 'Cập nhật');
    assert.equal(formatActivityAction('DELETE'), 'Xóa');
    assert.equal(formatActivityAction('DEACTIVATE'), 'Ngừng dùng');
    assert.equal(formatActivityAction('REACTIVATE'), 'Kích hoạt lại');
    assert.equal(formatActivityAction('REVERSE_STOCKTAKE'), 'Đảo phiếu kiểm kê');
    assert.equal(formatActivityAction('FREE_REPLACEMENT_DELIVERY'), 'Xuất bảo hành miễn phí');
    assert.equal(formatActivityAction('CLOSE_SHORT'), 'Chốt thiếu đơn mua');
    assert.equal(formatActivityAction('REVERT_STATUS'), 'Hoàn trạng thái đơn mua');
    assert.equal(formatActivityAction('POS_CHECKOUT'), 'Thanh toán POS');
    assert.equal(formatActivityAction('CONFIRM_ORDER'), 'Xác nhận đơn hàng');
    assert.equal(formatActivityAction('APPROVE_SALES_RETURN'), 'Duyệt phiếu trả hàng');
    assert.equal(formatActivityAction('CUSTOM_UNKNOWN_CODE'), 'CUSTOM_UNKNOWN_CODE');
    assert.equal(formatActivityAction(null), 'Hoạt động');
    assert.equal(formatActivityAction(''), 'Hoạt động');
});

test('formatActivityModule translates known tables/modules and keeps unknown verbatim', () => {
    assert.equal(formatActivityModule('quality_inspections'), 'Phiếu kiểm hàng');
    assert.equal(formatActivityModule('QUALITY_INSPECTIONS'), 'Phiếu kiểm hàng');
    assert.equal(formatActivityModule('SALES_ORDERS'), 'Đơn bán hàng');
    assert.equal(formatActivityModule('SALES_RETURNS'), 'Phiếu trả hàng');
    assert.equal(formatActivityModule('PURCHASE'), 'Mua hàng');
    assert.equal(formatActivityModule('warehouses'), 'Kho hàng');
    assert.equal(formatActivityModule('custom_unknown_table'), 'custom_unknown_table');
    assert.equal(formatActivityModule(undefined), '');
});

test('formatActivityDescription translates subscriber logs and omits ellipsis when not truncated', () => {
    assert.equal(
        formatActivityDescription('Created quality_inspections #15'),
        'Tạo mới · Phiếu kiểm hàng #15',
    );
    assert.equal(
        formatActivityDescription('Updated sales_orders #12: status, total_amount'),
        'Cập nhật · Đơn bán hàng #12: status, total_amount',
    );
    assert.equal(
        formatActivityDescription('Deleted customers #7'),
        'Xóa · Khách hàng #7',
    );
    assert.equal(
        formatActivityDescription('Created unknown_table #99'),
        'Tạo mới · unknown_table #99',
    );
    assert.equal(
        formatActivityDescription('Created Order/Quote SO-2026-001'),
        'Tạo đơn/báo giá SO-2026-001',
    );
    assert.equal(
        formatActivityDescription('Xác nhận đơn hàng SO-2026-001'),
        'Xác nhận đơn hàng SO-2026-001',
    );
    assert.equal(formatActivityDescription(null), '');
});

test('formatActivityDescription appends ellipsis only when content exceeds maxLength', () => {
    const shortText = 'Created quality_inspections #15';
    assert.equal(formatActivityDescription(shortText, 60).endsWith('...'), false);

    const longText = 'Updated quality_inspections #15: status, inspector_name, notes, result_summary';
    const truncated = formatActivityDescription(longText, 30);
    assert.equal(truncated.endsWith('...'), true);
    assert.ok(truncated.length <= 33);
});

test('formatActivityItem formats title and description safely for valid and edge inputs', () => {
    assert.deepEqual(
        formatActivityItem({
            action: 'CREATE',
            module: 'QUALITY_INSPECTIONS',
            description: 'Created quality_inspections #15',
        }),
        {
            title: 'Tạo mới · Phiếu kiểm hàng',
            description: 'Tạo mới · Phiếu kiểm hàng #15',
        },
    );

    assert.deepEqual(
        formatActivityItem({
            action: 'WEIRD_EVENT',
            module: 'WEIRD_MODULE',
            description: 'Raw log text',
        }),
        {
            title: 'WEIRD_EVENT · WEIRD_MODULE',
            description: 'Raw log text',
        },
    );

    assert.deepEqual(formatActivityItem(null), {
        title: 'Hoạt động',
        description: '',
    });
});
