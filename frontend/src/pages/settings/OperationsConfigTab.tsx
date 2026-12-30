import { useLocation } from 'react-router-dom';
import React, { useEffect, useState } from 'react';
import { 
    Card, Form, Input, InputNumber, Button, Switch, message, Spin, Row, Col, 
    Divider, Alert, Tabs, Table, Modal, Popconfirm, Tooltip, Tag, Space, 
    Typography, Checkbox, Upload, Badge, Radio 
} from 'antd';
import { 
    SaveOutlined, MailOutlined, ShopOutlined, FileTextOutlined, PlusOutlined, 
    EditOutlined, DeleteOutlined, CopyOutlined, SettingOutlined, MinusCircleOutlined, 
    InfoCircleOutlined, KeyOutlined, UploadOutlined, AuditOutlined, PrinterOutlined, 
    QrcodeOutlined, BgColorsOutlined, CheckCircleOutlined, ReloadOutlined, 
    SafetyCertificateOutlined, EyeOutlined, ProjectOutlined, DollarOutlined,
    GlobalOutlined, BankOutlined, PhoneOutlined, PictureOutlined, CarOutlined, ThunderboltOutlined,
    SendOutlined, MessageOutlined, RobotOutlined, AlertOutlined, AudioOutlined, WarningOutlined, CalculatorOutlined
} from '@ant-design/icons';
import api from '../../utils/api';
import { IMAGE_UPLOAD_MAX_BYTES, IMAGE_UPLOAD_MAX_MB } from '../../utils/uploadLimits';
import { getVietQRBankCode, VIETQR_UNSUPPORTED_NOTE } from '../../utils/vietqr';
import { buildVietQRImageSrc } from '../../utils/companyBankHelper';
import ReactQuill from 'react-quill';
import { API_URL } from '../../config';
import dayjs from 'dayjs';
import RichTextEditor from '../../components/common/RichTextEditor';
import { DEFAULT_DELIVERY_NOTICE_TEMPLATES, PLACEHOLDER_GUIDE, DeliveryNoticeTemplate } from '../../utils/deliveryNoticeHelper';
import { ZnsConfigTab } from '../../components/settings/ZnsConfigTab';
import { ChatbotConfigTab } from '../../components/system/ChatbotConfigTab';
import AlertAdminSettingsTab from '../../components/settings/AlertAdminSettingsTab';
import AiVoiceAdminSettingsTab from '../../components/settings/AiVoiceAdminSettingsTab';
import CostFormulaSettingsTab from '../../components/settings/cost-formula/CostFormulaSettingsTab';
import OpeningConversionDateCard from '../../components/settings/OpeningConversionDateCard';
import { generateShippingWebhookToken, shippingWebhookTokenError, shippingWebhookTokenPayload, shippingWebhookTokenStatus } from '../../utils/shippingWebhookToken';
import { usePermission } from '../../hooks/usePermission';
import { useEntitlements } from '../../hooks/useEntitlements';
import { PackageKey } from '../../config/packages';
import { canRenderSystemSettingsPackageTab } from '../../utils/premiumGuards';
import { getAiAdminSettings, AiAdminSettings } from '../../components/copilot/voice/voiceApi';
import { canAccessAiAdminSettings } from '../../components/copilot/voice/voiceStateMachine';
import { LinkConfigItem, NumberConfigItem, BooleanConfigItem, SwitchConfigItem, PurchaseVatBasisConfigCard, LeaveCarryoverConfigCard, PaymentVoucherCircularConfigCard } from './configItems';
const { Title, Text, Paragraph } = Typography;

