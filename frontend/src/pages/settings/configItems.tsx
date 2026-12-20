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
const { Title, Text, Paragraph } = Typography;

// =========================================================================
// HELPER COMPONENTS
// =========================================================================
export const LinkConfigItem = ({ label, configKey, placeholder }: { label: string, configKey: string, placeholder: string }) => {
    const [val, setVal] = useState('');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get(`/system/config/${configKey}`).then(res => {
            if (res.data && res.data.value) setVal(res.data.value);
        });
    }, [configKey]);

    const handleSave = async () => {
        setLoading(true);
        try {
            await api.post(`/system/config`, {
                key: configKey,
                value: val,
                description: label
            });
            message.success('Đã lưu');
        } catch (e) { message.error('Lỗi lưu'); }
        setLoading(false);
    };

    return (
        <Form.Item label={label} style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', gap: 8 }}>
                <Input value={val} onChange={e => setVal(e.target.value)} placeholder={placeholder} />
                <Button type="primary" icon={<SaveOutlined />} loading={loading} onClick={handleSave}>Lưu</Button>
            </div>
        </Form.Item>
    );
};

export const NumberConfigItem = ({ label, configKey, defaultValue, unit = 'VNĐ' }: { label: string, configKey: string, defaultValue: number, unit?: string }) => {
    const [val, setVal] = useState<number>(defaultValue);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get(`/system/config/${configKey}`).then(res => {
            if (res.data && res.data.value) setVal(Number(res.data.value));
        });
    }, [configKey]);

    const handleSave = async () => {
        setLoading(true);
        try {
            await api.post(`/system/config`, {
                key: configKey,
                value: String(val),
                description: label
            });
            message.success('Đã lưu');
        } catch (e) { message.error('Lỗi lưu'); }
        setLoading(false);
    };

    return (
        <Form.Item label={label} style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <InputNumber
                    style={{ width: 220 }}
                    value={val}
                    onChange={(v) => setVal(v || defaultValue)}
                    formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                    parser={(v) => Number(v?.replace(/,/g, '') || defaultValue)}
                    min={0}
                />
                <span style={{ color: '#888' }}>{unit}</span>
                <Button type="primary" icon={<SaveOutlined />} loading={loading} onClick={handleSave}>Lưu</Button>
            </div>
        </Form.Item>
    );
};

export const BooleanConfigItem = ({
    label,
    configKey,
    defaultValue = false,
    helpText,
}: {
    label: string;
    configKey: string;
    defaultValue?: boolean;
    helpText?: string;
}) => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [val, setVal] = useState<boolean>(defaultValue);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get(`/system/config/${configKey}`)
            .then((res) => {
                if (res.data && res.data.value !== null && res.data.value !== undefined) {
                    setVal(res.data.value === 'true');
                }
            })
            .catch(() => {
                setVal(defaultValue);
            });
    }, [configKey, defaultValue]);

    const handleChange = async (checked: boolean) => {
        const previous = val;
        setVal(checked);
        setLoading(true);
        try {
            await api.post(`/system/config`, {
                key: configKey,
                value: checked ? 'true' : 'false',
                description: label,
            });
            message.success('Đã lưu');
        } catch (e) {
            setVal(previous);
            message.error('Lỗi lưu');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Form.Item label={label} extra={helpText} style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Switch checked={val} loading={loading} disabled={!canUpdateSystem} onChange={handleChange} />
                <span style={{ color: '#666', fontSize: 13 }}>
                    {val ? 'Đang bật (cho phép tồn âm)' : 'Đang tắt (chặn xuất vượt tồn)'}
                </span>
            </div>
        </Form.Item>
    );
};

