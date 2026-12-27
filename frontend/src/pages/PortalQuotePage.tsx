import { PrintButton } from '../components/QuotationTemplate';
import React, { useEffect, useRef, useState } from 'react';
import { portalHeader } from '../utils/portalOrder';
import { portalProductName, portalStatus } from '../utils/portalQuote';
import { formatCurrencyVND } from '../utils/alertsHelper';
import './PortalQuotePage.css';
import SafeHtml from '../components/common/SafeHtml';
import { useParams } from 'react-router-dom';
import axios from 'axios';
import { Spin, Result, Button, message, Modal, Steps, Typography, List, Input, Avatar, Row, Col, Card, Descriptions, Divider, Table, Space, Tag, Empty, Dropdown, Watermark } from 'antd';
import { LinkOutlined, CheckCircleOutlined, SolutionOutlined, FileDoneOutlined, CarOutlined, DollarOutlined, UserOutlined, SendOutlined, ShopOutlined, PrinterOutlined, CreditCardOutlined, EyeOutlined, AppstoreAddOutlined, FilePdfOutlined, LockOutlined, FileTextOutlined, PushpinOutlined } from '@ant-design/icons';
import { API_URL } from '../config';
import dayjs from 'dayjs';
import useMobile from '../hooks/useMobile'; // <--- Import Hook
import { VIETQR_UNSUPPORTED_NOTE } from '../utils/vietqr';
import { buildVietQRImageSrc, getCompanyBankInfo, roundVietQRAmount } from '../utils/companyBankHelper';
import { resolveOrderDisplayTotals } from '../utils/orderMoneyDisplay';
import { buildPortalQuotePrintHtml } from '../utils/portalPrintHtml';
import { formatInvoiceDate } from '../utils/dateUtils';
import { isSystemAdmin } from '../utils/permissions';
import PackageLockedPage from './PackageLockedPage';
import { createPortalRequestId } from '../utils/portalRequestId';
import ReactQuill from 'react-quill';
import 'react-quill/dist/quill.snow.css';

const { Title, Text } = Typography;

const portalPaymentLabels = {
    DEPOSIT: { text: 'Đặt cọc', color: 'orange' },
    FINAL: { text: 'Tất toán', color: 'purple' },
    PAYMENT: { text: 'Thanh toán', color: 'blue' },
    REFUND: { text: 'Hoàn tiền', color: 'red' },
};

interface PortalPayment {
    date: string;
    created_at: string;
    amount: number;
    type: 'INCOME' | 'EXPENSE';
    payment_kind?: keyof typeof portalPaymentLabels;
    status: 'DRAFT' | 'COMPLETED' | 'CANCELLED';
}

function isPortalRefund(payment: PortalPayment) {
    return payment.payment_kind === 'REFUND' || payment.type === 'EXPENSE';
}

function renderPortalPaymentKind(payment: PortalPayment) {
    const kind = isPortalRefund(payment) ? 'REFUND' : payment.payment_kind ?? 'PAYMENT';
    const { text, color } = portalPaymentLabels[kind];
    return <Tag color={color}>{text}</Tag>;
}

function renderPortalPaymentStatus(payment: PortalPayment) {
    if (payment.status === 'DRAFT') return <Tag color="warning">Chờ thanh toán</Tag>;
    if (payment.status === 'CANCELLED') return <Tag color="default">Đã hủy</Tag>;
    if (isPortalRefund(payment)) return <Tag color="red">Đã hoàn</Tag>;
    return <Tag color="success">Đã thu</Tag>;
}

function portalPaymentAmountColor(payment: PortalPayment) {
    if (payment.status === 'DRAFT') return '#faad14';
    return isPortalRefund(payment) ? 'red' : '#389e0d';
}

// --- CSS FOR PRINT (fallback for Ctrl+P on portal page) ---
const printStyles = `
@media print {
    @page { 
        size: A4 portrait; 
        margin: 10mm 12mm 10mm 12mm; 
    }
    body { 
        -webkit-print-color-adjust: exact !important; 
        print-color-adjust: exact !important; 
    }
    .no-print { 
        display: none !important; 
    }
    .ant-card {
        box-shadow: none !important;
        border: 1px solid #eee !important;
    }
    .ant-table {
        font-size: 11px !important;
    }
    #root {
        width: 100% !important;
        margin: 0 !important;
        max-width: none !important;
    }
}
`;

// Fix broken Google Drive image URLs in saved contract HTML
const fixContractImageUrls = (html: string): string => {
    if (!html) return '';
    // Fix deprecated uc?export=view format -> thumbnail format
    let fixed = html.replace(
        /https:\/\/drive\.google\.com\/uc\?export=view&id=([a-zA-Z0-9_-]+)/g,
        'https://drive.google.com/thumbnail?id=$1&sz=w1000'
    );
    // Also fix any remaining /file/d/ID/view links used as img src
    fixed = fixed.replace(
        /https:\/\/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)\/[^"']*/g,
        'https://drive.google.com/thumbnail?id=$1&sz=w1000'
    );
    // Fix relative URLs in img src (e.g. src="/uploads/...")
    fixed = fixed.replace(
        /src="(\/[^"]+)"/g,
        `src="${window.location.origin}$1"`
    );
    return fixed;
};

