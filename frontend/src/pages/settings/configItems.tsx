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
import {
    DEFAULT_PAYMENT_VOUCHER_CIRCULAR,
    PAYMENT_VOUCHER_CIRCULAR_OPTIONS,
    normalizePaymentVoucherCircular,
    type PaymentVoucherCircular,
} from '../../utils/paymentVoucherTemplate';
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

export const LeaveCarryoverConfigCard: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [enabled, setEnabled] = useState<boolean>(false);
    const [maxDays, setMaxDays] = useState<number>(5);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        Promise.all([
            api.get('/system/config/HR_LEAVE_CARRYOVER_ENABLED').catch(() => ({ data: null })),
            api.get('/system/config/HR_LEAVE_CARRYOVER_MAX_DAYS').catch(() => ({ data: null })),
        ]).then(([enRes, maxRes]) => {
            const isEnabled = String(enRes?.data?.value ?? '').trim().toLowerCase() === 'true';
            const parsedMax = Number(maxRes?.data?.value);
            setEnabled(isEnabled);
            if (Number.isFinite(parsedMax) && parsedMax > 0) {
                setMaxDays(parsedMax);
            }
        });
    }, []);

    const handleSave = async () => {
        if (!canUpdateSystem) return;
        const normalizedMax = enabled ? Math.max(0, Math.round(Number(maxDays || 0) * 10) / 10) : 0;
        setLoading(true);
        try {
            await Promise.all([
                api.post('/system/config', {
                    key: 'HR_LEAVE_CARRYOVER_ENABLED',
                    value: enabled ? 'true' : 'false',
                    description: 'Bật chuyển phép năm còn lại sang năm sau (hạn dùng 31/03)',
                }),
                api.post('/system/config', {
                    key: 'HR_LEAVE_CARRYOVER_MAX_DAYS',
                    value: String(normalizedMax),
                    description: 'Số ngày phép năm tối đa được chuyển sang năm sau',
                }),
            ]);
            message.success('Đã lưu cấu hình chuyển phép cuối năm');
        } catch {
            message.error('Lỗi lưu cấu hình chuyển phép cuối năm');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Card title="Phép Năm Còn Lại Cuối Năm" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
            <Form.Item label="Chính sách chuyển phép còn lại cuối năm" style={{ marginBottom: 12 }}>
                <Radio.Group
                    value={enabled ? 'CARRY' : 'NONE'}
                    onChange={(e) => setEnabled(e.target.value === 'CARRY')}
                    disabled={!canUpdateSystem}
                >
                    <Space direction="vertical">
                        <Radio value="NONE">
                            <b>Không chuyển (Mặc định)</b> — Phép năm không tự động chuyển sang năm sau
                        </Radio>
                        <Radio value="CARRY">
                            <b>Chuyển tối đa N ngày, dùng đến hết 31/03</b> — Ngày nghỉ từ 01/01 đến 31/03 trừ phép chuyển trước; sau 31/03 phần chưa dùng hết hiệu lực
                        </Radio>
                    </Space>
                </Radio.Group>
            </Form.Item>
            {enabled && (
                <Form.Item label="Số ngày chuyển tối đa (N)" style={{ marginBottom: 12 }}>
                    <InputNumber
                        min={0}
                        max={365}
                        step={0.5}
                        precision={1}
                        value={maxDays}
                        disabled={!canUpdateSystem}
                        onChange={(v) => setMaxDays(Number(v ?? 0))}
                        addonAfter="ngày"
                        style={{ width: 180 }}
                    />
                </Form.Item>
            )}
            <Button type="primary" icon={<SaveOutlined />} loading={loading} disabled={!canUpdateSystem} onClick={handleSave}>
                Lưu cấu hình phép năm
            </Button>
        </Card>
    );
};

export const PaymentVoucherCircularConfigCard: React.FC = () => {
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const [circular, setCircular] = useState<PaymentVoucherCircular>(DEFAULT_PAYMENT_VOUCHER_CIRCULAR);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        api.get('/system/config/PAYMENT_VOUCHER_CIRCULAR')
            .then((res) => {
                setCircular(normalizePaymentVoucherCircular(res?.data?.value));
            })
            .catch(() => setCircular(DEFAULT_PAYMENT_VOUCHER_CIRCULAR));
    }, []);

    const handleSave = async () => {
        if (!canUpdateSystem) return;
        setLoading(true);
        try {
            await api.post('/system/config', {
                key: 'PAYMENT_VOUCHER_CIRCULAR',
                value: circular,
                description: 'Mẫu phiếu thu/chi theo thông tư',
            });
            message.success('Đã lưu mẫu phiếu thu/chi theo thông tư');
        } catch {
            message.error('Lỗi lưu cấu hình mẫu phiếu thu/chi');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Card title="Mẫu Phiếu Thu / Chi Theo Thông Tư" bordered={false} size="small" style={{ background: '#fafafa', marginBottom: 20 }}>
            <Form.Item label="Thông tư áp dụng khi in Phiếu thu (01-TT) và Phiếu chi (02-TT)" style={{ marginBottom: 12 }}>
                <Radio.Group
                    value={circular}
                    onChange={(e) => setCircular(e.target.value)}
                    disabled={!canUpdateSystem}
                >
                    <Space direction="vertical">
                        {PAYMENT_VOUCHER_CIRCULAR_OPTIONS.map((opt) => (
                            <Radio key={opt.value} value={opt.value}>
                                <b>{opt.label}</b> — {opt.description}
                            </Radio>
                        ))}
                    </Space>
                </Radio.Group>
            </Form.Item>
            <Button type="primary" icon={<SaveOutlined />} loading={loading} disabled={!canUpdateSystem} onClick={handleSave}>
                Lưu mẫu phiếu thu/chi
            </Button>
        </Card>
    );
};


