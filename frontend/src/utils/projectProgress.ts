export interface ProjectProgressTask {
    status?: string | null;
}

export interface ProjectProgressInput {
    status?: string | null;
    tasks?: ProjectProgressTask[] | null;
}

export interface ProjectProgressResult {
    percent: number;
    done: number;
    total: number;
    hasTasks: boolean;
    label: string;
}

/** Tính tiến độ thống nhất cho danh sách dự án, chi tiết dự án và dashboard. */
export function getProjectProgress(project: ProjectProgressInput | null | undefined): ProjectProgressResult {
    const tasks = Array.isArray(project?.tasks) ? project.tasks : [];
    const total = tasks.length;
    const done = tasks.filter((t) => t?.status === 'DONE').length;

    if (project?.status === 'COMPLETED') {
        return {
            percent: 100,
            done,
            total,
            hasTasks: total > 0,
            label: '100%',
        };
    }

    if (total === 0) {
        return {
            percent: 0,
            done: 0,
            total: 0,
            hasTasks: false,
            label: 'Chưa có công việc',
        };
    }

    const percent = Math.round((done * 100) / total);
    return {
        percent,
        done,
        total,
        hasTasks: true,
        label: `${percent}%`,
    };
}