const PortalQuote: React.FC = () => {
    const { uuid } = useParams();
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [lockedPackage, setLockedPackage] = useState<string | null>(null);
    const [commentText, setCommentText] = useState('');
    const [previewImage, setPreviewImage] = useState<string | null>(null);
    const [previewVisible, setPreviewVisible] = useState(false);
    const [pending, setPending] = useState<'ACCEPT' | 'REJECT' | null>(null);
    const [decision, setDecision] = useState<'ACCEPT' | 'REJECT'>();
    const [receipt, setReceipt] = useState<{ version: number; time: string; amount: number }>();
    const [sending, setSending] = useState(false);
    const submitting = useRef(false);
    const requestId = useRef('');
    const [verifyInput, setVerifyInput] = useState('');
    const [isPasswordCorrect, setIsPasswordCorrect] = useState(false);
    const [passwordInput, setPasswordInput] = useState('');
    const isMobile = useMobile(); // <--- Detect Mobile

    const currentUser = JSON.parse(localStorage.getItem('user') || '{}');
    const isAdmin = isSystemAdmin(currentUser);

    const handlePreview = (imageUrl: string) => {
        setPreviewImage(imageUrl);
        setPreviewVisible(true);
    };

    // Mask phone: show *****123 (last 3 digits)
    const maskPhone = (phone: string | null | undefined): string => {
        if (!phone) return '-';
        const cleaned = phone.replace(/\D/g, '');
        if (cleaned.length < 3) return '*****';
        return '*****' + cleaned.slice(-3);
    };

    const getWatermarkProps = (fontColor: string, fontSize: number) => {
        if (data?.watermark_image) {
            return {
                image: data.watermark_image.startsWith('/uploads/') ? `${API_URL}/upload/files/${data.watermark_image.replace('/uploads/', '')}` : data.watermark_image,
                width: 140,
                height: 140,
                gap: [100, 100] as [number, number]
            };
        }
        return {
            content: "ERP4U",
            font: { color: fontColor, fontSize }
        };
    };

    const fetchQuote = async () => {
        try {
            const res = await axios.get(`${API_URL}/public/portal/quote/${uuid}`);
            setData(res.data);
        } catch (e: any) {
            if (e?.response?.status === 402 && e?.response?.data?.code === 'PACKAGE_REQUIRED') {
                setLockedPackage(e.response.data.package || 'SALES');
            }
        }
        finally { setLoading(false); }
    };

    useEffect(() => { fetchQuote(); }, [uuid]);

    const isOrder = data?.status && data.status !== 'QUOTATION';

    const handleAction = (action: 'ACCEPT' | 'REJECT') => {
        if (submitting.current) return;
        requestId.current = createPortalRequestId();
        setVerifyInput('');
        setPending(action);
    };

    const validContact = () => {
        if (!verifyInput || !verifyInput.trim()) {
            message.error('Vui lòng nhập số điện thoại hoặc email');
            return false;
        }

        if (data.is_design_order) return true; // The server checks the private customer record.
        const input = verifyInput.trim().toLowerCase();

        // Collect valid verification data
        const validValues = [
            data.customer?.phone,
            data.customer?.email,
            ...(data.customer?.contacts?.map((c: any) => c.phone) || []),
            ...(data.customer?.contacts?.map((c: any) => c.email) || [])
        ].filter(Boolean).map(v => String(v).toLowerCase().trim());


        const isMatch = validValues.some(v => v === input);

        if (!isMatch) {
            message.error('Thông tin xác thực không chính xác. Vui lòng thử lại.');
            return false;
        }
        return true;
    };

    const submitDecision = async () => {
        if (!pending || submitting.current || decision) return;
        if (pending === 'ACCEPT' && !validContact()) return;
        submitting.current = true;
        setSending(true);
        try {
            const { data: result } = await axios.post(`${API_URL}/public/portal/quote/${uuid}/action`, {
                action: pending,
                ...(data.is_design_order && pending === 'ACCEPT' ? { verification: verifyInput.trim() } : {}),
            }, {
                headers: { 'Idempotency-Key': requestId.current },
            });
            setPending(null);
            setDecision(pending);
            if (data.is_design_order) {
                setData({ ...data, status: result.status });
                message.success(pending === 'ACCEPT'
                    ? 'Bạn đã duyệt bản thiết kế.'
                    : 'Đã gửi yêu cầu chỉnh sửa bản thiết kế.');
                await fetchQuote();
                return;
            }
            // Only the transition response timestamps the decision. Later GETs can reflect other edits.
            if (pending === 'ACCEPT' && result.updated_at) {
                setReceipt({
                    version: result.version ?? data.version,
                    time: result.updated_at,
                    amount: resolveOrderDisplayTotals(result).totalAmount,
                });
            }
            setData({ ...data, ...result });
            window.scrollTo(0, 0);
            await fetchQuote();
        } catch (error) {
            if (axios.isAxiosError(error) && error.response?.status === 409) {
                setPending(null);
                const serverMessage = data.is_design_order ? (error.response?.data as any)?.message : undefined;
                message.error(typeof serverMessage === 'string' && serverMessage
                    ? serverMessage
                    : 'Báo giá đã thay đổi. Vui lòng kiểm tra lại trạng thái.');
                await fetchQuote();
            } else if (data.is_design_order && pending === 'ACCEPT' && axios.isAxiosError(error) && error.response?.status === 400) {
                message.error('Không xác thực được thông tin. Vui lòng kiểm tra lại số điện thoại hoặc email.');
            } else {
                message.error('Không gửi được phản hồi. Vui lòng thử lại.');
            }
        } finally {
            submitting.current = false;
            setSending(false);
        }
    };

    const handleSendComment = async () => {
        if (!commentText) return;
        try {
            await axios.post(`${API_URL}/public/portal/quote/${uuid}/comment`, { content: commentText, name: data?.customer_name || 'Khách hàng' });
            setCommentText(''); fetchQuote(); message.success('Đã gửi tin nhắn');
        } catch (e: any) {
            if (e?.response?.status === 429) {
                message.error('Quá nhiều bình luận. Giới hạn 20 bình luận/giờ.');
            } else {
                message.error('Gửi tin nhắn thất bại');
            }
        }
    };

    const handlePrintWithoutTotal = () => {
        const printWindow = window.open('', '_blank');
        if (!printWindow) return;

        const html = buildPortalQuotePrintHtml({
            data,
            mode: 'b2b_no_total',
            apiUrl: API_URL,
            origin: window.location.origin,
        });

        printWindow.document.write(html);
        printWindow.document.close();
    };

    const handleDeleteComment = async (commentId: number) => {
        Modal.confirm({
            title: 'Thu hồi tin nhắn?',
            content: 'Bạn có chắc chắn muốn thu hồi tin nhắn này?',
            okText: 'Thu hồi',
            cancelText: 'Hủy',
            okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    await axios.delete(`${API_URL}/public/portal/quote/${uuid}/comment/${commentId}`);
                    message.success('Đã thu hồi tin nhắn');
                    fetchQuote();
                } catch (e) { message.error('Không thể thu hồi tin nhắn'); }
            }
        });
    };



    if (loading) return <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}><Spin size="large" tip="Đang tải dữ liệu..." /></div>;
    if (lockedPackage) return <PackageLockedPage packageKey={lockedPackage} showHomeButton={false} />;
    if (!data) return <Result status="404" title="404" subTitle="Không tìm thấy dữ liệu hoặc đường dẫn không hợp lệ." />;

    const bankInfo = getCompanyBankInfo(data.company_info);
    const totals = resolveOrderDisplayTotals(data);
    const version = data.version != null ? `v${data.version}` : '';
    const header = portalHeader(data.status, data.is_design_order, !!receipt);
    const canRespond = !decision && (data.is_design_order
        ? ['DEMO_SENT', 'CUSTOMER_REVIEWING'].includes(data.status)
        : data.status === 'QUOTATION');
    const subject = data.is_design_order ? 'bản thiết kế' : `báo giá ${version} với tổng tiền ${formatCurrencyVND(totals.totalAmount)}`;

    if (!isPasswordCorrect) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', background: '#f4f7f6' }}>
                <Modal
                    title={<span style={{ fontWeight: 700 }}><LockOutlined /> Mật Khẩu Truy Cập</span>}
                    open={true}
                    closable={false}
                    maskClosable={false}
                    footer={[
                        <Button size="large" key="submit" type="primary" onClick={() => {
                            if (passwordInput.trim().toLowerCase() === 'erp4u') {
                                setIsPasswordCorrect(true);
                            } else {
                                message.error('Mật khẩu không chính xác!');
                            }
                        }}>
                            Xác nhận truy cập
                        </Button>
                    ]}
                >
                    <div style={{ marginBottom: 16 }}>
                        Để bảo mật thông tin, vui lòng nhập mật khẩu để xem {isOrder ? 'đơn hàng' : 'báo giá'}.
                    </div>
                    <Input.Password size="large"
                        placeholder="Nhập mật khẩu (erp4u)..."
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        onPressEnter={() => {
                            if (passwordInput.trim().toLowerCase() === 'erp4u') {
                                setIsPasswordCorrect(true);
                            } else {
                                message.error('Mật khẩu không chính xác!');
                            }
                        }}
                        autoFocus
                    />
                </Modal>
            </div>
        );
    }

    let currentStep = 0;
    let stepsItems: any[] = [];
    
    if (data.is_design_order) {
        const designSteps: Record<string, number> = {
            INFO_COLLECTED: 0, DESIGN_ASSIGNED: 0, DESIGNING: 1,
            DEMO_SENT: 2, CUSTOMER_REVIEWING: 2, CUSTOMER_APPROVED: 3,
            SENT_TO_PRINT: 4, PRINTING: 4, PRINT_DONE: 4, DELIVERED: 5,
        };
        currentStep = designSteps[data.status] ?? 0;
        stepsItems = [
            { title: 'Tiếp nhận', icon: <SolutionOutlined /> },
            { title: 'Đang thiết kế', icon: <FileTextOutlined /> },
            { title: 'Gửi bản thiết kế', icon: <SendOutlined /> },
            { title: 'Duyệt thiết kế', icon: <CheckCircleOutlined /> },
            { title: 'In ấn', icon: <PrinterOutlined /> },
            { title: 'Hoàn tất', icon: <CheckCircleOutlined /> }
        ];
    } else {
        const statusList = ['QUOTATION', 'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION', 'MANUFACTURING_COMPLETED', 'DELIVERED', 'COMPLETED'];
        currentStep = statusList.indexOf(data.status);

        // Map status to steps
        if (['SO_PENDING', 'SO_CONFIRMED'].includes(data.status)) currentStep = 0;
        if (data.status === 'PLANNED') currentStep = 3; // Planned -> Production
        if (data.status === 'PARTIAL_DELIVERY') currentStep = 5; // Partial -> Delivery
        if (data.status === 'COMPLETED') currentStep = 6;
        
        stepsItems = [
            { title: 'Báo Giá', icon: <SolutionOutlined /> },
            { title: 'Xác Nhận & Cọc', icon: <DollarOutlined /> },
            { title: 'Duyệt Mẫu', icon: <FileDoneOutlined /> },
            { title: 'Sản Xuất', icon: <AppstoreAddOutlined /> },
            { title: 'Xong SX', icon: <CheckCircleOutlined /> },
            { title: 'Giao Hàng', icon: <CarOutlined /> },
            { title: 'Hoàn Tất', icon: <DollarOutlined /> }
        ];
    }

    const visibleComments = (data.comments || []).filter((c: any) => c.sender_type === 'CUSTOMER' || c.is_visible);

    // --- CẤU HÌNH CỘT BẢNG MỚI: CỘT SẢN PHẨM RỘNG HƠN ---
    const columns = [
        {
            title: '#',
            key: 'index',
            width: 40,
            align: 'center' as const,
            render: (_: any, __: any, index: number) => <span style={{ color: '#999' }}>{index + 1}</span>
        },
        {
            title: 'Hình',
            key: 'image',
            width: 120,
            align: 'center' as const,
            render: (_: any, r: any) => {
                const rawUrl = r.image_url || r.sample_image || r.product?.image_url;
                if (!rawUrl) return <div style={{ color: '#ccc', fontSize: 10, textAlign: 'center' }}>No Img</div>;

                let finalSrc = rawUrl;
                let isImage = false;

                // 1. Handle Google Drive
                if (rawUrl.includes('drive.google.com')) {
                    let id = '';
                    try {
                        const urlObj = new URL(rawUrl);
                        if (urlObj.pathname.includes('/d/')) {
                            const match = rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
                            if (match && match[1]) id = match[1];
                        } else if (urlObj.searchParams.has('id')) {
                            id = urlObj.searchParams.get('id') || '';
                        }
                    } catch (e) {
                        // Fallback regex if URL parsing fails
                        const match = rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
                        if (match && match[1]) id = match[1];
                    }

                    if (id) {
                        // Use thumbnail endpoint for reliable image rendering
                        finalSrc = `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
                        isImage = true;
                    }
                }
                // 2. Handle Google User Content (already direct)
                else if (rawUrl.includes('googleusercontent.com')) {
                    isImage = true;
                }
                // 3. Handle Normal Images
                else {
                    if (rawUrl.startsWith('/api/files/')) finalSrc = `${API_URL.replace(/\/api\/?$/, '')}${rawUrl}`;
                    else if (!rawUrl.startsWith('http') && !rawUrl.startsWith('data:')) finalSrc = `${API_URL}${rawUrl}`;
                    isImage = !!(rawUrl.match(/\.(jpeg|jpg|gif|png|webp|bmp)(?:\?.*)?$/i) || rawUrl.startsWith('data:image'));
                }

                // Force isImage true if we detected Drive link
                if (rawUrl.includes('drive.google.com')) isImage = true;
                return (
                    <div style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                        {isImage ? (
                            <Watermark {...getWatermarkProps('rgba(0,0,0,0.15)', 14)}>
                                <img
                                    src={finalSrc}
                                    alt="product"
                                    style={{ width: 100, height: 100, objectFit: 'cover', borderRadius: 4, cursor: 'pointer', border: '1px solid #eee', display: 'block' }}
                                    onClick={() => handlePreview(finalSrc)}
                                    onError={(e) => {
                                        (e.target as HTMLImageElement).style.display = 'none';
                                        (e.target as HTMLImageElement).onerror = null;
                                    }}
                                />
                            </Watermark>
                        ) : (
                            <a href={finalSrc} target="_blank" rel="noopener noreferrer">
                                <LinkOutlined style={{ fontSize: 18, color: '#272F72' }} />
                            </a>
                        )}
                        
                        {r.customer_note && (
                            <div style={{ width: '100%', padding: '6px', background: '#fffbe6', border: '1px dashed #ffe58f', borderRadius: 4, textAlign: 'left', display: 'flex', gap: 4, alignItems: 'flex-start' }}>
                                <PushpinOutlined style={{ color: '#d46b08', marginTop: 2 }} />
                                <div style={{ fontSize: 11, color: '#d46b08', whiteSpace: 'pre-wrap', fontStyle: 'italic', flex: 1 }}>
                                    {r.customer_note}
                                </div>
                            </div>
                        )}
                    </div>
                );
            }
        },
        {
            title: 'Tên Sản Phẩm',
            key: 'product_name',
            width: 170,
            render: (_: unknown, item: any) => <strong>{portalProductName(item)}</strong>,
        },
        {
            title: 'Mô tả Sản Phẩm',
            key: 'product_details',
            width: 280,
            render: (_: any, r: any) => {
                const imgUrl = r.image_url || r.sample_image || r.product?.image_url;
                const isImage = imgUrl && (imgUrl.match(/\.(jpeg|jpg|gif|png)$/i) || imgUrl.includes('drive.google.com') || imgUrl.includes('googleusercontent.com'));

                // Helper to convert Google Drive link to Direct Link
                const getDirectLink = (url: string) => {
                    if (!url) return '';
                    if (url.includes('drive.google.com')) {
                        let id = '';
                        try {
                            const urlObj = new URL(url);
                            if (urlObj.pathname.includes('/d/')) {
                                const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
                                if (match && match[1]) id = match[1];
                            } else if (urlObj.searchParams.has('id')) {
                                id = urlObj.searchParams.get('id') || '';
                            }
                        } catch (e) {
                            const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
                            if (match && match[1]) id = match[1];
                        }
                        if (id) return `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
                    }
                    return url;
                };

                const finalSrc = getDirectLink(imgUrl!);

                const customerDesc = r.product?.customer_description;
                return (
                    <div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>

                                {/* Auto-detect tags based on SKU or Type */}
                                {r.product?.product_type === 'COMBO' && <Tag color="geekblue" style={{ margin: 0, borderRadius: 4, fontSize: 10, fontWeight: 600 }}>COMBO</Tag>}
                                {(r.sku?.includes('TUI') || r.sku?.includes('PHU_KIEN')) && <Tag>PHỤ KIỆN</Tag>}
                            </div>

                            {/* --- BODY: Description --- */}
                            {!customerDesc ? (
                                <div style={{ fontSize: 12, color: '#8c8c8c', fontStyle: 'italic' }}>Chưa có mô tả chi tiết</div>
                            ) : (
                                <div style={{ background: '#fff', padding: '4px 0' }}>
                                    {/<\/?[a-z][\s\S]*>/i.test(customerDesc) ? (
                                        <SafeHtml profile="rich" className="html-desc-container" html={customerDesc} style={{ fontSize: 13, color: '#666', lineHeight: 1.5 }} />
                                    ) : (
                                        customerDesc.split('\n').map((line: string, idx: number) => {
                                            const cleanLine = line.trim();
                                            if (!cleanLine) return null;

                                            // Regex to capture Combo Item: "• Name (xQty) - [Desc]"
                                            const comboMatch = cleanLine.match(/^•\s*(.*?)\s*\(x([\d\.]+)\)(?:\s*-\s*(.*))?$/);

                                            if (comboMatch) {
                                                const [_, name, qty, trailingDesc] = comboMatch;
                                                return (
                                                    <div key={idx} style={{ marginTop: idx > 0 ? 8 : 0, paddingTop: idx > 0 ? 8 : 0, borderTop: idx > 0 ? '1px dashed #e8e8e8' : 'none' }}>
                                                        {trailingDesc && (
                                                            <div style={{ paddingLeft: 16, marginTop: 2, display: 'flex', alignItems: 'baseline', gap: 4 }}>
                                                                <span style={{ fontSize: 14, color: '#999', lineHeight: 1 }}>.</span>
                                                                <span style={{ fontSize: 13, color: '#666', fontStyle: 'italic', lineHeight: 1.4 }}>{trailingDesc}</span>
                                                            </div>
                                                        )}
                                                    </div>
                                                );
                                            }

                                            // Regular line (or subsequent lines of a combo item description)
                                            return (
                                                <div key={idx} style={{ paddingLeft: 16, marginTop: 2, display: 'flex', alignItems: 'baseline', gap: 4 }}>
                                                    <span style={{ fontSize: 14, color: '#999', lineHeight: 1 }}>.</span>
                                                    <span style={{ fontSize: 13, color: '#666', fontStyle: 'italic', lineHeight: 1.4 }}>{cleanLine.replace(/^[•-]\s*/, '')}</span>
                                                </div>
                                            );
                                        })
                                    )}
                                </div>
                            )}

                            {data.status === 'QUOTATION' && r.price_ranges && Array.isArray(r.price_ranges) && r.price_ranges.length > 0 && (
                                <div style={{ marginTop: 6, padding: '6px 8px', background: '#fffbe6', border: '1px dashed #ffe58f', borderRadius: 4, display: 'inline-block' }}>
                                    <div style={{ fontSize: 12, fontWeight: 600, color: '#d46b08', marginBottom: 4 }}>Tùy chọn mua nhiều:</div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                        {r.price_ranges.map((pr: any, i: number) => (
                                            <Tag key={i} color="orange" style={{ margin: 0, fontSize: 12 }}>{pr.quantity} cái: {Number(pr.unit_price).toLocaleString()}đ/cái</Tag>
                                        ))}
                                    </div>
                                </div>
                            )}



                        </div>
                    </div>

                );
            }
        },
        {
            title: 'ĐVT',
            dataIndex: 'unit',
            width: 50,
            align: 'center' as const,
            render: (t: any, r: any) => <span style={{ color: '#666' }}>{r.product?.unit || 'Cái'}</span>
        },
        {
            title: 'SL',
            dataIndex: 'quantity',
            width: 50,
            align: 'center' as const,
            render: (v: any) => <b style={{ fontSize: 14 }}>{Number(v)}</b>
        },
        {
            title: 'Đơn Giá',
            dataIndex: 'unit_price',
            width: 90,
            align: 'right' as const,
            render: (v: any) => <span style={{ color: '#555' }}>{formatCurrencyVND(Number(v))}</span>
        },
        {
            title: 'Thành Tiền',
            dataIndex: 'subtotal',
            width: 110,
            align: 'right' as const,
            render: (v: any) => <b style={{ fontSize: 14, color: '#1f1f1f' }}>{formatCurrencyVND(Number(v))}</b>
        }
    ];

    return (
        <div className="portal-quote">
            <div className="portal-shell">
                <header className="portal-header">
                    <div>
                        <strong>{bankInfo.companyName || 'ERP4U'}</strong>
                        <h1>{header.title} #{data.order_code} {version}</h1>
                        <div>{data.customer_name || data.customer?.name || 'Khách lẻ'}</div>
                        {data.order_date && <div>{header.dateLabel} {dayjs(data.order_date).format('DD/MM/YYYY')}</div>}
                    </div>
                    <strong className="portal-status">{portalStatus(data.status, decision)}</strong>
                </header>
                {receipt && (
                    <section className="portal-receipt" role="status">
                        <strong><CheckCircleOutlined /> Biên nhận xác nhận báo giá {receipt.version != null && `v${receipt.version}`}</strong>
                        <div>Đã xác nhận lúc {dayjs(receipt.time).format('HH:mm:ss DD/MM/YYYY')} · Tổng cộng {formatCurrencyVND(receipt.amount)}</div>
                    </section>
                )}
                {!data.is_design_order && (
                    <section className="portal-summary">
                        <h2>Tóm tắt chi phí</h2>
                        {totals.discountAmount > 0 && <>
                            <div>Tiền hàng <b>{formatCurrencyVND(totals.itemsSubtotal)}</b></div>
                            <div>Giảm giá <b>−{formatCurrencyVND(totals.discountAmount)}</b></div>
                        </>}
                        <div>Trước thuế <b>{formatCurrencyVND(totals.taxableAmount)}</b></div>
                        <div>Thuế GTGT ({Number(data.vat_rate || 0)}%) <b>{formatCurrencyVND(totals.vatAmount)}</b></div>
                        <div>Phí vận chuyển <b>{formatCurrencyVND(totals.shippingFee)}</b></div>
                        <div className="portal-total">Tổng cộng <b>{formatCurrencyVND(totals.totalAmount)}</b></div>
                    </section>
                )}
                {canRespond && (
                    <div className="portal-actions no-print">
                        <Button danger disabled={sending} onClick={() => handleAction('REJECT')}>Từ chối</Button>
                        <Button type="primary" disabled={sending} onClick={() => handleAction('ACCEPT')}>
                            {data.is_design_order ? 'Duyệt thiết kế' : 'Xác nhận'}
                        </Button>
                    </div>
                )}
                <details className="portal-panel no-print">
                    <summary>In và chia sẻ</summary>
                    <Space wrap>
                        <Button icon={<LinkOutlined />} onClick={() => { navigator.clipboard.writeText(window.location.href); message.success('Đã sao chép liên kết'); }}>Sao chép liên kết</Button>
                        <PrintButton portal data={data} type={isOrder ? 'SALES_INVOICE' : 'QUOTATION'} />
                        <PrintButton portal data={data} type="POS_RECEIPT" />
                        <Button onClick={handlePrintWithoutTotal}>B2B không tổng tiền</Button>
                    </Space>
                </details>
                {(isOrder || data.is_design_order) && data.status !== 'CANCELLED' && <>
                {/* STATUS BAR */}
                <Card bordered={false} style={{ marginBottom: 24, boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                    <Steps
                        current={currentStep}
                        size="small"
                        direction={isMobile ? "vertical" : "horizontal"} // <--- Vertical on Mobile
                        items={stepsItems}
                    />
                </Card>
                </>}

                {/* --- DETAILS ROW: TABLE --- */}
                <Row gutter={24}>
                    <Col span={24}>
                        <Card title={<span style={{ fontWeight: 700, fontSize: 16 }}>{data.is_design_order ? 'Chi Tiết Đơn Thiết Kế & Bản Demo' : (isOrder ? 'Chi Tiết Đơn Hàng' : 'Chi Tiết Báo Giá')}</span>} bordered={false} style={{ marginBottom: 20, boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>

                            {isMobile || data.is_design_order ? (
                                // MOBILE LIST VIEW or DESIGN ORDER VIEW
                                <List
                                    dataSource={data.items}
                                    rowKey="id"
                                    renderItem={(item: any, index: number) => {
                                        // Re-use logic for image
                                        // Fix: Check item.image_url first (Snapshot/Custom Link), then sample_image, then product.image_url
                                        const rawUrl = item.image_url || item.sample_image || item.product?.image_url;
                                        let finalSrc = rawUrl;
                                        let isImage = false;

                                        if (rawUrl && rawUrl.includes('drive.google.com')) {
                                            let id = '';
                                            try {
                                                const urlObj = new URL(rawUrl);
                                                if (urlObj.pathname.includes('/d/')) {
                                                    const match = rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
                                                    if (match && match[1]) id = match[1];
                                                } else if (urlObj.searchParams.has('id')) {
                                                    id = urlObj.searchParams.get('id') || '';
                                                }
                                            } catch (e) {
                                                const match = rawUrl.match(/\/d\/([a-zA-Z0-9_-]+)/);
                                                if (match && match[1]) id = match[1];
                                            }

                                            if (id) {
                                                finalSrc = `https://drive.google.com/thumbnail?id=${id}&sz=w1000`;
                                                isImage = true;
                                            }
                                        } else if (rawUrl && rawUrl.includes('googleusercontent.com')) { isImage = true; }
                                        else if (rawUrl && (rawUrl.match(/\.(jpeg|jpg|gif|png|webp|bmp)(?:\?.*)?$/i) || rawUrl.startsWith('data:image'))) {
                                            if (rawUrl.startsWith('/api/files/')) finalSrc = `${API_URL.replace(/\/api\/?$/, '')}${rawUrl}`;
                                            else if (!rawUrl.startsWith('http') && !rawUrl.startsWith('data:')) finalSrc = `${API_URL}${rawUrl}`;
                                            isImage = true;
                                        }

                                        return (
                                            <Card
                                                size="small"
                                                style={{ marginBottom: 16, borderRadius: 12, border: '1px solid #f0f0f0', boxShadow: '0 4px 16px rgba(0,0,0,0.04)' }}
                                                bodyStyle={{ padding: 16 }}
                                            >
                                                <div className="portal-item">
                                                    {/* Image */}
                                                    {rawUrl && <div style={{ width: 100, height: 100, flexShrink: 0, borderRadius: 8, overflow: 'hidden', border: '1px solid #e8e8e8', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
                                                        {isImage ? (
                                                            <Watermark {...getWatermarkProps('rgba(0,0,0,0.15)', 10)}>
                                                                <img
                                                                    src={finalSrc} alt="prod"
                                                                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', cursor: 'pointer' }}
                                                                    onClick={() => handlePreview(finalSrc)}
                                                                />
                                                            </Watermark>
                                                        ) : <div style={{ width: '100%', height: '100%', background: '#fafafa', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ccc' }}><ShopOutlined /></div>}
                                                    </div>}

                                                    {/* Content */}
                                                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                                                        <div style={{ fontWeight: 700, fontSize: 15, color: '#1f1f1f', marginBottom: 6, lineHeight: 1.4 }}>
                                                            {portalProductName(item)}
                                                        </div>
                                                        <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                                                            {item.sku && <Tag bordered={false} color="default" style={{ margin: 0, fontSize: 11, background: '#f5f5f5' }}>{item.sku}</Tag>}
                                                            {item.variant_color && <Tag bordered={false} color="processing" style={{ margin: 0, fontSize: 11 }}>Màu: {item.variant_color}</Tag>}
                                                        </div>
                                                        
                                                        {item.product?.customer_description && (
                                                            <div style={{ background: '#f9f9f9', padding: '8px 10px', borderRadius: 8, fontSize: 12, color: '#595959', marginBottom: 12, border: '1px solid #f0f0f0', overflow: 'hidden' }}>
                                                                {/<\/?[a-z][\s\S]*>/i.test(item.product.customer_description) ? (
                                                                    <SafeHtml profile="rich" className="html-desc-container" html={item.product.customer_description} style={{ lineHeight: 1.5 }} />
                                                                ) : (
                                                                    item.product.customer_description.split('\n').map((line: string, idx: number) => {
                                                                        const cleanLine = line.trim();
                                                                        if (!cleanLine) return null;
                                                                        return (
                                                                            <div key={idx} style={{ display: 'flex', gap: 6, marginBottom: 4, alignItems: 'flex-start' }}>
                                                                                <span style={{ color: '#bfbfbf', fontSize: 14, lineHeight: 1.2 }}>•</span>
                                                                                <span style={{ lineHeight: 1.4 }}>{cleanLine.replace(/^[•-]\s*/, '')}</span>
                                                                            </div>
                                                                        );
                                                                    })
                                                                )}
                                                            </div>
                                                        )}

                                                        {data.status === 'QUOTATION' && item.price_ranges && Array.isArray(item.price_ranges) && item.price_ranges.length > 0 && (
                                                            <div style={{ marginBottom: 12, padding: '8px 10px', background: '#fffbe6', border: '1px dashed #ffe58f', borderRadius: 8 }}>
                                                                <div style={{ fontSize: 11, fontWeight: 700, color: '#d48806', marginBottom: 6 }}>Tùy chọn mua nhiều:</div>
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                                                    {item.price_ranges.map((pr: any, i: number) => (
                                                                        <Tag key={i} color="warning" bordered={false} style={{ margin: 0, fontSize: 12, fontWeight: 600 }}>{pr.quantity} cái: {Number(pr.unit_price).toLocaleString()}đ/c</Tag>
                                                                    ))}
                                                                </div>
                                                            </div>
                                                        )}
                                                        
                                                        <div style={{ marginTop: 'auto' }}>
                                                            {!data.is_design_order && (
                                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', alignItems: 'center', background: '#f0f5ff', padding: '10px 12px', borderRadius: 8, border: '1px solid #d6e4ff' }}>
                                                                    <div style={{ fontSize: 13, color: '#555' }}>
                                                                        <span style={{ fontSize: 16, fontWeight: 800, color: '#1d39c4' }}>{Number(item.quantity)}</span> <span style={{ color: '#8c8c8c', margin: '0 4px' }}>×</span> <span style={{ fontWeight: 600 }}>{formatCurrencyVND(Number(item.unit_price))}</span>
                                                                    </div>
                                                                    <div style={{ fontWeight: 800, fontSize: 16, color: '#272F72' }}>
                                                                        {formatCurrencyVND(Number(item.subtotal))}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    </div>
                                                </div>
                                                {item.customer_note && (
                                                    <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px dashed #f0f0f0', display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                                                        <PushpinOutlined style={{ color: '#faad14', marginTop: 2 }} />
                                                        <div style={{ fontSize: 12, color: '#d48806', fontStyle: 'italic', flex: 1, whiteSpace: 'pre-wrap' }}>
                                                            {item.customer_note}
                                                        </div>
                                                    </div>
                                                )}
                                            </Card>
                                        );
                                    }}
                                />
                            ) : (
                                // DESKTOP TABLE VIEW
                                <Table
                                    dataSource={data.items}
                                    columns={columns}
                                    rowKey="id"
                                    pagination={false}
                                    bordered={false}
                                    scroll={{ x: 1040 }}
                                    className="quote-table"

                                />
                            )}

                            {data.note && <details className="portal-panel">
                                <summary>Ghi chú gửi khách</summary>
                                <div style={{ whiteSpace: 'pre-line' }}>{data.note}</div>
                            </details>}
                            {data.terms_content && <details className="portal-panel">
                                <summary>Điều khoản</summary>
                                <div style={{ whiteSpace: 'pre-line' }}>{data.terms_content}</div>
                            </details>}

                            {/* SAMPLE IMAGES SLIDESHOW */}
                            {data.approved_sample_images && data.approved_sample_images.length > 0 && (
                                <div style={{ marginTop: 30, background: '#f0f5ff', padding: '20px', borderRadius: 8, border: '1px solid #adc6ff' }}>
                                    <div style={{ fontWeight: 700, marginBottom: 15, fontSize: 14, color: '#1d39c4', display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <EyeOutlined /> Mẫu Sản Xuất Đã Duyệt
                                    </div>
                                    <div style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 10 }}>
                                        {data.approved_sample_images.map((url: string, index: number) => {
                                            // Convert Google Drive URLs
                                            let imgSrc = url;
                                            const driveMatch = url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
                                            if (driveMatch) {
                                                imgSrc = `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w1000`;
                                            }
                                            const openMatch = url.match(/[?&]id=([a-zA-Z0-9_-]+)/);
                                            if (openMatch) {
                                                imgSrc = `https://drive.google.com/thumbnail?id=${openMatch[1]}&sz=w1000`;
                                            } else if (url.startsWith('/api/files/')) {
                                                imgSrc = `${API_URL.replace(/\/api\/?$/, '')}${url}`;
                                            }
                                            return (
                                                <div
                                                    key={index}
                                                    style={{
                                                        width: isMobile ? 200 : 250,
                                                        height: isMobile ? 150 : 200,
                                                        flexShrink: 0,
                                                        borderRadius: 8,
                                                        overflow: 'hidden',
                                                        background: '#fff',
                                                        border: '2px solid #91caff',
                                                        cursor: 'pointer'
                                                    }}
                                                    onClick={() => handlePreview(imgSrc)}
                                                >
                                                    <Watermark {...getWatermarkProps('rgba(0,0,0,0.2)', 16)}>
                                                        <img
                                                            src={imgSrc}
                                                            alt={`Mẫu ${index + 1}`}
                                                            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                                            onError={(e) => {
                                                                const target = e.target as HTMLImageElement;
                                                                target.style.display = 'none';
                                                                if (target.parentElement && target.parentElement.parentElement) {
                                                                    target.parentElement.parentElement.innerHTML = '<div style="color:#999;text-align:center;padding:20px;font-size:12px;">Lỗi tải hình</div>';
                                                                }
                                                            }}
                                                        />
                                                    </Watermark>
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <div style={{ fontSize: 12, color: '#597ef7', marginTop: 5, textAlign: 'center' }}>
                                        {data.approved_sample_images.length} hình mẫu • Click để xem lớn
                                    </div>
                                </div>
                            )}
                        </Card>
                    </Col>
                </Row>
                <details className="portal-panel">
                    <summary>Thông tin khách hàng và thanh toán</summary>
                    {/* --- INFO ROW: CUSTOMER / VAT / PAYMENT --- */}
                    <Row gutter={24} style={{ marginBottom: 24 }}>
                        <Col xs={24} lg={data.is_design_order ? 12 : 8}>
                            <Card title={<span><UserOutlined /> Thông Tin Khách Hàng</span>} bordered={false} style={{ height: '100%', boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                                <Descriptions column={1} size="small" labelStyle={{ color: '#888' }} contentStyle={{ fontWeight: 500 }}>
                                    <Descriptions.Item label="Đơn vị">{data.customer_name || data.customer?.name || 'Khách lẻ'}</Descriptions.Item>
                                    {!data.is_design_order && <Descriptions.Item label="Người nhận">{data.receiver_name || data.customer?.contacts?.[0]?.full_name || data.customer?.name || '-'}</Descriptions.Item>}
                                    <Descriptions.Item label="SĐT">{maskPhone(data.receiver_phone || data.customer?.contacts?.[0]?.phone || data.customer?.phone)}</Descriptions.Item>
                                    {!data.is_design_order && <Descriptions.Item label="Địa chỉ">{data.shipping_address || data.customer?.address || '-'}</Descriptions.Item>}
                                </Descriptions>
                            </Card>
                        </Col>
                        
                        {/* Hide VAT and Payment info if it is a Design Order */}
                        {!data.is_design_order && (
                            <>
                            <Col xs={24} lg={8}>
                                <Card title={<span><ShopOutlined /> Thông Tin Xuất Hóa Đơn</span>} bordered={false} style={{ height: '100%', boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                                    <Descriptions column={1} size="small" labelStyle={{ color: '#888' }} contentStyle={{ fontWeight: 500 }}>
                                        <Descriptions.Item label="Công ty">{data.customer?.legal_name || data.vat_company_name || data.customer?.name || '-'}</Descriptions.Item>
                                        <Descriptions.Item label="MST">{data.customer?.tax_code || data.vat_tax_code || '-'}</Descriptions.Item>
                                        <Descriptions.Item label="Địa chỉ">{data.customer?.legal_address || data.vat_address || data.customer?.address || '-'}</Descriptions.Item>
                                        {(data.vat_email || data.customer?.einvoice_email) && <Descriptions.Item label="Email nhận HĐ">{data.vat_email || data.customer.einvoice_email}</Descriptions.Item>}
                                        {(() => {
                                            const invoiceList = Array.isArray(data.vat_invoice_data) 
                                                ? data.vat_invoice_data 
                                                : (data.vat_invoice_data?.ikey ? [data.vat_invoice_data] : []);
                                            
                                            if (invoiceList.length > 0) {
                                                return invoiceList.map((inv: any, idx: number) => (
                                                    <React.Fragment key={inv.ikey || idx}>
                                                        <Descriptions.Item label={`Hóa đơn ${invoiceList.length > 1 ? `#${idx + 1}` : ''}`}>
                                                            <Space direction="vertical" size={2}>
                                                                <div>
                                                                    <span>Số HĐ: <b>{inv.invoiceNo || 'Bản nháp'}</b></span>
                                                                    {inv.lookupCode && <span style={{ marginLeft: 10 }}>Mã tra cứu: <b>{inv.lookupCode}</b></span>}
                                                                </div>
                                                                <div>
                                                                    <span>Ngày: {formatInvoiceDate(inv.issueDate || inv.issuedAt)}</span>
                                                                    <span style={{ marginLeft: 10 }}>
                                                                        {inv.invoiceStatus === 0 && <Tag color="orange">Bản nháp</Tag>}
                                                                        {inv.invoiceStatus === 1 && <Tag color="blue">Đã ký</Tag>}
                                                                        {inv.invoiceStatus === 2 && <Tag color="green">Đã khai thuế</Tag>}
                                                                        {inv.invoiceStatus > 2 && <Tag color="red">Đã hủy/Thay thế</Tag>}
                                                                    </span>
                                                                </div>
                                                                {inv.linkView && (
                                                                    <div style={{ marginTop: 4 }}>
                                                                        <Button
                                                                            type="primary"
                                                                            size="small"
                                                                            icon={<FilePdfOutlined />}
                                                                            onClick={() => window.open(inv.linkView, '_blank')}
                                                                            style={{ padding: '0 12px' }}
                                                                        >
                                                                            Xem Hóa Đơn Điện Tử
                                                                        </Button>
                                                                    </div>
                                                                )}
                                                            </Space>
                                                        </Descriptions.Item>
                                                    </React.Fragment>
                                                ));
                                            }

                                            if (data.vat_invoice_link) {
                                                return (
                                                    <Descriptions.Item label="Hóa đơn">
                                                        <Button
                                                            type="link"
                                                            size="small"
                                                            icon={<FilePdfOutlined />}
                                                            onClick={() => window.open(data.vat_invoice_link, '_blank')}
                                                            style={{ padding: 0 }}
                                                        >
                                                            Xem/Tải Hóa Đơn
                                                        </Button>
                                                    </Descriptions.Item>
                                                );
                                            }

                                            return (
                                                <Descriptions.Item label="Hóa đơn">
                                                    <span style={{ color: '#aaa', fontStyle: 'italic' }}>Chưa xuất hóa đơn</span>
                                                </Descriptions.Item>
                                            );
                                        })()}
                                    </Descriptions>
                                </Card>
                            </Col>
                            <Col xs={24} lg={8}>
                                <Card title={<span><CreditCardOutlined /> Thông Tin Thanh Toán</span>} bordered={false} style={{ height: '100%', boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                                {/* DEPOSIT REQUIREMENT */}
                                {Number(data.deposit_amount) > 0 && (
                                    <div style={{ background: '#f9f0ff', padding: 10, borderRadius: 8, border: '1px solid #d3adf7', textAlign: 'center', marginBottom: 10 }}>
                                        <div style={{ color: '#722ed1', fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }}>Cần đặt cọc ({data.deposit_percent || 0}%)</div>
                                        <div style={{ fontSize: 18, fontWeight: '700', color: '#531dab' }}>{Number(data.deposit_amount).toLocaleString()} ₫</div>
                                    </div>
                                )}

                                {Number(data.paid_amount) > 0 && (
                                    <div style={{ background: '#f0f5ff', padding: 8, borderRadius: 8, border: '1px solid #adc6ff', textAlign: 'center', marginBottom: 8 }}>
                                        <div style={{ color: '#2f54eb', fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }}>Đã thanh toán</div>
                                        <div style={{ fontSize: 18, fontWeight: '700', color: '#1d39c4' }}>{Number(data.paid_amount).toLocaleString()} ₫</div>
                                    </div>
                                )}

                                <div style={{ background: '#f6ffed', padding: 10, borderRadius: 8, border: '1px solid #b7eb8f', textAlign: 'center', marginBottom: 10 }}>
                                    <div style={{ color: '#52c41a', fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }}>Cần thanh toán</div>
                                    <div style={{ fontSize: 20, fontWeight: '800', color: '#389e0d' }}>{Math.max(0, resolveOrderDisplayTotals(data).totalAmount - Math.round(Number(data.paid_amount) || 0)).toLocaleString()} ₫</div>
                                </div>
                                {bankInfo.hasBankInfo ? (
                                    <div style={{ fontSize: 13, lineHeight: 1.6 }}>
                                        {bankInfo.bankName && <div><b>{bankInfo.bankName}</b></div>}
                                        <div>STK: <span style={{ fontFamily: 'monospace', background: '#f0f0f0', padding: '0 4px' }}>{bankInfo.bankAccount}</span></div>
                                        {bankInfo.bankHolder && <div>Chủ TK: {bankInfo.bankHolder}</div>}
                                        <div>Nội dung: <b>{data.order_code}</b></div>
                                    </div>
                                ) : (
                                    <div style={{ padding: '6px 8px', background: '#fffbe6', borderRadius: 4, color: '#d48806', fontSize: 12 }}>
                                        {bankInfo.reminderMessage}
                                    </div>
                                )}
                            </Card>
                        </Col>
                        </>
                        )}
                    </Row>
                </details>
                {/* --- CONTRACT SECTION --- */}
                {data.contract_html && data.contract_status !== 'DRAFT' && data.contract_variables?.is_contract_visible !== false && (
                    <Row gutter={24} style={{ marginBottom: 24 }}>
                        <Col span={24}>
                            <Card
                                title={<span style={{ fontWeight: 700, fontSize: 16 }}><SolutionOutlined /> Nội Dung Hợp Đồng / Biên Bản</span>}
                                bordered={false}
                                style={{ boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}
                                extra={
                                    <Button type="primary" icon={<SendOutlined />} onClick={() => {
                                        const el = document.getElementById('thao-luan-section');
                                        if (el instanceof HTMLDetailsElement) el.open = true;
                                        el?.scrollIntoView({ behavior: 'smooth' });
                                    }}>
                                        Ghi chú / Phản hồi
                                    </Button>
                                }
                            >
                                <SafeHtml
                                    profile="rich"
                                    html={fixContractImageUrls(data.contract_html)}
                                    style={{
                                        background: '#fff',
                                        padding: isMobile ? '15px' : '40px 60px',
                                        maxHeight: '600px',
                                        overflowY: 'auto',
                                        border: '1px solid #d9d9d9',
                                        borderRadius: 8,
                                        fontFamily: '"Times New Roman", Times, serif',
                                        fontSize: '12pt',
                                        lineHeight: 1.5,
                                        color: '#000'
                                    }}
                                />
                            </Card>
                        </Col>
                    </Row>
                )}

                {/* --- BOTTOM ROW: COMMENTS & HISTORY --- */}
                <Row gutter={24}>
                    <Col xs={24} lg={12}>
                        <details id="thao-luan-section" className="portal-panel">
                            <summary>Trao đổi với bên bán ({visibleComments.length})</summary>
                            <div style={{ height: 300, overflowY: 'auto', padding: 20, background: '#f9f9f9' }}>
                                <List dataSource={visibleComments} renderItem={(item: any) => (
                                    <div style={{ display: 'flex', gap: 10, marginBottom: 15, flexDirection: item.sender_type === 'CUSTOMER' ? 'row-reverse' : 'row' }}>
                                        <Avatar style={{ backgroundColor: item.sender_type === 'CUSTOMER' ? '#87d068' : '#272F72' }} icon={item.sender_type === 'CUSTOMER' ? <UserOutlined /> : <SolutionOutlined />} />
                                        <div style={{ maxWidth: '80%' }}>
                                            <div style={{ fontSize: 11, color: '#999', marginBottom: 2, textAlign: item.sender_type === 'CUSTOMER' ? 'right' : 'left' }}>
                                                {item.sender_name} • {dayjs(item.created_at).format('HH:mm DD/MM')}
                                            </div>
                                            <div style={{
                                                padding: '8px 12px',
                                                background: item.sender_type === 'CUSTOMER' ? '#d9f7be' : '#fff',
                                                borderRadius: 8,
                                                boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                                                color: '#333',
                                                position: 'relative'
                                            }}>
                                                <SafeHtml html={item.content} />
                                                {item.sender_type === 'CUSTOMER' && (
                                                    <Button
                                                        type="text"
                                                        size="small"
                                                        danger
                                                        onClick={() => handleDeleteComment(item.id)}
                                                        style={{
                                                            position: 'absolute',
                                                            top: -8,
                                                            right: -8,
                                                            background: '#fff',
                                                            borderRadius: '50%',
                                                            padding: '2px 6px',
                                                            boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
                                                            fontSize: 10
                                                        }}
                                                    >
                                                        Thu hồi
                                                    </Button>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )} />
                                {visibleComments.length === 0 && <Empty description="Chưa có tin nhắn nào" image={Empty.PRESENTED_IMAGE_SIMPLE} />}
                            </div>
                            <div style={{ padding: 15, background: '#fff', borderTop: '1px solid #f0f0f0' }}>
                                <div style={{ display: 'flex', gap: 10 }}>
                                    <ReactQuill
                                        theme="snow"
                                        value={commentText}
                                        onChange={setCommentText}
                                        placeholder="Nhập tin nhắn..."
                                        style={{ background: 'white', flex: 1, minWidth: 0 }}
                                        modules={{
                                            toolbar: [
                                                ['bold', 'italic', 'underline'],
                                                [{ 'list': 'ordered' }, { 'list': 'bullet' }],
                                                ['clean']
                                            ]
                                        }}
                                    />
                                    <Button aria-label="Gửi tin nhắn" type="primary" icon={<SendOutlined />} onClick={handleSendComment} />
                                </div>
                            </div>
                        </details>
                    </Col>

                    <Col xs={24} lg={12}>
                        <details className="portal-panel">
                            <summary>Giao hàng</summary>
                            {data.delivery_date && <p>Ngày giao hàng {dayjs(data.delivery_date).format('DD/MM/YYYY')}</p>}
                            {data.shipping_address && <p>Địa chỉ nhận hàng · {data.shipping_address}</p>}
                            {data.shipping_carrier && <p>Đơn vị vận chuyển · {data.shipping_carrier}</p>}
                            {data.tracking_code && <p>Mã vận đơn · {data.tracking_code}</p>}
                            {!data.delivery_date && !data.shipping_address && !data.shipping_carrier && !data.tracking_code && !data.deliveries?.length && <p>Chưa có thông tin giao hàng.</p>}
                        {data.deliveries && data.deliveries.length > 0 && (
                            <Card title={<span><CarOutlined /> Lịch Sử Giao Hàng</span>} size="small" style={{ marginBottom: 20, boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                                {isMobile ? (
                                    <List dataSource={data.deliveries} renderItem={(r: any) => (
                                        <div style={{ padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                                                <span style={{ fontWeight: 700, color: '#272F72' }}>{r.code}</span>
                                                <span style={{ fontSize: 12, color: '#999' }}>{dayjs(r.delivery_date).format('DD/MM/YY')}</span>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                                                <Tag color={r.status === 'SHIPPED' ? 'green' : 'orange'}>{r.status === 'SHIPPED' ? 'Đã Giao' : 'Đang Giao'}</Tag>
                                            </div>
                                            <div style={{ background: '#fafafa', padding: 8, borderRadius: 4, fontSize: 12 }}>
                                                {r.items?.map((item: any, idx: number) => {
                                                    const p = data.items.find((x: any) => x.sku === item.sku);
                                                    const name = p ? portalProductName(p) : item.sku;
                                                    return (
                                                        <div key={idx} style={{ display: 'flex', justifyContent: 'space-between' }}>
                                                            <span>{name}</span>
                                                            <b>x{item.quantity}</b>
                                                        </div>
                                                    )
                                                })}
                                            </div>
                                            <div style={{ marginTop: 8, fontSize: 12, color: '#555' }}>
                                                <div><UserOutlined /> {r.contact_name || '-'} {r.contact_phone ? `- ${r.contact_phone}` : ''}</div>
                                                <div style={{ color: '#888', marginTop: 2 }}><PushpinOutlined /> {r.delivery_address || '-'}</div>
                                            </div>
                                        </div>
                                    )} />
                                ) : (
                                    <Table scroll={{ x: "max-content" }}
                                        dataSource={data.deliveries}
                                        rowKey="id"
                                        pagination={false}
                                        size="small"
                                        columns={[
                                            { title: 'Ngày', width: 90, align: 'center', render: (r: any) => dayjs(r.delivery_date).format('DD/MM/YY') },
                                            { title: 'Mã Phiếu', width: 100, dataIndex: 'code', render: (t: string) => <div style={{ fontWeight: 700, color: '#272F72' }}>{t}</div> },
                                            {
                                                title: 'Trạng thái', width: 90, align: 'center',
                                                render: (r: any) => (
                                                    <Tag color={r.status === 'SHIPPED' ? 'green' : 'orange'}>
                                                        {r.status === 'SHIPPED' ? 'Đã Giao' : 'Đang Giao'}
                                                    </Tag>
                                                )
                                            },
                                            {
                                                title: 'Giao hàng', width: 220,
                                                render: (r: any) => (
                                                    <div style={{ fontSize: 12, color: '#555' }}>
                                                        <div><UserOutlined /> {r.contact_name || '-'} {r.contact_phone ? `- ${r.contact_phone}` : ''}</div>
                                                        <div style={{ color: '#888', marginTop: 2 }}><PushpinOutlined /> {r.delivery_address || '-'}</div>
                                                    </div>
                                                )
                                            },
                                            {
                                                title: 'Chi tiết sản phẩm',
                                                render: (r: any) => (
                                                    <div style={{ fontSize: 12 }}>
                                                        {r.items?.map((item: any, idx: number) => {
                                                            const p = data.items.find((x: any) => x.sku === item.sku);
                                                            const name = p ? portalProductName(p) : item.sku;
                                                            return (
                                                                <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px dashed #f0f0f0', padding: '3px 0' }}>
                                                                    <span style={{ color: '#444', marginRight: 5 }}>{name}</span>
                                                                    <b>x{item.quantity}</b>
                                                                </div>
                                                            );
                                                        })}

                                                    </div>
                                                )
                                            },
                                        ]}
                                    />
                                )}
                            </Card>
                        )}
                        </details>
                        {/* --- PAYMENT HISTORY & QR --- */}
                        <Card title={<span><DollarOutlined /> Thanh Toán & Lịch Sử</span>} size="small" style={{ boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                            {(() => {
                                const totalAmount = resolveOrderDisplayTotals(data).totalAmount;
                                const depositAmount = Math.round(Number(data.deposit_amount) || 0);
                                const paidAmount = Math.round(Number(data.paid_amount) || 0);
                                const remaining = Math.max(0, totalAmount - paidAmount);

                                let qrAmount = totalAmount;
                                if (depositAmount > 0 && paidAmount === 0) {
                                    qrAmount = depositAmount;
                                } else if (paidAmount > 0) {
                                    qrAmount = remaining > 0 ? remaining : 0;
                                }
                                
                                const sellerBankName = bankInfo.bankName || '';
                                const sellerBankAccount = bankInfo.bankAccount || '';
                                const sellerBankHolder = bankInfo.bankHolder || '';
                                const rawBankCode = bankInfo.bankCode;
                                const bankDetails = sellerBankAccount ? (
                                    <div style={{ fontSize: 12, textAlign: 'left', lineHeight: '1.6', marginTop: 8 }}>
                                        {sellerBankName && <div>Ngân hàng: <b>{sellerBankName}</b></div>}
                                        <div>STK: <b>{sellerBankAccount}</b></div>
                                        {sellerBankHolder && <div>Chủ TK: {sellerBankHolder}</div>}
                                    </div>
                                ) : null;
                                const renderQr = (src: string | null, style: React.CSSProperties) => (
                                    src
                                        ? <img src={src} alt="VietQR" style={style} />
                                        : <div style={{ fontSize: 12, color: '#d48806' }}>{VIETQR_UNSUPPORTED_NOTE}</div>
                                );
                                
                                const pendingDrafts = (data.payments || []).filter((p: any) => p.status === 'DRAFT');
                                const hasPayments = data.payments && data.payments.length > 0;

                                // 1. Có thanh toán nháp (trạng thái khác Đã thu / Hoàn tất) -> CHỈ hiển thị mã QR cho các đợt này
                                if (pendingDrafts.length > 0) {
                                    return (
                                        <div style={{ textAlign: 'center', marginBottom: 20, padding: 10, background: '#fcfcfc', borderRadius: 8 }}>
                                            <div style={{ fontSize: 12, color: '#999', marginBottom: 8 }}>Quét mã để thanh toán</div>
                                            {pendingDrafts.map((draft: any) => {
                                                const roundedDraftAmount = roundVietQRAmount(draft.amount);
                                                return (
                                                <div key={draft.id} style={{ marginBottom: 12, padding: 12, border: '1px solid #faad14', borderRadius: 8, background: '#fffbe6' }}>
                                                    <div style={{ color: '#d46b08', fontWeight: 'bold', marginBottom: 8, fontSize: 14 }}>YÊU CẦU THANH TOÁN</div>
                                                    {renderQr(buildVietQRImageSrc(rawBankCode, sellerBankAccount, { amount: roundedDraftAmount, addInfo: data.order_code }), { width: 160, borderRadius: 6 })}
                                                    <div style={{ marginTop: 8, fontSize: 13, textAlign: 'left', lineHeight: '1.6', background: '#fff', padding: '8px 12px', borderRadius: 6, border: '1px solid #ffe58f' }}>
                                                        <div>Số tiền: <b style={{ color: '#cf1322', fontSize: 15 }}>{roundedDraftAmount.toLocaleString()}đ</b></div>
                                                        {draft.description && <div>Nội dung CK: <b>{draft.description}</b></div>}
                                                    </div>
                                                </div>
                                                );
                                            })}
                                            {bankDetails}
                                        </div>
                                    );
                                }

                                // 2. Đã có các đợt thanh toán và tất cả đều đã Hoàn tất / Đã thu -> KHÔNG hiển thị mã QR
                                if (hasPayments) {
                                    return (
                                        <div style={{ textAlign: 'center', margin: '10px 0 20px', padding: '16px 12px', background: '#f6ffed', borderRadius: 8, border: '1px solid #b7eb8f' }}>
                                            <CheckCircleOutlined style={{ fontSize: 28, color: '#52c41a', marginBottom: 4 }} />
                                            <div style={{ fontWeight: 600, color: '#389e0d', fontSize: 14 }}>
                                                {remaining <= 0 ? 'Đã hoàn tất thanh toán' : 'Đã xác nhận các đợt thanh toán'}
                                            </div>
                                            <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>
                                                {remaining <= 0 
                                                    ? 'Đơn hàng đã được thanh toán đầy đủ.' 
                                                    : 'Hiện chưa có yêu cầu thanh toán đợt tiếp theo.'}
                                            </div>
                                        </div>
                                    );
                                }

                                // 3. Đơn hàng mới tinh chưa có bất kỳ thanh toán nào
                                if (remaining > 0) {
                                    return (
                                        <div style={{ textAlign: 'center', marginBottom: 20, padding: 10, background: '#fcfcfc', borderRadius: 8 }}>
                                            <div style={{ fontSize: 12, color: '#999', marginBottom: 8 }}>Quét mã để thanh toán</div>
                                            {renderQr(buildVietQRImageSrc(rawBankCode, sellerBankAccount, { amount: roundVietQRAmount(qrAmount), addInfo: data.order_code }), { width: 160 })}
                                            {bankDetails}
                                        </div>
                                    );
                                }

                                return null;
                            })()}

                            <Divider orientation="left" style={{ fontSize: 12, color: '#bbb' }}>Chi tiết giao dịch</Divider>

                            {data.payments && data.payments.length > 0 ? (
                                isMobile ? (
                                    <List dataSource={data.payments} renderItem={(r: PortalPayment) => {
                                        return (
                                            <div style={{ padding: '10px 0', borderBottom: '1px dashed #eee', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <div>
                                                    <div style={{ fontSize: 12, color: '#999', marginBottom: 4 }}>{dayjs(r.date || r.created_at).format('DD/MM/YYYY')}</div>
                                                    <Space size={4} wrap>
                                                        {renderPortalPaymentKind(r)}
                                                        {renderPortalPaymentStatus(r)}
                                                    </Space>
                                                </div>
                                                <div style={{ fontWeight: 700, fontSize: 14, color: portalPaymentAmountColor(r) }}>
                                                    {Number(r.amount).toLocaleString()}đ
                                                </div>
                                            </div>
                                        );
                                    }} />
                                ) : (
                                    <Table scroll={{ x: "max-content" }}
                                        dataSource={data.payments}
                                        rowKey="id"
                                        pagination={false}
                                        size="small"
                                        columns={[
                                            { 
                                                title: 'Ngày', 
                                                width: 100,
                                                render: (r: any) => dayjs(r.date || r.created_at).format('DD/MM/YYYY') 
                                            },
                                            {
                                                title: 'Loại',
                                                render: (_, payment: PortalPayment) => renderPortalPaymentKind(payment),
                                            },
                                            {
                                                title: 'Trạng thái',
                                                width: 130,
                                                render: (_, payment: PortalPayment) => renderPortalPaymentStatus(payment),
                                            },
                                            { 
                                                title: 'Số tiền', 
                                                align: 'right' as const, 
                                                width: 120,
                                                render: (r: PortalPayment) => (
                                                    <b style={{ color: portalPaymentAmountColor(r) }}>
                                                        {Number(r.amount).toLocaleString()}
                                                    </b>
                                                ) 
                                            },
                                        ]}
                                    />
                                )
                            ) : (
                                <Empty description="Chưa có giao dịch nào" image={Empty.PRESENTED_IMAGE_SIMPLE} />
                            )}
                        </Card>
                    </Col>
                </Row>

                {/* --- VIEW LOGS --- */}
                {isAdmin && data.portal_view_logs && data.portal_view_logs.length > 0 && (
                    <Row gutter={24} style={{ marginTop: 20 }}>
                        <Col span={24}>
                            <Card title={<span><EyeOutlined /> Thống Kê Lượt Xem Portal</span>} size="small" style={{ boxShadow: '0 4px 12px rgba(0,0,0,0.03)', borderRadius: 12 }}>
                                <Table scroll={{ x: "max-content" }}
                                    dataSource={data.portal_view_logs.slice().reverse()}
                                    rowKey={(r: any) => r.viewed_at + r.ip}
                                    pagination={{ pageSize: 5, hideOnSinglePage: true }}
                                    size="small"
                                    columns={[
                                        { title: 'Thời gian', dataIndex: 'viewed_at', width: 130, render: (t) => <span style={{ color: '#888' }}>{dayjs(t).format('HH:mm DD/MM/YYYY')}</span> },
                                        { title: 'IP', dataIndex: 'ip', width: 140, render: (ip) => <Tag color="default">{ip}</Tag> },
                                        { title: 'Thiết bị', dataIndex: 'device', width: 100, render: (d) => <Tag color={d === 'Mobile' ? 'blue' : 'green'}>{d}</Tag> },
                                        { title: 'Trình duyệt', dataIndex: 'browser', width: 120 },
                                        { title: 'User Agent', dataIndex: 'user_agent', render: (ua) => <div style={{ fontSize: 11, color: '#aaa', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 300 }} title={ua}>{ua}</div> }
                                    ]}
                                />
                            </Card>
                        </Col>
                    </Row>
                )}

            </div>

            <div style={{ textAlign: 'center', padding: '20px 0', color: '#ccc', fontSize: 12 }}>
                Powered by ERP4U Technology
            </div>

            <Modal
                open={previewVisible}
                footer={null}
                onCancel={() => setPreviewVisible(false)}
                width={800}
                centered
                styles={{ body: { padding: 0, background: 'transparent' } }}
                closeIcon={<span style={{ color: '#fff', fontSize: 20 }}>×</span>}
            >
                {previewImage && (
                    <Watermark {...getWatermarkProps('rgba(255,255,255,0.3)', 32)}>
                        <img
                            alt="preview"
                            style={{ width: '100%', borderRadius: 8, display: 'block' }}
                            src={previewImage}
                        />
                    </Watermark>
                )}
            </Modal>
            <Modal
                title={pending === 'ACCEPT' ? 'Xác thực thông tin' : 'Xác nhận từ chối'}
                open={!!pending}
                onOk={submitDecision}
                onCancel={() => !sending && setPending(null)}
                confirmLoading={sending}
                closable={!sending}
                cancelButtonProps={{ disabled: sending, size: 'large' }}
                okButtonProps={{ danger: pending === 'REJECT', disabled: sending, size: 'large' }}
                okText={pending === 'ACCEPT' ? 'Xác nhận' : 'Từ chối'}
                cancelText="Hủy"
            >
                <p>{pending === 'ACCEPT' ? 'Xác nhận' : 'Từ chối'} {subject}? Bên bán sẽ được thông báo.</p>
                {pending === 'ACCEPT' && <div>
                    <p>Nhập số điện thoại hoặc email bạn đã cung cấp cho bên bán.</p>
                    <Input
                        placeholder="Nhập SĐT hoặc Email..."
                        value={verifyInput}
                        onChange={e => setVerifyInput(e.target.value)}
                        size="large"
                        disabled={sending}
                        onPressEnter={submitDecision}
                    />
                </div>}
            </Modal>
        </div >
    );
};

export default function PortalQuotePage() {
    const { uuid } = useParams();
    return <PortalQuote key={uuid} />;
}
