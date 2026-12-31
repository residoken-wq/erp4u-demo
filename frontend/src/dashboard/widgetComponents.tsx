import { vnCalendarDay } from '../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import { Row, Col, Card, Statistic, Button, Typography, List, Avatar, Empty, Badge, Spin } from 'antd';
import {
    ShoppingCartOutlined, DropboxOutlined, DollarOutlined,
    ClockCircleOutlined, UserOutlined, ShopOutlined, CheckCircleOutlined,
    AlertOutlined, PlusOutlined, ExperimentOutlined, FileTextOutlined,
    CheckSquareOutlined, RightOutlined, FireOutlined, IdcardOutlined, BankOutlined,
} from '@ant-design/icons';
import { useNavigate, Link } from 'react-router-dom';
import { LOW_STOCK_PATH } from '../utils/minStock';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import api from '../utils/api';
import AlertsSummaryWidget from '../components/dashboard/AlertsSummaryWidget';
import { useDashboardData } from './dashboardData';
import { QuickAction, TaskCard, LeadCard } from './widgetParts';
import { formatActivityItem } from '../utils/activityLabels';

dayjs.extend(relativeTime);

const { Title, Text } = Typography;

const fmtMoney = (val: any) => Number(val).toLocaleString();

const KpiCard: React.FC<{ href?: string; bg: string; titleColor: string; title: string; value?: number; prefix?: React.ReactNode; suffix?: string; money?: boolean; valueColor: string }> = (
    { href, bg, titleColor, title, value, prefix, suffix, money, valueColor },
) => (
    <Card size="small" style={{ borderRadius: 12, background: bg, border: 'none', height: '100%' }}>
        <Statistic
            title={href
                ? <Link to={href} style={{ fontWeight: 600, color: titleColor }}>{title}</Link>
                : <span style={{ fontWeight: 600, color: titleColor }}>{title}</span>}
            value={value ?? '—'}
            prefix={prefix}
            formatter={money && value != null ? fmtMoney : undefined}
            suffix={value == null ? undefined : suffix}
            valueStyle={{ color: valueColor }}
        />
    </Card>
);

export const HeaderWidget: React.FC = () => {
    const navigate = useNavigate();
    const { user, hasPerm } = useDashboardData();
    return (
        <Row gutter={[16, 12]} align="middle">
            <Col xs={24} sm={16} md={18}>
                <Title level={3} style={{ margin: 0, background: 'linear-gradient(135deg, #272F72, #722ed1)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                    Xin chào, {user?.full_name || 'User'}!
                </Title>
                <Text type="secondary">
                    <ClockCircleOutlined /> {vnCalendarDay().format('dddd, DD/MM/YYYY')}
                </Text>
            </Col>
            <Col xs={24} sm={8} md={6} style={{ textAlign: 'right' }}>
                {hasPerm('SALES') && (
                    <Button
                        type="primary"
                        block
                        icon={<PlusOutlined />}
                        onClick={() => navigate('/sales/pos')}
                        style={{ borderRadius: 8, background: 'linear-gradient(135deg, #272F72, #722ed1)' }}
                    >
                        Bán hàng nhanh
                    </Button>
                )}
            </Col>
        </Row>
    );
};

export const AlertsSummaryDashboardWidget: React.FC = () => <AlertsSummaryWidget />;

export const KpiOrdersToday: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #e6f7ff, #bae7ff)" titleColor="#0050b3" title="Đơn hàng hôm nay" value={stats?.sales?.ordersToday} prefix={<ShoppingCartOutlined style={{ color: '#272F72' }} />} valueColor="#0050b3" />;
};
export const KpiRevenueMonth: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #f6ffed, #d9f7be)" titleColor="#237804" title="Doanh thu tháng này" value={stats?.sales?.revenueMonth} prefix={<DollarOutlined style={{ color: '#52c41a' }} />} money suffix="₫" valueColor="#237804" />;
};
export const KpiLowStock: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #fff1f0, #ffccc7)" titleColor="#a8071a" title="Hàng hết hoặc sắp hết" href={LOW_STOCK_PATH} value={stats?.inventory?.lowStockItems} prefix={<AlertOutlined />} valueColor="#cf1322" />;
};
export const KpiPendingReceipts: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #fffbe6, #ffe58f)" titleColor="#ad6800" title="Phiếu nhập chờ duyệt" value={stats?.inventory?.pendingReceipts} prefix={<DropboxOutlined style={{ color: '#faad14' }} />} valueColor="#ad6800" />;
};
export const KpiPackingOrders: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #f9f0ff, #efdbff)" titleColor="#531dab" title="Đơn đang sản xuất" value={stats?.sales?.packingOrders} prefix={<ExperimentOutlined style={{ color: '#722ed1' }} />} valueColor="#531dab" />;
};
export const KpiPendingPo: React.FC = () => {
    const { stats } = useDashboardData();
    return <KpiCard bg="linear-gradient(135deg, #e6fffb, #b5f5ec)" titleColor="#006d75" title="Đơn mua chờ nhận hàng" value={stats?.purchasing?.pendingPO} prefix={<ShopOutlined style={{ color: '#13c2c2' }} />} valueColor="#006d75" />;
};

