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
