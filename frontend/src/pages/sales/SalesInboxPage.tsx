import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isCurrentRequest } from '../../utils/requestGuard';
import {
    Alert,
    Badge,
    Button,
    Card,
    Col,
    Empty,
    Row,
    Segmented,
    Skeleton,
    Space,
    Tag,
    Tooltip,
    Typography,
} from 'antd';
import {
    ClockCircleOutlined,
    ExclamationCircleOutlined,
    FileTextOutlined,
    InboxOutlined,
    MessageOutlined,
    ReloadOutlined,
    RightOutlined,
    TeamOutlined,
    UserOutlined,
    WarningOutlined,
} from '@ant-design/icons';
import { useNavigate } from 'react-router-dom';
import api from '../../utils/api';
import { classifyListError, getListErrorResponse } from '../../utils/fetchFallback';
import { formatInvoiceDate } from '../../utils/dateUtils';
import { formatFullVND } from '../../utils/chartHelpers';
import usePermission from '../../hooks/usePermission';
import {
    normalizeAttentionResponse,
    postCreateStatusLabel,
    shortenPostCreateError,
    type PostCreateAttentionItem,
} from '../../components/sales/postCreateAttention';
import { getSalesOrderStatusMeta } from '../../utils/salesOrderFilters';
import {
    DEFAULT_LEAD_IDLE_DAYS,
    SALES_INBOX_PREVIEW_LIMIT,
    readCurrentUserId,
    readSalesInboxOrders,
    selectIdleLeads,
    selectOpenQuotations,
    selectOverdueDeliveryOrders,
    type InboxLeadRecord,
    type InboxOrderRecord,
    type SalesInboxScope,
} from '../../utils/salesInbox';

const { Title, Text } = Typography;

interface EndpointState<T> {
    loading: boolean;
    items: T[];
    total?: number;
    unavailableMessage: string | null;
    errorMessage: string | null;
}

function createInitialState<T>(): EndpointState<T> {
    return {
        loading: true,
        items: [],
        unavailableMessage: null,
        errorMessage: null,
    };
}

function resolveEndpointError<T>(err: unknown, fallbackMessage: string): EndpointState<T> {
    const classified = classifyListError(err);
    if (classified.unavailableMessage) {
        return {
            loading: false,
            items: [],
            unavailableMessage: classified.unavailableMessage,
            errorMessage: null,
        };
    }
    const resp = getListErrorResponse(err) as { data?: { message?: string } } | undefined;
    return {
        loading: false,
        items: [],
        unavailableMessage: null,
        errorMessage: resp?.data?.message || fallbackMessage,
    };
}

interface QueueCardProps {
    title: string;
    subtitle?: string;
    icon: React.ReactNode;
    count: number;
    loading: boolean;
    unavailableMessage: string | null;
    errorMessage: string | null;
    emptyDescription: string;
    onRetry: () => void;
    onViewAll: () => void;
    children: React.ReactNode;
    itemCount: number;
}

const QueueCard: React.FC<QueueCardProps> = ({
    title,
    subtitle,
    icon,
    count,
    loading,
    unavailableMessage,
    errorMessage,
    emptyDescription,
    onRetry,
    onViewAll,
    children,
    itemCount,
}) => {
    const hasBlockedState = Boolean(unavailableMessage || errorMessage);

    return (
        <Card
            size="small"
            style={{ height: '100%', borderRadius: 10 }}
            bodyStyle={{ padding: '12px 16px' }}
            title={
                <Space size={8} wrap>
                    {icon}
                    <span style={{ fontWeight: 600 }}>{title}</span>
                    {!loading && !hasBlockedState && (
                        <Badge
                            count={count}
                            showZero
                            overflowCount={99}
                            style={{ backgroundColor: count > 0 ? '#272F72' : '#d9d9d9' }}
                        />
                    )}
                </Space>
            }
            extra={
                <Button type="link" size="small" onClick={onViewAll} style={{ paddingInline: 0 }}>
                    Xem tất cả <RightOutlined />
                </Button>
            }
        >
            {subtitle && (
                <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 10 }}>
                    {subtitle}
                </div>
            )}

            {loading ? (
                <Skeleton active paragraph={{ rows: 3 }} title={false} />
            ) : unavailableMessage ? (
                <Alert type="warning" showIcon message={unavailableMessage} />
            ) : errorMessage ? (
                <Alert
                    type="error"
                    showIcon
                    message={errorMessage}
                    action={
                        <Button size="small" onClick={onRetry}>
                            Thử lại
                        </Button>
                    }
                />
            ) : itemCount === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={emptyDescription} />
            ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {children}
                </div>
            )}
        </Card>
    );
};

