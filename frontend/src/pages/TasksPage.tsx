import React, { useEffect, useState } from 'react';
import { Alert, Card, Table, Button, Tag, Modal, Form, Input, Select, DatePicker, Row, Col, message, Radio, Popconfirm, Segmented, Tooltip, Typography, Space, Avatar } from 'antd';
import { PlusOutlined, EditOutlined, FlagOutlined, DeleteOutlined, SearchOutlined, UserOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import dayjs from 'dayjs';
import useMobile from '../hooks/useMobile';
import useAiDraft from '../hooks/useAiDraft';
import usePermission from '../hooks/usePermission';
import { brandColors } from '../theme/brand';
import {
    TASK_VERSION_CONFLICT_MESSAGE,
    formatProjectCost,
    getApiErrorMessage,
    getTaskEditAccess,
    isTaskVersionConflict,
    taskProjectLinks,
    isTaskOverdue,
    projectPriorityLabel,
    projectStatusLabel,
    taskStatusColor,
    mergeTaskDraft,
    withTaskVersion,
} from '../utils/projectLabels';
import TaskKanbanBoard from '../components/tasks/TaskKanbanBoard';

const { Option } = Select;
const { Text } = Typography;
// #64748B đạt 4.5:1 trên nền trắng.
const mutedColor = '#64748B';
const emptyCell = <span style={{ color: mutedColor }}>—</span>;

const TasksPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [tasks, setTasks] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [isModalOpen, setModalVisible] = useState(false);
    const editSession = React.useRef(0);
    const [conflicts, setConflicts] = useState<string[]>([]);
    const setIsModalOpen = (open: boolean) => {
        editSession.current++;
        setConflicts([]);
        setModalVisible(open);
    };
    const [editingTask, setEditingTask] = useState<any>(null);
    const [form] = Form.useForm();
    const [filterStatus, setFilterStatus] = useState('ALL');
    const [searchText, setSearchText] = useState('');
    const [highlightTaskId, setHighlightTaskId] = useState<number | null>(null);
    const [projects, setProjects] = useState<any[]>([]);
    const [selectedProject, setSelectedProject] = useState<number | null>(null);
    const [milestones, setMilestones] = useState<any[]>([]);
    const pendingStatus = React.useRef(new Set<number>());
    const [updatingStatusIds, setUpdatingStatusIds] = useState(new Set<number>());
    const isMobile = useMobile();
    const { canView, canUpdate, canDelete } = usePermission('PROJECTS');
    const [milestoneError, setMilestoneError] = useState<string | null>(null);
    const [viewMode, setViewMode] = useState<'list' | 'kanban'>(() => (localStorage.getItem('tasks_view_mode') === 'kanban' ? 'kanban' : 'list'));
    const changeViewMode = (m: 'list' | 'kanban') => { setViewMode(m); localStorage.setItem('tasks_view_mode', m); };

    const { isAiDraft, warningBanner, confirm: confirmAiDraft } = useAiDraft({
        expectedKind: 'task',
        form,
        onDraftLoaded: (draftDetail) => {
            setEditingTask(null);
            setSelectedProject(draftDetail.payload?.project_id || null);
            form.setFieldsValue({
                ...draftDetail.payload,
                due_date: draftDetail.payload?.due_date ? dayjs(draftDetail.payload.due_date) : null
            });
            setIsModalOpen(true);
        }
    });

    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');

    const fetchData = async () => {
        setLoading(true);
        try {
            const [resTasks, resUsers, resProjects] = await Promise.all([
                api.get('/tasks'),
                api.get('/lookups/users').catch(() => ({ data: [] })),
                (canView ? api.get('/projects', { params: { lite: 1 } }) : Promise.resolve({ data: [] })).catch(() => ({ data: [] }))
            ]);
            if (!Array.isArray(resTasks.data)) return null;
            setTasks(current => {
                const previous = new Map(current.map(task => [task.id, task]));
                return resTasks.data.map((task: any) => {
                    const existing = previous.get(task.id);
                    return existing?.version > (task.version ?? -1) ? existing : task;
                });
            });
            setUsers(resUsers.data);
            setProjects(resProjects.data);
            return resTasks.data;
        } catch (e) {
            return null;
        }
        finally { setLoading(false); }
    };

    useEffect(() => { fetchData(); }, []);

    useEffect(() => {
        setMilestoneError(null);
        if (!selectedProject) {
            setMilestones([]);
            return;
        }
        const proj = projects.find(p => p.id === selectedProject);
        if (proj && Array.isArray(proj.milestones)) {
            setMilestones(proj.milestones);
            return;
        }
        if (!canView) {
            setMilestones([]);
            setMilestoneError('Bạn không có quyền xem mốc của dự án này');
            return;
        }
        let cancelled = false;
        api.get(`/projects/${selectedProject}`)
            .then(res => {
                if (!cancelled) {
                    setMilestones(Array.isArray(res.data?.milestones) ? res.data.milestones : []);
                }
            })
            .catch((e) => {
                if (!cancelled) {
                    setMilestones([]);
                    const msg = getApiErrorMessage(e, 'Không thể tải mốc của dự án');
                    setMilestoneError(msg);
                    message.error(msg);
                }
            });
        return () => { cancelled = true; };
    }, [selectedProject, projects, canView]);

    // Handle URL params from notifications (deep linking)
    useEffect(() => {
        const taskId = searchParams.get('task');

        if (taskId && tasks.length > 0) {
            const id = parseInt(taskId);
            const found = tasks.find((t: any) => t.id === id);

            if (found) {
                // Open the task edit modal directly
                setEditingTask(found);
                setSelectedProject(found.project_id || null);
                form.setFieldsValue({
                    ...found,
                    due_date: found.due_date ? dayjs(found.due_date) : null
                });
                setIsModalOpen(true);
            }

            // Also highlight the row for visual feedback
            setHighlightTaskId(id);
            setTimeout(() => {
                const element = document.getElementById(`task-row-${id}`);
                if (element) {
                    element.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 500);
            setTimeout(() => setHighlightTaskId(null), 3000);

            // Clear URL params
            setSearchParams({});
        }
    }, [searchParams, tasks]);

    const editingAccess = getTaskEditAccess(editingTask, currentUser?.id, canUpdate);

    const reloadOnTaskConflict = async (err: any, taskId?: number, session?: number): Promise<boolean> => {
        if (!isTaskVersionConflict(err)) return false;
        if (taskId == null) {
            message.warning(TASK_VERSION_CONFLICT_MESSAGE);
            await fetchData();
            return true;
        }
        const reloaded = await fetchData();
        if (session !== editSession.current) return true;
        const latest = reloaded?.find((t: any) => t.id === taskId);
        if (!latest) {
            message.error('Không tải được bản mới, thử lại.');
            return true;
        }
        const { merged, conflicts } = mergeTaskDraft(editingTask, form.getFieldsValue(), latest);
        if ('project_id' in merged) setSelectedProject(merged.project_id ?? null);
        if ('due_date' in merged) merged.due_date = merged.due_date ? dayjs(merged.due_date) : null;
        form.setFieldsValue(merged);
        setConflicts(conflicts);
        setEditingTask(latest);
        message.warning('Việc này vừa được người khác sửa. Đã tải bản mới nhất; nội dung bạn đang nhập vẫn giữ, kiểm tra rồi lưu lại.');
        return true;
    };

    const handleQuickStatusChange = async (task: any, status: string) => {
        if (pendingStatus.current.has(task.id)) return;
        pendingStatus.current.add(task.id);
        setUpdatingStatusIds(new Set(pendingStatus.current));
        try {
            const { data } = await api.put(`/tasks/${task.id}`, withTaskVersion({ status }, task));
            if (typeof data?.version === 'number') {
                setTasks(list => list.map(row => row.id === task.id && !(row.version > data.version)
                    ? { ...row, status, ...data } : row));
            } else {
                await fetchData();
            }
            message.success('Đã cập nhật trạng thái');
        } catch (e) {
            if (!(await reloadOnTaskConflict(e))) {
                message.error(getApiErrorMessage(e, 'Không thể cập nhật trạng thái'));
            }
        } finally {
            pendingStatus.current.delete(task.id);
            setUpdatingStatusIds(new Set(pendingStatus.current));
        }
    };

    const handleSave = async (values: any) => {
        const session = ++editSession.current;
        try {
            if (!isAiDraft && editingTask && editingAccess.isLimitedAssigneeEdit) {
                await api.put(
                    `/tasks/${editingTask.id}`,
                    withTaskVersion({
                        status: values.status,
                        description: values.description,
                    }, editingTask),
                );
                message.success('Cập nhật thành công');
                if (session !== editSession.current) return;
                setIsModalOpen(false);
                fetchData();
                return;
            }

            const payload = {
                ...values,
                ...taskProjectLinks(values),
                ...(editingTask ? {} : { creator_id: currentUser.id }),
                due_date: values.due_date ? values.due_date.toISOString() : null
            };

            if (isAiDraft) {
                const res = await confirmAiDraft(payload);
                if (res) {
                    if (session !== editSession.current) return;
                    setIsModalOpen(false);
                    fetchData();
                }
                return;
            }

            if (editingTask) {
                await api.put(`/tasks/${editingTask.id}`, withTaskVersion(payload, editingTask));
                message.success('Cập nhật thành công');
            } else {
                await api.post('/tasks', payload);
                message.success('Tạo công việc thành công');
            }
            if (session !== editSession.current) return;
            setIsModalOpen(false);
            fetchData();
        } catch (e) {
            if (session !== editSession.current) return;
            if (!isAiDraft && editingTask && (await reloadOnTaskConflict(e, editingTask.id, session))) return;
            message.error(getApiErrorMessage(e, 'Lỗi lưu'));
        }
    };

    const handleDelete = async (id: number) => {
        try { await api.delete(`/tasks/${id}`); message.success('Đã xóa'); fetchData(); }
        catch (e) { message.error(getApiErrorMessage(e, 'Lỗi xóa')); }
    };

    const getPriorityColor = (p: string) => {
        if (p === 'URGENT') return 'red';
        if (p === 'HIGH') return 'orange';
        if (p === 'MEDIUM') return 'blue';
        return 'green';
    };

    const columns = [
        {
            title: 'Trạng thái', dataIndex: 'status', width: 136,
            render: (s: string, r: any) => {
                const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                if (access.canChangeStatus) {
                    return (
                        <Select
                            size="small"
                            variant="borderless"
                            aria-label="Đổi trạng thái công việc"
                            value={s}
                            loading={updatingStatusIds.has(r.id)}
                            disabled={updatingStatusIds.has(r.id)}
                            style={{ width: 128, marginLeft: -7 }}
                            popupMatchSelectWidth={false}
                            onChange={(val) => handleQuickStatusChange(r, val)}
                        >
                            {(['TODO', 'IN_PROGRESS', 'REVIEW', 'DONE'] as const).map(st => (
                                <Option key={st} value={st}>
                                    <Tag color={taskStatusColor(st)} style={{ marginRight: 0 }}>{projectStatusLabel(st)}</Tag>
                                </Option>
                            ))}
                        </Select>
                    );
                }
                return (
                    <Tag color={taskStatusColor(s)}>
                        {projectStatusLabel(s)}
                    </Tag>
                );
            }
        },
        {
            title: 'Công việc', dataIndex: 'title', width: 220, ellipsis: { showTitle: false },
            render: (t: string) => (
                <Tooltip title={t} placement="topLeft">
                    <Text strong>{t}</Text>
                </Tooltip>
            )
        },
        {
            title: 'Mức độ', dataIndex: 'priority', width: 96, align: 'center' as const,
            render: (p: string) => <Tag color={getPriorityColor(p)} icon={<FlagOutlined />}>{projectPriorityLabel(p)}</Tag>
        },
        {
            title: 'Hạn chót', dataIndex: 'due_date', width: 124,
            render: (d: any, r: any) => {
                if (!d) return emptyCell;
                const overdue = isTaskOverdue(d, r.status);
                return (
                    <Text
                        type={overdue ? 'danger' : undefined}
                        strong={overdue}
                        style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                    >
                        {dayjs(d).format('DD/MM/YY HH:mm')}
                    </Text>
                );
            }
        },
        {
            title: 'Người thực hiện', dataIndex: 'assignee', width: 135, ellipsis: { showTitle: false },
            render: (u: any) => u?.full_name
                ? <Tooltip title={u.full_name} placement="topLeft"><Space size={6}><Avatar size={22} icon={<UserOutlined />} />{u.full_name}</Space></Tooltip>
                : <span style={{ color: mutedColor }}>Chưa giao</span>
        },
        {
            title: 'Chi phí', key: 'cost', width: 150, align: 'right' as const,
            render: (r: any) => {
                const actual = formatProjectCost(r.actual_cost);
                const estimated = formatProjectCost(r.estimated_cost);
                if (actual === '-' && estimated === '-') return emptyCell;
                return (
                    <div style={{ lineHeight: 1.35, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        <div>
                            <span style={{ fontSize: 12, color: mutedColor }}>Thực tế </span>
                            {actual === '-' ? <span style={{ color: mutedColor }}>—</span> : <Text type="danger">{actual}</Text>}
                        </div>
                        <div style={{ fontSize: 12, color: mutedColor }}>
                            Dự toán {estimated === '-' ? '—' : estimated}
                        </div>
                    </div>
                );
            }
        },
        {
            title: 'Người tạo', dataIndex: 'creator', width: 125, ellipsis: { showTitle: false },
            render: (u: any) => u?.full_name
                ? <Tooltip title={u.full_name} placement="topLeft"><Space size={6}><Avatar size={22} icon={<UserOutlined />} />{u.full_name}</Space></Tooltip>
                : emptyCell
        },
        {
            title: 'Dự án / Milestone', dataIndex: 'project', width: 150, ellipsis: { showTitle: false },
            render: (p: any, r: any) => {
                if (!p && !r.milestone) return emptyCell;
                return (
                    <div>
                        {p ? <Tooltip title={p.title} placement="topLeft"><Tag color="cyan" style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', verticalAlign: 'bottom' }}>{p.title}</Tag></Tooltip> : null}
                        {r.milestone && (
                            <Tooltip title={r.milestone.title} placement="topLeft">
                                <div style={{ fontSize: 12, color: mutedColor, marginTop: p ? 2 : 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {r.milestone.title}
                                </div>
                            </Tooltip>
                        )}
                    </div>
                );
            }
        },
        {
            title: '', key: 'act', width: 76, align: 'right' as const,
            render: (r: any) => {
                const isCreator = Number(r.creator_id) === Number(currentUser?.id);
                const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                return (
                    <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                        {access.canChangeStatus && (
                            <Tooltip title="Sửa công việc">
                                <Button
                                    type="text"
                                    size="small"
                                    aria-label="Sửa công việc"
                                    icon={<EditOutlined style={{ color: brandColors.navy }} />}
                                    onClick={() => {
                                        setEditingTask(r);
                                        setSelectedProject(r.project_id || null);
                                        form.setFieldsValue({ ...r, due_date: r.due_date ? dayjs(r.due_date) : null });
                                        setIsModalOpen(true);
                                    }}
                                />
                            </Tooltip>
                        )}
                        {(canDelete || isCreator) && (
                            <Popconfirm
                                title="Bạn có chắc muốn xoá công việc này?"
                                okText="Xoá"
                                cancelText="Huỷ"
                                onConfirm={() => handleDelete(r.id)}
                            >
                                <Tooltip title="Xoá công việc">
                                    <Button type="text" size="small" danger aria-label="Xoá công việc" icon={<DeleteOutlined />} />
                                </Tooltip>
                            </Popconfirm>
                        )}
                    </div>
                );
            }
        }
    ];

    const normalizedSearch = searchText.trim().toLowerCase();
    const isFiltering = Boolean(normalizedSearch || filterStatus !== 'ALL');
    const filteredTasks = tasks.filter(t =>
        (filterStatus === 'ALL' || t.status === filterStatus)
        && (!normalizedSearch || String(t.title || '').toLowerCase().includes(normalizedSearch))
    );

    const openCreateModal = () => {
        setEditingTask(null);
        setSelectedProject(null);
        form.resetFields();
        setIsModalOpen(true);
    };

    return (
        <div style={{ paddingBottom: 20 }}>
            <Card
                bodyStyle={{ padding: isMobile ? '8px 12px' : undefined }}
                title={<span style={{ fontSize: isMobile ? 14 : 16 }}>Công Việc</span>}
            >
                <div className={isMobile ? 'task-toolbar task-toolbar-mobile' : 'task-toolbar'}>
                    <div className="task-toolbar-left">
                        <Segmented
                            value={viewMode}
                            onChange={v => changeViewMode(v as 'list' | 'kanban')}
                            options={[{ label: 'Danh sách', value: 'list' }, { label: 'Kanban', value: 'kanban' }]}
                        />
                        {viewMode === 'list' && (
                            <>
                                <Input
                                    allowClear
                                    prefix={<SearchOutlined style={{ color: mutedColor }} />}
                                    placeholder="Tìm công việc..."
                                    aria-label="Tìm công việc"
                                    value={searchText}
                                    onChange={e => setSearchText(e.target.value)}
                                    className="task-toolbar-search"
                                    style={isMobile ? { width: '100%' } : undefined}
                                />
                                <Radio.Group value={filterStatus} onChange={e => setFilterStatus(e.target.value)} buttonStyle="solid" size={isMobile ? 'small' : 'middle'}>
                                    <Radio.Button value="ALL">Tất cả</Radio.Button>
                                    <Radio.Button value="TODO">{projectStatusLabel('TODO')}</Radio.Button>
                                    <Radio.Button value="IN_PROGRESS">{isMobile ? 'Đang XL' : projectStatusLabel('IN_PROGRESS')}</Radio.Button>
                                    <Radio.Button value="REVIEW">{projectStatusLabel('REVIEW')}</Radio.Button>
                                    <Radio.Button value="DONE">{isMobile ? 'Xong' : projectStatusLabel('DONE')}</Radio.Button>
                                </Radio.Group>
                            </>
                        )}
                    </div>
                    {isMobile ? (
                        <Button type="primary" className="task-toolbar-cta" icon={<PlusOutlined />} aria-label="Thêm Công Việc" onClick={openCreateModal} />
                    ) : (
                        <Button type="primary" className="task-toolbar-cta" icon={<PlusOutlined />} onClick={openCreateModal}>Thêm Công Việc</Button>
                    )}
                </div>
                {viewMode === 'kanban' && (
                    <TaskKanbanBoard
                        tasks={tasks}
                        users={users}
                        projects={projects}
                        currentUserId={currentUser?.id}
                        canUpdate={canUpdate}
                        canViewAll={canView}
                        onOpenTask={(r) => {
                            setEditingTask(r);
                            setSelectedProject(r.project_id || null);
                            form.setFieldsValue({ ...r, due_date: r.due_date ? dayjs(r.due_date) : null });
                            setIsModalOpen(true);
                        }}
                        onReload={() => fetchData()}
                        onStatusChanged={(id, status, version) => setTasks(list => list.map(t => (t.id === id ? { ...t, status, ...(version !== undefined ? { version } : {}) } : t)))}
                    />
                )}
                {viewMode === 'list' && (
                    <Table
                        dataSource={filteredTasks}
                        columns={columns}
                        rowKey="id"
                        size="middle"
                        loading={loading}
                        scroll={{ x: isMobile ? 600 : 960 }}
                        locale={isFiltering ? { emptyText: 'Không có công việc khớp bộ lọc' } : undefined}
                        onRow={(record: any) => ({
                            id: `task-row-${record.id}`
                        })}
                        rowClassName={(record: any) =>
                            highlightTaskId === record.id ? 'highlight-row' : ''
                        }
                    />
                )}
            </Card>

            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title={isAiDraft ? "Duyệt Nháp Công Việc (AI)" : (editingTask ? "Cập nhật Công Việc" : "Thêm Công Việc Mới")}
                open={isModalOpen}
                onCancel={() => setIsModalOpen(false)}
                onOk={() => form.submit()}
            >
                {warningBanner}
                <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ priority: 'MEDIUM', status: 'TODO' }}>
                    {conflicts.length > 0 && (
                        <Alert type="warning" showIcon message="Kiểm tra các giá trị trên máy chủ trước khi lưu lại"
                            description={<ul>{conflicts.map(item => <li key={item}>{item}</li>)}</ul>} />
                    )}
                    {!isAiDraft && editingTask && editingAccess.isLimitedAssigneeEdit ? (
                        <>
                            <Form.Item name="status" label="Trạng thái">
                                <Select>
                                    <Option value="TODO">{projectStatusLabel('TODO')}</Option>
                                    <Option value="IN_PROGRESS">{projectStatusLabel('IN_PROGRESS')}</Option>
                                    <Option value="REVIEW">{projectStatusLabel('REVIEW')}</Option>
                                    <Option value="DONE">{projectStatusLabel('DONE')}</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="description" label="Mô tả chi tiết"><Input.TextArea rows={3} /></Form.Item>
                        </>
                    ) : (
                        <>
                            <Form.Item name="title" label="Tên công việc" rules={[{ required: true }]}><Input /></Form.Item>
                            <Form.Item name="description" label="Mô tả chi tiết"><Input.TextArea rows={3} /></Form.Item>

                            <Row gutter={16}>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="priority" label="Mức độ ưu tiên">
                                        <Select>
                                            <Option value="LOW">{projectPriorityLabel('LOW')}</Option>
                                            <Option value="MEDIUM">{projectPriorityLabel('MEDIUM')}</Option>
                                            <Option value="HIGH">{projectPriorityLabel('HIGH')}</Option>
                                            <Option value="URGENT">{projectPriorityLabel('URGENT')}</Option>
                                        </Select>
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="status" label="Trạng thái">
                                        <Select>
                                            <Option value="TODO">{projectStatusLabel('TODO')}</Option>
                                            <Option value="IN_PROGRESS">{projectStatusLabel('IN_PROGRESS')}</Option>
                                            <Option value="REVIEW">{projectStatusLabel('REVIEW')}</Option>
                                            <Option value="DONE">{projectStatusLabel('DONE')}</Option>
                                        </Select>
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Row gutter={16}>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="project_id" label="Dự án">
                                        <Select allowClear placeholder="Chọn dự án..." onChange={(val) => {
                                            setSelectedProject(val);
                                            form.setFieldsValue({ milestone_id: null });
                                        }}>
                                            {[...projects, ...(editingTask?.project && !projects.some(p => p.id === editingTask.project.id) ? [editingTask.project] : [])]
                                                .map(p => <Option key={p.id} value={p.id}>{p.title || p.name}</Option>)}
                                        </Select>
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="milestone_id" label="Milestone" validateStatus={milestoneError ? 'error' : undefined} help={milestoneError || undefined}>
                                        <Select allowClear placeholder="Chọn milestone..." disabled={!selectedProject}>
                                            {milestones.map((m: any) =>
                                                <Option key={m.id} value={m.id}>{m.title}</Option>
                                            )}
                                        </Select>
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Row gutter={16}>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="assignee_id" label="Giao cho ai?">
                                        <Select showSearch optionFilterProp="children">
                                            {users.map(u => <Option key={u.id} value={u.id}>{u.full_name} ({u.username})</Option>)}
                                        </Select>
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="due_date" label="Hạn chót (Sẽ nhắc nhở)">
                                        <DatePicker showTime format="DD/MM/YYYY HH:mm" style={{ width: '100%' }} />
                                    </Form.Item>
                                </Col>
                            </Row>
                            <Row gutter={16}>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="estimated_cost" label="Chi phí dự toán (đ)">
                                        <Input type="number" />
                                    </Form.Item>
                                </Col>
                                <Col xs={24} sm={12}>
                                    <Form.Item name="actual_cost" label="Chi phí thực tế (đ)">
                                        <Input type="number" />
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Form.Item name="cost_note" label="Ghi chú chi phí"><Input.TextArea rows={2} /></Form.Item>
                        </>
                    )}
                </Form>
            </Modal>
        </div>
    );
};

export default TasksPage;
