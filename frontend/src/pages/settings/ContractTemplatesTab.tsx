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
// TAB 3: MẪU HỢP ĐỒNG (CONTRACT TEMPLATES)
// =========================================================================
export const ContractTemplatesTab: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [templates, setTemplates] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [modalOpen, setModalOpen] = useState(false);
    const [editingTemplate, setEditingTemplate] = useState<any>(null);
    const [form] = Form.useForm();

    const [customPlaceholders, setCustomPlaceholders] = useState<{key: string, desc: string}[]>([]);
    const [placeholderModalOpen, setPlaceholderModalOpen] = useState(false);
    const [placeholderForm] = Form.useForm();

    const fetchPlaceholders = async () => {
        try {
            const res = await api.get(`/system/config/CONTRACT_CUSTOM_PLACEHOLDERS`);
            if (res.data && res.data.value) {
                const parsed = JSON.parse(res.data.value);
                setCustomPlaceholders(parsed);
                placeholderForm.setFieldsValue({ placeholders: parsed });
            }
        } catch (e) { }
    };

    const fetchTemplates = async () => {
        setLoading(true);
        try {
            const res = await api.get(`/system/templates`);
            setTemplates(res.data);
        } catch (e) { message.error('Lỗi tải danh sách mẫu'); }
        setLoading(false);
    };

    useEffect(() => { 
        fetchTemplates(); 
        fetchPlaceholders();
    }, []);

    const handleSavePlaceholders = async (values: any) => {
        try {
            await api.post(`/system/config`, {
                key: 'CONTRACT_CUSTOM_PLACEHOLDERS',
                value: JSON.stringify(values.placeholders || []),
                description: 'Danh sách Placeholder Hợp đồng tự tạo'
            });
            message.success('Đã lưu danh sách Placeholder');
            setPlaceholderModalOpen(false);
            fetchPlaceholders();
        } catch (e) {
            message.error('Lỗi khi lưu Placeholder');
        }
    };

    const handleSave = async (values: any) => {
        if (!canUpdateSystem) return;
        try {
            await api.post(`/system/templates`, { ...values, id: editingTemplate?.id });
            message.success('Đã lưu mẫu hợp đồng');
            setModalOpen(false);
            fetchTemplates();
        } catch (e) { message.error('Lỗi lưu mẫu'); }
    };

    const handleDelete = async (id: number) => {
        try {
            await api.delete(`/system/templates/${id}`);
            message.success('Đã xóa mẫu');
            fetchTemplates();
        } catch (e) { message.error('Lỗi xóa mẫu'); }
    };

    const columns = [
        { title: 'Tên Mẫu Hợp Đồng', dataIndex: 'name', key: 'name', width: '35%', render: (t: string) => <b>{t}</b> },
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
        <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                    <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Danh Sách Mẫu Hợp Đồng Kinh Tế</h3>
                    <p style={{ color: '#888', margin: 0, fontSize: 13 }}>Soạn thảo và quản lý các biểu mẫu Hợp đồng nguyên tắc, Hợp đồng gia công, Đơn hàng B2B.</p>
                </div>
                <Space>
                    <Button icon={<SettingOutlined />} onClick={() => setPlaceholderModalOpen(true)}>Cấu Hình Nhãn (Placeholders)</Button>
                    <Button disabled={!canUpdateSystem} type="primary" icon={<PlusOutlined />} onClick={() => { setEditingTemplate(null); form.resetFields(); setModalOpen(true); }}>Tạo Mẫu Mới</Button>
                </Space>
            </div>

            <Table dataSource={templates} columns={columns} rowKey="id" loading={loading} pagination={false} size="small" />

            <Modal
                title={editingTemplate ? "Chỉnh Sửa Mẫu Hợp Đồng" : "Tạo Mẫu Mới"}
                open={modalOpen && canUpdateSystem}
                onCancel={() => setModalOpen(false)}
                onOk={form.submit}
                width={1200}
                style={{ top: 20 }}
                maskClosable={false}
            >
                <Row gutter={24}>
                    <Col span={17}>
                        <Form form={form} layout="vertical" onFinish={handleSave}>
                            <Form.Item name="name" label={<span style={{fontWeight: 600}}>Tên mẫu hợp đồng</span>} rules={[{ required: true, message: 'Nhập tên mẫu' }]}>
                                <Input placeholder="VD: Hợp đồng nguyên tắc 2026" size="large" />
                            </Form.Item>
                            <Form.Item name="content" label={<span style={{fontWeight: 600}}>Nội dung hợp đồng (Trình soạn thảo HTML trực quan)</span>} rules={[{ required: true }]}>
                                <RichTextEditor uploadModule="SYSTEM" minHeight={500} />
                            </Form.Item>
                        </Form>
                    </Col>
                    <Col span={7}>
                        <div style={{ background: '#f5f5f5', padding: 16, borderRadius: 8, height: '100%' }}>
                            <div style={{ fontWeight: 600, marginBottom: 12, fontSize: 14 }}>Danh Sách Placeholder</div>
                            <p style={{ fontSize: 12, color: '#666', marginBottom: 16, lineHeight: 1.4 }}>
                                Click để copy biến và DÁN (<code>Ctrl+V</code>) vào vị trí cần thiết.
                            </p>
                            <div style={{ maxHeight: 520, overflowY: 'auto', paddingRight: 4 }}>
                                <Space size={[8, 12]} wrap direction="vertical" style={{ width: '100%' }}>
                                    <div style={{ fontWeight: 600, fontSize: 11, color: '#999', textTransform: 'uppercase' }}>Khách hàng & Đơn hàng</div>
                                    {[
                                        { key: 'customer_name', desc: 'Tên Khách hàng' },
                                        { key: 'customer_address', desc: 'Địa chỉ Khách hàng' },
                                        { key: 'customer_tax_code', desc: 'Mã số thuế Khách hàng' },
                                        { key: 'customer_legal_name', desc: 'Tên pháp nhân (Hóa đơn)' },
                                        { key: 'customer_legal_address', desc: 'Địa chỉ pháp lý' },
                                        { key: 'customer_legal_representative', desc: 'Người đại diện pháp luật' },
                                        { key: 'customer_einvoice_email', desc: 'Email nhận hóa đơn điện tử' },
                                        { key: 'order_code', desc: 'Mã Đơn hàng (Của PM)' },
                                        { key: 'contract_code', desc: 'Mã số Hợp đồng tự động' },
                                        { key: 'order_date', desc: 'Ngày tạo đơn' },
                                        { key: 'total_amount_text', desc: 'Tổng tiền bằng chữ' },
                                        { key: 'items_table', desc: 'Bảng chi tiết mặt hàng' }
                                    ].map(p => (
                                        <div key={p.key} style={{ display: 'flex', flexDirection: 'column' }}>
                                            <Tag color="blue" style={{ cursor: 'pointer', padding: '4px 8px', fontSize: 12, width: 'fit-content' }} onClick={() => {
                                                navigator.clipboard.writeText(`{{${p.key}}}`);
                                                message.success(`Đã copy: {{${p.key}}}`);
                                            }}>
                                                <Space size={4}><CopyOutlined style={{ opacity: 0.6 }} />{`{{${p.key}}}`}</Space>
                                            </Tag>
                                            <span style={{ fontSize: 11, color: '#888', marginTop: 2, marginLeft: 4 }}>{p.desc}</span>
                                        </div>
                                    ))}

                                    <Divider style={{ margin: '8px 0' }} orientation="left" plain><span style={{fontSize: 11, color: '#aaa'}}>Bên Bán</span></Divider>
                                    {[
                                        { key: 'seller_company_name', desc: 'Tên công ty' },
                                        { key: 'seller_address', desc: 'Địa chỉ' },
                                        { key: 'seller_phone', desc: 'Số điện thoại' },
                                        { key: 'seller_email', desc: 'Email' },
                                        { key: 'seller_website', desc: 'Website' },
                                        { key: 'seller_tax_code', desc: 'Mã số thuế' },
                                        { key: 'seller_representative', desc: 'Người đại diện' },
                                        { key: 'seller_bank_name', desc: 'Ngân hàng' },
                                        { key: 'seller_bank_account', desc: 'Số tài khoản' },
                                        { key: 'seller_bank_holder', desc: 'Chủ tài khoản' },
                                    ].map(p => (
                                        <div key={p.key} style={{ display: 'flex', flexDirection: 'column' }}>
                                            <Tag color="orange" style={{ cursor: 'pointer', padding: '4px 8px', fontSize: 12, width: 'fit-content' }} onClick={() => {
                                                navigator.clipboard.writeText(`{{${p.key}}}`);
                                                message.success(`Đã copy: {{${p.key}}}`);
                                            }}>
                                                <Space size={4}><CopyOutlined style={{ opacity: 0.6 }} />{`{{${p.key}}}`}</Space>
                                            </Tag>
                                            <span style={{ fontSize: 11, color: '#888', marginTop: 2, marginLeft: 4 }}>{p.desc}</span>
                                        </div>
                                    ))}
                                </Space>
                            </div>
                        </div>
                    </Col>
                </Row>
            </Modal>

            {/* Placeholder Config Modal */}
            <Modal
                title="Cấu Hình Danh Sách Nhãn (Placeholders)"
                open={placeholderModalOpen}
                onCancel={() => setPlaceholderModalOpen(false)}
                onOk={placeholderForm.submit}
                width={600}
                destroyOnClose
            >
                <Form form={placeholderForm} layout="vertical" onFinish={handleSavePlaceholders}>
                    <Form.List name="placeholders">
                        {(fields, { add, remove }) => (
                            <>
                                {fields.map(({ key, name, ...restField }) => (
                                    <Row key={key} gutter={8} align="middle" style={{ marginBottom: 8 }}>
                                        <Col flex="180px">
                                            <Form.Item
                                                {...restField}
                                                name={[name, 'key']}
                                                rules={[{ required: true, message: 'Nhập key' }]}
                                                style={{ marginBottom: 0 }}
                                            >
                                                <Input addonBefore="{{" addonAfter="}}" placeholder="chi_nhanh" />
                                            </Form.Item>
                                        </Col>
                                        <Col flex="auto">
                                            <Form.Item
                                                {...restField}
                                                name={[name, 'desc']}
                                                rules={[{ required: true, message: 'Nhập ghi chú' }]}
                                                style={{ marginBottom: 0 }}
                                            >
                                                <Input placeholder="Chi nhánh văn phòng" />
                                            </Form.Item>
                                        </Col>
                                        <Col>
                                            <MinusCircleOutlined onClick={() => remove(name)} style={{ color: '#ff4d4f', fontSize: 16 }} />
                                        </Col>
                                    </Row>
                                ))}
                                <Form.Item style={{ marginTop: 16 }}>
                                    <Button type="dashed" onClick={() => add()} block icon={<PlusOutlined />}>
                                        Thêm Placeholder tùy chỉnh
                                    </Button>
                                </Form.Item>
                            </>
                        )}
                    </Form.List>
                </Form>
            </Modal>
        </div>
    );
};


