import test from 'node:test';
import assert from 'node:assert/strict';
import { splitGanttItems } from '../projectGantt.ts';

const dates = { start_date: '2026-01-01', due_date: '2026-01-03' };

test('Giữ việc và mốc đủ ngày trên biểu đồ', () => {
    const milestones = [{ title: 'Mốc', ...dates }];
    const tasks = [{ title: 'Việc', ...dates }];
    assert.deepEqual(splitGanttItems(milestones, tasks), {
        datedMilestones: milestones, datedTasks: tasks, undated: [],
    });
});

test('Chỉ cần ngày bắt đầu hoặc hạn hoàn thành để vẽ', () => {
    const items = [
        { title: 'B', start_date: dates.start_date, due_date: null },
        { title: 'A', due_date: dates.due_date },
    ];
    assert.deepEqual(splitGanttItems(items, items), {
        datedMilestones: items, datedTasks: items, undated: [],
    });
});

test('Việc thiếu cả hai ngày vẫn chưa có lịch dù có ngày tạo', () => {
    const task = { title: 'Việc', start_date: null, due_date: null, created_at: dates.start_date };
    assert.deepEqual(splitGanttItems([], [task]), {
        datedMilestones: [], datedTasks: [], undated: [{ kind: 'task', item: task }],
    });
});

test('Xếp chung mốc và việc chưa có ngày theo tên, giữ việc con có lịch', () => {
    const milestone = { id: 1, title: 'Đóng dự án' };
    const task = { id: 1, title: 'Duyệt', milestone_id: 1 };
    const scheduled = { id: 2, title: 'Soạn', milestone_id: 1, ...dates };
    assert.deepEqual(splitGanttItems([milestone], [task, scheduled]), {
        datedMilestones: [], datedTasks: [scheduled],
        undated: [{ kind: 'task', item: task }, { kind: 'milestone', item: milestone }],
    });
});
