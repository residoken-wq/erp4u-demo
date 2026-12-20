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

export const EasyInvoiceConfigTab: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);

    const fetchConfig = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/easyinvoice`);
            form.setFieldsValue(res.data);
        } catch (error) {
            message.error('Không thể tải cấu hình EasyInvoice');
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchConfig();
    }, []);

    const onFinish = async (values: any) => {
        if (!canUpdateSystem) return;
        setSubmitting(true);
        try {
            await api.post(`/system/easyinvoice`, values);
            message.success('Đã lưu cấu hình EasyInvoice thành công!');
        } catch (error) {
            message.error('Lỗi khi lưu cấu hình');
        }
        setSubmitting(false);
    };

    return (
        <Card bordered={false} size="small" style={{ background: '#fafafa', paddingTop: 8 }}>
            <Alert message="Cấu hình hệ thống xuất hóa đơn điện tử EasyInvoice. URL test: http://api.softdreams.vn/ - URL production: https://api.easyinvoice.vn/" type="info" showIcon style={{ marginBottom: 20 }} />
            {loading ? <Spin /> : (
                <Form form={form} layout="vertical" onFinish={onFinish}>
                    <Row gutter={24}>
                        <Col span={24}>
                            <Form.Item name="EASYINVOICE_URL" label="EasyInvoice API URL" rules={[{ required: true }]}>
                                <Input placeholder="https://api.easyinvoice.vn/" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={24}>
                        <Col span={8}>
                            <Form.Item name="EASYINVOICE_USERNAME" label="Username (Tên đăng nhập API)" rules={[{ required: true }]}>
                                <Input placeholder="API" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="EASYINVOICE_PASSWORD" label="Password (Mật khẩu API)" rules={[{ required: true }]}>
                                <Input.Password placeholder="Nhập mật khẩu" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="EASYINVOICE_TAX_CODE" label="Tax Code (Mã số thuế doanh nghiệp)" rules={[{ required: true }]}>
                                <Input placeholder="031..." />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={24}>
                        <Col span={8}>
                            <Form.Item name="EASYINVOICE_PATTERN" label="Mẫu Hóa Đơn (Pattern) mặc định">
                                <Input placeholder="Ví dụ: 1" />
                            </Form.Item>
                        </Col>
                        <Col span={8}>
                            <Form.Item name="EASYINVOICE_SERIAL" label="Ký Hiệu Hóa Đơn (Serial) mặc định">
                                <Input placeholder="Ví dụ: 1C26TAA" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Divider orientation="left">Cấu Hình Gửi Email Hóa Đơn</Divider>
                    <Row gutter={24}>
                        <Col span={12}>
                            <Form.Item name="EASYINVOICE_EMAIL_FROM" label="Email Người Gửi (From)">
                                <Input placeholder="Ví dụ: ketoan@example.com" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="EASYINVOICE_EMAIL_CC" label="Danh sách CC (Cách nhau dấu phẩy)">
                                <Input placeholder="Ví dụ: admin@example.com,ketoan2@example.com" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Space size="middle">
                        <Button type="primary" icon={<SaveOutlined />} onClick={form.submit} disabled={!canUpdateSystem} loading={submitting} size="large">Lưu Cấu Hình</Button>
                    </Space>
                </Form>
            )}
        </Card>
    );
};


