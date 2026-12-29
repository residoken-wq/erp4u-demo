import React from 'react';
import { Gantt, Task, ViewMode } from 'gantt-task-react';
import "gantt-task-react/dist/index.css";
import dayjs from 'dayjs';
import api from '../utils/api';
import { message, Tag } from 'antd';
import usePermission from '../hooks/usePermission';
import {
    TASK_VERSION_CONFLICT_MESSAGE,
    getApiErrorMessage,
    getTaskEditAccess,
    isTaskVersionConflict,
    projectStatusColor,
    projectStatusLabel,
    taskStatusColor,
    withTaskVersion,
} from '../utils/projectLabels';
import { splitGanttItems } from '../utils/projectGantt';

interface ProjectGanttProps {
    tasks: any[];
    milestones: any[];
    onUpdate?: () => void;
}

const ProjectGantt: React.FC<ProjectGanttProps> = ({ tasks, milestones, onUpdate }) => {
    // Transform data
    const { canUpdate } = usePermission('PROJECTS');
    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const ganttTasks: Task[] = [];
    const { datedMilestones, datedTasks, undated } = splitGanttItems(milestones, tasks);
    const visibleMilestones = new Set(datedMilestones.map(m => String(m.id)));
    // Group tasks by milestone
    const tasksByMilestone: Record<string, any[]> = {};
    const unassignedTasks: any[] = [];

    datedTasks.forEach(t => {
        if (t.milestone_id && visibleMilestones.has(String(t.milestone_id))) {
            if (!tasksByMilestone[t.milestone_id]) tasksByMilestone[t.milestone_id] = [];
            tasksByMilestone[t.milestone_id].push(t);
        } else {
            unassignedTasks.push(t);
        }
    });

    // 1. Milestones and their tasks
    datedMilestones.forEach(m => {
        const start = m.start_date ? new Date(m.start_date) : dayjs(m.due_date).subtract(1, 'day').toDate();
        const end = m.due_date ? new Date(m.due_date) : dayjs(start).add(1, 'day').toDate();

        ganttTasks.push({
            start,
            end,
            name: m.title,
            id: `m-${m.id}`, // Prefix to avoid collision
            type: 'project',
            progress: m.status === 'COMPLETED' ? 100 : (m.status === 'ACTIVE' ? 50 : 0), // Progress based on Project status
            hideChildren: false,
            isDisabled: !canUpdate,
            styles: { progressColor: '#272F72', progressSelectedColor: '#096dd9' }
        });

        // 2. Tasks under this milestone
        const mTasks = tasksByMilestone[m.id] || [];
        mTasks.forEach(t => {
            const tStart = t.start_date ? new Date(t.start_date) : (t.created_at ? new Date(t.created_at) : new Date());
            const tEnd = t.due_date ? new Date(t.due_date) : dayjs(tStart).add(1, 'hour').toDate();
            const finalEnd = tEnd < tStart ? dayjs(tStart).add(1, 'day').toDate() : tEnd;

            ganttTasks.push({
                start: tStart,
                end: finalEnd,
                name: t.title,
                id: `t-${t.id}`,
                type: 'task',
                project: `m-${m.id}`,
                progress: t.status === 'DONE' ? 100 : (t.status === 'IN_PROGRESS' ? 50 : 0),
                isDisabled: !getTaskEditAccess(t, currentUser.id, canUpdate).canFullEdit,
                styles: { progressColor: '#52c41a', progressSelectedColor: '#389e0d' }
            });
        });
    });

    // 3. Unassigned tasks (No milestone)
    unassignedTasks.forEach(t => {
        const start = t.start_date ? new Date(t.start_date) : (t.created_at ? new Date(t.created_at) : new Date());
        const end = t.due_date ? new Date(t.due_date) : dayjs(start).add(1, 'hour').toDate();
        const finalEnd = end < start ? dayjs(start).add(1, 'day').toDate() : end;

        ganttTasks.push({
            start,
            end: finalEnd,
            name: t.title,
            id: `t-${t.id}`,
            type: 'task',
            progress: t.status === 'DONE' ? 100 : (t.status === 'IN_PROGRESS' ? 50 : 0),
            isDisabled: !getTaskEditAccess(t, currentUser.id, canUpdate).canFullEdit,
            styles: { progressColor: '#52c41a', progressSelectedColor: '#389e0d' }
        });
    });

    const pendingDates = React.useRef(new Set<number>());
    const savedVersions = React.useRef(new Map<number, number>());
    const handleDateChange = async (task: Task) => {
        const isMilestone = task.id.startsWith('m-');
        const id = parseInt(task.id.split('-')[1]);
        if (task.isDisabled || (!isMilestone && pendingDates.current.has(id))) return false;
        if (!isMilestone) pendingDates.current.add(id);
        try {
            const payload = {
                start_date: task.start,
                due_date: task.end
            };

            if (isMilestone) {
                await api.put(`/projects/milestones/${id}`, payload);
            } else {
                const sourceTask = tasks.find(t => Number(t.id) === id);
                const saved = savedVersions.current.get(id);
                const version = saved == null ? sourceTask?.version : Math.max(saved, sourceTask?.version ?? saved);
                const { data } = await api.put(`/tasks/${id}`, withTaskVersion(payload, { version }));
                if (typeof data?.version === 'number') savedVersions.current.set(id, data.version);
            }
            message.success('Đã cập nhật tiến độ');
            if (onUpdate) onUpdate();
            return true;
        } catch (e) {
            if (!isMilestone && isTaskVersionConflict(e)) {
                message.warning(TASK_VERSION_CONFLICT_MESSAGE);
                onUpdate?.();
            } else {
                message.error(getApiErrorMessage(e, 'Không cập nhật được tiến độ'));
            }
            return false;
        } finally {
            if (!isMilestone) pendingDates.current.delete(id);
        }
    };

    return (
        <>
            {ganttTasks.length > 0 ? (
                <div style={{ overflowX: 'auto', paddingBottom: 20 }}>
                    <Gantt
                        tasks={ganttTasks}
                        viewMode={ViewMode.Day}
                        onDateChange={handleDateChange}
                        listCellWidth="155px"
                        columnWidth={60}
                    />
                </div>
            ) : (
                <div style={{ padding: 20, textAlign: 'center' }}>Chưa có mốc hoặc công việc để vẽ tiến độ</div>
            )}
            {undated.length > 0 && (
                <section>
                    <h4>Chưa có ngày ({undated.length})</h4>
                    <ul style={{ listStyle: 'none', padding: 0 }}>
                        {undated.map(({ kind, item }) => (
                            <li key={`${kind}-${item.id}`} style={{ marginBottom: 4, overflowWrap: 'anywhere' }}>
                                {item.title}{' '}
                                <Tag color={kind === 'task' ? taskStatusColor(item.status) : projectStatusColor(item.status)}>
                                    {projectStatusLabel(item.status)}
                                </Tag>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </>
    );
};

export default ProjectGantt;
