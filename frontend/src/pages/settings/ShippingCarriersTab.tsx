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

export const ShippingWebhookFields: React.FC<{
    carrier: 'ghtk' | 'lalamove';
    configured: boolean;
    saving: boolean;
}> = ({ carrier, configured, saving }) => {
    const form = Form.useFormInstance();
    const callbackUrl = `${window.location.origin}/api/shipping/webhook/${carrier}?token=<token>`;

    return (
        <>
            <Form.Item
                name="webhookToken"
                label="Token callback"
                preserve={false}
                extra={shippingWebhookTokenStatus(configured)}
                rules={[{
                    validator: (_, value) => {
                        const error = shippingWebhookTokenError(value);
                        return error ? Promise.reject(new Error(error)) : Promise.resolve();
                    },
                }]}
            >
                <Input.Password autoComplete="new-password" disabled={saving} placeholder="Để trống để giữ token hiện tại" />
            </Form.Item>
            <Space wrap style={{ marginBottom: 16 }}>
                <Button disabled={saving} onClick={() => form.setFieldValue('webhookToken', generateShippingWebhookToken())}>
                    Tạo ngẫu nhiên
                </Button>
                <Typography.Text>Lưu lại token trước khi bấm lưu cấu hình để dán vào URL callback trên cổng hãng.</Typography.Text>
            </Space>
            <Form.Item
                label="URL callback mẫu"
                extra="Thay <token> bằng token đã mã hóa URL trước khi dán vào cổng hãng."
            >
                <Input
                    readOnly
                    value={callbackUrl}
                    addonAfter={
                        <Button type="text" size="small" icon={<CopyOutlined />} onClick={async () => {
                            try {
                                await navigator.clipboard.writeText(callbackUrl);
                                message.success('Đã sao chép URL callback mẫu!');
                            } catch {
                                message.error('Không thể sao chép URL callback mẫu');
                            }
                        }}>
                            Sao chép URL mẫu
                        </Button>
                    }
                />
            </Form.Item>
        </>
    );
};

