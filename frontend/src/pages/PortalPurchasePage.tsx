import { formatVnDate, formatVnDateTime } from '../utils/dateUtils';
import PrivateImage from '../components/common/PrivateImage';
import { isPrivateFileUrl, openFileUrl } from '../utils/privateFile';
import React, { useEffect, useState } from 'react';
import SafeHtml from '../components/common/SafeHtml';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { Spin, Result, Alert, Button, message, Modal, Descriptions, Table, Tag, Typography, Form, Input, InputNumber, Steps, Card, Divider, Timeline, Space, Row, Col, Statistic } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, SendOutlined, TruckOutlined, ExclamationCircleOutlined, ClockCircleOutlined, BarChartOutlined, PrinterOutlined, DownOutlined } from '@ant-design/icons';
import { API_URL } from '../config';
import dayjs from 'dayjs';
import { handlePrintPO } from '../utils/printPurchasingTemplate';
import { buildPortalPurchasePrintHtml } from '../utils/portalPrintHtml';
import { extractPortalExpiredMessage } from '../utils/portalLinkHelper';
import { canSupplierConfirmOrReject, PO_DRAFT_NOT_SENT_NOTICE, showPoDraftNotice } from '../utils/poPortalActions';
import useMobile from '../hooks/useMobile';
import {
    computePortalPurchaseTotals, newSupplierRequest, portalAmountRows, portalAmountHtml,
    getPortalPurchaseColumnVisibility,
    getPrintDesignTypeMeta,
} from '../utils/supplierPortalHelpers';
import PackageLockedPage from './PackageLockedPage';

import { Dropdown } from 'antd';

const { Title, Text } = Typography;

const statusConfig: Record<string, { color: string; label: string; icon: React.ReactNode }> = {
    'DRAFT': { color: '#999', label: 'Nháp', icon: <ClockCircleOutlined /> },
    'SENT': { color: '#272F72', label: 'Chờ xác nhận', icon: <SendOutlined /> },
    'CONFIRMED': { color: '#722ed1', label: 'Đã xác nhận', icon: <CheckCircleOutlined /> },
    'ORDERED': { color: '#2f54eb', label: 'Đang thực hiện', icon: <BarChartOutlined /> },
    'PARTIAL_DELIVERED': { color: '#fa8c16', label: 'Giao 1 phần', icon: <TruckOutlined /> },
    'DELIVERED': { color: '#13c2c2', label: 'Đã giao đủ', icon: <TruckOutlined /> },
    'COMPLETED': { color: '#52c41a', label: 'Hoàn thành', icon: <CheckCircleOutlined /> },
    'CANCELLED': { color: '#ff4d4f', label: 'Đã hủy', icon: <CloseCircleOutlined /> },
};

