import { vnCalendarDay, formatVnDate } from '../utils/dateUtils';
import ColumnVisibilityPicker, { useColumnVisibility } from '../components/common/ColumnVisibilityPicker';
import { quoteLabels, quoteViews } from '../utils/quoteViews';
import { parseCrmSalesResponse } from '../utils/crmSales';
import type { MenuProps } from 'antd';
import { salesOrderStatus } from '../utils/salesOrderStatus';
import { leadConversion } from '../utils/salesKpiDefinitions';
import { isCurrentRequest, isCurrentOrderRequest, refreshOrder } from '../utils/requestGuard';
import { orderRefreshWarning } from '../utils/salesRefresh';
import React, { useEffect, useState, useMemo } from 'react';
import { Dropdown, Table, Button, message, Card, Modal, Form, Input, Select, Space, Timeline, Drawer, Row, Col, Statistic, Divider, Popconfirm, Tooltip, Progress, Avatar, Tag, Badge, Tabs, InputNumber, Typography, DatePicker, List, Checkbox, Empty } from 'antd'; // <--- Đã thêm Tabs, Empty
import { EllipsisOutlined, UserOutlined, ClockCircleOutlined, CheckOutlined, CloseOutlined, SendOutlined, DollarOutlined, FileTextOutlined, PlusOutlined, ReloadOutlined, EditOutlined, DeleteOutlined, PrinterOutlined, LinkOutlined, CopyOutlined, UnorderedListOutlined, BellOutlined, SearchOutlined, FilterOutlined, RiseOutlined, TagOutlined, CalendarOutlined, RightOutlined, PhoneOutlined, MailOutlined, EnvironmentOutlined, InfoCircleOutlined } from '@ant-design/icons';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ordersLink } from '../utils/deepLink';
import api from '../utils/api';
import { catalogDeleteErrorMessage } from '../utils/catalogLifecycle';
import dayjs from 'dayjs';
import isBetween from 'dayjs/plugin/isBetween';
import QuotationTemplate from '../components/QuotationTemplate';
import useAiDraft from '../hooks/useAiDraft';
import SalesOrderDetail from '../components/SalesOrderDetail';
import QuickTaskModal from '../components/QuickTaskModal';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { Segmented } from 'antd';
import { AppstoreOutlined } from '@ant-design/icons';
import { DndContext, PointerSensor, TouchSensor, useDraggable, useDroppable, useSensor, useSensors } from '@dnd-kit/core';
import { groupLeads, leadIdleDays, leadSourceLabel, leadSources, type LeadStage } from '../utils/leadBoard';
import { formatCurrencyVND } from '../utils/alertsHelper';
import useSalesProductCatalog from '../hooks/useSalesProductCatalog';

dayjs.extend(isBetween);

const { Text } = Typography;

const viewStorageKey = 'crm_leads_view_mode';
const statusColors: Record<string, string> = {
    NEW: 'blue', CONTACTED: 'cyan', QUALIFIED: 'purple', NEGOTIATION: 'orange', WON: 'green', LOST: 'red'
};
const statusLabels: Record<string, string> = {
    NEW: 'Mới', CONTACTED: 'Đã liên hệ', QUALIFIED: 'Tiềm năng', NEGOTIATION: 'Đàm phán', WON: 'Thành công', LOST: 'Thất bại'
};

const maskedPhone = (phone?: string) => phone && phone.length > 3 ? '*******' + phone.slice(-3) : phone;

function LeadCard({ lead, draggable, onOpen }: { lead: any; draggable: boolean; onOpen: () => void }) {
    const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: lead.id, disabled: !draggable });
    const days = leadIdleDays(lead);
    return (
        <button type="button" ref={setNodeRef} {...(draggable ? attributes : {})} {...listeners} onClick={onOpen}
            style={{
                display: 'block', width: '100%', textAlign: 'left', font: 'inherit', color: 'inherit',
                background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: 12, marginTop: 10,
                overflowWrap: 'anywhere', cursor: draggable ? 'grab' : 'pointer', position: 'relative',
                zIndex: isDragging ? 1 : undefined, touchAction: 'manipulation',
                transform: transform ? `translate3d(${transform.x}px, ${transform.y}px, 0)` : undefined,
            }}>
            <strong>{lead.name}</strong>
            <div><PhoneOutlined /> {maskedPhone(lead.phone) || '—'}</div>
            <div style={{ color: '#272F72', fontWeight: 600, margin: '6px 0' }}>{formatCurrencyVND(Number(lead.potential_value))}</div>
            <div><UserOutlined /> {lead.assigned_to?.full_name || lead.assigned_to?.username || 'Chưa phân công'}</div>
            <div><ClockCircleOutlined /> {days === null ? 'Chưa có dữ liệu' : `${days} ngày chưa chăm sóc`}</div>
            <div>Nguồn: {leadSourceLabel(lead.lead_source)}</div>
        </button>
    );
}

const leadPageSize = 30;

function LeadColumn({ status, items, total, canUpdate, onOpen }: {
    status: LeadStage;
    items: any[];
    total: number;
    canUpdate: boolean;
    onOpen: (lead: any) => void;
}) {
    const [limit, setLimit] = useState(leadPageSize);
    const { setNodeRef, isOver } = useDroppable({ id: status });
    return (
        <section ref={setNodeRef} style={{ flex: '1 0 244px', minWidth: 244, minHeight: 230, padding: 10, borderRadius: 8, background: isOver ? '#e6f4ff' : '#f5f6fa' }}>
            <Tag color={statusColors[status]}>{statusLabels[status]}</Tag><strong>{items.length} lead</strong>
            <div style={{ marginTop: 6 }}>Tổng: {formatCurrencyVND(total)}</div>
            {items.slice(0, limit).map(lead => (
                <LeadCard key={lead.id} lead={lead} draggable={canUpdate} onOpen={() => onOpen(lead)} />
            ))}
            {items.length > limit && (
                <Button block style={{ marginTop: 10 }} onClick={() => setLimit(value => value + leadPageSize)}>
                    Xem thêm ({items.length - limit})
                </Button>
            )}
        </section>
    );
}

function LeadBoard({ leads, canUpdate, onOpen, onChange }: {
    leads: any[];
    canUpdate: boolean;
    onOpen: (lead: any) => void;
    onChange: (id: number, status: LeadStage) => Promise<void>;
}) {
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    );
    const { columns, ungrouped } = useMemo(() => groupLeads(leads), [leads]);
    return (
        <DndContext sensors={sensors} onDragEnd={({ active, over }) => {
            if (!canUpdate || !over) return;
            const lead = leads.find(item => item.id === active.id);
            const status = columns.find(column => column.status === over.id)?.status;
            if (!lead || !status || status === (lead.lead_status || 'NEW')) return;
            const save = () => onChange(lead.id, status);
            if (status === 'WON' || status === 'LOST') {
                Modal.confirm({ title: `Chuyển “${lead.name}” sang “${statusLabels[status]}”?`, okText: 'Xác nhận', cancelText: 'Hủy', onOk: save });
            } else void save();
        }}>
            {ungrouped > 0 && <p>Có {ungrouped} lead ngoài sáu giai đoạn. Chọn “Danh sách” để xem.</p>}
            <div style={{ display: 'flex', gap: 12, width: '100%', minWidth: 0, overflowX: 'auto', contain: 'inline-size', paddingBottom: 10 }}>
                {columns.map(({ status, items, total }) => (
                    <LeadColumn key={status} status={status} items={items} total={total} canUpdate={canUpdate} onOpen={onOpen} />
                ))}
            </div>
        </DndContext>
    );
}

