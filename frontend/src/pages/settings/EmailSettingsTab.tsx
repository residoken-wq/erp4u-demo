import { formatVnDateTime } from '../../utils/dateUtils';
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
import { LinkConfigItem, NumberConfigItem, BooleanConfigItem, SwitchConfigItem, PurchaseVatBasisConfigCard } from './configItems';
const { Title, Text, Paragraph } = Typography;

// =========================================================================
// TAB 5: EMAIL (SMTP) & MẪU EMAIL
// =========================================================================
export const CandidateEmailSetting: React.FC = () => {
    const key = 'HR_CANDIDATE_EMAIL_ENABLED';
    const canUpdate = usePermission('SYSTEM', 'update');
    const [enabled, setEnabled] = useState(false);
    const [loading, setLoading] = useState(true);
    const [loaded, setLoaded] = useState(false);

    useEffect(() => {
        api.get(`/system/config/${key}`)
            .then(({ data }) => {
                setEnabled(data.value === 'true');
                setLoaded(true);
            })
            .catch(() => message.error('Không thể tải cài đặt email ứng viên.'))
            .finally(() => setLoading(false));
    }, []);

    const save = async (checked: boolean) => {
        setLoading(true);
        try {
            await api.post('/system/config', {
                key,
                value: String(checked),
                description: 'Cho phép gửi email ứng viên sau khi xem trước',
            });
            setEnabled(checked);
            message.success('Đã lưu cài đặt email ứng viên.');
        } catch {
            message.error('Không thể lưu cài đặt email ứng viên.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Space style={{ marginBottom: 16 }}>
            <Switch aria-label="Cho phép gửi email ứng viên" checked={enabled} loading={loading} disabled={!loaded || !canUpdate} onChange={save} />
            <span>Cho phép gửi email ứng viên</span>
        </Space>
    );
};

export const EmailSettingsTab: React.FC = () => {
    return (
        <div>
            <div style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Cấu Hình Máy Chủ Email & Mẫu Thư Tự Động</h3>
                <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
                    Cấu hình tài khoản SMTP gửi mail và các biểu mẫu email gửi Báo Giá / Thông báo tiến độ cho khách hàng.
                </p>
            </div>

            <Tabs
                defaultActiveKey="smtp_config"
                type="card"
                items={[
                    {
                        key: 'smtp_config',
                        label: 'Cấu Hình Máy Chủ SMTP',
                        children: <><CandidateEmailSetting /><SmtpConfigSubTab /></>
                    },
                    {
                        key: 'email_templates',
                        label: 'Mẫu Email Gửi Khách Hàng',
                        children: <EmailTemplatesSubTab />
                    }
                ]}
            />
        </div>
    );
};

export const SmtpConfigSubTab: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [testingSmtp, setTestingSmtp] = useState(false);

    const fetchConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/smtp`);
            const data = { ...res.data, SMTP_SECURE: res.data.SMTP_SECURE === 'true' };
            form.setFieldsValue(data);
        } catch (error) {
            message.error('Không thể tải cấu hình SMTP');
        }
        setLoading(false);
    };

    const handleTestSmtp = async () => {
        const testEmail = prompt('Nhập địa chỉ email để nhận thư test:');
        if (!testEmail) return;
        setTestingSmtp(true);
        try {
            const res = await api.post(`/system/smtp/test`, { email: testEmail });
            if (res.data.success) {
                message.success(res.data.message);
            } else {
                message.error(res.data.message);
            }
        } catch (error) {
            message.error('Lỗi khi gọi API Test SMTP. Vui lòng kiểm tra lại cấu hình.');
        }
        setTestingSmtp(false);
    };

    useEffect(() => {
        fetchConfig();
    }, []);

    const onFinish = async (values: any) => {
        if (!canUpdateSystem) return;
        setSubmitting(true);
        try {
            const payload = { ...values, SMTP_SECURE: String(values.SMTP_SECURE) };
            await api.post(`/system/smtp`, payload);
            message.success('Đã lưu cấu hình SMTP thành công!');
        } catch (error) {
            message.error('Lỗi khi lưu cấu hình');
        }
        setSubmitting(false);
    };

    return (
        <Card bordered={false} size="small" style={{ background: '#fafafa', paddingTop: 8 }}>
            <Alert message="Cấu hình máy chủ SMTP dùng để gửi Email Báo Giá, Xác Nhận Đơn Hàng và Thông Báo cho khách hàng." type="info" showIcon style={{ marginBottom: 20 }} />
            {loading ? <Spin /> : (
                <Form form={form} layout="vertical" onFinish={onFinish}>
                    <Row gutter={24}>
                        <Col span={16}><Form.Item name="SMTP_HOST" label="SMTP Host" rules={[{ required: true }]}><Input placeholder="smtp.gmail.com" /></Form.Item></Col>
                        <Col span={8}><Form.Item name="SMTP_PORT" label="Port" rules={[{ required: true }]}><Input placeholder="587" /></Form.Item></Col>
                    </Row>
                    <Row gutter={24}>
                        <Col span={12}><Form.Item name="SMTP_USER" label="Username / Email Đăng Nhập" rules={[{ required: true }]}><Input placeholder="email@domain.com" /></Form.Item></Col>
                        <Col span={12}><Form.Item name="SMTP_PASS" label="Password / App Password"><Input.Password placeholder="Nhập mật khẩu ứng dụng" /></Form.Item></Col>
                    </Row>
                    <Row gutter={24}>
                        <Col span={12}><Form.Item name="SMTP_FROM_NAME" label="Tên Người Gửi Hiển Thị" rules={[{ required: true }]}><Input placeholder="ERP4U System" /></Form.Item></Col>
                        <Col span={12}><Form.Item name="SMTP_FROM_EMAIL" label="Email Người Gửi (From Email)" rules={[{ required: true }]}><Input placeholder="no-reply@domain.com" /></Form.Item></Col>
                    </Row>
                    <Form.Item name="SMTP_SECURE" valuePropName="checked" label="Sử dụng SSL/TLS"><Switch /></Form.Item>
                    <Space size="middle">
                        <Button type="primary" icon={<SaveOutlined />} onClick={form.submit} disabled={!canUpdateSystem} loading={submitting} size="large">Lưu Cấu Hình Email</Button>
                        <Button icon={<MailOutlined />} onClick={handleTestSmtp} loading={testingSmtp} size="large">Gửi Thử Email Test</Button>
                    </Space>
                </Form>
            )}
        </Card>
    );
};


export const EmailTemplatesSubTab: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [templates, setTemplates] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);
    const [editingTemplate, setEditingTemplate] = useState<any>(null);
    const [form] = Form.useForm();

    const fetchTemplates = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/email-templates`);
            setTemplates(res.data);
        } catch (e) { message.error('Lỗi tải danh sách mẫu email'); }
        setLoading(false);
    };

    useEffect(() => { 
        fetchTemplates(); 
    }, []);

    const handleSave = async (values: any) => {
        if (!canUpdateSystem) return;
        try {
            await api.post(`/system/email-templates`, { ...values, id: editingTemplate?.id });
            message.success('Đã lưu mẫu email');
            setModalOpen(false);
            fetchTemplates();
        } catch (e) { message.error('Lỗi lưu mẫu email'); }
    };

    const handleDelete = async (id: number) => {
        try {
            await api.delete(`/system/email-templates/${id}`);
            message.success('Đã xóa mẫu email');
            fetchTemplates();
        } catch (e) { message.error('Lỗi xóa mẫu email'); }
    };

    const columns = [
        { title: 'Tên Mẫu', dataIndex: 'name', key: 'name', width: '25%', render: (t: string) => <b>{t}</b> },
        { title: 'Tiêu đề Email', dataIndex: 'subject', key: 'subject', width: '35%' },
        { title: 'Cập nhật lần cuối', dataIndex: 'updated_at', key: 'updated_at', render: (t: string) => formatVnDateTime(t) },
        {
            title: 'Hành động', key: 'action', width: 150, render: (_: any, r: any) => (
                <div style={{ display: 'flex', gap: 8 }}>
                    <Button disabled={!canUpdateSystem} icon={<EditOutlined />} size="small" onClick={() => { setEditingTemplate(r); form.setFieldsValue(r); setModalOpen(true); }}>Sửa</Button>
                    <Popconfirm title="Xóa mẫu này?" onConfirm={() => handleDelete(r.id)}>
                        <Button icon={<DeleteOutlined />} danger size="small">Xóa</Button>
                    </Popconfirm>
                </div>
            )
        }
    ];

    return (
        <div style={{ paddingTop: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 16 }}>
                <span style={{ fontSize: 13, color: '#666' }}>Quản lý các kịch bản email tự động gửi báo giá, xác nhận cọc, thông báo hoàn thành đơn.</span>
                <Button disabled={!canUpdateSystem} type="primary" icon={<PlusOutlined />} onClick={() => { setEditingTemplate(null); form.resetFields(); setModalOpen(true); }}>Tạo Mẫu Mới</Button>
            </div>

            <Table dataSource={templates} columns={columns} rowKey="id" loading={loading} pagination={false} size="small" />

            <Modal
                title={editingTemplate ? "Chỉnh Sửa Mẫu Email" : "Tạo Mẫu Email Mới"}
                open={modalOpen && canUpdateSystem}
                onCancel={() => setModalOpen(false)}
                onOk={form.submit}
                width={1100}
                style={{ top: 20 }}
                maskClosable={false}
            >
                <Form form={form} layout="vertical" onFinish={handleSave}>
                    <Form.Item name="name" label={<span style={{fontWeight: 600}}>Tên mẫu (Quản lý nội bộ)</span>} rules={[{ required: true, message: 'Nhập tên mẫu' }]}>
                        <Input placeholder="VD: Gửi Báo Giá Khách Hàng B2B" size="large" />
                    </Form.Item>
                    <Form.Item name="subject" label={<span style={{fontWeight: 600}}>Tiêu đề Email</span>} rules={[{ required: true, message: 'Nhập tiêu đề email' }]}>
                        <Input placeholder="VD: Báo giá dịch vụ từ ERP4U - {{order_code}}" size="large" />
                    </Form.Item>
                    <Form.Item name="content" label={<span style={{fontWeight: 600}}>Nội dung Email (HTML trực quan)</span>} rules={[{ required: true }]}>
                        <RichTextEditor uploadModule="SYSTEM" minHeight={350} />
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
};


