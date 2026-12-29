const statusLabels = new Map([
    ['PLANNING', 'Lập kế hoạch'],
    ['ACTIVE', 'Đang chạy'],
    ['COMPLETED', 'Hoàn thành'],
    ['ARCHIVED', 'Đã lưu trữ'],
    ['ON_HOLD', 'Tạm dừng'],
    ['CANCELLED', 'Đã huỷ'],
    ['TODO', 'Cần làm'],
    ['IN_PROGRESS', 'Đang làm'],
    ['REVIEW', 'Chờ duyệt'],
    ['DONE', 'Hoàn thành'],
]);

const priorityLabels = new Map([
    ['LOW', 'Thấp'],
    ['MEDIUM', 'Trung bình'],
    ['HIGH', 'Cao'],
    ['URGENT', 'Khẩn'],
]);

export const PROJECT_STATUS_COLORS: Record<string, string> = {
    PLANNING: 'default',
    ACTIVE: 'green',
    COMPLETED: 'blue',
    ARCHIVED: 'purple',
    ON_HOLD: 'orange',
    CANCELLED: 'red',
};

export const TASK_STATUS_COLORS: Record<string, string> = {
    TODO: 'default',
    IN_PROGRESS: 'blue',
    REVIEW: 'orange',
    DONE: 'green',
};

export function projectStatusLabel(code: string): string {
    return statusLabels.get(code) ?? code;
}

export function projectPriorityLabel(code: string): string {
    return priorityLabels.get(code) ?? code;
}

export function projectStatusColor(code: string): string {
    return PROJECT_STATUS_COLORS[code] ?? 'default';
}

export function taskStatusColor(code: string): string {
    return TASK_STATUS_COLORS[code] ?? 'default';
}

export function formatProjectCost(value: number | string | null | undefined): string {
    if (value === null || value === undefined || value === '') return '-';
    const num = Number(value);
    if (!Number.isFinite(num) || num === 0) return '-';
    return `${num.toLocaleString('vi-VN')}đ`;
}

export function getApiErrorMessage(err: any, fallback: string): string {
    const msg = err?.response?.data?.message;
    if (Array.isArray(msg)) {
        const joined = msg.filter(Boolean).join(', ');
        if (joined) return joined;
    } else if (typeof msg === 'string' && msg.trim()) {
        return msg;
    }
    return fallback;
}

export function isTaskOverdue(
    dueDate: string | Date | null | undefined,
    status?: string,
    nowMs: number = Date.now(),
): boolean {
    if (!dueDate || status === 'DONE') return false;
    const ts = dueDate instanceof Date ? dueDate.getTime() : Date.parse(String(dueDate));
    if (!Number.isFinite(ts)) return false;
    return nowMs > ts;
}

export function taskProjectLinks(values: { project_id?: number | null, milestone_id?: number | null }) {
    return {
        project_id: values.project_id ?? null,
        milestone_id: values.project_id ? values.milestone_id ?? null : null,
    };
}

export interface TaskEditAccess {
    canFullEdit: boolean;
    isAssignee: boolean;
    canChangeStatus: boolean;
    isLimitedAssigneeEdit: boolean;
}

export function getTaskEditAccess(
    task: { creator_id?: number | null; assignee_id?: number | null } | null | undefined,
    currentUserId: number | string | null | undefined,
    canUpdateProject: boolean,
): TaskEditAccess {
    const uid = Number(currentUserId);
    const validUser = Number.isFinite(uid) && uid > 0;
    const isCreator = Boolean(validUser && task && Number(task.creator_id) === uid);
    const isAssignee = Boolean(validUser && task && Number(task.assignee_id) === uid);
    const canFullEdit = Boolean(canUpdateProject || isCreator);
    const canChangeStatus = Boolean(canFullEdit || isAssignee);
    const isLimitedAssigneeEdit = Boolean(task && !canFullEdit && isAssignee);
    return { canFullEdit, isAssignee, canChangeStatus, isLimitedAssigneeEdit };
}

export const TASK_VERSION_CONFLICT_MESSAGE =
    'Việc này vừa được người khác sửa. Tải lại để xem bản mới nhất.';

const taskFieldLabels: Record<string, string> = {
    title: 'Tên công việc', description: 'Mô tả', status: 'Trạng thái', priority: 'Mức độ ưu tiên',
    project_id: 'Dự án', milestone_id: 'Mốc', assignee_id: 'Người phụ trách',
    start_date: 'Ngày bắt đầu', due_date: 'Hạn hoàn thành',
    estimated_cost: 'Chi phí dự toán', actual_cost: 'Chi phí thực tế', cost_note: 'Ghi chú chi phí',
};

function comparableTaskValue(field: string, value: any) {
    if (value == null || value === '') return null;
    if (field.endsWith('_date')) {
        const time = new Date(value.valueOf()).getTime();
        if (Number.isFinite(time)) return time;
    }
    if ((field.endsWith('_id') || field.endsWith('_cost')) && Number.isFinite(Number(value))) {
        return Number(value);
    }
    return value;
}

/** Giá trị trên máy chủ theo cách người dùng đọc được: nhãn trạng thái, tên người/dự án, ngày DD/MM/YYYY. */
function displayTaskValue(field: string, task: Record<string, any>): string {
    const value = task[field];
    switch (field) {
        case 'status': return projectStatusLabel(value);
        case 'priority': return projectPriorityLabel(value);
        case 'assignee_id': return task.assignee?.full_name || task.assignee?.username || `#${value}`;
        case 'project_id': return task.project?.title || `#${value}`;
        case 'milestone_id': return task.milestone?.title || `#${value}`;
        case 'estimated_cost':
        case 'actual_cost': return formatProjectCost(value);
    }
    if (field.endsWith('_date')) {
        const date = new Date(value);
        return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
    }
    return String(value);
}

export function mergeTaskDraft(original: Record<string, any>, draft: Record<string, any>, latest: Record<string, any>) {
    const merged: Record<string, any> = {};
    const conflicts: string[] = [];
    // Only merge registered form fields. Metadata such as version comes from latest.
    for (const [field, label] of Object.entries(taskFieldLabels)) {
        if (!Object.prototype.hasOwnProperty.call(draft, field)) continue;
        const before = comparableTaskValue(field, original[field]);
        const local = comparableTaskValue(field, draft[field]);
        const remote = comparableTaskValue(field, latest[field]);
        merged[field] = local === before ? latest[field] : draft[field];
        if (local !== before && remote !== before && local !== remote) {
            conflicts.push(label + ': ' + (remote === null ? '(trống)' : displayTaskValue(field, latest)));
        }
    }
    return { merged, conflicts };
}

export function withTaskVersion<T extends Record<string, any>>(
    payload: T,
    task?: { version?: number | null } | null,
): T & { version?: number } {
    if (typeof task?.version === 'number' && Number.isFinite(task.version)) {
        return { ...payload, version: task.version };
    }
    return payload;
}

export function isTaskVersionConflict(err: any): boolean {
    return err?.response?.status === 409 && err.response.data?.message === TASK_VERSION_CONFLICT_MESSAGE;
}
