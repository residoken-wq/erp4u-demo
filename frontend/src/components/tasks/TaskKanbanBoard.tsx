import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Button, Badge, Checkbox, Empty, Input, Segmented, Select, Space, Tag, Tooltip, Typography, message } from 'antd';
import { ClockCircleOutlined, LoadingOutlined, FlagOutlined, SearchOutlined } from '@ant-design/icons';
import { DndContext, DragEndEvent, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import dayjs from 'dayjs';
import api from '../../utils/api';
import {
    TASK_VERSION_CONFLICT_MESSAGE,
    getApiErrorMessage,
    isTaskVersionConflict,
    projectPriorityLabel,
    withTaskVersion,
} from '../../utils/projectLabels';
import {
    BOARD_COLUMN_LABELS, BOARD_STATUSES, BoardFilters, BoardStatus, BoardTask,
    canEditTask, dueLevel, filterTasks, groupByColumn, initials,
} from '../../utils/taskBoard';
import { TEXT_MUTED_AA } from '../../theme/brand';

const { Text } = Typography;

const PRIORITY_COLOR: Record<string, string> = { URGENT: 'red', HIGH: 'orange', MEDIUM: 'blue', LOW: 'green' };

export interface TaskKanbanBoardProps {
    tasks: any[];
    users?: any[];
    projects?: any[];
    currentUserId?: number | null;
    /** Có quyền PROJECTS:update. */
    canUpdate: boolean;
    /** Có quyền xem toàn bộ công việc (hiện lựa chọn "Tất cả"). */
    canViewAll: boolean;
    /** Khoá sẵn theo dự án (tab Công việc của dự án): ẩn bộ lọc dự án. */
    fixedProjectId?: number | null;
    /** Bấm thẻ → mở form sửa của trang. */
    onOpenTask: (task: any) => void;
    /** Báo trang cha đồng bộ trạng thái mới sau khi API thành công. */
    onStatusChanged?: (taskId: number, status: BoardStatus, version?: number) => void;
    /** Tải lại dữ liệu từ server khi kết quả lưu không chắc chắn (lỗi mạng) hoặc xung đột phiên bản (409). */
    onReload?: () => void;
}

const PAGE_SIZE = 100;

const KanbanCard: React.FC<{ task: any; draggable: boolean; saving?: boolean; onOpen: () => void }> = ({ task, draggable, saving = false, onOpen }) => {
    const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: task.id, disabled: !draggable || saving });
    const level = dueLevel(task);
    const dueColor = level === 'overdue' ? '#cf1322' : level === 'soon' ? '#d46b08' : '#8c8c8c';
    return (
        <div
            ref={setNodeRef}
            {...attributes}
            {...listeners}
            onClick={onOpen}
            style={{
                background: '#fff', border: '1px solid #f0f0f0', borderRadius: 8, padding: 10, marginBottom: 8,
                cursor: saving ? 'progress' : draggable ? 'grab' : 'pointer', opacity: isDragging ? 0.5 : saving ? 0.6 : 1,
                transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
                boxShadow: '0 1px 2px rgba(0,0,0,0.04)', touchAction: 'manipulation', minWidth: 0, overflow: 'hidden',
            }}
        >
            <div style={{ fontWeight: 600, marginBottom: 4, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>{saving && <LoadingOutlined style={{ marginRight: 6 }} />}{task.title}</div>
            {(task.project?.title || task.milestone?.title) && (
                <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 6, wordBreak: 'break-word', overflowWrap: 'anywhere' }}>
                    {task.project?.title}{task.milestone?.title ? ` / ${task.milestone.title}` : ''}
                </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                <Space size={6} wrap style={{ minWidth: 0, flex: 1 }}>
                    <Tag color={PRIORITY_COLOR[task.priority] || 'default'} icon={<FlagOutlined />} style={{ marginInlineEnd: 0, maxWidth: '100%' }}>
                        {projectPriorityLabel(task.priority || 'MEDIUM')}
                    </Tag>
                    {task.due_date && (
                        <span style={{ fontSize: 12, color: dueColor, whiteSpace: 'nowrap' }}>
                            <ClockCircleOutlined /> {dayjs(task.due_date).format('DD/MM HH:mm')}
                        </span>
                    )}
                </Space>
                <Tooltip title={task.assignee?.full_name || 'Chưa giao'}>
                    <Avatar size={24} style={{ background: task.assignee ? '#272F72' : '#d9d9d9', fontSize: 11, flexShrink: 0 }}>
                        {initials(task.assignee?.full_name)}
                    </Avatar>
                </Tooltip>
            </div>
        </div>
    );
};

const KanbanColumn: React.FC<{ status: BoardStatus; items: any[]; emptyHint?: string | null; children: React.ReactNode }> = ({ status, items, emptyHint, children }) => {
    const { setNodeRef, isOver } = useDroppable({ id: status });
    return (
        <div
            ref={setNodeRef}
            style={{
                flex: '1 1 0', minWidth: 220, background: isOver ? '#e6f4ff' : '#f5f6fa', borderRadius: 10,
                padding: 10, minHeight: 200, transition: 'background 0.15s',
            }}
        >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                <Text strong>{BOARD_COLUMN_LABELS[status]}</Text>
                <Badge count={items.length} showZero color="#8c8c8c" />
            </div>
            {children}
            {items.length === 0 && (
                <Empty
                    image={Empty.PRESENTED_IMAGE_SIMPLE}
                    description={
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                            <span>Không có việc</span>
                            {emptyHint && (
                                <Text style={{ fontSize: 12, color: TEXT_MUTED_AA }}>
                                    {emptyHint}
                                </Text>
                            )}
                        </div>
                    }
                />
            )}
        </div>
    );
};

// Khoá lưu dùng chung cho mọi board trong tab: đổi List/Kanban rồi quay lại vẫn không kéo được thẻ đang lưu.
const pendingSaves = new Map<number, BoardStatus>();

const TaskKanbanBoard: React.FC<TaskKanbanBoardProps> = ({
    tasks, users = [], projects = [], currentUserId, canUpdate, canViewAll, fixedProjectId = null, onOpenTask, onStatusChanged, onReload,
}) => {
    const [items, setItems] = useState<any[]>(tasks);
    // Thay đổi đang chờ theo id (trạng thái đích). Ref để khoá đồng bộ, state để hiện "đang lưu".
    const pendingRef = useRef(pendingSaves);
    const [savingIds, setSavingIds] = useState<number[]>([]);
    useEffect(() => {
        // Props mới về: giữ trạng thái tạm chỉ của các thẻ đang lưu, thẻ khác lấy theo server.
        setItems(tasks.map(t => (pendingRef.current.has(t.id) ? { ...t, status: pendingRef.current.get(t.id) } : t)));
    }, [tasks]);
    const [limits, setLimits] = useState<Record<string, number>>({});

    const [scope, setScope] = useState<'MINE' | 'ALL'>(canViewAll ? 'ALL' : 'MINE');
    const [projectId, setProjectId] = useState<number | null>(null);
    const [assigneeId, setAssigneeId] = useState<number | null>(null);
    const [priority, setPriority] = useState<string | null>(null);
    const [search, setSearch] = useState('');
    const [overdueOnly, setOverdueOnly] = useState(false);

    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    );

    const filters: BoardFilters = {
        mineUserId: scope === 'MINE' || !canViewAll ? (currentUserId ?? -1) : null,
        projectId: fixedProjectId ?? projectId,
        assigneeId, priority, search, overdueOnly,
    };
    const grouped = useMemo(
        () => groupByColumn(filterTasks(items as BoardTask[], filters)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [items, scope, projectId, assigneeId, priority, search, overdueOnly, fixedProjectId, currentUserId, canViewAll],
    );

    const activeFilterLabels: string[] = [];
    if (scope === 'MINE') activeFilterLabels.push('Việc của tôi');
    if (priority) activeFilterLabels.push(`Mức độ: ${projectPriorityLabel(priority)}`);
    if (overdueOnly) activeFilterLabels.push('Chỉ quá hạn');
    if (fixedProjectId == null) {
        if (projectId != null) activeFilterLabels.push('Dự án');
        if (assigneeId != null) activeFilterLabels.push('Người được giao');
        if (search.trim()) activeFilterLabels.push('Từ khoá');
    }
    const activeFilterHint = activeFilterLabels.length > 0
        ? `Đang bật lọc Kanban: ${activeFilterLabels.join(', ')}`
        : null;

    const handleDragEnd = async (e: DragEndEvent) => {
        if (!e.over) return;
        const next = String(e.over.id) as BoardStatus;
        const id = Number(e.active.id);
        if (pendingRef.current.has(id)) return; // đang lưu thẻ này — không cho kéo tiếp
        const task = items.find(t => t.id === id);
        if (!task || task.status === next || !BOARD_STATUSES.includes(next)) return;
        if (!canEditTask(task, currentUserId, canUpdate)) return;
        const prev = task.status;
        pendingRef.current.set(id, next);
        setSavingIds(ids => [...ids, id]);
        setItems(list => list.map(t => (t.id === id ? { ...t, status: next } : t)));
        let uncertain = false;
        try {
            const res = await api.put(`/tasks/${id}`, withTaskVersion({ status: next }, task));
            pendingRef.current.delete(id);
            const nextVersion = typeof res?.data?.version === 'number'
                ? res.data.version
                : (typeof task.version === 'number' ? task.version + 1 : undefined);
            if (nextVersion !== undefined) {
                setItems(list => list.map(t => (t.id === id ? { ...t, status: next, version: nextVersion } : t)));
            }
            onStatusChanged?.(id, next, nextVersion);
        } catch (err: any) {
            pendingRef.current.delete(id);
            if (err?.response) {
                setItems(list => list.map(t => (t.id === id ? { ...t, status: prev } : t)));
                if (isTaskVersionConflict(err)) {
                    message.warning(TASK_VERSION_CONFLICT_MESSAGE);
                    onReload?.();
                } else {
                    message.error(getApiErrorMessage(err, 'Không thể đổi trạng thái công việc'));
                }
            } else {
                // Lỗi mạng/timeout: server có thể đã lưu hoặc chưa — tải lại để biết chắc.
                uncertain = true;
                message.warning('Chưa xác nhận được kết quả lưu, đang tải lại dữ liệu');
            }
        } finally {
            setSavingIds(ids => ids.filter(x => x !== id));
        }
        if (uncertain) onReload?.();
    };

    return (
        <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12, alignItems: 'center' }}>
                {canViewAll && (
                    <Segmented
                        value={scope}
                        onChange={v => setScope(v as 'MINE' | 'ALL')}
                        options={[{ label: 'Việc của tôi', value: 'MINE' }, { label: 'Tất cả', value: 'ALL' }]}
                    />
                )}
                {fixedProjectId == null && (
                    <Select
                        allowClear showSearch optionFilterProp="label" placeholder="Dự án" style={{ minWidth: 160 }}
                        value={projectId} onChange={v => setProjectId(v ?? null)}
                        options={projects.map(p => ({ value: p.id, label: p.title || p.name }))}
                    />
                )}
                {/* Trong tab Công việc của dự án, trang cha đã có ô tìm và lọc người phụ trách — không lặp lại ở đây. */}
                {fixedProjectId == null && (
                <Select
                    allowClear showSearch optionFilterProp="label" placeholder="Người được giao" style={{ minWidth: 160 }}
                    value={assigneeId} onChange={v => setAssigneeId(v ?? null)}
                    options={users.map(u => ({ value: u.id, label: u.full_name }))}
                />
                )}
                <Select
                    allowClear placeholder="Mức độ" style={{ minWidth: 120 }}
                    value={priority} onChange={v => setPriority(v ?? null)}
                    options={['LOW', 'MEDIUM', 'HIGH', 'URGENT'].map(p => ({ value: p, label: projectPriorityLabel(p) }))}
                />
                {fixedProjectId == null && (
                <Input
                    allowClear prefix={<SearchOutlined />} placeholder="Tìm theo tiêu đề" style={{ width: 200 }}
                    value={search} onChange={e => setSearch(e.target.value)}
                />
                )}
                <Checkbox checked={overdueOnly} onChange={e => setOverdueOnly(e.target.checked)}>Chỉ quá hạn</Checkbox>
            </div>

            <DndContext sensors={sensors} onDragEnd={handleDragEnd}>
                <div style={{ display: 'flex', gap: 12, overflowX: 'auto', paddingBottom: 8, alignItems: 'flex-start' }}>
                    {BOARD_STATUSES.map(status => (
                        <KanbanColumn key={status} status={status} items={grouped[status]} emptyHint={activeFilterHint}>
                            {grouped[status].slice(0, limits[status] ?? PAGE_SIZE).map(t => (
                                <KanbanCard
                                    key={t.id}
                                    task={t}
                                    draggable={canEditTask(t, currentUserId, canUpdate)}
                                    saving={savingIds.includes(t.id)}
                                    onOpen={() => onOpenTask(t)}
                                />
                            ))}
                            {grouped[status].length > (limits[status] ?? PAGE_SIZE) && (
                                <Button block size="small" onClick={() => setLimits(l => ({ ...l, [status]: (l[status] ?? PAGE_SIZE) + PAGE_SIZE }))}>
                                    Xem thêm ({grouped[status].length - (limits[status] ?? PAGE_SIZE)})
                                </Button>
                            )}
                        </KanbanColumn>
                    ))}
                </div>
            </DndContext>
        </div>
    );
};

export default TaskKanbanBoard;