const rowContainerStyle: React.CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
    flexWrap: 'wrap',
    padding: '8px 10px',
    borderRadius: 8,
    border: '1px solid #f0f0f0',
    backgroundColor: '#fafafa',
};

const SalesInboxPage: React.FC = () => {
    const navigate = useNavigate();
    const canViewSales = usePermission('SALES', 'view');
    const canScopeAll = usePermission('SALES_SCOPE_ALL', 'view');
    const currentUserId = useMemo(() => readCurrentUserId(), []);

    const [scope, setScope] = useState<SalesInboxScope>('MINE');
    const [customersState, setCustomersState] = useState<EndpointState<InboxLeadRecord>>(() => createInitialState());
    const [salesState, setSalesState] = useState<EndpointState<InboxOrderRecord>>(() => createInitialState());
    const [attentionState, setAttentionState] = useState<EndpointState<PostCreateAttentionItem>>(() => createInitialState());

    const effectiveScope: SalesInboxScope = canScopeAll ? scope : 'MINE';
    const customersRequest = useRef(0);
    const salesRequest = useRef(0);
    const attentionRequest = useRef(0);

    const fetchCustomers = useCallback(async () => {
        if (!canViewSales) return;
        const turn = ++customersRequest.current;
        setCustomersState((prev) => ({ ...prev, loading: true, unavailableMessage: null, errorMessage: null }));
        try {
            const res = await api.get('/customers?lite=1&type=LEAD');
            if (!isCurrentRequest(turn, customersRequest.current)) return;
            const items = Array.isArray(res.data) ? res.data : [];
            setCustomersState({ loading: false, items, unavailableMessage: null, errorMessage: null });
        } catch (err) {
            if (!isCurrentRequest(turn, customersRequest.current)) return;
            setCustomersState(resolveEndpointError<InboxLeadRecord>(err, 'Không thể tải danh sách khách hàng tiềm năng'));
        }
    }, [canViewSales]);

    const fetchSales = useCallback(async () => {
        if (!canViewSales) return;
        const turn = ++salesRequest.current;
        setSalesState((prev) => ({ ...prev, loading: true, unavailableMessage: null, errorMessage: null }));
        try {
            const res = await api.get('/sales?view=inbox');
            if (!isCurrentRequest(turn, salesRequest.current)) return;
            const items = readSalesInboxOrders(res.data);
            setSalesState({ loading: false, items, unavailableMessage: null, errorMessage: null });
        } catch (err) {
            if (!isCurrentRequest(turn, salesRequest.current)) return;
            setSalesState(resolveEndpointError<InboxOrderRecord>(err, 'Không thể tải đơn hàng và báo giá'));
        }
    }, [canViewSales]);

    const fetchAttention = useCallback(async () => {
        if (!canViewSales) return;
        const turn = ++attentionRequest.current;
        setAttentionState((prev) => ({ ...prev, loading: true, unavailableMessage: null, errorMessage: null }));
        try {
            const res = await api.get('/sales/post-create/attention');
            if (!isCurrentRequest(turn, attentionRequest.current)) return;
            const normalized = normalizeAttentionResponse(res.data);
            setAttentionState({
                loading: false,
                items: normalized.items,
                total: normalized.total,
                unavailableMessage: null,
                errorMessage: null,
            });
        } catch (err) {
            if (!isCurrentRequest(turn, attentionRequest.current)) return;
            setAttentionState(resolveEndpointError<PostCreateAttentionItem>(err, 'Không thể tải đơn lỗi sau tạo'));
        }
    }, [canViewSales]);

    const fetchAll = useCallback(() => {
        void fetchCustomers();
        void fetchSales();
        void fetchAttention();
    }, [fetchCustomers, fetchSales, fetchAttention]);

    useEffect(() => {
        if (!canViewSales) {
            const noAccess: EndpointState<never> = {
                loading: false,
                items: [],
                unavailableMessage: 'Bạn không có quyền xem dữ liệu Bán hàng.',
                errorMessage: null,
            };
            setCustomersState(noAccess);
            setSalesState(noAccess);
            setAttentionState(noAccess);
            return;
        }
        fetchAll();
    }, [canViewSales, fetchAll]);

    const idleLeads = useMemo(
        () =>
            selectIdleLeads(customersState.items, {
                scope: effectiveScope,
                currentUserId,
                minIdleDays: DEFAULT_LEAD_IDLE_DAYS,
            }),
        [customersState.items, effectiveScope, currentUserId],
    );

    const openQuotations = useMemo(
        () =>
            selectOpenQuotations(salesState.items, {
                scope: effectiveScope,
                currentUserId,
            }),
        [salesState.items, effectiveScope, currentUserId],
    );

    const overdueDeliveries = useMemo(
        () =>
            selectOverdueDeliveryOrders(salesState.items, {
                scope: effectiveScope,
                currentUserId,
            }),
        [salesState.items, effectiveScope, currentUserId],
    );

    const previewIdleLeads = idleLeads.slice(0, SALES_INBOX_PREVIEW_LIMIT);
    const previewQuotations = openQuotations.slice(0, SALES_INBOX_PREVIEW_LIMIT);
    const previewOverdue = overdueDeliveries.slice(0, SALES_INBOX_PREVIEW_LIMIT);
    const previewAttention = attentionState.items.slice(0, SALES_INBOX_PREVIEW_LIMIT);
    const anyLoading = customersState.loading || salesState.loading || attentionState.loading;

    return (
        <div style={{ width: '100%', maxWidth: '100%', overflowX: 'hidden' }}>
            <div
                style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                    marginBottom: 16,
                }}
            >
                <div style={{ minWidth: 0 }}>
                    <Title level={4} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <InboxOutlined style={{ color: '#272F72' }} />
                        <span>Việc cần xử lý</span>
                    </Title>
                    <Text type="secondary" style={{ fontSize: 13 }}>
                        Hàng đợi ưu tiên hằng ngày cho bán hàng và chăm sóc khách hàng
                    </Text>
                </div>

                <Space wrap>
                    {canScopeAll && (
                        <Segmented
                            value={scope}
                            onChange={(val) => setScope(val as SalesInboxScope)}
                            options={[
                                { label: 'Của tôi', value: 'MINE', icon: <UserOutlined /> },
                                { label: 'Cả nhóm', value: 'TEAM', icon: <TeamOutlined /> },
                            ]}
                        />
                    )}
                    <Button
                        icon={<ReloadOutlined />}
                        loading={anyLoading}
                        onClick={fetchAll}
                        disabled={!canViewSales}
                    >
                        Làm mới
                    </Button>
                </Space>
            </div>

            {effectiveScope === 'MINE' && currentUserId === null && canViewSales && (
                <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 16 }}
                    message="Không xác định được mã người dùng hiện tại để lọc theo mục Của tôi."
                />
            )}

            <Row gutter={[16, 16]}>
                <Col xs={24} lg={12}>
                    <QueueCard
                        title="Khách tiềm năng cần chăm sóc"
                        subtitle={`Chưa có tương tác từ ${DEFAULT_LEAD_IDLE_DAYS} ngày trở lên`}
                        icon={<UserOutlined style={{ color: '#272F72' }} />}
                        count={idleLeads.length}
                        loading={customersState.loading}
                        unavailableMessage={customersState.unavailableMessage}
                        errorMessage={customersState.errorMessage}
                        emptyDescription={`Không có khách tiềm năng nào chưa tương tác từ ${DEFAULT_LEAD_IDLE_DAYS} ngày trở lên`}
                        onRetry={fetchCustomers}
                        onViewAll={() => navigate('/sales')}
                        itemCount={previewIdleLeads.length}
                    >
                        {previewIdleLeads.map((item) => (
                            <div key={item.lead.id} style={rowContainerStyle}>
                                <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                                    <div style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                                        {item.lead.name || item.lead.code || `Khách tiềm năng #${item.lead.id}`}
                                    </div>
                                    <Space size={6} wrap style={{ marginTop: 4 }}>
                                        <Tag color={item.idleDays > 7 ? 'red' : 'orange'} style={{ margin: 0 }}>
                                            Không tương tác {item.idleDays} ngày
                                        </Tag>
                                        <Text type="secondary" style={{ fontSize: 12 }}>
                                            Hoạt động cuối: {formatInvoiceDate(item.lastActivityAt)}
                                        </Text>
                                        {effectiveScope === 'TEAM' && (
                                            <Tag style={{ margin: 0 }}>{item.ownerName}</Tag>
                                        )}
                                    </Space>
                                </div>
                                <Button
                                    size="small"
                                    type="primary"
                                    ghost
                                    icon={<MessageOutlined />}
                                    onClick={() => navigate(`/sales?customer=${item.lead.id}`)}
                                >
                                    Chăm sóc
                                </Button>
                            </div>
                        ))}
                    </QueueCard>
                </Col>

                <Col xs={24} lg={12}>
                    <QueueCard
                        title="Báo giá đang mở"
                        subtitle="Sắp xếp từ báo giá cũ nhất cần theo dõi"
                        icon={<FileTextOutlined style={{ color: '#fa8c16' }} />}
                        count={openQuotations.length}
                        loading={salesState.loading}
                        unavailableMessage={salesState.unavailableMessage}
                        errorMessage={salesState.errorMessage}
                        emptyDescription="Không có báo giá đang mở"
                        onRetry={fetchSales}
                        onViewAll={() => navigate('/sales')}
                        itemCount={previewQuotations.length}
                    >
                        {previewQuotations.map((item) => (
                            <div key={item.order.id} style={rowContainerStyle}>
                                <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                                    <Space size={6} wrap>
                                        <Tag color="orange" style={{ margin: 0 }}>
                                            {item.order.order_code || `#${item.order.id}`}
                                        </Tag>
                                        <span style={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                                            {item.customerName}
                                        </span>
                                    </Space>
                                    <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
                                        <Text strong style={{ color: '#cf1322' }}>
                                            {formatFullVND(item.totalAmount)}
                                        </Text>
                                        <Text type="secondary">
                                            Ngày tạo: {formatInvoiceDate(item.createdAtRaw)}
                                        </Text>
                                        {effectiveScope === 'TEAM' && (
                                            <Tag style={{ margin: 0 }}>{item.ownerName}</Tag>
                                        )}
                                    </div>
                                </div>
                                <Button
                                    size="small"
                                    onClick={() => navigate(`/sales?order=${item.order.id}`)}
                                >
                                    Mở báo giá
                                </Button>
                            </div>
                        ))}
                    </QueueCard>
                </Col>

                <Col xs={24} lg={12}>
                    <QueueCard
                        title="Đơn quá hạn giao"
                        subtitle="Đơn chưa giao xong có ngày hẹn giao trước hôm nay"
                        icon={<ClockCircleOutlined style={{ color: '#cf1322' }} />}
                        count={overdueDeliveries.length}
                        loading={salesState.loading}
                        unavailableMessage={salesState.unavailableMessage}
                        errorMessage={salesState.errorMessage}
                        emptyDescription="Không có đơn hàng quá hạn giao"
                        onRetry={fetchSales}
                        onViewAll={() => navigate('/orders')}
                        itemCount={previewOverdue.length}
                    >
                        {previewOverdue.map((item) => {
                            const statusMeta = getSalesOrderStatusMeta(item.order.status);
                            return (
                                <div key={item.order.id} style={rowContainerStyle}>
                                    <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                                        <Space size={6} wrap>
                                            <span style={{ fontWeight: 600 }}>
                                                {item.order.order_code || `#${item.order.id}`}
                                            </span>
                                            <span style={{ overflowWrap: 'anywhere' }}>{item.customerName}</span>
                                            <Tag color={statusMeta.color} style={{ margin: 0 }}>
                                                {statusMeta.label}
                                            </Tag>
                                        </Space>
                                        <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', fontSize: 12 }}>
                                            <Tag color="red" style={{ margin: 0 }}>
                                                Quá hạn {item.overdueDays} ngày
                                            </Tag>
                                            <Text type="secondary">
                                                Hẹn giao: {formatInvoiceDate(item.deliveryDateKey)}
                                            </Text>
                                            {effectiveScope === 'TEAM' && (
                                                <Tag style={{ margin: 0 }}>{item.ownerName}</Tag>
                                            )}
                                        </div>
                                    </div>
                                    <Button
                                        size="small"
                                        onClick={() => navigate(`/orders?order=${item.order.id}`)}
                                    >
                                        Xem đơn
                                    </Button>
                                </div>
                            );
                        })}
                    </QueueCard>
                </Col>

                <Col xs={24} lg={12}>
                    <QueueCard
                        title="Đơn lỗi sau tạo"
                        subtitle="Lỗi tạo danh sách kiểm tra, nhật ký hoặc thông báo trong phạm vi quyền của bạn"
                        icon={<ExclamationCircleOutlined style={{ color: '#d46b08' }} />}
                        count={attentionState.total ?? attentionState.items.length}
                        loading={attentionState.loading}
                        unavailableMessage={attentionState.unavailableMessage}
                        errorMessage={attentionState.errorMessage}
                        emptyDescription="Không có đơn lỗi sau tạo"
                        onRetry={fetchAttention}
                        onViewAll={() => navigate('/orders')}
                        itemCount={previewAttention.length}
                    >
                        {previewAttention.map((item) => {
                            const statusMeta = postCreateStatusLabel(item.post_create_status);
                            return (
                                <div key={item.id} style={rowContainerStyle}>
                                    <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                                        <Space size={6} wrap>
                                            <WarningOutlined style={{ color: '#d46b08' }} />
                                            <span style={{ fontWeight: 600 }}>{item.order_code}</span>
                                            <Tag color={statusMeta.color} style={{ margin: 0 }}>
                                                {statusMeta.label}
                                            </Tag>
                                        </Space>
                                        <div style={{ marginTop: 4, fontSize: 12 }}>
                                            <Text type="secondary" style={{ marginRight: 8 }}>
                                                Ngày đơn: {formatInvoiceDate(item.order_date)}
                                            </Text>
                                            {item.post_create_error && (
                                                <Tooltip title={item.post_create_error}>
                                                    <Text type="danger" style={{ fontSize: 12 }}>
                                                        {shortenPostCreateError(item.post_create_error, 60)}
                                                    </Text>
                                                </Tooltip>
                                            )}
                                        </div>
                                    </div>
                                    <Button
                                        size="small"
                                        onClick={() => navigate(`/orders?order=${item.id}`)}
                                    >
                                        Xem đơn
                                    </Button>
                                </div>
                            );
                        })}
                    </QueueCard>
                </Col>
            </Row>
        </div>
    );
};

export default SalesInboxPage;
