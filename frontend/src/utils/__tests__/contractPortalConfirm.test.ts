import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    getPortalSaveConfirmContent,
    getPortalSwitchConfirmContent,
    nextPortalConfirmedOnToggle,
    shouldPromptPortalSave,
} from '../contractPortalConfirm.ts';

test('Hộp xác nhận khi bật công tắc nói đúng quy tắc backend về nháp và phát hành', () => {
    const firstDraft = getPortalSwitchConfirmContent(null);
    assert.ok(!firstDraft.description.includes('kể cả bản nháp'), 'Không được nói khách thấy bản nháp');
    assert.ok(firstDraft.description.includes('Bản nháp không hiển thị'));
    assert.ok(firstDraft.description.includes('Lưu & tạo phiên bản'));

    const publishedOrder = getPortalSwitchConfirmContent({
        contract_html: '<p>Hop dong</p>',
        contract_status: 'OFFICIAL',
        contract_variables: { is_contract_visible: true },
    });
    assert.ok(publishedOrder.description.includes('vẫn đang xem được'));
    assert.ok(publishedOrder.description.includes('Lưu bản nháp'));
    assert.ok(publishedOrder.description.includes('ẩn bản khách đang xem'));
    assert.ok(publishedOrder.description.includes('Lưu & tạo phiên bản'));
});

test('Nội dung xác nhận khi lưu phân biệt rõ Lưu nháp và Phát hành', () => {
    const draftContent = getPortalSaveConfirmContent(false, null);
    const publishContent = getPortalSaveConfirmContent(true, null);

    assert.notEqual(draftContent.title, publishContent.title);
    assert.notEqual(draftContent.description, publishContent.description);
    assert.ok(draftContent.title.includes('khách chưa xem được bản nháp này'));
    assert.ok(!draftContent.title.includes('cho khách xem'));
    assert.equal(draftContent.okText, 'Lưu nháp, giữ bật');
    assert.equal(draftContent.turnOffText, 'Lưu nháp, tắt hiển thị');
    assert.equal(draftContent.cancelText, 'Huỷ');
    assert.ok(publishContent.title.includes('ngay sau khi lưu'));
    assert.equal(publishContent.okText, 'Lưu và cho khách xem');
    assert.equal(publishContent.turnOffText, 'Lưu, chưa cho khách xem');
    assert.equal(publishContent.cancelText, 'Huỷ');

    const draftOnPublished = getPortalSaveConfirmContent(false, {
        contract_html: '<p>Official</p>',
        contract_status: 'OFFICIAL',
        contract_variables: { is_contract_visible: true },
    });
    assert.ok(draftOnPublished.description.includes('ẩn hợp đồng đang hiển thị'));
});

test('Tắt rồi bật lại công tắc trước lần lưu đầu không làm mất lời giải thích lúc lưu', () => {
    let confirmed = nextPortalConfirmedOnToggle();
    assert.equal(confirmed, null);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: confirmed,
        publishNow: false,
        order: null,
    }), true);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: confirmed,
        publishNow: true,
        order: null,
    }), true);
});

test('Cờ đã xác nhận chỉ bỏ qua khi thử lại đúng cùng hành động lưu, khác hành động vẫn hỏi', () => {
    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: 'draft',
        publishNow: false,
        order: null,
    }), false);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: 'draft',
        publishNow: true,
        order: null,
    }), true);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: 'publish',
        publishNow: false,
        order: null,
    }), true);
});

test('Không hỏi lại khi tắt hiển thị hoặc đơn đã có hợp đồng lưu trước đó', () => {
    assert.equal(shouldPromptPortalSave({
        visible: false,
        confirmedAction: null,
        publishNow: true,
        order: null,
    }), false);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: null,
        publishNow: true,
        order: { contract_html: '<p>Saved</p>', contract_status: 'DRAFT' },
    }), false);
});

test('Đơn chỉ có metadata POS hoặc HTML khoảng trắng vẫn hỏi xác nhận lần đầu', () => {
    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: null,
        publishNow: true,
        order: { contract_variables: { client_request_id: 'x' } },
    }), true);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: null,
        publishNow: false,
        order: { contract_variables: { client_request_id: 'x' } },
    }), true);

    assert.equal(shouldPromptPortalSave({
        visible: true,
        confirmedAction: null,
        publishNow: true,
        order: { contract_html: '   \n\t  ', contract_variables: { client_request_id: 'x' } },
    }), true);
});
