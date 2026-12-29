import dayjs from 'dayjs';

export type ProjectAttentionFilter = 'ALL' | 'OVERDUE' | 'DUE_SOON';

export type ProjectAttentionKind = 'overdue' | 'dueSoon' | null;

const CLOSED_PROJECT_STATUSES = new Set(['COMPLETED', 'CANCELLED', 'ARCHIVED']);

/**
 * Phân loại trạng thái hạn của dự án từ end_date và status:
 * - 'overdue': end_date < hôm nay và trạng thái chưa đóng (COMPLETED/CANCELLED/ARCHIVED)
 * - 'dueSoon': end_date từ hôm nay đến 7 ngày tới và chưa đóng
 * - null: không có end_date, ngày không hợp lệ, đã đóng, hoặc còn hơn 7 ngày
 */
export function getProjectAttentionKind(
    project: { end_date?: string | Date | null; status?: string | null },
    now: Date | dayjs.Dayjs = new Date(),
): ProjectAttentionKind {
    if (!project.end_date || CLOSED_PROJECT_STATUSES.has(String(project.status || ''))) {
        return null;
    }
    const endDay = dayjs(project.end_date).startOf('day');
    if (!endDay.isValid()) return null;
    const todayStart = dayjs(now).startOf('day');
    if (endDay.isBefore(todayStart, 'day')) {
        return 'overdue';
    }
    if (!endDay.isAfter(todayStart.add(7, 'day'), 'day')) {
        return 'dueSoon';
    }
    return null;
}

export interface ProjectAttentionCounts {
    all: number;
    overdue: number;
    dueSoon: number;
}

export function countProjectAttention(
    projects: Array<{ end_date?: string | Date | null; status?: string | null }>,
    now: Date | dayjs.Dayjs = new Date(),
): ProjectAttentionCounts {
    let overdue = 0;
    let dueSoon = 0;
    for (const p of projects) {
        const kind = getProjectAttentionKind(p, now);
        if (kind === 'overdue') overdue += 1;
        else if (kind === 'dueSoon') dueSoon += 1;
    }
    return {
        all: projects.length,
        overdue,
        dueSoon,
    };
}

export interface ProjectListFilterParams {
    searchText: string;
    filterType: string;
    filterStatus: string;
    attentionFilter: ProjectAttentionFilter;
    now?: Date | dayjs.Dayjs;
}

export function filterProjectList<T extends {
    title?: string | null;
    manager?: { full_name?: string | null } | null;
    project_type?: string | null;
    status?: string | null;
    end_date?: string | Date | null;
}>(projects: T[], params: ProjectListFilterParams): T[] {
    const q = params.searchText.trim().toLowerCase();
    const now = params.now ?? new Date();
    return projects.filter((p) => {
        const matchSearch = !q ||
            String(p.title || '').toLowerCase().includes(q) ||
            String(p.manager?.full_name || '').toLowerCase().includes(q);
        const matchStatus = params.filterStatus === 'ALL' || p.status === params.filterStatus;
        const matchType = params.filterType === 'ALL' || p.project_type === params.filterType;
        if (!matchSearch || !matchStatus || !matchType) return false;
        if (params.attentionFilter === 'OVERDUE') {
            return getProjectAttentionKind(p, now) === 'overdue';
        }
        if (params.attentionFilter === 'DUE_SOON') {
            return getProjectAttentionKind(p, now) === 'dueSoon';
        }
        return true;
    });
}

const ATTENTION_PARAM: Record<Exclude<ProjectAttentionFilter, 'ALL'>, string> = {
    OVERDUE: 'overdue',
    DUE_SOON: 'due_soon',
};

/** Đọc `?attention=overdue|due_soon`; giá trị lạ hoặc thiếu → 'ALL'. */
export function parseAttentionParam(raw: string | null | undefined): ProjectAttentionFilter {
    if (raw === ATTENTION_PARAM.OVERDUE) return 'OVERDUE';
    if (raw === ATTENTION_PARAM.DUE_SOON) return 'DUE_SOON';
    return 'ALL';
}

/** Ghi lựa chọn vào bản sao tham số URL, giữ nguyên các tham số khác. */
export function withAttentionParam(current: URLSearchParams, filter: ProjectAttentionFilter): URLSearchParams {
    const next = new URLSearchParams(current);
    if (filter === 'ALL') next.delete('attention');
    else next.set('attention', ATTENTION_PARAM[filter]);
    return next;
}
