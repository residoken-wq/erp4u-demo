import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    countProjectAttention,
    filterProjectList,
    getProjectAttentionKind,
    parseAttentionParam,
    withAttentionParam,
} from '../projectListFilters.ts';

const now = new Date('2026-12-26T10:00:00+07:00');

const projects = [
    { id: 1, title: 'Dự án Demo Trễ hạn', status: 'ACTIVE', project_type: 'GENERAL', end_date: '2026-12-25T10:00:00+07:00', manager: { full_name: 'Nguyễn Demo A' } },
    { id: 2, title: 'Dự án Demo Hôm nay', status: 'PLANNING', project_type: 'SO_PROJECT', end_date: '2026-12-26T10:00:00+07:00', manager: { full_name: 'Trần Demo B' } },
    { id: 3, title: 'Dự án Demo Trong 7 ngày', status: 'ON_HOLD', project_type: 'GENERAL', end_date: '2027-01-02T10:00:00+07:00', manager: null },
    { id: 4, title: 'Dự án Demo Còn xa', status: 'ACTIVE', project_type: 'GENERAL', end_date: '2027-01-03T10:00:00+07:00', manager: null },
    { id: 5, title: 'Dự án Demo Không có hạn', status: 'ACTIVE', project_type: 'GENERAL', end_date: null, manager: null },
    { id: 6, title: 'Dự án Demo Đã hoàn thành', status: 'COMPLETED', project_type: 'GENERAL', end_date: '2026-12-20T10:00:00+07:00', manager: null },
    { id: 7, title: 'Dự án Demo Đã huỷ', status: 'CANCELLED', project_type: 'GENERAL', end_date: '2026-12-27T10:00:00+07:00', manager: null },
    { id: 8, title: 'Dự án Demo Đã lưu trữ', status: 'ARCHIVED', project_type: 'GENERAL', end_date: '2026-12-20T10:00:00+07:00', manager: null },
];

test('getProjectAttentionKind phân loại đúng trễ hạn, sắp đến hạn, không có hạn và đã đóng', () => {
    assert.equal(getProjectAttentionKind(projects[0], now), 'overdue');
    assert.equal(getProjectAttentionKind(projects[1], now), 'dueSoon');
    assert.equal(getProjectAttentionKind(projects[2], now), 'dueSoon');
    assert.equal(getProjectAttentionKind(projects[3], now), null);
    assert.equal(getProjectAttentionKind(projects[4], now), null);
    assert.equal(getProjectAttentionKind(projects[5], now), null);
    assert.equal(getProjectAttentionKind(projects[6], now), null);
    assert.equal(getProjectAttentionKind(projects[7], now), null);
});

test('countProjectAttention đếm từ dữ liệu đã tải', () => {
    assert.deepEqual(countProjectAttention(projects, now), {
        all: 8,
        overdue: 1,
        dueSoon: 2,
    });
});

test('filterProjectList kết hợp tìm kiếm, loại, trạng thái và lối tắt hạn', () => {
    assert.deepEqual(
        filterProjectList(projects, {
            searchText: '  trễ hạn ',
            filterType: 'ALL',
            filterStatus: 'ALL',
            attentionFilter: 'ALL',
            now,
        }).map((p) => p.id),
        [1],
    );

    assert.deepEqual(
        filterProjectList(projects, {
            searchText: '',
            filterType: 'ALL',
            filterStatus: 'ALL',
            attentionFilter: 'OVERDUE',
            now,
        }).map((p) => p.id),
        [1],
    );

    assert.deepEqual(
        filterProjectList(projects, {
            searchText: '',
            filterType: 'ALL',
            filterStatus: 'ALL',
            attentionFilter: 'DUE_SOON',
            now,
        }).map((p) => p.id),
        [2, 3],
    );

    assert.deepEqual(
        filterProjectList(projects, {
            searchText: '',
            filterType: 'SO_PROJECT',
            filterStatus: 'ALL',
            attentionFilter: 'DUE_SOON',
            now,
        }).map((p) => p.id),
        [2],
    );
});

test('getProjectAttentionKind chuyển từ sắp đến hạn sang trễ hạn khi qua nửa đêm địa phương', () => {
    const project = {
        status: 'ACTIVE',
        end_date: new Date(2026, 11, 26, 23, 59, 0, 0).toISOString(),
    };
    const beforeMidnight = new Date(2026, 11, 26, 23, 59, 59, 999);
    const atMidnight = new Date(2026, 11, 27, 0, 0, 0, 0);

    assert.equal(getProjectAttentionKind(project, beforeMidnight), 'dueSoon');
    assert.equal(getProjectAttentionKind(project, atMidnight), 'overdue');
});

test('parseAttentionParam: giá trị hợp lệ, lạ và thiếu', () => {
    assert.equal(parseAttentionParam('overdue'), 'OVERDUE');
    assert.equal(parseAttentionParam('due_soon'), 'DUE_SOON');
    assert.equal(parseAttentionParam('OVERDUE'), 'ALL');
    assert.equal(parseAttentionParam('xyz'), 'ALL');
    assert.equal(parseAttentionParam(null), 'ALL');
});

test('withAttentionParam: giữ tham số khác, ALL thì xoá khoá', () => {
    const base = new URLSearchParams('view=grid&attention=overdue');
    assert.equal(withAttentionParam(base, 'DUE_SOON').toString(), 'view=grid&attention=due_soon');
    assert.equal(withAttentionParam(base, 'ALL').toString(), 'view=grid');
    assert.equal(base.toString(), 'view=grid&attention=overdue');
});
