import SalesOwnerScopeSettingsTab from '../components/settings/SalesOwnerScopeSettingsTab';
import { useLocation, useNavigate } from 'react-router-dom';
import { CompanyConfigTab } from './settings/CompanyConfigTab';
import { PrintBrandingTab } from './settings/PrintBrandingTab';
import { PrintStudio } from '../components/settings/print-studio/PrintStudio';
import { ContractTemplatesTab } from './settings/ContractTemplatesTab';
import { TermsAndNotesTab } from './settings/TermsAndNotesTab';
import { DeliveryNoticeTemplatesTab } from './settings/DeliveryNoticeTemplatesTab';
import { EmailSettingsTab } from './settings/EmailSettingsTab';
import { EasyInvoiceConfigTab } from './settings/EasyInvoiceConfigTab';
import { ShippingCarriersTab } from './settings/ShippingCarriersTab';
import { OperationsConfigTab } from './settings/OperationsConfigTab';
import { ApiKeysTab } from './settings/ApiKeysTab';
import React, { useEffect, useState } from 'react';
import { 
    Card, Form, Input, InputNumber, Button, Switch, message, Spin, Row, Col, 
    Divider, Alert, Tabs, Table, Modal, Popconfirm, Tooltip, Tag, Space, 
    Typography, Checkbox, Upload, Badge, Radio, Menu, Select, Grid 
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
import api from '../utils/api';
import { IMAGE_UPLOAD_MAX_BYTES, IMAGE_UPLOAD_MAX_MB } from '../utils/uploadLimits';
import { getVietQRBankCode, VIETQR_UNSUPPORTED_NOTE } from '../utils/vietqr';
import { buildVietQRImageSrc } from '../utils/companyBankHelper';
import ReactQuill from 'react-quill';
import { API_URL } from '../config';
import dayjs from 'dayjs';
import RichTextEditor from '../components/common/RichTextEditor';
import { DEFAULT_DELIVERY_NOTICE_TEMPLATES, PLACEHOLDER_GUIDE, DeliveryNoticeTemplate } from '../utils/deliveryNoticeHelper';
import { ZnsConfigTab } from '../components/settings/ZnsConfigTab';
import { ChatbotConfigTab } from '../components/system/ChatbotConfigTab';
import AlertAdminSettingsTab from '../components/settings/AlertAdminSettingsTab';
import AiVoiceAdminSettingsTab from '../components/settings/AiVoiceAdminSettingsTab';
import CostFormulaSettingsTab from '../components/settings/cost-formula/CostFormulaSettingsTab';
import DashboardLayoutTab from '../components/settings/dashboard-layout/DashboardLayoutTab';
import OpeningConversionDateCard from '../components/settings/OpeningConversionDateCard';
import { generateShippingWebhookToken, shippingWebhookTokenError, shippingWebhookTokenPayload, shippingWebhookTokenStatus } from '../utils/shippingWebhookToken';
import { usePermission } from '../hooks/usePermission';
import { isCostFormulaOnlyAccess, resolveSettingsTab, COST_FORMULA_TAB } from '../utils/systemSettingsAccess';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { canRenderSystemSettingsPackageTab } from '../utils/premiumGuards';
import { getAiAdminSettings, AiAdminSettings } from '../components/copilot/voice/voiceApi';
import { canAccessAiAdminSettings } from '../components/copilot/voice/voiceStateMachine';

const { Title, Text, Paragraph } = Typography;

const SystemSettingsPage: React.FC = () => {
    const { search } = useLocation();
    const requestedTab = new URLSearchParams(search).get('tab');
    const navigate = useNavigate();
    const screens = Grid.useBreakpoint();
    const isMobile = screens.md === false;
    const canViewSystem = usePermission('SYSTEM', 'view');
    const costFormulaPerm = usePermission('COST_FORMULA');
    const accessInput = {
        canViewSystem,
        canViewCostFormula: costFormulaPerm.canView || costFormulaPerm.canCreate || costFormulaPerm.canUpdate,
    };
    const costOnly = isCostFormulaOnlyAccess(accessInput);
    const [activeTab, setActiveTab] = useState(resolveSettingsTab(requestedTab, accessInput));

    useEffect(() => {
        if (requestedTab || costOnly) setActiveTab(resolveSettingsTab(requestedTab, accessInput));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestedTab, costOnly]);

    const changeTab = (key: string) => {
        if (costOnly) key = COST_FORMULA_TAB;
        setActiveTab(key);
        navigate({ search: `?tab=${encodeURIComponent(key)}` }, { replace: true });
    };
    const canUpdateSystem = usePermission('SYSTEM', 'update');
    const canViewUsers = usePermission('USERS', 'view');
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const isAiPackageEnabled = isEnabled(PackageKey.AI);
    const showZnsConfigTab = canRenderSystemSettingsPackageTab({
        pkg: PackageKey.MARKETING,
        entitlementsLoading,
        isEnabled,
    });
    const showChatbotConfigTab = canRenderSystemSettingsPackageTab({
        pkg: PackageKey.AI,
        entitlementsLoading,
        isEnabled,
    });
    const showAlertsConfigTab = canRenderSystemSettingsPackageTab({
        pkg: PackageKey.AI,
        entitlementsLoading,
        isEnabled,
    });
    const showCostFormulaTab =
        canRenderSystemSettingsPackageTab({
            pkg: PackageKey.INVENTORY,
            entitlementsLoading,
            isEnabled,
        }) &&
        (costFormulaPerm.canView || costFormulaPerm.canCreate || costFormulaPerm.canUpdate);
    const [aiSettingsProbe, setAiSettingsProbe] = useState<AiAdminSettings | null>(null);
    const [aiSettingsAvailable, setAiSettingsAvailable] = useState<boolean>(false);

    useEffect(() => {
        if (!canUpdateSystem || !isAiPackageEnabled) {
            setAiSettingsProbe(null);
            setAiSettingsAvailable(false);
            return;
        }
        let active = true;
        getAiAdminSettings()
            .then((data) => {
                if (!active) return;
                setAiSettingsProbe(data);
                setAiSettingsAvailable(data.available);
            })
            .catch(() => {
                if (!active) return;
                setAiSettingsProbe(null);
                setAiSettingsAvailable(false);
            });
        return () => {
            active = false;
        };
    }, [canUpdateSystem, isAiPackageEnabled]);

    const showAiSettingsTab = canAccessAiAdminSettings({
        canUpdateSystem,
        isAiPackageEnabled,
        available: aiSettingsAvailable,
    });

    useEffect(() => {
        if (!showAiSettingsTab && activeTab === 'ai_voice') {
            setActiveTab('company');
        }
        if (!canViewUsers && activeTab === 'api_keys') {
            setActiveTab('company');
        }
    }, [showAiSettingsTab, canViewUsers, activeTab]);


    interface SettingsSection { key: string; label: string; icon: React.ReactNode; node: React.ReactNode }
    const sec = (key: string, label: string, icon: React.ReactNode, node: React.ReactNode, show = true): SettingsSection[] =>
        show ? [{ key, label, icon, node }] : [];
    const groups: { title: string; sections: SettingsSection[] }[] = [
        {
            title: 'Doanh nghiệp & thương hiệu',
            sections: [
                ...sec('company', 'Doanh nghiệp & ngân hàng', <ShopOutlined />, <CompanyConfigTab />),
                ...sec('print_branding', 'Mẫu in & nhận diện portal', <PrinterOutlined />, <PrintBrandingTab canUpdateSystem={canUpdateSystem} />),
                ...sec('print_studio', 'Thiết kế mẫu in', <EditOutlined />, <PrintStudio />,
                    canUpdateSystem && !entitlementsLoading && isEnabled(PackageKey.STUDIO)),
            ],
        },
        {
            title: 'Bán hàng & chứng từ',
            sections: [
                ...sec('sales-owner-scope', 'Phạm vi người phụ trách', <SafetyCertificateOutlined />, <SalesOwnerScopeSettingsTab />, canUpdateSystem),
                ...sec('contracts', 'Mẫu hợp đồng', <FileTextOutlined />, <ContractTemplatesTab />),
                ...sec('terms', 'Điều khoản & ghi chú', <AuditOutlined />, <TermsAndNotesTab />),
                ...sec('delivery_notice', 'Mẫu thông báo giao hàng', <SendOutlined />, <DeliveryNoticeTemplatesTab />),
                ...sec('easyinvoice', 'Xuất hóa đơn (EasyInvoice)', <FileTextOutlined />, <EasyInvoiceConfigTab />),
            ],
        },
        {
            title: 'Vận hành, kho & giao hàng',
            sections: [
                ...sec('operations', 'Quy trình & dòng tiền', <ProjectOutlined />, <OperationsConfigTab />),
                ...sec('cost_formula', 'Cách tính giá vốn', <CalculatorOutlined />, <CostFormulaSettingsTab />, showCostFormulaTab),
                ...sec('shipping', 'Vận chuyển (GHTK & Lalamove)', <CarOutlined />, <ShippingCarriersTab />),
            ],
        },
        {
            title: 'Thông báo khách hàng',
            sections: [
                ...sec('email', 'Email (SMTP) & mẫu thư', <MailOutlined />, <EmailSettingsTab />),
                ...sec('zns', 'Zalo ZNS (OA)', <MessageOutlined />, <ZnsConfigTab />, showZnsConfigTab),
            ],
        },
        {
            title: 'Trợ lý AI & cảnh báo',
            sections: [
                ...sec('chatbot', 'Trợ lý AI website', <RobotOutlined />, <ChatbotConfigTab />, showChatbotConfigTab),
                ...sec('alerts', 'Cảnh báo & dự báo (AI)', <AlertOutlined />, <AlertAdminSettingsTab />, showAlertsConfigTab),
                ...sec('ai_voice', 'Cài đặt AI (Voice & OCR)', <AudioOutlined />, <AiVoiceAdminSettingsTab prefetchedSettings={aiSettingsProbe} />, showAiSettingsTab),
            ],
        },
        {
            title: 'Tích hợp & bảo mật',
            sections: [
                // TODO(P13-T1): đổi 'STUDIO' sang PackageKey.STUDIO khi enum được thêm.
                ...sec('dashboard_layout', 'Bố cục dashboard', <ProjectOutlined />, <DashboardLayoutTab />, canUpdateSystem && isEnabled('STUDIO' as PackageKey)),
                ...sec('api_keys', 'Tích hợp API keys', <KeyOutlined />, <ApiKeysTab />, canViewUsers),
            ],
        },
    ].filter(g => g.sections.length > 0);
    const visibleGroups = costOnly
        ? groups.map(g => ({ ...g, sections: g.sections.filter(x => x.key === COST_FORMULA_TAB) })).filter(g => g.sections.length > 0)
        : groups;
    const allSections = visibleGroups.flatMap(g => g.sections);
    const current = allSections.find(x => x.key === activeTab) ?? allSections.find(x => x.key === 'company') ?? allSections[0];
    const currentKey = current?.key;

    return (
        <div style={{ maxWidth: 1200, margin: '0 auto', paddingBottom: 40 }}>
            {/* Top Page Header Banner */}
            <div 
                style={{ 
                    background: 'linear-gradient(135deg, #003a8c 0%, #0050b3 50%, #0958d9 100%)',
                    borderRadius: 16,
                    padding: '24px 32px',
                    marginBottom: 24,
                    color: '#fff',
                    boxShadow: '0 8px 24px rgba(0,80,179,0.18)',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 16
                }}
            >
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                        <h1 style={{ color: '#fff', margin: 0, fontSize: 24, fontWeight: 800, letterSpacing: -0.5 }}>
                            Cài Đặt Hệ Thống & Quản Lý Mẫu In
                        </h1>
                    </div>
                    <p style={{ color: 'rgba(255,255,255,0.85)', margin: 0, fontSize: 13, maxWidth: 680, lineHeight: 1.5 }}>
                        Thiết lập thông tin thương hiệu doanh nghiệp, tùy biến giao diện in ấn & nhận diện thương hiệu cho Portal Báo Giá, mẫu Hợp đồng, Email thông báo và phân quyền API Bot.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Tag color="cyan" style={{ padding: '6px 12px', fontSize: 12, borderRadius: 20, border: 'none' }}>
                        <ShopOutlined /> Portal B2B Engine
                    </Tag>
                    <Tag color="green" style={{ padding: '6px 12px', fontSize: 12, borderRadius: 20, border: 'none' }}>
                        <PrinterOutlined /> 4 Mẫu In Chuẩn
                    </Tag>
                </div>
            </div>

            {/* Điều hướng theo nhóm: menu dọc (desktop) / ô chọn (mobile) */}
            <Card bordered={false} bodyStyle={{ padding: 0 }} style={{ borderRadius: 16, boxShadow: '0 2px 12px rgba(0,0,0,0.04)', overflow: 'hidden' }}>
                {isMobile ? (
                    <div style={{ padding: 12, borderBottom: '1px solid #f0f0f0', background: '#fafafa' }}>
                        <Select
                            data-testid="settings-nav-select"
                            aria-label="Chọn mục cài đặt"
                            value={currentKey}
                            onChange={changeTab}
                            style={{ width: '100%' }}
                            options={visibleGroups.map(g => ({
                                label: g.title,
                                options: g.sections.map(sec => ({ value: sec.key, label: sec.label })),
                            }))}
                        />
                    </div>
                ) : null}
                <div style={{ display: 'flex', minHeight: 650 }}>
                    {!isMobile && (
                        <nav aria-label="Danh mục cài đặt" data-testid="settings-nav" style={{ width: 280, flexShrink: 0, background: '#fafafa', borderRight: '1px solid #f0f0f0', padding: '8px 0' }}>
                            <Menu
                                mode="inline"
                                selectedKeys={[currentKey]}
                                onClick={({ key }) => changeTab(String(key))}
                                style={{ background: 'transparent', borderInlineEnd: 'none' }}
                                items={visibleGroups.map(g => ({
                                    type: 'group' as const,
                                    key: `group-${g.title}`,
                                    label: g.title,
                                    children: g.sections.map(sec => ({ key: sec.key, icon: sec.icon, label: sec.label })),
                                }))}
                            />
                        </nav>
                    )}
                    <div style={{ flex: 1, minWidth: 0, padding: isMobile ? '16px 12px' : '24px 32px' }}>
                        {current?.node}
                    </div>
                </div>
            </Card>
        </div>
    );
};

export default SystemSettingsPage;