// =========================================================================
// TAB 6: QUY TRÌNH & DÒNG TIỀN (OPERATIONS)
// =========================================================================
export const OperationsConfigTab: React.FC = () => {
    return (
        <div>
            <div style={{ marginBottom: 20 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Cấu Hình Vận Hành & Dòng Tiền</h3>
                <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
                    Thiết lập quy trình dự án tự động (SO Project Templates), ngưỡng cảnh báo quỹ và link tài nguyên Google Drive.
                </p>
            </div>

            <SOProjectTemplateConfig />

            <Divider style={{ margin: '24px 0' }} />

            <Card title="Cấu Hình Cảnh Báo Dòng Tiền" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
                <NumberConfigItem label="Ngưỡng cảnh báo quỹ thấp (VNĐ)" configKey="CASH_FLOW_THRESHOLD" defaultValue={50000000} />
            </Card>

            <Card title="Cấu Hình Chính Sách Kho" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
                <BooleanConfigItem
                    label="Cho phép xuất kho khi không đủ tồn (tồn âm)"
                    configKey="ALLOW_NEGATIVE_STOCK"
                    defaultValue={false}
                    helpText="Mặc định tắt: hệ thống chặn xuất kho, chuyển kho và xuất NVL khi số lượng vượt tồn hiện có. Khi bật, tồn kho có thể giảm xuống dưới 0 và cần kiểm kê bù trừ sau; cài đặt này không thay đổi quy tắc tồn âm riêng của POS."
                />
                <Divider style={{ margin: '16px 0' }} />
                <SwitchConfigItem
                    label="Duyệt điều chỉnh tồn kho"
                    description="Mặc định tắt (điều chỉnh tồn ghi ngay như cũ). Khi bật, mỗi lần điều chỉnh tồn tạo phiếu chờ duyệt và bắt buộc nhập lý do; chốt phiếu kiểm kê cũng tạo phiếu chờ duyệt cho các dòng lệch. Người có quyền INVENTORY_ADJ_APPROVE (không phải người lập) duyệt thì tồn mới thay đổi, hoặc từ chối kèm lý do. Tắt cài đặt không huỷ phiếu đang chờ: phiếu đó vẫn duyệt hoặc từ chối được."
                    configKey="INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL"
                    defaultValue={false}
                />
                <Divider style={{ margin: '16px 0' }} />
                <SwitchConfigItem
                    label="Tách người đếm và người chốt kiểm kê"
                    description="Mặc định tắt (ai có quyền đều chốt được phiếu kiểm kê). Khi bật, người lập phiếu kiểm kê hoặc người cập nhật số đếm gần nhất không được tự chốt phiếu đó; phải có người khác kiểm tra và chốt."
                    configKey="STOCKTAKE_REQUIRE_SEPARATE_POSTER"
                    defaultValue={false}
                />
                <Divider style={{ margin: '16px 0' }} />
                <SwitchConfigItem
                    label="Kiểm tồn khi khách đặt đơn online"
                    description="Mặc định tắt (đơn website và cổng B2B đặt được kể cả khi chưa có tồn, phù hợp hàng sản xuất theo đơn). Khi bật, đơn online chỉ tạo được khi đủ tồn khả dụng (tồn trừ đã giữ chỗ) và hệ thống giữ chỗ tạm 5 ngày; sản phẩm dịch vụ và đơn thiết kế riêng không bị kiểm."
                    configKey="ONLINE_ORDER_REQUIRE_STOCK"
                    defaultValue={false}
                />
            </Card>

            <Card title="Cấu Hình Chính Sách Khách Trả Hàng" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
                <NumberConfigItem label="Thời hạn cho phép khách trả hàng (ngày)" configKey="SALES_RETURN_WINDOW_DAYS" defaultValue={30} unit="ngày" />
                <Divider style={{ margin: '16px 0' }} />
                <SwitchConfigItem
                    label="Bắt buộc hoàn tiền khi huỷ đơn đã thu"
                    description="Khi bật, không cho phép huỷ đơn bán đã thu tiền, đã xuất kho hoặc đã xuất hoá đơn VAT trước khi hoàn tiền/ghi có hoặc đảo chứng từ."
                    configKey="SALES_CANCEL_REQUIRE_REVERSAL"
                    defaultValue={true}
                />
            </Card>

            <Card title="Phạm vi xem khách hàng và đơn bán" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
                <SwitchConfigItem
                    label="Giới hạn theo người phụ trách"
                    description="Khi tính năng được áp dụng, người dùng chỉ xem khách hàng, báo giá và đơn bán được giao cho mình. Nhóm có quyền xem toàn phạm vi được xem cả hồ sơ chưa phân công."
                    configKey="SALES_OWNER_SCOPE_ENABLED"
                    defaultValue={false}
                />
            </Card>

            <PurchaseVatBasisConfigCard />

            <PaymentVoucherCircularConfigCard />

            <LeaveCarryoverConfigCard />

            <OpeningConversionDateCard />

            <Card title="Quản Lý Link Tài Nguyên" bordered={false} size="small" style={{ background: '#fafafa' }}>
                <LinkConfigItem label="Folder Ảnh Sản Phẩm (Google Drive)" configKey="SALES_SHARED_DRIVE_LINK" placeholder="https://drive.google.com/..." />
            </Card>
        </div>
    );
};

export const SOProjectTemplateConfig: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [milestones, setMilestones] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const [modalOpen, setModalOpen] = useState(false);
    const [editingIndex, setEditingIndex] = useState<number | null>(null);
    const [form] = Form.useForm();

    useEffect(() => {
        fetchTemplate();
    }, []);

    const fetchTemplate = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/so-project-template`);
            setMilestones(res.data || []);
        } catch (e) {
            message.error('Lỗi tải template dự án SO');
        }
        setLoading(false);
    };

    const handleSaveTemplate = async () => {
        if (!canUpdateSystem) return;
        setSubmitting(true);
        try {
            await api.post(`/system/so-project-template`, milestones);
            message.success('Đã lưu Template Dự án thành công!');
        } catch (e) {
            message.error('Lỗi khi lưu Template');
        }
        setSubmitting(false);
    };

    const openModal = (index?: number) => {
        setEditingIndex(index ?? null);
        if (index !== undefined && index !== null) {
            form.setFieldsValue(milestones[index]);
        } else {
            form.resetFields();
            form.setFieldsValue({
                sort_order: (milestones.length > 0 ? Math.max(...milestones.map(m => m.sort_order)) : 0) + 1,
                tasks: []
            });
        }
        setModalOpen(true);
    };

    const handleModalOk = async () => {
        try {
            const values = await form.validateFields();
            const newMilestones = [...milestones];
            if (editingIndex !== null) {
                newMilestones[editingIndex] = { ...newMilestones[editingIndex], ...values };
            } else {
                newMilestones.push(values);
            }
            newMilestones.sort((a, b) => a.sort_order - b.sort_order);
            setMilestones(newMilestones);
            setModalOpen(false);
        } catch (e) { }
    };

    const handleDelete = (index: number) => {
        const newMilestones = [...milestones];
        newMilestones.splice(index, 1);
        setMilestones(newMilestones);
    };

    const columns = [
        { title: 'Thứ tự', dataIndex: 'sort_order', width: 80, align: 'center' as const },
        { title: 'Giai đoạn (Milestone)', dataIndex: 'title', width: 220, render: (t: string) => <b>{t}</b> },
        { title: 'Phòng ban', dataIndex: 'department', width: 140, render: (d: string) => <Tag color="blue">{d}</Tag> },
        { 
            title: 'Công việc (Tasks)', 
            dataIndex: 'tasks',
            render: (tasks: string[]) => (
                <ul style={{ paddingLeft: 16, margin: 0, fontSize: 12 }}>
                    {tasks?.map((t, i) => <li key={i}>{t}</li>)}
                </ul>
            )
        },
        {
            title: 'Thao tác', width: 100, align: 'center' as const,
            render: (_: any, __: any, index: number) => (
                <Space>
                    <Button type="text" icon={<EditOutlined />} disabled={!canUpdateSystem} onClick={() => openModal(index)} />
                    <Popconfirm title="Xóa giai đoạn này?" onConfirm={() => handleDelete(index)}>
                        <Button disabled={!canUpdateSystem} type="text" danger icon={<DeleteOutlined />} />
                    </Popconfirm>
                </Space>
            )
        }
    ];

    return (
        <Card 
            title="Template Dự Án Đơn Hàng (SO Project Milestones)" 
            bordered={false} 
            size="small"
            style={{ background: '#fafafa' }}
            extra={
                <Space>
                    <Button icon={<PlusOutlined />} disabled={!canUpdateSystem} onClick={() => openModal()}>Thêm Giai Đoạn</Button>
                    <Button type="primary" icon={<SaveOutlined />} loading={submitting} disabled={!canUpdateSystem} onClick={handleSaveTemplate}>Lưu Template</Button>
                </Space>
            }
        >
            <Alert message="Quy trình mẫu tự động tạo danh sách công việc khi đơn hàng chuyển sang trạng thái sản xuất." type="info" showIcon style={{ marginBottom: 16 }} />
            
            <Table 
                dataSource={milestones}
                columns={columns}
                rowKey={(r, i) => i?.toString() || Math.random().toString()}
                pagination={false}
                loading={loading}
                size="small"
                bordered
            />

            <Modal
                title={editingIndex !== null ? "Sửa Giai Đoạn" : "Thêm Giai Đoạn"}
                open={modalOpen}
                onOk={handleModalOk}
                onCancel={() => setModalOpen(false)}
                width={600}
                destroyOnClose
            >
                <Form form={form} layout="vertical">
                    <Row gutter={16}>
                        <Col span={16}>
                            <Form.Item name="title" label="Tên giai đoạn" rules={[{ required: true }]}>
                                <Input placeholder="VD: Sản xuất & Gia công" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="sort_order" label="Thứ tự" rules={[{ required: true }]}>
                                <InputNumber style={{ width: '100%' }} />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="department" label="Bộ phận phụ trách" rules={[{ required: true }]}>
                        <Input placeholder="VD: PRODUCTION" />
                    </Form.Item>
                    
                    <Form.List name="tasks">
                        {(fields, { add, remove }) => (
                            <>
                                <div style={{ marginBottom: 8, fontWeight: 'bold' }}>Danh sách công việc (Tasks):</div>
                                {fields.map((field, index) => (
                                    <Form.Item
                                        required={false}
                                        key={field.key}
                                        style={{ marginBottom: 8 }}
                                    >
                                        <div style={{ display: 'flex', gap: 8 }}>
                                            <Form.Item
                                                {...field}
                                                validateTrigger={['onChange', 'onBlur']}
                                                rules={[{ required: true, message: 'Vui lòng nhập tên task hoặc xóa đi' }]}
                                                noStyle
                                            >
                                                <Input placeholder="Tên công việc" style={{ width: '100%' }} />
                                            </Form.Item>
                                            <MinusCircleOutlined
                                                className="dynamic-delete-button"
                                                onClick={() => remove(field.name)}
                                                style={{ marginTop: 8, color: 'red' }}
                                            />
                                        </div>
                                    </Form.Item>
                                ))}
                                <Form.Item>
                                    <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                                        Thêm Task
                                    </Button>
                                </Form.Item>
                            </>
                        )}
                    </Form.List>
                </Form>
            </Modal>
        </Card>
    );
};


