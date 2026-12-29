import { projectStatusLabel, taskStatusColor } from './projectLabels.ts';

export type ProjectTaskViewMode = 'list' | 'kanban';
export type ProjectTaskGroupBy = 'none' | 'status' | 'assignee';
export type ProjectTaskStatusFilter = 'TODO' | 'IN_PROGRESS' | 'REVIEW' | 'DONE';
export type ProjectTaskAssigneeFilter = number | 'none' | undefined;
export type ProjectTaskSortField = 'title' | 'due';
export type ProjectTaskSortOrder = 'ascend' | 'descend';

export interface ProjectTaskFilterState {
    q: string;
    status?: ProjectTaskStatusFilter;
    assignee?: ProjectTaskAssigneeFilter;
    view: ProjectTaskViewMode;
    group: ProjectTaskGroupBy;
    sortField?: ProjectTaskSortField;
    sortOrder?: ProjectTaskSortOrder;
}

export interface ProjectTaskGroup<T = any> {
    key: string;
    label: string;
    color?: string;
    isUnassigned?: boolean;
    tasks: T[];
}

export const PROJECT_TASK_STATUS_ORDER: readonly ProjectTaskStatusFilter[] = [
    'TODO',
    'IN_PROGRESS',
    'REVIEW',
    'DONE',
];

const VALID_STATUSES = new Set<string>(PROJECT_TASK_STATUS_ORDER);
const VALID_GROUPS = new Set<string>(['none', 'status', 'assignee']);
const VALID_SORT_FIELDS = new Set<string>(['title', 'due']);
const TASK_URL_PARAM_KEYS = ['q', 'status', 'assignee', 'view', 'group', 'sort'] as const;

function parseSortParam(raw: string | null): {
    sortField?: ProjectTaskSortField;
    sortOrder?: ProjectTaskSortOrder;
} {
    if (!raw) return {};
    const parts = raw.split(':');
    if (parts.length !== 2) return {};
    const [field, dir] = parts;
    if (!VALID_SORT_FIELDS.has(field)) return {};
    if (dir !== 'asc' && dir !== 'desc') return {};
    return {
        sortField: field as ProjectTaskSortField,
        sortOrder: dir === 'asc' ? 'ascend' : 'descend',
    };
}

function getDueTimeMs(dueDate: string | Date | null | undefined): number | null {
    if (!dueDate) return null;
    const ts = dueDate instanceof Date ? dueDate.getTime() : Date.parse(String(dueDate));
    return Number.isFinite(ts) ? ts : null;
}

export function getTaskAssigneeId(task: { assignee_id?: number | null; assignee?: { id?: number | null } | null }): number | null {
    const raw = task.assignee_id ?? task.assignee?.id ?? null;
    return raw == null ? null : Number(raw);
}

export function hasProjectTaskUrlParams(searchParams: URLSearchParams): boolean {
    return TASK_URL_PARAM_KEYS.some((key) => searchParams.has(key));
}

export function parseProjectTaskFilters(
    searchParams: URLSearchParams,
    storedViewMode?: string | null,
): ProjectTaskFilterState {
    const rawQ = searchParams.get('q') ?? '';
    const rawStatus = searchParams.get('status');
    const status = rawStatus && VALID_STATUSES.has(rawStatus)
        ? (rawStatus as ProjectTaskStatusFilter)
        : undefined;

    const rawAssignee = searchParams.get('assignee');
    let assignee: ProjectTaskAssigneeFilter;
    if (rawAssignee === 'none') {
        assignee = 'none';
    } else if (rawAssignee) {
        const parsedId = Number(rawAssignee);
        if (Number.isInteger(parsedId) && parsedId > 0) {
            assignee = parsedId;
        }
    }

    const rawView = searchParams.get('view');
    const view: ProjectTaskViewMode =
        rawView === 'kanban' || rawView === 'list'
            ? rawView
            : (storedViewMode === 'kanban' ? 'kanban' : 'list');

    const rawGroup = searchParams.get('group');
    const group: ProjectTaskGroupBy =
        rawGroup && VALID_GROUPS.has(rawGroup)
            ? (rawGroup as ProjectTaskGroupBy)
            : 'none';

    const { sortField, sortOrder } = parseSortParam(searchParams.get('sort'));

    return {
        q: rawQ,
        status,
        assignee,
        view,
        group,
        sortField,
        sortOrder,
    };
}

