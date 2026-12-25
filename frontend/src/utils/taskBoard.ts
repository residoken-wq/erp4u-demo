import dayjs from 'dayjs';

export type BoardStatus = 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE';

export const BOARD_STATUSES: BoardStatus[] = ['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'];

export const BOARD_COLUMN_LABELS: Record<BoardStatus, string> = {
    TODO: 'Cần làm',
    IN_PROGRESS: 'Đang làm',
    REVIEW: 'Chờ duyệt',
    DONE: 'Hoàn thành',
};

export interface BoardTask {
    id: number;
    title?: string;
    status?: string;
    priority?: string;
    due_date?: string | Date | null;
    project_id?: number | null;
    assignee_id?: number | null;
    creator_id?: number | null;
    assignee?: { id?: number; full_name?: string } | null;
    estimated_cost?: number | null;
    actual_cost?: number | null;
    [key: string]: unknown;
}

export interface BoardFilters {
    mineUserId?: number | null;
    projectId?: number | null;
    assigneeId?: number | null;
    priority?: string | null;
    search?: string;
    overdueOnly?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export function isDone(task: BoardTask): boolean {
    return task.status === 'DONE';
}

export function isOverdue(task: BoardTask, now: Date = new Date()): boolean {
    if (!task.due_date || isDone(task)) return false;
    const due = new Date(task.due_date).getTime();
    return !Number.isNaN(due) && due < now.getTime();
}

/** Còn hạn nhưng đến hạn trong vòng `hours` giờ tới (mặc định 24h). */
export function isDueSoon(task: BoardTask, now: Date = new Date(), hours = 24): boolean {
    if (!task.due_date || isDone(task)) return false;
    const due = new Date(task.due_date).getTime();
    if (Number.isNaN(due)) return false;
    return due >= now.getTime() && due - now.getTime() <= hours * 3600 * 1000;
}

export function dueLevel(task: BoardTask, now: Date = new Date()): 'overdue' | 'soon' | 'none' {
    if (isOverdue(task, now)) return 'overdue';
    if (isDueSoon(task, now)) return 'soon';
    return 'none';
}

/** Đến hạn trong `days` ngày tới (tính cả hôm nay), chưa xong, chưa quá hạn. */
export function isDueWithinDays(task: BoardTask, days: number, now: Date = new Date()): boolean {
    if (!task.due_date || isDone(task)) return false;
    const due = new Date(task.due_date).getTime();
    if (Number.isNaN(due)) return false;
    return due >= now.getTime() && due - now.getTime() <= days * DAY_MS;
}

export function filterTasks(tasks: BoardTask[], f: BoardFilters, now: Date = new Date()): BoardTask[] {
    const q = (f.search || '').trim().toLowerCase();
    return tasks.filter(t => {
        if (f.mineUserId != null && Number(t.assignee_id) !== Number(f.mineUserId)) return false;
        if (f.projectId != null && Number(t.project_id) !== Number(f.projectId)) return false;
        if (f.assigneeId != null && Number(t.assignee_id) !== Number(f.assigneeId)) return false;
        if (f.priority && t.priority !== f.priority) return false;
        if (q && !String(t.title || '').toLowerCase().includes(q)) return false;
        if (f.overdueOnly && !isOverdue(t, now)) return false;
        return true;
    });
}

export function groupByColumn(tasks: BoardTask[]): Record<BoardStatus, BoardTask[]> {
    const out: Record<BoardStatus, BoardTask[]> = { TODO: [], IN_PROGRESS: [], REVIEW: [], DONE: [] };
    for (const t of tasks) {
        const s = (BOARD_STATUSES as string[]).includes(t.status || '') ? (t.status as BoardStatus) : 'TODO';
        out[s].push(t);
    }
    return out;
}

/** Người dùng được phép sửa/kéo thẻ: người tạo, người được giao, hoặc có quyền cập nhật. */
export function canEditTask(task: BoardTask, userId: number | null | undefined, canUpdate: boolean): boolean {
    if (canUpdate) return true;
    if (userId == null) return false;
    return Number(task.creator_id) === Number(userId) || Number(task.assignee_id) === Number(userId);
}

export function initials(name?: string | null): string {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/);
    if (parts.length > 1) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    return name.substring(0, 2).toUpperCase();
}

export interface WorkloadRow {
    key: string;
    name: string;
    open: number;
    overdue: number;
}

