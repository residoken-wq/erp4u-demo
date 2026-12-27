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
// TAB 1: THÔNG TIN DOANH NGHIỆP & NGÂN HÀNG
// =========================================================================
export const CompanyConfigTab: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [form] = Form.useForm();
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [bankValues, setBankValues] = useState<{ bank: string, account: string, holder: string }>({
        bank: '',
        account: '',
        holder: ''
    });

    const fetchCompanyInfo = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/company/internal`);
            form.setFieldsValue(res.data);
            if (res.data) {
                setBankValues({
                    bank: res.data.COMPANY_BANK_NAME || '',
                    account: res.data.COMPANY_BANK_ACCOUNT || '',
                    holder: res.data.COMPANY_BANK_HOLDER || ''
                });
            }
        } catch (e) {
            message.error('Lỗi khi tải thông tin doanh nghiệp');
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchCompanyInfo();
    }, []);

    const onFinish = async (values: any) => {
        if (!canUpdateSystem) return;
        setSaving(true);
        try {
            await api.post(`/system/company`, values);
            message.success('Đã lưu thông tin doanh nghiệp thành công!');
            setBankValues({
                bank: values.COMPANY_BANK_NAME || '',
                account: values.COMPANY_BANK_ACCOUNT || '',
                holder: values.COMPANY_BANK_HOLDER || ''
            });
        } catch (e) {
            message.error('Lỗi khi lưu thông tin');
        }
        setSaving(false);
    };

    const rawBankCode = getVietQRBankCode(bankValues.bank);
    const qrTestUrl = bankValues.account 
        ? buildVietQRImageSrc(rawBankCode, bankValues.account, { amount: 100000, addInfo: 'TEST PAYMENT' })
        : null;

    if (loading) return <div style={{ textAlign: 'center', padding: 50 }}><Spin size="large" tip="Đang tải dữ liệu..." /></div>;

    return (
        <div>
            <div style={{ marginBottom: 20 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#1a1a1a' }}>Hồ Sơ Doanh Nghiệp & Tài Khoản Ngân Hàng</h3>
                <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
                    Thông tin này sẽ tự động xuất hiện trên tất cả các Báo giá, Xác nhận đơn hàng, Hợp đồng kinh tế và Mã VietQR thanh toán.
                </p>
            </div>

            <Form form={form} layout="vertical" onFinish={onFinish}>
                <Row gutter={24}>
                    <Col xs={24} lg={15}>
                        <Card title="Thông Tin Pháp Nhân Bên Bán" size="small" bordered style={{ marginBottom: 20, borderRadius: 8 }}>
                            <Row gutter={16}>
                                <Col span={24}>
                                    <Form.Item name="COMPANY_NAME" label="Tên Doanh Nghiệp (In trên hóa đơn & báo giá)" rules={[{ required: true, message: 'Nhập tên doanh nghiệp' }]}>
                                        <Input placeholder="VD: CÔNG TY TNHH SẢN XUẤT MẪU" />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_TAX_CODE" label="Mã Số Thuế (MST)">
                                        <Input placeholder="VD: 0123456789" />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_REPRESENTATIVE" label="Người Đại Diện Pháp Luật">
                                        <Input placeholder="VD: Nguyễn Văn A" />
                                    </Form.Item>
                                </Col>
                                <Col span={24}>
                                    <Form.Item name="COMPANY_ADDRESS" label="Địa Chỉ Trụ Sở Chính">
                                        <Input.TextArea rows={2} placeholder="VD: Số 123 Đường Demo, Phường Demo, Quận 1, TP. Hồ Chí Minh" />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_PHONE" label="Hotline / Số Điện Thoại">
                                        <Input placeholder="VD: 1900-0000 - 0900000001" />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_EMAIL" label="Email Liên Hệ / Nhận Đơn">
                                        <Input placeholder="VD: contact@example.com" />
                                    </Form.Item>
                                </Col>
                                <Col span={24}>
                                    <Form.Item name="COMPANY_WEBSITE" label="Website Doanh Nghiệp">
                                        <Input placeholder="VD: https://example.com" />
                                    </Form.Item>
                                </Col>
                            </Row>
                        </Card>

                        <Card title="Tài Khoản Ngân Hàng Nhận Chuyển Khoản (VietQR)" size="small" bordered style={{ marginBottom: 20, borderRadius: 8 }}>
                            <Row gutter={16}>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_BANK_NAME" label="Tên Ngân Hàng (Kèm Chi nhánh)">
                                        <Input 
                                            placeholder="VD: ACB - TP.HCM hoặc Vietcombank" 
                                            onChange={(e) => setBankValues(prev => ({ ...prev, bank: e.target.value }))}
                                        />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="COMPANY_BANK_ACCOUNT" label="Số Tài Khoản">
                                        <Input 
                                            placeholder="VD: 1234567890" 
                                            onChange={(e) => setBankValues(prev => ({ ...prev, account: e.target.value }))}
                                        />
                                    </Form.Item>
                                </Col>
                                <Col span={24}>
                                    <Form.Item name="COMPANY_BANK_HOLDER" label="Tên Chủ Tài Khoản (In hoa không dấu)">
                                        <Input 
                                            placeholder="VD: CONIX ERP4U J.S.C" 
                                            onChange={(e) => setBankValues(prev => ({ ...prev, holder: e.target.value }))}
                                        />
                                    </Form.Item>
                                </Col>
                            </Row>
                        </Card>

                        <Button type="primary" htmlType="submit" disabled={!canUpdateSystem} icon={<SaveOutlined />} size="large" loading={saving} style={{ width: 220, borderRadius: 8 }}>
                            Lưu Thông Tin
                        </Button>
                    </Col>

                    <Col xs={24} lg={9}>
                        <Card 
                            title={<span><QrcodeOutlined /> Live Preview Mã Thanh Toán VietQR</span>} 
                            size="small" 
                            bordered 
                            style={{ borderRadius: 8, background: '#fcfdff', borderColor: '#d6e4ff' }}
                        >
                            <Alert
                                type="info"
                                showIcon
                                message="Tự Động Sinh Mã VietQR Chuẩn Napas247"
                                description="Khi khách hàng truy cập Portal Báo Giá hoặc in Đơn hàng, mã QR sẽ tự động điền số tiền cọc/thanh toán và mã đơn hàng vào nội dung chuyển khoản."
                                style={{ marginBottom: 16 }}
                            />

                            <div style={{ textAlign: 'center', padding: '16px 0' }}>
                                {bankValues.account ? (
                                    <div>
                                        {qrTestUrl ? (
                                            <img
                                                src={qrTestUrl}
                                                alt="VietQR Preview"
                                                style={{ width: 200, height: 200, objectFit: 'contain', borderRadius: 8, border: '1px solid #eee', background: '#fff', padding: 6 }}
                                            />
                                        ) : (
                                            <Alert
                                                type="warning"
                                                showIcon
                                                style={{ textAlign: 'left' }}
                                                message={rawBankCode ? 'Số tài khoản không hợp lệ để tạo QR (chỉ gồm chữ và số, tối đa 19 ký tự)' : VIETQR_UNSUPPORTED_NOTE}
                                                description={rawBankCode ? undefined : 'Không nhận ra ngân hàng từ tên đã nhập. Hãy nhập tên hoặc mã ngân hàng (ví dụ: Vietcombank, BIDV, Sacombank).'}
                                            />
                                        )}
                                        <div style={{ marginTop: 12, fontSize: 12, color: '#666', lineHeight: 1.6 }}>
                                            <div><b>Ngân hàng:</b> {bankValues.bank || '-'}</div>
                                            <div><b>Số TK:</b> <span style={{ color: '#0050b3', fontWeight: 700 }}>{bankValues.account || '-'}</span></div>
                                            <div><b>Chủ TK:</b> {bankValues.holder || '-'}</div>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ color: '#999', padding: 30 }}>Chưa có thông tin tài khoản ngân hàng</div>
                                )}
                            </div>
                        </Card>
                    </Col>
                </Row>
            </Form>
        </div>
    );
};


