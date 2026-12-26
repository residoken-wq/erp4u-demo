import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractStatus, isContractPublishable } from '../contractStatus.ts';

const issued = { contract_html: '<p>Demo</p>', contract_status: 'OFFICIAL' };
const revision = { version_number: 3, created_at: '2026-12-06T08:05:00', data_snapshot: issued };
const published = 'Đã phát hành · phiên bản đơn 3 · 08:05 06/12/2026';

test('Portal yêu cầu đơn có HTML là chuỗi khác rỗng', () => {
    assert.equal(isContractPublishable(), false);
    assert.equal(isContractPublishable(null), false);
    for (const contract_html of [null, '', '   ', 42]) {
        assert.equal(isContractPublishable({ ...issued, contract_html: contract_html as string | null }), false);
    }
});

test('Portal chỉ ẩn hợp đồng đã phát hành khi cờ là boolean false', () => {
    for (const vars of [{}, [], { is_contract_visible: null }, { is_contract_visible: 'false' }]) {
        assert.equal(isContractPublishable({ ...issued, contract_variables: vars as Record<string, unknown> }), true);
    }
});

test('Không có nội dung, kể cả khi đơn đã có lịch sử', () => {
    assert.equal(contractStatus(), 'Chưa có hợp đồng');
    assert.equal(contractStatus({ contract_html: ' ', contract_variables: {} }, [revision]), 'Chưa có hợp đồng');
    assert.equal(isContractPublishable({ contract_html: ' ', contract_status: null }), false);
});

test('Nháp chỉ có biến hoặc lưu nháp lại sau phát hành', () => {
    for (const order of [
        { contract_variables: { sign_date: '01/12/2026' } },
        { ...issued, contract_status: 'DRAFT', contract_variables: { is_contract_visible: true } },
    ]) {
        assert.equal(isContractPublishable(order), false);
        assert.equal(contractStatus(order, [revision]), 'Bản nháp (chưa tạo phiên bản)');
    }
});

test('Lấy version gần nhất khớp nội dung, bỏ qua bản khác và bản nháp', () => {
    const revisions = [
        { ...revision, version_number: 1 }, revision,
        { ...revision, version_number: 4, data_snapshot: { ...issued, contract_html: 'Khác' } },
        { ...revision, version_number: 5, data_snapshot: { ...issued, contract_status: 'DRAFT' } },
    ];
    assert.equal(contractStatus(issued, revisions), published);
    assert.equal(revisions[0].version_number, 1);
});

test('Không suy đoán số version hoặc giờ lưu khi thiếu dữ liệu', () => {
    assert.equal(contractStatus(issued), 'Đã phát hành (chưa có thông tin phiên bản)');
    assert.equal(contractStatus(issued, [{ ...revision, created_at: '' }]), 'Đã phát hành · phiên bản đơn 3');
});

test('Đơn cũ (contract_status null/undefined): khớp phân loại hiển thị cho khách với backend', () => {
    const legacyHtml = '<p>Demo</p>';
    const legacyOtherHtml = '<p>Cu</p>';

    // 1. Có HTML + cờ bật, không có snapshot OFFICIAL khớp
    const visibleNoSnap = { contract_html: legacyOtherHtml, contract_status: null, contract_variables: { is_contract_visible: true } };
    assert.equal(isContractPublishable(visibleNoSnap), true);
    assert.equal(contractStatus(visibleNoSnap, [revision]), 'Chính thức · đang cho khách xem (chưa có thông tin phiên bản)');

    // 2. Có HTML + cờ bật, có snapshot OFFICIAL khớp
    const visibleWithSnap = { contract_html: legacyHtml, contract_status: null, contract_variables: { is_contract_visible: true } };
    assert.equal(isContractPublishable(visibleWithSnap), true);
    assert.equal(contractStatus(visibleWithSnap, [revision]), published);

    // 3. Có HTML + không có cờ (null/rỗng/không có is_contract_visible), không có snapshot OFFICIAL khớp
    for (const order of [
        { contract_html: legacyOtherHtml, contract_status: null, contract_variables: null },
        { contract_html: legacyOtherHtml, contract_status: null, contract_variables: { sign_date: '01/12/2026' } },
        { contract_html: 'Demo' },
    ]) {
        assert.equal(isContractPublishable(order), true);
        assert.equal(contractStatus(order, [revision]), 'Chính thức · đang cho khách xem (chưa có thông tin phiên bản)');
    }

    // 4. Có HTML + không có cờ, có snapshot OFFICIAL khớp
    const noFlagWithSnap = { contract_html: legacyHtml, contract_status: null, contract_variables: { sign_date: '01/12/2026' } };
    assert.equal(isContractPublishable(noFlagWithSnap), true);
    assert.equal(contractStatus(noFlagWithSnap, [revision]), published);

    // 5. Có HTML + cờ tắt, không có snapshot OFFICIAL khớp -> không hiển thị cho khách
    const hiddenNoSnap = { contract_html: legacyOtherHtml, contract_status: null, contract_variables: { is_contract_visible: false } };
    assert.equal(isContractPublishable(hiddenNoSnap), false);
    assert.equal(contractStatus(hiddenNoSnap, [revision]), 'Đang ẩn với khách · chưa rõ phiên bản');

    // 6. Có HTML + cờ tắt, có snapshot OFFICIAL khớp -> không hiển thị cho khách
    const hiddenWithSnap = { contract_html: legacyHtml, contract_status: null, contract_variables: { is_contract_visible: false } };
    assert.equal(isContractPublishable(hiddenWithSnap), false);
    assert.equal(contractStatus(hiddenWithSnap, [revision]), published + ' · đang ẩn với khách');
});

test('Đơn OFFICIAL tắt cho khách xem vẫn giữ trạng thái đã phát hành nhưng isContractPublishable = false', () => {
    const officialHidden = { ...issued, contract_variables: { is_contract_visible: false } };
    assert.equal(isContractPublishable(officialHidden), false);
    assert.equal(contractStatus(officialHidden), 'Đã phát hành (chưa có thông tin phiên bản)');
    assert.equal(contractStatus(officialHidden, [revision]), published + ' · đang ẩn với khách');
});
