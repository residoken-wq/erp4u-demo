import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Card, Col, Empty, Progress, Row, Statistic, Table, Tag, Typography } from 'antd';
import { CheckCircleOutlined, ClockCircleOutlined, ExclamationCircleOutlined, ProjectOutlined } from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import {
    budgetVsActual, dashboardCounts, projectsNeedingAttention, tasksOfOpenProjects, workloadByAssignee,
} from '../../utils/taskBoard';
import { TEXT_MUTED_AA } from '../../theme/brand';

const { Text } = Typography;

interface Props {
    projects: any[];
    tasks: any[];
    /** Có quyền xem chi phí (PROJECTS view_cost_price). */
    canViewCost: boolean;
    /** Lỗi khi tải GET /tasks — hiện Alert thay vì số 0. */
    tasksError?: boolean;
}

const fmt = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;

const ProjectsDashboard: React.FC<Props> = ({ projects, tasks, canViewCost, tasksError = false }) => {
    const navigate = useNavigate();
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const tick = () => setNow(new Date());
        const timer = setInterval(tick, 60000);
        const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, []);
    const counts = useMemo(() => dashboardCounts(projects, tasks, now), [projects, tasks, now]);
    const workload = useMemo(() => workloadByAssignee(tasksOfOpenProjects(projects, tasks), now), [projects, tasks, now]);
    const attention = useMemo(() => projectsNeedingAttention(projects, now), [projects, now]);
    const budget = useMemo(() => (canViewCost ? budgetVsActual(projects) : null), [projects, canViewCost]);
    const maxOpen = Math.max(1, ...workload.map(w => w.open));

    const tile = (title: string, value: number, icon: React.ReactNode, color?: string) => (
        <Col xs={12} md={6}>
            <Card bordered={false} style={{ borderRadius: 12 }}>
                <Statistic title={title} value={value} prefix={icon} valueStyle={color ? { color } : undefined} />
            </Card>
        </Col>
    );

    if (tasksError) {
        return (
            <div style={{ marginBottom: 24 }}>
                <Alert type="error" showIcon message="Không tải được danh sách công việc" description="Số liệu dashboard công việc tạm thời không hiển thị. Vui lòng tải lại trang." />
            </div>
        );
    }

    return (
        <div style={{ marginBottom: 24 }}>
            <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
                {tile('Dự án đang chạy', counts.activeProjects, <ProjectOutlined />)}
                {tile('Việc quá hạn', counts.overdueTasks, <ExclamationCircleOutlined />, counts.overdueTasks ? '#cf1322' : undefined)}
                {tile('Việc đến hạn 7 ngày', counts.dueIn7Days, <ClockCircleOutlined />, counts.dueIn7Days ? '#d46b08' : undefined)}
                {tile('Đang ở trạng thái Hoàn thành', counts.doneTasks, <CheckCircleOutlined />, '#389e0d')}
            </Row>
            <Row gutter={[16, 16]}>
                <Col xs={24} lg={12}>
                    <Card bordered={false} title="Khối lượng theo người" style={{ borderRadius: 12 }} bodyStyle={{ maxHeight: 320, overflowY: 'auto' }}>
                        {workload.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: TEXT_MUTED_AA }}>Không có việc đang mở</span>} /> : workload.map(w => (
                            <div key={w.key} style={{ marginBottom: 10 }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <Text>{w.name}</Text>
                                    <Text style={{ color: TEXT_MUTED_AA }}>{w.open} việc{w.overdue ? <Text type="danger"> ({w.overdue} quá hạn)</Text> : null}</Text>
                                </div>
                                <Progress
                                    percent={(w.open / maxOpen) * 100}
                                    success={{ percent: ((w.open - w.overdue) / maxOpen) * 100, strokeColor: '#1677ff' }}
                                    strokeColor="#cf1322" showInfo={false} size="small"
                                />
                            </div>
                        ))}
                    </Card>
                </Col>
                <Col xs={24} lg={12}>
                    <Card bordered={false} title="Dự án cần chú ý" style={{ borderRadius: 12 }} bodyStyle={{ maxHeight: 320, overflowY: 'auto' }}>
                        {attention.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span style={{ color: TEXT_MUTED_AA }}>Không có dự án cần chú ý</span>} /> : (
                            <Table
                                size="small" pagination={false} rowKey="id" dataSource={attention}
                                onRow={r => ({ onClick: () => navigate(`/projects/${r.id}`), style: { cursor: 'pointer' } })}
                                columns={[
                                    { title: 'Dự án', dataIndex: 'title' },
                                    {
                                        title: 'Lý do', key: 'why', width: 150,
                                        render: (_: unknown, r: any) => (
                                            <>
                                                {r.overdueTasks > 0 && <Tag color="red">{r.overdueTasks} việc quá hạn</Tag>}
                                                {r.pastEndDate && <Tag color="orange">Quá ngày kết thúc</Tag>}
                                            </>
                                        ),
                                    },
                                    { title: 'Tiến độ', dataIndex: 'progress', width: 120, render: (p: number) => <Progress percent={p} size="small" /> },
                                ]}
                            />
                        )}
                    </Card>
                </Col>
                {budget && budget.length > 0 && (
                    <Col xs={24}>
                        <Card bordered={false} title="Dự toán và chi phí nhập tay theo công việc" style={{ borderRadius: 12 }}>
                            <Text style={{ color: TEXT_MUTED_AA, display: 'block', marginBottom: 8 }}>Chưa gồm phiếu chi, PO gắn dự án — xem tab Phân tích chi phí của dự án.</Text>
                            <Table
                                size="small" pagination={false} rowKey="id" dataSource={budget} scroll={{ x: 500 }}
                                columns={[
                                    { title: 'Dự án', dataIndex: 'title' },
                                    { title: 'Dự toán', dataIndex: 'estimated', align: 'right' as const, render: (v: number) => fmt(v) },
                                    { title: 'Chi phí nhập tay', dataIndex: 'actual', align: 'right' as const, render: (v: number, r: any) => <Text type={v > r.estimated && r.estimated > 0 ? 'danger' : undefined}>{fmt(v)}</Text> },
                                    {
                                        title: 'Đã dùng', key: 'used', width: 160,
                                        render: (_: unknown, r: any) => r.estimated > 0
                                            ? <Progress percent={Math.round((r.actual / r.estimated) * 100)} size="small" status={r.actual > r.estimated ? 'exception' : 'normal'} />
                                            : '-',
                                    },
                                ]}
                            />
                        </Card>
                    </Col>
                )}
            </Row>
        </div>
    );
};

export default ProjectsDashboard;
