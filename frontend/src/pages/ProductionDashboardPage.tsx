import React, { useEffect, useState } from 'react';
import { Alert, Card, Row, Col, Statistic, Table, Tag, Progress, Spin, Divider, Empty, Tabs } from 'antd';
import {
    DashboardOutlined, CheckCircleOutlined, ClockCircleOutlined,
    WarningOutlined, TruckOutlined, ExperimentOutlined, ShopOutlined,
} from '@ant-design/icons';
import api from '../utils/api';
import usePermission from '../hooks/usePermission';
import { classifyProductionListError } from '../utils/productionOrderHelpers';
import { classifyListError } from '../utils/fetchFallback';
import { planDaysLate, summarizePlans, summarizePurchases } from '../utils/productionFigures';
import { formatVnDate } from '../utils/dateUtils';

interface AssignmentSummary {
    active_count: number;
    completed_count: number;
    total_count: number;
    total_assigned_qty: number;
    total_completed_qty: number;
    recent: any[];
}

const EMPTY_ASSIGNMENT_SUMMARY: AssignmentSummary = {
    active_count: 0,
    completed_count: 0,
    total_count: 0,
    total_assigned_qty: 0,
    total_completed_qty: 0,
    recent: [],
};

const normalizeAssignmentSummary = (data: any): AssignmentSummary => {
    if (Array.isArray(data)) {
        return {
            active_count: data.filter(a => ['ASSIGNED', 'IN_PROGRESS'].includes(a.status)).length,
            completed_count: data.filter(a => a.status === 'COMPLETED').length,
            total_count: data.length,
            total_assigned_qty: data.reduce((s, a) => s + Number(a.assigned_quantity || 0), 0),
            total_completed_qty: data.reduce((s, a) => s + Number(a.completed_quantity || 0), 0),
            recent: data.slice(0, 20),
        };
    }
    if (data && typeof data === 'object') {
        return {
            active_count: Number(data.active_count || 0),
            completed_count: Number(data.completed_count || 0),
            total_count: Number(data.total_count || 0),
            total_assigned_qty: Number(data.total_assigned_qty || 0),
            total_completed_qty: Number(data.total_completed_qty || 0),
            recent: Array.isArray(data.recent) ? data.recent : [],
        };
    }
    return EMPTY_ASSIGNMENT_SUMMARY;
};

const PLAN_STATUS: Record<string, { label: string; color: string }> = {
    DRAFT: { label: 'Khởi tạo', color: 'default' },
    PENDING_APPROVAL: { label: 'Chờ duyệt', color: 'default' },
    WAITING_VENDOR: { label: 'Chờ giao gia công', color: 'orange' },
    MATERIAL_PREP: { label: 'Chuẩn bị NPL', color: 'blue' },
    IN_PRODUCTION: { label: 'Đang sản xuất', color: 'cyan' },
    QC: { label: 'Đang QC', color: 'geekblue' },
    READY_TO_SHIP: { label: 'Sẵn sàng giao', color: 'purple' },
    RECEIVING: { label: 'Đang nhận', color: 'purple' },
    RECONCILIATION: { label: 'Đối soát', color: 'purple' },
    CLOSED: { label: 'Hoàn thành', color: 'green' },
    COMPLETED: { label: 'Hoàn thành', color: 'green' },
};

