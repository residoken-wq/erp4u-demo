import React, { useEffect, useState } from 'react';
import { Card, Table, Button, Tag, Tabs, Descriptions, Modal, Form, Input, DatePicker, message, Row, Col, Progress, Select, Typography, Space, Avatar, Tooltip, Popconfirm, Segmented } from 'antd';
import { PlusOutlined, ArrowLeftOutlined, EditOutlined, DeleteOutlined, WalletOutlined, DollarOutlined, LineChartOutlined, UserOutlined, ProjectOutlined } from '@ant-design/icons';
import { useParams, useNavigate } from 'react-router-dom';
import {
    PROJECT_STATUS_COLORS,
    formatProjectCost,
    getApiErrorMessage,
    getTaskEditAccess,
    isTaskOverdue,
    projectStatusLabel,
    taskStatusColor,
} from '../utils/projectLabels';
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
    const isMobile = useMobile();
    const { canCreate, canUpdate, canDelete } = usePermission('PROJECTS');
    const currentUser = (() => {
        try { return JSON.parse(localStorage.getItem('user') || '{}'); }
        catch { return {}; }
    })();

    const [project, setProject] = useState<any>(null);
    const [taskView, setTaskView] = useState<'list' | 'kanban'>(() => (localStorage.getItem('tasks_view_mode') === 'kanban' ? 'kanban' : 'list'));
    const { canView: canViewProjects, canUpdate: canUpdateProjects } = usePermission('PROJECTS');
    const [costSummary, setCostSummary] = useState<any>(null);
    const [milestones, setMilestones] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [updatingTaskId, setUpdatingTaskId] = useState<number | null>(null);

    // Task Modal
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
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
    const currentIdRef = React.useRef(id);
    currentIdRef.current = id;

    const fetchProject = async () => {
        // Callback trễ của dự án cũ (vd. lưu Kanban xong sau khi đã chuyển dự án) không được huỷ lượt tải của dự án mới.
        if (id !== currentIdRef.current) return;
        const seq = ++fetchSeq.current;
        const pid = id;
        const stale = () => seq !== fetchSeq.current || pid !== currentIdRef.current;
        setLoading(true);
        try {
            const [resProject, resUsers, resCostSummary] = await Promise.all([
                api.get(`/projects/${id}`),
                api.get('/lookups/users').catch(() => ({ data: [] })),
                api.get(`/projects/${id}/cost-summary`).catch(() => ({ data: null }))
            ]);
            if (stale()) return;
            setProject(resProject.data);
            setMilestones(resProject.data.milestones || []);
            setUsers(resUsers.data);
            setCostSummary(resCostSummary.data ?? null);
        } catch (e) { if (!stale()) message.error(getApiErrorMessage(e, 'Không thể tải dữ liệu dự án')); }
        if (!stale()) setLoading(false);
    };

    useEffect(() => {
        setProject(null);
        setMilestones([]);
        setCostSummary(null);
        setIsTaskModalOpen(false);
        setEditingTask(null);
        taskForm.resetFields();
        setIsMilestoneModalOpen(false);
        setEditingMilestone(null);
        milestoneForm.resetFields();
        setIsMembersModalOpen(false);
        membersForm.resetFields();
        setUpdatingTaskId(null);
        fetchProject();
        return () => { fetchSeq.current++; };
    }, [id]);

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

    const handleQuickTaskStatusChange = async (taskId: number, status: string) => {
        setUpdatingTaskId(taskId);
        try {
            await api.put(`/tasks/${taskId}`, { status });
            message.success('Đã cập nhật trạng thái');
            fetchProject();
        } catch (e) {
            message.error(getApiErrorMessage(e, 'Không thể cập nhật trạng thái'));
        } finally {
            setUpdatingTaskId(null);
        }
    };

    const handleSaveTask = async (values: any) => {
        const pid = id;
        try {
            if (editingTask && taskEditingAccess.isLimitedAssigneeEdit) {
                await api.put(`/tasks/${editingTask.id}`, {
                    status: values.status,
                    description: values.description,
                });
                message.success('Đã cập nhật công việc');
                if (pid !== currentIdRef.current) return;
                setIsTaskModalOpen(false);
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
                await api.put(`/tasks/${editingTask.id}`, payload);
                message.success('Đã cập nhật công việc');
            } else {
                await api.post('/tasks', payload);
                message.success('Đã tạo công việc');
            }
            
            if (pid !== currentIdRef.current) return;
            setIsTaskModalOpen(false);
            taskForm.resetFields();
            fetchProject(); // Reload to see new task
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể lưu công việc')); }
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
                            ) : <Text type="secondary">Chưa phân công</Text>}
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
                                        onClick={() => project.sales_order?.id && navigate(`/sales?order=${project.sales_order.id}`)}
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
                                <span style={{ color: '#999', fontSize: 13 }}>Chỉ người quản lý có quyền truy cập</span>
                            )}
                        </Descriptions.Item>
                        <Descriptions.Item label="Mô tả" span={isMobile ? 1 : 2}>
                            <div style={{ whiteSpace: 'pre-wrap', color: '#555' }}>{project.description || <span style={{ fontStyle: 'italic', color: '#ccc' }}>Chưa có mô tả.</span>}</div>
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
            key: 'tasks', label: `Công việc (${project.tasks?.length || 0})`,
            children: (
                <div style={{ animation: 'fadeIn 0.3s' }}>
                    <div style={{ marginBottom: 16, display: 'flex', justifyContent: 'space-between' }}>
                        <Segmented value={taskView} onChange={v => { setTaskView(v as 'list' | 'kanban'); localStorage.setItem('tasks_view_mode', String(v)); }} options={[{ label: 'Danh sách', value: 'list' }, { label: 'Kanban', value: 'kanban' }]} />
                        {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingTask(null); taskForm.resetFields(); setIsTaskModalOpen(true); }}>Thêm công việc</Button>}
                    </div>
                    {taskView === 'kanban' ? (
                        <TaskKanbanBoard
                            tasks={project.tasks || []}
                            users={users}
                            currentUserId={currentUser?.id}
                            canUpdate={canUpdateProjects}
                            canViewAll={canViewProjects}
                            fixedProjectId={project.id}
                            onOpenTask={(r) => {
                                setEditingTask(r);
                                taskForm.setFieldsValue({
                                    ...r,
                                    start_date: r.start_date ? dayjs(r.start_date) : null,
                                    due_date: r.due_date ? dayjs(r.due_date) : null
                                });
                                setIsTaskModalOpen(true);
                            }}
                            onReload={() => fetchProject()}
                            onStatusChanged={() => fetchProject()}
                        />
                    ) : (
                    <Table
                        dataSource={project.tasks || []}
                        rowKey="id"
                        scroll={{ x: 1000 }}
                        columns={[
                            { title: 'Công việc', dataIndex: 'title', render: (t) => <Text strong>{t}</Text> },
                            {
                                title: 'Trạng thái', dataIndex: 'status', width: 150,
                                render: (s: string, r: any) => {
                                    const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                                    if (access.canChangeStatus) {
                                        return (
                                            <Select
                                                size="small"
                                                value={s}
                                                loading={updatingTaskId === r.id}
                                                style={{ width: 132 }}
                                                onChange={(val) => handleQuickTaskStatusChange(r.id, val)}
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
                            { title: 'Người phụ trách', dataIndex: 'assignee', render: (u: any) => u?.full_name ? <Space><Avatar size="small" icon={<UserOutlined />} />{u.full_name}</Space> : '-' },
                            {
                                title: 'Chi phí dự toán', dataIndex: 'estimated_cost',
                                render: (c: any) => {
                                    const formatted = formatProjectCost(c);
                                    return formatted === '-' ? '-' : <Text type="secondary">{formatted}</Text>;
                                }
                            },
                            {
                                title: 'Chi phí thực tế', dataIndex: 'actual_cost',
                                render: (c: any) => {
                                    const formatted = formatProjectCost(c);
                                    return formatted === '-' ? '-' : <Text type="danger">{formatted}</Text>;
                                }
                            },
                            { title: 'Ngày bắt đầu', dataIndex: 'start_date', render: (d: string) => d ? dayjs(d).format('DD/MM/YY') : '-' },
                            {
                                title: 'Hạn hoàn thành', dataIndex: 'due_date',
                                render: (d: string, r: any) => d ? (
                                    <span style={{ color: isTaskOverdue(d, r.status) ? 'red' : 'inherit' }}>
                                        {dayjs(d).format('DD/MM/YY')}
                                    </span>
                                ) : '-'
                            },
                            {
                                title: 'Thao tác',
                                key: 'timer',
                                width: 140,
                                align: 'right' as const,
                                render: (r: any) => {
                                    const access = getTaskEditAccess(r, currentUser?.id, canUpdate);
                                    return (
                                        <div style={{ display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-end' }}>
                                            <TaskTimer taskId={r.id} />
                                            {access.canChangeStatus && (
                                                <Button type="text" size="small" icon={<EditOutlined style={{ color: '#272F72' }} />} onClick={() => {
                                                    setEditingTask(r);
                                                    taskForm.setFieldsValue({
                                                        ...r,
                                                        start_date: r.start_date ? dayjs(r.start_date) : null,
                                                        due_date: r.due_date ? dayjs(r.due_date) : null
                                                    });
                                                    setIsTaskModalOpen(true);
                                                }} />
                                            )}
                                        </div>
                                    );
                                }
                            }
                        ]}
                    />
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
                                    { title: 'Chi phí dự toán', dataIndex: 'estimated_cost', align: 'right', render: (c: number) => <Text type="secondary">{c != null ? `${Number(c).toLocaleString()} đ` : '—'}</Text> },
                                    { title: 'Chi phí thực tế', dataIndex: 'actual_cost', align: 'right', render: (c: number) => <Text strong type="danger">{c != null ? `${Number(c).toLocaleString()} đ` : '—'}</Text> },
                                ]}
                            />
                        </>
                    ) : (
                        <div style={{ textAlign: 'center', padding: 60, background: '#fafafa', borderRadius: 8, color: '#888' }}>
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
                    <div style={{ width: 48, height: 48, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: 'linear-gradient(135deg, #272F72 0%, #0050b3 100%)', color: '#fff', boxShadow: '0 4px 12px rgba(24,144,255,0.3)' }}>
                        <ProjectOutlined style={{ fontSize: 24 }} />
                    </div>
                    <div>
                        <Title level={4} style={{ margin: 0 }}>{project.title}</Title>
                        {project.project_type === 'SO_PROJECT' && <Tag color="magenta" style={{ marginTop: 4, border: 'none', background: '#fff0f6', color: '#eb2f96' }}>Đơn hàng</Tag>}
                    </div>
                </div>

                <Tabs defaultActiveKey="overview" items={items} tabBarStyle={{ marginBottom: 24 }} />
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

            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title={editingTask ? "Chỉnh sửa công việc" : "Thêm công việc"}
                open={isTaskModalOpen && (editingTask ? taskEditingAccess.canChangeStatus : canCreate)}
                onCancel={() => setIsTaskModalOpen(false)}
                onOk={() => taskForm.submit()}
                width={600}
                centered
            >
                <Form form={taskForm} layout="vertical" onFinish={handleSaveTask} initialValues={{ status: 'TODO', priority: 'MEDIUM' }}>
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
            </Modal>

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
                    <p style={{ color: '#888', fontSize: 13, marginTop: -8 }}>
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
