import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contractStatus } from '../contractStatus.ts';

const issued = { contract_html: '<p>Demo</p>', contract_status: 'OFFICIAL' };
const revision = { version_number: 3, created_at: '2026-12-06T08:05:00', data_snapshot: issued };

test('Không có nội dung, kể cả khi đơn đã có lịch sử', () => {
    assert.equal(contractStatus(), 'Chưa có hợp đồng');
    assert.equal(contractStatus({ contract_html: ' ', contract_variables: {} }, [revision]), 'Chưa có hợp đồng');
});

test('Nháp chỉ có biến, HTML cũ hoặc lưu nháp lại sau phát hành', () => {
    for (const order of [{ contract_variables: { sign_date: '01/12/2026' } },
        { contract_html: 'Demo' }, { ...issued, contract_status: 'DRAFT' }]) {
        assert.equal(contractStatus(order, [revision]), 'Bản nháp (chưa tạo phiên bản)');
    }
});

test('Lấy version gần nhất khớp nội dung, bỏ qua bản khác và bản nháp', () => {
    const revisions = [
        { ...revision, version_number: 1 }, revision,
        { ...revision, version_number: 4, data_snapshot: { ...issued, contract_html: 'Khác' } },
        { ...revision, version_number: 5, data_snapshot: { ...issued, contract_status: 'DRAFT' } },
    ];
    assert.equal(contractStatus(issued, revisions), 'Lưu cùng phiên bản đơn 3 · 08:05 06/12/2026');
    assert.equal(revisions[0].version_number, 1);
});

test('Không suy đoán số version hoặc giờ lưu khi thiếu dữ liệu', () => {
    assert.equal(contractStatus(issued), 'Đã phát hành (chưa có thông tin phiên bản)');
    assert.equal(contractStatus(issued, [{ ...revision, created_at: '' }]), 'Lưu cùng phiên bản đơn 3');
});
