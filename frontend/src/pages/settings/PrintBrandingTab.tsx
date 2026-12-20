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
// TAB 2: MẪU IN & NHẬN DIỆN PORTAL (PRINT BRANDING & TEMPLATES)
// =========================================================================
export const PrintBrandingTab: React.FC = () => {
    const [bannerUrl, setBannerUrl] = useState('');
    const [stampUrl, setStampUrl] = useState('');
    const [watermarkUrl, setWatermarkUrl] = useState('');
    const [primaryColor, setPrimaryColor] = useState('#0050b3');
    const [footerNote, setFooterNote] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);

    // Preset color options
    const colorPresets = [
        { label: 'Xanh Navy Conix (Mặc định)', value: '#272F72' },
        { label: 'Xanh Navy Đậm', value: '#1D2459' },
        { label: 'Đỏ Đô Sang Trọng', value: '#a8071a' },
        { label: 'Xanh Lá Tươi Mới', value: '#135200' },
        { label: 'Cam Conix Năng Động', value: '#F04E23' },
        { label: 'Tím Hoàng Gia', value: '#531dab' },
        { label: 'Xám Đen Tối Giản', value: '#1f1f1f' }
    ];

    const fetchPrintConfigs = async () => {
        setLoading(true);
        try {
            const [bRes, sRes, wRes, cRes, fRes] = await Promise.all([
                api.get(`/system/config/PRINT_HEADER_BANNER`).catch(() => ({ data: null })),
                api.get(`/system/config/COMPANY_STAMP_IMAGE`).catch(() => ({ data: null })),
                api.get(`/system/config/PORTAL_WATERMARK_IMAGE`).catch(() => ({ data: null })),
                api.get(`/system/config/PRINT_PRIMARY_COLOR`).catch(() => ({ data: null })),
                api.get(`/system/config/PRINT_CUSTOM_NOTE_FOOTER`).catch(() => ({ data: null })),
            ]);

            if (bRes.data?.value) setBannerUrl(bRes.data.value);
            if (sRes.data?.value) setStampUrl(sRes.data.value);
            if (wRes.data?.value) setWatermarkUrl(wRes.data.value);
            if (cRes.data?.value) setPrimaryColor(cRes.data.value);
            if (fRes.data?.value) setFooterNote(fRes.data.value);
        } catch (e) {
            message.error('Lỗi tải cấu hình mẫu in');
        }
        setLoading(false);
    };

    useEffect(() => {
        fetchPrintConfigs();
    }, []);

    const handleSaveGlobalPrintConfig = async () => {
        setSaving(true);
        try {
            await Promise.all([
                api.post(`/system/config`, {
                    key: 'PRINT_PRIMARY_COLOR',
                    value: primaryColor,
                    description: 'Màu chủ đạo cho bản in Báo giá & Đơn hàng'
                }),
                api.post(`/system/config`, {
                    key: 'PRINT_CUSTOM_NOTE_FOOTER',
                    value: footerNote,
                    description: 'Ghi chú chân trang bản in'
                })
            ]);
            message.success('Đã lưu cấu hình màu sắc & chân trang mẫu in!');
        } catch (e) {
            message.error('Lỗi khi lưu cấu hình');
        }
        setSaving(false);
    };

    const handleUploadImage = async (file: File, targetConfigKey: string, setLocalState: (url: string) => void) => {
        if (!file.type.startsWith('image/')) {
            message.error('Vui lòng chỉ tải lên file hình ảnh (PNG, JPG, WEBP, SVG)!');
            return;
        }
        if (file.size > IMAGE_UPLOAD_MAX_BYTES) {
            message.error(`Kích thước tệp ảnh không được vượt quá ${IMAGE_UPLOAD_MAX_MB} MB!`);
            return;
        }

        const formData = new FormData();
        formData.append('file', file);
        formData.append('source', 'erp');
        formData.append('module', 'SYSTEM');

        const hide = message.loading('Đang tải file lên...', 0);
        try {
            const uploadRes = await api.post(`/upload/image`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            const url = uploadRes.data?.url || uploadRes.data?.data?.url;
            if (url) {
                await api.post(`/system/config`, {
                    key: targetConfigKey,
                    value: url,
                    description: `Cấu hình ảnh ${targetConfigKey}`
                });
                setLocalState(url);
                message.success('Tải ảnh và lưu cấu hình thành công!');
            }
        } catch (e) {
            message.error('Lỗi khi upload ảnh');
        } finally {
            hide();
        }
    };

    const handleResetImage = async (targetConfigKey: string, setLocalState: (url: string) => void) => {
        try {
            await api.post(`/system/config`, {
                key: targetConfigKey,
                value: '',
                description: `Xóa cấu hình ảnh ${targetConfigKey}`
            });
            setLocalState('');
            message.success('Đã khôi phục về mặc định!');
        } catch (e) {
            message.error('Lỗi khi xóa cấu hình');
        }
    };

    const getFullImageUrl = (val: string) => {
        if (!val) return '';
        if (val.startsWith('http') || val.startsWith('data:')) return val;
        if (val.startsWith('/uploads/')) return `${API_URL}/upload/files/${val.replace('/uploads/', '')}`;
        return `${API_URL}${val}`;
    };

    if (loading) return <div style={{ textAlign: 'center', padding: 50 }}><Spin size="large" tip="Đang tải dữ liệu..." /></div>;

    return (
        <div>
            <div style={{ marginBottom: 20 }}>
                <h3 style={{ fontSize: 18, fontWeight: 700, margin: 0, color: '#1a1a1a' }}>Quản Lý Mẫu In & Nhận Diện Thương Hiệu Portal</h3>
                <p style={{ color: '#888', margin: 0, fontSize: 13 }}>
                    Upload banner header, con dấu chữ ký, watermark và tùy biến màu sắc áp dụng cho toàn bộ các mẫu in trong trang <b>Portal Báo Giá / Đơn Hàng</b>.
                </p>
            </div>

            <Row gutter={[24, 24]}>
                {/* 1. Header Banner Mẫu In */}
                <Col xs={24} lg={12}>
                    <Card 
                        title={<span style={{ fontWeight: 700 }}><PictureOutlined /> 1. Header Banner Mẫu In (Báo giá & Đơn hàng)</span>} 
                        bordered 
                        size="small"
                        style={{ height: '100%', borderRadius: 8 }}
                    >
                        <p style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
                            Ảnh banner hiển thị trên đầu bản in A4 và giao diện Portal Báo giá khách hàng.
                            <br /><i>Kích thước khuyến nghị: <b>1200 x 240 px</b> (Tỷ lệ 5:1, nền trong suốt hoặc trắng).</i>
                        </p>

                        <div style={{ 
                            border: '1px dashed #d9d9d9', 
                            borderRadius: 8, 
                            padding: 12, 
                            background: '#fafafa', 
                            textAlign: 'center',
                            minHeight: 110,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 12
                        }}>
                            <img 
                                src={bannerUrl ? getFullImageUrl(bannerUrl) : `${window.location.origin}/b2b_header_banner.png`} 
                                alt="Header Banner" 
                                style={{ maxWidth: '100%', maxHeight: 90, objectFit: 'contain' }}
                                onError={(e: any) => { e.target.src = `${window.location.origin}/company_header.png`; }}
                            />
                        </div>

                        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
                            <Upload 
                                beforeUpload={(file) => { handleUploadImage(file, 'PRINT_HEADER_BANNER', setBannerUrl); return false; }} 
                                showUploadList={false} 
                                accept="image/*"
                            >
                                <Button icon={<UploadOutlined />} type="primary">Tải Banner Mới Lên</Button>
                            </Upload>
                            {bannerUrl && (
                                <Popconfirm title="Khôi phục về banner mặc định?" onConfirm={() => handleResetImage('PRINT_HEADER_BANNER', setBannerUrl)}>
                                    <Button danger type="text" icon={<ReloadOutlined />}>Dùng Mặc Định</Button>
                                </Popconfirm>
                            )}
                        </div>
                    </Card>
                </Col>

                {/* 2. Con Dấu & Chữ Ký */}
                <Col xs={24} lg={12}>
                    <Card 
                        title={<span style={{ fontWeight: 700 }}><SafetyCertificateOutlined /> 2. Con Dấu Tròn & Chữ Ký Doanh Nghiệp</span>} 
                        bordered 
                        size="small"
                        style={{ height: '100%', borderRadius: 8 }}
                    >
                        <p style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
                            Con dấu đỏ & chữ ký số tự động xuất hiện tại ô "Đại diện bên bán" trên bản in và Hợp đồng.
                            <br /><i>Khuyến nghị: File ảnh <b>PNG trong suốt</b> (kích thước khoảng 400 x 300 px).</i>
                        </p>

                        <div style={{ 
                            border: '1px dashed #d9d9d9', 
                            borderRadius: 8, 
                            padding: 12, 
                            background: '#fafafa', 
                            textAlign: 'center',
                            minHeight: 110,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 12
                        }}>
                            {stampUrl ? (
                                <img 
                                    src={getFullImageUrl(stampUrl)} 
                                    alt="Company Stamp" 
                                    style={{ maxHeight: 90, maxWidth: 160, objectFit: 'contain' }}
                                />
                            ) : (
                                <div style={{ color: '#aaa', fontSize: 12 }}>Chưa tải con dấu / chữ ký (Để trống ô ký khi in)</div>
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
                            <Upload 
                                beforeUpload={(file) => { handleUploadImage(file, 'COMPANY_STAMP_IMAGE', setStampUrl); return false; }} 
                                showUploadList={false} 
                                accept="image/png,image/jpeg,image/webp"
                            >
                                <Button icon={<UploadOutlined />} type="primary">Tải Con Dấu Lên</Button>
                            </Upload>
                            {stampUrl && (
                                <Popconfirm title="Xóa con dấu này?" onConfirm={() => handleResetImage('COMPANY_STAMP_IMAGE', setStampUrl)}>
                                    <Button danger type="text" icon={<DeleteOutlined />}>Xóa Ảnh</Button>
                                </Popconfirm>
                            )}
                        </div>
                    </Card>
                </Col>

                {/* 3. Watermark Bảo Mật */}
                <Col xs={24} lg={12}>
                    <Card 
                        title={<span style={{ fontWeight: 700 }}><SafetyCertificateOutlined /> 3. Watermark Chống Sao Chép (Portal Báo Giá)</span>} 
                        bordered 
                        size="small"
                        style={{ height: '100%', borderRadius: 8 }}
                    >
                        <p style={{ fontSize: 12, color: '#666', marginBottom: 12 }}>
                            Hình ảnh / Logo mờ bảo mật hiển thị lặp lại trên nền Portal Báo giá khách hàng.
                            <br /><i>Khuyến nghị: Logo dạng <b>PNG mờ nhẹ</b> (kích thước 200 x 200 px).</i>
                        </p>

                        <div style={{ 
                            border: '1px dashed #d9d9d9', 
                            borderRadius: 8, 
                            padding: 12, 
                            background: '#fafafa', 
                            textAlign: 'center',
                            minHeight: 110,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            marginBottom: 12
                        }}>
                            {watermarkUrl ? (
                                <img 
                                    src={getFullImageUrl(watermarkUrl)} 
                                    alt="Watermark" 
                                    style={{ maxHeight: 80, maxWidth: 120, objectFit: 'contain', opacity: 0.7 }}
                                />
                            ) : (
                                <div style={{ color: '#aaa', fontSize: 12 }}>Đang dùng watermark mặc định chữ "ERP4U"</div>
                            )}
                        </div>

                        <div style={{ display: 'flex', gap: 10, justifyContent: 'space-between', alignItems: 'center' }}>
                            <Upload 
                                beforeUpload={(file) => { handleUploadImage(file, 'PORTAL_WATERMARK_IMAGE', setWatermarkUrl); return false; }} 
                                showUploadList={false} 
                                accept="image/*"
                            >
                                <Button icon={<UploadOutlined />} type="primary">Tải Logo Watermark</Button>
                            </Upload>
                            {watermarkUrl && (
                                <Popconfirm title="Xóa watermark tùy chỉnh?" onConfirm={() => handleResetImage('PORTAL_WATERMARK_IMAGE', setWatermarkUrl)}>
                                    <Button danger type="text" icon={<ReloadOutlined />}>Dùng Mặc Định</Button>
                                </Popconfirm>
                            )}
                        </div>
                    </Card>
                </Col>

                {/* 4. Tùy Chọn Màu Sắc & Chân Trang Bản In */}
                <Col xs={24} lg={12}>
                    <Card 
                        title={<span style={{ fontWeight: 700 }}><BgColorsOutlined /> 4. Màu Sắc Chủ Đạo & Ghi Chú Bản In</span>} 
                        bordered 
                        size="small"
                        style={{ height: '100%', borderRadius: 8 }}
                    >
                        <div style={{ marginBottom: 14 }}>
                            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                                Màu Sắc Nhận Diện Thương Hiệu Trên Bản In:
                            </label>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
                                {colorPresets.map(c => (
                                    <Tag 
                                        key={c.value} 
                                        color={primaryColor === c.value ? 'blue' : 'default'}
                                        style={{ 
                                            cursor: 'pointer', 
                                            padding: '4px 10px', 
                                            display: 'flex', 
                                            alignItems: 'center', 
                                            gap: 6,
                                            borderColor: primaryColor === c.value ? '#272F72' : '#d9d9d9',
                                            fontWeight: primaryColor === c.value ? 700 : 400
                                        }}
                                        onClick={() => setPrimaryColor(c.value)}
                                    >
                                        <span style={{ width: 12, height: 12, borderRadius: '50%', background: c.value, display: 'inline-block' }} />
                                        {c.label}
                                    </Tag>
                                ))}
                            </div>
                            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                                <span style={{ fontSize: 12, color: '#888' }}>Mã màu tùy chọn:</span>
                                <Input 
                                    value={primaryColor} 
                                    onChange={e => setPrimaryColor(e.target.value)} 
                                    style={{ width: 120, fontFamily: 'monospace' }} 
                                />
                                <div style={{ width: 28, height: 28, borderRadius: 4, background: primaryColor, border: '1px solid #ccc' }} />
                            </div>
                        </div>

                        <Divider style={{ margin: '12px 0' }} />

                        <div style={{ marginBottom: 14 }}>
                            <label style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                                Ghi Chú Chân Trang Bản In (Footer Note):
                            </label>
                            <Input 
                                value={footerNote} 
                                onChange={e => setFooterNote(e.target.value)} 
                                placeholder="VD: ERP4U - Hệ thống quản lý bán hàng và xưởng sản xuất" 
                            />
                        </div>

                        <Button 
                            type="primary" 
                            icon={<SaveOutlined />} 
                            loading={saving} 
                            onClick={handleSaveGlobalPrintConfig}
                            block
                        >
                            Lưu Màu Sắc & Chân Trang
                        </Button>
                    </Card>
                </Col>
            </Row>

            {/* 5. CÁC MẪU IN PORTAL ĐƯỢC TÍCH HỢP */}
            <Divider style={{ margin: '32px 0 24px 0' }} orientation="left">
                <span style={{ fontSize: 15, fontWeight: 700, color: '#0050b3' }}>
                    Danh Sách 4 Mẫu In Chuẩn Trong Portal Báo Giá / Đơn Hàng
                </span>
            </Divider>

            <Row gutter={[16, 16]}>
                {[
                    {
                        title: '1. Mẫu Công Ty B2B (Standard A4)',
                        badge: 'Mặc định',
                        badgeColor: 'blue',
                        desc: 'Mẫu in A4 đầy đủ thông tin pháp lý bên bán & mua, bảng chi tiết sản phẩm kèm ảnh, giá sỉ bậc thang, tổng tiền, thuế VAT, tài khoản VietQR và 2 chữ ký.'
                    },
                    {
                        title: '2. Mẫu B2B Không Tổng Tiền (No Total)',
                        badge: 'Xưởng SX / Bàn giao',
                        badgeColor: 'orange',
                        desc: 'Mẫu in A4 lược bỏ hoàn toàn phần đơn giá và tổng số tiền thanh toán. Phù hợp bàn giao nội bộ xưởng may, kiểm đếm hàng hoặc gửi thợ gia công.'
                    },
                    {
                        title: '3. Mẫu Khách Lẻ Rút Gọn (Retail A4)',
                        badge: 'Khách Lẻ',
                        badgeColor: 'green',
                        desc: 'Lược bỏ khung thông tin pháp nhân phức tạp, tập trung thể hiện danh sách sản phẩm, địa chỉ giao hàng và mã quét thanh toán nhanh chóng.'
                    },
                    {
                        title: '4. Mẫu Hóa Đơn Nhiệt POS (80mm)',
                        badge: 'Bill POS',
                        badgeColor: 'purple',
                        desc: 'Mẫu bill dạng dọc in trực tiếp ra các dòng máy in nhiệt POS 80mm tại quầy bán lẻ, showroom trưng bày hoặc dán ngoài kiện hàng.'
                    }
                ].map(item => (
                    <Col xs={24} sm={12} lg={6} key={item.title}>
                        <Card 
                            size="small" 
                            bordered 
                            style={{ height: '100%', borderRadius: 8, background: '#fafafa', border: '1px solid #e8e8e8' }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                                <Tag color={item.badgeColor}>{item.badge}</Tag>
                            </div>
                            <h4 style={{ margin: '0 0 6px 0', fontSize: 13, fontWeight: 700, color: '#1a1a1a' }}>{item.title}</h4>
                            <p style={{ margin: 0, fontSize: 12, color: '#666', lineHeight: 1.5 }}>{item.desc}</p>
                        </Card>
                    </Col>
                ))}
            </Row>
        </div>
    );
};


