import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOwnerEditOptions,
    buildOwnerFilterOptions,
    extractEmbeddedOwnerName,
    resolveOwnerDisplay,
    type LookupUser,
} from '../chatbotRequestOwner.ts';

const ACTIVE_USERS: LookupUser[] = [
    { id: 1, full_name: 'Nguyen Van A', username: 'nva' },
    { id: 2, full_name: 'Tran Thi B', username: 'ttb' },
];

test('resolveOwnerDisplay: ưu tiên người dùng đang hoạt động từ lookup', () => {
    assert.deepEqual(resolveOwnerDisplay(1, ACTIVE_USERS, true), {
        label: 'Nguyen Van A',
        isInactive: false,
    });
    assert.equal(resolveOwnerDisplay(null, ACTIVE_USERS, true), null);
});

test('resolveOwnerDisplay: hiển thị tên kèm nhãn ngừng hoạt động khi không có trong lookup', () => {
    assert.deepEqual(
        resolveOwnerDisplay(9, ACTIVE_USERS, true, { owner_user_id: 9, owner_name: 'Le Van Cuu' }),
        { label: 'Le Van Cuu (ngừng hoạt động)', isInactive: true },
    );

    assert.deepEqual(
        resolveOwnerDisplay(9, ACTIVE_USERS, true, { owner_user_id: 9 }),
        { label: 'User #9 (ngừng hoạt động)', isInactive: true },
    );

    assert.deepEqual(
        resolveOwnerDisplay(9, [], false, { owner_user_id: 9 }),
        { label: 'User #9', isInactive: false },
    );
});

test('extractEmbeddedOwnerName: hỗ trợ các trường tên đính kèm từ bản ghi', () => {
    assert.equal(extractEmbeddedOwnerName({ owner_user_id: 3, owner_full_name: '  Demo 01  ' }), 'Demo 01');
    assert.equal(extractEmbeddedOwnerName({ owner_user_id: 3, owner_user: { full_name: 'Demo 02' } }), 'Demo 02');
    assert.equal(extractEmbeddedOwnerName({ owner_user_id: 3, owner: { username: 'demo03' } }), 'demo03');
    assert.equal(extractEmbeddedOwnerName({ owner_user_id: 3 }), null);
});

test('buildOwnerEditOptions: thêm option tạm disabled cho người phụ trách đã ngừng hoạt động', () => {
    const opts = buildOwnerEditOptions(
        ACTIVE_USERS,
        { owner_user_id: 9, owner_name: 'Le Van Cuu' },
        true,
    );
    assert.deepEqual(opts, [
        { label: 'Le Van Cuu (ngừng hoạt động)', value: 9, disabled: true },
        { label: 'Nguyen Van A (@nva)', value: 1 },
        { label: 'Tran Thi B (@ttb)', value: 2 },
    ]);

    const activeOpts = buildOwnerEditOptions(ACTIVE_USERS, { owner_user_id: 1 }, true);
    assert.equal(activeOpts.length, 2);
    assert.equal(activeOpts.some((o) => o.disabled), false);
});

test('buildOwnerFilterOptions: bổ sung người phụ trách ngừng hoạt động xuất hiện trong danh sách', () => {
    const opts = buildOwnerFilterOptions(
        ACTIVE_USERS,
        [
            { owner_user_id: 1 },
            { owner_user_id: 9, owner_name: 'Le Van Cuu' },
            { owner_user_id: 10 },
        ],
        true,
    );
    assert.deepEqual(opts, [
        { label: 'Tất cả người phụ trách', value: '' },
        { label: 'Chưa phân công', value: 'unassigned' },
        { label: 'Nguyen Van A', value: '1' },
        { label: 'Tran Thi B', value: '2' },
        { label: 'Le Van Cuu (ngừng hoạt động)', value: '9' },
        { label: 'User #10 (ngừng hoạt động)', value: '10' },
    ]);
});