export function applyProjectTaskFiltersToSearchParams(
    current: URLSearchParams,
    state: ProjectTaskFilterState,
): URLSearchParams {
    const next = new URLSearchParams(current);

    if (state.q && state.q.trim().length > 0) {
        next.set('q', state.q);
    } else {
        next.delete('q');
    }

    if (state.status) {
        next.set('status', state.status);
    } else {
        next.delete('status');
    }

    if (state.assignee !== undefined) {
        next.set('assignee', String(state.assignee));
    } else {
        next.delete('assignee');
    }

    next.set('view', state.view);

    if (state.group && state.group !== 'none') {
        next.set('group', state.group);
    } else {
        next.delete('group');
    }

    if (state.sortField && state.sortOrder) {
        next.set('sort', `${state.sortField}:${state.sortOrder === 'ascend' ? 'asc' : 'desc'}`);
    } else {
        next.delete('sort');
    }

    return next;
}

export function clearProjectTaskFilterSearchParams(current: URLSearchParams): URLSearchParams {
    const next = new URLSearchParams(current);
    for (const key of TASK_URL_PARAM_KEYS) {
        next.delete(key);
    }
    return next;
}

export function filterProjectTasks<T extends {
    title?: string | null;
    status?: string | null;
    assignee_id?: number | null;
    assignee?: { id?: number | null } | null;
}>(
    tasks: T[],
    filters: { q: string; status?: string; assignee?: ProjectTaskAssigneeFilter },
): T[] {
    const query = filters.q.trim().toLowerCase();
    return tasks.filter((t) => {
        if (query && !String(t.title || '').toLowerCase().includes(query)) return false;
        if (filters.status && t.status !== filters.status) return false;
        if (filters.assignee !== undefined) {
            const aid = getTaskAssigneeId(t);
            if (filters.assignee === 'none') {
                if (aid != null) return false;
            } else if (aid !== filters.assignee) {
                return false;
            }
        }
        return true;
    });
}

export function sortProjectTasks<T extends {
    title?: string | null;
    due_date?: string | Date | null;
}>(
    tasks: T[],
    sortField?: ProjectTaskSortField,
    sortOrder?: ProjectTaskSortOrder,
): T[] {
    if (!sortField || !sortOrder) return tasks;
    const dir = sortOrder === 'ascend' ? 1 : -1;
    return [...tasks].sort((a, b) => {
        if (sortField === 'title') {
            return dir * String(a.title || '').localeCompare(String(b.title || ''), 'vi');
        }
        const aMs = getDueTimeMs(a.due_date);
        const bMs = getDueTimeMs(b.due_date);
        if (aMs === null && bMs === null) return 0;
        if (aMs === null) return 1;
        if (bMs === null) return -1;
        return dir * (aMs - bMs);
    });
}

export function groupProjectTasks<T extends {
    status?: string | null;
    assignee_id?: number | null;
    assignee?: { id?: number | null; full_name?: string | null } | null;
}>(
    tasks: T[],
    groupBy: ProjectTaskGroupBy,
): ProjectTaskGroup<T>[] {
    if (groupBy === 'none') {
        return [{ key: 'all', label: '', tasks }];
    }

    if (groupBy === 'status') {
        const buckets = new Map<string, T[]>();
        for (const task of tasks) {
            const status = String(task.status || 'TODO');
            const list = buckets.get(status);
            if (list) list.push(task);
            else buckets.set(status, [task]);
        }
        const orderedKeys = [
            ...PROJECT_TASK_STATUS_ORDER.filter((st) => buckets.has(st)),
            ...Array.from(buckets.keys()).filter((st) => !VALID_STATUSES.has(st)),
        ];
        return orderedKeys.map((status) => ({
            key: status,
            label: projectStatusLabel(status),
            color: taskStatusColor(status),
            tasks: buckets.get(status) || [],
        }));
    }

    const assignedBuckets = new Map<number, { label: string; tasks: T[] }>();
    const unassignedTasks: T[] = [];

    for (const task of tasks) {
        const aid = getTaskAssigneeId(task);
        if (aid == null) {
            unassignedTasks.push(task);
            continue;
        }
        const existing = assignedBuckets.get(aid);
        const label = String(task.assignee?.full_name || `#${aid}`);
        if (existing) {
            existing.tasks.push(task);
        } else {
            assignedBuckets.set(aid, { label, tasks: [task] });
        }
    }

    const groups: ProjectTaskGroup<T>[] = Array.from(assignedBuckets.entries())
        .sort((a, b) => a[1].label.localeCompare(b[1].label, 'vi'))
        .map(([aid, entry]) => ({
            key: String(aid),
            label: entry.label,
            isUnassigned: false,
            tasks: entry.tasks,
        }));

    if (unassignedTasks.length > 0) {
        groups.push({
            key: 'unassigned',
            label: 'Chưa giao',
            isUnassigned: true,
            tasks: unassignedTasks,
        });
    }

    return groups;
}
