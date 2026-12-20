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
import { DeliveryNoticeTemplatesTab } from './DeliveryNoticeTemplatesTab';
import { LinkConfigItem, NumberConfigItem, BooleanConfigItem, SwitchConfigItem, PurchaseVatBasisConfigCard } from './configItems';
const { Title, Text, Paragraph } = Typography;

// =========================================================================
// TAB 4: ĐIỀU KHOẢN & GHI CHÚ (TERMS & NOTES)
// =========================================================================
export const TermsAndNotesTab: React.FC = () => {
    return (
        <div>
            <div style={{ marginBottom: 16 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>Quản Lý Điều Khoản & Ghi Chú Mặc Định</h3>
                <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
                    Cấu hình các mẫu điều khoản thanh toán, giao hàng và ghi chú mặc định khi tạo mới Báo Giá hoặc Đơn Hàng.
                </p>
            </div>

            <Tabs 
                defaultActiveKey="quote_terms"
                type="card"
                items={[
                    {
                        key: 'quote_terms',
                        label: 'Điều Khoản Báo Giá (Quotes)',
                        children: <QuoteTermsSubTab />
                    },
                    {
                        key: 'order_terms',
                        label: 'Điều Khoản Đơn Hàng (Orders)',
                        children: <OrderTermsSubTab />
                    },
                    {
                        key: 'delivery_notice_terms',
                        label: 'Mẫu Thông Báo Giao Hàng',
                        children: <DeliveryNoticeTemplatesTab />
                    }
                ]}
            />
        </div>
    );
};

export const QuoteTermsSubTab: React.FC = () => {
    const [termsList, setTermsList] = useState<{id: string, name: string, content: string, isDefault: boolean}[]>([]);
    const [defaultNote, setDefaultNote] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    
    const [modalOpen, setModalOpen] = useState(false);
    const [editingTerm, setEditingTerm] = useState<any>(null);
    const [form] = Form.useForm();

    useEffect(() => {
        setLoading(true);
        Promise.all([
            api.get(`/system/config/QUOTE_TERMS_LIST`).catch(() => ({ data: null })),
            api.get(`/system/config/QUOTE_DEFAULT_TERMS`).catch(() => ({ data: null })),
            api.get(`/system/config/QUOTE_DEFAULT_NOTE`).catch(() => ({ data: null })),
        ]).then(([listRes, termsRes, noteRes]) => {
            let list = [];
            if (listRes.data?.value) {
                try { list = JSON.parse(listRes.data.value); } catch(e) {}
            }
            if (list.length === 0 && termsRes.data?.value) {
                list = [{ id: 'default', name: 'Điều khoản mặc định', content: termsRes.data.value, isDefault: true }];
            }
            setTermsList(list);
            if (noteRes.data?.value) setDefaultNote(noteRes.data.value);
        }).finally(() => setLoading(false));
    }, []);

    const handleSaveConfig = async () => {
        setSaving(true);
        try {
            await Promise.all([
                api.post(`/system/config`, {
                    key: 'QUOTE_TERMS_LIST',
                    value: JSON.stringify(termsList),
                    description: 'Danh sách Điều khoản & Quy định cho Báo giá'
                }),
                api.post(`/system/config`, {
                    key: 'QUOTE_DEFAULT_NOTE',
                    value: defaultNote,
                    description: 'Ghi chú mặc định cho Báo giá'
                })
            ]);
            message.success('Đã lưu cấu hình Terms Báo giá!');
        } catch (e) {
            message.error('Lỗi khi lưu');
        }
        setSaving(false);
    };

    const handleSaveTerm = (values: any) => {
        let newList = [...termsList];
        if (values.isDefault) {
            newList = newList.map(t => ({ ...t, isDefault: false }));
        }
        if (editingTerm) {
            newList = newList.map(t => t.id === editingTerm.id ? { ...t, ...values } : t);
        } else {
            newList.push({ id: Date.now().toString(), ...values });
        }
        if (newList.length === 1) newList[0].isDefault = true;
        setTermsList(newList);
        setModalOpen(false);
    };

    const handleDeleteTerm = (id: string) => {
        setTermsList(termsList.filter(t => t.id !== id));
    };

    if (loading) return <Spin />;

    const columns = [
        { title: 'Tên Mẫu Điều Khoản', dataIndex: 'name', key: 'name', width: '30%', render: (t: string, r: any) => <b>{t} {r.isDefault && <Tag color="blue" style={{ marginLeft: 8 }}>Mặc định</Tag>}</b> },
        { title: 'Nội dung', dataIndex: 'content', key: 'content', render: (t: string) => <div style={{ whiteSpace: 'pre-line', fontSize: 13, maxHeight: 80, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</div> },
        {
            title: 'Hành động', key: 'action', width: 120, render: (_: any, r: any) => (
                <Space>
                    <Button icon={<EditOutlined />} size="small" onClick={() => { setEditingTerm(r); form.setFieldsValue(r); setModalOpen(true); }} />
                    <Popconfirm title="Xóa mẫu này?" onConfirm={() => handleDeleteTerm(r.id)}>
                        <Button icon={<DeleteOutlined />} danger size="small" />
                    </Popconfirm>
                </Space>
            )
        }
    ];

    return (
        <div style={{ paddingTop: 8 }}>
            <Card title="Ghi chú mặc định (Note)" bordered={false} size="small" style={{ marginBottom: 16, background: '#fafafa' }}>
                <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                    Nội dung này sẽ hiển thị trong phần "Ghi chú từ người bán" trên Portal và bản in Báo giá.
                </div>
                <Input.TextArea
                    rows={3}
                    value={defaultNote}
                    onChange={e => setDefaultNote(e.target.value)}
                    placeholder="VD: Báo giá có hiệu lực trong 7 ngày kể từ ngày gửi. Giá chưa bao gồm VAT và phí vận chuyển."
                    style={{ fontSize: 13 }}
                />
            </Card>

            <Card 
                title="Danh sách Điều khoản Báo Giá"
                bordered={false} 
                size="small" 
                style={{ marginBottom: 16, background: '#fafafa' }}
                extra={<Button type="primary" icon={<PlusOutlined />} size="small" onClick={() => { setEditingTerm(null); form.resetFields(); form.setFieldsValue({ isDefault: termsList.length === 0 }); setModalOpen(true); }}>Thêm Mẫu</Button>}
            >
                <Table dataSource={termsList} columns={columns} rowKey="id" pagination={false} size="small" />
            </Card>

            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSaveConfig} size="large">
                Lưu Cấu Hình Terms Báo Giá
            </Button>

            <Modal
                title={editingTerm ? "Chỉnh sửa Mẫu Điều Khoản" : "Thêm Mẫu Điều Khoản"}
                open={modalOpen}
                onCancel={() => setModalOpen(false)}
                onOk={form.submit}
                width={700}
                destroyOnClose
            >
                <Form form={form} layout="vertical" onFinish={handleSaveTerm}>
                    <Form.Item name="name" label="Tên Mẫu" rules={[{ required: true }]}>
                        <Input placeholder="VD: Điều khoản Standard" />
                    </Form.Item>
                    <Form.Item name="content" label="Nội dung Điều khoản & Quy định" rules={[{ required: true }]}>
                        <Input.TextArea rows={8} placeholder={`VD:\n1. Thời gian giao hàng: 15-20 ngày...\n2. Thanh toán: Đặt cọc 50%...`} />
                    </Form.Item>
                    <Form.Item name="isDefault" valuePropName="checked">
                        <Checkbox>Đặt làm Mẫu Mặc định</Checkbox>
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
};

export const OrderTermsSubTab: React.FC = () => {
    const [termsList, setTermsList] = useState<{id: string, name: string, content: string, isDefault: boolean}[]>([]);
    const [defaultNote, setDefaultNote] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    
    const [modalOpen, setModalOpen] = useState(false);
    const [editingTerm, setEditingTerm] = useState<any>(null);
    const [form] = Form.useForm();

    useEffect(() => {
        setLoading(true);
        Promise.all([
            api.get(`/system/config/ORDER_TERMS_LIST`).catch(() => ({ data: null })),
            api.get(`/system/config/ORDER_DEFAULT_TERMS`).catch(() => ({ data: null })),
            api.get(`/system/config/ORDER_DEFAULT_NOTE`).catch(() => ({ data: null })),
        ]).then(([listRes, termsRes, noteRes]) => {
            let list = [];
            if (listRes.data?.value) {
                try { list = JSON.parse(listRes.data.value); } catch(e) {}
            }
            if (list.length === 0 && termsRes.data?.value) {
                list = [{ id: 'default', name: 'Điều khoản mặc định', content: termsRes.data.value, isDefault: true }];
            }
            setTermsList(list);
            if (noteRes.data?.value) setDefaultNote(noteRes.data.value);
        }).finally(() => setLoading(false));
    }, []);

    const handleSaveConfig = async () => {
        setSaving(true);
        try {
            await Promise.all([
                api.post(`/system/config`, {
                    key: 'ORDER_TERMS_LIST',
                    value: JSON.stringify(termsList),
                    description: 'Danh sách Điều khoản & Quy định cho Đơn hàng'
                }),
                api.post(`/system/config`, {
                    key: 'ORDER_DEFAULT_NOTE',
                    value: defaultNote,
                    description: 'Ghi chú mặc định cho Đơn hàng'
                })
            ]);
            message.success('Đã lưu cấu hình Terms Đơn hàng!');
        } catch (e) {
            message.error('Lỗi khi lưu');
        }
        setSaving(false);
    };

    const handleSaveTerm = (values: any) => {
        let newList = [...termsList];
        if (values.isDefault) {
            newList = newList.map(t => ({ ...t, isDefault: false }));
        }
        if (editingTerm) {
            newList = newList.map(t => t.id === editingTerm.id ? { ...t, ...values } : t);
        } else {
            newList.push({ id: Date.now().toString(), ...values });
        }
        if (newList.length === 1) newList[0].isDefault = true;
        setTermsList(newList);
        setModalOpen(false);
    };

    const handleDeleteTerm = (id: string) => {
        setTermsList(termsList.filter(t => t.id !== id));
    };

    if (loading) return <Spin />;

    const columns = [
        { title: 'Tên Mẫu Điều Khoản', dataIndex: 'name', key: 'name', width: '30%', render: (t: string, r: any) => <b>{t} {r.isDefault && <Tag color="blue" style={{ marginLeft: 8 }}>Mặc định</Tag>}</b> },
        { title: 'Nội dung', dataIndex: 'content', key: 'content', render: (t: string) => <div style={{ whiteSpace: 'pre-line', fontSize: 13, maxHeight: 80, overflow: 'hidden', textOverflow: 'ellipsis' }}>{t}</div> },
        {
            title: 'Hành động', key: 'action', width: 120, render: (_: any, r: any) => (
                <Space>
                    <Button icon={<EditOutlined />} size="small" onClick={() => { setEditingTerm(r); form.setFieldsValue(r); setModalOpen(true); }} />
                    <Popconfirm title="Xóa mẫu này?" onConfirm={() => handleDeleteTerm(r.id)}>
                        <Button icon={<DeleteOutlined />} danger size="small" />
                    </Popconfirm>
                </Space>
            )
        }
    ];

    return (
        <div style={{ paddingTop: 8 }}>
            <Card title="Ghi chú mặc định Đơn Hàng" bordered={false} size="small" style={{ marginBottom: 16, background: '#fafafa' }}>
                <div style={{ marginBottom: 8, fontSize: 12, color: '#888' }}>
                    Nội dung này sẽ hiển thị trong phần "Ghi chú từ người bán" trên bản in Xác nhận Đơn hàng.
                </div>
                <Input.TextArea
                    rows={3}
                    value={defaultNote}
                    onChange={e => setDefaultNote(e.target.value)}
                    placeholder="VD: Giá chưa bao gồm VAT. Giao hàng theo lịch trình thỏa thuận."
                    style={{ fontSize: 13 }}
                />
            </Card>

            <Card 
                title="Danh sách Điều khoản Đơn Hàng"
                bordered={false} 
                size="small" 
                style={{ marginBottom: 16, background: '#fafafa' }}
                extra={<Button type="primary" icon={<PlusOutlined />} size="small" onClick={() => { setEditingTerm(null); form.resetFields(); form.setFieldsValue({ isDefault: termsList.length === 0 }); setModalOpen(true); }}>Thêm Mẫu</Button>}
            >
                <Table dataSource={termsList} columns={columns} rowKey="id" pagination={false} size="small" />
            </Card>

            <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={handleSaveConfig} size="large">
                Lưu Cấu Hình Terms Đơn Hàng
            </Button>

            <Modal
                title={editingTerm ? "Chỉnh sửa Mẫu Điều Khoản" : "Thêm Mẫu Điều Khoản"}
                open={modalOpen}
                onCancel={() => setModalOpen(false)}
                onOk={form.submit}
                width={700}
                destroyOnClose
            >
                <Form form={form} layout="vertical" onFinish={handleSaveTerm}>
                    <Form.Item name="name" label="Tên Mẫu" rules={[{ required: true }]}>
                        <Input placeholder="VD: Điều khoản Đơn hàng Tiêu chuẩn" />
                    </Form.Item>
                    <Form.Item name="content" label="Nội dung Điều khoản & Quy định" rules={[{ required: true }]}>
                        <Input.TextArea rows={8} placeholder={`VD:\n1. Thời gian giao hàng: 15-20 ngày...\n2. Thanh toán: Đặt cọc 50%...`} />
                    </Form.Item>
                    <Form.Item name="isDefault" valuePropName="checked">
                        <Checkbox>Đặt làm Mẫu Mặc định</Checkbox>
                    </Form.Item>
                </Form>
            </Modal>
        </div>
    );
};


