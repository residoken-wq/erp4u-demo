interface GanttItem {
    title?: string | null;
    start_date?: string | null;
    due_date?: string | null;
}

export function splitGanttItems<M extends GanttItem, T extends GanttItem>(
    milestones: readonly M[],
    tasks: readonly T[],
) {
    const datedMilestones: M[] = [];
    const datedTasks: T[] = [];
    const undated: ({ kind: 'milestone'; item: M } | { kind: 'task'; item: T })[] = [];

    for (const item of milestones) {
        if (item.start_date || item.due_date) datedMilestones.push(item);
        else undated.push({ kind: 'milestone', item });
    }
    for (const item of tasks) {
        if (item.start_date || item.due_date) datedTasks.push(item);
        else undated.push({ kind: 'task', item });
    }
    undated.sort((a, b) => String(a.item.title ?? '').localeCompare(String(b.item.title ?? ''), 'vi'));
    return { datedMilestones, datedTasks, undated };
}
