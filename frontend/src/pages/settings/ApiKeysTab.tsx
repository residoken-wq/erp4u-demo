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
import { LinkConfigItem, NumberConfigItem, BooleanConfigItem, SwitchConfigItem, PurchaseVatBasisConfigCard } from './configItems';
const { Title, Text, Paragraph } = Typography;

// =========================================================================
// TAB 7: TÍCH HỢP API KEYS (BOT / AGENTS)
// =========================================================================
export const ApiKeysTab: React.FC = () => {
    const canCreateApiToken = usePermission('USERS', 'create');
    const canDeleteApiToken = usePermission('USERS', 'delete');
    const [tokens, setTokens] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);
    const [form] = Form.useForm();
    const [generatedKey, setGeneratedKey] = useState<string | null>(null);

    const fetchTokens = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/api-tokens`);
            setTokens(res.data);
        } catch (e) { message.error('Lỗi tải danh sách API Keys'); }
        setLoading(false);
    };

    useEffect(() => { fetchTokens(); }, []);

    const handleCreate = async (values: any) => {
        if (!canCreateApiToken) return;
        try {
            const res = await api.post(`/system/api-tokens`, values);
            setGeneratedKey(res.data.api_key);
            message.success('Tạo API Key thành công');
            fetchTokens();
        } catch (e) { message.error('Lỗi khi tạo API Key'); }
    };

    const handleRevoke = async (id: number) => {
        if (!canDeleteApiToken) return;
        try {
            await api.delete(`/system/api-tokens/${id}`);
            message.success('Đã thu hồi API Key');
            fetchTokens();
        } catch (e) { message.error('Lỗi thu hồi API Key'); }
    };

    const columns = [
        { title: 'Tên Bot / Dịch Vụ', dataIndex: 'name', key: 'name', render: (t: string) => <b>{t}</b> },
        { title: 'Token Hint', dataIndex: 'token_hint', key: 'token_hint', render: (t: string) => <Tag color="default">...{t}</Tag> },
        { title: 'Quyền Hạn', dataIndex: 'permissions', key: 'permissions', render: (perms: string[]) => (
            <>
                {perms?.map(p => <Tag color="blue" key={p}>{p}</Tag>)}
            </>
        )},
        { title: 'Trạng Thái', dataIndex: 'is_active', key: 'is_active', render: (active: boolean) => (
            <Tag color={active ? 'green' : 'red'}>{active ? 'Đang hoạt động' : 'Đã thu hồi'}</Tag>
        )},
        { title: 'Lần Dùng Cuối', dataIndex: 'last_used_at', key: 'last_used_at', render: (t: string) => t ? dayjs(t).format('DD/MM/YYYY HH:mm') : 'Chưa sử dụng' },
        { title: 'Ngày Tạo', dataIndex: 'created_at', key: 'created_at', render: (t: string) => dayjs(t).format('DD/MM/YYYY') },
        {
            title: 'Hành động', key: 'action', width: 100, render: (_: any, r: any) => (
                canDeleteApiToken && r.is_active && (
                    <Popconfirm title="Bạn có chắc chắn muốn thu hồi (revoke) key này? Bot sử dụng key này sẽ mất quyền truy cập ngay lập tức." onConfirm={() => handleRevoke(r.id)}>
                        <Button danger size="small">Thu hồi</Button>
                    </Popconfirm>
                )
            )
        }
    ];

    return (
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                    <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Quản Lý API Keys Cho Bot & Tích Hợp</h3>
                    <p style={{ color: '#888', margin: 0, fontSize: 13 }}>Cấp phát và thu hồi API Token cho các trợ lý ảo (AI Agent), Bot báo cáo tự động và dịch vụ bên thứ 3.</p>
                </div>
                {canCreateApiToken && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setGeneratedKey(null); form.resetFields(); setModalOpen(true); }}>Tạo API Key</Button>}
            </div>

            <Table dataSource={tokens} columns={columns} rowKey="id" loading={loading} pagination={false} size="small" />

            <Modal
                title="Tạo API Key Mới"
                open={modalOpen}
                onCancel={() => { setModalOpen(false); setGeneratedKey(null); }}
                onOk={generatedKey ? () => { setModalOpen(false); setGeneratedKey(null); } : form.submit}
                okText={generatedKey ? "Đóng" : "Tạo Key"}
                cancelButtonProps={{ style: { display: generatedKey ? 'none' : 'inline-block' } }}
            >
                {generatedKey ? (
                    <Alert
                        type="success"
                        message="API Key đã được tạo thành công!"
                        description={
                            <div>
                                <p style={{ marginBottom: 8 }}>Vui lòng copy và lưu trữ mã Key dưới đây ngay lập tức. <b>Mã này sẽ chỉ được hiển thị 1 lần duy nhất</b> để đảm bảo bảo mật.</p>
                                <div style={{ background: '#f6ffed', padding: '10px 15px', border: '1px solid #b7eb8f', borderRadius: 4, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Typography.Text copyable={{ text: generatedKey }} style={{ fontFamily: 'monospace', fontSize: 16, wordBreak: 'break-all' }}>
                                        {generatedKey}
                                    </Typography.Text>
                                </div>
                            </div>
                        }
                    />
                ) : (
                    <Form form={form} layout="vertical" onFinish={handleCreate} initialValues={{ permissions: ['orders:read'] }}>
                        <Form.Item name="name" label="Tên gợi nhớ (Tên Bot/Hệ thống)" rules={[{ required: true, message: 'Nhập tên' }]}>
                            <Input placeholder="VD: Agent Daily Report" />
                        </Form.Item>
                        <Form.Item name="permissions" label="Quyền truy cập" rules={[{ required: true, message: 'Chọn ít nhất 1 quyền' }]}>
                            <Checkbox.Group>
                                <Space direction="vertical">
                                    <Checkbox value="full_access"><b>Full Access</b> (Đọc toàn bộ dữ liệu Orders, Inventory, MRP, Customers)</Checkbox>
                                    <Checkbox value="orders:read">Đơn hàng</Checkbox>
                                    <Checkbox value="inventory:read">Tồn kho</Checkbox>
                                    <Checkbox value="mrp:read">Nhu cầu vật tư MRP</Checkbox>
                                    <Checkbox value="customers:read">Khách hàng (chứa thông tin liên hệ khách hàng)</Checkbox>
                                </Space>
                            </Checkbox.Group>
                        </Form.Item>
                    </Form>
                )}
            </Modal>
        </div>
    );
};