/** Tổng `remaining` của danh sách công nợ từ API tài chính sẵn có (quyền FINANCE:view, API tự kiểm quyền). */
const useDebtTotal = (url: string): number | null => {
    const [total, setTotal] = useState<number | null>(null);
    useEffect(() => {
        let alive = true;
        api.get(url)
            .then((res) => {
                const rows = res.data?.data || res.data || [];
                if (alive && Array.isArray(rows)) setTotal(rows.reduce((s: number, r: any) => s + (Number(r?.remaining) || 0), 0));
            })
            .catch(() => { if (alive) setTotal(null); });
        return () => { alive = false; };
    }, [url]);
    return total;
};
export const KpiReceivables: React.FC = () => {
    const total = useDebtTotal('/finance/cash-flow/receivables');
    return <KpiCard bg="linear-gradient(135deg, #f0f5ff, #d6e4ff)" titleColor="#1d39c4" title="Công nợ phải thu" value={total ?? 0} prefix={<BankOutlined style={{ color: '#2f54eb' }} />} money suffix="₫" valueColor="#1d39c4" />;
};
export const KpiPayables: React.FC = () => {
    const total = useDebtTotal('/finance/cash-flow/payables');
    return <KpiCard bg="linear-gradient(135deg, #fff0f6, #ffd6e7)" titleColor="#c41d7f" title="Công nợ phải trả" value={total ?? 0} prefix={<BankOutlined style={{ color: '#eb2f96' }} />} money suffix="₫" valueColor="#c41d7f" />;
};

export const MyTasksWidget: React.FC = () => {
    const navigate = useNavigate();
    const { myTasks, loadingTasks } = useDashboardData();
    return (
        <Card
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CheckSquareOutlined style={{ color: '#722ed1' }} />
                    <span>Công việc của tôi</span>
                    <Badge count={myTasks.length} style={{ background: '#722ed1' }} />
                </div>
            }
            bordered={false}
            style={{ borderRadius: 16, height: '100%', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}
            extra={<Button type="link" onClick={() => navigate('/tasks')}>Xem tất cả <RightOutlined /></Button>}
        >
            <Spin spinning={loadingTasks}>
                {myTasks.length > 0 ? (
                    myTasks.map((task) => <TaskCard key={task.id} task={task} />)
                ) : (
                    <Empty description="Không có công việc đang chờ" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                )}
            </Spin>
        </Card>
    );
};