export const GhtkConfigTab: React.FC = () => {
    const canSaveConfig = usePermission('SYSTEM', 'update');
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<any>(null);
    const [currentConfig, setCurrentConfig] = useState<any>(null);

    const fetchConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get('/shipping/config');
            setCurrentConfig(res.data);
            form.setFieldsValue({
                GHTK_SANDBOX: res.data.isSandbox || false,
                GHTK_API_URL: res.data.apiUrl || '',
                GHTK_PARTNER_CODE: res.data.partnerCode || '',
                GHTK_DEFAULT_PICK_ADDRESS_ID: res.data.defaultPickAddressId || '',
                GHTK_DEFAULT_PICK_OPTION: res.data.defaultPickOption || 'cod',
            });
        } catch (e) {
            message.error('Không thể tải cấu hình GHTK');
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchConfig();
    }, []);

    const handleTest = async () => {
        if (!canSaveConfig) return;
        const values = form.getFieldsValue();
        setTesting(true);
        setTestResult(null);
        try {
            const res = await api.post('/shipping/test-connection', {
                token: values.GHTK_TOKEN || undefined,
                isSandbox: values.GHTK_SANDBOX,
                apiUrl: values.GHTK_API_URL || undefined,
                partnerCode: values.GHTK_PARTNER_CODE || undefined,
            });
            setTestResult(res.data);
            if (res.data.success) {
                message.success('Kết nối GHTK thành công!');
            } else {
                message.error(res.data.message || 'Kết nối GHTK thất bại');
            }
        } catch (e: any) {
            setTestResult({ success: false, message: e.response?.data?.message || e.message });
            message.error('Lỗi khi kiểm tra kết nối GHTK');
        } finally {
            setTesting(false);
        }
    };

    const handleSubmit = async (values: any) => {
        if (!canSaveConfig || submitting) return;
        setSubmitting(true);
        try {
            const payload: any = {
                ...shippingWebhookTokenPayload(values.webhookToken),
                isSandbox: values.GHTK_SANDBOX,
                apiUrl: values.GHTK_API_URL,
                partnerCode: values.GHTK_PARTNER_CODE,
                defaultPickAddressId: values.GHTK_DEFAULT_PICK_ADDRESS_ID,
                defaultPickOption: values.GHTK_DEFAULT_PICK_OPTION,
            };
            if (values.GHTK_TOKEN && values.GHTK_TOKEN.trim()) {
                payload.token = values.GHTK_TOKEN.trim();
            }
            await api.post('/shipping/config', payload);
            form.setFieldValue('webhookToken', '');
            message.success('Đã lưu cấu hình GHTK thành công!');
            fetchConfig();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi lưu cấu hình GHTK');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Card title={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <CarOutlined style={{ color: '#008444' }} />
                    <span>Cấu hình Đối tác Vận chuyển Giao Hàng Tiết Kiệm (GHTK)</span>
                </div>
                {currentConfig && (
                    currentConfig.isConfigured ? (
                        <Tag color="green" icon={<CheckCircleOutlined />}>Đã kết nối API ({currentConfig.isSandbox ? 'Staging / Lab' : 'Production'})</Tag>
                    ) : (
                        <Tag color="warning" icon={<WarningOutlined />}>Chưa cấu hình Token (Chế độ Demo)</Tag>
                    )
                )}
            </div>
        }>
            <Alert
                message="Tích hợp Giao Hàng Tiết Kiệm (GHTK) cho phép xuất kho tự động sinh mã vận đơn, in phiếu giao A6, tra cước realtime và cập nhật trạng thái đơn hàng."
                type="info"
                showIcon
                style={{ marginBottom: 20 }}
            />

            {loading ? <Spin /> : (
                <Form form={form} layout="vertical" onFinish={handleSubmit}>
                    <Row gutter={16}>
                        <Col span={16}>
                            <Form.Item
                                name="GHTK_TOKEN"
                                label="API Token GHTK"
                                extra={currentConfig?.hasToken ? `Hiện tại đã có Token: ${currentConfig.maskedToken}. Để trống nếu không muốn đổi.` : "Lấy tại: Cổng Khách hàng GHTK > Thông tin shop / Tài khoản"}
                            >
                                <Input.Password placeholder="Nhập mã API Token bí mật từ GHTK..." />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="GHTK_SANDBOX" label="Môi trường kết nối">
                                <Radio.Group
                                    value={form.getFieldValue('GHTK_SANDBOX')}
                                    onChange={e => form.setFieldsValue({ GHTK_SANDBOX: e.target.value })}
                                >
                                    <Radio.Button value={false}>Thực tế (Prod)</Radio.Button>
                                    <Radio.Button value={true}>Thử nghiệm (Staging)</Radio.Button>
                                </Radio.Group>
                            </Form.Item>
                        </Col>
                    </Row>

                    <Row gutter={16}>
                        <Col span={6}>
                            <Form.Item name="GHTK_PARTNER_CODE" label="Partner Code / Client Source">
                                <Input placeholder="VD: S308157 hoặc ERP4U_ERP" />
                            </Form.Item>
                        </Col>
                        <Col span={6}>
                            <Form.Item name="GHTK_DEFAULT_PICK_ADDRESS_ID" label="Mã kho lấy hàng (pick_address_id)">
                                <Input placeholder="Mã kho (VD: 88256)" />
                            </Form.Item>
                        </Col>
                        <Col span={6}>
                            <Form.Item name="GHTK_DEFAULT_PICK_OPTION" label="Hình thức gửi mặc định" initialValue="cod">
                                <Radio.Group buttonStyle="solid" size="middle" style={{ width: '100%' }}>
                                    <Radio.Button value="cod">Shipper lấy</Radio.Button>
                                    <Radio.Button value="post">Gửi bưu cục</Radio.Button>
                                </Radio.Group>
                            </Form.Item>
                        </Col>
                        <Col span={6}>
                            <Form.Item name="GHTK_API_URL" label="Tùy chỉnh API URL (Tùy chọn)">
                                <Input placeholder="Tự động theo môi trường" />
                            </Form.Item>
                        </Col>
                    </Row>

                    {canSaveConfig && (
                        <ShippingWebhookFields
                            carrier="ghtk"
                            configured={currentConfig?.webhookTokenConfigured === true}
                            saving={submitting}
                        />
                    )}

                    {testResult && (
                        <Alert
                            type={testResult.success ? 'success' : 'error'}
                            showIcon
                            style={{ marginBottom: 20 }}
                            message={testResult.message}
                            description={testResult.pickAddresses?.length > 0 && (
                                <div style={{ marginTop: 4 }}>
                                    <b>Danh sách kho lấy hàng:</b>{' '}
                                    {testResult.pickAddresses.map((p: any) => `${p.pick_name || 'Kho'} - ${p.address}`).join(' | ')}
                                </div>
                            )}
                        />
                    )}

                    <Space size="middle">
                        {canSaveConfig && (
                            <Button type="primary" style={{ background: '#008444', borderColor: '#008444' }} icon={<SaveOutlined />} onClick={form.submit} loading={submitting} size="large">
                                Lưu Cấu Hình
                            </Button>
                        )}
                        {canSaveConfig && <Button icon={<ThunderboltOutlined />} onClick={handleTest} loading={testing} size="large">
                            Kiểm Tra Kết Nối
                        </Button>}
                    </Space>
                </Form>
            )}
        </Card>
    );
};

