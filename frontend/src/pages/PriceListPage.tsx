import EmptyOptionsHint, { type OptionsState } from '../components/common/EmptyOptionsHint';
import React, { useEffect, useState } from 'react';
import { Table, Button, message, Card, Modal, Form, Input, DatePicker, Select, Tag, Drawer, Row, Col, InputNumber, Divider, Space, Typography, Tooltip, Alert } from 'antd';
import { PlusOutlined, ReloadOutlined, SettingOutlined, CalendarOutlined, RiseOutlined, FallOutlined, TeamOutlined, RobotOutlined, ExperimentOutlined } from '@ant-design/icons';
import api, { isRequestTimeoutError } from '../utils/api';
import { fetchLookup } from '../utils/lookups';
import usePermission from '../hooks/usePermission';
import useMobile from '../hooks/useMobile';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { getAiActionState } from '../utils/premiumGuards';
import AiPricingModal from '../components/AiPricingModal';
import { formatCurrencyVND } from '../utils/alertsHelper';
import { getRuleTiers, selectPriceTier } from '../utils/pricingPromo';
import { SAVED_BUT_RELOAD_FAILED_MESSAGE } from '../utils/requestTimeout';
import dayjs from 'dayjs';
// API_URL is handled by api client baseURL

const { RangePicker } = DatePicker;
const { Title } = Typography;