const CrmPage: React.FC = () => {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const isMobile = useMobile();
    const { canCreate, canUpdate, canDelete } = usePermission('SALES');
    const { RangePicker } = DatePicker;

    // --- FILTER STATE ---
    const [dateRange, setDateRange] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null]>([null, null]);
    const [selectedYear, setSelectedYear] = useState(vnCalendarDay().year());
    const [selectedMonth, setSelectedMonth] = useState<number | null>(null);

    // Generate years
    const years = Array.from({ length: 5 }, (_, i) => vnCalendarDay().year() - 2 + i);

    const handleMonthClick = (month: number) => {
        setSelectedMonth(month);
        const start = dayjs().year(selectedYear).startOf('year').month(month - 1).startOf('month');
        const end = dayjs().year(selectedYear).startOf('year').month(month - 1).endOf('month');
        setDateRange([start, end]);
    };

    const handleAllMonthClick = () => {
        setSelectedMonth(null);
        const start = dayjs().year(selectedYear).startOf('year');
        const end = dayjs().year(selectedYear).endOf('year');
        setDateRange([start, end]);
    };

    const handleYearChange = (val: number) => {
        setSelectedYear(val);
        if (selectedMonth !== null) {
            const start = dayjs().year(val).startOf('year').month(selectedMonth - 1).startOf('month');
            const end = dayjs().year(val).startOf('year').month(selectedMonth - 1).endOf('month');
            setDateRange([start, end]);
        } else if (dateRange[0] && dateRange[1]) {
            // If All selected, update year range
            const start = dayjs().year(val).startOf('year');
            const end = dayjs().year(val).endOf('year');
            setDateRange([start, end]);
        }
    };

    const [activeTab, setActiveTab] = useState('LEAD');
    const [boardView, setBoardView] = useState(() => {
        try { return localStorage.getItem(viewStorageKey) === 'board'; } catch { return false; }
    });
    const [savingStatus, setSavingStatus] = useState(false);
    const [loading, setLoading] = useState(false);
    const [searchText, setSearchText] = useState(''); // State tìm kiếm

    // Data
    const [allCustomers, setAllCustomers] = useState<any[]>([]);
    const [customersFailed, setCustomersFailed] = useState(false);
    const [leads, setLeads] = useState<any[]>([]);
    const [quotes, setQuotes] = useState<any[]>([]);
    const [orders, setOrders] = useState<any[]>([]);
    // Khách có ít nhất 1 dòng bán hàng (kể cả báo giá, đơn huỷ) — thay quan hệ customer.orders mà /customers?lite=1 không trả.
    const [customerIdsWithSales, setCustomerIdsWithSales] = useState<Set<number>>(() => new Set());
    const [salesListLoaded, setSalesListLoaded] = useState(false);
    // Xác minh "khách đã có đơn" khi chọn khách trong form Lead: 'checking' khoá lưu, 'failed' buộc chọn lại.
    const [salesCheckState, setSalesCheckState] = useState<'idle' | 'checking' | 'failed'>('idle');
    const customerSelectTurn = React.useRef(0);
    const leadIdFromSelectRef = React.useRef(false);
    // Các trường form do lần chọn khách trước tự điền (nguồn, trạng thái, giá trị, phụ trách…).
    const autoFilledFromSelectRef = React.useRef(false);
    // Sửa Lead trực tiếp từ danh sách: không cho đổi khách/chế độ (tránh cập nhật nhầm Lead cũ).
    const [isDirectLeadEdit, setIsDirectLeadEdit] = useState(false);
    const { products, loading: productsLoading, error: productsError, ensureLoaded: ensureProductsLoaded, invalidate: invalidateProducts } = useSalesProductCatalog();
    const [users, setUsers] = useState<any[]>([]);

    // UI State
    const [isLeadModalOpen, setIsLeadModalOpen] = useState(false);
    const [followDrawerOpen, setFollowDrawerOpen] = useState(false);
    const [printOrder, setPrintOrder] = useState<any>(null);
    const previewOrder = async (record: any) => {
        try {
            const result = await api.get(`/sales/${record.order_code}`);
            setPrintOrder(result.data);
        } catch {
            message.error('Không tải được chứng từ để in');
        }
    };

    // Task Modal
    const [taskModalOpen, setTaskModalOpen] = useState(false);
    const [taskInitialValues, setTaskInitialValues] = useState<React.ComponentProps<typeof QuickTaskModal>['initialValues']>({});

    // Sales Order Detail
    const [detailModalOpen, setDetailModalOpen] = useState(false);
    const refreshTurn = React.useRef(0);
    const editTurn = React.useRef(0);
    const [deepLinkTab, setDeepLinkTab] = useState<string | null>(null);
    const [deepLinkHighlight, setDeepLinkHighlight] = useState<string | null>(null);
    const [editingOrder, setEditingOrder] = useState<any>(null);
    const [isQuotationMode, setIsQuotationMode] = useState(false);
    const [aiDraftQuotationId, setAiDraftQuotationId] = useState<string | null>(null);

    useAiDraft({
        expectedKind: 'quotation',
        onDraftLoaded: (draftDetail) => {
            editTurn.current++;
            void ensureProductsLoaded();
            setAiDraftQuotationId(draftDetail.id);
            setEditingOrder(draftDetail.payload);
            setIsQuotationMode(true);
            setDetailModalOpen(true);
        }
    });

    // Lead Modal
    const [currentCustomer, setCurrentCustomer] = useState<any>(null);
    const [isNewCustomerMode, setIsNewCustomerMode] = useState(false);
    const [editingLeadId, setEditingLeadId] = useState<number | null>(null);
    const [formLead] = Form.useForm();
    const [followNote, setFollowNote] = useState('');
    const [isReturningCustomer, setIsReturningCustomer] = useState(false);

    const customerOptionsForLead = useMemo(() => allCustomers.map((c: any) => ({
        label: `${c.code} - ${c.name} (${c.phone || 'N/A'})`,
        value: c.id,
        name: c.name,
        phone: c.phone
    })), [allCustomers]);

    const followTurn = React.useRef(0);
    const openFollow = (customer: any) => {
        followTurn.current++;
        if (customer.id !== currentCustomer?.id) setFollowNote('');
        setCurrentCustomer(customer);
        setFollowDrawerOpen(true);
    };
    const closeFollow = () => {
        followTurn.current++;
        setFollowDrawerOpen(false);
    };

    const loadTurn = React.useRef(0);
    const fetchData = async (errorMessage = 'Có lỗi khi tải dữ liệu.') => {
        // Làm mới danh sách: lần mở chi tiết đơn kế tiếp tải lại danh mục (giá/tồn mới).
        invalidateProducts();
        const turn = ++loadTurn.current;
        setLoading(true);
        try {
            const [resCust, resSales, resUsers] = await Promise.all([
                api.get('/customers?lite=1'),
                api.get('/sales?view=crm').catch(() => ({ data: null })),
                api.get('/lookups/users').catch(e => ({ data: [] }))
            ]);

            if (!isCurrentRequest(turn, loadTurn.current)) return;
            if (!Array.isArray(resCust.data)) throw new Error('Invalid customer list');
            const custData = resCust.data;
            setAllCustomers(custData);
            setCustomersFailed(false);
            setLeads(custData.filter((c: any) => c.type === 'LEAD').sort((a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()));

            // Sales
            const parsedSales = parseCrmSalesResponse(resSales.data);
            setSalesListLoaded(parsedSales.salesLoaded);
            setCustomerIdsWithSales(parsedSales.customerIdsWithSales);
            setQuotes(parsedSales.quotes);
            setOrders(parsedSales.orders);

            // Users
            setUsers(Array.isArray(resUsers.data) ? resUsers.data : []);

        } catch (error) {
            if (!isCurrentRequest(turn, loadTurn.current)) return;
            console.error("Error fetching data:", error);
            setCustomersFailed(true);
            message.error(errorMessage);
        } finally {
            if (isCurrentRequest(turn, loadTurn.current)) setLoading(false);
        }
    };

    useEffect(() => { fetchData(); }, []);

    useEffect(() => {
        const customerId = searchParams.get('customer');
        const orderId = searchParams.get('order');

        let shouldUpdateParams = false;

        if (customerId && allCustomers.length > 0) {
            const customer = allCustomers.find(c => c.id === parseInt(customerId, 10));
            if (customer) {
                openFollow(customer);
            }
            searchParams.delete('customer');
            shouldUpdateParams = true;
        }

        if (orderId) {
            const linkTab = searchParams.get('tab');
            const linkHighlight = searchParams.get('highlight');
            const openOrderById = async () => {
                const turn = ++editTurn.current;
                void ensureProductsLoaded();
                try {
                    const res = await api.get(`/sales/${orderId}`);
                    if (!isCurrentRequest(turn, editTurn.current)) return;
                    if (res.data) {
                        if (res.data.status !== 'QUOTATION') {
                            navigate(ordersLink(res.data.id ?? orderId, linkTab, linkHighlight) as string, { replace: true });
                            return;
                        }
                        setDeepLinkTab(linkTab);
                        setDeepLinkHighlight(linkHighlight);
                        setEditingOrder(res.data);
                        setIsQuotationMode(true);
                        setDetailModalOpen(true);
                    }
                } catch (e: any) {
                    if (!isCurrentRequest(turn, editTurn.current)) return;
                    const code = e?.response?.status;
                    if (code === 403) message.error('Bạn không có quyền xem đơn này');
                    else if (code === 404) message.error('Không tìm thấy đơn');
                    else message.error('Không mở được đơn, vui lòng thử lại');
                }
            };
            openOrderById();
            searchParams.delete('order');
            searchParams.delete('highlight');
            searchParams.delete('tab');
            shouldUpdateParams = true;
        }

        if (shouldUpdateParams) {
            setSearchParams(searchParams, { replace: true });
        }
    }, [searchParams, allCustomers]);

    // --- FILTERING ---
    const filterByDate = (list: any[]) => {
        if (!dateRange[0] || !dateRange[1]) return list;
        const start = dateRange[0].startOf('day');
        const end = dateRange[1].endOf('day');
        return list.filter(item => {
            const rawDate = item.order_date || item.created_at;
            if (!rawDate) return false;
            const date = vnCalendarDay(rawDate);
            return date.isValid() && date.isBetween(start, end, null, '[]');
        });
    };

    const dateFilteredLeads = useMemo(() => filterByDate(leads), [leads, dateRange]);
    const dateFilteredQuotes = useMemo(() => filterByDate(quotes), [quotes, dateRange]);
    const dateFilteredOrders = useMemo(() => filterByDate(orders), [orders, dateRange]);

    // --- LOGIC LỌC DỮ LIỆU (SEARCH) ---
    const getFilteredData = (data: any[], searchSource = false) => {
        let filtered = data;
        // Search
        if (searchText && searchText.trim()) {
            const lower = searchText.toLowerCase().trim();
            filtered = filtered.filter(item =>
                item.code?.toLowerCase().includes(lower) ||
                item.name?.toLowerCase().includes(lower) ||
                item.phone?.toLowerCase().includes(lower) ||
                item.customer?.name?.toLowerCase().includes(lower) ||
                item.customer?.phone?.toLowerCase().includes(lower) ||
                item.customer_name?.toLowerCase().includes(lower) ||
                item.order_code?.toLowerCase().includes(lower) ||
                item.assigned_to?.full_name?.toLowerCase().includes(lower) ||
                item.assigned_to?.username?.toLowerCase().includes(lower) ||
                (searchSource && (leadSourceLabel(item.lead_source).toLowerCase().includes(lower) ||
                    item.lead_source?.toLowerCase().includes(lower)))
            );
        }
        return filtered;
    };
    const filteredLeads = useMemo(() => getFilteredData(dateFilteredLeads, true), [dateFilteredLeads, searchText]);

    // --- ACTIONS ---
    const resetCustomerSelectCheck = () => {
        customerSelectTurn.current += 1;
        setSalesCheckState('idle');
    };

    const openCreateLead = () => {
        resetCustomerSelectCheck();
        leadIdFromSelectRef.current = false;
        autoFilledFromSelectRef.current = false;
        setIsDirectLeadEdit(false);
        setEditingLeadId(null);
        const autoCode = `LEAD-${vnCalendarDay().format('YYMMDD')}-${Math.floor(Math.random() * 1000)}`;
        formLead.setFieldsValue({ code: autoCode });
        formLead.resetFields(['name', 'phone', 'customer_id']);
        setIsNewCustomerMode(false);
        setIsReturningCustomer(false);
        setIsLeadModalOpen(true);
    };

    // Detect returning customer when selecting from existing list
    // null = không xác định được (danh sách bán hàng và chi tiết khách đều lỗi hoặc thiếu orders).
    const customerHasSales = async (customerId: number, selected: any): Promise<boolean | null> => {
        if (Array.isArray(selected?.orders)) return selected.orders.length > 0;
        if (salesListLoaded) return customerIdsWithSales.has(customerId);
        // Danh sách bán hàng tải lỗi: hỏi chi tiết khách (có quan hệ orders), không coi lỗi là "chưa có đơn".
        try {
            const res = await api.get(`/customers/${customerId}`);
            return Array.isArray(res.data?.orders) ? res.data.orders.length > 0 : null;
        } catch {
            return null;
        }
    };

    const handleCustomerSelect = async (customerId: number | undefined) => {
        if (isDirectLeadEdit) return;
        const turn = ++customerSelectTurn.current;
        // Bỏ kết quả của lần chọn trước (Lead cũ được gắn do chọn khách, cờ khách quay lại, các trường đã tự điền).
        if (leadIdFromSelectRef.current) {
            leadIdFromSelectRef.current = false;
            setEditingLeadId(null);
        }
        if (autoFilledFromSelectRef.current) {
            autoFilledFromSelectRef.current = false;
            formLead.resetFields(['name', 'phone', 'lead_source', 'lead_status', 'potential_value', 'assigned_to_id']);
        }
        setIsReturningCustomer(false);
        setSalesCheckState('idle');
        if (customerId == null) return;
        const selected = allCustomers.find((c: any) => c.id === customerId);
        if (selected) {
            setSalesCheckState('checking');
            const hasOrders = await customerHasSales(customerId, selected);
            // Người dùng đã đổi/xoá lựa chọn hoặc đóng form trong lúc chờ: bỏ kết quả cũ.
            if (turn !== customerSelectTurn.current || formLead.getFieldValue('customer_id') !== customerId) return;
            if (hasOrders === null) {
                setSalesCheckState('failed');
                message.error('Không kiểm tra được lịch sử đơn của khách này. Vui lòng chọn lại khách để thử lại.');
                return;
            }
            setSalesCheckState('idle');
            const isExistingCustomer = selected.type === 'CUSTOMER';
            const isExistingLead = selected.type === 'LEAD';

            if (hasOrders || isExistingCustomer) {
                setIsReturningCustomer(true);
                autoFilledFromSelectRef.current = true;
                formLead.setFieldsValue({ lead_source: 'RETURNING_CUSTOMER' });
                if (isExistingLead) {
                    // Existing lead - will update instead of creating new
                    leadIdFromSelectRef.current = true;
                    setEditingLeadId(selected.id);
                    formLead.setFieldsValue({
                        name: selected.name,
                        phone: selected.phone,
                        lead_status: selected.lead_status || 'NEW',
                        potential_value: selected.potential_value,
                        assigned_to_id: selected.assigned_to_id,
                    });
                    message.info('Khách hàng này đã có Lead. Hệ thống sẽ cập nhật Lead cũ.');
                }
            }
        } else {
            setSalesCheckState('idle');
        }
    };

    const handleEditLead = (lead: any) => {
        resetCustomerSelectCheck();
        leadIdFromSelectRef.current = false;
        autoFilledFromSelectRef.current = false;
        setIsDirectLeadEdit(true);
        setEditingLeadId(lead.id);
        setIsNewCustomerMode(false); // Default to existing customer mode technically, but for editing we reuse the form
        // Pre-fill
        formLead.setFieldsValue({
            ...lead,
            customer_id: lead.id, // For display logic mainly
            name: lead.name,
            phone: lead.phone,
            created_at: lead.created_at ? dayjs(lead.created_at) : dayjs()
        });
        setIsLeadModalOpen(true);
    };

    const handleDeleteLead = async (id: number) => {
        if (!canDelete) return;
        try {
            await api.delete(`/customers/${id}`);
            message.success('Đã xóa Lead'); fetchData();
        } catch (e: any) { message.error(catalogDeleteErrorMessage(e, 'Không thể xóa')); }
    };

    const handleCreateTask = (record: any, type: 'CRM' | 'SALES') => {
        setTaskInitialValues({
            title: type === 'CRM' ? `CSKH: ${record.name}` : `Follow đơn: ${record.order_code}`,
            reference_code: type === 'CRM' ? record.code : record.order_code,
            reference_type: type,
            description: type === 'CRM' ? `SĐT: ${record.phone}` : `Khách: ${record.customer?.name}`
        });
        setTaskModalOpen(true);
    };

    const handleSaveLead = async (values: any) => {
        if (editingLeadId ? (!canUpdate || (isReturningCustomer && !canCreate)) : (!canCreate || (!isNewCustomerMode && !canUpdate))) return;
        if (!isNewCustomerMode && salesCheckState !== 'idle') {
            message.warning(salesCheckState === 'checking'
                ? 'Đang kiểm tra lịch sử đơn của khách, vui lòng chờ.'
                : 'Chưa kiểm tra được lịch sử đơn của khách. Vui lòng chọn lại khách để thử lại.');
            return;
        }
        try {
            const { code, customer_id, name, phone, lead_status, potential_value, assigned_to_id, lead_source, created_at } = values;
            const payload = {
                name, phone, lead_status, lead_source,
                potential_value: Number(potential_value) || 0,
                assigned_to_id,
                created_at: created_at ? created_at.toISOString() : undefined
            };

            if (editingLeadId) {
                await api.put(`/customers/${editingLeadId}`, payload);
                if (isReturningCustomer) {
                    await api.post(`/customers/${editingLeadId}/follow`, { note: '🔄 Khách hàng cũ quay lại đặt hàng' });
                }
                message.success('Cập nhật thành công!');
            } else {
                if (isNewCustomerMode) {
                    if (!name || !phone) { message.error('Nhập Tên và SĐT'); return; }
                    const { data } = await api.post('/customers', { code, type: 'LEAD', ...payload });
                    if (data?.warning) message.warning(data.warning, 8);
                } else {
                    if (!customer_id) { message.error('Chọn khách hàng'); return; }
                    const selectedCust = allCustomers.find((c: any) => c.id === customer_id);
                    const existingType = selectedCust?.type || 'LEAD';
                    await api.put(`/customers/${customer_id}`, { type: existingType, ...payload });
                    const followNote = isReturningCustomer
                        ? 'Khách hàng cũ quay lại đặt hàng - Tạo Lead mới'
                        : 'Lead created';
                    await api.post(`/customers/${customer_id}/follow`, { note: followNote });
                }
                message.success('Tạo Lead thành công!');
            }
            setIsLeadModalOpen(false); setIsReturningCustomer(false); fetchData();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi lưu Lead'); }
    };

    const handleFollowLead = async () => {
        if (!canCreate) return;
        if (!followNote || !currentCustomer?.id) return;
        const turn = ++followTurn.current;
        const id = currentCustomer.id;
        try {
            await api.post(`/customers/${id}/follow`, { note: followNote });
            if (!isCurrentRequest(turn, followTurn.current)) return;
            message.success('Đã lưu ghi chú');
            setFollowNote(note => note === followNote ? '' : note);
            const res = await api.get(`/customers/${id}`);
            if (!isCurrentRequest(turn, followTurn.current) || res.data?.id !== id) return;
            setCurrentCustomer(res.data);
            fetchData();
        } catch {
            if (isCurrentRequest(turn, followTurn.current)) message.error('Lỗi');
        }
    };

    // --- Quick Status Change ---
    const handleChangeStatus = async (id: number, status: string) => {
        if (!canUpdate || savingStatus) return;
        setSavingStatus(true);
        try {
            await api.put(`/customers/${id}`, { lead_status: status });
            const updateStage = (rows: any[]) => rows.map(row =>
                row.id === id ? { ...row, lead_status: status } : row);
            setAllCustomers(updateStage);
            setLeads(updateStage);
            message.success('Đã cập nhật trạng thái');
            await fetchData('Không tải lại được danh sách');
        } catch {
            message.error('Không thể cập nhật trạng thái lead. Vui lòng thử lại.');
        } finally {
            setSavingStatus(false);
        }
    };

    const handleConvertQuote = async (id: number, accepted: boolean) => {
        if (!canCreate) return;
        try {
            await api.post(`/sales/${id}/convert`, { accepted });
            message.success(accepted ? 'Đã chốt báo giá!' : 'Đã hủy'); fetchData();
        } catch (e: any) { Modal.error({ title: 'Lỗi', content: e.response?.data?.message }); }
    };

    const handleDeleteQuote = (id: number, orderCode: string) => {
        if (!canDelete) return;
        let cascade = false;
        Modal.confirm({
            title: 'Xác nhận Xóa Báo Giá',
            content: (
                <div>
                    <p style={{ marginBottom: 10 }}>Xóa báo giá {orderCode}? Thao tác không thể hoàn tác.</p>
                    <Checkbox onChange={(e) => { cascade = e.target.checked; }}>
                        Xóa luôn các dữ liệu liên quan (Dự án, Task, Lịch sử...) nếu có
                    </Checkbox>
                </div>
            ),
            okText: 'Xóa',
            cancelText: 'Hủy',
            okButtonProps: { danger: true },
            onOk: async () => {
                try { 
                    if (!canDelete) return;
                    await api.delete(`/sales/quote/${id}?cascade=${cascade}`); 
                    message.success('Đã xóa'); 
                    fetchData(); 
                } catch (e: any) { 
                    Modal.error({ title: 'Lỗi', content: e.response?.data?.message || 'Không thể xóa báo giá' }); 
                }
            }
        });
    };

    const openDetailModal = async (record?: any, isQuote = false) => {
        const turn = ++editTurn.current;
        void ensureProductsLoaded();
        if (record) {
            try {
                const res = await api.get(`/sales/${record.order_code}`);
                if (!isCurrentRequest(turn, editTurn.current)) return;
                if (!res.data?.id || res.data.id !== record.id) throw new Error('Invalid order');
                setEditingOrder(res.data);
            } catch {
                if (!isCurrentRequest(turn, editTurn.current)) return;
                setEditingOrder(null);
                setDetailModalOpen(false);
                message.error('Không tải được đơn');
                return;
            }
        } else { setEditingOrder(null); }
        setIsQuotationMode(record ? (record.status === 'QUOTATION') : isQuote);
        setDetailModalOpen(true);
    };

    const handleCopyLink = (uuid: string) => {
        if (!uuid) return message.warning('Chưa có Link');
        const link = `${window.location.protocol}//${window.location.host}/portal/quote/${uuid}`;

        if (navigator.clipboard) {
            navigator.clipboard.writeText(link).then(() => message.success('Đã sao chép link báo giá')).catch(() => message.error('Không thể sao chép liên kết'));
        } else {
            // Fallback
            const textArea = document.createElement("textarea");
            textArea.value = link;
            document.body.appendChild(textArea);
            textArea.select();
            try {
                if (!document.execCommand('copy')) throw new Error();
                message.success('Đã sao chép link báo giá');
            } catch (err) {
                message.error('Không thể sao chép liên kết');
            }
            document.body.removeChild(textArea);
        }
    };

    const handleCloneQuote = async (record: any) => {
        const turn = ++editTurn.current;
        void ensureProductsLoaded();
        try {
            const res = await api.get(`/sales/${record.order_code}`);
            if (!isCurrentRequest(turn, editTurn.current)) return;
            const clonedData = { ...res.data, isClone: true };
            setEditingOrder(clonedData);
            setIsQuotationMode(true);
            setDetailModalOpen(true);
        } catch (e) {
            message.error('Không thể tải dữ liệu để nhân bản');
        }
    };

    // --- COLUMNS DEFINITION ---
    const leadColumns = [
        {
            title: 'Ngày tạo', dataIndex: 'created_at', width: 110,
            render: (t: any) => <span style={{ color: '#888' }}>{dayjs(t).format('DD/MM/YYYY')}</span>
        },
        {
            title: 'Trạng thái', dataIndex: 'lead_status', width: 145,
            render: (st: string, r: any) => (
                <Select
                    value={st || 'NEW'}
                    size="small"
                    style={{ width: 120 }}
                    disabled={!canUpdate || savingStatus}
                    onChange={(v) => handleChangeStatus(r.id, v)}
                    dropdownMatchSelectWidth={false}
                >
                    {Object.keys(statusLabels).map(k => (
                        <Select.Option key={k} value={k}>
                            <Tag color={statusColors[k]}>{statusLabels[k]}</Tag>
                        </Select.Option>
                    ))}
                </Select>
            )
        },
        {
            title: 'Giá trị (dự kiến)', dataIndex: 'potential_value', width: 135, align: 'right' as const,
            render: (v: any) => v ? <span style={{ color: '#fa8c16', fontWeight: 600 }}>{Number(v).toLocaleString()}</span> : '-'
        },
        {
            title: 'Phụ trách', dataIndex: 'assigned_to', width: 175,
            render: (u: any) => u ? (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                    <Tag
                        color="blue"
                        style={{
                            maxWidth: '100%',
                            whiteSpace: 'normal',
                            wordBreak: 'break-word',
                            height: 'auto',
                            lineHeight: '20px',
                            marginInlineEnd: 0,
                        }}
                    >
                        {u.full_name || u.username}
                    </Tag>
                </div>
            ) : '-'
        },
        {
            title: 'Khách hàng', dataIndex: 'name', width: 250,
            render: (t: any, r: any) => (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, minWidth: 0 }}>
                    <Avatar style={{ backgroundColor: '#272F72', flexShrink: 0 }} size="small">
                        {t ? t.charAt(0).toUpperCase() : 'U'}
                    </Avatar>
                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0, flex: 1 }}>
                        <a onClick={() => openFollow(r)} style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{t}</a>
                        <small style={{ color: '#888', overflowWrap: 'anywhere' }}>
                            {r.code} -
                            <Tooltip title={r.phone}>
                                <span style={{ cursor: 'pointer' }}>
                                    {maskedPhone(r.phone)}
                                </span>
                            </Tooltip>
                        </small>
                    </div>
                </div>
            )
        },
        {
            title: 'Nguồn', dataIndex: 'lead_source', width: 155,
            render: (s: string) => leadSourceLabel(s)
        },
        {
            title: 'Tiến độ', key: 'progress', width: 130,
            render: (_: any, r: any) => {
                const leadId = r.id;
                const myOrders = orders.filter((o: any) => o.customer?.id === leadId);
                const myQuotes = quotes.filter((q: any) => q.status === 'QUOTATION' && q.customer?.id === leadId);

                let pct = 10, status = 'normal', text = 'Mới tiếp cận';
                if (myQuotes.length > 0) { pct = 50; status = 'active'; text = 'Đang báo giá'; }
                if (myOrders.some((o: any) => ['SO_PENDING', 'SO_CONFIRMED'].includes(o.status))) { pct = 70; status = 'active'; text = 'Chốt đơn/HĐ'; }
                if (myOrders.some((o: any) => o.status === 'DEPOSITED')) { pct = 90; status = 'success'; text = 'Đang sản xuất'; }

                return <Tooltip title={text}><Progress percent={pct} size="small" status={status as any} showInfo={false} strokeColor={pct === 90 ? '#52c41a' : '#272F72'} /></Tooltip>
            }
        },
        {
            title: 'Ghi chú gần nhất', dataIndex: 'history', ellipsis: true, width: 180,
            render: (h: any[]) => h && h.length > 0 ? (
                <Tooltip title={h[0].note}>
                    <span><ClockCircleOutlined style={{ fontSize: 10, marginRight: 5 }} /> {h[0].note}</span>
                </Tooltip>
            ) : <span style={{ color: '#ccc' }}>-</span>
        },
        {
            title: '', key: 'act', align: 'right' as const, width: 140,
            render: (_: any, r: any) => (
                <Space size="small">
                    <Tooltip title="Chăm sóc"><Button size="small" icon={<ClockCircleOutlined />} onClick={() => openFollow(r)} /></Tooltip>
                    <Tooltip title="Tạo nhắc nhở"><Button size="small" icon={<BellOutlined />} onClick={() => handleCreateTask(r, 'CRM')} /></Tooltip>
                    {canUpdate && <Tooltip title="Sửa"><Button size="small" icon={<EditOutlined />} onClick={() => handleEditLead(r)} /></Tooltip>}
                    {canDelete && <Popconfirm title="Xóa?" onConfirm={() => handleDeleteLead(r.id)}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm>}
                </Space>
            )
        }
    ];

    const [quoteView, setQuoteView] = useState<keyof typeof quoteLabels>('all');
    const [userId] = useState(() => {
        try { return Number(JSON.parse(localStorage.getItem('user') ?? 'null')?.id); }
        catch { return NaN; }
    });
    const views = quoteViews(getFilteredData(dateFilteredQuotes), userId);
    const quoteCode = (r: any) => {
        if (r.status === 'QUOTATION') return <Tag color="orange">{r.order_code}</Tag>;
        if (r.status === 'CANCELLED') return <Space wrap size={4}>{r.order_code}<Tag color="red">{salesOrderStatus('CANCELLED').label}</Tag></Space>;
        return <Link to={'/orders?order=' + r.id}>Đã chốt → {r.order_code}</Link>;
    };

    const quoteActions = (r: any) => {
        const open = r.status === 'QUOTATION';
        const items: MenuProps['items'] = [];
        if (open && canUpdate) items.push({ key: 'edit', label: 'Sửa', icon: <EditOutlined />, onClick: () => openDetailModal(r, true) });
        items.push({ key: 'print', label: 'Xem trước/In', icon: <PrinterOutlined />, onClick: () => previewOrder(r) });
        if (open) items.push({ key: 'link', label: 'Sao chép link cho khách', icon: <LinkOutlined />, onClick: () => handleCopyLink(r.uuid) });
        if (canUpdate) items.push({ key: 'clone', label: 'Nhân bản', icon: <CopyOutlined />, onClick: () => handleCloneQuote(r) });
        items.push({ key: 'task', label: 'Tạo nhắc việc', icon: <BellOutlined />, onClick: () => handleCreateTask(r, 'SALES') });
        if (canDelete && (open || r.status === 'CANCELLED')) {
            items.push({ type: 'divider' }, {
                key: 'delete', danger: true, label: 'Xóa', icon: <DeleteOutlined />,
                onClick: () => handleDeleteQuote(r.id, r.order_code),
            });
        }
        return (
            <Space size={6}>
                {open && canCreate ? (
                    <Popconfirm title="Xác nhận chốt đơn?" onConfirm={() => handleConvertQuote(r.id, true)} okText="Chốt" cancelText="Hủy">
                        <Button type="primary" size="small" icon={<CheckOutlined />}>Chốt đơn</Button>
                    </Popconfirm>
                ) : <Button size="small" onClick={() => previewOrder(r)}>Xem</Button>}
                <Dropdown menu={{ items }} trigger={['click']} placement="bottomRight">
                    <Button size="small" aria-label="Thao tác khác" icon={<EllipsisOutlined />} />
                </Dropdown>
            </Space>
        );
    };

    const quoteColumns = [
        { key: 'code', title: 'Mã báo giá', locked: true, fixed: 'left' as const, width: 185, render: (_: unknown, r: any) => quoteCode(r) },
        { key: 'customer', title: 'Khách hàng', width: 210, dataIndex: 'customer', render: (c: any, r: any) => <b>{c?.name || r.customer_name || 'Khách lẻ'}</b> },
        { key: 'amount', title: 'Giá trị', width: 145, dataIndex: 'total_amount', align: 'right' as const, render: (v: any) => <b style={{ color: '#cf1322' }}>{Number(v).toLocaleString()}</b> },
        { key: 'owner', title: 'Phụ trách', width: 165, dataIndex: 'assigned_to', ellipsis: true, render: (u: any) => u?.full_name || u?.username || '-' },
        { key: 'date', title: 'Ngày tạo', width: 125, dataIndex: 'order_date', render: (t: any) => <small>{t ? formatVnDate(t) : '-'}</small> },
        { key: 'actions', title: 'Thao tác', locked: true, align: 'center' as const, width: 175, render: (_: unknown, r: any) => quoteActions(r) },
    ];
    const { visibleColumns, pickerProps } = useColumnVisibility('crm_quotes_visible_columns', quoteColumns);

    const detailSession = editTurn.current;
    return (
        <div style={{ minWidth: 0, maxWidth: '100%' }}>
            {/* FILTER BAR - MOBILE FRIENDLY */}
            <div style={{ marginBottom: 16, display: 'flex', flexDirection: isMobile ? 'column' : 'row', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, maxWidth: '100%', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: isMobile ? 14 : 16, fontWeight: 600, color: '#555', whiteSpace: 'nowrap' }}><CalendarOutlined /> Thống kê:</span>
                    <Select
                        value={selectedYear}
                        onChange={handleYearChange}
                        style={{ width: isMobile ? 100 : 120 }}
                        options={years.map(y => ({ label: `${y}`, value: y }))}
                    />
                    {/* Month Blocks - Horizontal scrollable on mobile */}
                    <div style={{
                        display: 'flex',
                        gap: 4,
                        overflowX: 'auto',
                        paddingBottom: isMobile ? 4 : 0,
                        maxWidth: '100%',
                        WebkitOverflowScrolling: 'touch',
                        scrollbarWidth: 'none',
                        msOverflowStyle: 'none'
                    }}>
                        {Array.from({ length: 12 }, (_, i) => i + 1).map(m => {
                            const isActive = selectedMonth === m;
                            return (
                                <div
                                    key={m}
                                    onClick={() => handleMonthClick(m)}
                                    style={{
                                        padding: isMobile ? '3px 10px' : '4px 12px',
                                        borderRadius: 4,
                                        cursor: 'pointer',
                                        border: isActive ? '1px solid #272F72' : '1px solid #d9d9d9',
                                        background: isActive ? '#e6f7ff' : '#fff',
                                        color: isActive ? '#272F72' : '#666',
                                        fontSize: 13,
                                        flexShrink: 0,
                                        transition: 'all 0.2s',
                                        fontWeight: isActive ? 500 : 400
                                    }}
                                    onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.borderColor = '#40a9ff'; }}
                                    onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.borderColor = '#d9d9d9'; }}
                                >
                                    T{m}
                                </div>
                            );
                        })}
                        {/* ALL BLOCK */}
                        <div
                            onClick={handleAllMonthClick}
                            style={{
                                padding: isMobile ? '3px 10px' : '4px 12px',
                                borderRadius: 4,
                                cursor: 'pointer',
                                border: selectedMonth === null ? '1px solid #722ed1' : '1px solid #d9d9d9',
                                background: selectedMonth === null ? '#f9f0ff' : '#fff',
                                color: selectedMonth === null ? '#722ed1' : '#666',
                                fontSize: 13,
                                flexShrink: 0,
                                transition: 'all 0.2s',
                                fontWeight: selectedMonth === null ? 500 : 400
                            }}
                            onMouseEnter={(e) => { if (selectedMonth !== null) e.currentTarget.style.borderColor = '#b37feb'; }}
                            onMouseLeave={(e) => { if (selectedMonth !== null) e.currentTarget.style.borderColor = '#d9d9d9'; }}
                        >
                            All
                        </div>
                    </div>
                </div>
                <RangePicker
                    style={{ width: isMobile ? '100%' : 260 }}
                    placeholder={['Từ ngày', 'Đến ngày']}
                    value={dateRange as any}
                    onChange={(dates) => {
                        setDateRange(dates as any);
                        if (dates) setSelectedMonth(null);
                    }}
                />
            </div>

            {/* KPI DASHBOARD - HORIZONTAL SCROLL ON MOBILE */}
            <div style={{ overflowX: isMobile ? 'auto' : 'visible', marginBottom: 16 }}>
                <Row gutter={[isMobile ? 8 : 16, 8]} wrap={!isMobile} style={{ flexWrap: isMobile ? 'nowrap' : 'wrap', minWidth: isMobile ? 500 : 'auto' }}>
                    <Col flex={isMobile ? '160px' : 1}><Card bordered={false} bodyStyle={{ padding: isMobile ? 8 : 12 }} style={{ background: 'linear-gradient(135deg, #e6f7ff 0%, #ffffff 100%)' }}><Statistic title="Leads" value={dateFilteredLeads.length} prefix={<UserOutlined style={{ color: '#272F72' }} />} valueStyle={{ fontSize: isMobile ? 16 : 24 }} /></Card></Col>
                    <Col flex={isMobile ? '160px' : 1}><Card bordered={false} bodyStyle={{ padding: isMobile ? 8 : 12 }} style={{ background: 'linear-gradient(135deg, #fff7e6 0%, #ffffff 100%)' }}><Statistic title="Báo Giá" value={dateFilteredQuotes.length} prefix={<FileTextOutlined style={{ color: '#fa8c16' }} />} valueStyle={{ fontSize: isMobile ? 16 : 24 }} /></Card></Col>
                    <Col flex={isMobile ? '160px' : 1}><Card bordered={false} bodyStyle={{ padding: isMobile ? 8 : 12 }} style={{ background: 'linear-gradient(135deg, #f6ffed 0%, #ffffff 100%)' }}><Statistic title={<span>Chuyển đổi <Tooltip title="Trong số lead tạo trong kỳ, kể cả lead đã chuyển thành khách, tỷ lệ này cho biết bao nhiêu phần trăm có ít nhất một đơn cùng mã khách hàng trong kỳ. Mỗi lead chỉ tính một lần, bỏ qua báo giá và đơn hủy. Không có lead thì hiện N/A."><InfoCircleOutlined tabIndex={0} /></Tooltip></span>} value={leadConversion(filterByDate(allCustomers), dateFilteredOrders)} prefix={<RiseOutlined style={{ color: '#52c41a' }} />} valueStyle={{ fontSize: isMobile ? 16 : 24 }} /></Card></Col>
                </Row>
            </div>

            <Card
                bodyStyle={{ padding: isMobile ? '8px 12px' : '12px 24px' }}
                title={
                    <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', alignItems: isMobile ? 'stretch' : 'center', gap: isMobile ? 8 : 10 }}>
                        <span style={{ fontSize: isMobile ? 16 : 18 }}>CRM</span>
                        <Input prefix={<SearchOutlined />} placeholder="Tìm kiếm..." style={{ width: isMobile ? '100%' : 250, fontSize: 13 }} value={searchText} onChange={e => setSearchText(e.target.value)} allowClear />
                    </div>
                }
                extra={
                    isMobile ? (
                        <Button icon={<ReloadOutlined />} onClick={() => fetchData()} />
                    ) : (
                        <Space>
                            <Button icon={<UnorderedListOutlined />} onClick={() => navigate('/sales/pricelist')}>Bảng Giá</Button>
                            <Button icon={<ReloadOutlined />} onClick={() => fetchData()}>Làm mới</Button>
                        </Space>
                    )
                }
            >
                <Tabs
                    activeKey={activeTab}
                    onChange={setActiveTab}
                    type="card"
                    items={[
                        {
                            key: 'LEAD', label: <span><UserOutlined /> Leads ({dateFilteredLeads.length})</span>,
                            children: (
                                <>
                                    <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'flex-end', gap: 12 }}>
                                        {!isMobile && <Segmented
                                            value={boardView ? 'board' : 'list'}
                                            options={[
                                                { label: 'Danh sách', value: 'list', icon: <UnorderedListOutlined /> },
                                                { label: 'Bảng', value: 'board', icon: <AppstoreOutlined /> },
                                            ]}
                                            onChange={value => {
                                                setBoardView(value === 'board');
                                                try { localStorage.setItem(viewStorageKey, String(value)); } catch { /* Chỉ nhớ trong phiên hiện tại. */ }
                                            }}
                                        />}
                                        {canCreate && <Button type="primary" onClick={openCreateLead} icon={<PlusOutlined />}>{isMobile ? 'Tạo' : 'Tạo lead mới'}</Button>}
                                    </div>
                                    {isMobile ? (
                                        <List
                                            dataSource={filteredLeads}
                                            pagination={{ pageSize: 8, size: 'small', align: 'center' }}
                                            locale={{ emptyText: <Empty description="Không có dữ liệu lead" /> }}
                                            renderItem={(r: any) => {
                                                const statusKey = r.lead_status || 'NEW';
                                                const statusLabel = statusLabels[statusKey] || statusKey;
                                                const statusColor = statusColors[statusKey] || 'default';
                                                const potentialVal = Number(r.potential_value) || 0;

                                                return (
                                                    <Card
                                                        size="small"
                                                        style={{
                                                            marginBottom: 10,
                                                            borderRadius: 8,
                                                            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                                                            border: '1px solid #e8e8e8',
                                                            maxWidth: '100%',
                                                            overflow: 'hidden',
                                                        }}
                                                        bodyStyle={{ padding: 12 }}
                                                    >
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 6, minWidth: 0 }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
                                                                <Avatar style={{ backgroundColor: '#272F72', flexShrink: 0 }} size="small">
                                                                    {(r.name || 'U').charAt(0).toUpperCase()}
                                                                </Avatar>
                                                                <div style={{ minWidth: 0, flex: 1 }}>
                                                                    <div style={{ fontWeight: 600, fontSize: 14, color: '#262626', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        <a onClick={() => openFollow(r)} style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                            {r.name || 'Chưa đặt tên'}
                                                                        </a>
                                                                    </div>
                                                                    <div style={{ fontSize: 12, color: '#8c8c8c', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                        {r.code}
                                                                        {r.phone && (
                                                                            <>
                                                                                {' • '}
                                                                                <a href={`tel:${r.phone}`} onClick={(e) => e.stopPropagation()} style={{ color: '#272F72' }}>
                                                                                    <PhoneOutlined style={{ fontSize: 11 }} /> {r.phone}
                                                                                </a>
                                                                            </>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <Tag color={statusColor} style={{ margin: 0, flexShrink: 0 }}>{statusLabel}</Tag>
                                                        </div>

                                                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '4px 12px', background: '#fafafa', padding: '6px 10px', borderRadius: 6, margin: '8px 0', fontSize: 12 }}>
                                                            <div>
                                                                <span style={{ color: '#8c8c8c' }}>Dự kiến: </span>
                                                                <b style={{ color: potentialVal > 0 ? '#fa8c16' : '#bfbfbf' }}>
                                                                    {potentialVal > 0 ? `${potentialVal.toLocaleString()}đ` : '-'}
                                                                </b>
                                                            </div>
                                                            <div>
                                                                <span style={{ color: '#8c8c8c' }}>Phụ trách: </span>
                                                                <span style={{ color: '#595959', fontWeight: 500 }}>
                                                                    {r.assigned_to?.full_name || r.assigned_to?.username || 'Chưa gán'}
                                                                </span>
                                                            </div>
                                                            <div>
                                                                <span style={{ color: '#8c8c8c' }}>Nguồn: </span>
                                                                <span style={{ color: '#595959' }}>{leadSourceLabel(r.lead_source)}</span>
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
                                                            <span style={{ fontSize: 11, color: '#bfbfbf' }}>
                                                                {r.created_at ? formatVnDate(r.created_at) : '-'}
                                                            </span>
                                                            <Space size={4}>
                                                                <Tooltip title="Chăm sóc">
                                                                    <Button size="small" icon={<ClockCircleOutlined />} onClick={() => openFollow(r)} />
                                                                </Tooltip>
                                                                <Tooltip title="Nhắc việc">
                                                                    <Button size="small" icon={<BellOutlined />} onClick={() => handleCreateTask(r, 'CRM')} />
                                                                </Tooltip>
                                                                {canUpdate && (
                                                                    <Tooltip title="Sửa">
                                                                        <Button size="small" icon={<EditOutlined />} onClick={() => handleEditLead(r)} />
                                                                    </Tooltip>
                                                                )}
                                                                {canDelete && (
                                                                    <Popconfirm title="Xóa lead này?" onConfirm={() => handleDeleteLead(r.id)} okText="Xóa" cancelText="Hủy">
                                                                        <Button size="small" danger icon={<DeleteOutlined />} />
                                                                    </Popconfirm>
                                                                )}
                                                            </Space>
                                                        </div>
                                                    </Card>
                                                );
                                            }}
                                        />
                                    ) : boardView ? (
                                        <LeadBoard leads={filteredLeads} canUpdate={canUpdate && !savingStatus}
                                            onChange={handleChangeStatus} onOpen={openFollow} />
                                    ) : (
                                        <Table
                                            dataSource={filteredLeads}
                                            columns={leadColumns}
                                            rowKey="id"
                                            scroll={{ x: leadColumns.reduce((sum, c) => sum + (c.width || 0), 0) }}
                                            pagination={{ pageSize: 8, showTotal: (total) => `Tổng ${total} lead` }}
                                        />
                                    )}
                                </>
                            )
                        },
                        {
                            key: 'QUOTE', label: <span><FileTextOutlined /> Báo Giá ({dateFilteredQuotes.length})</span>,
                            children: (
                                <>
                                    <div style={{ marginBottom: 12, display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between' }}>
                                        <Space wrap>
                                            {(Object.keys(quoteLabels) as (keyof typeof quoteLabels)[]).map(key => (
                                                <Button key={key} aria-pressed={key === quoteView} type={key === quoteView ? 'primary' : 'default'}
                                                    onClick={() => setQuoteView(key)}>
                                                    {quoteLabels[key]} ({views[key].length})
                                                </Button>
                                            ))}
                                        </Space>
                                        <Space wrap>
                                            {!isMobile && <ColumnVisibilityPicker {...pickerProps} />}
                                            {canCreate && <Button type="primary" onClick={() => openDetailModal(null, true)} icon={<PlusOutlined />}>{isMobile ? 'Tạo' : 'Tạo Báo Giá'}</Button>}
                                        </Space>
                                    </div>
                                    {isMobile ? (
                                        <List
                                            key={quoteView} dataSource={views[quoteView]}
                                            pagination={{ pageSize: 8, size: 'small', align: 'center' }}
                                            locale={{ emptyText: <Empty description="Không có dữ liệu Báo Giá" /> }}
                                            renderItem={(r: any) => {
                                                const total = Number(r.total_amount) || 0;
                                                const customerName = r.customer?.name || r.customer_name || 'Khách lẻ';


                                                return (
                                                    <Card
                                                        size="small"
                                                        style={{
                                                            marginBottom: 10,
                                                            borderRadius: 8,
                                                            boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
                                                            border: '1px solid #e8e8e8'
                                                        }}
                                                        bodyStyle={{ padding: 12 }}
                                                    >
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                                                            <div>
                                                                {quoteCode(r)}
                                                                <div style={{ fontWeight: 600, fontSize: 14, color: '#262626', marginTop: 4 }}>
                                                                    {customerName}
                                                                </div>
                                                            </div>

                                                        </div>

                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: '#fafafa', padding: '6px 10px', borderRadius: 6, margin: '8px 0', fontSize: 12 }}>
                                                            <div>
                                                                <span style={{ color: '#8c8c8c' }}>Giá trị: </span>
                                                                <b style={{ color: '#cf1322', fontSize: 13 }}>{total.toLocaleString()}đ</b>
                                                            </div>
                                                            <div style={{ textAlign: 'right' }}>
                                                                <div style={{ color: '#595959', fontWeight: 500 }}>
                                                                    {r.assigned_to?.full_name || r.assigned_to?.username || 'Chưa gán'}
                                                                </div>
                                                                <div style={{ fontSize: 11, color: '#8c8c8c' }}>
                                                                    {r.order_date ? formatVnDate(r.order_date) : '-'}
                                                                </div>
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 4, paddingTop: 4 }}>
                                                            {quoteActions(r)}
                                                        </div>
                                                    </Card>
                                                );
                                            }}
                                        />
                                    ) : (
                                        <Table key={quoteView} dataSource={views[quoteView]} columns={visibleColumns} rowKey="id"
                                            scroll={{ x: visibleColumns.reduce((sum, c) => sum + c.width, 0) }} pagination={{ pageSize: 8 }} />
                                    )}
                                </>
                            )
                        }
                    ]} />
            </Card>

            <SalesOrderDetail 
                open={detailModalOpen} 
                onClose={() => { editTurn.current++; refreshTurn.current++; setDetailModalOpen(false); setAiDraftQuotationId(null); setDeepLinkTab(null); setDeepLinkHighlight(null); }} 
                onOrderCreated={(created) => {
                    if (!isCurrentRequest(detailSession, editTurn.current)) return;
                    fetchData();
                    setEditingOrder(created);
                }}
                onSuccess={async () => {
                    if (!isCurrentRequest(detailSession, editTurn.current)) return false;
                    fetchData();
                    if (editingOrder && editingOrder.order_code) {
                        const turn = ++refreshTurn.current;
                        const currentRequest = () => isCurrentOrderRequest(detailSession, editTurn.current, turn, refreshTurn.current);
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
                initialData={editingOrder} 
                isQuotation={isQuotationMode} 
                defaultCommentTab={deepLinkTab || undefined}
                highlightCommentId={deepLinkHighlight || undefined}
                customers={allCustomers}
                customerState={{ loading, error: customersFailed }}
                onReloadCustomers={() => { void fetchData(); }}
                products={products} 
                productsLoading={productsLoading}
                productsError={productsError}
                onRetryProducts={() => { void ensureProductsLoaded(); }}
                users={users} 
                aiDraftId={aiDraftQuotationId || undefined}
            />
            {printOrder && <QuotationTemplate data={printOrder}
                type={printOrder.status === 'QUOTATION' ? 'QUOTATION' : 'SALES_INVOICE'}
                close={() => setPrintOrder(null)} />}
            <QuickTaskModal open={taskModalOpen} onClose={() => setTaskModalOpen(false)} initialValues={taskInitialValues} />

            <Modal title={editingLeadId ? "Cập nhật Lead" : "Tạo Lead"} open={isLeadModalOpen} onCancel={() => { resetCustomerSelectCheck(); setIsLeadModalOpen(false); formLead.resetFields(); }} onOk={() => formLead.submit()} okButtonProps={{ disabled: !isNewCustomerMode && salesCheckState === 'checking' }} width={isMobile ? '100%' : 520} style={isMobile ? { top: 10 } : undefined}>
                <Form form={formLead} layout="vertical" onFinish={handleSaveLead}>
                    <Form.Item name="code" label="Mã Lead"><Input disabled /></Form.Item>

                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="created_at" label="Ngày tạo Lead" initialValue={dayjs()} rules={[{ required: true, message: 'Vui lòng chọn ngày tạo' }]}>
                                <DatePicker showTime format="DD/MM/YYYY HH:mm" style={{ width: '100%' }} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="lead_status" label="Trạng thái" initialValue="NEW">
                                <Select>
                                    {Object.keys(statusLabels).map(k => <Select.Option key={k} value={k}>{statusLabels[k]}</Select.Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                    </Row>
                    {!isNewCustomerMode ? (
                        <>
                        <Form.Item label="Khách hàng có sẵn" name="customer_id" rules={[{ required: !isNewCustomerMode }]}>
                            <Select showSearch placeholder="Tìm theo tên/sđt" optionFilterProp="label" options={customerOptionsForLead} allowClear disabled={isDirectLeadEdit} onChange={(v) => handleCustomerSelect(v ?? undefined)} />
                        </Form.Item>
                        {isReturningCustomer && (
                            <div style={{ background: '#fff7e6', border: '1px solid #ffd591', borderRadius: 6, padding: '8px 12px', marginBottom: 12 }}>
                                <span style={{ color: '#d48806', fontWeight: 500 }}><ReloadOutlined /> Khách hàng cũ quay lại</span>
                                <span style={{ color: '#8c8c8c', fontSize: 12, marginLeft: 8 }}>Nguồn Lead sẽ tự động chọn "Khách hàng cũ"</span>
                            </div>
                        )}
                        </>
                    ) : (
                        <>
                            <Divider orientation="left">KH Mới</Divider>
                            <Form.Item name="name" label="Tên KH" rules={[{ required: isNewCustomerMode }]}><Input /></Form.Item>
                            <Form.Item name="phone" label="SĐT" rules={[{ required: isNewCustomerMode }]}><Input /></Form.Item>
                        </>
                    )}

                    <Row gutter={16}>
                        <Col span={24}>
                            <Form.Item name="potential_value" label="Giá trị đơn hàng (dự kiến)">
                                <InputNumber style={{ width: '100%' }} formatter={value => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} parser={(value: any) => value.replace(/\$\s?|(,*)/g, '')} />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Row>
                        <Col span={24}>
                            <Form.Item name="assigned_to_id" label="Nhân viên phụ trách">
                                <Select allowClear showSearch optionFilterProp="label" options={users.map(u => ({ label: u.full_name || u.username, value: u.id }))} />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row>
                        <Col span={24}>
                            <Form.Item name="lead_source" label="Nguồn Lead">
                                <Select allowClear placeholder="Chọn nguồn Lead">
                                    {Object.entries(leadSources).map(([value, label]) => <Select.Option key={value} value={value}>{label}</Select.Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                    </Row>
                    <Button type="link" disabled={isDirectLeadEdit} onClick={() => { setIsNewCustomerMode(!isNewCustomerMode); formLead.resetFields(['name', 'phone', 'customer_id']); handleCustomerSelect(undefined); }}>
                        {isNewCustomerMode ? "Chọn KH có sẵn" : "+ Thêm KH Mới"}
                    </Button>
                </Form>
            </Modal>

            <Drawer title={`Chăm sóc: ${currentCustomer?.name}`} width={isMobile ? '100%' : 450} open={followDrawerOpen} onClose={closeFollow} footer={canCreate && <Button type="primary" block onClick={() => { closeFollow(); editTurn.current++; void ensureProductsLoaded(); setEditingOrder({ customer_id: currentCustomer.id }); setIsQuotationMode(true); setDetailModalOpen(true); }}>Tạo Báo Giá Ngay</Button>}>
                {/* Customer Info Section */}
                <div style={{ background: '#f6f8fa', borderRadius: 8, padding: 12, marginBottom: 16 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
                        <Avatar style={{ backgroundColor: '#272F72' }} icon={<UserOutlined />} />
                        <div>
                            <div style={{ fontWeight: 600, fontSize: 15 }}>{currentCustomer?.name}</div>
                            <div style={{ fontSize: 12, color: '#666' }}>{currentCustomer?.code}</div>
                        </div>
                    </div>
                    <div style={{ fontSize: 13, color: '#555' }}>
                        {currentCustomer?.phone && <div><PhoneOutlined /> {currentCustomer.phone}</div>}
                        {currentCustomer?.email && <div><MailOutlined /> {currentCustomer.email}</div>}
                        {currentCustomer?.address && <div><EnvironmentOutlined /> {currentCustomer.address}</div>}
                    </div>
                </div>

                {/* Add Note Section */}
                <div style={{ marginBottom: 20 }}>
                    <Input.TextArea rows={3} value={followNote} onChange={e => setFollowNote(e.target.value)} placeholder="Nhập nội dung trao đổi..." />
                    {canCreate && <Button block type="primary" style={{ marginTop: 10 }} onClick={handleFollowLead}>Lưu Ghi Chú</Button>}
                </div>
                <Divider>Lịch sử tương tác</Divider>
                <Timeline mode="left">
                    {currentCustomer?.history?.map((h: any, i: number) => {
                        // Check if this is a website-created lead
                        const isWebsiteLead = h.action === 'CREATED_FROM_WEBSITE';
                        const timestamp = h.timestamp || h.date;

                        return (
                            <Timeline.Item
                                key={i}
                                color={isWebsiteLead ? 'green' : 'blue'}
                                label={<span style={{ fontSize: 11, color: '#999' }}>{dayjs(timestamp).format('DD/MM HH:mm')}</span>}
                            >
                                {isWebsiteLead ? (
                                    <div style={{ background: '#f6ffed', border: '1px solid #b7eb8f', borderRadius: 6, padding: 10 }}>
                                        <div style={{ fontWeight: 600, color: '#52c41a', marginBottom: 6 }}>Đăng ký từ Website</div>
                                        {h.data?.contact_person && <div style={{ fontSize: 13 }}>Người liên hệ: <b>{h.data.contact_person}</b></div>}
                                        {h.data?.expected_quantity && <div style={{ fontSize: 13 }}>Số lượng dự kiến: <b>{h.data.expected_quantity}</b></div>}
                                        {h.data?.notes && <div style={{ fontSize: 13, marginTop: 4 }}>Ghi chú: {h.data.notes}</div>}
                                    </div>
                                ) : (
                                    <span>{h.note}</span>
                                )}
                            </Timeline.Item>
                        );
                    })}
                </Timeline>
            </Drawer>
        </div>
    );
};

export default CrmPage;