export const LalamoveConfigTab: React.FC = () => {
    const canSaveConfig = usePermission('SYSTEM', 'update');
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [testing, setTesting] = useState(false);
    const [testResult, setTestResult] = useState<any>(null);
    const [currentConfig, setCurrentConfig] = useState<any>(null);

    const watchedApiKey = Form.useWatch('LALAMOVE_API_KEY', form);
    const watchedSandbox = Form.useWatch('LALAMOVE_SANDBOX', form);

    const effectiveKey = (watchedApiKey || '').trim() || currentConfig?.maskedApiKey || '';
    const isProdKey = effectiveKey.startsWith('pk_prod_') || effectiveKey.startsWith('pk_pro');
    const isTestKey = effectiveKey.startsWith('pk_test_') || effectiveKey.startsWith('pk_tes');
    const hasMismatch = (isProdKey && watchedSandbox === true) || (isTestKey && watchedSandbox === false);

    const fetchConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get('/shipping/lalamove/config');
            setCurrentConfig(res.data);
            form.setFieldsValue({
                LALAMOVE_SANDBOX: res.data.isSandbox !== undefined ? res.data.isSandbox : false,
                LALAMOVE_MARKET: res.data.market || 'VN',
                LALAMOVE_DEFAULT_SENDER_NAME: res.data.defaultSenderName || 'Kho ERP4U',
                LALAMOVE_DEFAULT_SENDER_PHONE: res.data.defaultSenderPhone || '+84901234567',
                LALAMOVE_DEFAULT_PICK_ADDRESS: res.data.defaultPickAddress || 'Kho ERP4U, Tân Thới Nhất, Quận 12, TP. Hồ Chí Minh',
                LALAMOVE_DEFAULT_PICK_LAT: res.data.defaultPickLat || 10.8230989,
                LALAMOVE_DEFAULT_PICK_LNG: res.data.defaultPickLng || 106.6296638,
            });
        } catch (e: any) {
            message.error('Không thể tải cấu hình Lalamove');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchConfig();
    }, []);

    const handleTest = async () => {
        if (!canSaveConfig) return;
        const values = form.getFieldsValue();
        setTesting(true);
        setTestResult(null);
        try {
            const isSandbox = values.LALAMOVE_SANDBOX;
            const res = await api.post('/shipping/lalamove/test-connection', {
                apiKey: values.LALAMOVE_API_KEY?.trim() || undefined,
                apiSecret: values.LALAMOVE_API_SECRET?.trim() || undefined,
                isSandbox,
                apiUrl: isSandbox ? 'https://rest.sandbox.lalamove.com' : 'https://rest.lalamove.com',
                market: values.LALAMOVE_MARKET || 'VN',
            });
            setTestResult(res.data);
            if (res.data.success) {
                message.success('Kết nối Lalamove thành công!');
            } else {
                message.error(res.data.message || 'Kết nối Lalamove thất bại');
            }
        } catch (e: any) {
            setTestResult({ success: false, message: e.response?.data?.message || e.message });
            message.error('Lỗi khi kiểm tra kết nối Lalamove');
        } finally {
            setTesting(false);
        }
    };

    const handleSubmit = async (values: any) => {
        if (!canSaveConfig || submitting) return;
        setSubmitting(true);
        try {
            const isSandbox = values.LALAMOVE_SANDBOX;
            const payload: any = {
                ...shippingWebhookTokenPayload(values.webhookToken),
                isSandbox,
                apiUrl: isSandbox ? 'https://rest.sandbox.lalamove.com' : 'https://rest.lalamove.com',
                market: values.LALAMOVE_MARKET || 'VN',
                defaultSenderName: values.LALAMOVE_DEFAULT_SENDER_NAME,
                defaultSenderPhone: values.LALAMOVE_DEFAULT_SENDER_PHONE,
                defaultPickAddress: values.LALAMOVE_DEFAULT_PICK_ADDRESS,
                defaultPickLat: values.LALAMOVE_DEFAULT_PICK_LAT,
                defaultPickLng: values.LALAMOVE_DEFAULT_PICK_LNG,
            };
            if (values.LALAMOVE_API_KEY && values.LALAMOVE_API_KEY.trim()) {
                payload.apiKey = values.LALAMOVE_API_KEY.trim();
            }
            if (values.LALAMOVE_API_SECRET && values.LALAMOVE_API_SECRET.trim()) {
                payload.apiSecret = values.LALAMOVE_API_SECRET.trim();
            }
            await api.post('/shipping/lalamove/config', payload);
            form.setFieldValue('webhookToken', '');
            message.success('Đã lưu cấu hình Lalamove thành công!');
            fetchConfig();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi lưu cấu hình Lalamove');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Card title={
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontWeight: 700, color: '#eb6100' }}>Cấu hình Đối tác Vận chuyển Lalamove API (v3)</span>
                </div>
                {currentConfig && (
                    currentConfig.isConfigured ? (
                        <Tag color="green" icon={<CheckCircleOutlined />}>Đã cấu hình ({currentConfig.isSandbox ? 'Sandbox Test' : 'Production Live'})</Tag>
                    ) : (
                        <Tag color="warning" icon={<WarningOutlined />}>Chưa cấu hình Key / Secret (Chế độ Demo)</Tag>
                    )
                )}
            </div>
        }>
            <Alert
                message="Tích hợp Lalamove API v3 cho phép xuất kho tự động đặt xe giao hỏa tốc (Xe máy, Bán tải Van, Xe tải 1 - 2 tấn), xem vị trí GPS tài xế thời gian thực, nghiệm thu giao hàng bằng ảnh chụp (POD) và phục vụ vận chuyển Chặng 1 ra Chành xe."
                type="info"
                showIcon
                style={{ marginBottom: 20 }}
            />

            {loading ? <Spin /> : (
                <Form 
                    form={form} 
                    layout="vertical" 
                    onFinish={handleSubmit}
                    onValuesChange={(changedValues) => {
                        if (changedValues.LALAMOVE_API_KEY) {
                            const val = (changedValues.LALAMOVE_API_KEY || '').trim();
                            if (val.startsWith('pk_prod_')) {
                                form.setFieldsValue({ LALAMOVE_SANDBOX: false });
                                message.info('Đã tự động chuyển sang môi trường "Thực tế (Production)" theo tiền tố API Key (pk_prod_...)');
                            } else if (val.startsWith('pk_test_')) {
                                form.setFieldsValue({ LALAMOVE_SANDBOX: true });
                                message.info('Đã tự động chuyển sang môi trường "Thử nghiệm (Sandbox)" theo tiền tố API Key (pk_test_...)');
                            }
                        }
                    }}
                >
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item
                                name="LALAMOVE_API_KEY"
                                label="Lalamove API Key"
                                extra={currentConfig?.hasApiKey ? `Đã lưu: ${currentConfig.maskedApiKey}. Để trống nếu không muốn đổi.` : "Lấy tại Lalamove Partner Portal > Developers"}
                            >
                                <Input placeholder="Nhập API Key..." />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item
                                name="LALAMOVE_API_SECRET"
                                label="Lalamove API Secret"
                                extra={currentConfig?.hasApiSecret ? `Đã lưu: ${currentConfig.maskedApiSecret}. Để trống nếu không đổi.` : "Dùng để sinh chữ ký HMAC-SHA256"}
                            >
                                <Input.Password placeholder="Nhập API Secret..." />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Row gutter={16}>
                        <Col span={8}>
                            <Form.Item name="LALAMOVE_SANDBOX" label="Môi trường kết nối">
                                <Radio.Group buttonStyle="solid">
                                    <Radio.Button value={true}>Thử nghiệm (Sandbox)</Radio.Button>
                                    <Radio.Button value={false}>Thực tế (Production)</Radio.Button>
                                </Radio.Group>
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="LALAMOVE_MARKET" label="Thị trường (Market)">
                                <Input placeholder="Mặc định: VN" />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Divider orientation="left" style={{ margin: '12px 0 20px 0' }}>
                        <span style={{ fontSize: 13, color: '#666' }}>Điểm Bốc Hàng Mặc Định (Kho ERP4U)</span>
                    </Divider>

                    <Row gutter={16}>
                        <Col span={8}>
                            <Form.Item name="LALAMOVE_DEFAULT_SENDER_NAME" label="Tên người gửi / Thủ kho">
                                <Input placeholder="VD: Kho ERP4U" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="LALAMOVE_DEFAULT_SENDER_PHONE" label="Số điện thoại kho (Định dạng E.164)">
                                <Input placeholder="VD: +84900000001" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="LALAMOVE_DEFAULT_PICK_ADDRESS" label="Địa chỉ xuất hàng">
                                <Input placeholder="Địa chỉ kho ERP4U" />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item 
                                name="LALAMOVE_DEFAULT_PICK_LAT" 
                                label="Vĩ độ kho (Latitude)" 
                                extra="Bắt buộc để định vị điểm lấy hàng trên bản đồ GPS"
                            >
                                <InputNumber style={{ width: '100%' }} step={0.000001} placeholder="VD: 10.8230989" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item 
                                name="LALAMOVE_DEFAULT_PICK_LNG" 
                                label="Kinh độ kho (Longitude)"
                                extra="Bắt buộc để định vị điểm lấy hàng trên bản đồ GPS"
                            >
                                <InputNumber style={{ width: '100%' }} step={0.000001} placeholder="VD: 106.6296638" />
                            </Form.Item>
                        </Col>
                    </Row>

                    {hasMismatch && (
                        <Alert
                            type="warning"
                            showIcon
                            style={{ marginBottom: 16 }}
                            message="Cảnh báo: Không khớp Môi trường với API Key!"
                            description={
                                watchedSandbox ? (
                                    <div>
                                        Khóa API của bạn bắt đầu bằng <b>pk_prod_</b> thuộc môi trường <b>Thực tế (Production)</b>, nhưng bạn đang chọn <b>Thử nghiệm (Sandbox)</b>.<br />
                                        Hệ thống Lalamove Sandbox sẽ trả về <b>lỗi 401 Unauthorized</b> do không tìm thấy khóa Production trên Sandbox.<br />
                                        <b>Cách xử lý:</b> Vui lòng bấm chọn ô <b>"Thực tế (Production)"</b> bên trên, sau đó bấm <b>"Lưu Cấu Hình Lalamove"</b> và bấm lại <b>"Kiểm Tra Kết Nối"</b>.
                                    </div>
                                ) : (
                                    <div>
                                        Khóa API của bạn bắt đầu bằng <b>pk_test_</b> thuộc môi trường <b>Thử nghiệm (Sandbox)</b>, nhưng bạn đang chọn <b>Thực tế (Production)</b>.<br />
                                        <b>Cách xử lý:</b> Vui lòng bấm chọn ô <b>"Thử nghiệm (Sandbox)"</b> bên trên.
                                    </div>
                                )
                            }
                        />
                    )}

                    {canSaveConfig && (
                        <ShippingWebhookFields
                            carrier="lalamove"
                            configured={currentConfig?.webhookTokenConfigured === true}
                            saving={submitting}
                        />
                    )}

                    {testResult && (
                        <Alert
                            type={testResult.success ? 'success' : 'error'}
                            showIcon
                            style={{ marginBottom: 20 }}
                            message={testResult.message}
                            description={testResult.cities?.length > 0 && (
                                <div style={{ marginTop: 6 }}>
                                    <b>Khu vực hỗ trợ tại Việt Nam:</b>{' '}
                                    {testResult.cities.map((c: any) => `${c.name} (${c.locode})`).join(' • ')}
                                </div>
                            )}
                        />
                    )}

                    <Space size="middle">
                        {canSaveConfig && (
                            <Button type="primary" style={{ background: '#eb6100', borderColor: '#eb6100' }} icon={<SaveOutlined />} onClick={form.submit} loading={submitting} size="large">
                                Lưu Cấu Hình Lalamove
                            </Button>
                        )}
                        {canSaveConfig && <Button icon={<ThunderboltOutlined />} onClick={handleTest} loading={testing} size="large">
                            Kiểm Tra Kết Nối (HMAC SHA-256)
                        </Button>}
                    </Space>
                </Form>
            )}
        </Card>
    );
};

export const ShippingCarriersTab: React.FC = () => {
    return (
        <Tabs
            defaultActiveKey="ghtk"
            items={[
                {
                    key: 'ghtk',
                    label: (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <CarOutlined style={{ color: '#008444' }} />
                            <span>Giao Hàng Tiết Kiệm (GHTK)</span>
                        </div>
                    ),
                    children: <GhtkConfigTab />
                },
                {
                    key: 'lalamove',
                    label: (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <span>Lalamove API v3 (Hỏa Tốc & Xe Tải)</span>
                        </div>
                    ),
                    children: <LalamoveConfigTab />
                }
            ]}
        />
    );
};