/** Số việc mở (chưa DONE) theo người được giao; tách số quá hạn. Sắp xếp giảm dần. */
export function workloadByAssignee(tasks: BoardTask[], now: Date = new Date()): WorkloadRow[] {
    const map = new Map<string, WorkloadRow>();
    for (const t of tasks) {
        if (isDone(t)) continue;
        const key = t.assignee_id != null ? String(t.assignee_id) : 'none';
        const name = t.assignee?.full_name || (t.assignee_id != null ? `Người dùng #${t.assignee_id}` : 'Chưa giao');
        const row = map.get(key) || { key, name, open: 0, overdue: 0 };
        row.open += 1;
        if (isOverdue(t, now)) row.overdue += 1;
        map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.open - a.open || a.name.localeCompare(b.name));
}

export interface DashboardCounts {
    activeProjects: number;
    overdueTasks: number;
    dueIn7Days: number;
    /** Số việc đang ở trạng thái Hoàn thành (Task không có completed_at nên không tính theo thời điểm). */
    doneTasks: number;
}

const CLOSED_PROJECT_STATUSES = ['COMPLETED', 'ARCHIVED', 'CANCELLED'];

/** Bỏ việc thuộc dự án đã đóng (CANCELLED/ARCHIVED/COMPLETED) — thống nhất với "dự án cần chú ý". */
export function tasksOfOpenProjects(projects: any[], tasks: any[]): any[] {
    const closed = new Set(projects.filter(p => CLOSED_PROJECT_STATUSES.includes(p.status)).map(p => Number(p.id)));
    return tasks.filter(t => t.project_id == null || !closed.has(Number(t.project_id)));
}

export function dashboardCounts(projects: any[], tasks: any[], now: Date = new Date()): DashboardCounts {
    const live = tasksOfOpenProjects(projects, tasks);
    return {
        activeProjects: projects.filter(p => p.status === 'ACTIVE').length,
        overdueTasks: live.filter(t => isOverdue(t, now)).length,
        dueIn7Days: live.filter(t => isDueWithinDays(t, 7, now)).length,
        doneTasks: tasks.filter(t => isDone(t)).length,
    };
}

export function projectProgress(project: { tasks?: BoardTask[] }): number {
    const list = project.tasks || [];
    if (!list.length) return 0;
    return Math.round((list.filter(isDone).length / list.length) * 100);
}

export interface AttentionRow {
    id: number;
    title: string;
    progress: number;
    overdueTasks: number;
    pastEndDate: boolean;
}

/** Dự án có việc quá hạn hoặc quá end_date mà chưa COMPLETED (bỏ qua dự án đã đóng). */
export function projectsNeedingAttention(projects: any[], now: Date = new Date()): AttentionRow[] {
    const rows: AttentionRow[] = [];
    for (const p of projects) {
        if (['COMPLETED', 'ARCHIVED', 'CANCELLED'].includes(p.status)) continue;
        const overdueTasks = (p.tasks || []).filter((t: BoardTask) => isOverdue(t, now)).length;
        const end = p.end_date ? dayjs(p.end_date).endOf('day').valueOf() : NaN;
        const pastEndDate = !Number.isNaN(end) && end < now.getTime();
        if (overdueTasks > 0 || pastEndDate) {
            rows.push({ id: p.id, title: p.title || p.name || `#${p.id}`, progress: projectProgress(p), overdueTasks, pastEndDate });
        }
    }
    return rows.sort((a, b) => b.overdueTasks - a.overdueTasks || a.progress - b.progress);
}

export interface BudgetRow {
    id: number;
    title: string;
    estimated: number;
    actual: number;
}

/** Ngân sách (tổng dự toán việc) so với thực tế. Trả null nếu không có dữ liệu chi phí (bị ẩn) — không hiện 0. */
export function budgetVsActual(projects: any[]): BudgetRow[] | null {
    const rows: BudgetRow[] = [];
    let seen = false;
    for (const p of projects) {
        let est = 0;
        let act = 0;
        for (const t of p.tasks || []) {
            if (t.estimated_cost != null || t.actual_cost != null) seen = true;
            est += Number(t.estimated_cost) || 0;
            act += Number(t.actual_cost) || 0;
        }
        if (est > 0 || act > 0) rows.push({ id: p.id, title: p.title || p.name || `#${p.id}`, estimated: est, actual: act });
    }
    if (!seen) return null;
    return rows.sort((a, b) => b.actual - a.actual);
}
