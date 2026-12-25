import { deepStrictEqual, strictEqual } from 'node:assert';
import { test } from 'node:test';
import {
    budgetVsActual, canEditTask, dashboardCounts, dueLevel, filterTasks, groupByColumn,
    projectsNeedingAttention, tasksOfOpenProjects, workloadByAssignee,
} from '../taskBoard.ts';

const now = new Date('2026-12-25T08:00:00Z');
const h = (n: number) => new Date(now.getTime() + n * 3600 * 1000).toISOString();

const tasks: any[] = [
    { id: 1, title: 'Việc Demo 01', status: 'TODO', priority: 'HIGH', due_date: h(-5), project_id: 1, assignee_id: 10, assignee: { full_name: 'Nguyễn Demo A' } },
    { id: 2, title: 'Việc Demo 02', status: 'IN_PROGRESS', priority: 'LOW', due_date: h(10), project_id: 1, assignee_id: 11, assignee: { full_name: 'Trần Demo B' } },
    { id: 3, title: 'Báo cáo Demo', status: 'DONE', priority: 'LOW', due_date: h(-50), project_id: 2, assignee_id: 10, assignee: { full_name: 'Nguyễn Demo A' }, updated_at: h(-24) },
    { id: 4, title: 'Việc Demo 04', status: 'REVIEW', due_date: h(100), project_id: 2, assignee_id: null },
    { id: 5, title: 'Việc Demo 05', status: 'WEIRD', project_id: 2, assignee_id: 10, assignee: { full_name: 'Nguyễn Demo A' }, due_date: h(-1) },
];

test('Quá hạn / sắp đến hạn', () => {
    strictEqual(dueLevel(tasks[0], now), 'overdue');
    strictEqual(dueLevel(tasks[1], now), 'soon');
    strictEqual(dueLevel(tasks[2], now), 'none'); // đã xong thì không quá hạn
    strictEqual(dueLevel(tasks[3], now), 'none');
    strictEqual(dueLevel({ id: 9 }, now), 'none');
});

test('Nhóm theo cột, trạng thái lạ rơi vào Cần làm', () => {
    const g = groupByColumn(tasks);
    deepStrictEqual(g.TODO.map(t => t.id), [1, 5]);
    deepStrictEqual(g.IN_PROGRESS.map(t => t.id), [2]);
    deepStrictEqual(g.REVIEW.map(t => t.id), [4]);
    deepStrictEqual(g.DONE.map(t => t.id), [3]);
});

test('Lọc thẻ', () => {
    deepStrictEqual(filterTasks(tasks, { mineUserId: 10 }, now).map(t => t.id), [1, 3, 5]);
    deepStrictEqual(filterTasks(tasks, { projectId: 2 }, now).map(t => t.id), [3, 4, 5]);
    deepStrictEqual(filterTasks(tasks, { priority: 'LOW' }, now).map(t => t.id), [2, 3]);
    deepStrictEqual(filterTasks(tasks, { search: 'báo CÁO' }, now).map(t => t.id), [3]);
    deepStrictEqual(filterTasks(tasks, { overdueOnly: true }, now).map(t => t.id), [1, 5]);
    deepStrictEqual(filterTasks(tasks, { assigneeId: 11, projectId: 1 }, now).map(t => t.id), [2]);
});

test('Quyền kéo thẻ', () => {
    strictEqual(canEditTask({ id: 1, creator_id: 5, assignee_id: 6 }, 7, false), false);
    strictEqual(canEditTask({ id: 1, creator_id: 5, assignee_id: 6 }, 5, false), true);
    strictEqual(canEditTask({ id: 1, creator_id: 5, assignee_id: 6 }, 6, false), true);
    strictEqual(canEditTask({ id: 1, creator_id: 5, assignee_id: 6 }, 7, true), true);
    strictEqual(canEditTask({ id: 1 }, null, false), false);
});

test('Khối lượng theo người', () => {
    const rows = workloadByAssignee(tasks, now);
    deepStrictEqual(rows.map(r => [r.name, r.open, r.overdue]), [
        ['Nguyễn Demo A', 2, 2],
        ['Chưa giao', 1, 0],
        ['Trần Demo B', 1, 0],
    ]);
});

test('Ô số dashboard', () => {
    const projects = [{ status: 'ACTIVE' }, { status: 'PLANNING' }, { status: 'ACTIVE' }];
    deepStrictEqual(dashboardCounts(projects, tasks, now), {
        activeProjects: 2, overdueTasks: 2, dueIn7Days: 2, doneTasks: 1,
    });
});

test('Việc của dự án đã đóng không tính quá hạn; đếm việc ở trạng thái Hoàn thành', () => {
    const projects = [{ id: 1, status: 'ACTIVE' }, { id: 2, status: 'CANCELLED' }];
    const ts: any[] = [
        { id: 1, status: 'TODO', due_date: h(-5), project_id: 1 },
        { id: 2, status: 'TODO', due_date: h(-5), project_id: 2 },
        { id: 3, status: 'DONE', updated_at: h(-1), project_id: 2 },
    ];
    deepStrictEqual(tasksOfOpenProjects(projects, ts).map(t => t.id), [1]);
    deepStrictEqual(dashboardCounts(projects, ts, now), { activeProjects: 1, overdueTasks: 1, dueIn7Days: 0, doneTasks: 1 });
});

test('Dự án cần chú ý', () => {
    const projects: any[] = [
        { id: 1, title: 'Dự án Demo 1', status: 'ACTIVE', tasks: [tasks[0], tasks[2]] },
        { id: 2, title: 'Dự án Demo 2', status: 'ACTIVE', end_date: h(-30), tasks: [tasks[2]] },
        { id: 3, title: 'Dự án Demo 3', status: 'COMPLETED', end_date: h(-30), tasks: [] },
        { id: 4, title: 'Dự án Demo 4', status: 'ACTIVE', end_date: h(300), tasks: [tasks[1]] },
    ];
    deepStrictEqual(projectsNeedingAttention(projects, now), [
        { id: 1, title: 'Dự án Demo 1', progress: 50, overdueTasks: 1, pastEndDate: false },
        { id: 2, title: 'Dự án Demo 2', progress: 100, overdueTasks: 0, pastEndDate: true },
    ]);
});

test('end_date so theo ngày: trong ngày cuối chưa báo trễ', () => {
    const endDay = new Date(2026, 11, 25, 0, 0, 0).toISOString();
    const noon = new Date(2026, 11, 25, 12, 0, 0);
    const nextDay = new Date(2026, 11, 26, 1, 0, 0);
    const pr = [{ id: 1, status: 'ACTIVE', end_date: endDay, tasks: [] }];
    deepStrictEqual(projectsNeedingAttention(pr, noon), []);
    strictEqual(projectsNeedingAttention(pr, nextDay).length, 1);
});

test('Ngân sách vs thực tế: null khi chi phí bị ẩn', () => {
    strictEqual(budgetVsActual([{ id: 1, tasks: [{ id: 1 }, { id: 2 }] }]), null);
    const rows = budgetVsActual([
        { id: 1, title: 'Dự án Demo 1', tasks: [{ estimated_cost: 100, actual_cost: 50 }, { estimated_cost: 20, actual_cost: null }] },
        { id: 2, title: 'Dự án Demo 2', tasks: [{ estimated_cost: 0, actual_cost: 0 }] },
    ]);
    deepStrictEqual(rows, [{ id: 1, title: 'Dự án Demo 1', estimated: 120, actual: 50 }]);
});
