import { vnCalendarDay, formatVnDate } from '../utils/dateUtils';
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { Alert, Table, Button, message, Card, Modal, Form, Input, InputNumber, Popconfirm, Space, Tag, Row, Col, Select, Tabs, Divider, DatePicker, Statistic, Tooltip } from 'antd';
import { ReloadOutlined, PlusOutlined, EditOutlined, DeleteOutlined, UserOutlined, SearchOutlined, AuditOutlined, MinusCircleOutlined, BranchesOutlined, HistoryOutlined, DollarOutlined, MessageOutlined, RobotOutlined } from '@ant-design/icons';
import api from '../utils/api';
import dayjs from 'dayjs';
import { API_URL } from '../config';
import LeadCarePanel from '../components/crm/LeadCarePanel';
import CustomerPortrait360Tab from '../components/crm/CustomerPortrait360Tab';
import useAiDraft from '../hooks/useAiDraft';
import CustomerEmailModal from '../components/crm/CustomerEmailModal';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { CatalogActiveButton, CatalogInactiveTag, ShowInactiveSwitch, handleCatalogDeleteError } from '../components/common/catalogStatus';
import { catalogListParams } from '../utils/catalogLifecycle';
import { CUSTOMER_PAGE_SIZE, CUSTOMER_SEARCH_DEBOUNCE_MS, createLatestGate, loadCustomerPage, parentLookupParams } from '../utils/customerPaging';
import { calculateOrderDebt } from '../utils/orderMoneyDisplay';

const { Option } = Select;