const PriceListsPage: React.FC = () => {
    const isMobile = useMobile();
    const [loading, setLoading] = useState(false);
    const [priceLists, setPriceLists] = useState<any[]>([]);
    const [productState, setProductState] = useState<OptionsState>({ loading: true });
    const [products, setProducts] = useState<any[]>([]);
    const canViewGroups = usePermission('USERS', 'view');
    const canCreate = usePermission('SALES', 'create');
    const [groupError, setGroupError] = useState('');
    const [groupsReady, setGroupsReady] = useState(false);
    const [groups, setGroups] = useState<any[]>([]);

    const [isModalOpen, setIsModalOpen] = useState(false);
    const [formList] = Form.useForm();

    const [isDrawerOpen, setIsDrawerOpen] = useState(false);
    const [currentPriceList, setCurrentPriceList] = useState<any>(null);
    const [currentRules, setCurrentRules] = useState<any[]>([]);
    const [formRule] = Form.useForm();

    const [loadingRules, setLoadingRules] = useState(false);

    // Thử giá
    const [trialSku, setTrialSku] = useState<string | undefined>();
    const [trialQty, setTrialQty] = useState<number>(30);
    const [trialDate, setTrialDate] = useState<any>(dayjs());
    const [trialRows, setTrialRows] = useState<any[] | null>(null);
    const [trialLoading, setTrialLoading] = useState(false);

    const runTrial = async () => {
        if (!trialSku || !trialQty || !trialDate) return message.warning('Chọn sản phẩm, số lượng và ngày');
        setTrialLoading(true);
        try {
            const date = trialDate.format('YYYY-MM-DD');
            const rows = await Promise.all(priceLists.map(async (pl: any) => {
                let rules: any[] = [];
                try { rules = (await api.get(`/sales/price-lists/${pl.id}/rules`)).data || []; } catch { /* bỏ qua bảng giá lỗi */ }
                const rule = rules.find((r: any) => r.product_sku === trialSku);
                return { list: pl, result: selectPriceTier(pl, rule, trialQty, date) };
            }));
            setTrialRows(rows);
        } finally { setTrialLoading(false); }
    };

    // AI States
    const [isAiModalOpen, setIsAiModalOpen] = useState(false);
    const [aiProduct, setAiProduct] = useState<any>(null);
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const aiPricingGuard = getAiActionState({
        entitlementsLoading,
        isAiEnabled: isEnabled(PackageKey.AI),
    });

    // Load Data
    // Trả về true nếu tải được; silent = true khi caller tự báo lỗi (vd: sau khi lưu)
    const fetchData = async (silent = false): Promise<boolean> => {
        setLoading(true);
        try {
            const resLists = await api.get('/sales/price-lists');
            setPriceLists(Array.isArray(resLists.data) ? resLists.data : []);
            return true;
        } catch (e) {
            if (!silent && !isRequestTimeoutError(e)) message.error('Lỗi tải dữ liệu');
            return false;
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { fetchData(); }, []);

    useEffect(() => {
        if (!canCreate) return;
        setProductState({ loading: true });
        api.get('/lookups/products').then(({ data }) => {
            setProductState({});
            setProducts(data.map((p: any) => ({ id: p.id, label: p.sku + ' - ' + p.name, value: p.sku })));
        }).catch((e) => {
            setProductState({ error: true });
            if (!isRequestTimeoutError(e)) message.error('Lỗi tải sản phẩm áp dụng');
        });
    }, [canCreate]);

    useEffect(() => {
        setGroups([]);
        setGroupsReady(false);
        setGroupError('');
        let active = true;
        const request = canViewGroups
            ? api.get('/users/groups?lite=1').then(({ data }) => data)
            : fetchLookup(api.get, 'user-groups');
        request.then(data => {
            if (!active) return;
            setGroups(Array.isArray(data) ? data : []);
            setGroupsReady(true);
        }).catch(error => {
            if (active) setGroupError(canViewGroups && error.response?.status === 403 ? 'Cần quyền USERS:view để chọn nhóm.' : 'Lỗi tải danh sách nhóm.');
        });
        return () => { active = false; };
    }, [canViewGroups]);

    // Handle Create
    const handleCreateList = async (values: any) => {
        if (!canCreate || !canViewGroups || !groupsReady) return;
        try {
            // Chuẩn hóa dữ liệu trước khi gửi
            const payload = {
                name: values.name,
                description: values.description,
                group_id: values.group_id, // Gửi group_id
                valid_from: values.validity[0].format('YYYY-MM-DD'),
                valid_to: values.validity[1].format('YYYY-MM-DD'),
                is_active: true
            };

            await api.post('/sales/price-lists', payload);
        } catch (e) { message.error('Lỗi tạo bảng giá'); return; }
        message.success('Tạo bảng giá thành công');
        setIsModalOpen(false);
        // Reload ngay; nếu tải lại lỗi thì báo rõ là đã lưu
        if (!(await fetchData(true))) message.warning(SAVED_BUT_RELOAD_FAILED_MESSAGE);
    };

    const openRulesDrawer = async (record: any) => {
        setCurrentPriceList(record);
        setIsDrawerOpen(true);
        fetchRules(record.id);
    };

    const fetchRules = async (listId: number, silent = false): Promise<boolean> => {
        setLoadingRules(true);
        try {
            const res = await api.get(`/sales/price-lists/${listId}/rules`);
            setCurrentRules(res.data || []);
            return true;
        } catch (e) {
            if (!silent && !isRequestTimeoutError(e)) message.error('Lỗi tải quy tắc giá');
            return false;
        } finally {
            setLoadingRules(false);
        }
    };

    const handleAddRule = async (values: any) => {
        if (!canCreate) return;
        try {
            await api.post(`/sales/price-lists/${currentPriceList.id}/rules`, values);
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi thêm quy tắc'); return; }
        message.success('Đã thêm quy tắc giá');
        formRule.resetFields();
        // Tải lại danh sách quy tắc; lỗi thì vẫn báo là đã lưu
        if (!(await fetchRules(currentPriceList.id, true))) message.warning(SAVED_BUT_RELOAD_FAILED_MESSAGE);
    };

    const openAiModal = () => {
        if (!aiPricingGuard.allowed) {
            message.warning(aiPricingGuard.reason || 'Tính năng yêu cầu kích hoạt gói AI.');
            return;
        }
        // Lấy thông tin sản phẩm đang chọn trong form
        const sku = formRule.getFieldValue('product_sku');
        if (!sku) return message.warning('Vui lòng chọn sản phẩm trước');

        const prod = products.find(p => p.value === sku);
        if (!prod?.id) return message.error('Không tìm thấy thông tin sản phẩm');

        // Fetch product detail by ID to get accurate cost_price
        api.get(`/products/${prod.id}`).then(res => {
            setAiProduct(res.data);
            setIsAiModalOpen(true);
        }).catch((e) => {
            if (!isRequestTimeoutError(e)) message.error('Lỗi lấy giá vốn sản phẩm');
        });
    };

    const handleAiApply = (prices: any) => {
        formRule.setFieldsValue({
            price_100: prices.price_100,
            price_50: prices.price_50,
            price_30: prices.price_30,
            min_price: prices.min_price
        });
        message.success('Đã áp dụng giá đề xuất');
    };

    const listColumns = [
        {
            title: 'Tên bảng giá', dataIndex: 'name',
            render: (t: any) => <span style={{ fontWeight: 600, fontSize: 15, color: '#272F72' }}>{t}</span>
        },
        {
            title: 'Nhóm nhân viên dùng bảng giá này', dataIndex: 'group_id',
            render: (gid: number) => {
                const g = groups.find((x: any) => x.id === gid);
                return g ? <Tag color="purple" icon={<TeamOutlined />}>{g.name}</Tag> : <Tag>ID: {gid}</Tag>;
            }
        },
        {
            title: 'Thời gian hiệu lực',
            render: (_: any, r: any) => (
                <Space>
                    <Tag icon={<CalendarOutlined />}>{dayjs(r.valid_from).format('DD/MM/YYYY')}</Tag>
                    →
                    <Tag>{dayjs(r.valid_to).format('DD/MM/YYYY')}</Tag>
                    {dayjs().isAfter(dayjs(r.valid_to)) && <Tag color="red">Hết hạn</Tag>}
                </Space>
            )
        },
        {
            title: 'Trạng thái', dataIndex: 'is_active',
            render: (act: boolean) => act ? <Tag color="success">Đang chạy</Tag> : <Tag>Tạm dừng</Tag>
        },
        {
            title: '', key: 'action', align: 'right' as const,
            render: (_: any, r: any) => (
                <Button type="primary" ghost size="small" icon={<SettingOutlined />} onClick={() => openRulesDrawer(r)}>
                    Cấu hình giá
                </Button>
            )
        }
    ];

    const ruleColumns = [
        { title: 'Sản phẩm (SKU)', dataIndex: 'product_sku', width: 200, render: (t: any) => <b>{t}</b> },
        {
            title: 'Bậc giá (SL tối thiểu tăng dần)',
            render: (_: any, r: any) => {
                const tiers = getRuleTiers(r);
                if (tiers.length === 0) return <span style={{ color: '#888' }}>Chưa có bậc giá</span>;
                return (
                    <div style={{ fontSize: 13 }}>
                        {tiers.map(t => (
                            <div key={t.minQty}>Từ SL {t.minQty} → Giá <b>{formatCurrencyVND(t.price)}</b></div>
                        ))}
                    </div>
                );
            }
        },
        {
            title: 'Giới hạn (nếu có)',
            render: (_: any, r: any) => (
                <div style={{ fontSize: 12, color: '#888' }}>
                    {r.min_margin && <div>Biên lãi tối thiểu: {r.min_margin}%</div>}
                    {r.min_price && <div>Giá tối thiểu: {formatCurrencyVND(Number(r.min_price))}</div>}
                </div>
            )
        }
    ];

    return (
        <div style={{ paddingBottom: 20 }}>
            <Card
                title={<Title level={4} style={{ margin: 0 }}>Bảng giá theo nhóm khách hàng</Title>}
                extra={<Space>
                    <Button icon={<ReloadOutlined />} loading={loading} onClick={() => fetchData()}>Làm mới</Button>
                    {canCreate && <Button disabled={!canViewGroups || !groupsReady} type="primary" icon={<PlusOutlined />} onClick={() => { setIsModalOpen(true); formList.resetFields() }}>Tạo bảng giá mới</Button>}
                </Space>}
                bordered={false}
                style={{ boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}
            >
                {groupError && <p>{groupError}</p>}
                <Alert type="info" showIcon style={{ marginBottom: 12 }}
                    message="Nhóm nhân viên chỉ dùng để phân loại bảng giá; không ảnh hưởng quyền sửa bảng giá. Hiện hệ thống chưa tự lấy giá từ bảng giá khi lập đơn." />
                <Table dataSource={priceLists} columns={listColumns} rowKey="id" loading={loading} pagination={{ pageSize: 10 }} />
            </Card>

            <Card
                title={<span><ExperimentOutlined /> Thử giá</span>}
                size="small" bordered={false} style={{ marginTop: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}
            >
                <Space wrap align="end">
                    <div>
                        <div style={{ fontSize: 12, color: '#888' }}>Sản phẩm</div>
                        <Select showSearch style={{ width: 300 }} options={products} value={trialSku} onChange={setTrialSku}
                            placeholder="Chọn sản phẩm" optionFilterProp="label" />
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: '#888' }}>Số lượng</div>
                        <InputNumber min={1} value={trialQty} onChange={(v: any) => setTrialQty(Number(v) || 0)} />
                    </div>
                    <div>
                        <div style={{ fontSize: 12, color: '#888' }}>Ngày</div>
                        <DatePicker value={trialDate} onChange={setTrialDate} format="DD/MM/YYYY" allowClear={false} />
                    </div>
                    <Button type="primary" loading={trialLoading} onClick={runTrial}>Thử giá</Button>
                </Space>
                {trialRows && (
                    <Table size="small" style={{ marginTop: 12 }} pagination={false} rowKey={(r: any) => r.list.id} dataSource={trialRows}
                        columns={[
                            { title: 'Bảng giá', render: (_: any, r: any) => r.list.name },
                            { title: 'Kết quả', render: (_: any, r: any) => r.result.applied
                                ? <Tag color="success">Áp dụng bậc từ SL {r.result.tier.minQty}</Tag>
                                : <Tag>Không áp dụng</Tag> },
                            { title: 'Đơn giá', align: 'right' as const, render: (_: any, r: any) => r.result.applied ? formatCurrencyVND(r.result.unitPrice) : '-' },
                            { title: 'Thành tiền', align: 'right' as const, render: (_: any, r: any) => r.result.applied ? formatCurrencyVND(r.result.lineTotal) : '-' },
                            { title: 'Lý do', render: (_: any, r: any) => <span>{r.result.message}{r.result.belowMinPrice ? ' Lưu ý: thấp hơn giá tối thiểu.' : ''}</span> },
                        ]} />
                )}
            </Card>

            {/* MODAL TẠO */}
            <Modal title="Thiết lập bảng giá mới" open={isModalOpen} onCancel={() => setIsModalOpen(false)} onOk={() => formList.submit()}>
                <Form form={formList} layout="vertical" onFinish={handleCreateList}>
                    <Form.Item name="name" label="Tên bảng giá" rules={[{ required: true }]}><Input placeholder="VD: Giá bán lẻ - Nhóm kinh doanh HN" /></Form.Item>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}>
                            <Form.Item name="group_id" label="Nhóm nhân viên dùng bảng giá này" extra="Chỉ để phân loại; không ảnh hưởng quyền sửa bảng giá." rules={[{ required: true }]}>
                                <Select placeholder="Chọn nhóm áp dụng">
                                    {groups.map((g: any) => <Select.Option key={g.id} value={g.id}>{g.name}</Select.Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={12}><Form.Item name="validity" label="Thời gian hiệu lực" rules={[{ required: true }]}><RangePicker style={{ width: '100%' }} format="DD/MM/YYYY" /></Form.Item></Col>
                    </Row>
                    <Form.Item name="description" label="Mô tả"><Input.TextArea rows={2} /></Form.Item>
                </Form>
            </Modal>

            {/* DRAWER RULES */}
            <Drawer title={currentPriceList ? `Cấu hình chi tiết: ${currentPriceList.name}` : 'Chi tiết bảng giá'} width={isMobile ? '100%' : 800} open={isDrawerOpen} onClose={() => setIsDrawerOpen(false)} bodyStyle={{ paddingTop: 10, background: '#f0f2f5' }}>
                {canCreate && <div style={{ background: '#fff', padding: 20, borderRadius: 8, marginBottom: 15, boxShadow: '0 1px 2px rgba(0,0,0,0.03)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 }}>
                        <div style={{ fontWeight: 600, color: '#0050b3', textTransform: 'uppercase', fontSize: 13 }}>Thêm / cập nhật giá sỉ</div>
                        <Tooltip title={aiPricingGuard.reason}>
                            <span>
                                <Button
                                    type="dashed"
                                    size="small"
                                    icon={<RobotOutlined style={{ color: aiPricingGuard.allowed ? '#272F72' : undefined }} />}
                                    disabled={!aiPricingGuard.allowed}
                                    onClick={openAiModal}
                                >
                                    AI trợ giá
                                </Button>
                            </span>
                        </Tooltip>
                    </div>

                    <Form form={formRule} layout="vertical" onFinish={handleAddRule}>
                        <Row gutter={16}>
                            <Col xs={24} sm={16}>
                                <Form.Item name="product_sku" label="Sản phẩm áp dụng" rules={[{ required: true }]}>
                                    <Select
                                        showSearch
                                        notFoundContent={<EmptyOptionsHint {...productState} hasOptions={products.length > 0} label="sản phẩm" to="/products" />}
                                        options={products}
                                        placeholder="Tìm kiếm SKU hoặc tên sản phẩm..."
                                        optionFilterProp="label"
                                        filterOption={(input: string, option: any) => (option?.label ?? '').toLowerCase().includes(input.toLowerCase())}
                                    />
                                </Form.Item>
                            </Col>
                            <Col xs={24} sm={8}><Form.Item label={isMobile ? undefined : ' '} colon={false}><Button type="primary" htmlType="submit" icon={<PlusOutlined />} block>Lưu cấu hình</Button></Form.Item></Col>
                        </Row>

                        <Divider orientation="left" style={{ margin: '5px 0 15px 0', fontSize: 13, color: '#fa541c' }}>Bảng giá sỉ (đề xuất)</Divider>
                        <Row gutter={16}>
                            <Col xs={24} sm={8}>
                                <Form.Item name="price_100" label="Từ SL 100 → Giá (giá gốc)" rules={[{ required: true }]}>
                                    <InputNumber style={{ width: '100%' }} formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} placeholder="0" />
                                </Form.Item>
                                <div style={{ fontSize: 11, color: '#888', marginTop: -5 }}>Đây là giá tham chiếu gốc</div>
                            </Col>
                            <Col xs={24} sm={8}>
                                <Form.Item name="price_50" label="Từ SL 50 → Giá">
                                    <InputNumber style={{ width: '100%' }} formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} placeholder="0" />
                                </Form.Item>
                            </Col>
                            <Col xs={24} sm={8}>
                                <Form.Item name="price_30" label="Từ SL 30 → Giá">
                                    <InputNumber style={{ width: '100%' }} formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} placeholder="0" />
                                </Form.Item>
                            </Col>
                        </Row>

                        <Divider orientation="left" style={{ margin: '15px 0 15px 0', fontSize: 12 }}>Giới hạn (tùy chọn)</Divider>
                        <Row gutter={16}>
                            <Col xs={24} sm={6}><Form.Item name="min_price" label="Giá tối thiểu (₫)"><InputNumber style={{ width: '100%' }} formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} placeholder="Thấp nhất" /></Form.Item></Col>
                            <Col xs={24} sm={6}><Form.Item name="min_margin" label="Biên lãi tối thiểu (%)"><InputNumber style={{ width: '100%' }} placeholder="Lãi tối thiểu" /></Form.Item></Col>
                        </Row>
                    </Form>
                </div>}
                <div style={{ textAlign: 'right', marginBottom: 8 }}>
                    <Button size="small" icon={<ReloadOutlined />} loading={loadingRules} disabled={!currentPriceList} onClick={() => currentPriceList && fetchRules(currentPriceList.id)}>Làm mới</Button>
                </div>
                <Table dataSource={currentRules} columns={ruleColumns} rowKey="id" loading={loadingRules} size="small" pagination={{ pageSize: 10 }} style={{ background: '#fff', borderRadius: 8 }} />
            </Drawer>

            <AiPricingModal
                open={isAiModalOpen && aiPricingGuard.allowed}
                onClose={() => setIsAiModalOpen(false)}
                productName={aiProduct?.name}
                costPrice={Number(aiProduct?.cost_price) || 0}
                onApply={handleAiApply}
            />
        </div>
    );
};

export default PriceListsPage;