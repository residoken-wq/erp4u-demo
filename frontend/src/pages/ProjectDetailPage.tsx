import React, { useEffect, useState } from 'react';
import { Alert, Card, Table, Button, Tag, Tabs, Descriptions, Modal, Drawer, Form, Input, DatePicker, message, Row, Col, Progress, Select, Typography, Space, Avatar, Tooltip, Popconfirm, Segmented, Grid } from 'antd';
import { PlusOutlined, ArrowLeftOutlined, EditOutlined, DeleteOutlined, WalletOutlined, DollarOutlined, LineChartOutlined, UserOutlined, ProjectOutlined, SearchOutlined, DownOutlined, RightOutlined } from '@ant-design/icons';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
    PROJECT_STATUS_COLORS,
    TASK_VERSION_CONFLICT_MESSAGE,
    formatProjectCost,
    getApiErrorMessage,
    getTaskEditAccess,
    isTaskOverdue,
    isTaskVersionConflict,
    projectStatusLabel,
    taskStatusColor,
    mergeTaskDraft,
    withTaskVersion,
} from '../utils/projectLabels';
import {
    applyProjectTaskFiltersToSearchParams,
    clearProjectTaskFilterSearchParams,
    filterProjectTasks,
    groupProjectTasks,
    hasProjectTaskUrlParams,
    parseProjectTaskFilters,
    ProjectTaskGroupBy,
    ProjectTaskSortField,
    ProjectTaskSortOrder,
    ProjectTaskStatusFilter,
    sortProjectTasks,
} from '../utils/projectTaskFilters';
import { TEXT_MUTED_AA } from '../theme/brand';
import { getProjectProgress } from '../utils/projectProgress';
import api from '../utils/api';
import dayjs from 'dayjs';
import TaskTimer from '../components/TaskTimer';
import ProjectGantt from '../components/ProjectGantt';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import TaskKanbanBoard from '../components/tasks/TaskKanbanBoard';

const { Option } = Select;
const { Title, Text } = Typography;