export const SwitchConfigItem = ({
    label,
    description,
    configKey,
    defaultValue = true,
}: {
    label: string;
    description?: string;
    configKey: string;
    defaultValue?: boolean;
}) => {
    const [checked, setChecked] = useState<boolean>(defaultValue);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get(`/system/config/${configKey}`)
            .then(res => {
                const raw = res.data?.value;
                if (raw === null || raw === undefined || String(raw).trim() === '') {
                    setChecked(defaultValue);
                    return;
                }
                const normalized = String(raw).trim().toLowerCase();
                if (normalized === 'false' || normalized === '0') {
                    setChecked(false);
                } else if (normalized === 'true' || normalized === '1') {
                    setChecked(true);
                } else {
                    setChecked(defaultValue);
                }
            })
            .catch(() => {
                setChecked(defaultValue);
            });
    }, [configKey, defaultValue]);

    const handleChange = async (next: boolean) => {
        const prev = checked;
        setChecked(next);
        setLoading(true);
        try {
            await api.post(`/system/config`, {
                key: configKey,
                value: next ? 'true' : 'false',
                description: label,
            });
            message.success('Đã lưu');
        } catch (e) {
            setChecked(prev);
            message.error('Lỗi lưu');
        }
        setLoading(false);
    };

    return (
        <Form.Item label={label} extra={description} style={{ marginBottom: 0 }}>
            <Switch
                checked={checked}
                loading={loading}
                onChange={handleChange}
                checkedChildren="Bật"
                unCheckedChildren="Tắt"
            />
        </Form.Item>
    );
};

export const PurchaseVatBasisConfigCard: React.FC = () => {
    const [basis, setBasis] = useState<'POST_VAT' | 'PRE_VAT'>('POST_VAT');
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get(`/system/config/PURCHASE_VAT_BASIS`)
            .then(res => {
                const raw = String(res?.data?.value ?? '').trim().toUpperCase();
                setBasis(raw === 'PRE_VAT' ? 'PRE_VAT' : 'POST_VAT');
            })
            .catch(() => setBasis('POST_VAT'));
    }, []);

    const handleSave = async () => {
        setLoading(true);
        try {
            await api.post(`/system/config`, {
                key: 'PURCHASE_VAT_BASIS',
                value: basis,
                description: 'Cơ sở tính tổng PO và công nợ NCC (trước/sau VAT)',
            });
            message.success('Đã lưu cơ sở tính VAT mua hàng');
        } catch (e) {
            message.error('Lỗi lưu cấu hình cơ sở tính VAT mua hàng');
        }
        setLoading(false);
    };

    return (
        <Card title="Tổng PO & Công Nợ Nhà Cung Cấp (Trước / Sau VAT)" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
            <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 12 }}
                message="Lưu ý: Mỗi PO và phiếu trả NCC chốt cơ sở VAT tại lúc tạo; đổi cài đặt chỉ áp dụng cho chứng từ tạo sau đó."
                description="Chứng từ tạo trước khi có cơ chế chốt (chưa lưu cơ sở VAT) sẽ dùng cài đặt hiện tại ở lần tính lại kế tiếp (nhập kho, sửa PO, trả hàng) và được chốt từ lần đó."
            />
            <Form.Item label="Cơ sở tính tổng PO, ghi nhận công nợ khi nhập và hoàn trả NCC" style={{ marginBottom: 12 }}>
                <Radio.Group value={basis} onChange={e => setBasis(e.target.value)}>
                    <Space direction="vertical">
                        <Radio value="POST_VAT">
                            <b>Sau VAT (Mặc định)</b> — Tổng PO, công nợ NCC khi nhập kho và giảm nợ trả hàng đều tính gồm VAT
                        </Radio>
                        <Radio value="PRE_VAT">
                            <b>Trước VAT</b> — Tổng PO, công nợ NCC khi nhập kho và giảm nợ trả hàng chỉ tính trên giá chưa VAT
                        </Radio>
                    </Space>
                </Radio.Group>
            </Form.Item>
            <Button type="primary" icon={<SaveOutlined />} loading={loading} onClick={handleSave}>
                Lưu cấu hình VAT mua hàng
            </Button>
        </Card>
    );
};


