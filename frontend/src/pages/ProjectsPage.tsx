import React, { useEffect, useState, useMemo } from 'react';
import { Card, Table, Button, Tag, Modal, Form, Input, InputNumber, Select, DatePicker, message, Row, Col, Progress, List, Avatar, Tooltip, Space, Radio, Typography, Dropdown, Menu } from 'antd';
import { PlusOutlined, DeleteOutlined, EditOutlined, FolderOutlined, ProjectOutlined, CheckCircleOutlined, ClockCircleOutlined, AppstoreOutlined, BarsOutlined, UserOutlined, EllipsisOutlined, SearchOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PROJECT_STATUS_COLORS, getApiErrorMessage, projectStatusLabel } from '../utils/projectLabels';
import { countProjectAttention, filterProjectList, getProjectAttentionKind, ProjectAttentionFilter, parseAttentionParam, withAttentionParam } from '../utils/projectListFilters';
import { getProjectProgress } from '../utils/projectProgress';
import { brandColors, TEXT_MUTED_AA } from '../theme/brand';
import api from '../utils/api';
import dayjs from 'dayjs';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import ProjectsDashboard from '../components/projects/ProjectsDashboard';

const { Option } = Select;
const { Title, Text } = Typography;

const ProjectsPage: React.FC = () => {
    const [projects, setProjects] = useState<any[]>([]);
    const [managers, setManagers] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);

    // Modal state
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingProject, setEditingProject] = useState<any>(null);
    const [form] = Form.useForm();

    // UI State
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
    const [searchText, setSearchText] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('ALL');
    const [filterType, setFilterType] = useState<string>('ALL'); // Add Type Filter
    // Lối tắt "cần chú ý" lưu trên URL (?attention=overdue|due_soon) để chia sẻ/quay lại được.
    const [searchParams, setSearchParams] = useSearchParams();
    const attentionFilter = parseAttentionParam(searchParams.get('attention'));
    const setAttentionFilter = (
        next: ProjectAttentionFilter | ((prev: ProjectAttentionFilter) => ProjectAttentionFilter),
    ) => {
        const value = typeof next === 'function' ? next(attentionFilter) : next;
        setSearchParams(withAttentionParam(searchParams, value), { replace: true });
    };

    // TEXT_MUTED_AA (#64748B) đạt 4.5:1 trên nền trắng.
    const emptyCell = <span style={{ color: TEXT_MUTED_AA }}>—</span>;

    const navigate = useNavigate();
    const isMobile = useMobile();
    const { canView, canCreate, canUpdate, canDelete, canViewCost } = usePermission('PROJECTS');
    const [allTasks, setAllTasks] = useState<any[]>([]);
    const [tasksError, setTasksError] = useState(false);

    const fetchData = async () => {
        if (!canView) {
            setProjects([]);
            setManagers([]);
            return;
        }
        setLoading(true);
        try {
            const [resProjects, resUsers, resTasks] = await Promise.all([
                api.get('/projects'),
                api.get('/lookups/users').catch(() => ({ data: [] })),
                api.get('/tasks').catch(() => null)
            ]);
            setTasksError(!resTasks || !Array.isArray(resTasks.data));
            setAllTasks(resTasks && Array.isArray(resTasks.data) ? resTasks.data : []);
            setProjects(resProjects.data);
            setManagers(resUsers.data);
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể tải danh sách dự án')); }
        finally { setLoading(false); }
    };

    useEffect(() => {
        if (!canView) return;
        fetchData();
    }, [canView]);

    const handleSave = async (values: any) => {
        if (!(editingProject ? canUpdate : canCreate)) return;
        try {
            const payload = {
                ...values,
                start_date: values.start_date ? values.start_date.toISOString() : null,
                end_date: values.end_date ? values.end_date.toISOString() : null
            };

            if (editingProject) {
                await api.put(`/projects/${editingProject.id}`, payload);
                message.success('Đã cập nhật dự án');
            } else {
                await api.post('/projects', payload);
                message.success('Đã tạo dự án');
            }
            setIsModalOpen(false);
            fetchData();
        } catch (e) { message.error(getApiErrorMessage(e, 'Không thể lưu dự án')); }
    };

    const handleDelete = (id: number) => {
        if (!canDelete) return;
        Modal.confirm({
            title: 'Xác nhận xoá dự án',
            content: 'Bạn có chắc muốn xoá dự án này không?',
            okText: 'Xoá',
            okType: 'danger',
            cancelText: 'Huỷ',
            onOk: async () => {
                try {
                    await api.delete(`/projects/${id}`);
                    message.success('Đã xoá dự án');
                    fetchData();
                } catch (e) { message.error(getApiErrorMessage(e, 'Không thể xoá')); }
            }
        });
    };

    // Calculate Statistics
    const stats = useMemo(() => {
        return {
            total: projects.length,
            active: projects.filter(p => p.status === 'ACTIVE').length,
            completed: projects.filter(p => p.status === 'COMPLETED').length,
            planning: projects.filter(p => p.status === 'PLANNING').length,
        };
    }, [projects]);

    // Mốc đầu ngày địa phương dùng chung cho đếm, lọc và tô màu trễ hạn
    const [todayStartMs, setTodayStartMs] = useState<number>(() => dayjs().startOf('day').valueOf());

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;

        const scheduleMidnightRefresh = () => {
            if (timer) clearTimeout(timer);
            const now = dayjs();
            const currentDayStart = now.startOf('day').valueOf();
            setTodayStartMs((prev) => (prev === currentDayStart ? prev : currentDayStart));
            const msUntilMidnight = now.add(1, 'day').startOf('day').diff(now) + 100;
            timer = setTimeout(scheduleMidnightRefresh, Math.max(1000, msUntilMidnight));
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                scheduleMidnightRefresh();
            }
        };

        scheduleMidnightRefresh();
        document.addEventListener('visibilitychange', handleVisibilityChange);
        return () => {
            if (timer) clearTimeout(timer);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, []);

    const attentionNow = useMemo(() => new Date(todayStartMs), [todayStartMs]);

    const baseFilteredProjects = useMemo(() => {
        return filterProjectList(projects, {
            searchText,
            filterStatus,
            filterType,
            attentionFilter: 'ALL',
            now: attentionNow,
        });
    }, [projects, searchText, filterStatus, filterType, attentionNow]);

    const attentionCounts = useMemo(
        () => countProjectAttention(baseFilteredProjects, attentionNow),
        [baseFilteredProjects, attentionNow],
    );

    // Filter projects
    const filteredProjects = useMemo(() => {
        return filterProjectList(baseFilteredProjects, {
            searchText: '',
            filterStatus: 'ALL',
            filterType: 'ALL',
            attentionFilter,
            now: attentionNow,
        });
    }, [baseFilteredProjects, attentionFilter, attentionNow]);

    const hasActiveFilter = Boolean(
        searchText.trim() || filterStatus !== 'ALL' || filterType !== 'ALL' || attentionFilter !== 'ALL'
    );

    // Generate Avatar initial
    const getInitials = (name?: string) => {
        if (!name) return '?';
        const parts = name.split(' ');
        if (parts.length > 1) return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
        return name.substring(0, 2).toUpperCase();
    };

    // Calculate progress based on real tasks via shared helper
    const getProgress = (p: any) => getProjectProgress(p);

    const columns = [
        {
            title: 'Tên dự án',
            dataIndex: 'title',
            ellipsis: { showTitle: false },
            render: (t: string, r: any) => (
                <div
                    style={{ cursor: 'pointer', color: brandColors.navy, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}
                    onClick={() => navigate(`/projects/${r.id}`)}
                >
                    <FolderOutlined style={{ flexShrink: 0 }} />
                    {r.project_type === 'SO_PROJECT' && (
                        <Tag color="magenta" style={{ border: 'none', background: '#fff0f6', color: '#eb2f96', marginRight: 0, flexShrink: 0 }}>Đơn hàng</Tag>
                    )}
                    <Tooltip title={t} placement="topLeft">
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>
                            {t || '—'}
                        </span>
                    </Tooltip>
                </div>
            )
        },
        {
            title: 'Người quản lý',
            dataIndex: 'manager',
            width: 190,
            ellipsis: { showTitle: false },
            render: (u: any) => u?.full_name ? (
                <Tooltip title={u.full_name} placement="topLeft">
                    <Space size={6} style={{ minWidth: 0 }}>
                        <Avatar size="small" style={{ backgroundColor: brandColors.navy, flexShrink: 0 }}>{getInitials(u.full_name)}</Avatar>
                        <Text ellipsis>{u.full_name}</Text>
                    </Space>
                </Tooltip>
            ) : emptyCell
        },
        {
            title: 'Trạng thái',
            dataIndex: 'status',
            width: 130,
            render: (s: string) => <Tag color={PROJECT_STATUS_COLORS[s] || 'default'}>{projectStatusLabel(s)}</Tag>
        },
        {
            title: 'Thời gian thực hiện',
            width: 165,
            render: (r: any) => {
                if (!r.start_date && !r.end_date) return emptyCell;
                const overdue = getProjectAttentionKind(r, attentionNow) === 'overdue';
                return (
                    <span style={{ fontSize: 13, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', color: TEXT_MUTED_AA }}>
                        {r.start_date ? dayjs(r.start_date).format('DD/MM/YY') : '—'} →{' '}
                        <span style={{ color: overdue ? '#DC2626' : TEXT_MUTED_AA, fontWeight: overdue ? 500 : 400 }}>
                            {r.end_date ? dayjs(r.end_date).format('DD/MM/YY') : '—'}
                        </span>
                    </span>
                );
            }
        },
        {
            title: 'Tiến độ',
            width: 160,
            render: (r: any) => {
                const progress = getProgress(r);
                if (!progress.hasTasks && r.status !== 'COMPLETED') {
                    return <Text style={{ fontSize: 13, color: TEXT_MUTED_AA }}>{progress.label}</Text>;
                }
                return (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Progress
                            percent={progress.percent}
                            size="small"
                            showInfo={false}
                            strokeColor={progress.percent === 100 ? '#52c41a' : brandColors.navy}
                            status={r.status === 'ACTIVE' && progress.percent < 100 ? 'active' : 'normal'}
                            style={{ flex: 1, margin: 0, minWidth: 64 }}
                        />
                        <Text style={{ fontSize: 13, fontWeight: 500, fontVariantNumeric: 'tabular-nums', minWidth: 36, textAlign: 'right', color: progress.percent === 100 ? '#15803D' : '#1E293B' }}>
                            {progress.label}
                        </Text>
                    </div>
                );
            }
        },
        {
            title: '', key: 'action', width: 60, align: 'right' as const,
            render: (r: any) => {
                const menu = (
                    <Menu>
                        {canUpdate && <Menu.Item key="1" icon={<EditOutlined />} onClick={() => {
                            setEditingProject(r);
                            form.setFieldsValue({
                                ...r,
                                budget: r.budget !== undefined && r.budget !== null ? Number(r.budget) : undefined,
                                member_ids: Array.isArray(r.members) ? r.members.map((m: any) => m.id) : [],
                                start_date: r.start_date ? dayjs(r.start_date) : null,
                                end_date: r.end_date ? dayjs(r.end_date) : null
                            });
                            setIsModalOpen(true);
                        }}>
                            Chỉnh sửa dự án
                        </Menu.Item>}
                        {canUpdate && canDelete && <Menu.Divider />}
                        {canDelete && <Menu.Item key="2" danger icon={<DeleteOutlined />} onClick={() => handleDelete(r.id)}>
                            Xoá dự án
                        </Menu.Item>}
                    </Menu>
                );
                return (
                    <div onClick={(e) => e.stopPropagation()}>
                        <Dropdown overlay={menu} trigger={['click']}>
                            <Button type="text" icon={<EllipsisOutlined style={{ fontSize: 18 }} />} />
                        </Dropdown>
                    </div>
                );
            }
        }
    ];

    return (
        <div style={{ paddingBottom: 24 }}>
            {!canView && (
                <Card bordered={false} style={{ marginBottom: 16, borderRadius: 16 }}>
                    <Text style={{ color: TEXT_MUTED_AA }}>Cần quyền PROJECTS:view để xem danh sách dự án.</Text>
                </Card>
            )}
            <ProjectsDashboard projects={projects} tasks={allTasks} canViewCost={canViewCost} tasksError={tasksError} />

            {/* Main Content Card */}
            <Card
                bordered={false}
                style={{ borderRadius: 16, boxShadow: '0 4px 16px rgba(0,0,0,0.03)' }}
                bodyStyle={{ padding: isMobile ? '16px' : '20px 24px' }}
            >
                {/* Toolbar */}
                <div style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', flex: '1 1 auto' }}>
                        <Input
                            allowClear
                            prefix={<SearchOutlined style={{ color: TEXT_MUTED_AA }} />}
                            placeholder="Tìm dự án..."
                            aria-label="Tìm dự án"
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            style={{ width: isMobile ? '100%' : 220 }}
                        />
                        <Select
                            value={filterType}
                            aria-label="Lọc theo loại dự án"
                            style={{ width: isMobile ? 'calc(50% - 4px)' : 140 }}
                            onChange={(val) => setFilterType(val)}
                        >
                            <Option value="ALL">Tất cả loại</Option>
                            <Option value="SO_PROJECT">Theo đơn hàng</Option>
                            <Option value="GENERAL">Dự án chung</Option>
                        </Select>
                        <Select
                            value={filterStatus}
                            aria-label="Lọc theo trạng thái"
                            style={{ width: isMobile ? 'calc(50% - 4px)' : 155 }}
                            onChange={(val) => setFilterStatus(val)}
                        >
                            <Option value="ALL">Mọi trạng thái</Option>
                            <Option value="PLANNING">{projectStatusLabel('PLANNING')}</Option>
                            <Option value="ACTIVE">{projectStatusLabel('ACTIVE')}</Option>
                            <Option value="COMPLETED">{projectStatusLabel('COMPLETED')}</Option>
                            <Option value="ON_HOLD">{projectStatusLabel('ON_HOLD')}</Option>
                            <Option value="CANCELLED">{projectStatusLabel('CANCELLED')}</Option>
                            <Option value="ARCHIVED">{projectStatusLabel('ARCHIVED')}</Option>
                        </Select>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginLeft: 'auto' }}>
                        <Radio.Group value={viewMode} onChange={(e) => setViewMode(e.target.value)} buttonStyle="solid">
                            <Radio.Button value="grid" aria-label="Chế độ thẻ"><AppstoreOutlined /></Radio.Button>
                            <Radio.Button value="list" aria-label="Chế độ bảng"><BarsOutlined /></Radio.Button>
                        </Radio.Group>
                        {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => {
                            setEditingProject(null);
                            form.resetFields();
                            setIsModalOpen(true);
                        }}>
                            Tạo dự án
                        </Button>}
                    </div>
                </div>

                {/* Dải lối tắt cần chú ý */}
                <div style={{ marginBottom: 16, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }} role="group" aria-label="Lối tắt theo hạn dự án">
                    {([
                        { key: 'ALL', label: 'Tất cả', count: attentionCounts.all },
                        { key: 'OVERDUE', label: 'Trễ hạn', count: attentionCounts.overdue, accent: '#DC2626' },
                        { key: 'DUE_SOON', label: 'Sắp đến hạn', count: attentionCounts.dueSoon, accent: brandColors.orangeDark },
                    ] as Array<{ key: ProjectAttentionFilter; label: string; count: number; accent?: string }>).map((item) => {
                        const active = attentionFilter === item.key;
                        return (
                            <Button
                                key={item.key}
                                size="small"
                                aria-pressed={active}
                                onClick={() => {
                                    if (item.key === 'ALL') {
                                        setAttentionFilter('ALL');
                                    } else {
                                        setAttentionFilter((prev) => (prev === item.key ? 'ALL' : item.key));
                                    }
                                }}
                                style={{
                                    borderRadius: 999,
                                    background: '#FFFFFF',
                                    borderColor: active ? brandColors.navy : '#E2E8F0',
                                    color: active ? brandColors.navy : '#334155',
                                    fontWeight: active ? 600 : 400,
                                    boxShadow: active ? `inset 0 0 0 1px ${brandColors.navy}` : 'none',
                                    fontVariantNumeric: 'tabular-nums',
                                }}
                            >
                                <span>{item.label}</span>
                                <span
                                    style={{
                                        marginLeft: 6,
                                        color: active
                                            ? brandColors.navy
                                            : item.accent && item.count > 0
                                                ? item.accent
                                                : TEXT_MUTED_AA,
                                        fontWeight: 600,
                                    }}
                                >
                                    ({item.count})
                                </span>
                            </Button>
                        );
                    })}
                </div>

                {/* Content View */}
                {viewMode === 'list' ? (
                    <Table
                        dataSource={filteredProjects}
                        columns={columns}
                        rowKey="id"
                        loading={loading}
                        pagination={{ pageSize: 15 }}
                        locale={{ emptyText: <span style={{ color: TEXT_MUTED_AA }}>{hasActiveFilter ? 'Không có dự án khớp bộ lọc' : 'Chưa có dự án nào'}</span> }}
                        onRow={(record) => ({
                            onClick: () => navigate(`/projects/${record.id}`)
                        })}
                        style={{ cursor: 'pointer' }}
                        scroll={{ x: 860 }}
                    />
                ) : (
                    <List
                        grid={{ gutter: 20, xs: 1, sm: 2, md: 3, lg: 3, xl: 4, xxl: 4 }}
                        dataSource={filteredProjects}
                        loading={loading}
                        locale={{ emptyText: <span style={{ color: TEXT_MUTED_AA }}>{hasActiveFilter ? 'Không có dự án khớp bộ lọc' : 'Chưa có dự án nào'}</span> }}
                        renderItem={r => (
                            <List.Item>
                                <Card
                                    hoverable
                                    className="project-card"
                                    onClick={() => navigate(`/projects/${r.id}`)}
                                    style={{ borderRadius: 16, border: '1px solid #f0f0f0', height: '100%', display: 'flex', flexDirection: 'column' }}
                                    bodyStyle={{ padding: 20, flex: 1, display: 'flex', flexDirection: 'column' }}
                                >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
                                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1, minWidth: 0 }}>
                                            <div style={{
                                                width: 48, height: 48, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                                                background: r.project_type === 'SO_PROJECT' ? 'linear-gradient(135deg, #ff7875 0%, #f5222d 100%)' : 'linear-gradient(135deg, #69c0ff 0%, #272F72 100%)',
                                                color: '#fff',
                                                boxShadow: r.project_type === 'SO_PROJECT' ? '0 4px 12px rgba(245,34,45,0.2)' : '0 4px 12px rgba(24,144,255,0.2)'
                                            }}>
                                                <FolderOutlined style={{ fontSize: 24 }} />
                                            </div>
                                            <div style={{ overflow: 'hidden', flex: 1 }}>
                                                <Title level={5} style={{ margin: 0, marginBottom: 4, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: '#1f1f1f', fontWeight: 600 }} title={r.title}>
                                                    {r.title}
                                                </Title>
                                                <Space size={4} wrap>
                                                    {r.project_type === 'SO_PROJECT' && <Tag color="magenta" style={{ border: 'none', background: '#fff0f6', color: '#eb2f96', margin: 0, fontSize: 11 }}>Đơn hàng</Tag>}
                                                    <Text style={{ fontSize: 12, color: TEXT_MUTED_AA, fontVariantNumeric: 'tabular-nums' }}>
                                                        {r.start_date || r.end_date
                                                            ? `${r.start_date ? dayjs(r.start_date).format('DD/MM') : '—'} → ${r.end_date ? dayjs(r.end_date).format('DD/MM') : '—'}`
                                                            : '—'}
                                                    </Text>
                                                </Space>
                                            </div>
                                        </div>
                                    </div>

                                    <div style={{ marginBottom: 16, marginTop: 'auto' }}>
                                        {(() => {
                                            const progress = getProgress(r);
                                            if (!progress.hasTasks && r.status !== 'COMPLETED') {
                                                return (
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                        <Text style={{ fontSize: 13, fontWeight: 500, color: TEXT_MUTED_AA }}>Tiến độ</Text>
                                                        <Text style={{ fontSize: 13, color: TEXT_MUTED_AA }}>{progress.label}</Text>
                                                    </div>
                                                );
                                            }
                                            return (
                                                <>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                                                        <Text style={{ fontSize: 13, fontWeight: 500, color: TEXT_MUTED_AA }}>Tiến độ</Text>
                                                        <Text strong style={{ fontSize: 13, color: progress.percent === 100 ? '#15803D' : brandColors.navy }}>{progress.label}</Text>
                                                    </div>
                                                    <Progress
                                                        percent={progress.percent}
                                                        showInfo={false}
                                                        size="small"
                                                        status={r.status === 'ACTIVE' && progress.percent < 100 ? 'active' : 'normal'}
                                                        strokeColor={progress.percent === 100 ? '#52c41a' : brandColors.navy}
                                                    />
                                                </>
                                            );
                                        })()}
                                    </div>

                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #f0f0f0', paddingTop: 16, marginTop: 8 }}>
                                        <Space size={4}>
                                            <Tooltip title={r.manager?.full_name || 'Chưa có người quản lý'}>
                                                {r.manager ? (
                                                    <Avatar size="small" style={{ backgroundColor: '#272F72', border: '1px solid #fff' }}>{getInitials(r.manager.full_name)}</Avatar>
                                                ) : (
                                                    <Avatar size="small" icon={<UserOutlined />} style={{ border: '1px solid #fff' }} />
                                                )}
                                            </Tooltip>
                                            {(r.members?.length > 0) && (
                                                <Avatar.Group maxCount={3} size="small" maxStyle={{ color: '#f56a00', backgroundColor: '#fde3cf' }}>
                                                    {r.members.map((m: any) => (
                                                        <Tooltip title={m.full_name} key={m.id}>
                                                            <Avatar style={{ backgroundColor: '#87d068', border: '1px solid #fff' }}>{getInitials(m.full_name)}</Avatar>
                                                        </Tooltip>
                                                    ))}
                                                </Avatar.Group>
                                            )}
                                        </Space>
                                        <Tag color={PROJECT_STATUS_COLORS[r.status] || 'default'} style={{ margin: 0, borderRadius: 4, border: 'none', fontWeight: 500 }}>
                                            {projectStatusLabel(r.status)}
                                        </Tag>
                                    </div>
                                </Card>
                            </List.Item>
                        )}
                    />
                )}
            </Card>

            {/* Create/Edit Modal */}
            <Modal
                okText="Lưu"
                cancelText="Huỷ"
                title={editingProject ? "Chỉnh sửa dự án" : "Tạo dự án"}
                open={isModalOpen && (editingProject ? canUpdate : canCreate)}
                onCancel={() => setIsModalOpen(false)}
                onOk={() => form.submit()}
                width={600}
                centered
            >
                <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ status: 'PLANNING', project_type: 'GENERAL' }}>
                    <Form.Item name="title" label="Tên dự án" rules={[{ required: true, message: 'Vui lòng nhập tên dự án' }]}><Input size="large" placeholder="Nhập tên dự án..." /></Form.Item>
                    <Form.Item name="description" label="Mô tả"><Input.TextArea rows={3} placeholder="Mô tả dự án (không bắt buộc)" /></Form.Item>
                    <Row gutter={16}>
                        <Col xs={24} sm={8}>
                            <Form.Item name="status" label="Trạng thái">
                                <Select size="large">
                                    <Option value="PLANNING">{projectStatusLabel('PLANNING')}</Option>
                                    <Option value="ACTIVE">{projectStatusLabel('ACTIVE')}</Option>
                                    <Option value="COMPLETED">{projectStatusLabel('COMPLETED')}</Option>
                                    <Option value="ARCHIVED">{projectStatusLabel('ARCHIVED')}</Option>
                                    <Option value="ON_HOLD">{projectStatusLabel('ON_HOLD')}</Option>
                                    <Option value="CANCELLED">{projectStatusLabel('CANCELLED')}</Option>
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                            <Form.Item name="project_type" label="Loại dự án">
                                <Select size="large">
                                    <Option value="GENERAL">Dự án chung</Option>
                                    <Option value="SO_PROJECT" disabled>Dự án theo đơn hàng</Option>
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={8}>
                            <Form.Item name="manager_id" label="Người quản lý">
                                <Select size="large" showSearch optionFilterProp="children" placeholder="Chọn người quản lý...">
                                    <Option value={null}>Chưa phân công</Option>
                                    {managers.map(u => <Option key={u.id} value={u.id}>{u.full_name}</Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}>
                            <Form.Item name="budget" label="Ngân sách dự kiến (đ)">
                                <InputNumber<number>
                                    size="large"
                                    min={0}
                                    style={{ width: '100%' }}
                                    placeholder="Nhập ngân sách..."
                                    formatter={(value) => `${value ?? ''}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                    parser={(value) => Number(String(value ?? '').replace(/,/g, '')) || 0}
                                />
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={12}>
                            <Form.Item name="member_ids" label="Thành viên">
                                <Select
                                    size="large"
                                    mode="multiple"
                                    allowClear
                                    placeholder="Chọn thành viên..."
                                    optionFilterProp="children"
                                >
                                    {managers.map(u => <Option key={u.id} value={u.id}>{u.full_name}</Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}>
                            <Form.Item name="start_date" label="Ngày bắt đầu">
                                <DatePicker placeholder="Chọn ngày" size="large" style={{ width: '100%' }} format="DD/MM/YYYY" />
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={12}>
                            <Form.Item name="end_date" label="Ngày kết thúc dự kiến">
                                <DatePicker placeholder="Chọn ngày" size="large" style={{ width: '100%' }} format="DD/MM/YYYY" />
                            </Form.Item>
                        </Col>
                    </Row>
                </Form>
            </Modal>

            <style>{`
                .stat-card {
                    box-shadow: 0 10px 20px rgba(0, 0, 0, 0.05) !important;
                    transition: transform 0.3s cubic-bezier(0.25, 0.8, 0.25, 1), box-shadow 0.3s ease;
                }
                .stat-card:hover {
                    transform: translateY(-5px);
                    box-shadow: 0 14px 28px rgba(0, 0, 0, 0.1) !important;
                }
                .stat-total { background: linear-gradient(135deg, #272F72 0%, #0050b3 100%); }
                .stat-active { background: linear-gradient(135deg, #52c41a 0%, #237804 100%); }
                .stat-planning { background: linear-gradient(135deg, #faad14 0%, #ad6800 100%); }
                .stat-completed { background: linear-gradient(135deg, #722ed1 0%, #391085 100%); }
                .stat-bg-blob {
                    position: absolute;
                    width: 120px;
                    height: 120px;
                    border-radius: 50%;
                    filter: blur(25px);
                    right: -20px;
                    bottom: -30px;
                    opacity: 0.2;
                    z-index: 1;
                    mix-blend-mode: overlay;
                }
                .blob-blue { background: #ffffff; }
                .blob-green { background: #ffffff; }
                .blob-orange { background: #ffffff; }
                .blob-purple { background: #ffffff; }

                .project-card {
                    transition: all 0.3s cubic-bezier(0.25, 0.8, 0.25, 1);
                }
                .project-card:hover {
                    transform: translateY(-6px);
                    box-shadow: 0 12px 24px rgba(0,0,0,0.08) !important;
                    border-color: #bae7ff !important;
                }
                
                /* Custom scrollbar for table */
                .ant-table-body::-webkit-scrollbar {
                    height: 8px;
                }
                .ant-table-body::-webkit-scrollbar-thumb {
                    background: #d9d9d9;
                    border-radius: 4px;
                }
            `}</style>
        </div>
    );
};

export default ProjectsPage;
