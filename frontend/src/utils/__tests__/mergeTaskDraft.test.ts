import test from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import { mergeTaskDraft } from '../projectLabels.ts';

test('mergeTaskDraft handles remote, local, identical and divergent edits', () => {
    const original = { title: 'A', status: 'TODO', description: 'B', priority: 'LOW' };
    const draft = { title: 'C', status: 'TODO', description: 'D', priority: 'HIGH' };
    const latest = { title: 'E', status: 'DONE', description: 'B', priority: 'HIGH' };
    const result = mergeTaskDraft(original, draft, latest);
    assert.deepEqual(result.merged, { ...draft, status: 'DONE' });
    assert.deepEqual(result.conflicts, ['Tên công việc: E']);
    const next = mergeTaskDraft(latest, result.merged, { ...latest, status: 'REVIEW' });
    assert.deepEqual(next.merged, { ...draft, status: 'REVIEW' });
    assert.deepEqual(next.conflicts, []);
});

test('mergeTaskDraft normalizes empty values, numbers and dates without coercing text', () => {
    const result = mergeTaskDraft(
        { due_date: '2026-01-01T00:00:00Z', estimated_cost: '12.00', description: null, assignee_id: null, title: '01' },
        { due_date: dayjs('2026-01-01T07:00:00+07:00'), estimated_cost: 12, description: '', assignee_id: undefined, title: '1' },
        { due_date: null, estimated_cost: 14, description: 'Mới', assignee_id: 7, title: null },
    );
    assert.deepEqual(result.merged, { due_date: null, estimated_cost: 14, description: 'Mới', assignee_id: 7, title: '1' });
    assert.deepEqual(result.conflicts, ['Tên công việc: (trống)']);
});

test('mergeTaskDraft describes server values with labels, names and dates', () => {
    const original = { status: 'TODO', priority: 'LOW', assignee_id: 1, due_date: null };
    const draft = { status: 'REVIEW', priority: 'HIGH', assignee_id: 2, due_date: dayjs('2026-01-02T00:00:00') };
    const latest = {
        status: 'DONE', priority: 'URGENT', assignee_id: 3, assignee: { full_name: 'Nhân viên Test 03' },
        due_date: new Date(2026, 0, 15).toISOString(),
    };
    assert.deepEqual(mergeTaskDraft(original, draft, latest).conflicts, [
        'Trạng thái: Hoàn thành', 'Mức độ ưu tiên: Khẩn', 'Người phụ trách: Nhân viên Test 03', 'Hạn hoàn thành: 15/01/2026',
    ]);
});
