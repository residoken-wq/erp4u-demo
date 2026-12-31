import { createDetailLookup, type DetailLookupState } from '../utils/salesDetailLookup';
import { salesOrderStatus } from '../utils/salesOrderStatus';
import { isCurrentRequest, isCurrentOrderRequest, matchesOrderRoute, refreshOrder } from '../utils/requestGuard';
import { orderRefreshWarning } from '../utils/salesRefresh';
import React, { useEffect, useState } from 'react';
import { Alert, Table, Tag, Button, message, Card, Input, Space, Segmented, Progress, Tooltip, Statistic, DatePicker, Select, List, Dropdown, MenuProps, FloatButton, Avatar } from 'antd';
// --- FIX: Thêm PlusOutlined đã bị thiếu trước đó ---
import { PlusOutlined, ReloadOutlined, DollarOutlined, SearchOutlined, BellOutlined, EditOutlined, LinkOutlined, FileTextOutlined, CalendarOutlined, WalletOutlined, AuditOutlined, AppstoreAddOutlined, ShopOutlined, RightOutlined, MoreOutlined, PrinterOutlined, RollbackOutlined } from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import dayjs from 'dayjs';
import { formatVnDate, vnCalendarDay } from '../utils/dateUtils';
import ColumnVisibilityPicker, { useColumnVisibility } from '../components/common/ColumnVisibilityPicker';
import { salesGroups, statusOptions, type SalesGroup } from '../utils/salesOrderFilters';
import { createSalesPageGate, salesPageFallback, salesPageParams, type SalesPageFilters, type SalesPageResponse, type SalesKpiState } from '../utils/salesPage';
import { parseSalesListState, serializeSalesListState } from '../utils/salesListState';
import './SalesPage.css';
import QuickTaskModal from '../components/QuickTaskModal';
import SalesOrderDetail from '../components/SalesOrderDetail';
import { SalesKpiDashboard } from '../components/sales/SalesKpiDashboard';
import SalesReturnListPanel from '../components/sales/SalesReturnListPanel';
import PostCreateAttentionAlert from '../components/sales/PostCreateAttentionAlert';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { getPosFloatingButtonPosition } from '../config/layout';
import { getOrderReturnProgressTag } from '../utils/salesReturnHelper';
import { calculateOrderDebt, calculateOrderNetAmount, calculateOrderPaymentPct } from '../utils/orderMoneyDisplay';
import useSalesProductCatalog from '../hooks/useSalesProductCatalog';

const { RangePicker } = DatePicker;

const getInvoiceSummary = (vatData: any) => {
    if (!vatData) return { text: 'Chưa lấy HĐ', color: 'default', count: 0 };
    const list = Array.isArray(vatData) ? vatData : (vatData.ikey ? [vatData] : []);
    if (list.length === 0) return { text: 'Chưa lấy HĐ', color: 'default', count: 0 };
    const latest = list[list.length - 1];
    const status = latest?.invoiceStatus;
    const statusText = status === 0 ? 'Bản nháp' :
                       status === 1 ? 'Đã ký' :
                       status === 2 ? 'Đã khai thuế' :
                       status > 2 ? 'Đã hủy/Thay thế' : 'Chưa lấy HĐ';
    const color = status === 0 ? 'orange' :
                  status === 1 ? 'blue' :
                  status === 2 ? 'green' :
                  status > 2 ? 'red' : 'default';

    const text = list.length > 1 ? `${list.length} HĐ (${statusText})` : statusText;
    return { text, color, count: list.length };
};

const listStorageKey = 'erp4u.sales.list.v1';

function useDetailLookup(fetchItems: () => Promise<{ data: unknown }>) {
    const [state, setState] = useState<DetailLookupState>({ items: [], loading: false, error: false });
    const [lookup] = useState(() => createDetailLookup(fetchItems, setState));
    return { ...state, ...lookup };
}