const ProductionDashboardPage: React.FC = () => {
    const { canView: canViewPurchasing } = usePermission('PURCHASE');
    const [loading, setLoading] = useState(true);
    const [plans, setPlans] = useState<any[]>([]);
    const [pos, setPOs] = useState<any[]>([]);
    const [poUnavailableMessage, setPoUnavailableMessage] = useState<string | null>(null);
    const [qcSummary, setQcSummary] = useState<any>(null);
    const [assignmentSummary, setAssignmentSummary] = useState<AssignmentSummary>(EMPTY_ASSIGNMENT_SUMMARY);
    const [assignmentsLockedMessage, setAssignmentsLockedMessage] = useState<string | null>(null);

    const fetchDashboard = async () => {
        setLoading(true);
        try {
            const [plansRes, posRes, qcRes, assignRes] = await Promise.all([
                api.get('/planning?lite=1&projection=dashboard').catch(error => {
                    console.error(error);
                    return null;
                }),
                canViewPurchasing
                    ? api.get('/purchasing?lite=1&projection=dashboard').then(({ data }) => ({ data, unavailableMessage: null })).catch(classifyListError)
                    : Promise.resolve({ data: [], unavailableMessage: null }),
                api.get('/qc/summary').catch(() => ({ data: null })),
                api.get('/production/assignments?summary=1')
                    .then(({ data }) => ({ data, lockedMessage: null }))
                    .catch(classifyProductionListError)
            ]);
            setPoUnavailableMessage(posRes.unavailableMessage);
            if (plansRes) {
                setPlans(Array.isArray(plansRes.data) ? plansRes.data : []);
                setPOs(Array.isArray(posRes.data) ? posRes.data : []);
                setQcSummary(qcRes.data);
            }
            if (plansRes || assignRes.lockedMessage) {
                setAssignmentSummary(normalizeAssignmentSummary(assignRes.data));
                setAssignmentsLockedMessage(assignRes.lockedMessage);
            }
        } catch (e) { console.error(e); }
        setLoading(false);
    };

    useEffect(() => { fetchDashboard(); }, []);

    if (loading) return <Spin size="large" style={{ display: 'block', margin: '100px auto' }} />;

    // --- COMPUTE METRICS ---
    const planSummary = summarizePlans(plans);
    const purchaseSummary = summarizePurchases(pos);
    // Kế hoạch quá hạn đứng đầu, kể cả khi còn chờ xưởng, để số trên thẻ đối chiếu được với bảng.
    const listedPlans = [...new Set([...planSummary.overdue, ...planSummary.running, ...planSummary.finished])].slice(0, 20);

    const formatPoAmount = (value: string | number) =>
        poUnavailableMessage ? '—' : Number(value).toLocaleString() + ' ₫';

    // Assignment metrics
    const totalAssignedQty = assignmentSummary.total_assigned_qty;
    const totalCompletedQty = assignmentSummary.total_completed_qty;

    const poStatusColor = (s: string) => {
        switch (s) {
            case 'COMPLETED': case 'DELIVERED': return 'green';
            case 'ORDERED': case 'CONFIRMED': return 'blue';
            case 'PARTIAL_DELIVERED': return 'orange';
            case 'CANCELLED': return 'red';
            default: return 'default';
        }
    };

    return (
        <div>
            <h2 style={{ marginBottom: 16 }}>Dashboard Sản Xuất</h2>

            {/* ROW 1: Overview Cards */}
            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
                <Col xs={12} sm={6}>
                    <Card size="small" style={{ borderTop: '3px solid #272F72' }}>
                        <Statistic title="Kế hoạch đang SX" value={planSummary.running.length} prefix={<ClockCircleOutlined />} valueStyle={{ color: '#272F72' }} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small" style={{ borderTop: '3px solid #52c41a' }}>
                        <Statistic title="KH Hoàn thành" value={planSummary.finished.length} prefix={<CheckCircleOutlined />} valueStyle={{ color: '#52c41a' }} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small" style={{ borderTop: '3px solid #ff4d4f' }}>
                        <Statistic title="KH Quá hạn" value={planSummary.overdue.length} prefix={<WarningOutlined />} valueStyle={{ color: planSummary.overdue.length > 0 ? '#ff4d4f' : '#999' }} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small" style={{ borderTop: '3px solid #13c2c2' }}>
                        <Statistic
                            title="Đơn mua quá hạn giao"
                            value={poUnavailableMessage ? '—' : purchaseSummary.overdue.length}
                            prefix={poUnavailableMessage ? undefined : <TruckOutlined />}
                            valueStyle={poUnavailableMessage ? undefined : { color: purchaseSummary.overdue.length > 0 ? '#ff4d4f' : '#999' }}
                        />
                    </Card>
                </Col>
            </Row>

            {/* ROW 2: Financial & Production Summary */}
            <Row gutter={[16, 16]} style={{ marginBottom: 24 }}>
                <Col xs={12} sm={6}>
                    <Card size="small">
                        <Statistic title="Tổng giá trị PO" value={purchaseSummary.total} formatter={formatPoAmount} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small">
                        <Statistic title="Chi phí NPL" value={purchaseSummary.material} formatter={formatPoAmount} valueStyle={{ color: '#722ed1' }} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small">
                        <Statistic title="Chi phí Gia công" value={purchaseSummary.outsourcing} formatter={formatPoAmount} valueStyle={{ color: '#eb2f96' }} />
                    </Card>
                </Col>
                <Col xs={12} sm={6}>
                    <Card size="small">
                        <Statistic title="Đã thanh toán" value={purchaseSummary.paid} formatter={formatPoAmount} valueStyle={{ color: '#52c41a' }} />
                    </Card>
                </Col>
            </Row>

            {poUnavailableMessage && (
                <Alert type="warning" showIcon message={`Dữ liệu PO không khả dụng. ${poUnavailableMessage}`} />
            )}

            <Tabs defaultActiveKey="plans" items={[
                {
                    key: 'plans', label: 'Kế hoạch SX', children: (
                        <Table
                            dataSource={listedPlans}
                            rowKey="id"
                            size="small"
                            pagination={false}
                            columns={[
                                { title: 'Mã KH', dataIndex: 'code', width: 170, render: (t: any) => <b>{t}</b> },
                                { title: 'Đơn hàng', ellipsis: true, render: (r: any) => r.sales_order?.order_code || '-' },
                                { title: 'Thời gian', width: 190, render: (r: any) => <small>{formatVnDate(r.planned_start_date)} → {formatVnDate(r.committed_finish_date)}</small> },
                                {
                                    title: 'Trạng thái', dataIndex: 'status', width: 120, align: 'center' as const,
                                    render: (s: string) => <Tag color={PLAN_STATUS[s]?.color}>{PLAN_STATUS[s]?.label ?? s}</Tag>
                                },
                                {
                                    title: 'Quá hạn', width: 80, align: 'center' as const,
                                    render: (r: any) => {
                                        if (!r.committed_finish_date) return '-';
                                        const days = planDaysLate(r);
                                        return days > 0 ? <Tag color="red">{days} ngày</Tag> : <Tag color="green">Không</Tag>;
                                    }
                                }
                            ]}
                        />
                    )
                },
                {
                    key: 'pos', label: 'Đơn mua hàng / GC', children: (
                        <Table
                            dataSource={pos.slice(0, 30)}
                            rowKey="id"
                            size="small"
                            pagination={{ pageSize: 15 }}
                            columns={[
                                { title: 'Mã PO', dataIndex: 'po_code', width: 140, render: (t: any) => <b>{t}</b> },
                                { title: 'Loại', dataIndex: 'type', width: 90, align: 'center' as const, render: (t: string) => <Tag color={t === 'OUTSOURCING' ? 'purple' : 'blue'}>{t === 'OUTSOURCING' ? 'GC' : 'NPL'}</Tag> },
                                { title: 'Giá trị', dataIndex: 'total_amount', width: 120, align: 'right' as const, render: (v: any) => Number(v).toLocaleString() },
                                { title: 'Trạng thái', dataIndex: 'status', width: 130, align: 'center' as const, render: (s: string) => <Tag color={poStatusColor(s)}>{s}</Tag> }
                            ]}
                        />
                    )
                },
                {
                    key: 'qc', label: 'Chất lượng (QC)', children: qcSummary ? (
                        <div>
                            <Row gutter={16} style={{ marginBottom: 16 }}>
                                <Col span={4}><Card size="small"><Statistic title="Tổng phiếu QC" value={qcSummary.total_inspections} /></Card></Col>
                                <Col span={4}><Card size="small"><Statistic title="Đạt" value={qcSummary.passed} valueStyle={{ color: '#52c41a' }} /></Card></Col>
                                <Col span={4}><Card size="small"><Statistic title="Đạt ĐK" value={qcSummary.conditional} valueStyle={{ color: '#fa8c16' }} /></Card></Col>
                                <Col span={4}><Card size="small"><Statistic title="Không đạt" value={qcSummary.failed} valueStyle={{ color: '#ff4d4f' }} /></Card></Col>
                                <Col span={4}>
                                    <Card size="small">
                                        <Statistic
                                            title="Tỷ lệ đạt"
                                            value={qcSummary.total_inspections > 0 ? Math.round(((qcSummary.passed + qcSummary.conditional) / qcSummary.total_inspections) * 100) : 0}
                                            suffix="%" valueStyle={{ color: '#52c41a' }}
                                        />
                                    </Card>
                                </Col>
                                <Col span={4}><Card size="small"><Statistic title="Đang kiểm" value={qcSummary.in_progress} valueStyle={{ color: '#272F72' }} /></Card></Col>
                            </Row>

                            <Divider orientation="left" style={{ fontSize: 13 }}>Thống kê theo NCC</Divider>
                            {qcSummary.by_supplier?.length > 0 ? (
                                <Table
                                    dataSource={qcSummary.by_supplier}
                                    rowKey="supplier_id"
                                    size="small"
                                    pagination={false}
                                    columns={[
                                        { title: 'Nhà cung cấp', dataIndex: 'supplier_name' },
                                        { title: 'Tổng', dataIndex: 'total', width: 60, align: 'center' as const },
                                        { title: 'Đạt', dataIndex: 'passed', width: 60, align: 'center' as const, render: (v: number) => <span style={{ color: '#52c41a' }}>{v}</span> },
                                        { title: 'Fail', dataIndex: 'failed', width: 60, align: 'center' as const, render: (v: number) => <span style={{ color: v > 0 ? '#ff4d4f' : '#999' }}>{v}</span> },
                                        {
                                            title: 'Tỷ lệ đạt', width: 100, render: (r: any) => {
                                                const rate = r.total > 0 ? Math.round(r.passed / r.total * 100) : 0;
                                                return <Progress percent={rate} size="small" strokeColor={rate >= 80 ? '#52c41a' : rate >= 60 ? '#fa8c16' : '#ff4d4f'} />;
                                            }
                                        },
                                        {
                                            title: '% Lỗi TB', width: 100, align: 'center' as const, render: (r: any) => {
                                                const rate = r.total_inspected > 0 ? (r.total_defects / r.total_inspected * 100) : 0;
                                                return <Tag color={rate > 5 ? 'red' : rate > 2 ? 'orange' : 'green'}>{rate.toFixed(1)}%</Tag>;
                                            }
                                        }
                                    ]}
                                />
                            ) : <Empty description="Chưa có dữ liệu" />}
                        </div>
                    ) : <Empty description="QC module chưa có dữ liệu" />
                },
                {
                    key: 'outsourcing', label: 'Gia công', children: assignmentsLockedMessage ? (
                        <Alert type="warning" showIcon message={assignmentsLockedMessage} />
                    ) : (
                        <div>
                            <Row gutter={16} style={{ marginBottom: 16 }}>
                                <Col span={6}><Card size="small"><Statistic title="Phân bổ đang chạy" value={assignmentSummary.active_count} valueStyle={{ color: '#272F72' }} /></Card></Col>
                                <Col span={6}><Card size="small"><Statistic title="Hoàn thành" value={assignmentSummary.completed_count} valueStyle={{ color: '#52c41a' }} /></Card></Col>
                                <Col span={6}><Card size="small"><Statistic title="Tổng SL giao" value={totalAssignedQty} /></Card></Col>
                                <Col span={6}>
                                    <Card size="small">
                                        <Statistic
                                            title="SL hoàn thành"
                                            value={totalCompletedQty}
                                            suffix={`/ ${totalAssignedQty}`}
                                            valueStyle={{ color: '#52c41a' }}
                                        />
                                        {totalAssignedQty > 0 && (
                                            <Progress percent={Math.round(totalCompletedQty / totalAssignedQty * 100)} size="small" />
                                        )}
                                    </Card>
                                </Col>
                            </Row>

                            {(assignmentSummary.total_count > 0 || assignmentSummary.recent.length > 0) ? (
                                <Table
                                    dataSource={assignmentSummary.recent}
                                    rowKey="id"
                                    size="small"
                                    pagination={false}
                                    columns={[
                                        { title: 'Mã', dataIndex: 'code', width: 130, render: (t: any) => <b>{t}</b> },
                                        { title: 'NCC', render: (r: any) => r.supplier?.name || '-' },
                                        { title: 'SL giao', dataIndex: 'assigned_quantity', width: 80, align: 'right' as const },
                                        { title: 'SL xong', dataIndex: 'completed_quantity', width: 80, align: 'right' as const, render: (v: number) => <span style={{ color: '#52c41a' }}>{v}</span> },
                                        { title: 'SL lỗi', dataIndex: 'defect_quantity', width: 70, align: 'right' as const, render: (v: number) => <span style={{ color: v > 0 ? '#ff4d4f' : '#999' }}>{v}</span> },
                                        {
                                            title: 'Tiến độ', width: 120, render: (r: any) => {
                                                const pct = Number(r.assigned_quantity) > 0 ? Math.round(Number(r.completed_quantity) / Number(r.assigned_quantity) * 100) : 0;
                                                return <Progress percent={pct} size="small" />;
                                            }
                                        },
                                        {
                                            title: 'Status', dataIndex: 'status', width: 110, align: 'center' as const,
                                            render: (s: string) => <Tag color={s === 'COMPLETED' ? 'green' : s === 'IN_PROGRESS' ? 'blue' : s === 'CANCELLED' ? 'red' : 'default'}>{s}</Tag>
                                        }
                                    ]}
                                />
                            ) : <Empty description="Chưa có phân bổ gia công" />}
                        </div>
                    )
                }
            ]} />
        </div>
    );
};

export default ProductionDashboardPage;