export const LeadsCareWidget: React.FC = () => {
    const navigate = useNavigate();
    const { incompleteLeads, loadingLeads } = useDashboardData();
    return (
        <Card
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FireOutlined style={{ color: '#fa8c16' }} />
                    <span>Leads cần chăm sóc</span>
                    <Badge count={incompleteLeads.length} style={{ background: '#fa8c16' }} />
                </div>
            }
            bordered={false}
            style={{ borderRadius: 16, height: '100%', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}
            extra={<Button type="link" onClick={() => navigate('/customers')}>Xem tất cả <RightOutlined /></Button>}
        >
            <Spin spinning={loadingLeads}>
                {incompleteLeads.length > 0 ? (
                    incompleteLeads.map((lead) => <LeadCard key={lead.id} lead={lead} />)
                ) : (
                    <Empty description="Không có lead cần chăm sóc" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                )}
            </Spin>
        </Card>
    );
};

export const QuickActionsWidget: React.FC = () => {
    const navigate = useNavigate();
    const { hasPerm } = useDashboardData();
    return (
        <Card
            title={<span><ShopOutlined style={{ color: '#272F72' }} /> Truy cập nhanh</span>}
            bordered={false}
            style={{ borderRadius: 16, height: '100%', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}
        >
            <Row gutter={[16, 16]}>
                {hasPerm('SALES') && (
                    <>
                        <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Tạo Báo Giá" icon={<FileTextOutlined />} color="#272F72" onClick={() => navigate('/sales')} /></Col>
                        <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Đơn Hàng (SO)" icon={<ShoppingCartOutlined />} color="#722ed1" onClick={() => navigate('/orders')} /></Col>
                        <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Khách Hàng" icon={<UserOutlined />} color="#13c2c2" onClick={() => navigate('/customers')} /></Col>
                    </>
                )}
                {hasPerm('INVENTORY') && (
                    <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Kiểm Kho" icon={<DropboxOutlined />} color="#faad14" onClick={() => navigate('/inventory')} /></Col>
                )}
                {hasPerm('PRODUCT') && (
                    <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Sản Phẩm" icon={<ShopOutlined />} color="#eb2f96" onClick={() => navigate('/products')} /></Col>
                )}
                {hasPerm('PRODUCTION') && (
                    <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Lệnh Sản Xuất" icon={<ExperimentOutlined />} color="#fa541c" onClick={() => navigate('/planning')} /></Col>
                )}
                <Col xs={12} sm={8} md={12} lg={6}><QuickAction title="Hồ Sơ Cá Nhân" icon={<IdcardOutlined />} color="#52c41a" onClick={() => navigate('/profile')} /></Col>
            </Row>
        </Card>
    );
};

export const RecentActivityWidget: React.FC = () => {
    const navigate = useNavigate();
    const { recentLogs, loadingLogs } = useDashboardData();
    return (
        <Card
            title={<span><ClockCircleOutlined style={{ color: '#52c41a' }} /> Hoạt động gần đây</span>}
            bordered={false}
            style={{ borderRadius: 16, height: '100%', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}
            extra={<a onClick={() => navigate('/system/logs')}>Xem tất cả</a>}
        >
            <Spin spinning={loadingLogs}>
                <List
                    itemLayout="horizontal"
                    dataSource={recentLogs}
                    locale={{ emptyText: 'Chưa có hoạt động' }}
                    renderItem={(item: any) => {
                        const formatted = formatActivityItem(item);
                        return (
                            <List.Item style={{ padding: '8px 0' }}>
                                <List.Item.Meta
                                    avatar={<Avatar style={{ background: 'linear-gradient(135deg, #87d068, #52c41a)' }} icon={<CheckCircleOutlined />} size="small" />}
                                    title={<Text style={{ fontSize: 12, fontWeight: 500 }}>{formatted.title}</Text>}
                                    description={
                                        <div>
                                            {formatted.description && (
                                                <div style={{ fontSize: 11, color: '#666' }}>{formatted.description}</div>
                                            )}
                                            <div style={{ fontSize: 10, color: '#999' }}>{dayjs(item.timestamp || item.created_at).fromNow()}</div>
                                        </div>
                                    }
                                />
                            </List.Item>
                        );
                    }}
                />
            </Spin>
        </Card>
    );
};