const PortalPurchasePage: React.FC = () => {
    const { uuid } = useParams();
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [expiredMessage, setExpiredMessage] = useState<string | null>(null);
    const [lockedPackage, setLockedPackage] = useState<string | null>(null);
    const [progressRequest, setProgressRequest] = useState<ReturnType<typeof newSupplierRequest> | null>(null);
    const [isRejectOpen, setIsRejectOpen] = useState(false);
    const [actionLoading, setActionLoading] = useState(false);
    const [progressForm] = Form.useForm();
    const [rejectForm] = Form.useForm();
    const [companyConfig, setCompanyConfig] = useState<any>(null);
    const isMobile = Boolean(useMobile());

    const fetchData = () => {
        setLoading(true);
        setExpiredMessage(null);
        axios.get(`${API_URL}/purchasing/portal/${uuid}`)
            .then(res => setData(res.data))
            .catch((e) => {
                const expMsg = extractPortalExpiredMessage(e);
                if (expMsg) {
                    setExpiredMessage(expMsg);
                    setData(null);
                    return;
                }
                if (e?.response?.status === 402 && e?.response?.data?.code === 'PACKAGE_REQUIRED') {
                    setLockedPackage(e.response.data.package || 'INVENTORY');
                }
            })
            .finally(() => setLoading(false));

        axios.get(`${API_URL}/system/company`)
            .then(res => setCompanyConfig(res.data))
            .catch(console.error);
    };

    useEffect(() => { fetchData(); }, [uuid]);

    const doAction = async (action: string, extraData?: any) => {
        setActionLoading(true);
        try {
            await axios.post(`${API_URL}/purchasing/portal/${uuid}/action`, { action, ...extraData });
            message.success(
                action === 'CONFIRM' ? 'Xác nhận thành công!' :
                    action === 'UPDATE_PROGRESS' ? 'Cập nhật tiến độ thành công!' :
                        action === 'MARK_COMPLETED' ? 'Đã báo hoàn thành!' :
                            'Thao tác thành công!'
            );
            fetchData();
            return true;
        } catch (e: any) {
            const expMsg = extractPortalExpiredMessage(e);
            if (expMsg) {
                setExpiredMessage(expMsg);
                setActionLoading(false);
                return;
            }
            message.error(e?.response?.data?.message || 'Có lỗi xảy ra');
        } finally {
            setActionLoading(false);
        }
    };

    const handleConfirm = () => {
        Modal.confirm({
            title: 'Xác nhận đơn hàng?',
            content: 'Bạn xác nhận sẽ cung cấp / gia công đơn hàng này.',
            icon: <CheckCircleOutlined style={{ color: '#52c41a' }} />,
            okText: 'Xác nhận',
            cancelText: 'Hủy',
            onOk: () => doAction('CONFIRM')
        });
    };

    const handleMarkCompleted = () => {
        Modal.confirm({
            title: 'Xác nhận đã hoàn thành?',
            content: 'Bạn xác nhận đã hoàn thành toàn bộ đơn hàng và sẵn sàng giao.',
            icon: <TruckOutlined style={{ color: '#13c2c2' }} />,
            okText: 'Đã hoàn thành',
            cancelText: 'Hủy',
            onOk: () => doAction('MARK_COMPLETED')
        });
    };

    const [progressItems, setProgressItems] = useState<Record<number, number>>({});

    const handleProgress = async (values: any) => {
        const itemsToUpdate = Object.entries(progressItems)
            .filter(([_, qty]) => qty > 0)
            .map(([id, qty]) => ({ item_id: Number(id), completed_qty: qty }));

        if (itemsToUpdate.length === 0 && !values.note) {
            message.warning('Vui lòng nhập số lượng hoàn thành hoặc ghi chú!');
            return;
        }

        if (!progressRequest) return;
        const success = await doAction(progressRequest.action, {
            client_request_id: progressRequest.client_request_id,
            items: itemsToUpdate,
            note: values.note
        });
        if (!success) return;
        setProgressRequest(null);
        progressForm.resetFields();
        setProgressItems({});
    };

    const handleReject = async (values: any) => {
        await doAction('REJECT', { reason: values.reason, note: values.note });
        setIsRejectOpen(false);
        rejectForm.resetFields();
    };

    if (loading) return <Spin size="large" style={{ margin: '100px auto', display: 'block' }} />;
    if (expiredMessage) {
        return (
            <div style={{ maxWidth: 640, margin: '60px auto', padding: '0 16px' }}>
                <Card bordered={false} style={{ borderRadius: 12, boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
                    <Result status="warning" title="Đường dẫn đã hết hạn" subTitle={expiredMessage} />
                </Card>
            </div>
        );
    }
    if (lockedPackage) return <PackageLockedPage packageKey={lockedPackage} showHomeButton={false} />;
    if (!data) return <Result status="404" title="Không tìm thấy đơn hàng" subTitle="Link đã hết hạn hoặc đơn hàng không tồn tại." />;

    const sc = statusConfig[data.status] || { color: '#999', label: data.status || 'Nháp', icon: <ClockCircleOutlined /> };
    const progressUpdates = data.outsourcing_delivery_info?.progress_updates || [];
    const totalQty = (data.items || []).reduce((s: number, i: any) => s + Number(i.quantity), 0);
    const lastProgress = progressUpdates.length > 0 ? progressUpdates[progressUpdates.length - 1] : null;
    const totalCompleted = progressUpdates.reduce((s: number, p: any) => s + Number(p.completed_qty || 0), 0);
    const isActive = !['COMPLETED', 'CANCELLED', 'DELIVERED'].includes(data.status);

    // Determine step
    const stepMap: Record<string, number> = { 'DRAFT': 0, 'SENT': 0, 'CONFIRMED': 1, 'ORDERED': 2, 'PARTIAL_DELIVERED': 2, 'DELIVERED': 3, 'COMPLETED': 3, 'CANCELLED': -1 };
    const currentStep = stepMap[data.status] ?? 0;

    const handlePrint = (mode: 'full' | 'no-price') => {
        if (!data.supplier?.po_template) {
            message.warning('Nhà cung cấp chưa có template in ấn!');
            return;
        }

        const printWindow = window.open('', '_blank');
        if (printWindow) {
            printWindow.document.write(buildPortalPurchasePrintHtml(data, mode));
            printWindow.document.close();
        }
    };

    const colVis = getPortalPurchaseColumnVisibility(data.items, isMobile);
    const { total: itemsTotal, actualTotal: itemsActualTotal } = computePortalPurchaseTotals(data.items);
    const amountRows = portalAmountRows(itemsTotal, data.total_amount);
    const itemColumns = [
        {
            title: 'Mã SKU / Tên Hàng',
            render: (r: any) => <b>{data.type === 'OUTSOURCING' ? r.product?.sku || r.material?.sku || '-' : r.product?.name || r.material?.name || r.description || '-'}</b>
        },
        ...(colVis.showProcessStep ? [{
            title: 'Công đoạn',
            render: (r: any) => r.description || '-'
        }] : []),
        ...(colVis.showProcessingDescription ? [{
            title: 'Mô tả sản xuất',
            render: (r: any) => r.product?.processing_description || '-'
        }] : []),
        { title: 'ĐVT', width: 60, align: 'center' as const, render: (r: any) => r.material?.unit || r.product?.unit || 'Cái' },
        { title: 'Số lượng', dataIndex: 'quantity', width: 90, align: 'center' as const, render: (v: any) => <b>{Number(v).toLocaleString()}</b> },
        { title: 'Đơn giá', dataIndex: 'unit_price', width: 110, align: 'right' as const, render: (v: any) => Number(v).toLocaleString() },
        { title: 'Thành tiền', dataIndex: 'subtotal', width: 130, align: 'right' as const, render: (v: any) => <b style={{ color: '#272F72' }}>{Number(v).toLocaleString()}</b> },
        { title: 'SL SX thực tế', dataIndex: 'actual_quantity', width: 110, align: 'center' as const, render: (v: any, r: any) => <b style={{ color: '#52c41a' }}>{Number(v || 0).toLocaleString()} <span style={{fontSize: 10, color: '#999'}}>/{Number(r.quantity)}</span></b> },
        { title: 'Thành tiền thực tế', dataIndex: 'actual_subtotal', width: 140, align: 'right' as const, render: (v: any) => <b style={{ color: '#52c41a' }}>{Number(v || 0).toLocaleString()}</b> },
        { 
            title: 'Ghi chú', 
            render: (r: any) => (
                <div>
                    {r.note && <div>{r.note}</div>}
                    {r.internal_note && <div style={{ color: '#cf1322', fontStyle: 'italic', fontSize: 11 }}>Ghi chú sản xuất: {r.internal_note}</div>}
                </div>
            )
        }
    ];

    return (
        <div style={{ maxWidth: 1400, margin: '0 auto', padding: isMobile ? '12px' : '30px 20px', minHeight: '100vh', background: 'linear-gradient(180deg, #f0f5ff 0%, #fff 100%)' }}>
            {/* HEADER */}
            <div style={{
                background: '#fff',
                borderRadius: 12,
                padding: '24px 32px',
                boxShadow: '0 2px 12px rgba(0,0,0,0.08)',
                marginBottom: 24,
                borderTop: `4px solid ${sc.color}`
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 16 }}>
                    <div>
                        <Title level={3} style={{ margin: 0, color: '#1d1d1d' }}>
                            {data.type === 'OUTSOURCING' ? 'ĐƠN GIA CÔNG' : 'ĐƠN ĐẶT HÀNG (PO)'}
                        </Title>
                        <Text type="secondary" style={{ fontSize: 14 }}>
                            Mã: <b style={{ color: '#272F72', fontSize: 16 }}>{data.po_code}</b>
                        </Text>
                    </div>
                    <Space>
                        <Tag color={sc.color} style={{ fontSize: 15, padding: '6px 16px', borderRadius: 20 }}>
                            {sc.icon} <span style={{ marginLeft: 6 }}>{sc.label}</span>
                        </Tag>
                        <Dropdown
                            menu={{
                                items: [
                                    { key: '3', label: 'Mẫu Tiêu Chuẩn', onClick: () => handlePrintPO(data, [], 'STANDARD', true, companyConfig || {}, true) },
                                    { key: '4', label: 'Mẫu Gia Công (Có Đơn giá)', onClick: () => handlePrintPO(data, [], 'OUTSOURCING', true, companyConfig || {}, true) },
                                    { key: '5', label: 'Mẫu Gia Công (Ẩn Giá)', onClick: () => handlePrintPO(data, [], 'OUTSOURCING', false, companyConfig || {}) },
                                    { type: 'divider' },
                                    { key: '1', label: 'Mẫu của NCC / NGC (Đầy đủ)', onClick: () => handlePrint('full') },
                                    { key: '2', label: 'Mẫu của NCC / NGC (Ẩn giá)', onClick: () => handlePrint('no-price') },
                                ]
                            }}
                        >
                            <Button type="default" icon={<PrinterOutlined />}>
                                In Đơn <DownOutlined />
                            </Button>
                        </Dropdown>
                    </Space>
                </div>

                {/* PROGRESS STEPS */}
                {data.status !== 'CANCELLED' && (
                    <Steps
                        current={currentStep}
                        size="small"
                        style={{ marginTop: 20 }}
                        items={[
                            { title: 'Nhận đơn' },
                            { title: 'Xác nhận' },
                            { title: 'Thực hiện' },
                            { title: 'Hoàn thành' },
                        ]}
                    />
                )}
            </div>

            {/* ACTION BUTTONS */}
            {isActive && showPoDraftNotice(data.status) && (
                <Alert type="info" showIcon message={PO_DRAFT_NOT_SENT_NOTICE} style={{ marginBottom: 24 }} />
            )}
            {isActive && !showPoDraftNotice(data.status) && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '20px 32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: 24 }}>
                    <Divider orientation="left" style={{ fontSize: 14, marginTop: 0 }}>Thao tác</Divider>
                    <Space size={12} wrap>
                        {canSupplierConfirmOrReject(data.status) && (
                            <>
                                <Button type="primary" size="large" icon={<CheckCircleOutlined />} onClick={handleConfirm} loading={actionLoading}>
                                    Xác nhận đơn hàng
                                </Button>
                                <Button danger size="large" icon={<CloseCircleOutlined />} onClick={() => setIsRejectOpen(true)}>
                                    Từ chối
                                </Button>
                            </>
                        )}
                        {['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'].includes(data.status) && (
                            <>
                                <Button type="default" size="large" icon={<BarChartOutlined />} onClick={() => setProgressRequest(newSupplierRequest('UPDATE_PROGRESS'))}>
                                    Cập nhật tiến độ
                                </Button>
                                <Button type="primary" size="large" style={{ background: '#13c2c2', borderColor: '#13c2c2' }} icon={<TruckOutlined />} onClick={handleMarkCompleted} loading={actionLoading}>
                                    Báo hoàn thành
                                </Button>
                            </>
                        )}
                    </Space>
                </div>
            )}

            {/* MAIN CONTENT */}
            <div style={{ background: '#fff', borderRadius: 12, padding: isMobile ? '16px' : '24px 32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: 24 }}>
                <Descriptions bordered column={isMobile ? 1 : 2} size="small">
                    <Descriptions.Item label="Nhà cung cấp" span={isMobile ? 1 : 2}><b>{data.supplier?.name || '-'}</b></Descriptions.Item>
                    <Descriptions.Item label="Ngày giao dự kiến">{formatVnDate(data.expected_delivery_date)}</Descriptions.Item>
                    <Descriptions.Item label="Ngày đặt">{formatVnDate(data.created_at)}</Descriptions.Item>
                    <Descriptions.Item label="Loại đơn"><Tag color={data.type === 'OUTSOURCING' ? 'purple' : 'blue'}>{data.type === 'POOLED' ? 'PO gộp' : data.type === 'OUTSOURCING' ? 'Gia công' : 'Mua NPL'}</Tag></Descriptions.Item>
                    {data.note && <Descriptions.Item label="Ghi chú" span={isMobile ? 1 : 2}>{data.note}</Descriptions.Item>}
                </Descriptions>

                <Divider orientation="left" style={{ fontSize: 14 }}>Danh sách hàng hóa</Divider>

                <Table
                    dataSource={data.items || []}
                    rowKey="id"
                    pagination={false}
                    bordered
                    size="small"
                    scroll={isMobile ? { x: 'max-content' } : undefined}
                    columns={itemColumns}
                    summary={isMobile ? undefined : () => (
                        <Table.Summary>
                            {amountRows.map(({ label, value }, index) => (
                                <Table.Summary.Row key={label} style={{ background: '#fafafa' }}>
                                    <Table.Summary.Cell index={0} colSpan={6} align="right"><b>{label}</b></Table.Summary.Cell>
                                    <Table.Summary.Cell index={1} align="right"><b style={{ fontSize: 16, color: '#272F72' }}>{value.toLocaleString()} ₫</b></Table.Summary.Cell>
                                    <Table.Summary.Cell index={2} colSpan={2} align="right">
                                        {index === 0 && <b style={{ fontSize: 16, color: '#52c41a' }}>{itemsActualTotal.toLocaleString()} ₫</b>}
                                    </Table.Summary.Cell>
                                    <Table.Summary.Cell index={3}></Table.Summary.Cell>
                                </Table.Summary.Row>
                            ))}
                        </Table.Summary>
                    )}
                />
                {isMobile && amountRows.map(({ label, value }, index) => (
                    <div key={label}
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 8,
                            marginTop: 12,
                            padding: '10px 12px',
                            background: '#fafafa',
                            border: '1px solid #f0f0f0',
                            borderRadius: 8,
                        }}
                    >
                        <b>{label}</b>
                        <Space size={12} wrap>
                            <b style={{ fontSize: 16, color: '#272F72' }}>{value.toLocaleString()} ₫</b>
                            {index === 0 && itemsActualTotal > 0 && (
                                <b style={{ fontSize: 15, color: '#52c41a' }}>Thực tế: {itemsActualTotal.toLocaleString()} ₫</b>
                            )}
                        </Space>
                    </div>
                ))}
            </div>

            {/* SUPPLIER PO TEMPLATE VIEW */}
            {data.supplier?.po_template && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '24px 32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: 24, overflowX: 'auto' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                        <Title level={5} style={{ margin: 0 }}>Mẫu Đơn Đặt Hàng (Của NCC)</Title>
                    </div>
                    <SafeHtml
                        profile="rich"
                        html={data.supplier.po_template
                            .replace(/\{\{poCode\}\}/g, data.po_code || '')
                            .replace(/\{\{supplierName\}\}/g, data.supplier?.name || '')
                            .replace(/\{\{date\}\}/g, formatVnDate(data.created_at))
                            .replace(/\{\{totalAmount\}\}/g, Number(data.total_amount || 0).toLocaleString())
                            .replace(/\{\{itemsTable\}\}/g, `<table style="width: 100%; border-collapse: collapse; margin-top: 10px;" border="1">
                                <thead><tr><th style="padding: 5px">STT</th><th style="padding: 5px">Mã SKU</th><th style="padding: 5px">Công đoạn</th><th style="padding: 5px">Số lượng</th><th style="padding: 5px">Đơn giá</th><th style="padding: 5px">Thành tiền</th></tr></thead>
                                <tbody>
                                    ${data.items?.map((i: any, idx: number) => `<tr><td style="padding: 5px; text-align: center;">${idx + 1}</td><td style="padding: 5px">${data.type === 'OUTSOURCING' ? i.product?.sku || i.material?.sku || '-' : i.product?.name || i.material?.name || i.description || '-'}</td><td style="padding: 5px">${i.description || '-'}</td><td style="padding: 5px; text-align: center;">${Number(i.quantity).toLocaleString()}</td><td style="padding: 5px; text-align: center;">${Number(i.unit_price || 0).toLocaleString()}</td><td style="padding: 5px; text-align: center;">${Number(i.subtotal || 0).toLocaleString()}</td></tr>`).join('') || ''}
                                </tbody>
                                <tfoot>${portalAmountHtml(data, 6)}</tfoot>
                            </table>`)}
                        style={{ padding: 20, border: '1px solid #f0f0f0', borderRadius: 8, minHeight: 100 }}
                    />
                </div>
            )}

            {/* PRINT DESIGNS (Outsourcing) */}
            {data.type === 'OUTSOURCING' && data.items?.some((i: any) => i.print_design) && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '24px 32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: 24 }}>
                    <Divider orientation="left" style={{ fontSize: 14, marginTop: 0 }}>Thiết kế In ấn & Thêu</Divider>
                    <Table
                        dataSource={data.items.filter((i: any) => i.print_design)}
                        rowKey="id"
                        pagination={false}
                        bordered
                        size="small"
                        columns={[
                            {
                                title: 'Sản phẩm',
                                render: (r: any) => <b>{r.material?.name || r.product?.name || r.description || '-'}</b>
                            },
                            {
                                title: 'Tên Sơ đồ',
                                render: (r: any) => r.print_design?.name
                            },
                            {
                                title: 'Sơ đồ Bố cục',
                                render: (r: any) => {
                                    const url = r.print_design?.layout_image_url;
                                    if (!url) return 'Chưa có';
                                    // Anonymous suppliers cannot call the authenticated signing endpoint.
                                    if (isPrivateFileUrl(url) && !localStorage.getItem('token')) {
                                        return 'Chưa có liên kết xem sơ đồ';
                                    }
                                    return (
                                        <Button type="link" style={{ height: 'auto' }} onClick={() => void openFileUrl(url)}>
                                            <PrivateImage src={url} style={{ height: 50, objectFit: 'contain' }} alt="Sơ đồ bố cục" />
                                        </Button>
                                    );
                                }
                            },
                            {
                                title: 'Loại',
                                render: (r: any) => {
                                    const meta = getPrintDesignTypeMeta(r.print_design?.type);
                                    return <Tag color={meta.color}>{meta.label}</Tag>;
                                }
                            }
                        ]}
                    />
                </div>
            )}

            {/* PROGRESS TRACKING (Outsourcing) */}
            {data.type === 'OUTSOURCING' && (
                <div style={{ background: '#fff', borderRadius: 12, padding: '24px 32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', marginBottom: 24 }}>
                    <Divider orientation="left" style={{ fontSize: 14, marginTop: 0 }}>Tiến độ gia công</Divider>

                    <Row gutter={16} style={{ marginBottom: 16 }}>
                        <Col span={8}>
                            <Card size="small"><Statistic title="Tổng SL đặt" value={totalQty} /></Card>
                        </Col>
                        <Col span={8}>
                            <Card size="small"><Statistic title="Đã hoàn thành" value={totalCompleted} valueStyle={{ color: '#52c41a' }} suffix={`/ ${totalQty}`} /></Card>
                        </Col>
                        <Col span={8}>
                            <Card size="small">
                                <Statistic
                                    title="Tỷ lệ"
                                    value={totalQty > 0 ? Math.round(totalCompleted / totalQty * 100) : 0}
                                    suffix="%"
                                    valueStyle={{ color: totalCompleted >= totalQty ? '#52c41a' : '#272F72' }}
                                />
                            </Card>
                        </Col>
                    </Row>

                    {progressUpdates.length > 0 ? (
                        <Timeline style={{ marginTop: 16 }}>
                            {progressUpdates.map((p: any, idx: number) => (
                                <Timeline.Item key={idx} color={idx === progressUpdates.length - 1 ? 'green' : 'blue'}>
                                    <div><b>Lần {idx + 1}</b> — <Text type="secondary">{dayjs(p.timestamp).format('DD/MM/YYYY HH:mm')}</Text></div>
                                    <div>SL hoàn thành: <b style={{ color: '#52c41a' }}>{Number(p.completed_qty || 0).toLocaleString()}</b></div>
                                    {p.items && p.items.length > 0 && (
                                        <div style={{ marginTop: 4, fontSize: 12, background: '#f5f5f5', padding: 8, borderRadius: 4 }}>
                                            {p.items.map((it: any, idx: number) => {
                                                const itemDef = data.items.find((i: any) => i.id === it.item_id);
                                                const name = itemDef ? (itemDef.product?.name || itemDef.material?.name || itemDef.description || 'Mặt hàng') : 'Mặt hàng';
                                                return <div key={idx}>- {name}: <b style={{ color: '#52c41a' }}>+{it.completed_qty}</b></div>;
                                            })}
                                        </div>
                                    )}
                                    {p.note && <div style={{ marginTop: 4 }}><i>{p.note}</i></div>}
                                </Timeline.Item>
                            ))}
                        </Timeline>
                    ) : (
                        <div style={{ textAlign: 'center', color: '#999', padding: 20 }}>Chưa có cập nhật tiến độ</div>
                    )}
                </div>
            )}

            {/* Rejection info */}
            {data.outsourcing_delivery_info?.rejection && (
                <div style={{ background: '#fff2f0', borderRadius: 12, padding: '20px 32px', border: '1px solid #ffccc7', marginBottom: 24 }}>
                    <b style={{ color: '#ff4d4f' }}><CloseCircleOutlined /> Đơn hàng đã bị từ chối</b>
                    <div style={{ marginTop: 8 }}>Lý do: <i>{data.outsourcing_delivery_info.rejection.reason}</i></div>
                    <div><Text type="secondary">{formatVnDateTime(data.outsourcing_delivery_info.rejection.rejected_at)}</Text></div>
                </div>
            )}

            {/* Completion info */}
            {data.outsourcing_delivery_info?.completed_at && (
                <div style={{ background: '#f6ffed', borderRadius: 12, padding: '20px 32px', border: '1px solid #b7eb8f', marginBottom: 24 }}>
                    <b style={{ color: '#52c41a' }}><CheckCircleOutlined /> Đã hoàn thành giao hàng</b>
                    {data.outsourcing_delivery_info.completion_note && (
                        <div style={{ marginTop: 8 }}>Ghi chú: <i>{data.outsourcing_delivery_info.completion_note}</i></div>
                    )}
                    <div><Text type="secondary">{formatVnDateTime(data.outsourcing_delivery_info.completed_at)}</Text></div>
                </div>
            )}

            {/* FOOTER */}
            <div style={{ textAlign: 'center', color: '#999', fontSize: 12, marginTop: 30 }}>
                ERP4U — Cổng nhà cung cấp
            </div>

            {/* UPDATE PROGRESS MODAL */}
            <Modal
                title="Cập nhật Tiến độ Gia công"
                open={!!progressRequest}
                onCancel={() => setProgressRequest(null)}
                onOk={() => progressForm.submit()}
                okText="Gửi cập nhật"
                confirmLoading={actionLoading}
                width={800}
            >
                <div style={{ marginBottom: 16 }}>Vui lòng nhập số lượng hoàn thành tương ứng cho từng sản phẩm/NPL:</div>
                <Table
                    dataSource={data.items || []}
                    rowKey="id"
                    pagination={false}
                    size="small"
                    bordered
                    columns={[
                        {
                            title: 'Sản phẩm/NPL',
                            render: (r: any) => r.product?.name || r.material?.name || r.description || '-'
                        },
                        { title: 'Công đoạn', render: (r: any) => r.description || '-' },
                        { title: 'SL Đặt', dataIndex: 'quantity', width: 80, align: 'center', render: (v: any) => Number(v).toLocaleString() },
                        { title: 'Đã hoàn thành', dataIndex: 'actual_quantity', width: 100, align: 'center', render: (v: any) => <b style={{ color: '#52c41a' }}>{Number(v || 0).toLocaleString()}</b> },
                        {
                            title: 'SL cập nhật lần này',
                            width: 150,
                            render: (r: any) => (
                                <InputNumber 
                                    min={0} 
                                    max={Number(r.quantity) - Number(r.actual_quantity || 0)} 
                                    value={progressItems[r.id] || null} 
                                    onChange={(val) => setProgressItems(prev => ({ ...prev, [r.id]: val || 0 }))} 
                                    placeholder="0"
                                    style={{ width: '100%' }}
                                />
                            )
                        }
                    ]}
                    style={{ marginBottom: 16 }}
                />
                <Form form={progressForm} layout="vertical" onFinish={handleProgress}>
                    <Form.Item name="note" label="Ghi chú chung">
                        <Input.TextArea rows={2} placeholder="Mô tả tiến độ, vấn đề gặp phải..." />
                    </Form.Item>
                </Form>
            </Modal>

            {/* REJECT MODAL */}
            <Modal
                title="Từ chối Đơn hàng"
                open={isRejectOpen}
                onCancel={() => setIsRejectOpen(false)}
                onOk={() => rejectForm.submit()}
                okText="Xác nhận từ chối"
                okButtonProps={{ danger: true }}
                confirmLoading={actionLoading}
            >
                <Form form={rejectForm} layout="vertical" onFinish={handleReject}>
                    <Form.Item name="reason" label="Lý do từ chối" rules={[{ required: true, message: 'Vui lòng nhập lý do' }]}>
                        <Input.TextArea rows={3} placeholder="Nhập lý do từ chối đơn hàng..." />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
};

export default PortalPurchasePage;