const ProjectDetailPage: React.FC = () => {
    const { id } = useParams();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const isMobile = useMobile();
    const screens = Grid.useBreakpoint();
    const isBelowMd = screens.md === false || (screens.md === undefined && Boolean(screens.xs || screens.sm));
    const { canCreate, canUpdate, canDelete } = usePermission('PROJECTS');
    const currentUser = (() => {
        try { return JSON.parse(localStorage.getItem('user') || '{}'); }
        catch { return {}; }
    })();

    const initialTaskFilters = parseProjectTaskFilters(
        searchParams,
        localStorage.getItem('project_tasks_view_mode'),
    );
    const [project, setProject] = useState<any>(null);
    const [taskView, setTaskView] = useState<'list' | 'kanban'>(initialTaskFilters.view);
    const { canView: canViewProjects, canUpdate: canUpdateProjects } = usePermission('PROJECTS');
    const [costSummary, setCostSummary] = useState<any>(null);
    const [milestones, setMilestones] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);
    const [runningTimers, setRunningTimers] = useState<Record<number, string>>({});
    const [runningTimersLoaded, setRunningTimersLoaded] = useState(false);
    const [runningTimersError, setRunningTimersError] = useState(false);
    const [loading, setLoading] = useState(false);
    const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);
    const [taskSearch, setTaskSearch] = useState(initialTaskFilters.q);
    const [taskStatusFilter, setTaskStatusFilter] = useState<ProjectTaskStatusFilter | undefined>(initialTaskFilters.status);
    const [taskAssigneeFilter, setTaskAssigneeFilter] = useState<number | 'none' | undefined>(initialTaskFilters.assignee);
    const [taskGroupBy, setTaskGroupBy] = useState<ProjectTaskGroupBy>(initialTaskFilters.group);
    const [sortField, setSortField] = useState<ProjectTaskSortField | undefined>(initialTaskFilters.sortField);
    const [sortOrder, setSortOrder] = useState<ProjectTaskSortOrder | undefined>(initialTaskFilters.sortOrder);
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
    const [groupPages, setGroupPages] = useState<Record<string, number>>({});
    const [listPage, setListPage] = useState<number>(1);
    const [activeTab, setActiveTab] = useState<string>(() =>
        (hasProjectTaskUrlParams(searchParams) || searchParams.has('task')) ? 'tasks' : 'overview'
    );

    // Task Modal
    const [isTaskModalOpen, setModalVisible] = useState(false);
    const editSession = React.useRef(0);
    const [conflicts, setConflicts] = useState<string[]>([]);
    const setIsTaskModalOpen = (open: boolean) => {
        editSession.current++;
        setConflicts([]);
        setModalVisible(open);
    };
    const [editingTask, setEditingTask] = useState<any>(null);
    const [taskForm] = Form.useForm();

    // Milestone Modal
    const [isMilestoneModalOpen, setIsMilestoneModalOpen] = useState(false);
    const [editingMilestone, setEditingMilestone] = useState<any>(null);
    const [milestoneForm] = Form.useForm();

    // Members Modal
    const [isMembersModalOpen, setIsMembersModalOpen] = useState(false);
    const [membersForm] = Form.useForm();

    const taskEditingAccess = getTaskEditAccess(editingTask, currentUser?.id, canUpdate);

    const fetchSeq = React.useRef(0);
    const timerFetchSeq = React.useRef(0);
    const currentIdRef = React.useRef(id);
    // Một dòng chỉ có một lần sửa nhanh đang lưu: tránh rollback/fetch của lượt cũ đè lượt mới.
    const quickPatchBusy = React.useRef(new Set<number>());
    currentIdRef.current = id;
    const prevProjectIdRef = React.useRef(id);
    const searchParamsKey = searchParams.toString();

    const updateTaskFilters = (patch: Partial<{
        q: string;
        status: ProjectTaskStatusFilter | undefined;
        assignee: number | 'none' | undefined;
        view: 'list' | 'kanban';
        group: ProjectTaskGroupBy;
        sortField: ProjectTaskSortField | undefined;
        sortOrder: ProjectTaskSortOrder | undefined;
    }>) => {
        const nextState = {
            q: 'q' in patch ? (patch.q ?? '') : taskSearch,
            status: 'status' in patch ? patch.status : taskStatusFilter,
            assignee: 'assignee' in patch ? patch.assignee : taskAssigneeFilter,
            view: 'view' in patch ? (patch.view ?? 'list') : taskView,
            group: 'group' in patch ? (patch.group ?? 'none') : taskGroupBy,
            sortField: 'sortField' in patch ? patch.sortField : sortField,
            sortOrder: 'sortOrder' in patch ? patch.sortOrder : sortOrder,
        };
        if ('q' in patch) setTaskSearch(nextState.q);
        if ('status' in patch) setTaskStatusFilter(nextState.status);
        if ('assignee' in patch) setTaskAssigneeFilter(nextState.assignee);
        if ('view' in patch) {
            setTaskView(nextState.view);
            localStorage.setItem('project_tasks_view_mode', nextState.view);
        }
        if ('group' in patch) {
            setTaskGroupBy(nextState.group);
            setCollapsedGroups({});
        }
        if ('sortField' in patch) setSortField(nextState.sortField);
        if ('sortOrder' in patch) setSortOrder(nextState.sortOrder);
        if (
            'q' in patch ||
            'status' in patch ||
            'assignee' in patch ||
            'group' in patch ||
            'sortField' in patch ||
            'sortOrder' in patch
        ) {
            setGroupPages({});
            setListPage(1);
        }
        setSearchParams(applyProjectTaskFiltersToSearchParams(searchParams, nextState), { replace: true });
    };

    // Drawer chi tiết việc: URL `?task=<id>` là deep link; giữ nguyên các query bộ lọc.
    const taskParam = searchParams.get('task');
    const taskTriggerRef = React.useRef<HTMLElement | null>(null);
    const setTaskParam = (taskId: number | null, replace: boolean) => {
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            if (taskId == null) next.delete('task');
            else next.set('task', String(taskId));
            return next;
        }, { replace });
    };
    const openTaskModal = (r: any, syncUrl = true) => {
        const active = typeof document !== 'undefined' ? document.activeElement : null;
        taskTriggerRef.current = active && active !== document.body ? (active as HTMLElement) : null;
        setEditingTask(r);
        taskForm.setFieldsValue({
            ...r,
            start_date: r.start_date ? dayjs(r.start_date) : null,
            due_date: r.due_date ? dayjs(r.due_date) : null
        });
        setIsTaskModalOpen(true);
        if (syncUrl) setTaskParam(r.id, false);
    };
    const closeTaskDrawer = () => {
        const closedId = editingTask?.id;
        setIsTaskModalOpen(false);
        if (searchParams.has('task')) setTaskParam(null, true);
        // Trả focus về nút/dòng đã mở drawer.
        setTimeout(() => {
            const trigger = taskTriggerRef.current;
            taskTriggerRef.current = null;
            if (trigger && trigger.isConnected) { trigger.focus(); return; }
            if (closedId != null) {
                const el = document.querySelector<HTMLElement>(`[data-task-edit="${closedId}"]`);
                el?.focus();
            }
        }, 0);
    };

    const handleTaskTableChange = (_pagination: any, _filters: any, sorter: any, extra?: { action?: string }) => {
        if (extra?.action && extra.action !== 'sort') return;
        const activeSorter = Array.isArray(sorter) ? sorter[0] : sorter;
        const nextOrder: ProjectTaskSortOrder | undefined =
            activeSorter?.order === 'ascend' || activeSorter?.order === 'descend'
                ? activeSorter.order
                : undefined;
        const rawKey = activeSorter?.columnKey ?? activeSorter?.field;
        const nextField: ProjectTaskSortField | undefined =
            nextOrder && (rawKey === 'title' || rawKey === 'due')
                ? rawKey
                : undefined;
        updateTaskFilters({
            sortField: nextField,
            sortOrder: nextField ? nextOrder : undefined,
        });
    };

    const toggleGroupCollapsed = (groupKey: string) => {
        setCollapsedGroups((prev) => ({ ...prev, [groupKey]: !prev[groupKey] }));
    };

    const buildRunningTimerMap = (data: unknown): Record<number, string> => {
        const timerMap: Record<number, string> = {};
        if (Array.isArray(data)) {
            for (const item of data) {
                if (item?.task_id != null && item?.start_time) {
                    timerMap[Number(item.task_id)] = item.start_time;
                }
            }
        }
        return timerMap;
    };

    const retryRunningTimers = async () => {
        const pid = id;
        if (pid !== currentIdRef.current) return;
        const tSeq = ++timerFetchSeq.current;
        try {
            const res = await api.get('/tasks/timers/running');
            if (pid !== currentIdRef.current || tSeq !== timerFetchSeq.current) return;
            setRunningTimers(buildRunningTimerMap(res.data));
            setRunningTimersLoaded(true);
            setRunningTimersError(false);
        } catch {
            if (pid !== currentIdRef.current || tSeq !== timerFetchSeq.current) return;
            setRunningTimersError(true);
        }
    };

    const fetchProject = async () => {
        // Callback trễ của dự án cũ (vd. lưu Kanban xong sau khi đã chuyển dự án) không được huỷ lượt tải của dự án mới.
        if (id !== currentIdRef.current) return null;
        const seq = ++fetchSeq.current;
        const tSeq = ++timerFetchSeq.current;
        const pid = id;
        const stale = () => seq !== fetchSeq.current || pid !== currentIdRef.current;
        let loadedProject: any = null;
        setLoading(true);
        try {
            const [resProject, resUsers, resCostSummary, resRunningTimers] = await Promise.all([
                api.get(`/projects/${id}`),
                api.get('/lookups/users').catch(() => ({ data: [] })),
                api.get(`/projects/${id}/cost-summary`).catch(() => ({ data: null })),
                api.get('/tasks/timers/running').then(
                    (res) => ({ ok: true as const, data: res.data }),
                    () => ({ ok: false as const, data: null }),
                ),
            ]);
            if (stale()) return null;
            loadedProject = resProject.data;
            setProject(resProject.data);
            setMilestones(resProject.data.milestones || []);
            setUsers(resUsers.data);
            setCostSummary(resCostSummary.data ?? null);
            if (tSeq === timerFetchSeq.current) {
                if (resRunningTimers.ok) {
                    setRunningTimers(buildRunningTimerMap(resRunningTimers.data));
                    setRunningTimersLoaded(true);
                    setRunningTimersError(false);
                } else {
                    setRunningTimersError(true);
                }
            }
        } catch (e) { if (!stale()) message.error(getApiErrorMessage(e, 'Không thể tải dữ liệu dự án')); }
        if (!stale()) setLoading(false);
        return loadedProject;
    };

    useEffect(() => {
        const isProjectSwitch = prevProjectIdRef.current !== id;
        prevProjectIdRef.current = id;
        setProject(null);
        setMilestones([]);
        setCostSummary(null);
        setRunningTimers({});
        setRunningTimersLoaded(false);
        setRunningTimersError(false);
        setIsTaskModalOpen(false);
        setEditingTask(null);
        taskForm.resetFields();
        setIsMilestoneModalOpen(false);
        setEditingMilestone(null);
        milestoneForm.resetFields();
        setIsMembersModalOpen(false);
        membersForm.resetFields();
        setUpdatingTaskId(null);
        if (isProjectSwitch) {
            setTaskSearch('');
            setTaskStatusFilter(undefined);
            setTaskAssigneeFilter(undefined);
            setTaskGroupBy('none');
            setSortField(undefined);
            setSortOrder(undefined);
            setCollapsedGroups({});
            setGroupPages({});
            setListPage(1);
            setTaskView(localStorage.getItem('project_tasks_view_mode') === 'kanban' ? 'kanban' : 'list');
            setActiveTab('overview');
            if (hasProjectTaskUrlParams(searchParams) || searchParams.has('task')) {
                const cleared = clearProjectTaskFilterSearchParams(searchParams);
                cleared.delete('task');
                setSearchParams(cleared, { replace: true });
            }
        }
        fetchProject();
        return () => { fetchSeq.current++; timerFetchSeq.current++; };
    }, [id]);

    useEffect(() => {
        if (prevProjectIdRef.current !== id) return;
        const parsed = parseProjectTaskFilters(
            searchParams,
            localStorage.getItem('project_tasks_view_mode'),
        );
        const resetPage =
            parsed.q !== taskSearch ||
            parsed.status !== taskStatusFilter ||
            parsed.assignee !== taskAssigneeFilter ||
            parsed.group !== taskGroupBy ||
            parsed.sortField !== sortField ||
            parsed.sortOrder !== sortOrder;
        if (parsed.q || taskSearch.trim()) {
            setTaskSearch(parsed.q);
        }
        setTaskStatusFilter(parsed.status);
        setTaskAssigneeFilter(parsed.assignee);
        setTaskGroupBy(parsed.group);
        setSortField(parsed.sortField);
        setSortOrder(parsed.sortOrder);
        if (resetPage) {
            setGroupPages({});
            setListPage(1);
        }
        if (searchParams.has('view')) {
            setTaskView(parsed.view);
        }
    }, [searchParamsKey]);

    useEffect(() => {
        if (!project || prevProjectIdRef.current !== id) return;
        if (!taskParam) {
            if (isTaskModalOpen && editingTask) setIsTaskModalOpen(false);
            return;
        }
        if (isTaskModalOpen && editingTask && String(editingTask.id) === taskParam) return;
        const found = (project.tasks || []).find((t: any) => String(t.id) === taskParam);
        if (found && getTaskEditAccess(found, currentUser?.id, canUpdate).canChangeStatus) {
            openTaskModal(found, false);
            return;
        }
        message.warning('Không tìm thấy công việc hoặc bạn không có quyền xem công việc này.');
        setTaskParam(null, true);
    }, [project, taskParam]);

    const handleSaveMilestone = async (values: any) => {
        if (editingMilestone ? !canUpdate : !canCreate) return;
        const pid = id;
        try {
            const payload = {
                ...values,
                start_date: values.start_date ? values.start_date.toISOString() : null,
                due_date: values.due_date ? values.due_date.toISOString() : null
            };

            if (editingMilestone) {
                await api.put(`/projects/milestones/${editingMilestone.id}`, payload);
                message.success('Đã cập nhật mốc');
            } else {
                await api.post(`/projects/${id}/milestones`, payload);
                message.success('Đã tạo mốc');
            }
            if (pid !== currentIdRef.current) return;
            setIsMilestoneModalOpen(false);
            fetchProject();
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể lưu mốc')); }
    };

    const handleDeleteMilestone = async (mId: number) => {
        if (!canDelete) return;
        try {
            await api.delete(`/projects/milestones/${mId}`);
            message.success('Đã xoá mốc');
            fetchProject();
        } catch (e: any) { message.error(getApiErrorMessage(e, 'Không thể xoá')); }
    };

    const reloadOnTaskConflict = async (err: any, taskId?: number, session?: number): Promise<boolean> => {
        if (!isTaskVersionConflict(err)) return false;
        if (taskId == null) {
            message.warning(TASK_VERSION_CONFLICT_MESSAGE);
            await fetchProject();
            return true;
        }
        const reloaded = await fetchProject();
        if (id !== currentIdRef.current || session !== editSession.current) return true;
        const latest = reloaded?.tasks?.find((t: any) => t.id === taskId);
        if (!latest) {
            message.error('Không tải được bản mới, thử lại.');
            return true;
        }
        const { merged, conflicts } = mergeTaskDraft(editingTask, taskForm.getFieldsValue(), latest);
        if ('start_date' in merged) merged.start_date = merged.start_date ? dayjs(merged.start_date) : null;
        if ('due_date' in merged) merged.due_date = merged.due_date ? dayjs(merged.due_date) : null;
        taskForm.setFieldsValue(merged);
        setConflicts(conflicts);
        setEditingTask(latest);
        message.warning('Việc này vừa được người khác sửa. Đã tải bản mới nhất; nội dung bạn đang nhập vẫn giữ, kiểm tra rồi lưu lại.');
        return true;
    };

    const patchTaskLocal = (taskId: number, patch: any) => setProject((p: any) => p
        ? { ...p, tasks: (p.tasks || []).map((t: any) => (t.id === taskId ? { ...t, ...patch } : t)) }
        : p);
    // Nhận ngay version mới để lần sửa nhanh kế tiếp không bị báo xung đột giả trong lúc chờ tải lại.
    const applySavedVersion = (taskId: number, data: any) => {
        if (typeof data?.version === 'number') patchTaskLocal(taskId, { version: data.version });
    };

    const handleQuickTaskStatusChange = async (task: any, status: string) => {
        if (quickPatchBusy.current.has(task.id)) return;
        quickPatchBusy.current.add(task.id);
        const pid = id;
        setUpdatingTaskId(task.id);
        try {
            const { data } = await api.put(`/tasks/${task.id}`, withTaskVersion({ status }, task));
            if (pid !== currentIdRef.current) return;
            applySavedVersion(task.id, data);
            message.success('Đã cập nhật trạng thái');
            fetchProject();
        } catch (e) {
            if (pid === currentIdRef.current && !(await reloadOnTaskConflict(e))) {
                message.error(getApiErrorMessage(e, 'Không thể cập nhật trạng thái'));
            }
        } finally {
            quickPatchBusy.current.delete(task.id);
            setUpdatingTaskId((cur) => (cur === task.id ? null : cur));
        }
    };

    const handleQuickTaskPatch = async (task: any, field: 'assignee_id' | 'due_date', value: number | string | null) => {
        if (!getTaskEditAccess(task, currentUser?.id, canUpdate).canFullEdit) return;
        if (quickPatchBusy.current.has(task.id)) return;
        quickPatchBusy.current.add(task.id);
        const pid = id;
        const before = { assignee_id: task.assignee_id ?? null, assignee: task.assignee ?? null, due_date: task.due_date ?? null };
        const patchLocal = (patch: any) => patchTaskLocal(task.id, patch);
        patchLocal(field === 'assignee_id'
            ? { assignee_id: value, assignee: users.find((u: any) => u.id === value) ?? null }
            : { due_date: value });
        setUpdatingTaskId(task.id);
        try {
            const { data } = await api.put(`/tasks/${task.id}`, withTaskVersion({ [field]: value }, task));
            if (pid !== currentIdRef.current) return;
            applySavedVersion(task.id, data);
            message.success(field === 'assignee_id' ? 'Đã cập nhật người phụ trách' : 'Đã cập nhật hạn');
            fetchProject();
        } catch (e) {
            if (pid === currentIdRef.current) {
                patchLocal(field === 'assignee_id'
                    ? { assignee_id: before.assignee_id, assignee: before.assignee }
                    : { due_date: before.due_date });
                if (!(await reloadOnTaskConflict(e))) {
                    message.error(getApiErrorMessage(e, 'Không thể lưu thay đổi'));
                }
            }
        } finally {
            quickPatchBusy.current.delete(task.id);
            setUpdatingTaskId((cur) => (cur === task.id ? null : cur));
        }
    };

    const handleSaveTask = async (values: any) => {
        const session = ++editSession.current;
        const pid = id;
        try {
            if (editingTask && taskEditingAccess.isLimitedAssigneeEdit) {
                await api.put(
                    `/tasks/${editingTask.id}`,
                    withTaskVersion({
                        status: values.status,
                        description: values.description,
                    }, editingTask),
                );
                message.success('Đã cập nhật công việc');
                if (pid !== currentIdRef.current || session !== editSession.current) return;
                closeTaskDrawer();
                taskForm.resetFields();
                fetchProject();
                return;
            }

            if (editingTask ? !taskEditingAccess.canFullEdit : !canCreate) return;

            const payload = {
                ...values,
                project_id: parseInt(id!),
                start_date: values.start_date ? values.start_date.toISOString() : null,
                due_date: values.due_date ? values.due_date.toISOString() : null
            };
            
            if (editingTask) {
                await api.put(`/tasks/${editingTask.id}`, withTaskVersion(payload, editingTask));
                message.success('Đã cập nhật công việc');
            } else {
                await api.post('/tasks', payload);
                message.success('Đã tạo công việc');
            }
            
            if (pid !== currentIdRef.current || session !== editSession.current) return;
            closeTaskDrawer();
            taskForm.resetFields();
            fetchProject(); // Reload to see new task
        } catch (e) {
            if (pid !== currentIdRef.current || session !== editSession.current) return;
            if (editingTask && (await reloadOnTaskConflict(e, editingTask.id, session))) return;
            message.error(getApiErrorMessage(e, 'Không thể lưu công việc'));
        }
    };

    const handleUpdateMembers = async (values: any) => {
        if (!canUpdate) return;
        const pid = id;
        try {
            await api.put(`/projects/${id}`, { member_ids: values.member_ids });
            message.success('Đã cập nhật thành viên');
            if (pid !== currentIdRef.current) return;
            setIsMembersModalOpen(false);
            fetchProject();
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể cập nhật thành viên')); }
    };

    if (!project) return <div style={{ padding: 40, textAlign: 'center' }}>Đang tải chi tiết dự án...</div>;

    const allTasks: any[] = project.tasks || [];
    const filteredTasks = filterProjectTasks(allTasks, {
        q: taskSearch,
        status: taskStatusFilter,
        assignee: taskAssigneeFilter,
    });
    const sortedTasks = sortProjectTasks(filteredTasks, sortField, sortOrder);
    const taskFilterActive = Boolean(taskSearch.trim() || taskStatusFilter || taskAssigneeFilter !== undefined);
    const taskGroups = taskView === 'list' && taskGroupBy !== 'none'
        ? groupProjectTasks(sortedTasks, taskGroupBy)
        : [];
    const assigneeFilterOptions = [
        ...Array.from(new Map(allTasks.filter((t) => t.assignee?.id != null).map((t) => [t.assignee.id, t.assignee.full_name || `#${t.assignee.id}`])).entries())
            .map(([value, label]) => ({ value, label: String(label) })),
        { value: 'none' as const, label: 'Chưa giao' },
    ];
    const projectProgress = getProjectProgress(project);
    const doneTaskCount = projectProgress.done;
    const taskProgress = projectProgress.percent;
    // TEXT_MUTED_AA (#64748B) đạt 4.5:1 trên nền trắng (màu secondary mặc định của antd thì không).
    const emptyCell = <span style={{ color: TEXT_MUTED_AA }}>—</span>;
    const taskColumns = [
        {
            title: 'Công việc', dataIndex: 'title', key: 'title', width: isBelowMd ? 160 : 220, ...(isBelowMd ? {} : { fixed: 'left' as const }), ellipsis: { showTitle: false },
            sorter: true,
            sortOrder: sortField === 'title' ? (sortOrder ?? null) : null,
            render: (t: string) => <Tooltip title={t} placement="topLeft"><Text strong>{t}</Text></Tooltip>,
        },
        {
            title: 'Trạng thái', dataIndex: 'status', width: 140,
            render: (s: string, r: any) => {
                const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                if (access.canChangeStatus) {
                    return (
                        <Select
                            size="small"
                            variant="borderless"
                            aria-label="Đổi trạng thái công việc"
                            value={s}
                            loading={updatingTaskId === r.id}
                            style={{ width: 128, marginLeft: -7 }}
                            popupMatchSelectWidth={false}
                            onChange={(val) => handleQuickTaskStatusChange(r, val)}
                        >
                            {(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'] as const).map(st => (
                                <Option key={st} value={st}>
                                    <Tag color={taskStatusColor(st)} style={{ marginRight: 0 }}>{projectStatusLabel(st)}</Tag>
                                </Option>
                            ))}
                        </Select>
                    );
                }
                return <Tag color={taskStatusColor(s)}>{projectStatusLabel(s)}</Tag>;
            }
        },
        {
            title: 'Người phụ trách', dataIndex: 'assignee', width: 150, ellipsis: { showTitle: false },
            render: (u: any, r: any) => {
                if (getTaskEditAccess(r, currentUser?.id, canUpdate).canFullEdit) {
                    return (
                        <Select
                            size="small"
                            variant="borderless"
                            showSearch
                            optionFilterProp="label"
                            aria-label="Gán người phụ trách"
                            allowClear
                            placeholder="Chưa giao"
                            value={r.assignee_id ?? u?.id ?? undefined}
                            loading={updatingTaskId === r.id}
                            disabled={updatingTaskId === r.id}
                            style={{ width: 138, marginLeft: -7 }}
                            popupMatchSelectWidth={false}
                            options={users.map((x: any) => ({ value: x.id, label: x.full_name }))}
                            onChange={(val) => handleQuickTaskPatch(r, 'assignee_id', val == null || String(val) === '' ? null : Number(val))}
                        />
                    );
                }
                return u?.full_name
                    ? <Tooltip title={u.full_name} placement="topLeft"><Space size={6}><Avatar size={22} icon={<UserOutlined />} />{u.full_name}</Space></Tooltip>
                    : <span style={{ color: TEXT_MUTED_AA }}>Chưa giao</span>;
            }
        },
        {
            title: 'Chi phí', key: 'cost', width: 140, align: 'right' as const,
            render: (r: any) => {
                const actual = formatProjectCost(r.actual_cost);
                const estimated = formatProjectCost(r.estimated_cost);
                if (actual === '-' && estimated === '-') return emptyCell;
                return (
                    <div style={{ lineHeight: 1.35, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        <div><Text style={{ fontSize: 12, color: TEXT_MUTED_AA }}>Thực tế </Text>{actual === '-' ? <span style={{ color: TEXT_MUTED_AA }}>—</span> : <Text type="danger">{actual}</Text>}</div>
                        <div><Text style={{ fontSize: 12, color: TEXT_MUTED_AA }}>Dự toán {estimated === '-' ? '—' : estimated}</Text></div>
                    </div>
                );
            }
        },
        {
            title: 'Thời hạn', key: 'due', width: 170,
            sorter: true,
            sortOrder: sortField === 'due' ? (sortOrder ?? null) : null,
            render: (r: any) => {
                if (getTaskEditAccess(r, currentUser?.id, canUpdate).canFullEdit) {
                    return (
                        <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                            {r.start_date && <Text style={{ color: TEXT_MUTED_AA }}>{dayjs(r.start_date).format('DD/MM')} → </Text>}
                            <DatePicker
                                size="small"
                                variant="borderless"
                                aria-label="Đặt hạn công việc"
                                placeholder="+ Đặt hạn"
                                format="DD/MM/YY"
                                allowClear
                                disabled={updatingTaskId === r.id}
                                style={{ width: 96, padding: '0 4px' }}
                                value={r.due_date ? dayjs(r.due_date) : null}
                                status={r.due_date && isTaskOverdue(r.due_date, r.status) ? 'error' : undefined}
                                onChange={(d: any) => handleQuickTaskPatch(r, 'due_date', d ? d.toISOString() : null)}
                            />
                        </span>
                    );
                }
                if (!r.start_date && !r.due_date) return emptyCell;
                const overdue = r.due_date && isTaskOverdue(r.due_date, r.status);
                return (
                    <span style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                        <Text style={{ color: TEXT_MUTED_AA }}>{r.start_date ? dayjs(r.start_date).format('DD/MM') : '—'} → </Text>
                        <Text type={overdue ? 'danger' : undefined} strong={Boolean(overdue)} style={!r.due_date ? { color: TEXT_MUTED_AA } : undefined}>{r.due_date ? dayjs(r.due_date).format('DD/MM/YY') : '—'}</Text>
                    </span>
                );
            }
        },
        {
            title: 'Thao tác',
            key: 'timer',
            width: 150,
            align: 'right' as const,
            render: (r: any) => {
                const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                return (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center', justifyContent: 'flex-end' }}>
                        <TaskTimer
                            taskId={r.id}
                            compact
                            hideStartButton={r.status === 'DONE'}
                            runningSince={runningTimers[r.id] ?? null}
                            runningLoaded={runningTimersLoaded}
                            onUpdate={fetchProject}
                        />
                        {access.canChangeStatus && (
                            <Tooltip title="Sửa công việc">
                                <Button type="text" size="small" aria-label="Sửa công việc" data-task-edit={r.id} icon={<EditOutlined style={{ color: '#272F72' }} />} onClick={() => openTaskModal(r)} />
                            </Tooltip>
                        )}
                    </div>
                );
            }
        }
    ];

    const items = [
        {
            key: 'overview', label: 'Tổng quan',
            children: (
                <div style={{ animation: 'fadeIn 0.3s' }}>
                    <Descriptions 
                        title={<span style={{ color: '#272F72' }}>Chi tiết dự án</span>} 
                        bordered 
                        column={isMobile ? 1 : 2}
                        extra={canUpdate ? <Button type="primary" ghost onClick={() => { membersForm.setFieldsValue({ member_ids: project.members?.map((m: any) => m.id) }); setIsMembersModalOpen(true); }}>Quản lý thành viên</Button> : null}
                        style={{ background: '#fff', borderRadius: 8, overflow: 'hidden' }}
                    >
                        <Descriptions.Item label="Người quản lý">
                            {project.manager ? (
                                <Space>
                                    <Avatar size="small" style={{ backgroundColor: '#272F72' }}>{project.manager.full_name.charAt(0)}</Avatar>
                                    <Text strong>{project.manager.full_name}</Text>
                                </Space>
                            ) : <Text style={{ color: TEXT_MUTED_AA }}>Chưa phân công</Text>}
                        </Descriptions.Item>
                        <Descriptions.Item label="Trạng thái">
                            <Tag color={PROJECT_STATUS_COLORS[project.status] || 'default'} style={{ fontWeight: 600, padding: '2px 8px' }}>
                                {projectStatusLabel(project.status)}
                            </Tag>
                        </Descriptions.Item>
                        {project.project_type === 'SO_PROJECT' && (
                            <>
                                <Descriptions.Item label="Đơn bán hàng">
                                    <Button
                                        type="link"
                                        style={{ padding: 0, height: 'auto', fontWeight: 500 }}
                                        onClick={() => project.sales_order?.id && navigate(`/${project.sales_order.status === 'QUOTATION' ? 'sales' : 'orders'}?order=${project.sales_order.id}`)}
                                    >
                                        {project.sales_order?.order_code}
                                    </Button>
                                </Descriptions.Item>
                                <Descriptions.Item label="Khách hàng">
                                    <Text strong>{project.sales_order?.customer?.name}</Text>
                                </Descriptions.Item>
                            </>
                        )}
                        <Descriptions.Item label="Thời gian thực hiện">
                            <Text>{project.start_date ? dayjs(project.start_date).format('DD/MM/YYYY') : '...'} - {project.end_date ? dayjs(project.end_date).format('DD/MM/YYYY') : '...'}</Text>
                        </Descriptions.Item>
                        <Descriptions.Item label="Thành viên">
                            {project.members && project.members.length > 0 ? (
                                <Avatar.Group>
                                    {project.members.map((m: any) => (
                                        <Tooltip title={m.full_name} key={m.id}>
                                            <Avatar style={{ backgroundColor: '#87d068' }}>{m.full_name.charAt(0)}</Avatar>
                                        </Tooltip>
                                    ))}
                                </Avatar.Group>
                            ) : (
                                <span style={{ color: TEXT_MUTED_AA, fontSize: 13 }}>Chỉ người quản lý có quyền truy cập</span>
                            )}
                        </Descriptions.Item>
                        <Descriptions.Item label="Mô tả" span={isMobile ? 1 : 2}>
                            <div style={{ whiteSpace: 'pre-wrap', color: '#555' }}>{project.description || <span style={{ fontStyle: 'italic', color: TEXT_MUTED_AA }}>Chưa có mô tả.</span>}</div>
                        </Descriptions.Item>
                    </Descriptions>
                </div>
            )
        },
        {
            key: 'milestones', label: `Mốc (${milestones.length})`,
            children: (
                <div style={{ animation: 'fadeIn 0.3s' }}>
                    {canCreate && (
                        <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'flex-end' }}>
                            <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingMilestone(null); milestoneForm.resetFields(); setIsMilestoneModalOpen(true) }}>Thêm mốc</Button>
                        </div>
                    )}
                    <Table
                        dataSource={milestones}
                        rowKey="id"
                        scroll={{ x: 900 }}
                        columns={[
                            { title: 'Tên mốc', dataIndex: 'title', render: (t) => <b style={{ color: '#1f1f1f' }}>{t}</b> },
                            { title: 'Bộ phận', dataIndex: 'department', render: (d: string) => d ? <Tag color="geekblue">{d}</Tag> : '-' },
                            { title: 'Người phụ trách', dataIndex: 'owner', render: (o: any) => o?.full_name ? <Space><Avatar size="small" icon={<UserOutlined />} />{o.full_name}</Space> : '-' },
                            { title: 'Ngày bắt đầu', dataIndex: 'start_date', render: (d) => d ? dayjs(d).format('DD/MM/YYYY') : '-' },
                            { title: 'Hạn hoàn thành', dataIndex: 'due_date', render: (d) => d ? dayjs(d).format('DD/MM/YYYY') : '-' },
                            { title: 'Trạng thái', dataIndex: 'status', render: (s: string) => <Tag color={PROJECT_STATUS_COLORS[s] || 'default'}>{projectStatusLabel(s)}</Tag> },
                            {
                                title: 'Thao tác', key: 'act', width: 100, align: 'right' as const,
                                render: (r) => (
                                    <Space size="small">
                                        {canUpdate && (
                                            <Button type="text" size="small" icon={<EditOutlined style={{ color: '#272F72' }} />} onClick={() => { setEditingMilestone(r); milestoneForm.setFieldsValue({ ...r, start_date: r.start_date ? dayjs(r.start_date) : null, due_date: r.due_date ? dayjs(r.due_date) : null }); setIsMilestoneModalOpen(true) }} />
                                        )}
                                        {canDelete && (
                                            <Popconfirm
                                                title="Bạn có muốn xoá mốc này không?"
                                                okText="Xoá"
                                                cancelText="Huỷ"
                                                onConfirm={() => handleDeleteMilestone(r.id)}
                                            >
                                                <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                                            </Popconfirm>
                                        )}
                                    </Space>
                                )
                            }
                        ]}
                    />
                </div>
            )
        },
        {
            key: 'tasks', label: `Công việc (${allTasks.length})`,
            children: (
                // Chừa chỗ dưới cùng để nút trợ lý nổi không che dòng cuối của bảng.
                <div style={{ animation: 'fadeIn 0.3s', paddingBottom: 72 }}>
                    <div className={isMobile ? 'task-toolbar task-toolbar-mobile' : 'task-toolbar'}>
                        <div className="task-toolbar-left">
                            <Segmented value={taskView} onChange={v => updateTaskFilters({ view: v as 'list' | 'kanban' })} options={[{ label: 'Danh sách', value: 'list' }, { label: 'Kanban', value: 'kanban' }]} />
                            <Input
                                allowClear
                                prefix={<SearchOutlined style={{ color: '#9CA3AF' }} />}
                                placeholder="Tìm công việc..."
                                aria-label="Tìm công việc"
                                value={taskSearch}
                                onChange={(e) => updateTaskFilters({ q: e.target.value })}
                                className="task-toolbar-search"
                                style={isMobile ? { width: '100%' } : undefined}
                            />
                            <Select
                                allowClear
                                placeholder="Trạng thái"
                                aria-label="Lọc theo trạng thái"
                                value={taskStatusFilter}
                                onChange={(v) => updateTaskFilters({ status: v ? (v as ProjectTaskStatusFilter) : undefined })}
                                style={{ width: 145 }}
                                options={(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'] as const).map((st) => ({ value: st, label: projectStatusLabel(st) }))}
                            />
                            <Select
                                allowClear
                                showSearch
                                optionFilterProp="label"
                                placeholder="Người phụ trách"
                                aria-label="Lọc theo người phụ trách"
                                value={taskAssigneeFilter}
                                onChange={(v) => updateTaskFilters({ assignee: v == null || String(v) === '' ? undefined : (v === 'none' ? 'none' : Number(v)) })}
                                style={{ width: 170 }}
                                options={assigneeFilterOptions}
                            />
                            {taskView === 'list' && (
                                <Select
                                    aria-label="Nhóm theo"
                                    value={taskGroupBy}
                                    onChange={(v) => updateTaskFilters({ group: (v || 'none') as ProjectTaskGroupBy })}
                                    style={{ width: 195 }}
                                    options={[
                                        { value: 'none', label: 'Nhóm theo: Không' },
                                        { value: 'status', label: 'Nhóm theo: Trạng thái' },
                                        { value: 'assignee', label: 'Nhóm theo: Người phụ trách' },
                                    ]}
                                />
                            )}
                        </div>
                        {canCreate && <Button type="primary" className="task-toolbar-cta" icon={<PlusOutlined />} onClick={() => { setEditingTask(null); taskForm.resetFields(); setIsTaskModalOpen(true); }}>Thêm công việc</Button>}
                    </div>
                    {taskView === 'kanban' ? (
                        <TaskKanbanBoard
                            tasks={filteredTasks}
                            users={users}
                            currentUserId={currentUser?.id}
                            canUpdate={canUpdateProjects}
                            canViewAll={canViewProjects}
                            fixedProjectId={project.id}
                            onOpenTask={openTaskModal}
                            onReload={() => fetchProject()}
                            onStatusChanged={() => fetchProject()}
                        />
                    ) : (
                    <>
                    {runningTimersError && (
                        <div style={{ marginBottom: 12, display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Text type="warning">Không tải được trạng thái đồng hồ.</Text>
                            <Button size="small" onClick={retryRunningTimers}>Thử lại</Button>
                        </div>
                    )}
                    {taskGroupBy === 'none' || sortedTasks.length === 0 ? (
                        <Table
                            dataSource={sortedTasks}
                            rowKey="id"
                            size="middle"
                            pagination={{
                                current: Math.min(listPage, Math.max(1, Math.ceil(sortedTasks.length / 10))),
                                pageSize: 10,
                                hideOnSinglePage: true,
                                onChange: (page) => setListPage(page),
                            }}
                            onChange={handleTaskTableChange}
                            scroll={{ x: 930 }}
                            locale={{ emptyText: <span style={{ color: TEXT_MUTED_AA }}>{taskFilterActive ? 'Không có công việc khớp bộ lọc' : 'Dự án chưa có công việc'}</span> }}
                            columns={taskColumns}
                        />
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                            {taskGroups.map((group) => {
                                const isCollapsed = Boolean(collapsedGroups[group.key]);
                                const currentGroupPage = Math.min(
                                    groupPages[group.key] || 1,
                                    Math.max(1, Math.ceil(group.tasks.length / 10)),
                                );
                                return (
                                    <div key={group.key} data-task-group={group.key} style={{ border: '1px solid #f0f0f0', borderRadius: 8, overflow: 'hidden' }}>
                                        <button
                                            type="button"
                                            aria-expanded={!isCollapsed}
                                            onClick={() => toggleGroupCollapsed(group.key)}
                                            style={{
                                                width: '100%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                padding: '10px 14px',
                                                background: '#fafafa',
                                                border: 'none',
                                                borderBottom: isCollapsed ? 'none' : '1px solid #f0f0f0',
                                                cursor: 'pointer',
                                                textAlign: 'left',
                                            }}
                                        >
                                            <Space size={8}>
                                                {isCollapsed ? <RightOutlined style={{ fontSize: 12, color: TEXT_MUTED_AA }} /> : <DownOutlined style={{ fontSize: 12, color: TEXT_MUTED_AA }} />}
                                                {taskGroupBy === 'status' ? (
                                                    <Tag color={group.color} style={{ marginRight: 0 }}>{group.label}</Tag>
                                                ) : (
                                                    <Space size={6}>
                                                        <Avatar size={20} icon={<UserOutlined />} />
                                                        <Text strong={!group.isUnassigned} style={group.isUnassigned ? { color: TEXT_MUTED_AA } : undefined}>
                                                            {group.label}
                                                        </Text>
                                                    </Space>
                                                )}
                                                <Text style={{ color: TEXT_MUTED_AA, fontSize: 13 }}>({group.tasks.length})</Text>
                                            </Space>
                                        </button>
                                        {!isCollapsed && (
                                            <Table
                                                dataSource={group.tasks}
                                                rowKey="id"
                                                size="middle"
                                                pagination={{
                                                    current: currentGroupPage,
                                                    pageSize: 10,
                                                    hideOnSinglePage: true,
                                                    onChange: (page) => setGroupPages((prev) => ({ ...prev, [group.key]: page })),
                                                }}
                                                onChange={handleTaskTableChange}
                                                scroll={{ x: 930 }}
                                                columns={taskColumns}
                                            />
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    )}
                    </>
                    )}
                </div>
            )
        },
        {
            key: 'gantt', label: 'Tiến độ (Gantt)',
            children: (
                <div style={{ animation: 'fadeIn 0.3s' }}>
                    <ProjectGantt
                        tasks={project.tasks || []}
                        milestones={milestones}
                        onUpdate={fetchProject}
                    />
                </div>
            )
        },
        {
            key: 'cost', label: 'Phân tích chi phí',
            children: (
                <div style={{ animation: 'fadeIn 0.3s' }}>
                    {costSummary ? (
                        <>
                            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
                                {project.project_type === 'SO_PROJECT' && (
                                    <Col xs={24} md={8}>
                                        <Card bordered={false} className="cost-card revenue-card">
                                            <div style={{ position: 'relative', zIndex: 2 }}>
                                                <Space align="center" style={{ marginBottom: 4 }}>
                                                    <WalletOutlined style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16 }} />
                                                    <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: 500 }}>Doanh thu đơn hàng</div>
                                                </Space>
                                                <div style={{ color: '#fff', fontSize: 28, fontWeight: 700 }}>{Number(costSummary.so_revenue).toLocaleString()} <span style={{ fontSize: 16, fontWeight: 'normal', opacity: 0.8 }}>đ</span></div>
                                            </div>
                                            <div className="cost-blob blob-revenue"></div>
                                        </Card>
                                    </Col>
                                )}
                                <Col xs={24} md={project.project_type === 'SO_PROJECT' ? 8 : 12}>
                                    <Card bordered={false} className="cost-card cost-total-card">
                                        <div style={{ position: 'relative', zIndex: 2 }}>
                                            <Space align="center" style={{ marginBottom: 4 }}>
                                                <DollarOutlined style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16 }} />
                                                <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: 500 }}>Tổng chi phí (THỰC / DỰ TOÁN)</div>
                                            </Space>
                                            <div style={{ color: '#fff', fontSize: 24, fontWeight: 700, lineHeight: 1.2 }}>
                                                {costSummary.total_actual_cost != null ? Number(costSummary.total_actual_cost).toLocaleString() : '—'} <span style={{ fontSize: 14, fontWeight: 'normal', opacity: 0.8 }}>/ {costSummary.total_estimated_cost != null ? Number(costSummary.total_estimated_cost).toLocaleString() : '—'} đ</span>
                                            </div>
                                        </div>
                                        <div className="cost-blob blob-cost"></div>
                                    </Card>
                                </Col>
                                {project.project_type === 'SO_PROJECT' && (
                                    <Col xs={24} md={8}>
                                        <Card bordered={false} className={`cost-card profit-card ${Number(costSummary.profit) > 0 ? 'profit-positive' : 'profit-negative'}`}>
                                            <div style={{ position: 'relative', zIndex: 2 }}>
                                                <Space align="center" style={{ marginBottom: 4 }}>
                                                    <LineChartOutlined style={{ color: 'rgba(255,255,255,0.9)', fontSize: 16 }} />
                                                    <div style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: 500 }}>Lợi nhuận dự kiến</div>
                                                </Space>
                                                <div style={{ color: '#fff', fontSize: 28, fontWeight: 700 }}>{costSummary.profit != null ? Number(costSummary.profit).toLocaleString() : '—'} <span style={{ fontSize: 16, fontWeight: 'normal', opacity: 0.8 }}>đ</span></div>
                                            </div>
                                            <div className="cost-blob blob-profit"></div>
                                        </Card>
                                    </Col>
                                )}
                            </Row>
                            
                            <Title level={5} style={{ marginBottom: 16 }}>Chi tiết chi phí thực tế theo mốc</Title>
                            <Table
                                dataSource={costSummary.by_milestone}
                                rowKey="milestone_id"
                                pagination={false}
                                scroll={{ x: 700 }}
                                bordered
                                style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}
                                columns={[
                                    { title: 'Mốc', dataIndex: 'milestone_title', render: (t, r) => <b style={{ color: '#272F72' }}>{t}</b> },
                                    { title: 'Bộ phận', dataIndex: 'department', render: (d: string) => <Tag color="geekblue">{d}</Tag> },
                                    { title: 'Công việc (hoàn thành/tổng số)', render: (r) => (
                                        <Progress percent={r.task_count > 0 ? Math.round((r.done_count / r.task_count) * 100) : 0} size="small" format={() => `${r.done_count}/${r.task_count}`} />
                                    )},
                                    { title: 'Chi phí dự toán', dataIndex: 'estimated_cost', align: 'right', render: (c: number) => <Text style={{ color: TEXT_MUTED_AA }}>{c != null ? `${Number(c).toLocaleString()} đ` : '—'}</Text> },
                                    { title: 'Chi phí thực tế', dataIndex: 'actual_cost', align: 'right', render: (c: number) => <Text strong type="danger">{c != null ? `${Number(c).toLocaleString()} đ` : '—'}</Text> },
                                ]}
                            />
                        </>
                    ) : (
                        <div style={{ textAlign: 'center', padding: 60, background: '#fafafa', borderRadius: 8, color: TEXT_MUTED_AA }}>
                            <DollarOutlined style={{ fontSize: 48, color: '#d9d9d9', marginBottom: 16 }} />
                            <div>Không có dữ liệu chi phí</div>
                        </div>
                    )}
                </div>
            )
        }
    ];

    return (
        <div style={{ paddingBottom: 24 }}>
            <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate('/projects')} style={{ marginBottom: 16, paddingLeft: 0, fontWeight: 500 }}>Quay lại danh sách dự án</Button>
            
            <Card 
                bordered={false} 
                style={{ borderRadius: 16, boxShadow: '0 4px 16px rgba(0,0,0,0.04)' }}
                bodyStyle={{ padding: isMobile ? '16px' : '24px' }}
            >
                <div style={{ marginBottom: 24, display: 'flex', alignItems: 'center', gap: 12 }}>
                    <div style={{ width: 44, height: 44, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: '#272F72', color: '#fff' }}>
                        <ProjectOutlined style={{ fontSize: 22 }} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Title level={4} style={{ margin: 0 }}>{project.title}</Title>
                            {project.status && <Tag color={PROJECT_STATUS_COLORS[project.status] || 'default'} style={{ marginRight: 0 }}>{projectStatusLabel(project.status)}</Tag>}
                            {project.project_type === 'SO_PROJECT' && <Tag color="magenta" style={{ marginRight: 0, border: 'none', background: '#fff0f6', color: '#eb2f96' }}>Đơn hàng</Tag>}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginTop: 6, fontVariantNumeric: 'tabular-nums' }}>
                            {(projectProgress.hasTasks || project.status === 'COMPLETED') && (
                                <span
                                    style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}
                                    title={project.status === 'COMPLETED' ? 'Dự án đã hoàn thành' : 'Tỷ lệ công việc Hoàn thành trên tổng số công việc của dự án'}
                                >
                                    <Progress percent={taskProgress} size="small" showInfo={false} strokeColor={taskProgress === 100 ? '#52c41a' : '#272F72'} style={{ width: 120, margin: 0 }} aria-label={`Tiến độ ${taskProgress}%`} />
                                    <Text style={{ color: '#111827', fontWeight: 500 }}>{projectProgress.label}</Text>
                                </span>
                            )}
                            <Text style={{ color: TEXT_MUTED_AA }}>
                                {projectProgress.hasTasks ? `${doneTaskCount}/${projectProgress.total} công việc hoàn thành` : 'Chưa có công việc'}
                            </Text>
                            {project.end_date && (() => {
                                const isProjectOverdue = dayjs(project.end_date).isBefore(dayjs(), 'day') && !['COMPLETED', 'CANCELLED'].includes(project.status);
                                return (
                                    <Text type={isProjectOverdue ? 'danger' : undefined} style={isProjectOverdue ? undefined : { color: TEXT_MUTED_AA }}>
                                        Hạn dự án {dayjs(project.end_date).format('DD/MM/YYYY')}
                                    </Text>
                                );
                            })()}
                        </div>
                    </div>
                </div>

                <Tabs activeKey={activeTab} onChange={setActiveTab} items={items} tabBarStyle={{ marginBottom: 24 }} />
            </Card>

            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title={editingMilestone ? "Chỉnh sửa mốc" : "Thêm mốc"}
                open={isMilestoneModalOpen && (editingMilestone ? canUpdate : canCreate)}
                onCancel={() => setIsMilestoneModalOpen(false)}
                onOk={() => milestoneForm.submit()}
                centered
            >
                <Form form={milestoneForm} layout="vertical" onFinish={handleSaveMilestone} initialValues={{ status: 'PLANNING' }}>
                    <Form.Item name="title" label="Tên mốc" rules={[{ required: true, message: 'Vui lòng nhập tên mốc' }]}><Input size="large" /></Form.Item>
                    <Form.Item name="description" label="Mô tả"><Input.TextArea rows={2} /></Form.Item>
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="start_date" label="Ngày bắt đầu">
                                <DatePicker placeholder="Chọn ngày" size="large" style={{ width: '100%' }} format="DD/MM/YYYY" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="due_date" label="Hạn hoàn thành">
                                <DatePicker placeholder="Chọn ngày" size="large" style={{ width: '100%' }} format="DD/MM/YYYY" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="status" label="Trạng thái">
                        <Select size="large">
                            <Option value="PLANNING">{projectStatusLabel('PLANNING')}</Option>
                            <Option value="ACTIVE">{projectStatusLabel('ACTIVE')}</Option>
                            <Option value="COMPLETED">{projectStatusLabel('COMPLETED')}</Option>
                            <Option value="ON_HOLD">{projectStatusLabel('ON_HOLD')}</Option>
                            <Option value="CANCELLED">{projectStatusLabel('CANCELLED')}</Option>
                        </Select>
                    </Form.Item>
                </Form>
            </Modal>

            <Drawer
                title={editingTask ? "Chi tiết công việc" : "Thêm công việc"}
                open={isTaskModalOpen && (editingTask ? taskEditingAccess.canChangeStatus : canCreate)}
                onClose={closeTaskDrawer}
                width={isBelowMd ? '100%' : 560}
                footer={(
                    <Space style={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <Button onClick={closeTaskDrawer}>Huỷ</Button>
                        <Button type="primary" onClick={() => taskForm.submit()}>Lưu</Button>
                    </Space>
                )}
            >
                <Form form={taskForm} layout="vertical" onFinish={handleSaveTask} initialValues={{ status: 'TODO', priority: 'MEDIUM' }}>
                    {conflicts.length > 0 && (
                        <Alert type="warning" showIcon message="Kiểm tra các giá trị trên máy chủ trước khi lưu lại"
                            description={<ul>{conflicts.map(item => <li key={item}>{item}</li>)}</ul>} />
                    )}
                    {editingTask && taskEditingAccess.isLimitedAssigneeEdit ? (
                        <>
                            <Form.Item name="status" label="Trạng thái">
                                <Select size="large">
                                    <Option value="TODO">{projectStatusLabel('TODO')}</Option>
                                    <Option value="IN_PROGRESS">{projectStatusLabel('IN_PROGRESS')}</Option>
                                    <Option value="REVIEW">{projectStatusLabel('REVIEW')}</Option>
                                    <Option value="DONE">{projectStatusLabel('DONE')}</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="description" label="Mô tả"><Input.TextArea rows={3} /></Form.Item>
                        </>
                    ) : (
                        <>
                            <Form.Item name="title" label="Tên công việc" rules={[{ required: true, message: 'Vui lòng nhập tên công việc' }]}><Input size="large" /></Form.Item>
                            <Form.Item name="description" label="Mô tả"><Input.TextArea rows={3} /></Form.Item>

                            <Row gutter={16}>
                                <Col span={12}>
                                    <Form.Item name="milestone_id" label="Mốc">
                                        <Select size="large" allowClear>
                                            {milestones.map(m => <Option key={m.id} value={m.id}>{m.title} ({projectStatusLabel(m.status)})</Option>)}
                                        </Select>
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="assignee_id" label="Người phụ trách">
                                        <Select size="large" showSearch optionFilterProp="children">
                                            {users.map(u => <Option key={u.id} value={u.id}>{u.full_name}</Option>)}
                                        </Select>
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Row gutter={16}>
                                <Col span={12}>
                                    <Form.Item name="start_date" label="Ngày bắt đầu">
                                        <DatePicker placeholder="Chọn ngày" size="large" showTime format="DD/MM/YYYY HH:mm" style={{ width: '100%' }} />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="due_date" label="Hạn hoàn thành">
                                        <DatePicker placeholder="Chọn ngày" size="large" showTime format="DD/MM/YYYY HH:mm" style={{ width: '100%' }} />
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Row gutter={16}>
                                <Col span={8}>
                                    <Form.Item name="status" label="Trạng thái">
                                        <Select size="large">
                                            <Option value="TODO">{projectStatusLabel('TODO')}</Option>
                                            <Option value="IN_PROGRESS">{projectStatusLabel('IN_PROGRESS')}</Option>
                                            <Option value="REVIEW">{projectStatusLabel('REVIEW')}</Option>
                                            <Option value="DONE">{projectStatusLabel('DONE')}</Option>
                                        </Select>
                                    </Form.Item>
                                </Col>
                                <Col span={8}>
                                    <Form.Item name="estimated_cost" label="Chi phí dự toán (đ)">
                                        <Input size="large" type="number" />
                                    </Form.Item>
                                </Col>
                                <Col span={8}>
                                    <Form.Item name="actual_cost" label="Chi phí thực tế (đ)">
                                        <Input size="large" type="number" />
                                    </Form.Item>
                                </Col>
                            </Row>
                            <Form.Item name="cost_note" label="Ghi chú chi phí"><Input.TextArea rows={2} /></Form.Item>
                        </>
                    )}
                </Form>
            </Drawer>

            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title="Quản lý thành viên"
                open={isMembersModalOpen && canUpdate}
                onCancel={() => setIsMembersModalOpen(false)}
                onOk={() => membersForm.submit()}
                centered
            >
                <Form form={membersForm} layout="vertical" onFinish={handleUpdateMembers}>
                    <Form.Item name="member_ids" label="Chọn thành viên">
                        <Select size="large" mode="multiple" placeholder="Chọn người dùng" filterOption={(input, option) => (option?.children as unknown as string).toLowerCase().includes(input.toLowerCase())}>
                            {users.map(u => <Option key={u.id} value={u.id}>{u.full_name}</Option>)}
                        </Select>
                    </Form.Item>
                    <p style={{ color: TEXT_MUTED_AA, fontSize: 13, marginTop: -8 }}>
                        Chỉ thành viên và người quản lý mới có thể xem chi tiết dự án này.
                    </p>
                </Form>
            </Modal>

            <style>{`
                @keyframes fadeIn {
                    from { opacity: 0; transform: translateY(10px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                
                .cost-card {
                    border-radius: 16px;
                    overflow: hidden;
                    position: relative;
                    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.05) !important;
                    transition: transform 0.3s ease;
                }
                .cost-card:hover {
                    transform: translateY(-4px);
                    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.08) !important;
                }
                
                .revenue-card { background: linear-gradient(135deg, #272F72 0%, #0050b3 100%); }
                .cost-total-card { background: linear-gradient(135deg, #faad14 0%, #d46b08 100%); }
                .profit-positive { background: linear-gradient(135deg, #52c41a 0%, #237804 100%); }
                .profit-negative { background: linear-gradient(135deg, #ff4d4f 0%, #a8071a 100%); }
                
                .cost-blob {
                    position: absolute;
                    width: 120px;
                    height: 120px;
                    border-radius: 50%;
                    filter: blur(25px);
                    right: -20px;
                    bottom: -30px;
                    opacity: 0.2;
                    z-index: 1;
                    background: #ffffff;
                    mix-blend-mode: overlay;
                }
            `}</style>
        </div>
    );
};

export default ProjectDetailPage;