const CustomersPage: React.FC = () => {
    const [customers, setCustomers] = useState<any[]>([]);
    const [users, setUsers] = useState<any[]>([]);
    const [total, setTotal] = useState(0);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(CUSTOMER_PAGE_SIZE);
    const [sortOrder, setSortOrder] = useState<'ascend' | 'descend'>('descend');
    const [searchPending, setSearchPending] = useState(false);
    const [refresh, setRefresh] = useState(0);
    const [parentOptions, setParentOptions] = useState<{ label: string; value: number }[]>([]);
    const [loading, setLoading] = useState(false);
    const [searchText, setSearchText] = useState('');
    const isMobile = useMobile();
    const { canCreate, canUpdate, canDelete } = usePermission('SALES');
    const [showInactive, setShowInactive] = useState(false);

    // State Modal
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<any>(null);
    const [activeTabKey, setActiveTabKey] = useState('1');

    // State History Orders
    const [historyOrders, setHistoryOrders] = useState<any[]>([]);
    const [filterYear, setFilterYear] = useState<dayjs.Dayjs | null>(null); // Mặc định = ALL

    const [form] = Form.useForm();

    const [isEmailModalOpen, setIsEmailModalOpen] = useState(false);
    const [emailDraftData, setEmailDraftData] = useState<any>(null);

    const { isAiDraft, draft: aiDraft, warningBanner, confirm: confirmAiDraft, clearDraftFromUrl } = useAiDraft({
        form,
        onDraftLoaded: (draftDetail) => {
            if (draftDetail.kind === 'lead') {
                setEditingItem(null);
                form.resetFields();
                form.setFieldsValue({
                    ...draftDetail.payload,
                    type: draftDetail.payload?.type || 'LEAD',
                });
                setActiveTabKey('1');
                setIsModalOpen(true);
            } else if (draftDetail.kind === 'email') {
                setEmailDraftData(draftDetail);
                setIsEmailModalOpen(true);
            }
        }
    });

    // Fetch Data (trang hiện tại, phân trang phía máy chủ)
    const gate = useRef(createLatestGate()).current;
    const [loadFailed, setLoadFailed] = useState(false);
    const fetchData = () => setRefresh(n => n + 1);
    const changeSearch = (value: string) => {
        gate.cancel();
        setSearchPending(true);
        setSearchText(value);
    };
    const changeShowInactive = (checked: boolean) => {
        setShowInactive(checked);
        setPage(1);
    };

    useEffect(() => {
        if (!searchPending) return;
        const timer = setTimeout(() => {
            setPage(1);
            setSearchPending(false);
        }, CUSTOMER_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [searchText, searchPending]);

    useEffect(() => {
        if (searchPending) return;
        const state = { page, pageSize, q: searchText, sortOrder, showInactive };
        setLoading(true);
        setLoadFailed(false);
        loadCustomerPage(
            async (params, signal) => (await api.get('/customers', { params, signal })).data,
            state, gate,
        ).then(res => {
            if (!res) return;
            if (res.page !== page) {
                setPage(res.page);
                return;
            }
            setCustomers(res.items);
            setTotal(res.total);
            setLoading(false);
        }).catch((e: any) => {
            if (e?.code === 'ERR_CANCELED' || e?.name === 'CanceledError') return;
            // Không giữ dòng của trang/bộ lọc trước: dễ sửa nhầm khách khi số trang đã đổi.
            setCustomers([]);
            setLoadFailed(true);
            setLoading(false);
        });
        return () => gate.cancel();
    }, [page, pageSize, sortOrder, searchText, searchPending, showInactive, refresh, gate]);

    useEffect(() => {
        api.get('/lookups/users').then(r => setUsers(r.data)).catch(() => setUsers([]));
    }, []);

    // Lookup công ty mẹ: tách khỏi tải trang, tìm theo q
    const parentTurn = useRef(0);
    const searchParents = async (q: string) => {
        const turn = ++parentTurn.current;
        try {
            const res = await api.get('/customers', { params: parentLookupParams(q, showInactive) });
            if (turn !== parentTurn.current) return;
            setParentOptions((res.data?.items || []).map((c: any) => ({ label: c.name, value: c.id })));
        } catch { /* giữ options cũ */ }
    };
    const parentSelectOptions = useMemo(() => {
        const list = parentOptions.filter(o => o.value !== editingItem?.id);
        const cur = editingItem?.parent;
        if (cur && cur.id !== editingItem?.id && !list.some(o => o.value === cur.id)) list.unshift({ label: cur.name, value: cur.id });
        return list;
    }, [parentOptions, editingItem]);
    useEffect(() => { if (isModalOpen) searchParents(''); }, [isModalOpen, showInactive]);

    // Fetch Orders khi mở Modal Edit
    const fetchOrders = async (customerId: number) => {
        try {
            const res = await api.get(`/customers/${customerId}/orders`);
            setHistoryOrders(res.data);
        } catch (e) { setHistoryOrders([]); }
    };

    // Logic Filter & Calculate Revenue theo Năm
    const { filteredOrders, revenueStats } = useMemo(() => {
        // Nếu không chọn năm (null) => hiển thị ALL
        const list = filterYear ? historyOrders.filter(o => vnCalendarDay(o.order_date).year() === filterYear.year()) : historyOrders;

        const stats = list.reduce((acc, curr) => ({
            total: acc.total + (Number(curr.total_amount) || 0),
            paid: acc.paid + (Number(curr.paid_amount) || 0),
            debt: acc.debt + calculateOrderDebt(curr)
        }), { total: 0, paid: 0, debt: 0 });

        return { filteredOrders: list, revenueStats: stats };
    }, [historyOrders, filterYear]);

    // Save
    const handleSave = async (values: any) => {
        if (!(editingItem ? canUpdate : canCreate)) return;
        try {
            if (isAiDraft && aiDraft?.kind === 'lead') {
                const res = await confirmAiDraft(values);
                if (res) {
                    setIsModalOpen(false);
                    fetchData();
                }
                return;
            }

            if (editingItem) {
                await api.put(`/customers/${editingItem.id}`, values);
                message.success('Cập nhật thành công');
            } else {
                const { data } = await api.post('/customers', values);
                message.success('Thêm mới thành công');
                if (data?.warning) message.warning(data.warning, 8);
            }
            setIsModalOpen(false);
            fetchData();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Có lỗi xảy ra');
        }
    };

    // Delete
    const handleDelete = async (id: number) => {
        if (!canDelete) return;
        try { await api.delete(`/customers/${id}`); message.success('Đã xóa'); fetchData(); }
        catch (e: any) { handleCatalogDeleteError(e, { resource: 'customers', id, canUpdate, onChanged: fetchData }); }
    };

    const handleImpersonate = async (id: number) => {
        if (!canUpdate) return;
        try {
            const res = await api.post(`/customers/${id}/impersonate`);
            const { token, slug } = res.data;
            sessionStorage.setItem('portal_token', token);
            window.open(`/portal/${slug}`, '_blank');
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Không thể xem portal khách hàng này');
        }
    };

    // Helper to mask phone
    const renderMaskedPhone = (phone: string) => {
        if (!phone) return '';
        if (phone.includes('@')) return phone; // Email
        if (phone.length <= 3) return phone;
        const visible = phone.slice(-3);
        const masked = '*'.repeat(phone.length - 3) + visible;
        return (
            <Tooltip title={phone}>
                <span style={{ cursor: 'pointer' }}>{masked}</span>
            </Tooltip>
        );
    };

    const columns = [
        { title: 'Mã KH', dataIndex: 'code', width: 100, sorter: true, sortOrder, showSorterTooltip: { title: 'Sắp theo thứ tự tạo (ID)' }, sortDirections: ['descend', 'ascend', 'descend'] as ('ascend' | 'descend')[], render: (t: any) => <b>{t}</b> },
        {
            title: 'Tên Khách Hàng', dataIndex: 'name',
            render: (t: any, r: any) => (
                <div>
                    <div style={{ fontWeight: 500, color: '#272F72' }}>{t}<CatalogInactiveTag row={r} /></div>
                    {r.parent && <Tag icon={<BranchesOutlined />} color="purple" style={{ marginTop: 4 }}>Thuộc: {r.parent.name}</Tag>}
                    <div style={{ color: '#888', fontSize: 12 }}>{r.address}</div>
                </div>
            )
        },
        {
            title: 'Phân Loại', dataIndex: 'type', width: 100, align: 'center' as const,
            render: (t: any) => t === 'CUSTOMER' ? <Tag color="blue">Khách Hàng</Tag> : <Tag color="orange">Tiềm Năng</Tag>
        },
        {
            title: 'Liên Hệ', key: 'contact', width: 200,
            render: (_: any, r: any) => {
                if (r.contacts && r.contacts.length > 0) {
                    const c = r.contacts[0];
                    return (
                        <div>
                            <UserOutlined /> {c.full_name} <br />
                            <small>{c.phone ? renderMaskedPhone(c.phone) : c.email}</small>
                            {r.contacts.length > 1 && <Tag style={{ marginLeft: 5 }}>+{r.contacts.length - 1}</Tag>}
                        </div>
                    )
                }
                return <div><UserOutlined /> {renderMaskedPhone(r.phone)}</div>
            }
        },
        {
            title: 'Doanh Thu', dataIndex: 'total_revenue', align: 'right' as const, width: 120,
            render: (v: any) => <b>{Number(v || 0).toLocaleString()}</b>
        },
        {
            title: 'Công Nợ', dataIndex: 'current_debt', align: 'right' as const, width: 120,
            render: (v: any) => <span style={{ color: v > 0 ? 'red' : 'green' }}>{Number(v).toLocaleString()}</span>
        },
        {
            title: 'Phụ trách', dataIndex: 'assigned_to', width: 120,
            render: (u: any) => u ? <Tag color="blue">{u.full_name || u.username}</Tag> : '-'
        },
        {
            title: '', key: 'action', width: 140, align: 'right' as const,
            render: (_: any, r: any) => (
                <Space>
                    <Tooltip title="Chân dung 360°">
                        <Button
                            icon={<RobotOutlined style={{ color: '#722ed1' }} />}
                            size="small"
                            onClick={() => {
                                setEditingItem(r);
                                form.setFieldsValue({
                                    ...r,
                                    assigned_to_id: r.assigned_to?.id
                                });
                                setActiveTabKey('7');
                                setIsModalOpen(true);
                                fetchOrders(r.id);
                            }}
                        />
                    </Tooltip>
                    {canUpdate && (
                        <Tooltip title="View Portal (Impersonate)">
                            <Button icon={<UserOutlined />} size="small" onClick={() => handleImpersonate(r.id)} />
                        </Tooltip>
                    )}
                    {canUpdate && <Button icon={<EditOutlined />} size="small" onClick={() => {
                        setEditingItem(r);
                        form.setFieldsValue({
                            ...r,
                            assigned_to_id: r.assigned_to?.id // Map assigned user
                        });
                        setActiveTabKey('1');
                        setIsModalOpen(true);
                        fetchOrders(r.id); // Load lịch sử mua hàng
                    }} />}
                    <CatalogActiveButton resource="customers" row={r} canUpdate={canUpdate} onChanged={fetchData} debt={r.current_debt} />
                    {canDelete && <Popconfirm title={`Xóa khách hàng ${r.code} — ${r.name}? Thao tác không thể hoàn tác.`} onConfirm={() => handleDelete(r.id)}><Button icon={<DeleteOutlined />} size="small" danger /></Popconfirm>}
                </Space>
            ),
        },
    ];

    const historyColumns = [
        { title: 'Ngày Đơn', dataIndex: 'order_date', render: (t: any) => formatVnDate(t) },
        { title: 'Mã Đơn', dataIndex: 'order_code', render: (t: any) => <b>{t}</b> },
        { title: 'Trạng Thái', dataIndex: 'status', render: (t: any) => <Tag>{t}</Tag> },
        { title: 'Tổng Tiền', dataIndex: 'total_amount', align: 'right' as const, render: (v: any) => <b>{Number(v).toLocaleString()}</b> },
        { title: 'Đã Thanh Toán', dataIndex: 'paid_amount', align: 'right' as const, render: (v: any) => <span style={{ color: 'green' }}>{Number(v).toLocaleString()}</span> },
    ];

    return (
        <div>
            <Card
                bodyStyle={{ padding: isMobile ? '8px 12px' : undefined }}
                title={<span style={{ fontSize: isMobile ? 14 : 16 }}>Khách Hàng</span>}
                extra={
                    isMobile ? (
                        <Space size={4}>
                            <ShowInactiveSwitch checked={showInactive} onChange={changeShowInactive} />
                            {canCreate && <Button icon={<PlusOutlined />} type="primary" onClick={() => { setEditingItem(null); form.resetFields(); setActiveTabKey('1'); setIsModalOpen(true); setHistoryOrders([]); }} />}
                            <Button icon={<ReloadOutlined />} onClick={fetchData} />
                        </Space>
                    ) : (
                        <Space>
                            <ShowInactiveSwitch checked={showInactive} onChange={changeShowInactive} />
                            {canCreate && <Button icon={<PlusOutlined />} type="primary" onClick={() => { setEditingItem(null); form.resetFields(); setActiveTabKey('1'); setIsModalOpen(true); setHistoryOrders([]); }}>Thêm Mới</Button>}
                            <Button icon={<ReloadOutlined />} onClick={fetchData}>Tải lại</Button>
                        </Space>
                    )
                }
            >
                <div style={{ marginBottom: 16 }}>
                    <Input placeholder="Tìm kiếm..." prefix={<SearchOutlined style={{ color: '#ccc' }} />} style={{ width: isMobile ? '100%' : 300 }} value={searchText} onChange={e => changeSearch(e.target.value)} allowClear />
                </div>
                {loadFailed && (
                    <Alert
                        type="error"
                        showIcon
                        style={{ marginBottom: 16 }}
                        message="Không tải được danh sách khách hàng"
                        action={<Button size="small" loading={loading} onClick={fetchData}>Thử lại</Button>}
                    />
                )}
                <Table
                    columns={columns}
                    dataSource={customers}
                    rowKey="id"
                    loading={loading}
                    bordered
                    scroll={{ x: 'max-content' }}
                    pagination={{ current: page, pageSize, total, showSizeChanger: false }}
                    onChange={(pag, _filters, sorter) => {
                        const sr: any = Array.isArray(sorter) ? sorter[0] : sorter;
                        const next = sr?.order === 'ascend' ? 'ascend' : 'descend';
                        if (next !== sortOrder) { setSortOrder(next); setPage(1); return; }
                        setPage(pag.current || 1);
                        if (pag.pageSize && pag.pageSize !== pageSize) { setPageSize(pag.pageSize); setPage(1); }
                    }}
                />
            </Card>

            <Modal
                title={isAiDraft && aiDraft?.kind === 'lead' ? 'Duyệt Nháp Khách Tiềm Năng (AI)' : (editingItem ? `Sửa: ${editingItem.name}` : "Thêm Khách Hàng")}
                open={isModalOpen}
                onCancel={() => setIsModalOpen(false)}
                onOk={() => form.submit()}
                width={1150}
                style={{ top: 20 }}
            >
                {isAiDraft && aiDraft?.kind === 'lead' && warningBanner}
                <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ type: 'LEAD', credit_limit: 0 }}>
                    <Tabs activeKey={activeTabKey} onChange={setActiveTabKey} items={[
                        {
                            key: '1', label: 'Thông tin khách hàng',
                            children: (
                                <>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={8}><Form.Item name="code" label="Mã KH" tooltip="Để trống để tự động tạo mã"><Input disabled={!!editingItem} placeholder="Tự động: KH-YYMM-XXXX" /></Form.Item></Col>
                                        <Col xs={24} sm={16}><Form.Item name="name" label="Tên Khách Hàng" rules={[{ required: true }]}><Input /></Form.Item></Col>
                                    </Row>
                                    <Row gutter={16}><Col xs={24} sm={12}><Form.Item name="phone" label="SĐT"><Input /></Form.Item></Col><Col xs={24} sm={12}><Form.Item name="email" label="Email"><Input /></Form.Item></Col></Row>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={12}><Form.Item name="facebook" label="Facebook"><Input placeholder="Link Facebook" /></Form.Item></Col>
                                        <Col xs={24} sm={12}><Form.Item name="website" label="Website"><Input placeholder="Link Website" /></Form.Item></Col>
                                    </Row>
                                    <Form.Item name="address" label="Địa Chỉ (Trụ sở chính)"><Input /></Form.Item>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={12}><Form.Item name="province" label="Tỉnh/Thành phố"><Input placeholder="VD: Hà Nội, TP.HCM..." /></Form.Item></Col>
                                        <Col xs={24} sm={12}><Form.Item name="district" label="Quận/Huyện"><Input placeholder="VD: Cầu Giấy, Quận 1..." /></Form.Item></Col>
                                    </Row>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={12}><Form.Item name="parent_id" label="Công ty mẹ"><Select allowClear showSearch filterOption={false} onSearch={searchParents} options={parentSelectOptions} /></Form.Item></Col>
                                        <Col xs={24} sm={12}><Form.Item name="credit_limit" label="Hạn Mức Nợ"><InputNumber style={{ width: '100%' }} formatter={value => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} /></Form.Item></Col>
                                    </Row>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={12}><Form.Item name="type" label="Phân Loại"><Select><Option value="LEAD">Tiềm Năng</Option><Option value="CUSTOMER">Khách Hàng</Option></Select></Form.Item></Col>
                                        <Col xs={24} sm={12}>
                                            <Form.Item name="assigned_to_id" label="Nhân viên phụ trách">
                                                <Select allowClear showSearch optionFilterProp="label" options={users.map(u => ({ label: u.full_name || u.username, value: u.id }))} />
                                            </Form.Item>
                                        </Col>
                                    </Row>
                                </>
                            )
                        },
                        {
                            key: '2', label: 'Liên hệ',
                            children: (
                                <Form.List name="contacts">
                                    {(fields, { add, remove }) => (
                                        <>
                                            {fields.map(({ key, name, ...restField }) => (
                                                <Row key={key} gutter={[8, 8]} align="middle" style={{ marginBottom: 8, borderBottom: '1px dashed #eee', paddingBottom: 5 }}>
                                                    <Col xs={24} sm={8}><Form.Item {...restField} name={[name, 'full_name']} noStyle rules={[{ required: true }]}><Input placeholder="Họ Tên" prefix={<UserOutlined />} /></Form.Item></Col>
                                                    <Col xs={24} sm={6}><Form.Item {...restField} name={[name, 'job_title']} noStyle><Input placeholder="Chức danh" /></Form.Item></Col>
                                                    <Col xs={20} sm={8}><Form.Item {...restField} name={[name, 'phone']} noStyle><Input placeholder="SĐT/Email" /></Form.Item></Col>
                                                    <Col xs={4} sm={2} style={{ textAlign: 'right' }}><MinusCircleOutlined onClick={() => remove(name)} style={{ color: 'red' }} /></Col>
                                                </Row>
                                            ))}
                                            <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>Thêm liên hệ</Button>
                                        </>
                                    )}
                                </Form.List>
                            )
                        },
                        {
                            key: '3', label: 'Pháp nhân',
                            children: (
                                <>
                                    <Form.Item name="legal_name" label="Tên Pháp Nhân (Trên Hóa Đơn)"><Input /></Form.Item>
                                    <Form.Item name="legal_address" label="Địa Chỉ Pháp Lý"><Input /></Form.Item>
                                    <Row gutter={16}>
                                        <Col xs={24} sm={12}><Form.Item name="tax_code" label="Mã Số Thuế"><Input /></Form.Item></Col>
                                        <Col xs={24} sm={12}><Form.Item name="legal_representative" label="Người Đại Diện"><Input /></Form.Item></Col>
                                    </Row>
                                    <Form.Item name="einvoice_email" label="Email Nhận Hóa Đơn eInvoice"><Input /></Form.Item>
                                </>
                            )
                        },
                        {
                            key: '4', label: 'Thông tin giao hàng',
                            children: (
                                <Form.List name="delivery_addresses">
                                    {(fields, { add, remove }) => (
                                        <>
                                            {fields.map(({ key, name, ...restField }) => (
                                                <div key={key} style={{ marginBottom: 12, border: '1px solid #f0f0f0', padding: 10, borderRadius: 5, background: '#fafafa' }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                                                        <b>Chi nhánh / Kho {name + 1}</b>
                                                        <MinusCircleOutlined onClick={() => remove(name)} style={{ color: 'red', cursor: 'pointer' }} />
                                                    </div>
                                                    <Row gutter={8}>
                                                        <Col xs={24} sm={8}><Form.Item {...restField} name={[name, 'name']} label="Tên Chi Nhánh / Kho" rules={[{ required: true }]}><Input placeholder="Vd: Kho HCM..." /></Form.Item></Col>
                                                        <Col xs={24} sm={16}><Form.Item {...restField} name={[name, 'address']} label="Địa chỉ giao hàng" rules={[{ required: true }]}><Input placeholder="Số nhà, đường..." /></Form.Item></Col>
                                                    </Row>
                                                </div>
                                            ))}
                                            <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>Thêm Chi nhánh / Địa chỉ</Button>
                                        </>
                                    )}
                                </Form.List>
                            )
                        },
                        {
                            key: '5', label: <span style={{ color: '#272F72' }}><HistoryOutlined /> Lịch sử Mua Hàng</span>,
                            disabled: !editingItem,
                            children: (
                                <div>
                                    <div style={{ marginBottom: 16, background: '#f5f5f5', padding: 10, borderRadius: 8 }}>
                                        <Space size={20} align="center" wrap>
                                            <span>Lọc theo năm:</span>
                                            <DatePicker picker="year" value={filterYear} onChange={setFilterYear} allowClear placeholder="Tất cả" />
                                            <Divider type="vertical" />
                                            <Statistic title="Doanh Thu" value={revenueStats.total} prefix={<DollarOutlined />} valueStyle={{ fontSize: 16, color: '#272F72' }} />
                                            <Statistic title="Đã Thu" value={revenueStats.paid} valueStyle={{ fontSize: 16, color: 'green' }} />
                                            <Statistic title="Công Nợ" value={revenueStats.debt} valueStyle={{ fontSize: 16, color: 'red' }} />
                                        </Space>
                                    </div>
                                    <Table
                                        columns={historyColumns}
                                        dataSource={filteredOrders}
                                        rowKey="id"
                                        size="small"
                                        pagination={{ pageSize: 5 }}
                                        scroll={{ x: 'max-content', y: 200 }}
                                    />
                                </div>
                            )
                        },
                        {
                            key: '6', label: <span style={{ color: '#52c41a' }}><MessageOutlined /> Chăm sóc Lead</span>,
                            children: (
                                editingItem ? (
                                    <LeadCarePanel customerId={editingItem.id} customerName={editingItem.name} />
                                ) : (
                                    <div style={{ textAlign: 'center', padding: 40, color: '#999' }}>Chọn khách hàng để xem</div>
                                )
                            )
                        },
                        {
                            key: '7', label: <span style={{ color: '#722ed1', fontWeight: 600 }}><RobotOutlined /> Chân dung 360°</span>,
                            children: (
                                editingItem ? (
                                    <CustomerPortrait360Tab customerId={editingItem.id} customerName={editingItem.name} />
                                ) : (
                                    <div style={{ textAlign: 'center', padding: 40, color: '#999' }}>Chọn khách hàng để xem Chân dung 360°</div>
                                )
                            )
                        }
                    ]} />
                </Form>
            </Modal>

            {emailDraftData && (
                <CustomerEmailModal
                    open={isEmailModalOpen}
                    onClose={() => {
                        setIsEmailModalOpen(false);
                    }}
                    customerId={Number(emailDraftData.payload?.customer_id)}
                    aiDraftId={emailDraftData.id}
                    initialPayload={emailDraftData.payload}
                    onSuccess={() => {
                        setIsEmailModalOpen(false);
                        fetchData();
                    }}
                />
            )}
        </div>
    );
};

export default CustomersPage;