const SalesPage: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const isMobile = useMobile();
    const { canCreate, canUpdate } = usePermission('SALES');
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const copilotVisible = isEnabled(PackageKey.AI);
    const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);
    const [saved] = useState(() => {
        try {
            return parseSalesListState(sessionStorage.getItem(listStorageKey));
        } catch {
            return null;
        }
    });
    const [showReturns, setShowReturns] = useState(saved?.showReturns ?? false);
    const [filters, setFilters] = useState<SalesPageFilters>(() => ({
        group: saved?.group ?? 'ALL', statuses: saved?.statuses ?? [], source: saved?.source ?? 'ALL',
        searchText: saved?.searchText ?? '', dateRange: saved?.dateRange ?? [null, null],
    }));
    const { group, statuses, source, searchText, dateRange } = filters;
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const [revision, setRevision] = useState(0);
    const [kpi, setKpi] = useState<SalesKpiState>('loading');
    const [gate] = useState(() => createSalesPageGate(
        async params => (await api.get('/sales', { params })).data.kpi, setKpi,
    ));
    React.useLayoutEffect(() => gate.reset, [gate]);
    const lastSearch = React.useRef(searchText);
    const [result, setResult] = useState<SalesPageResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState(false);
    const changeFilters = (next: Partial<SalesPageFilters>) => {
        gate.reset();
        setPage(1);
        setFilters(current => ({ ...current, ...next }));
    };
    const { products, loading: productsLoading, error: productsError, ensureLoaded: ensureProductsLoaded, invalidate: invalidateProducts } = useSalesProductCatalog();
    const customers = useDetailLookup(() => api.get('/customers?lite=1'));
    const users = useDetailLookup(() => api.get('/lookups/users'));

    // State Modals
    const [taskModalOpen, setTaskModalOpen] = useState(false);
    const [taskInitialValues, setTaskInitialValues] = useState<any>({});
    const [detailModalOpen, setDetailModalOpen] = useState(false);
    const refreshTurn = React.useRef(0);
    const activeSession = React.useRef(0);
    const [detailSession, setDetailSession] = useState(0);
    const [editingOrder, setEditingOrder] = useState<any>(null);

    // Deep link params from URL (for notifications)
    const [deepLinkTab, setDeepLinkTab] = useState<string | null>(null);
    const [deepLinkHighlight, setDeepLinkHighlight] = useState<string | null>(null);

    // --- STATS FILTER STATE ---
    const [selectedYear, setSelectedYear] = useState(saved?.selectedYear ?? vnCalendarDay().year());
    const [selectedMonth, setSelectedMonth] = useState<number | null>(saved?.selectedMonth ?? null);

    useEffect(() => {
        try {
            sessionStorage.setItem(listStorageKey, serializeSalesListState({
                group, statuses, source, showReturns, searchText, dateRange, selectedYear, selectedMonth,
            }));
        } catch {
            // Filters still work in memory when session storage is unavailable.
        }
    }, [group, statuses, source, showReturns, searchText, dateRange, selectedYear, selectedMonth]);

    React.useLayoutEffect(() => () => { ++activeSession.current; }, []);

    const beginDetail = (tab: string | null = null, highlight: string | null = null) => {
        void customers.ensureLoaded();
        void users.ensureLoaded();
        const session = ++activeSession.current;
        setDetailModalOpen(false);
        setDeepLinkTab(tab);
        setDeepLinkHighlight(highlight);
        return (order: any) => {
            if (!isCurrentRequest(session, activeSession.current)) return;
            setDetailSession(session);
            setEditingOrder(order);
            setDetailModalOpen(true);
        };
    };

    // Handle URL params from notifications (deep linking)
    useEffect(() => {
        const orderId = searchParams.get('order');
        const tab = searchParams.get('tab');
        const highlight = searchParams.get('highlight');

        if (orderId) {
            setShowReturns(false);
            const showDetail = beginDetail(tab, highlight);
            const session = activeSession.current;

            // Open order by ID
            const openOrderById = async () => {
                void ensureProductsLoaded();
                try {
                    const res = await api.get(`/sales/${encodeURIComponent(orderId)}`);
                    if (!matchesOrderRoute(orderId, res.data)) throw new Error('Order mismatch');
                    showDetail(res.data);
                } catch {
                    if (isCurrentRequest(session, activeSession.current)) message.error('Không tải được chi tiết đơn');
                }
            };
            openOrderById();

            // Clear URL params after handling
            const remaining = new URLSearchParams(searchParams);
            for (const key of ['order', 'tab', 'highlight']) remaining.delete(key);
            setSearchParams(remaining, { replace: true });
        }
    }, [searchParams]);

    // Generate years (e.g., current year - 2 to current year + 2)
    const years = Array.from({ length: 5 }, (_, i) => vnCalendarDay().year() - 2 + i);

    const handleMonthClick = (month: number) => {
        setSelectedMonth(month);
        const start = vnCalendarDay().year(selectedYear).month(month - 1).startOf('month');
        const end = vnCalendarDay().year(selectedYear).month(month - 1).endOf('month');
        changeFilters({ dateRange: [start, end] });
    };

    const handleYearChange = (val: number) => {
        setSelectedYear(val);
        // If a month is already selected, update range for new year
        if (selectedMonth !== null) {
            const start = vnCalendarDay().year(val).month(selectedMonth - 1).startOf('month');
            const end = vnCalendarDay().year(val).month(selectedMonth - 1).endOf('month');
            changeFilters({ dateRange: [start, end] });
        }
    };

    const fetchData = () => {
        // Làm mới danh sách: lần mở chi tiết đơn kế tiếp tải lại danh mục (giá/tồn mới).
        invalidateProducts();
        gate.reset();
        setRevision(value => value + 1);
    };

    React.useLayoutEffect(() => {
        const request = gate.begin(salesPageParams(filters, page, pageSize));
        setLoading(true);
        setLoadError(false);
        const load = async () => {
            lastSearch.current = filters.searchText;
            try {
                const response = await api.get<SalesPageResponse>('/sales', { params: request.params });
                const next = request.accept(response.data);
                if (!next) return;
                const target = salesPageFallback(page, pageSize, next);
                if (target !== page) {
                    setPage(target);
                    return;
                }
                setResult(next);
                void request.loadKpi();
            } catch {
                if (!request.current()) return;
                gate.reset();
                setResult(null);
                setLoadError(true);
            }
            setLoading(false);
        };
        const delay = lastSearch.current === filters.searchText ? 0 : 300;
        const timer = window.setTimeout(load, delay);
        return () => {
            window.clearTimeout(timer);
            request.cancel();
        };
    }, [filters, page, pageSize, revision, gate]);

    // --- ACTIONS ---
    const handleCreateTask = (record: any) => {
        setTaskInitialValues({
            title: `Theo dõi đơn: ${record.order_code}`,
            reference_code: record.order_code,
            reference_type: 'SALES',
            description: `Khách: ${record.customer?.name || record.customer_name}`
        });
        setTaskModalOpen(true);
    };

    const openDetailModal = async (record?: any) => {
        const showDetail = beginDetail();
        const session = activeSession.current;
        void ensureProductsLoaded();
        if (record && record.order_code) {
            try {
                const res = await api.get(`/sales/${record.order_code}`);
                if (!matchesOrderRoute(String(record.id), res.data)) throw new Error('Order mismatch');
                showDetail(res.data);
            } catch {
                if (isCurrentRequest(session, activeSession.current)) message.error('Không tải được chi tiết đơn');
            }
        } else {
            // New Order (Standard or Internal)
            showDetail(record);
        }
    };

    const handleCopyLink = (uuid: string) => {
        if (!uuid) return message.warning('Chưa có Link');
        const link = `${window.location.protocol}//${window.location.host}/portal/quote/${uuid}`;

        if (navigator.clipboard) {
            navigator.clipboard.writeText(link).then(() => message.success('Đã copy Link Portal!')).catch(() => message.error('Không thể copy'));
        } else {
            // Fallback
            const textArea = document.createElement("textarea");
            textArea.value = link;
            document.body.appendChild(textArea);
            textArea.select();
            try {
                document.execCommand('copy');
                message.success('Đã copy Link Portal!');
            } catch (err) {
                message.error('Không thể copy link');
            }
            document.body.removeChild(textArea);
        }
    };

    const pagination = {
        current: page, pageSize, total: result?.total ?? 0,
        disabled: loading, showSizeChanger: !isMobile, pageSizeOptions: [10, 20, 50, 100],
        showTotal: (total: number) => `Tổng ${total} đơn hàng`,
        onChange: (current: number, size: number) => {
            setPage(size === pageSize ? current : 1);
            setPageSize(size);
        },
    };

    // --- COLUMNS ---
    const columns = [
        {
            title: 'Mã Đơn', key: 'order_code', locked: true, dataIndex: 'order_code', width: 140,
            render: (t: any, r: any) => <a onClick={() => openDetailModal(r)}><b>{t}</b></a>
        },
        {
            title: 'Khách Hàng', key: 'customer', width: 190,
            render: (r: any) => <span style={{ fontWeight: 500 }}>{r.customer?.name || r.customer_name || 'Khách lẻ'}</span>
        },
        {
            title: 'Trạng Thái', key: 'status', dataIndex: 'status', align: 'center' as const, width: 150,
            render: (t: any, r: any) => {
                const { color, label } = salesOrderStatus(t);
                const retTag = getOrderReturnProgressTag(r?.return_progress_status);
                return (
                    <Space direction="vertical" size={2} align="center">
                        <Tag color={color} style={{ margin: 0 }}>{label}</Tag>
                        {retTag && <Tag color={retTag.color} style={{ margin: 0, fontSize: 11 }}>{retTag.label}</Tag>}
                    </Space>
                );
            }
        },
        {
            title: 'Ngày Đặt', key: 'order_date', dataIndex: 'order_date', width: 110,
            render: (t: any) => <span style={{ color: '#666' }}>{formatVnDate(t)}</span>
        },
        {
            title: 'Ngày Giao', key: 'delivery_date', dataIndex: 'delivery_date', width: 110,
            render: (t: any) => t ? <span style={{ color: '#272F72' }}>{dayjs(t).format('DD/MM/YYYY')}</span> : '-'
        },
        {
            title: 'Doanh Thu', key: 'total_amount', dataIndex: 'total_amount', align: 'right' as const, width: 130,
            render: (v: any) => <b style={{ color: '#cf1322' }}>{Number(v).toLocaleString()}</b>
        },
        {
            title: 'Đã Thu', key: 'paid_amount', dataIndex: 'paid_amount', align: 'right' as const, width: 130,
            render: (v: any) => <span style={{ color: '#389e0d' }}>{Number(v).toLocaleString()}</span>
        },
        {
            title: 'Còn Lại', key: 'remaining', align: 'right' as const, width: 130,
            render: (r: any) => {
                const remain = calculateOrderDebt(r);
                return <span style={{ color: remain > 0 ? '#fa541c' : '#999' }}>{remain.toLocaleString()}</span>
            }
        },
        {
            title: 'Nhân sự', key: 'assigned_to', dataIndex: 'assigned_to', width: 120, align: 'center' as const,
            render: (u: any) => u ? (
                <Tooltip title={u.full_name || u.username}>
                    <Avatar src={u.avatar} style={{ backgroundColor: '#272F72', cursor: 'pointer' }} size="small">
                        {!u.avatar && (u.full_name || u.username || '?').charAt(0).toUpperCase()}
                    </Avatar>
                </Tooltip>
            ) : '-'
        },
        {
            title: 'Thanh Toán', key: 'payment_status', dataIndex: 'payment_status', width: 140,
            render: (t: any, r: any) => {
                const netTotal = calculateOrderNetAmount(r);
                const paid = Number(r.paid_amount) || 0;
                const pct = calculateOrderPaymentPct(r);

                return (
                    <Tooltip title={`Đã trả: ${paid.toLocaleString()} / ${netTotal.toLocaleString()}`}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 5, width: '100%' }}>
                                <Progress percent={pct} size="small" steps={5} strokeColor={pct >= 100 ? '#52c41a' : '#272F72'} showInfo={false} />
                                <span style={{ fontSize: 11, color: pct >= 100 ? 'green' : '#666' }}>{pct}%</span>
                            </div>
                            {r.has_pending_payment && <Tag color="warning">Chờ kế toán xác nhận</Tag>}
                            {r.has_returned_payment && <Tag color="error">Kế toán trả lại khoản thu</Tag>}
                            {r.require_invoice && (() => {
                                const inv = getInvoiceSummary(r.vat_invoice_data);
                                return (
                                    <Tooltip title={inv.text}>
                                        <Tag color={inv.color} style={{ margin: 0 }}>
                                            {inv.count > 1 ? `${inv.count} HĐ` : 'Lấy hóa đơn'}
                                        </Tag>
                                    </Tooltip>
                                );
                            })()}
                        </div>
                    </Tooltip>
                )
            }
        },
        {
            title: '', key: 'act', locked: true, pickerLabel: 'Thao tác', width: 120, align: 'right' as const,
            render: (r: any) => (
                <Space size={2}>
                    <Tooltip title="Xem/Sửa">
                        <Button type="text" size="small" icon={<EditOutlined style={{ color: '#272F72' }} />} onClick={() => openDetailModal(r)} />
                    </Tooltip>
                    <Tooltip title="Nhắc nhở">
                        <Button type="text" size="small" icon={<BellOutlined style={{ color: '#fa8c16' }} />} onClick={() => handleCreateTask(r)} />
                    </Tooltip>
                    <Tooltip title="Copy Link KH">
                        <Button type="text" size="small" icon={<LinkOutlined style={{ color: '#52c41a' }} />} onClick={() => handleCopyLink(r.uuid)} />
                    </Tooltip>
                </Space>
            )
        }
    ];
    const { visibleColumns, pickerProps } = useColumnVisibility('sales_orders_visible_columns', columns);

    const searchInput = (
        <Input
            prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
            placeholder={isMobile ? 'Tìm kiếm...' : 'Tìm mã đơn, khách hàng...'}
            value={searchText}
            maxLength={200}
            onChange={e => changeFilters({ searchText: e.target.value })}
            style={isMobile ? { width: '100%' } : { flex: '1 1 220px', maxWidth: 260 }}
            allowClear
        />
    );

    return (
        <div>
            <div style={{ marginBottom: 16 }}>
                {/* FILTER BAR - MOBILE FRIENDLY */}
                <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', marginBottom: 16, gap: 12, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: isMobile ? 14 : 16, fontWeight: 600, color: '#555', whiteSpace: 'nowrap' }}><CalendarOutlined /> Thống kê:</span>

                        {/* Year Select */}
                        <Select
                            value={selectedYear}
                            onChange={handleYearChange}
                            style={{ width: isMobile ? 100 : 120 }}
                            options={years.map(y => ({ label: `${y}`, value: y }))}
                        />

                        {/* Month Blocks - HIDE ON MOBILE */}
                        {!isMobile && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => {
                                    const isActive = selectedMonth === m;
                                    return (
                                        <div
                                            key={m}
                                            onClick={() => handleMonthClick(m)}
                                            style={{
                                                padding: '4px 12px',
                                                borderRadius: 4,
                                                cursor: 'pointer',
                                                border: isActive ? '1px solid #272F72' : '1px solid #d9d9d9',
                                                background: isActive ? '#e6f7ff' : '#fff',
                                                color: isActive ? '#272F72' : '#666',
                                                fontSize: 13,
                                                transition: 'all 0.2s',
                                                fontWeight: isActive ? 500 : 400
                                            }}
                                            onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.borderColor = '#40a9ff'; }}
                                            onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.borderColor = '#d9d9d9'; }}
                                        >
                                            T{m}
                                        </div>
                                    )
                                })}
                                {/* ALL BLOCK */}
                                <div
                                    onClick={() => {
                                        setSelectedMonth(null);
                                        const start = vnCalendarDay().year(selectedYear).startOf('year');
                                        const end = vnCalendarDay().year(selectedYear).endOf('year');
                                        changeFilters({ dateRange: [start, end] });
                                    }}
                                    style={{
                                        padding: '4px 12px',
                                        borderRadius: 4,
                                        cursor: 'pointer',
                                        border: selectedMonth === null ? '1px solid #722ed1' : '1px solid #d9d9d9',
                                        background: selectedMonth === null ? '#f9f0ff' : '#fff',
                                        color: selectedMonth === null ? '#722ed1' : '#666',
                                        fontSize: 13,
                                        transition: 'all 0.2s',
                                        fontWeight: selectedMonth === null ? 500 : 400
                                    }}
                                    onMouseEnter={(e) => { if (selectedMonth !== null) e.currentTarget.style.borderColor = '#b37feb'; }}
                                    onMouseLeave={(e) => { if (selectedMonth !== null) e.currentTarget.style.borderColor = '#d9d9d9'; }}
                                >
                                    All
                                </div>
                            </div>
                        )}
                    </div>

                    <RangePicker
                        style={{ width: isMobile ? '100%' : 300, flexShrink: 0 }}
                        placeholder={['Từ ngày', 'Đến ngày']}
                        value={dateRange as any}
                        onChange={(dates) => {
                            changeFilters({ dateRange: dates ?? [null, null] });
                            setSelectedMonth(null);
                        }}
                    />
                </div>

                {/* STATS CARDS - GSAP & Glassmorphism */}
                {!loadError && (kpi === 'error'
                    ? <Alert type="warning" message="Không tải được tổng đơn hàng"
                        action={<Button size="small" onClick={gate.retry}>Thử lại</Button>} />
                    : <SalesKpiDashboard metrics={kpi === 'loading' ? undefined : kpi} isMobile={!!isMobile} />)}
            </div>

            <PostCreateAttentionAlert canRetry={canUpdate} onRetried={fetchData} />

            <Card
                className={isMobile ? undefined : 'sales-order-desktop'}
                title={
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        <span style={{ fontSize: isMobile ? 16 : 18, fontWeight: 600 }}>Quản Lý Đơn Hàng</span>
                        {isMobile && searchInput}
                    </div>
                }
                extra={
                    isMobile ? (
                        <Space>
                            {canCreate && <Button type="primary" size="small" style={isMobile ? { minHeight: 36 } : undefined} icon={<PlusOutlined />} onClick={() => openDetailModal(null)}>Tạo</Button>}
                            <Dropdown
                                menu={{
                                    items: [
                                        ...(canCreate && isProductionEnabled ? [{ key: 'internal', label: 'Tạo Nhập Kho (NB)', icon: <AppstoreAddOutlined />, onClick: () => openDetailModal({ isInternal: true }) }] : []),
                                        { key: 'refresh', label: 'Làm mới', icon: <ReloadOutlined />, onClick: fetchData }
                                    ]
                                }}
                                trigger={['click']}
                                placement="bottomRight"
                            >
                                <Button size="small" icon={<MoreOutlined />} />
                            </Dropdown>
                        </Space>
                    ) : (
                        <Space wrap>
                            {canCreate && isProductionEnabled && <Button type="dashed" icon={<AppstoreAddOutlined />} onClick={() => openDetailModal({ isInternal: true })} style={{ borderColor: '#722ed1', color: '#722ed1' }}>Tạo Đơn Nhập Kho (Nội Bộ)</Button>}
                            <Button type="default" icon={<ShopOutlined />} onClick={() => navigate('/sales/pos')} style={{ borderColor: '#52c41a', color: '#52c41a' }}>Bán Lẻ (POS)</Button>
                            {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => openDetailModal(null)}>Tạo Đơn Mới</Button>}
                            <Button icon={<ReloadOutlined />} onClick={fetchData}>Làm mới</Button>
                        </Space>
                    )
                }
                bodyStyle={{ padding: isMobile ? '0 12px 12px' : '0 24px 24px' }}
            >
                <div className="sales-order-toolbar">
                    {showReturns ? (
                        <Button icon={<RollbackOutlined />} onClick={() => setShowReturns(false)}>Quay lại danh sách đơn</Button>
                    ) : (
                        <>
                            <div className="sales-order-filters">
                                {!isMobile && searchInput}
                                <Segmented<SalesGroup>
                                    className="sales-order-groups"
                                    value={group}
                                    options={result ? result.groups.map(({ value, label, count }) => ({
                                        value, label: label + ' (' + count + ')',
                                    })) : [...salesGroups]}
                                    onChange={value => changeFilters({ group: value, statuses: [] })}
                                />
                                <Select
                                    mode="multiple" allowClear maxTagCount="responsive"
                                    aria-label="Trạng thái chi tiết" placeholder="Trạng thái chi tiết"
                                    optionFilterProp="label" options={statusOptions(group)}
                                    value={statuses} onChange={values => changeFilters({ statuses: values })}
                                    className="sales-order-status"
                                />
                                <Select
                                    aria-label="Nguồn" prefix={<span style={{ color: '#64748B' }}>Nguồn</span>}
                                    options={[{ value: 'ALL', label: 'Tất cả' }, { value: 'WEBSITE', label: 'Website' }]}
                                    value={source} onChange={value => changeFilters({ source: value })} className="sales-order-source"
                                />
                            </div>
                            <div className="sales-order-actions">
                                <Button icon={<RollbackOutlined />} onClick={() => setShowReturns(true)}>Phiếu trả hàng</Button>
                                {!isMobile && <ColumnVisibilityPicker {...pickerProps} />}
                            </div>
                        </>
                    )}
                </div>

                {loadError && !showReturns && (
                    <Alert type="error" showIcon message="Không tải được danh sách đơn hàng"
                        action={<Button size="small" onClick={fetchData}>Thử lại</Button>} />
                )}
                {showReturns ? (
                    <SalesReturnListPanel onChanged={fetchData} />
                ) : isMobile ? (
                    <List
                        dataSource={result?.items ?? []}
                        locale={{ emptyText: loadError ? 'Chưa tải được dữ liệu' : 'Không có đơn hàng khớp bộ lọc' }}
                        loading={loading}
                        pagination={pagination}
                        renderItem={(r: any) => {
                            const total = Number(r.total_amount) || 0;
                            const remain = calculateOrderDebt(r);
                            const pct = calculateOrderPaymentPct(r);

                            // Status tag
                            const { color, label } = salesOrderStatus(r.status);

                            return (
                                <List.Item style={{ padding: '12px 0', borderBottom: '1px solid #f0f0f0' }}>
                                    <div style={{ width: '100%' }} onClick={() => openDetailModal(r)}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 8 }}>
                                            <div onClick={() => openDetailModal(r)} style={{ flex: 1 }}>
                                                <div style={{ fontWeight: 600, fontSize: 14, color: '#272F72' }}>{r.order_code}</div>
                                    {r.has_pending_payment && <Tag color="warning">Chờ kế toán xác nhận</Tag>}
                                    {r.has_returned_payment && <Tag color="error">Kế toán trả lại khoản thu</Tag>}
                                                <div style={{ fontSize: 13, color: '#333' }}>{r.customer?.name || r.customer_name || '-'}</div>
                                            </div>
                                            <Tag color={color}>{label}</Tag>
                                            {(() => {
                                                const retTag = getOrderReturnProgressTag(r?.return_progress_status);
                                                return retTag ? <Tag color={retTag.color}>{retTag.label}</Tag> : null;
                                            })()}
                                        </div>
                                        <div onClick={() => openDetailModal(r)}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                                                <div>
                                                    <span style={{ color: '#666' }}>Tổng: </span>
                                                    <span style={{ fontWeight: 600, color: '#262626' }}>{total.toLocaleString()}đ</span>
                                                </div>
                                                <div>
                                                    <span style={{ color: '#666' }}>Còn lại: </span>
                                                    <span style={{ fontWeight: 500, color: remain > 0 ? '#fa541c' : '#52c41a' }}>{remain.toLocaleString()}đ</span>
                                                </div>
                                            </div>
                                            <div style={{ marginTop: 8 }}>
                                                <Progress percent={pct} size="small" strokeColor={pct >= 100 ? '#52c41a' : '#272F72'} showInfo={false} />
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11, color: '#999' }}>
                                                <span>{formatVnDate(r.order_date)}</span>
                                                <span>{r.assigned_to?.full_name || '-'}</span>
                                                {r.require_invoice && (() => {
                                                    const inv = getInvoiceSummary(r.vat_invoice_data);
                                                    return (
                                                        <Tag color={inv.color} style={{ fontSize: 10, padding: '0 4px', lineHeight: '16px', margin: 0 }}>
                                                            {inv.count > 1 ? `${inv.count} HĐ` : 'Lấy hóa đơn'}
                                                        </Tag>
                                                    );
                                                })()}

                                            </div>
                                        </div>
                                        {/* Action buttons on mobile list item */}
                                        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10, paddingTop: 10, borderTop: '1px dashed #f0f0f0', gap: 12 }}>
                                            <div style={{ color: '#fa8c16', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => { e.stopPropagation(); handleCreateTask(r); }}>
                                                <BellOutlined /> <span>Nhắc nhở</span>
                                            </div>
                                            <div style={{ color: '#52c41a', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => { e.stopPropagation(); handleCopyLink(r.uuid); }}>
                                                <LinkOutlined /> <span>Link KH</span>
                                            </div>
                                            <div style={{ color: '#272F72', fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => { e.stopPropagation(); openDetailModal(r); }}>
                                                <EditOutlined /> <span>Chi tiết</span>
                                            </div>
                                        </div>
                                    </div>
                                </List.Item>
                            );
                        }}
                    />
                ) : (
                    <Table
                        dataSource={result?.items ?? []}
                        locale={{ emptyText: loadError ? 'Chưa tải được dữ liệu' : 'Không có đơn hàng khớp bộ lọc' }}
                        columns={visibleColumns}
                        rowKey="id"
                        loading={loading}
                        pagination={pagination}
                        size="middle"
                        scroll={{ x: visibleColumns.reduce((sum, column) => sum + column.width, 0) }}
                    />
                )}

                {/* MODALS */}
                <QuickTaskModal open={taskModalOpen} onClose={() => setTaskModalOpen(false)} initialValues={taskInitialValues} />

                <SalesOrderDetail
                    key={detailSession}
                    open={detailModalOpen}
                    onClose={() => {
                        if (!isCurrentRequest(detailSession, activeSession.current)) return;
                        ++activeSession.current;
                        setDetailModalOpen(false);
                        setDeepLinkTab(null);
                        setDeepLinkHighlight(null);
                    }}
                    onSuccess={async () => {
                        if (!isCurrentRequest(detailSession, activeSession.current)) return false;
                        fetchData();
                        if (editingOrder && editingOrder.order_code) {
                            const turn = ++refreshTurn.current;
                            const currentRequest = () => isCurrentOrderRequest(detailSession, activeSession.current, turn, refreshTurn.current);
                            return api.get(`/sales/${editingOrder.order_code}`, { timeout: 15000 }).then(res => {
                                if (!currentRequest()) return false;
                                setEditingOrder((current: any) => refreshOrder(current, editingOrder.id, res.data));
                                return true;
                            }).catch(() => {
                                const warning = orderRefreshWarning(currentRequest());
                                if (warning) message.warning(warning);
                                return false;
                            });
                        }
                    }}
                    onOrderCreated={(created) => {
                        if (!isCurrentRequest(detailSession, activeSession.current)) return;
                        fetchData();
                        setEditingOrder(created);
                    }}
                    initialData={editingOrder}
                    customers={customers.items}
                    customerState={customers}
                    onReloadCustomers={() => {
                        customers.invalidate();
                        void customers.ensureLoaded();
                    }}
                    products={products}
                    productsLoading={productsLoading}
                    productsError={productsError}
                    onRetryProducts={() => { void ensureProductsLoaded(); }}
                    users={users.items}
                    isQuotation={false}
                    defaultCommentTab={deepLinkTab || undefined}
                    highlightCommentId={deepLinkHighlight || undefined}
                />
                
                {isMobile && (
                    <FloatButton
                        icon={<ShopOutlined />}
                        type="primary"
                        style={{ ...getPosFloatingButtonPosition(copilotVisible), backgroundColor: '#52c41a' }}
                        tooltip={<div>Bán Lẻ (POS)</div>}
                        onClick={() => navigate('/sales/pos')}
                    />
                )}
            </Card>
        </div >
    );
};

export default SalesPage;
