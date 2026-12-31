import { isPendingReceipt, isReturnedReceipt } from '../utils/orderPayment';
import EmptyOptionsHint, { type OptionsState } from './common/EmptyOptionsHint';
import { salesOrderStatus, salesOrderStatusOptions } from '../utils/salesOrderStatus';
import { PrintButton } from './QuotationTemplate';
import { splitSalesFooter } from '../utils/salesFooter';
import {
    buildSalesOrderExcelSummary,
    buildSalesOrderSummary,
    normalizeSalesOrderExcelItem,
    shouldSendOrderItems,
    shouldShowProductionSampleTab,
    hasOrderReturnsOrAllowed,
    normalizeSalesOrderTabKey,
    shouldShowOrderDetailFooter,
    shouldResetDetailTab,
    type OrderHistorySegment,
} from '../utils/salesOrderDetailHelpers';
import { buildInvoiceDraftItems } from '../utils/invoiceDraft';
import React, { useCallback, useEffect, useState } from 'react';
import { Modal, Form, Input, Select, DatePicker, Button, Tabs, Row, Col, InputNumber, Divider, message, Tag, Popconfirm, Tooltip, Checkbox, Table, Switch, Dropdown, Alert, Card, Space, Spin, Image, Segmented } from 'antd';
import { Drawer, Collapse } from 'antd';
import QuoteRevisionBar from './sales/QuoteRevisionBar';
import { buildQuoteComposerPath } from '../utils/quoteComposerNav';
import { useNavigate } from 'react-router-dom';
import { buildOrderWorkspacePath } from '../utils/orderWorkspaceNav';
import { PlusOutlined, SaveOutlined, CheckCircleOutlined, InfoCircleOutlined, MoreOutlined, HistoryOutlined, CopyOutlined, DeleteOutlined, LinkOutlined, PrinterOutlined, FileTextOutlined, AppstoreAddOutlined, LockOutlined, MenuOutlined, FileExcelOutlined, MailOutlined, FilePdfOutlined, SyncOutlined, EyeOutlined, MessageOutlined, SendOutlined, CloseCircleOutlined, SearchOutlined, ReloadOutlined, RobotOutlined, RollbackOutlined, ExpandOutlined, DownOutlined, UpOutlined } from '@ant-design/icons';
import ExcelJS from 'exceljs';
import { saveAs } from 'file-saver';
import api from '../utils/api';
import { companyBrand } from '../utils/companyBrandHelper';
import dayjs from 'dayjs';
import { useOrderPaymentHistory } from '../hooks/useOrderPaymentHistory';
import { collectedDeposit } from '../utils/salesDeposit';
import SalesPayments from './sales/SalesPayments';
import SalesDeliveries from './sales/SalesDeliveries';
import SalesComments from './sales/SalesComments';
import SalesChecklistPanel from './SalesChecklistPanel';
import SalesOrderItemsTable from './sales/SalesOrderItemsTable';
import { formatCurrencyVND } from '../utils/alertsHelper';
import { calculateOrderDebt } from '../utils/orderMoneyDisplay';
import { vndInputProps } from './sales/vndInputProps';
import CancelOrderModal from './sales/CancelOrderModal';
import RevisionHistoryModal from './sales/RevisionHistoryModal';
import QuotationHistoryTab from './sales/QuotationHistoryTab';
import SampleImagesTab from './sales/SampleImagesTab';
import ContractBuilderModal from './sales/ContractBuilderModal';
import SalesActivityLogsTab from './sales/SalesActivityLogsTab';
import { SendZnsModal } from './sales/SendZnsModal';
import CreateSalesReturnModal from './sales/CreateSalesReturnModal';
import SalesReturnListPanel from './sales/SalesReturnListPanel';
import { canOrderCreateReturn, getOrderReturnProgressTag } from '../utils/salesReturnHelper';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { canFetchOrderZnsLog } from '../utils/premiumGuards';
import { withCurrentCatalogOption } from '../utils/catalogLifecycle';
import { cleanComboDescription } from '../utils/productDescription';
import { formatInvoiceDate, formatVnDate, toVnDateString, vnCalendarDay, formatVnDateTime } from '../utils/dateUtils';
import { orderDateForSave } from '../utils/orderDate';
import { confirmDraft } from './copilot/draftApi';
import { mapDraftValidationErrors } from './copilot/draftRoutes';
import { calculateOrderTotals } from '../utils/salesCalculation';
import { contractStatus } from '../utils/contractStatus';
import { isCurrentRequest } from '../utils/requestGuard';
import { waitWithTimeout } from '../utils/contractSaveState';
import { FLOATING_ACTION_RIGHT, FLOATING_ACTION_SIZE } from '../config/layout';
import {
    getNewOrderCreditBannerState,
    getNewOrderCreditPermissions,
    shouldFetchNewOrderCredit,
} from '../utils/newOrderCreditHelper';

const { Option } = Select;

interface Props {
    open: boolean;
    onClose: () => void;
    onSuccess: () => void | Promise<unknown>;
    onOrderCreated?: (order: any) => void;
    initialData?: any;
    customerState?: OptionsState;
    onReloadCustomers?: () => void;
    customers: any[];
    products: any[];
    productsLoading?: boolean;
    productsError?: boolean;
    onRetryProducts?: () => void;
    users?: any[];
    isQuotation?: boolean;
    defaultCommentTab?: string;  // For deep linking from notifications
    highlightCommentId?: string; // Comment to highlight/scroll to
    aiDraftId?: string;
    variant?: 'drawer' | 'page';
    readOnly?: boolean;
}

interface ShellProps {
    isPage: boolean; open?: boolean; onClose: () => void; isMobile?: boolean;
    orderCode?: string; isQuotation?: boolean; title: React.ReactNode; expandButton: React.ReactNode; footer: React.ReactNode;
    children: React.ReactNode;
}

const QuoteSect: React.FC<{ on: boolean; k: string; label: React.ReactNode; order?: number; children: React.ReactNode }> = ({ on, k, label, order, children }) => {
    if (!on) return <>{children}</>;
    return (
        <div style={{ order, marginBottom: 8, minWidth: 0 }}>
            <Collapse size="small" items={[{ key: k, label, forceRender: true, children }]} />
        </div>
    );
};

const DetailShell: React.FC<ShellProps> = ({ isPage, open, onClose, isMobile, orderCode, isQuotation, title, expandButton, footer, children }) => {
    if (!isPage) {
        return (
            <Drawer
                title={<div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>{title}{expandButton}</div>}
                open={open}
                onClose={onClose}
                width={isMobile ? '100%' : '85vw'}
                placement="right"
                styles={{
                    body: { padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'rgba(255, 255, 255, 0.4)' },
                    header: { background: 'rgba(255, 255, 255, 0.6)', backdropFilter: 'blur(10px)' },
                    mask: { backdropFilter: 'blur(4px)', backgroundColor: 'rgba(0,0,0,0.2)' }
                }}
                footer={footer}
            >
                {children}
            </Drawer>
        );
    }
    return (
        <div style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100vh - 120px)', maxWidth: '100%', overflowX: 'hidden', background: '#fff', borderRadius: 8 }}>
            <div style={{ padding: isMobile ? '8px 12px' : '12px 24px', borderBottom: '1px solid #f0f0f0' }}>
                <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 4 }}>
                    <a onClick={onClose}>{isQuotation ? 'Báo giá' : 'Đơn hàng'}</a> / {orderCode || (isQuotation ? 'Tạo mới' : '')}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Button size="small" icon={<RollbackOutlined />} onClick={onClose}>Quay lại danh sách</Button>
                    {title}
                </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>{children}</div>
            {footer ? <div style={{ padding: '10px 16px', borderTop: '1px solid #f0f0f0', position: 'sticky', bottom: 0, background: '#fff' }}>{footer}</div> : null}
        </div>
    );
};


const SalesOrderDetail: React.FC<Props> = ({ open, onClose, onSuccess, onOrderCreated, initialData, customers, customerState, onReloadCustomers, products, productsLoading = false, productsError = false, onRetryProducts, users = [], isQuotation = false, defaultCommentTab, highlightCommentId, aiDraftId, variant = 'drawer', readOnly = false }) => {
    const productCatalogUnavailable = productsLoading || (productsError && products.length === 0);
    const navigate = useNavigate();
    const isPage = variant === 'page';
    const composer = isPage && isQuotation;
    // Lượt tải lỗi hoặc đã hết hiệu lực trả về false để giữ nguyên ngăn chi tiết.
    const safeOnSuccess = useCallback(async () => {
        try {
            return (await onSuccess()) !== false;
        } catch {
            message.warning('Đã cập nhật nhưng chưa tải lại được đơn. Tải lại trang để xem bản mới nhất.');
            return false;
        }
    }, [onSuccess]);
    const refreshAndClose = async () => {
        if (await safeOnSuccess() && !isPage) onClose();
    };
    const copyPortalLink = () => {
        if (!initialData?.uuid) return;
        const link = `${window.location.origin}/portal/quote/${initialData.uuid}`;
        if (!navigator.clipboard) { message.info(link); return; }
        navigator.clipboard.writeText(link)
            .then(() => message.success('Đã sao chép link gửi khách'))
            .catch(() => message.info(link));
    };
    const [loading, setLoading] = useState(false);
    const writing = React.useRef(false);
    const configTurn = React.useRef(0);
    const lockedQuote = (composer && readOnly) || (isQuotation && loading);
    const openedOrderDate = React.useRef<string | null>(null);
    const quoteDirty = React.useRef(false);
    const prevDetailKey = React.useRef<{ id: number | string | null; open: boolean } | null>(null);
    const [narrow, setNarrow] = useState(typeof window !== 'undefined' && window.innerWidth <= 1366);
    const [summaryOpen, setSummaryOpen] = useState(false);
    const [form] = Form.useForm();
    // setFieldsValue also runs during hydration. Only user edits should prompt on exit.
    const markQuoteDirty = () => { if (!readOnly) quoteDirty.current = true; };
    const editFields = (values: Record<string, unknown>) => {
        markQuoteDirty();
        form.setFieldsValue(values);
    };
    const [activeTab, setActiveTab] = useState('1');
    const [historySegment, setHistorySegment] = useState<OrderHistorySegment>('quotation');
    // Giữ "Lịch sử hoạt động" đã mount sau lần xem đầu để đổi Segmented không gọi API lại.
    const [activityLogsMounted, setActivityLogsMounted] = useState(false);
    // Phiếu giao cho dải tóm tắt: undefined = đang tải/chưa áp dụng, null = không tải được.
    const [summaryDeliveries, setSummaryDeliveries] = useState<any[] | null | undefined>(undefined);
    const [deliveryRevision, setDeliveryRevision] = useState(0);
    const originalItems = React.useRef<any[]>([]);
    const [editedItems, setOrderItems] = useState<any[]>();
    const orderItems = editedItems ?? [];
    const [totalAmount, setTotalAmount] = useState(0);
    const isMobile = useMobile();

    // Cancel Modal State
    const [cancelModalOpen, setCancelModalOpen] = useState(false);
    const [cancelReason, setCancelReason] = useState('');

    // Revisions State
    const revisionTurn = React.useRef(0);
    const [revisionFailed, setRevisionFailed] = useState(false);
    const [historyData, setHistoryData] = useState<{ id: number; rows: any[] } | null>(null);
    const revisionId = open && !initialData?.isClone ? initialData?.id : null;
    const revisions = historyData && historyData.id === revisionId ? historyData.rows : [];
    const [revisionModalOpen, setRevisionModalOpen] = useState(false);

    // Copy Quotation State
    const [copyQuotationModalOpen, setCopyQuotationModalOpen] = useState(false);
    const [quoteDetailsCache, setQuoteDetailsCache] = useState<Record<number, any>>({});
    const [loadingQuoteId, setLoadingQuoteId] = useState<number | null>(null);
    const [allSalesList, setAllSalesList] = useState<any[]>([]);
    const [selectedCopyCustomer, setSelectedCopyCustomer] = useState<number | 'ALL'>('ALL');
    const [copySearchText, setCopySearchText] = useState<string>('');
    const [loadingQuotesList, setLoadingQuotesList] = useState(false);

    // Zalo ZNS State & Permissions (requires MARKETING package + SALES:view/update)
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const isMarketingEnabled = !entitlementsLoading && isEnabled(PackageKey.MARKETING);
    const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);
    const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);
    const productAccess = usePermission('PRODUCT');
    const productHint = !products.length && !productsLoading && !productsError && onRetryProducts ? (
        <EmptyOptionsHint hasOptions={false} label="sản phẩm" onReload={onRetryProducts}
            to={productAccess.canView && productAccess.canCreate ? '/products' : undefined} linkText="Tạo sản phẩm" />
    ) : null;
    const canCreateSales = usePermission('SALES', 'create');
    const canDeleteSales = usePermission('SALES', 'delete');
    const { canUpdate: canRevertStatus } = usePermission('DOC_STATUS_REVERT');
    const canCreateProject = usePermission('PROJECTS', 'create');
    const canUpdateSales = usePermission('SALES', 'update');
    const canUpdateFinance = usePermission('FINANCE', 'update');
    const canViewFinance = usePermission('FINANCE', 'view');
    const canViewSales = usePermission('SALES', 'view');
    const canCreateFinance = usePermission('FINANCE', 'create');
    const [createdOrderForCredit, setCreatedOrderForCredit] = useState<any>(null);
    const activeInitialData = initialData?.id ? initialData : (createdOrderForCredit ?? initialData);
    const [newOrderCreditBalance, setNewOrderCreditBalance] = useState<number>(0);
    const [rememberCreditOffset, setRememberCreditOffset] = useState<boolean>(false);
    const [pendingCreditModalAfterCreate, setPendingCreditModalAfterCreate] = useState<boolean>(false);
    const openCreditAfterCreateRef = React.useRef<number | null>(null);
    const newOrderCreditReqRef = React.useRef(0);
    const creditPermissions = getNewOrderCreditPermissions({
        entitlementsLoading,
        isFinancePackageEnabled: isEnabled(PackageKey.FINANCE),
        canViewFinance: canViewFinance || canViewSales,
        canCreateFinance,
    });
    const payments = useOrderPaymentHistory(
        open && !isQuotation && activeInitialData?.id && (canViewFinance || canViewSales) ? activeInitialData.order_code : undefined,
    );
    const depositReceived = payments.loaded ? collectedDeposit(payments.history) : undefined;
    const canFetchZnsLog = canFetchOrderZnsLog({
        open,
        orderId: initialData?.id,
        isClone: initialData?.isClone,
        entitlementsLoading,
        isMarketingEnabled: isEnabled(PackageKey.MARKETING),
        canViewSales,
    });
    const canDeleteFinance = usePermission('FINANCE', 'delete');
    const canDownloadInvoicePdf = usePermission(['SALES', 'FINANCE'], 'view');
    const canDeleteDraftInvoice = (canDeleteSales || canDeleteFinance) && initialData?.status !== 'CANCELLED';
    const canSyncVatInvoices = canUpdateSales || canUpdateFinance;
    const canManageVatInvoices = canSyncVatInvoices && initialData?.status !== 'CANCELLED';
    const [sendZnsModalOpen, setSendZnsModalOpen] = useState(false);
    const [confirmation, setConfirmation] = useState<{
        id: number;
        status: string;
        confirmed_at: string;
        confirmed_by_name: string;
    } | null>(null);
    const [confirmingOrder, setConfirmingOrder] = useState(false);
    const pendingConfirmation = initialData?.status === 'SO_PENDING' && confirmation?.id === initialData?.id
        ? confirmation : null;
    const confirmedOrder = pendingConfirmation ?? initialData;
    const orderStatus = confirmedOrder?.status;
    const revertStatus = confirmedOrder?.confirmed_at ? 'SO_CONFIRMED' : 'SO_PENDING';

    const handleConfirmOrder = async () => {
        const id = initialData?.id;
        if (!id || confirmingOrder) return;
        setConfirmingOrder(true);
        try {
            const { data } = await api.post(`/sales/${id}/confirm`);
            setConfirmation({ ...data, id, status: data.status ?? 'SO_CONFIRMED' });
            message.success('Đã xác nhận đơn hàng');
            safeOnSuccess();
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Không xác nhận được đơn hàng');
        } finally {
            setConfirmingOrder(false);
        }
    };
    const [latestZnsLog, setLatestZnsLog] = useState<any>(null);
    const [returnModalOpen, setReturnModalOpen] = useState(false);
    const [returnsRefreshKey, setReturnsRefreshKey] = useState(0);
    const returnProgressTag = getOrderReturnProgressTag(initialData?.return_progress_status);
    const canReturnThisOrder = Boolean(!isQuotation && initialData?.id && canCreateSales && canOrderCreateReturn(initialData?.status));

    // Contract State
    const [contractTemplates, setContractTemplates] = useState<any[]>([]);
    const [contractBuilderOpen, setContractBuilderOpen] = useState(false);

    // Quote Terms State
    const [quoteTermsList, setQuoteTermsList] = useState<any[]>([]);

    const [exportingExcel, setExportingExcel] = useState(false);

    // EasyInvoice State (Multi-invoice support)
    const [issuingInvoice, setIssuingInvoice] = useState(false);
    const [checkingInvoiceIkey, setCheckingInvoiceIkey] = useState<string | null>(null);
    const [checkingAllInvoices, setCheckingAllInvoices] = useState(false);
    const [loadingVatStatus, setLoadingVatStatus] = useState(false);
    const [downloadingInvoiceIkey, setDownloadingInvoiceIkey] = useState<string | null>(null);
    const [sendingInvoiceEmail, setSendingInvoiceEmail] = useState(false);
    const [deletingInvoiceIkey, setDeletingInvoiceIkey] = useState<string | null>(null);
    const [issueInvoiceModalOpen, setIssueInvoiceModalOpen] = useState(false);
    const [invoiceDraftItems, setInvoiceDraftItems] = useState<any[]>([]);
    const [vatDataList, setVatDataList] = useState<any[]>([]);

    // Detail modal for viewing products of an existing invoice
    const [viewItemsModalOpen, setViewItemsModalOpen] = useState(false);
    const [viewingInvoice, setViewingInvoice] = useState<any>(null);

    // Email modal
    const [sendEmailModalOpen, setSendEmailModalOpen] = useState(false);
    const [emailInvoiceTarget, setEmailInvoiceTarget] = useState<any>(null);
    const [emailRecipient, setEmailRecipient] = useState('');

    // Legal Info Sync State
    const [syncingLegalInfo, setSyncingLegalInfo] = useState(false);
    const [latestCustomerMap, setLatestCustomerMap] = useState<Record<number, any>>({});

    const normalizeInvoices = (data: any): any[] => {
        if (!data) return [];
        if (Array.isArray(data)) return data;
        if (typeof data === 'object' && data.ikey) return [data];
        return [];
    };

    useEffect(() => {
        if (initialData?.vat_invoice_data) {
            setVatDataList(normalizeInvoices(initialData.vat_invoice_data));
        } else {
            setVatDataList([]);
        }
    }, [initialData]);

    const orderId = initialData?.id;
    useEffect(() => {
        if (!open || activeTab !== 'invoice' || !orderId || !canViewSales) {
            setLoadingVatStatus(false);
            return;
        }
        const request = new AbortController();
        setLoadingVatStatus(true);
        api.get(`/sales/${orderId}/vat-invoice-status`, { signal: request.signal })
            .then(({ data }) => {
                if (!request.signal.aborted && data.success) setVatDataList(normalizeInvoices(data.data));
            })
            .catch(() => {
                if (!request.signal.aborted) message.error('Lỗi khi tải trạng thái hóa đơn');
            })
            .finally(() => {
                if (!request.signal.aborted) setLoadingVatStatus(false);
            });
        return () => request.abort();
    }, [open, activeTab, orderId, canViewSales]);

    // Tiến độ giao trên dải tóm tắt: dòng đơn không có trường "đã giao", nên tải danh sách
    // phiếu khi mở đơn và tải lại cả khi sửa phiếu mà trạng thái đơn không đổi.
    const orderStatusForSummary = initialData?.status;
    useEffect(() => {
        if (!open || isQuotation || !orderId || !canViewSales) {
            setSummaryDeliveries(undefined);
            return;
        }
        const request = new AbortController();
        api.get(`/sales/${orderId}/deliveries`, { signal: request.signal })
            .then(({ data }) => {
                if (!request.signal.aborted) setSummaryDeliveries(Array.isArray(data) ? data : null);
            })
            .catch(() => {
                if (!request.signal.aborted) setSummaryDeliveries(null);
            });
        return () => request.abort();
    }, [open, isQuotation, orderId, canViewSales, orderStatusForSummary, deliveryRevision]);

    const handleIssueInvoiceDraft = () => {
        if (!canManageVatInvoices) return;
        const itemsToUse = (orderItems && orderItems.length > 0) 
            ? orderItems 
            : (initialData?.items || []);

        const draftItems = buildInvoiceDraftItems(itemsToUse, vatDataList, products);
        setInvoiceDraftItems(draftItems);
        setIssueInvoiceModalOpen(true);
    };

    const handleDraftItemUnitChange = (index: number, val: string) => {
        const newItems = [...invoiceDraftItems];
        newItems[index] = {
            ...newItems[index],
            unit: val,
        };
        setInvoiceDraftItems(newItems);
    };

    const handleDraftItemQtyChange = (index: number, val: number | null) => {
        const newItems = [...invoiceDraftItems];
        const qty = val !== null ? Math.max(0, val) : 0;
        newItems[index] = {
            ...newItems[index],
            quantity: qty,
            total: qty * (newItems[index].unit_price || 0),
        };
        setInvoiceDraftItems(newItems);
    };

    const handleRemoveDraftItem = (index: number) => {
        const newItems = [...invoiceDraftItems];
        newItems.splice(index, 1);
        setInvoiceDraftItems(newItems);
    };

    const handleResetDraftItems = () => {
        handleIssueInvoiceDraft();
    };

    const confirmIssueInvoiceDraft = async () => {
        if (!canManageVatInvoices) return;
        if (!initialData?.id) return;
        const validItems = invoiceDraftItems.filter(i => (Number(i.quantity) || 0) > 0);
        if (validItems.length === 0) {
            message.warning('Vui lòng chọn ít nhất 1 sản phẩm có số lượng > 0 để xuất hóa đơn');
            return;
        }

        setIssuingInvoice(true);
        try {
            const res = await api.post(`/sales/${initialData.id}/issue-vat-invoice`, {
                items: validItems
            });
            if (res.data.success) {
                message.success('Đã tạo hóa đơn nháp thành công!');
                const updatedList = normalizeInvoices(res.data.data);
                setVatDataList(updatedList);
                const latestWithLink = [...updatedList].reverse().find(i => i.linkView);
                if (latestWithLink?.linkView) {
                    form.setFieldsValue({ vat_invoice_link: latestWithLink.linkView });
                }
                setIssueInvoiceModalOpen(false);
                safeOnSuccess(); // Refresh list
            } else {
                message.error(res.data.message || 'Lỗi khi tạo hóa đơn nháp');
            }
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Lỗi khi tạo hóa đơn nháp');
        }
        setIssuingInvoice(false);
    };

    const handleCheckInvoiceStatus = async (ikey?: string) => {
        if (!initialData?.id || !canSyncVatInvoices || loadingVatStatus || checkingAllInvoices || checkingInvoiceIkey) return;
        if (ikey) {
            setCheckingInvoiceIkey(ikey);
        } else {
            setCheckingAllInvoices(true);
        }

        try {
            const query = ikey ? `?ikey=${encodeURIComponent(ikey)}` : '';
            const res = await api.post(`/sales/${initialData.id}/vat-invoice-status/sync${query}`);
            if (res.data.success) {
                message.success(ikey ? `Đã cập nhật trạng thái HĐ ${ikey}` : 'Đã cập nhật trạng thái tất cả hóa đơn');
                const updatedList = normalizeInvoices(res.data.data);
                setVatDataList(updatedList);
                const latestWithLink = [...updatedList].reverse().find(i => i.linkView);
                if (latestWithLink?.linkView) {
                    form.setFieldsValue({ vat_invoice_link: latestWithLink.linkView });
                }
                safeOnSuccess();
            }
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Lỗi khi kiểm tra trạng thái');
        }
        setCheckingInvoiceIkey(null);
        setCheckingAllInvoices(false);
    };

    const handleDownloadInvoicePdf = async (invoice: any) => {
        if (!canDownloadInvoicePdf || !initialData?.id || !invoice?.ikey) return;
        setDownloadingInvoiceIkey(invoice.ikey);
        const hide = message.loading(`Đang tải PDF hóa đơn (${invoice.ikey})...`, 0);
        try {
            const res = await api.get(`/sales/${initialData.id}/easyinvoice-pdf?ikey=${encodeURIComponent(invoice.ikey)}`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `hoadon_${invoice.invoiceNo || invoice.ikey}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            hide();
            message.success('Tải PDF thành công!');
        } catch (error: any) {
            hide();
            message.error('Lỗi khi tải PDF');
            console.error(error);
        }
        setDownloadingInvoiceIkey(null);
    };

    const handleOpenSendEmailModal = (invoice: any) => {
        if (!canManageVatInvoices) return;
        setEmailInvoiceTarget(invoice);
        setEmailRecipient(form.getFieldValue('vat_email') || initialData?.customer?.einvoice_email || initialData?.customer?.email || '');
        setSendEmailModalOpen(true);
    };

    const confirmSendInvoiceEmail = async () => {
        if (!canManageVatInvoices) return;
        if (!initialData?.id || !emailInvoiceTarget?.ikey) return;
        if (!emailRecipient) {
            message.warning('Vui lòng nhập Email Nhận Hóa Đơn');
            return;
        }
        setSendingInvoiceEmail(true);
        try {
            const res = await api.post(`/sales/${initialData.id}/vat-invoice-email`, {
                email: emailRecipient,
                ikey: emailInvoiceTarget.ikey
            });
            if (res.data.success) {
                message.success(`Đã gửi email hóa đơn (${emailInvoiceTarget.ikey}) cho khách hàng`);
                setVatDataList(prev => prev.map(inv => {
                    if (inv.ikey === emailInvoiceTarget.ikey) {
                        return {
                            ...inv,
                            lastEmailSentAt: new Date().toISOString(),
                            lastEmailSentTo: emailRecipient
                        };
                    }
                    return inv;
                }));
                setSendEmailModalOpen(false);
            }
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Lỗi khi gửi email');
        }
        setSendingInvoiceEmail(false);
    };

    const handleDeleteDraftInvoice = async (ikey: string) => {
        if (!canDeleteDraftInvoice) return;
        if (!initialData?.id || !ikey) return;
        setDeletingInvoiceIkey(ikey);
        try {
            const res = await api.delete(`/sales/${initialData.id}/vat-invoice/${encodeURIComponent(ikey)}`);
            if (res.data.success) {
                message.success(`Đã xóa hóa đơn nháp (${ikey}) thành công`);
                const updatedList = normalizeInvoices(res.data.data);
                setVatDataList(updatedList);
                const latestWithLink = [...updatedList].reverse().find(i => i.linkView);
                form.setFieldsValue({ vat_invoice_link: latestWithLink?.linkView || '' });
                safeOnSuccess();
            }
        } catch (error: any) {
            message.error(error.response?.data?.message || 'Lỗi khi xóa hóa đơn nháp');
        }
        setDeletingInvoiceIkey(null);
    };

    const handleViewInvoiceItems = (invoice: any) => {
        setViewingInvoice(invoice);
        setViewItemsModalOpen(true);
    };


    const handleExportExcel = async () => {
        try {
            setExportingExcel(true);
            let cfg: any = null;
            try {
                cfg = (await api.get('/system/company/internal')).data;
            } catch {
                cfg = null; // vẫn xuất file, để trống phần thông tin công ty
            }
            const seller = companyBrand({ ...(initialData?.company_info || {}), ...(cfg || {}) });
            const workbook = new ExcelJS.Workbook();
            const sheet = workbook.addWorksheet(isQuotation ? 'Bao_Gia' : 'Don_Hang');

            sheet.columns = [
                { header: '', key: 'stt', width: 6 },
                { header: '', key: 'hinh', width: 12 },
                { header: '', key: 'ten', width: 25 },
                { header: '', key: 'mota', width: 35 },
                { header: '', key: 'dvt', width: 8 },
                { header: '', key: 'sl', width: 8 },
                { header: '', key: 'dongia', width: 15 },
                { header: '', key: 'thanhtien', width: 15 },
            ];

            // Row 1: Logo & Title
            const r1 = sheet.addRow([seller.name, '', '', '', isQuotation ? 'BẢNG BÁO GIÁ' : 'ĐƠN ĐẶT HÀNG']);
            sheet.mergeCells('A1:D1');
            sheet.mergeCells('E1:H1');
            r1.getCell(1).font = { bold: true, size: 16, color: { argb: 'FF0070C0' } };
            r1.getCell(5).font = { bold: true, size: 18, color: { argb: 'FF0070C0' } };
            r1.getCell(5).alignment = { horizontal: 'center' };

            // Row 2: Company & Quote Number
            const r2 = sheet.addRow(['', '', '', '', `Số: ${initialData?.order_code || 'New'}`]);
            sheet.mergeCells('A2:D2');
            sheet.mergeCells('E2:H2');
            r2.getCell(1).font = { bold: true, color: { argb: 'FF555555' } };
            r2.getCell(5).alignment = { horizontal: 'center' };

            // Row 3: Date
            // The picker already holds the VN calendar day. Keep manual edits as calendar dates.
            const orderDay = form.getFieldValue('order_date');
            const dateStrDay = orderDay?.format('DD') ?? '';
            const dateStrMonth = orderDay?.format('MM') ?? '';
            const dateStrYear = orderDay?.format('YYYY') ?? '';
            const r3 = sheet.addRow(['', '', '', '', `Ngày ${dateStrDay} tháng ${dateStrMonth} năm ${dateStrYear}`]);
            sheet.mergeCells('A3:D3');
            sheet.mergeCells('E3:H3');
            r3.getCell(5).alignment = { horizontal: 'center' };
            r3.getCell(5).font = { italic: true };

            sheet.addRow([]);

            // Row 5: Ben Ban / Ben Mua Titles
            const r5 = sheet.addRow(['BÊN BÁN:', '', '', '', 'BÊN MUA:']);
            sheet.mergeCells('A5:D5');
            sheet.mergeCells('E5:H5');
            r5.getCell(1).font = { bold: true, color: { argb: 'FF0070C0' } };
            r5.getCell(5).font = { bold: true, color: { argb: 'FFD2691E' } };

            // Row 6: Address
            const r6 = sheet.addRow([seller.address, '', '', '', form.getFieldValue('vat_company_name') || initialData?.customer?.legal_name || initialData?.customer?.name || '']);
            sheet.mergeCells('A6:D6');
            sheet.mergeCells('E6:H6');
            r6.getCell(5).font = { bold: true };

            // Row 7: Phone / Address
            const r7 = sheet.addRow([seller.phone ? 'SĐT: ' + seller.phone : '', '', '', '', 'Địa chỉ: ' + (form.getFieldValue('vat_address') || initialData?.customer?.legal_address || initialData?.customer?.address || '')]);
            sheet.mergeCells('A7:D7');
            sheet.mergeCells('E7:H7');
            r7.getCell(5).alignment = { wrapText: true };

            // Row 8: MST / Phone
            const sellerTax = initialData?.company_info?.COMPANY_TAX_CODE && !/^0+$/.test(initialData.company_info.COMPANY_TAX_CODE)
                ? 'MST: ' + initialData.company_info.COMPANY_TAX_CODE
                : '';
            const r8 = sheet.addRow([sellerTax, '', '', '', 'SĐT: ' + (form.getFieldValue('contact_phone') || initialData?.customer?.phone || '')]);
            sheet.mergeCells('A8:D8');
            sheet.mergeCells('E8:H8');

            // Row 9: Email / MST
            const r9 = sheet.addRow([seller.email ? 'Email: ' + seller.email : '', '', '', '', 'MST: ' + (form.getFieldValue('vat_tax_code') || initialData?.customer?.tax_code || '')]);
            sheet.mergeCells('A9:D9');
            sheet.mergeCells('E9:H9');

            // Row 10: Sale Agent
            const r10 = sheet.addRow(['Sale Agent: ' + (initialData?.assigned_to?.full_name || '')]);
            sheet.mergeCells('A10:D10');
            
            sheet.addRow([]);

            const th = sheet.addRow(['STT', 'HÌNH', 'TÊN SẢN PHẨM', 'MÔ TẢ SẢN PHẨM', 'ĐVT', 'SL', 'ĐƠN GIÁ', 'THÀNH TIỀN']);
            th.eachCell((cell) => {
                cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF004E98' } };
                cell.alignment = { vertical: 'middle', horizontal: 'center' };
                cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
            });

            const getDirectLink = (url: string) => {
                if (!url) return '';
                if (url.includes('drive.google.com')) {
                    const match = url.match(/\/d\/([a-zA-Z0-9_-]+)/);
                    if (match && match[1]) return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w500`;
                }
                return url;
            };

            const downloadImage = async (url: string) => {
                try {
                    const res = await api.get(`/public/proxy-image?url=${encodeURIComponent(url)}`, { responseType: 'arraybuffer' });
                    return res.data;
                } catch (e) {
                    return null;
                }
            };

            let failedImages = 0;
            let rowIdx = sheet.rowCount + 1;
            for (let i = 0; i < orderItems.length; i++) {
                const item = orderItems[i];
                const isCombo = item.product?.product_type === 'COMBO';
                const rawDesc = item.product?.customer_description || '';
                const desc = isCombo ? cleanComboDescription(rawDesc) : rawDesc;
                const itemNums = normalizeSalesOrderExcelItem(item);
                const tr = sheet.addRow([
                    i + 1,
                    '',
                    item.product_name_real || item.product?.name || item.sku,
                    desc.replace(/\r\n/g, '\n').replace(/<[^>]*>?/gm, ''), // strip html if any
                    item.product?.unit || 'Cái',
                    itemNums.quantity,
                    itemNums.unitPrice,
                    itemNums.totalPrice
                ]);
                tr.height = 60;
                
                tr.getCell(3).alignment = { wrapText: true, vertical: 'top' };
                tr.getCell(4).alignment = { wrapText: true, vertical: 'top' };
                tr.getCell(5).alignment = { vertical: 'middle', horizontal: 'center' };
                tr.getCell(6).alignment = { vertical: 'middle', horizontal: 'center' };
                tr.getCell(7).alignment = { vertical: 'middle', horizontal: 'right' };
                tr.getCell(7).numFmt = '#,##0';
                tr.getCell(8).alignment = { vertical: 'middle', horizontal: 'right' };
                tr.getCell(8).numFmt = '#,##0';

                tr.eachCell({ includeEmpty: true }, (cell, colNumber) => {
                    if (colNumber <= 8) {
                        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
                    }
                });

                const imgUrl = getDirectLink(item.product?.image_url);
                if (imgUrl) {
                    const buffer = await downloadImage(imgUrl);
                    if (buffer?.byteLength) {
                        try {
                            const imageId = workbook.addImage({
                                buffer: buffer,
                                extension: imgUrl.toLowerCase().includes('png') ? 'png' : 'jpeg',
                            });
                            sheet.addImage(imageId, {
                                tl: { col: 1.1, row: rowIdx - 1 + 0.1 },
                                ext: { width: 65, height: 65 },
                            });
                        } catch { failedImages++; }
                    } else {
                        failedImages++;
                    }
                }
                rowIdx++;
            }

            // Tính lại từ dòng hàng: totalAmount trên màn hình đã gồm CK, VAT, phí ship.
            const totals = buildSalesOrderExcelSummary({
                items: orderItems,
                discount_rate: form.getFieldValue('discount_rate'),
                discount_amount: form.getFieldValue('discount_amount'),
                vat_rate: form.getFieldValue('vat_rate'),
                shipping_fee: form.getFieldValue('shipping_fee'),
                deposit_amount: form.getFieldValue('deposit_amount'),
            });

            const totalRow = sheet.addRow(['', '', '', '', '', '', 'Tổng tiền hàng:', totals.itemsSubtotal]);
            totalRow.getCell(7).font = { bold: true };
            totalRow.getCell(8).font = { bold: true };
            totalRow.getCell(8).numFmt = '#,##0';

            if (totals.discountAmount > 0) {
                const dr = sheet.addRow(['', '', '', '', '', '', 'Chiết khấu:', -totals.discountAmount]);
                dr.getCell(8).numFmt = '#,##0';
            }

            const vatRate = Number(form.getFieldValue('vat_rate')) || 0;
            if (totals.vatAmount > 0) {
                const vr = sheet.addRow(['', '', '', '', '', '', `Thuế GTGT (${vatRate}%):`, totals.vatAmount]);
                vr.getCell(8).numFmt = '#,##0';
            }

            if (totals.shippingFee > 0) {
                const sr = sheet.addRow(['', '', '', '', '', '', 'Phí vận chuyển:', totals.shippingFee]);
                sr.getCell(8).numFmt = '#,##0';
            }

            const deposit = totals.depositAmount;
            if (deposit > 0) {
                const dpr = sheet.addRow(['', '', '', '', '', '', 'Đã cọc:', deposit]);
                dpr.getCell(8).numFmt = '#,##0';
            }

            const finalTotal = totals.totalAmount;
            const remaining = totals.remainingAmount;

            const finalRow = sheet.addRow(['', '', '', '', '', '', 'Thanh toán:', finalTotal]);
            finalRow.getCell(7).font = { bold: true, color: { argb: 'FFFF0000' } };
            finalRow.getCell(8).font = { bold: true, color: { argb: 'FFFF0000' } };
            finalRow.getCell(8).numFmt = '#,##0';
            
            if (deposit > 0) {
                const remRow = sheet.addRow(['', '', '', '', '', '', 'Còn lại:', remaining]);
                remRow.getCell(7).font = { bold: true };
                remRow.getCell(8).font = { bold: true };
                remRow.getCell(8).numFmt = '#,##0';
            }

            // --- FOOTER START ---
            sheet.addRow([]);
            const termsContent = initialData?.terms_content || form.getFieldValue('terms_content') || '';
            if (termsContent) {
                const termTitleRow = sheet.addRow(['Điều khoản & Quy định']);
                termTitleRow.getCell(1).font = { bold: true, italic: true };
                
                const tr = sheet.addRow([termsContent.replace(/<[^>]*>?/gm, '')]); // strip HTML just in case
                sheet.mergeCells(`A${tr.number}:H${tr.number}`);
                tr.height = (termsContent.split('\n').length + 1) * 15;
                tr.getCell(1).alignment = { wrapText: true, vertical: 'top' };
                sheet.addRow([]);
            }

            const sigRow = sheet.addRow(['ĐẠI DIỆN BÊN MUA', '', '', '', '', 'ĐẠI DIỆN BÊN BÁN']);
            sheet.mergeCells(`A${sigRow.number}:C${sigRow.number}`);
            sheet.mergeCells(`F${sigRow.number}:H${sigRow.number}`);
            sigRow.getCell(1).font = { bold: true };
            sigRow.getCell(1).alignment = { horizontal: 'center' };
            sigRow.getCell(6).font = { bold: true };
            sigRow.getCell(6).alignment = { horizontal: 'center' };
            
            const sigTitle = sheet.addRow(['(Ký và ghi rõ họ tên)', '', '', '', '', '(Ký và ghi rõ họ tên)']);
            sheet.mergeCells(`A${sigTitle.number}:C${sigTitle.number}`);
            sheet.mergeCells(`F${sigTitle.number}:H${sigTitle.number}`);
            sigTitle.getCell(1).font = { italic: true };
            sigTitle.getCell(1).alignment = { horizontal: 'center' };
            sigTitle.getCell(6).font = { italic: true };
            sigTitle.getCell(6).alignment = { horizontal: 'center' };
            
            sheet.addRow([]);
            sheet.addRow([]);

            const buffer = await workbook.xlsx.writeBuffer();
            saveAs(new Blob([buffer]), `${isQuotation ? 'Bao_Gia' : 'Don_Hang'}_${initialData?.order_code || 'New'}.xlsx`);
            if (failedImages) message.warning(`Đã xuất, ${failedImages} ảnh không tải được`);
            else message.success('Xuất Excel thành công!');
        } catch (error) {
            console.error('Export Excel Error:', error);
            message.error('Lỗi khi xuất Excel');
        } finally {
            setExportingExcel(false);
        }
    };

    const fetchContractTemplates = async () => {
        try {
            const res = await api.get('/system/templates', { params: { lite: 1 } });
            setContractTemplates(res.data);
        } catch { message.error('Không tải được danh sách mẫu hợp đồng.'); }
    };

    useEffect(() => { fetchContractTemplates(); }, []);

    React.useLayoutEffect(() => {
        const turn = ++revisionTurn.current;
        setHistoryData(null);
        setRevisionFailed(false);
        if (!revisionId) return;
        api.get(`/sales/${revisionId}/revisions`).then(({ data }) => {
            if (!isCurrentRequest(turn, revisionTurn.current)) return;
            if (Array.isArray(data)) setHistoryData({ id: revisionId, rows: data });
            else setRevisionFailed(true);
        }).catch(() => {
            if (isCurrentRequest(turn, revisionTurn.current)) setRevisionFailed(true);
        });
        return () => { ++revisionTurn.current; };
    }, [revisionId, initialData]);

    const termsWarned = React.useRef(false);
    useEffect(() => {
        termsWarned.current = false;
    }, [open, initialData?.id, isQuotation]);

    useEffect(() => {
        const turn = ++configTurn.current;
        if (open) {
            const termPrefix = isQuotation ? 'QUOTE' : 'ORDER';
            const loadTermsList = async () => {
                let value;
                try {
                    const { data } = await api.get(`/system/config/${termPrefix}_TERMS_LIST`);
                    value = data?.value;
                } catch {
                    if (turn !== configTurn.current || termsWarned.current) return;
                    termsWarned.current = true;
                    message.warning('Không tải được danh sách mẫu điều khoản.');
                    return;
                }
                if (turn !== configTurn.current) return;
                try {
                    const list = value ? JSON.parse(value) : [];
                    if (Array.isArray(list) && list.every(t => t && typeof t === 'object' && !Array.isArray(t))) {
                        setQuoteTermsList(list);
                        return;
                    }
                } catch {
                    // JSON lỗi và dữ liệu sai cấu trúc dùng chung cảnh báo bên dưới.
                }
                setQuoteTermsList([]);
                if (!termsWarned.current) message.warning('Danh sách mẫu điều khoản sai định dạng.');
                termsWarned.current = true;
            };
            if (initialData?.id || initialData?.isClone) {
                // --- EDIT OR CLONE MODE ---
                const orderDate = dayjs(toVnDateString(initialData.order_date) ?? undefined);
                openedOrderDate.current = orderDate.format('YYYY-MM-DD');
                form.setFieldsValue({
                    ...initialData,
                    customer_id: initialData.customer?.id,
                    assigned_to_id: initialData.assigned_to?.id, // Map assigned user
                    order_date: orderDate,
                    delivery_date: initialData.delivery_date ? dayjs(initialData.delivery_date) : null,
                    discount_rate: initialData.discount_rate || 0,
                    discount_amount: initialData.discount_amount || 0,
                    vat_rate: initialData.vat_rate || 0,
                    is_production_sample_approved: initialData.is_production_sample_approved || false,

                    shipping_fee: initialData.shipping_fee || 0,
                    deposit_percent: initialData.deposit_percent || 0,
                    deposit_amount: initialData.deposit_amount || 0,
                    vat_company_name: initialData.vat_company_name || initialData.customer?.legal_name || initialData.customer?.name || '',
                    vat_tax_code: initialData.vat_tax_code || initialData.customer?.tax_code || '',
                    vat_address: initialData.vat_address || initialData.customer?.legal_address || initialData.customer?.address || '',
                    vat_invoice_link: initialData.vat_invoice_link || '',
                    vat_email: initialData.vat_email || initialData.customer?.einvoice_email || '',
                    require_invoice: initialData.require_invoice !== undefined ? initialData.require_invoice : true,

                    contact_name: initialData.contact_name,
                    contact_phone: initialData.contact_phone,
                    ...(initialData?.isClone ? { order_code: '' } : {}) // Reset code if clone
                });

                // FIX LỖI: Map dữ liệu từ Backend (subtotal) sang Frontend (total_price)
                const items = initialData.items?.map((i: any) => {
                    const qty = Number(i.quantity) || 0;
                    const price = Number(i.unit_price) || 0;
                    const prodInfo = products.find(p => p.value === (i.product?.sku || i.sku));

                    // Ưu tiên tính toán lại: SL * Đơn giá. Nếu không thì lấy subtotal từ DB.
                    const calculatedTotal = qty * price;

                    return {
                        ...i,
                        key: i.id || `temp-${Date.now()}-${Math.random()}`, // Ensure KEY exists for DragDrop
                        sku: i.product?.sku || i.sku,
                        unit: (i.unit && String(i.unit).trim()) || i.product?.unit || prodInfo?.unit,
                        unit_price: price,
                        quantity: qty,
                        total_price: calculatedTotal > 0 ? calculatedTotal : (Number(i.subtotal) || 0),
                        ...(initialData?.isClone ? { id: undefined, order_id: undefined } : {}) // Reset item IDs if clone
                    };
                }) || [];

                originalItems.current = items;
                setOrderItems(initialData.items == null ? undefined : items);
                calculateTotal(items);

                void loadTermsList();
            } else {
                // --- CREATE MODE ---
                form.resetFields();

                const isInternal = (initialData as any)?.isInternal;

                form.setFieldsValue({
                    order_code: '', // Let backend generate
                    order_date: vnCalendarDay(),
                    delivery_date: vnCalendarDay().add(25, 'day'), // Default: +25 days from order date
                    status: isQuotation ? 'QUOTATION' : 'SO_PENDING',
                    discount_rate: 0,
                    discount_amount: 0,
                    vat_rate: 0,
                    shipping_fee: 0,
                    // --- AUTO FILL FOR INTERNAL ---
                    customer_id: isInternal ? -1 : undefined, // Use -1 or handle effectively
                    ...(isInternal ? { note: 'Đơn nhập kho (Make to Stock)' } : {}),
                    require_invoice: true
                });

                // Load default terms & note from system config
                if (!isInternal) {
                    Promise.all([
                        api.get(`/system/config/${termPrefix}_TERMS_LIST`).catch(() => ({ data: null, failed: true })),
                        api.get(`/system/config/${termPrefix}_DEFAULT_TERMS`).catch(() => ({ data: null })),
                        api.get(`/system/config/${termPrefix}_DEFAULT_NOTE`).catch(() => ({ data: null })),
                    ]).then(([listRes, termsRes, noteRes]) => {
                        if (turn !== configTurn.current) return;
                        const updates: Record<string, string> = {};
                        let list: any[] = [];
                        let listWarning: string | null = (listRes as { failed?: boolean }).failed
                            ? 'Không tải được danh sách mẫu điều khoản.'
                            : null;
                        if (listRes.data?.value) {
                            try {
                                const parsed = JSON.parse(listRes.data.value);
                                if (Array.isArray(parsed) && parsed.every(t => t && typeof t === 'object' && !Array.isArray(t))) list = parsed;
                                else listWarning = 'Danh sách mẫu điều khoản sai định dạng.';
                            } catch {
                                listWarning = 'Danh sách mẫu điều khoản sai định dạng.';
                            }
                        }
                        if (listWarning && !termsWarned.current) {
                            termsWarned.current = true;
                            message.warning(listWarning);
                        }
                        if (list.length === 0 && termsRes.data?.value) {
                            list = [{ id: 'default', name: 'Điều khoản mặc định', content: termsRes.data.value, isDefault: true }];
                        }
                        setQuoteTermsList(list);

                        const defaults = {
                            terms_content: list.find(t => t.isDefault)?.content || termsRes.data?.value,
                            note: noteRes.data?.value,
                        };
                        for (const [name, value] of Object.entries(defaults)) {
                            if (value && !form.isFieldTouched(name) && !form.getFieldValue(name)) {
                                updates[name] = value;
                            }
                        }
                        if (Object.keys(updates).length > 0) form.setFieldsValue(updates);
                    });
                } else {
                    // For internal orders, we still want to load terms list so users can change it
                    void loadTermsList();
                }

                if (isInternal) {
                    // Mock Internal Customer if not exists in list, or just display "Nội Bộ"
                    // Better: Handle in rendering
                }

                originalItems.current = [];
                setOrderItems([]);
                setTotalAmount(0);
            }
            if (openCreditAfterCreateRef.current && openCreditAfterCreateRef.current === initialData?.id) {
                setActiveTab('2');
                openCreditAfterCreateRef.current = null;
            } else if (shouldResetDetailTab(prevDetailKey.current, { id: initialData?.id ?? null, open: !!open }, isPage)) {
                setActiveTab('1');
            }
            prevDetailKey.current = { id: initialData?.id ?? null, open: !!open };
            quoteDirty.current = false;
            setHistorySegment('quotation');
            setActivityLogsMounted(false);
        } else {
            // Đóng: lần mở sau coi như mở mới (về tab 1).
            prevDetailKey.current = null;
            setCreatedOrderForCredit(null);
            setNewOrderCreditBalance(0);
            setRememberCreditOffset(false);
            setPendingCreditModalAfterCreate(false);
            openCreditAfterCreateRef.current = null;
            newOrderCreditReqRef.current += 1;
        }
        return () => { ++configTurn.current; };
    }, [open, initialData, isQuotation]);

    useEffect(() => {
        if (open && pendingConfirmation) form.setFieldValue('status', pendingConfirmation.status);
    }, [open, initialData, pendingConfirmation, form]);

    useEffect(() => {
        if (historySegment === 'activity') setActivityLogsMounted(true);
    }, [historySegment]);

    const reloadZns = React.useRef<((id: unknown) => void) | null>(null);
    useEffect(() => {
        setLatestZnsLog(null);
        if (!canFetchZnsLog || !initialData?.id) return;
        const orderId = initialData.id;
        let turn = 0;
        const load = async (afterSend: boolean) => {
            const request = ++turn;
            try {
                const res = await api.get(`/zns/orders/${orderId}/latest-log`);
                if (isCurrentRequest(request, turn)) setLatestZnsLog(res.data);
            } catch {
                if (!isCurrentRequest(request, turn)) return;
                setLatestZnsLog(null);
                if (afterSend) message.warning('Chưa tải được trạng thái gửi ZNS mới nhất.');
            }
        };
        reloadZns.current = id => { if (id === orderId) void load(true); };
        void load(false);
        return () => {
            ++turn;
            reloadZns.current = null;
        };
    }, [canFetchZnsLog, initialData?.id]);

    const calculateTotal = (items: any[]) => {
        const { totalAmount: total } = calculateOrderTotals({
            items,
            discount_rate: form.getFieldValue('discount_rate'),
            discount_amount: form.getFieldValue('discount_amount'),
            vat_rate: form.getFieldValue('vat_rate'),
            shipping_fee: form.getFieldValue('shipping_fee'),
        });

        setTotalAmount(total);

        // Auto-recalculate deposit amount based on percentage
        const depositPercent = Number(form.getFieldValue('deposit_percent')) || 0;
        if (depositPercent > 0) {
            const autoDepositAmt = Math.round((total * depositPercent) / 100);
            form.setFieldsValue({ deposit_amount: autoDepositAmt });
        }
    };

    const handleAddItem = () => {
        markQuoteDirty();
        setOrderItems([...orderItems, { key: Date.now(), sku: undefined, quantity: 1, unit_price: 0, total_price: 0 }]);
    };

    const handleFormValuesChange = (changedValues: any) => {
        markQuoteDirty();
        if (changedValues.customer_id) {
            handleCustomerChange(changedValues.customer_id);
        }
    };

    const currentCustomerId = Form.useWatch('customer_id', form);
    const isNewSalesOrder = !activeInitialData?.id && !isQuotation && !initialData?.isInternal;
    useEffect(() => {
        setRememberCreditOffset(false);
        setNewOrderCreditBalance(0);
        const shouldFetch = shouldFetchNewOrderCredit({
            open,
            isNewOrder: isNewSalesOrder,
            isQuotation,
            isInternal: Boolean(initialData?.isInternal),
            customerId: currentCustomerId,
            canViewCredit: creditPermissions.canViewCredit,
        });
        if (!shouldFetch) {
            newOrderCreditReqRef.current += 1;
            return;
        }
        const reqId = ++newOrderCreditReqRef.current;
        api.get(`/finance/credit-offsets/customer/${Number(currentCustomerId)}`)
            .then((res) => {
                if (reqId !== newOrderCreditReqRef.current) return;
                const bal = Number(res?.data?.credit_balance || 0);
                setNewOrderCreditBalance(Number.isFinite(bal) && bal > 0 ? bal : 0);
            })
            .catch(() => {
                if (reqId !== newOrderCreditReqRef.current) return;
                setNewOrderCreditBalance(0);
            });
    }, [open, isNewSalesOrder, isQuotation, initialData?.isInternal, currentCustomerId, creditPermissions.canViewCredit]);

    const newOrderCreditBanner = isNewSalesOrder
        ? getNewOrderCreditBannerState({
            creditBalance: newOrderCreditBalance,
            canViewCredit: creditPermissions.canViewCredit,
            canApplyCredit: creditPermissions.canApplyCredit,
            isQuotation,
            rememberCredit: rememberCreditOffset,
        })
        : null;
    const currentContactName = Form.useWatch('contact_name', form);
    const currentContactPhone = Form.useWatch('contact_phone', form);
    const currentShippingAddress = Form.useWatch('shipping_address', form);
    const selectedCustomer = (currentCustomerId && latestCustomerMap[currentCustomerId]) || customers.find(c => c.id === currentCustomerId);
    const customerContacts = selectedCustomer?.contacts || [];

    const handleCustomerChange = (customerId: number) => {
        const customer = (customerId && latestCustomerMap[customerId]) || customers.find((c: any) => c.id === customerId);
        if (customer) {
            form.setFieldsValue({
                vat_company_name: customer.legal_name || customer.name || '',
                vat_tax_code: customer.tax_code || '',
                vat_address: customer.legal_address || customer.address || '',
                vat_email: customer.einvoice_email || customer.email || ''
            });
        }
    };

    const handleSyncCustomerLegalInfo = async () => {
        const customerId = form.getFieldValue('customer_id') || initialData?.customer_id || initialData?.customer?.id;
        if (!customerId || customerId === -1) {
            message.warning('Vui lòng chọn khách hàng trước khi đồng bộ thông tin pháp nhân!');
            return;
        }

        setSyncingLegalInfo(true);
        try {
            let customer = customers.find((c: any) => c.id === customerId);
            try {
                const res = await api.get(`/customers/${customerId}`);
                if (res.data) {
                    customer = res.data;
                    setLatestCustomerMap(prev => ({ ...prev, [customerId]: res.data }));
                }
            } catch (fetchErr) {
                console.warn('Could not fetch latest customer from API, using fallback:', fetchErr);
            }

            if (!customer) {
                message.error('Không tìm thấy thông tin khách hàng!');
                return;
            }

            const legalName = customer.legal_name || customer.name || '';
            const taxCode = customer.tax_code || '';
            const legalAddress = customer.legal_address || customer.address || '';
            const einvoiceEmail = customer.einvoice_email || customer.email || '';

            editFields({
                vat_company_name: legalName,
                vat_tax_code: taxCode,
                vat_address: legalAddress,
                vat_email: einvoiceEmail,
            });

            // Nếu chưa có người liên hệ và khách hàng có thông tin người đại diện pháp luật
            if (customer.legal_representative && !form.getFieldValue('contact_name')) {
                form.setFieldsValue({ contact_name: customer.legal_representative });
            }

            message.success(`Đã đồng bộ thông tin pháp nhân từ khách hàng (${customer.name || customer.code})!`);
        } catch (error: any) {
            console.error('Error syncing customer legal info:', error);
            message.error(error.message || 'Lỗi khi đồng bộ thông tin pháp nhân');
        } finally {
            setSyncingLegalInfo(false);
        }
    };

    const handleOpenCopyModal = async () => {
        setCopyQuotationModalOpen(true);
        setLoadingQuotesList(true);
        try {
            const currentCustId = form.getFieldValue('customer_id') || initialData?.customer_id || initialData?.customer?.id;
            const res = await api.get('/sales?lite=1');
            const all = Array.isArray(res.data) ? res.data : [];
            setAllSalesList(all);
            if (currentCustId && currentCustId !== -1) {
                setSelectedCopyCustomer(currentCustId);
            } else {
                setSelectedCopyCustomer('ALL');
            }
        } catch (e) {
            message.error('Không thể tải danh sách đơn/báo giá');
        } finally {
            setLoadingQuotesList(false);
        }
    };

    const handleExpandQuote = async (expanded: boolean, record: any) => {
        if (expanded && !quoteDetailsCache[record.id]) {
            setLoadingQuoteId(record.id);
            try {
                const res = await api.get(`/sales/${record.id}`);
                setQuoteDetailsCache(prev => ({ ...prev, [record.id]: res.data }));
            } catch (e) {
                message.error('Không thể tải chi tiết sản phẩm của báo giá');
            } finally {
                setLoadingQuoteId(null);
            }
        }
    };

    const handleCopyQuotation = async (quotation: any) => {
        try {
            let fullQuotation = quoteDetailsCache[quotation.id];
            if (!fullQuotation) {
                const res = await api.get(`/sales/${quotation.id}`);
                fullQuotation = res.data;
                setQuoteDetailsCache(prev => ({ ...prev, [quotation.id]: fullQuotation }));
            }
            const items = (fullQuotation.items || []).map((i: any, idx: number) => {
                const prodInfo = products.find(p => p.value === (i.product?.sku || i.sku));
                return {
                    key: Date.now() + idx,
                    sku: i.product?.sku || i.sku,
                    unit: (i.unit && String(i.unit).trim()) || i.product?.unit || prodInfo?.unit || 'Cái',
                    quantity: Number(i.quantity) || 1,
                    unit_price: Number(i.unit_price) || 0,
                    total_price: (Number(i.quantity) || 1) * (Number(i.unit_price) || 0),
                    note: i.note || '',
                    variant_color: i.variant_color || '',
                    vat_content: i.vat_content || '',
                    sample_image: i.sample_image,
                    image_url: i.image_url,
                    price_ranges: i.price_ranges,
                    customer_note: i.customer_note,
                    internal_note: i.internal_note
                };
            });
            setOrderItems(items);
            calculateTotal(items);
            editFields({
                delivery_date: fullQuotation.delivery_date ? dayjs(fullQuotation.delivery_date) : null,
                note: fullQuotation.note || '',
                internal_note: fullQuotation.internal_note || '',
                terms_content: fullQuotation.terms_content || form.getFieldValue('terms_content')
            });
            setCopyQuotationModalOpen(false);
            message.success(`Đã copy ${items.length} sản phẩm từ báo giá ${fullQuotation.order_code}`);
        } catch (e: any) {
            message.error('Lỗi khi tải chi tiết báo giá để copy: ' + (e.message || ''));
        }
    };

    const handleItemChange = (index: number, field: string, value: any) => {
        const newItems = [...orderItems];
        const item = { ...newItems[index], [field]: value };

        if (field === 'sku') {
            const prod = products.find(p => p.value === value);
            if (prod) {
                item.unit_price = prod.price;
                item.unit = prod.unit;
                item._description = prod.description;
                item._type = prod.type;
                item.image_url = undefined; // Clear custom image to fallback to product default
                
                // Auto-update of vat_content has been removed per user request
            }
        }

        // Tính lại thành tiền ngay khi thay đổi số lượng hoặc đơn giá
        if (field === 'quantity' || field === 'unit_price' || field === 'sku') {
            const qty = Number(item.quantity) || 0;
            const price = Number(item.unit_price) || 0;
            item.total_price = qty * price;
        }

        newItems[index] = item;
        markQuoteDirty();
        setOrderItems(newItems);
        calculateTotal(newItems);
    };

    const handleRemoveItem = (index: number) => {
        const newItems = orderItems.filter((_: any, i: number) => i !== index);
        markQuoteDirty();
        setOrderItems(newItems);
        calculateTotal(newItems);
    };

    const handleReorderItems = (newItems: any[]) => {
        markQuoteDirty();
        setOrderItems(newItems);
    };

    const saveChanges = async (beforeRevision: boolean) => {
        if (readOnly || !(initialData?.id ? canUpdateSales : canCreateSales)) return false;
        if (productsLoading) {
            message.warning('Đang tải danh mục sản phẩm, vui lòng đợi...');
            return false;
        }
        try {
            const { status: _status, is_production_sample_approved: _sampleApproval, order_date, ...values } = form.getFieldsValue(true);

            const { totalAmount: computedTotalAmount } = calculateOrderTotals({
                items: orderItems,
                discount_rate: values.discount_rate,
                discount_amount: values.discount_amount,
                vat_rate: values.vat_rate,
                shipping_fee: values.shipping_fee,
            });
            const payload = {
                ...values,
                ...orderDateForSave(!!initialData?.id && !aiDraftId, openedOrderDate.current, order_date?.format('YYYY-MM-DD') ?? null),
                delivery_date: values.delivery_date ? values.delivery_date.format('YYYY-MM-DD') : null,
                total_amount: computedTotalAmount,
                items: orderItems.map(i => ({
                    sku: i.sku,
                    quantity: i.quantity,
                    unit_price: i.unit_price,
                    vat_content: i.vat_content,
                    sample_image: i.sample_image,
                    image_url: i.image_url, // <--- Add this!
                    total_price: i.total_price, // Frontend gửi total_price, Backend sẽ map vào subtotal
                    price_ranges: i.price_ranges,
                    customer_note: i.customer_note,
                    internal_note: i.internal_note
                }))
            };

            if (aiDraftId) {
                const draftResult = await confirmDraft(aiDraftId, { ...payload, is_quotation: isQuotation });
                message.success(isQuotation ? 'Xác nhận nháp báo giá thành công' : 'Xác nhận nháp đơn hàng thành công');
                if (!isQuotation && rememberCreditOffset && creditPermissions.canApplyCredit && draftResult?.result_ref?.id) {
                    const detailRes = await api.get(`/sales/${draftResult.result_ref.id}`).catch(() => null);
                    const createdOrder = detailRes?.data;
                    if (createdOrder?.id && createdOrder?.order_code) {
                        openCreditAfterCreateRef.current = createdOrder.id;
                        setPendingCreditModalAfterCreate(true);
                        setRememberCreditOffset(false);
                        setCreatedOrderForCredit(createdOrder);
                        onOrderCreated?.(createdOrder);
                        void safeOnSuccess();
                        setActiveTab('2');
                        return;
                    }
                }
                if (await safeOnSuccess()) onClose();
                return;
            }

            let createdPath: string | null = null;
            if (initialData?.id) {
                // Form cũng giữ items từ initialData, nên loại hẳn trường này khỏi PUT.
                const { items, ...fields } = payload;
                await api.put(`/sales/${initialData.id}`, shouldSendOrderItems(originalItems.current, orderItems)
                    ? { ...fields, items } : fields);
                message.success('Cập nhật thành công');
            } else {
                const response = await api.post('/sales', { ...payload, is_quotation: isQuotation });
                if (composer) createdPath = buildQuoteComposerPath(response.data?.id);
                message.success(isQuotation ? 'Tạo báo giá thành công' : 'Tạo đơn hàng thành công');
                if (!isQuotation && rememberCreditOffset && creditPermissions.canApplyCredit && response.data?.id && response.data?.order_code) {
                    const detailRes = await api.get(`/sales/${response.data.order_code}`).catch(() => null);
                    const createdOrder = detailRes?.data || response.data;
                    openCreditAfterCreateRef.current = createdOrder.id;
                    setPendingCreditModalAfterCreate(true);
                    setRememberCreditOffset(false);
                    setCreatedOrderForCredit(createdOrder);
                    onOrderCreated?.(createdOrder);
                    void safeOnSuccess();
                    setActiveTab('2');
                    return;
                }
            }
            quoteDirty.current = false;
            if (beforeRevision) return true;
            if (composer) {
                if (initialData?.id) {
                    const r = await waitWithTimeout(Promise.resolve().then(() => onSuccess()), 15000);
                    if (r === 'timeout' || r === 'error') {
                        message.warning('Đã lưu thay đổi nhưng chưa tải lại được báo giá. Tải lại trang để xem bản mới nhất.');
                    }
                }
                else if (createdPath) navigate(createdPath, { replace: true });
                else message.warning('Đã lưu nhưng không nhận được mã báo giá. Vui lòng kiểm tra danh sách.');
                return;
            }
            await refreshAndClose();
        } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi lưu đơn hàng'); }
    };

    const runWrite = async (operation: () => Promise<unknown>) => {
        if (writing.current || loading) return;
        writing.current = true;
        setLoading(true);
        try {
            await operation();
        } finally {
            writing.current = false;
            setLoading(false);
        }
    };

    const handleSave = () => runWrite(() => saveChanges(false));

    // Status actions reload the order and close the drawer, so unsaved form edits would be lost.
    const confirmUnsavedChanges = (run: () => Promise<void>) => {
        if (!form.isFieldsTouched()) {
            void run();
            return;
        }
        Modal.confirm({
            title: 'Có thay đổi chưa lưu',
            content: 'Các chỉnh sửa chưa lưu trên đơn hàng sẽ bị mất khi thực hiện thao tác này. Tiếp tục?',
            okText: 'Tiếp tục',
            cancelText: 'Hủy',
            onOk: () => run(),
        });
    };

    const handleCompleteOrder = () => confirmUnsavedChanges(async () => {
        if (!canUpdateSales) return;
        if (!initialData?.id) return;
        const paidAmt = Number(initialData.paid_amount) || 0;
        const remainingAmt = calculateOrderDebt({
            ...initialData,
            total_amount: totalAmount ?? initialData.total_amount,
        });
        Modal.confirm({
            title: `Xác nhận hoàn tất đơn hàng ${initialData.order_code || ''}?`,
            content: (
                <div>
                    <div>Mã đơn: <b>{initialData.order_code}</b></div>
                    <div>Đã thu: <b>{formatCurrencyVND(paidAmt)}</b></div>
                    <div>Còn phải thu: <b>{formatCurrencyVND(remainingAmt)}</b></div>
                </div>
            ),
            okText: 'Hoàn tất đơn hàng',
            cancelText: 'Hủy',
            onOk: async () => {
                try {
                    await api.post(`/sales/${initialData.id}/complete`);
                    message.success('Đã hoàn tất đơn hàng'); await refreshAndClose();
                } catch (e: any) { message.error(e.response?.data?.message || 'Lỗi khi hoàn tất đơn'); }
            },
        });
    });

    const handleOrderTransition = (action: 'convert' | 'mark-deposited' | 'start-production' | 'production-sample-approval', approved?: boolean) => confirmUnsavedChanges(async () => {
        if (!initialData?.id || !(action === 'convert' ? canCreateSales : canUpdateSales)) return;
        if (action === 'start-production' && !isProductionEnabled) return;
        try {
            const id = initialData.id;
            if (action === 'convert') await api.post(`/sales/${id}/convert`, { accepted: true });
            else if (action === 'mark-deposited') await api.post(`/sales/${id}/mark-deposited`, { approved });
            else if (action === 'start-production') await api.post(`/sales/${id}/start-production`, { approved });
            else await api.post(`/sales/${id}/production-sample-approval`, { approved });
            message.success('Đã cập nhật trạng thái đơn hàng');
            if (action === 'convert' && composer) {
                const orderPath = buildOrderWorkspacePath(id);
                if (orderPath) { navigate(orderPath, { replace: true }); return; }
            }
            await refreshAndClose();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi cập nhật trạng thái');
        }
    });

    const [revertDepositOpen, setRevertDepositOpen] = useState(false);
    const [revertReason, setRevertReason] = useState('');
    const [revertSubmitting, setRevertSubmitting] = useState(false);

    const submitRevertDeposit = async () => {
        if (!initialData?.id || !canRevertStatus) return;
        const reason = revertReason.trim();
        if (!reason) {
            message.warning('Vui lòng nhập lý do');
            return;
        }
        setRevertSubmitting(true);
        try {
            const { data } = await api.post(`/sales/${initialData.id}/revert-deposit`, { reason });
            message.success('Đã chuyển đơn hàng về trạng thái ' + salesOrderStatus(data?.status ?? revertStatus).label);
            setRevertDepositOpen(false);
            await refreshAndClose();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi cập nhật trạng thái');
        } finally {
            setRevertSubmitting(false);
        }
    };

    const handleApproveSamples = () => confirmUnsavedChanges(async () => {
        if (!canUpdateSales) return;
        if (!initialData?.id) return;
        try {
            await api.post(`/sales/${initialData.id}/approve-samples`);
            message.success('Đã duyệt mẫu thành công');
            await refreshAndClose();
        } catch (e) {
            message.error('Lỗi khi duyệt mẫu');
        }
    });

    const handleCancelOrder = async () => {
        if (!canUpdateSales) return;
        if (!initialData?.id || !cancelReason) return;
        try {
            await api.post(`/sales/${initialData.id}/cancel`, { reason: cancelReason });
            message.success('Đã hủy đơn hàng');
            setCancelModalOpen(false);
            setCancelReason('');
            await refreshAndClose();
        } catch {
            message.error('Lỗi khi hủy đơn');
        }
    };

    const handleCreateRevision = () => {
        if (!canCreateSales || !initialData?.id || readOnly || writing.current) return;
        const create = () => runWrite(async () => {
            const dirty = quoteDirty.current;
            if (dirty && !(await saveChanges(true))) return;
            try {
                await api.post(`/sales/${initialData.id}/revision`, {});
                message.success('Đã tạo phiên bản mới');
            } catch {
                message.error('Lỗi tạo phiên bản');
                if (dirty) {
                    const r = await waitWithTimeout(Promise.resolve().then(() => onSuccess()), 15000);
                    if (r === 'timeout' || r === 'error') {
                        message.warning('Đã lưu thay đổi nhưng chưa tải lại được đơn. Đóng và mở lại để xem bản mới nhất.');
                    }
                }
                return;
            }
            if (!isPage) return refreshAndClose();
            const r = await waitWithTimeout(Promise.resolve().then(() => onSuccess()), 15000);
            if (r === 'timeout' || r === 'error') {
                message.warning('Đã tạo phiên bản mới nhưng chưa tải lại được đơn. Đóng và mở lại để xem bản mới nhất.');
            }
        });
        if (!quoteDirty.current) return create();
        if (!canUpdateSales) {
            message.warning('Bạn không có quyền lưu thay đổi trên báo giá này.');
            return;
        }
        Modal.confirm({
            title: 'Báo giá có thay đổi chưa lưu',
            okText: 'Lưu thay đổi rồi tạo phiên bản',
            cancelText: 'Huỷ',
            onOk: create,
        });
    };

    const handleCreateProject = async () => {
        if (!isProjectsEnabled || !canCreateProject) return;
        if (!initialData?.id) return;
        try {
            setLoading(true);
            await api.post(`/projects/from-so/${initialData.id}`);
            message.success('Đã tạo/cập nhật dự án thành công');
            safeOnSuccess();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Có lỗi khi tạo dự án');
        } finally {
            setLoading(false);
        }
    };

    const handleBookItems = async () => {
        if (!canCreateSales) return;
        if (!initialData?.id) return;
        try {
            setLoading(true);
            const res = await api.post(`/sales/${initialData.id}/book-items`);
            if (res.data?.success === false) {
                message.error(res.data.errors?.join(', ') || 'Không thể giữ kho');
            } else {
                message.success(res.data?.message || 'Đã giữ kho (Booking) thành công cho các sản phẩm');
                safeOnSuccess(); // Nạp lại dữ liệu đơn hàng
            }
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi giữ kho (có thể do hết tồn kho khả dụng)');
        } finally {
            setLoading(false);
        }
    };


    const confirmDelete = (type: 'quote' | 'order', id: number) => {
        if (!canDeleteSales) return;
        Modal.confirm({
            title: 'Xác nhận xóa',
            content: `Xóa ${type === 'quote' ? 'báo giá' : 'đơn hàng'} ${initialData.order_code}? Thao tác không thể hoàn tác.`,
            okText: 'Xóa',
            cancelText: 'Hủy',
            okButtonProps: { danger: true },
            onOk: async () => {
                try {
                    if (!canDeleteSales) return;
                    await api.delete(`/sales/${type === 'quote' ? 'quote/' : ''}${id}`);
                    message.success('Đã xóa thành công');
                    if (!isPage) safeOnSuccess();
                    onClose();
                } catch (e: any) {
                    message.error(e?.response?.data?.message || 'Lỗi khi xóa');
                }
            }
        });
    };

    const canSave = !readOnly && (initialData?.id ? canUpdateSales : canCreateSales);
    const openFullPage = (path: string) => {
        const go = () => { onClose(); navigate(path); };
        if (!quoteDirty.current) return go();
        Modal.confirm({
            title: 'Bạn có sửa đổi chưa lưu. Mở trang đầy đủ sẽ bỏ các sửa đổi này.',
            okText: 'Bỏ sửa đổi và mở',
            cancelText: 'Ở lại',
            onOk: go,
        });
    };
    const handleClose = () => {
        if (!(composer && !readOnly && quoteDirty.current)) { onClose(); return; }
        Modal.confirm({
            title: 'Có thay đổi chưa lưu',
            content: 'Các chỉnh sửa chưa lưu trên báo giá sẽ bị mất nếu rời trang. Rời trang?',
            okText: 'Rời trang',
            cancelText: 'Ở lại',
            onOk: onClose,
        });
    };
    useEffect(() => {
        if (!composer) return undefined;
        const onBefore = (e: BeforeUnloadEvent) => {
            if (!readOnly && quoteDirty.current) { e.preventDefault(); e.returnValue = ''; }
        };
        const onResize = () => setNarrow(window.innerWidth <= 1366);
        window.addEventListener('beforeunload', onBefore);
        window.addEventListener('resize', onResize);
        return () => { window.removeEventListener('beforeunload', onBefore); window.removeEventListener('resize', onResize); };
    }, [composer, readOnly]);
    const watchDiscountRate = Form.useWatch('discount_rate', form);
    const watchDiscountAmount = Form.useWatch('discount_amount', form);
    const watchVatRate = Form.useWatch('vat_rate', form);
    const watchShipping = Form.useWatch('shipping_fee', form);
    const quoteTotals = calculateOrderTotals({
        items: orderItems,
        discount_rate: watchDiscountRate,
        discount_amount: watchDiscountAmount,
        vat_rate: watchVatRate,
        shipping_fee: watchShipping,
    });
    const showConfirm = !isMobile && !isQuotation && canUpdateSales && !!initialData?.id
        && orderStatus === 'SO_PENDING' && !confirmedOrder?.confirmed_at;
    const canComplete = canUpdateSales && !isQuotation && initialData?.status === 'DELIVERED';
    const actions: {
        key: string;
        label: string;
        icon: React.ReactNode;
        onClick?: () => void;
        danger?: boolean;
        disabled?: boolean;
    }[] = [];

    if (initialData && isQuotation) {
        if (canCreateSales) actions.push({ key: 'rev', label: 'Tạo phiên bản mới', icon: <CopyOutlined />, disabled: loading, onClick: handleCreateRevision });
        actions.push({ key: 'hist', label: 'Lịch sử', icon: <HistoryOutlined />, onClick: () => setRevisionModalOpen(true) });
    }
    if (initialData && !isQuotation && initialData.status !== 'CANCELLED') {
        if (canCreateSales && initialData.status !== 'COMPLETED') {
            actions.push({ key: 'book', label: 'Giữ Kho (Book)', icon: <LockOutlined />, onClick: handleBookItems });
        }
        if (isMarketingEnabled) {
            actions.push({
                key: 'zns_send',
                label: canUpdateSales ? 'Gửi ZNS Xác Nhận' : 'Gửi ZNS Xác Nhận (Cần quyền SALES:update)',
                icon: <MessageOutlined />,
                disabled: !canUpdateSales,
                onClick: canUpdateSales ? () => setSendZnsModalOpen(true) : undefined,
            });
        }
        if (isProjectsEnabled && canCreateProject) actions.push({ key: 'proj', label: 'Tạo Dự án', icon: <AppstoreAddOutlined />, onClick: handleCreateProject });
    }
    if (!isMobile || initialData) {
        actions.push({ key: 'copy_q', label: isMobile ? 'Copy từ Báo giá / Đơn cũ' : 'Copy Báo Giá Cũ', icon: <CopyOutlined />, onClick: handleOpenCopyModal });
    }
    if (canReturnThisOrder) actions.push({ key: 'return', label: 'Khách trả hàng', icon: <RollbackOutlined />, onClick: () => setReturnModalOpen(true) });
    if (isMobile && canComplete) actions.push({ key: 'comp', label: 'Hoàn tất', icon: <CheckCircleOutlined />, onClick: handleCompleteOrder });
    if (canUpdateSales && !isQuotation && initialData && initialData.status !== 'CANCELLED' && initialData.status !== 'COMPLETED') {
        actions.push({ key: 'cancel', label: 'Hủy Đơn', icon: <DeleteOutlined />, danger: true, onClick: () => setCancelModalOpen(true) });
    }
    if (canDeleteSales && initialData && isQuotation) {
        actions.push({ key: 'del_q', label: 'Xóa Báo Giá', icon: <DeleteOutlined />, danger: true, onClick: () => confirmDelete('quote', initialData.id) });
    }
    if (canDeleteSales && !isQuotation && ['SO_PENDING', 'SO_CONFIRMED'].includes(orderStatus)) {
        actions.push({ key: 'del_o', label: 'Xóa đơn hàng', icon: <DeleteOutlined />, danger: true, onClick: () => confirmDelete('order', initialData.id) });
    }

    const primaryCount = 1 + Number(canSave) + Number(showConfirm) + Number(!isMobile && canComplete);
    const { visible, menu } = splitSalesFooter(actions, primaryCount, Boolean(isMobile));
    const footerSize = isMobile ? 'small' : 'middle';
    const showFooter = !composer && shouldShowOrderDetailFooter(activeTab);
    const showSampleTab = shouldShowProductionSampleTab(initialData, isQuotation);
    const showReturnsTab = hasOrderReturnsOrAllowed(initialData, canReturnThisOrder, returnsRefreshKey > 0);
    const orderSummary = buildSalesOrderSummary({
        order: pendingConfirmation ? { ...initialData, status: orderStatus } : initialData,
        items: editedItems,
        deliveries: Array.isArray(summaryDeliveries) ? summaryDeliveries : undefined,
        liveTotalAmount: totalAmount,
        isQuotation,
    });
    // Ẩn ô Tiến độ giao khi không có nguồn dữ liệu (báo giá, đơn chưa lưu, tải phiếu giao lỗi).
    const showDeliveryProgress = !isQuotation && Boolean(initialData?.id) && summaryDeliveries !== null;
    const summaryColumns = showDeliveryProgress ? 4 : 3;
    const pendingReceiptAmount = Math.round(
        payments.history
            .filter(isPendingReceipt)
            .reduce((sum, item) => sum + Math.max(0, Number(item.allocated_amount ?? item.amount) || 0), 0),
    );
    const handleTabChange = (key: string) => {
        const normalized = normalizeSalesOrderTabKey(key);
        setActiveTab(normalized.tabKey);
        if (normalized.historySegment) {
            setHistorySegment(normalized.historySegment);
        }
    };

    return (
        <DetailShell
            isPage={isPage}
            open={open}
            onClose={handleClose}
            isMobile={isMobile}
            orderCode={initialData?.order_code}
            isQuotation={isQuotation}
            title={
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: isMobile ? 14 : 16 }}>
                        {payments.history.some(isPendingReceipt) && <Tag color="warning">Chờ kế toán xác nhận</Tag>}
                        {(payments.loaded ? payments.history.some(isReturnedReceipt) : Boolean(initialData?.has_returned_payment)) && <Tag color="error">Kế toán trả lại khoản thu</Tag>}
                        {initialData?.order_code ? `${isQuotation ? 'Báo Giá' : 'Đơn Hàng'} #${initialData.order_code}` : (isQuotation ? 'Báo giá mới' : 'Đơn hàng mới')}
                        {initialData?.version > 1 && <Tag color="orange" style={{ marginLeft: 5 }}>v{initialData?.version}</Tag>}
                        {initialData?.status === 'COMPLETED' && <Tag color="green" style={{ marginLeft: 5 }}>Hoàn tất</Tag>}
                        {returnProgressTag && <Tag color={returnProgressTag.color} style={{ marginLeft: 5 }}>{returnProgressTag.label}</Tag>}
                    </span>
                    {!isQuotation && confirmedOrder?.confirmed_at && (
                        <Tooltip title="Xác nhận nội bộ và chốt ước tính chi phí ban đầu.">
                            <Tag color="cyan" icon={<CheckCircleOutlined />}>
                                Xác nhận nội bộ · {confirmedOrder.confirmed_by_name} · {formatVnDateTime(confirmedOrder.confirmed_at, '-', 'HH:mm DD/MM/YYYY')}
                            </Tag>
                        </Tooltip>
                    )}
                    {isMarketingEnabled && latestZnsLog && (
                        latestZnsLog.status === 'SUCCESS' ? (
                            <Tooltip title={`ZNS Xác nhận đã gửi lúc ${formatVnDateTime(latestZnsLog.created_at, '-', 'HH:mm DD/MM/YYYY')} đến ${latestZnsLog.phone} (Mã tin: ${latestZnsLog.msg_id || 'OK'})`}>
                                <Tag color="blue" icon={<CheckCircleOutlined />} style={{ cursor: 'pointer' }}>
                                    ZNS: Đã xác nhận
                                </Tag>
                            </Tooltip>
                        ) : (
                            <Tooltip title={`Lỗi gửi ZNS: ${latestZnsLog.error_message} (${formatVnDateTime(latestZnsLog.created_at, '-', 'HH:mm DD/MM')})`}>
                                <Tag color="red" icon={<CloseCircleOutlined />} style={{ cursor: 'pointer' }}>
                                    ZNS: Thất bại
                                </Tag>
                            </Tooltip>
                        )
                    )}
                </div>
            }
            expandButton={!isPage && initialData?.id && isQuotation && buildQuoteComposerPath(initialData.id) ? (
                <Button size="small" icon={<ExpandOutlined />} onClick={() => openFullPage(buildQuoteComposerPath(initialData.id)!)}>Mở trang soạn đầy đủ</Button>
            ) : !isPage && initialData?.id && !isQuotation && buildOrderWorkspacePath(initialData.id) ? (
                <Button size="small" icon={<ExpandOutlined />} onClick={() => openFullPage(buildOrderWorkspacePath(initialData.id)!)}>Mở trang đầy đủ</Button>
            ) : null}
            footer={showFooter ? (
                <Space wrap size={6} style={{ width: '100%', justifyContent: 'flex-end' }}>
                    {!isPage && <Button size={footerSize} onClick={onClose}>Đóng</Button>}
                    {canSave && (
                        <Button size={footerSize} type="primary" icon={<SaveOutlined />} loading={loading} disabled={productsLoading} onClick={handleSave}>
                            {isMobile ? 'Lưu' : 'Lưu Thông Tin'}
                        </Button>
                    )}
                    {showConfirm && (
                        <Popconfirm title="Ghi nhận xác nhận đơn hàng?" okText="Xác nhận" cancelText="Huỷ" onConfirm={handleConfirmOrder}>
                            <Button loading={confirmingOrder}>Xác nhận đơn</Button>
                        </Popconfirm>
                    )}
                    {!isMobile && canComplete && (
                        <Button type="primary" icon={<CheckCircleOutlined />} onClick={handleCompleteOrder}>Hoàn tất đơn hàng</Button>
                    )}
                    {visible.map(({ key, label, ...props }) => (
                        <Button key={key} {...props}>{label}</Button>
                    ))}
                    {menu.length > 0 && (
                        <Dropdown menu={{ items: menu }} trigger={['click']} placement="topRight">
                            <Button size={footerSize} icon={<MoreOutlined />}>Thêm</Button>
                        </Dropdown>
                    )}
                </Space>
            ) : null}
        >
            <div
                style={{
                    flexShrink: 0,
                    padding: isMobile ? '8px 12px' : '10px 24px',
                    background: 'rgba(255, 255, 255, 0.92)',
                    borderBottom: '1px solid #f0f0f0',
                    backdropFilter: 'blur(8px)',
                }}
            >
                <div
                    style={{
                        display: 'grid',
                        gridTemplateColumns: isMobile ? 'repeat(2, minmax(0, 1fr))' : `repeat(${summaryColumns}, minmax(0, 1fr)) auto`,
                        gap: isMobile ? '6px 10px' : '8px 16px',
                        alignItems: 'center',
                    }}
                >
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, color: '#8c8c8c', lineHeight: '16px' }}>Giá trị đơn</div>
                        <div style={{ fontSize: isMobile ? 13 : 14, fontWeight: 600, color: '#1f1f1f', whiteSpace: 'nowrap' }}>
                            {orderSummary.orderValueText}
                        </div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, color: '#8c8c8c', lineHeight: '16px' }}>Đã thu</div>
                        <div style={{ fontSize: isMobile ? 13 : 14, fontWeight: 600, color: '#389e0d', whiteSpace: 'nowrap' }}>
                            {orderSummary.paidAmountText}
                        </div>
                    </div>
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 11, color: '#8c8c8c', lineHeight: '16px' }}>Còn phải thu</div>
                        <div style={{ fontSize: isMobile ? 13 : 14, fontWeight: 600, color: orderSummary.remainingAmount && orderSummary.remainingAmount > 0 ? '#cf1322' : '#595959', whiteSpace: 'nowrap' }}>
                            {orderSummary.remainingAmountText}
                        </div>
                        {pendingReceiptAmount > 0 && (
                            <div style={{ fontSize: 11, color: '#d48806', lineHeight: '16px' }}>
                                Đang chờ xác nhận: {formatCurrencyVND(pendingReceiptAmount)}
                            </div>
                        )}
                    </div>
                    {showDeliveryProgress && (
                        <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 11, color: '#8c8c8c', lineHeight: '16px' }}>Tiến độ giao</div>
                            <div style={{ fontSize: isMobile ? 13 : 14, fontWeight: 600, color: '#1677ff', whiteSpace: 'nowrap' }}>
                                {orderSummary.deliveryProgressText}
                            </div>
                        </div>
                    )}
                    <div
                        style={{
                            gridColumn: isMobile ? '1 / -1' : undefined,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: isMobile ? 'flex-start' : 'flex-end',
                            gap: 6,
                            flexWrap: 'wrap',
                        }}
                    >
                        <Tag color={orderSummary.statusMeta.color} style={{ margin: 0 }}>
                            {orderSummary.statusMeta.label}
                        </Tag>
                    </div>
                </div>
            </div>
            <div style={composer && !narrow ? { display: 'flex', alignItems: 'flex-start', gap: 16, padding: 24, flex: 1, minWidth: 0 } : { display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0, minWidth: 0 }}>
            <div
                style={composer
                    ? {
                        flex: 1,
                        minWidth: 0,
                        paddingTop: narrow ? (isMobile ? 8 : 16) : 0,
                        paddingLeft: narrow ? (isMobile ? 8 : 16) : 0,
                        // Chừa chỗ nút Copilot nổi (cách phải + rộng nút), cùng hằng với CopilotPanel.tsx.
                        paddingRight: narrow ? (isMobile ? 8 : FLOATING_ACTION_RIGHT + FLOATING_ACTION_SIZE) : 0,
                        paddingBottom: narrow ? 8 : 0,
                    }
                    : { flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: isMobile ? 8 : 24 }}
            >
            {composer && !lockedQuote && initialData?.id && <QuoteRevisionBar revisions={revisions} products={products} />}
            {aiDraftId && (
                <Alert
                    type="warning"
                    showIcon
                    icon={<RobotOutlined />}
                    message="Nháp do AI soạn — kiểm tra kỹ trước khi lưu."
                    style={{ marginBottom: 16, borderRadius: 6 }}
                />
            )}
            <Tabs activeKey={activeTab} onChange={handleTabChange} size={isMobile ? 'small' : 'middle'}>
                <Tabs.TabPane tab={isMobile ? 'SP' : 'Thông tin & Sản phẩm'} key="1">
                    <Form form={form} layout="vertical" onValuesChange={handleFormValuesChange} disabled={readOnly || lockedQuote} style={composer ? { display: 'flex', flexDirection: 'column' } : undefined}>
                        <Row gutter={[16, isMobile ? 0 : 16]}>
                            <Col xs={24} sm={8}><Form.Item name="order_code" label="Mã đơn"><Input disabled placeholder="Tự động" /></Form.Item></Col>
                            <Col xs={24} sm={8}>
                                <Form.Item name="customer_id" label={<Space>Khách hàng
                                    {onReloadCustomers && !lockedQuote && !readOnly && (
                                        <Button type="link" size="small" loading={customerState?.loading} onClick={onReloadCustomers}>
                                            {customerState?.error ? 'Thử lại' : 'Tải lại'}
                                        </Button>
                                    )}
                                </Space>} rules={[{ required: true }]}>
                                    <Select
                                        showSearch
                                        notFoundContent={<EmptyOptionsHint {...customerState} onReload={onReloadCustomers} hasOptions={customers.length > 0} label="khách hàng" to="/customers" />}
                                        placeholder="Chọn KH"
                                        optionFilterProp="label"
                                        options={[
                                            ...(initialData?.isInternal ? [{ label: 'NỘI BỘ', value: -1 }] : []),
                                            // Đơn cũ có khách đã ngừng dùng: vẫn hiện tên thay vì id
                                            ...withCurrentCatalogOption(
                                                customers.map((c: any) => ({ label: `${c.name} - ${c.phone}`, value: c.id })),
                                                initialData?.customer?.id,
                                                initialData?.customer,
                                            )
                                        ]}
                                        disabled={lockedQuote || initialData?.isInternal}
                                        onChange={handleCustomerChange}
                                    />
                                </Form.Item>
                                {!lockedQuote && !initialData?.isInternal && (
                                    <Button
                                        size="small"
                                        type="dashed"
                                        icon={<CopyOutlined style={{ color: '#0958d9' }} />}
                                        onClick={handleOpenCopyModal}
                                        style={{ marginTop: -8, marginBottom: 10, borderColor: '#91caff', color: '#0958d9', fontWeight: 500 }}
                                    >
                                        Copy từ Đơn / Báo giá cũ
                                    </Button>
                                )}
                            </Col>
                            <Col xs={24} sm={8}><Form.Item name="order_date" label="Ngày đặt" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" /></Form.Item></Col>
                        </Row>
                        {newOrderCreditBanner && (
                            <Alert
                                type="info"
                                showIcon
                                style={{ marginBottom: 12 }}
                                message={
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                                        <span>{newOrderCreditBanner.messageText}</span>
                                        {newOrderCreditBanner.showApplyButton && (
                                            <Button
                                                size="small"
                                                type={newOrderCreditBanner.applied ? 'default' : 'primary'}
                                                onClick={() => setRememberCreditOffset((prev) => !prev)}
                                            >
                                                {newOrderCreditBanner.applied ? 'Đã chọn dùng Credit (Bấm để huỷ)' : 'Dùng Credit cho đơn này'}
                                            </Button>
                                        )}
                                    </div>
                                }
                            />
                        )}
                        <Row gutter={[16, isMobile ? 0 : 16]}>
                            <Col xs={24} sm={8}>
                                <Form.Item name="status" label="Trạng thái">
                                    <Select disabled options={salesOrderStatusOptions()} />
                                </Form.Item>
                                {canCreateSales && initialData?.status === 'QUOTATION' && (
                                    <Button style={{ marginLeft: 12 }} onClick={() => handleOrderTransition('convert')}>Chuyển thành đơn hàng</Button>
                                )}
                                {!lockedQuote && canUpdateSales && ['SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED'].includes(orderStatus) &&
                                    ['PARTIAL_PAID', 'PAID'].includes(initialData?.payment_status) && (
                                    <Button onClick={() => handleOrderTransition('mark-deposited')}>Ghi nhận đặt cọc</Button>
                                )}
                                {!lockedQuote && isProductionEnabled && canUpdateSales && ['SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'PLANNED'].includes(orderStatus) &&
                                    initialData?.is_production_sample_approved && (
                                    <Button onClick={() => handleOrderTransition('start-production')}>Bắt đầu sản xuất</Button>
                                )}
                                {!lockedQuote && canRevertStatus && initialData?.status === 'DEPOSITED' && (
                                    <Button onClick={() => confirmUnsavedChanges(async () => { setRevertReason(''); setRevertDepositOpen(true); })}>Chuyển về chờ xử lý</Button>
                                )}
                                <Modal
                                    open={revertDepositOpen}
                                    title="Chuyển đơn hàng về chờ xử lý"
                                    okText="Xác nhận"
                                    cancelText="Hủy"
                                    confirmLoading={revertSubmitting}
                                    okButtonProps={{ disabled: !revertReason.trim() }}
                                    onOk={submitRevertDeposit}
                                    onCancel={() => setRevertDepositOpen(false)}
                                    destroyOnClose
                                >
                                    <Alert type="info" showIcon style={{ marginBottom: 12 }} message={'Thanh toán đã ghi nhận được giữ nguyên. Trạng thái đơn quay về ' + salesOrderStatus(revertStatus).label + '.'} />
                                    <Input.TextArea rows={3} maxLength={500} placeholder="Lý do (bắt buộc)" value={revertReason} onChange={(e) => setRevertReason(e.target.value)} />
                                </Modal>
                            </Col>
                            <Col xs={24} sm={8}><Form.Item name="delivery_date" label={isMobile ? 'Ngày giao' : 'Ngày giao dự kiến'}><DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" /></Form.Item></Col>
                            <Col xs={24} sm={8}>
                                <Form.Item name="assigned_to_id" label={isMobile ? 'Phụ trách' : 'Nhân sự phụ trách'}>
                                    <Select allowClear showSearch optionFilterProp="label" options={users.map(u => ({ label: u.full_name || u.username, value: u.id }))} placeholder="Chọn NV" />
                                </Form.Item>
                            </Col>
                        </Row>
                        <Row gutter={16}>
                            <Col xs={12} sm={8}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 5 }}>
                                    <Form.Item name="require_invoice" valuePropName="checked" noStyle>
                                        <Switch checkedChildren="Có" unCheckedChildren="Không" />
                                    </Form.Item>
                                    <span style={{ fontWeight: 500, color: '#272F72' }}>Lấy hóa đơn</span>
                                </div>
                            </Col>
                            <Col xs={12} sm={16}>
                                {initialData?.id && (
                                    <Checkbox
                                        checked={Boolean(initialData.is_production_sample_approved)}
                                        disabled={lockedQuote || loading || !canUpdateSales || !['SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'PLANNED'].includes(orderStatus)}
                                        onChange={e => handleOrderTransition('production-sample-approval', e.target.checked)}
                                        style={{ fontWeight: 600, color: '#272F72' }}
                                    >
                                        Đã duyệt mẫu sản xuất
                                    </Checkbox>
                                )}
                            </Col>
                        </Row>
                        <Row gutter={16} style={composer ? { order: 2 } : undefined}>
                            <Col xs={24} md={composer ? 24 : 12}>
<QuoteSect on={composer} k="note" label="Ghi chú gửi khách">
                                <Form.Item
                                    name="note"
                                    label="Ghi chú gửi khách"
                                    extra="Hiển thị cho khách trên Portal và bản in. Không ghi thông tin nội bộ."
                                >
                                    <Input.TextArea rows={2} placeholder="Nhập ghi chú cho khách hàng..." />
                                </Form.Item>
</QuoteSect>
                            </Col>
                            <Col xs={24} md={composer ? 24 : 12}>
<QuoteSect on={composer} k="internal" label={<span>Ghi chú nội bộ <Tag color="gold" style={{ marginLeft: 6 }}>Chỉ nội bộ</Tag></span>}>
                                <Form.Item
                                    name="internal_note"
                                    label="Ghi chú nội bộ"
                                    extra="Chỉ nhân viên xem, không hiện trên Portal/bản in."
                                >
                                    <Input.TextArea rows={2} placeholder="Nhập ghi chú nội bộ..." />
                                </Form.Item>
</QuoteSect>
                            </Col>
                        </Row>
<QuoteSect on={composer} k="terms" label="Điều khoản" order={2}>
                        <Row>
                            <Col span={24}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8, alignItems: 'center' }}>
                                    <span style={{ fontWeight: 500 }}>Điều khoản & Quy định (Hiển thị trên Portal & Bản in)</span>
                                    {quoteTermsList.length > 0 && (
                                        <Select 
                                            size="small" 
                                            placeholder="Chọn mẫu điều khoản..." 
                                            style={{ width: 250 }}
                                            onChange={(val) => {
                                                const term = quoteTermsList.find(t => t.id === val);
                                                if (term) {
                                                    editFields({ terms_content: term.content });
                                                }
                                            }}
                                        >
                                            {quoteTermsList.map(t => <Option key={t.id} value={t.id}>{t.name} {t.isDefault ? '(Mặc định)' : ''}</Option>)}
                                        </Select>
                                    )}
                                </div>
                                <Form.Item name="terms_content" style={{ marginBottom: 16 }}>
                                    <Input.TextArea rows={4} placeholder="VD: 1. Thời gian giao hàng: 15-20 ngày..." />
                                </Form.Item>
                            </Col>
                        </Row>
</QuoteSect>

                        {/* HIDDEN FIELDS TO REGISTER VALUES */}
                        <Form.Item name="discount_rate" hidden><InputNumber /></Form.Item>
                        <Form.Item name="discount_amount" hidden><InputNumber /></Form.Item>
                        <Form.Item name="vat_rate" hidden><InputNumber /></Form.Item>
                        <Form.Item name="shipping_fee" hidden><InputNumber /></Form.Item>
                        <Form.Item name="deposit_percent" hidden><InputNumber /></Form.Item>
                        <Form.Item name="deposit_amount" hidden><InputNumber /></Form.Item>

<div style={composer ? { order: 1 } : undefined}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 20, marginBottom: 12, borderBottom: '1px solid #f0f0f0', paddingBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                            <div style={{ fontWeight: 600, fontSize: 15, color: '#1f1f1f', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span>Danh sách sản phẩm</span>
                                <Tag color="blue">{orderItems.length} mặt hàng</Tag>
                            </div>
                            {!lockedQuote && <Space wrap={composer && isMobile} style={composer && isMobile ? { maxWidth: '100%' } : undefined}>
                                <Button
                                    type="default"
                                    icon={<CopyOutlined style={{ color: '#0958d9' }} />}
                                    disabled={productCatalogUnavailable}
                                    onClick={handleOpenCopyModal}
                                    style={{ borderColor: '#91caff', color: '#0958d9', background: '#f0f5ff', fontWeight: 500 }}
                                >
                                    Copy từ Báo giá / Đơn cũ
                                </Button>
                                <Button type="primary" ghost loading={productsLoading} disabled={productCatalogUnavailable} onClick={handleAddItem} icon={<PlusOutlined />}>
                                    Thêm sản phẩm
                                </Button>
                            </Space>}
                        </div>
                        {!lockedQuote && orderItems.length === 0 && productHint}
                        {!lockedQuote && productsError && products.length === 0 && (
                            <Alert
                                type="warning"
                                showIcon
                                style={{ marginBottom: 10 }}
                                message="Không tải được danh mục sản phẩm."
                                action={onRetryProducts ? <Button size="small" onClick={onRetryProducts}>Thử lại</Button> : undefined}
                            />
                        )}
                        {lockedQuote ? (
                            <Table
                                size="small" rowKey="key" pagination={false} scroll={{ x: 560 }}
                                dataSource={orderItems}
                                columns={[
                                    { title: 'Sản phẩm', render: (_, item) => (
                                        <div>
                                            <strong>{item.product?.name || products.find(p => p.value === item.sku)?.label || item.sku}</strong>
                                            <div>{item.sku} · {item.unit || products.find(p => p.value === item.sku)?.unit || 'Cái'}</div>
                                            {item.vat_content && <div>{item.vat_content}</div>}
                                            {item.customer_note && <div>Ghi chú gửi khách: {item.customer_note}</div>}
                                            {item.internal_note && <div>Chỉ nội bộ: {item.internal_note}</div>}
                                            {item.price_ranges?.map((range: any, i: number) => (
                                                <div key={i}>Từ {range.quantity}: {formatCurrencyVND(range.unit_price)}</div>
                                            ))}
                                        </div>
                                    ) },
                                    { title: 'SL', dataIndex: 'quantity', width: 80, minWidth: 80, align: 'right' },
                                    { title: 'Đơn giá', dataIndex: 'unit_price', width: 138, align: 'right', render: formatCurrencyVND },
                                    { title: 'Thành tiền', dataIndex: 'total_price', width: 134, fixed: 'right', align: 'right', render: formatCurrencyVND },
                                ]}
                            />
                        ) : <SalesOrderItemsTable
                            items={orderItems}
                            products={products}
                            productsLoading={productsLoading}
                            productsError={productsError}
                            productHint={productHint}
                            isMobile={isMobile ?? false}
                            onItemChange={handleItemChange}
                            onRemoveItem={handleRemoveItem}
                            onReorder={handleReorderItems}
                        />}
                        {!lockedQuote && <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                            <Button type="dashed" loading={productsLoading} disabled={productCatalogUnavailable} onClick={handleAddItem} style={{ flex: 1 }} icon={<PlusOutlined />}>Thêm sản phẩm</Button>
                            <Button 
                                type="dashed" 
                                disabled={productCatalogUnavailable}
                                onClick={handleOpenCopyModal} 
                                icon={<CopyOutlined style={{ color: '#0958d9' }} />}
                                style={{ borderColor: '#91caff', color: '#0958d9' }}
                            >
                                Copy từ Báo giá cũ
                            </Button>
                        </div>}

                        {/* NEW TOTALS SECTION */}
                        <Row justify="end" style={{ marginTop: 24 }}>
                            <Col xs={24} md={14} lg={12} xl={composer ? 12 : 10}>
                                <div style={{ background: '#fafafa', padding: 16, borderRadius: 8 }}>
                                    <Form.Item shouldUpdate noStyle>
                                        {({ getFieldValue }) => {
                                            const {
                                                itemsSubtotal: subtotal,
                                                vatAmount,
                                                totalAmount: total,
                                            } = calculateOrderTotals({
                                                items: orderItems,
                                                discount_rate: getFieldValue('discount_rate'),
                                                discount_amount: getFieldValue('discount_amount'),
                                                vat_rate: getFieldValue('vat_rate'),
                                                shipping_fee: getFieldValue('shipping_fee'),
                                            });
                                            const vatRate = Number(getFieldValue('vat_rate')) || 0;

                                            const requiresDeposit = Number(getFieldValue('deposit_percent')) > 0 ||
                                                Number(getFieldValue('deposit_amount')) > 0;
                                            // Common styles
                                            const labelStyle: React.CSSProperties = { color: '#666', fontSize: 13 };
                                            const valStyle: React.CSSProperties = { fontWeight: 500, fontSize: 13, textAlign: 'right' as const };
                                            const rowStyle: React.CSSProperties = { marginBottom: 12, alignItems: 'center' };
                                            const dualLabelStyle: React.CSSProperties = {
                                                ...labelStyle,
                                                whiteSpace: isMobile ? undefined : 'nowrap',
                                                marginRight: isMobile ? 0 : 8,
                                                marginBottom: isMobile ? 4 : 0,
                                            };
                                            const dualInputsColStyle: React.CSSProperties = {
                                                display: 'flex',
                                                flexWrap: isMobile ? 'wrap' : 'nowrap',
                                                justifyContent: 'flex-end',
                                                gap: 8,
                                                minWidth: 0,
                                            };
                                            const percentInputStyle: React.CSSProperties = { width: 64, flexShrink: 0 };
                                            const amountInputStyle: React.CSSProperties = { flex: '1 1 110px', minWidth: 110, maxWidth: 138 };

                                            return (
                                                <>
                                                    <Row style={rowStyle}>
                                                        <Col span={10} style={labelStyle}>Tổng tiền hàng:</Col>
                                                        <Col span={14} style={valStyle}>{formatCurrencyVND(subtotal)}</Col>
                                                    </Row>

                                                    <Row style={rowStyle} wrap={Boolean(isMobile)}>
                                                        <Col flex={isMobile ? '100%' : 'none'} style={dualLabelStyle}>Giảm giá:</Col>
                                                        <Col flex="auto" style={dualInputsColStyle}>
                                                            <InputNumber
                                                                size="small"
                                                                min={0} max={100}
                                                                formatter={v => `${v}%`}
                                                                parser={v => v!.replace('%', '')}
                                                                placeholder="%"
                                                                style={percentInputStyle}
                                                                value={getFieldValue('discount_rate')}
                                                                onChange={(val) => {
                                                                    const rate = Number(val) || 0;
                                                                    const amt = calculateOrderTotals({
                                                                        items: orderItems,
                                                                        discount_rate: rate,
                                                                        discount_amount: 0,
                                                                    }).discountAmount;
                                                                    editFields({ discount_rate: rate, discount_amount: amt });
                                                                    calculateTotal(orderItems);
                                                                }}
                                                            />
                                                            <InputNumber
                                                                size="small"
                                                                style={amountInputStyle}
                                                                value={getFieldValue('discount_amount')}
                                                                {...vndInputProps}
                                                                onChange={(val) => {
                                                                    const amt = Math.round(Number(val) || 0);
                                                                    const rate = subtotal > 0 ? Number((amt / subtotal * 100).toFixed(2)) : 0;
                                                                    editFields({ discount_amount: amt, discount_rate: rate });
                                                                    calculateTotal(orderItems);
                                                                }}
                                                            />
                                                        </Col>
                                                    </Row>

                                                    <Row style={rowStyle}>
                                                        <Col span={10} style={labelStyle}>VAT ({vatRate}%):</Col>
                                                        <Col span={14} style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, alignItems: 'center' }}>
                                                            <div style={{ color: '#888', marginRight: 4 }}>
                                                                {formatCurrencyVND(vatAmount)}
                                                            </div>
                                                            <InputNumber
                                                                size="small"
                                                                min={0} max={100}
                                                                formatter={v => `${v}%`}
                                                                parser={v => v!.replace('%', '')}
                                                                style={{ width: 60 }}
                                                                value={getFieldValue('vat_rate')}
                                                                onChange={(v) => { editFields({ vat_rate: v }); calculateTotal(orderItems); }}
                                                            />
                                                        </Col>
                                                    </Row>

                                                    <Row style={rowStyle}>
                                                        <Col span={10} style={labelStyle}>Phí vận chuyển:</Col>
                                                        <Col span={14} style={{ textAlign: 'right' }}>
                                                            <InputNumber
                                                                size="small"
                                                                min={0}
                                                                style={{ width: 138, maxWidth: '100%' }}
                                                                value={getFieldValue('shipping_fee')}
                                                                {...vndInputProps}
                                                                onChange={(v) => { editFields({ shipping_fee: v }); calculateTotal(orderItems); }}
                                                            />
                                                        </Col>
                                                    </Row>

                                                    <Divider style={{ margin: '12px 0' }} />

                                                    <Row style={{ alignItems: 'center' }}>
                                                        <Col flex="none" style={{ fontSize: 15, fontWeight: 700, color: '#333', whiteSpace: 'nowrap' }}>TỔNG CỘNG:</Col>
                                                        <Col flex="auto" style={{ textAlign: 'right', fontSize: 18, fontWeight: 700, color: '#f5222d' }}>
                                                            {formatCurrencyVND(total)}
                                                        </Col>
                                                    </Row>

                                                    {/* DEPOSIT SECTION */}
                                                    <Divider style={{ margin: '12px 0' }} dashed />
                                                    {!canSave && !requiresDeposit ? (
                                                        <div style={labelStyle}>Không yêu cầu đặt cọc</div>
                                                    ) : (
                                                        <Row style={rowStyle} wrap={Boolean(isMobile)}>
                                                            <Col flex={isMobile ? '100%' : 'none'} style={{ ...dualLabelStyle, fontWeight: 500, color: '#722ed1' }}>Yêu cầu đặt cọc:</Col>
                                                            <Col flex="auto" style={dualInputsColStyle}>
                                                                <InputNumber
                                                                    size="small"
                                                                    min={0} max={100}
                                                                    formatter={v => `${v}%`}
                                                                    parser={v => v!.replace('%', '')}
                                                                    placeholder="%"
                                                                    style={percentInputStyle}
                                                                    value={getFieldValue('deposit_percent')}
                                                                    onChange={(val) => {
                                                                        const rate = Number(val) || 0;
                                                                        const amt = Math.round((total * rate) / 100);
                                                                        editFields({ deposit_percent: rate, deposit_amount: amt });
                                                                    }}
                                                                />
                                                                <InputNumber
                                                                    size="small"
                                                                    style={amountInputStyle}
                                                                    value={getFieldValue('deposit_amount')}
                                                                    {...vndInputProps}
                                                                    onChange={(val) => {
                                                                        const amt = Number(val) || 0;
                                                                        const rate = total > 0 ? Number((amt / total * 100).toFixed(0)) : 0;
                                                                        editFields({ deposit_amount: amt, deposit_percent: rate });
                                                                    }}
                                                                />
                                                            </Col>
                                                        </Row>
                                                    )}
                                                    {depositReceived !== undefined && (requiresDeposit || depositReceived > 0) && (
                                                        <Row style={{ marginTop: 4 }}>
                                                            <Col span={24} style={{ textAlign: 'right', fontSize: 12, color: '#722ed1', fontStyle: 'italic' }}>
                                                                Đã thu cọc: {formatCurrencyVND(depositReceived)}
                                                            </Col>
                                                        </Row>
                                                    )}
                                                </>);
                                        }}
                                    </Form.Item>
                                </div>
                            </Col>
                        </Row>
</div>
                    </Form>
                </Tabs.TabPane>
                <Tabs.TabPane tab={isMobile ? 'HĐ' : 'Hợp đồng & Hóa đơn'} key="invoice">
                    <Form form={form} layout="vertical" disabled={lockedQuote} onValuesChange={markQuoteDirty}>
                        {!lockedQuote && <div style={{ padding: 10, background: '#fff', border: '1px solid #d9d9d9', borderRadius: 4, marginBottom: 15 }}>
                            <div style={{ fontWeight: 600, marginBottom: 10, color: '#272F72' }}><FileTextOutlined /> TẠO HỢP ĐỒNG</div>
                            <Row gutter={16} align="middle">
                                <Col flex="auto">
                                    <i>Soạn thảo hợp đồng, tự động điền biến và thêm phụ lục hình ảnh.</i>
                                    {initialData?.contract_html && initialData?.contract_stale && (
                                        <Alert
                                            type="warning"
                                            showIcon
                                            style={{ marginTop: 8 }}
                                            message="Hợp đồng lệch với đơn"
                                            description="Đơn đã được sửa sau khi lưu hợp đồng. Mở hợp đồng và bấm Tạo lại hợp đồng để cập nhật."
                                            action={<Button size="small" onClick={() => setContractBuilderOpen(true)}>Mở để tạo lại</Button>}
                                        />
                                    )}
                                    {initialData?.contract_html?.trim() && (
                                        <div style={{ color: '#52c41a', marginTop: 5, fontSize: 13 }}>
                                            <CheckCircleOutlined /> Đã lưu hợp đồng trên hệ thống: {contractStatus(initialData, revisions)}
                                        </div>
                                    )}
                                </Col>
                                <Col>
                                    <Button type={initialData?.contract_html ? "default" : "primary"} icon={<PrinterOutlined />} onClick={() => setContractBuilderOpen(true)}>
                                        {initialData?.contract_html ? 'Mở Hợp Đồng Đã Lưu' : 'Soạn Thảo & In Hợp Đồng'}
                                    </Button>
                                </Col>
                                {initialData?.id && <Col>
                                    <PrintButton data={initialData} type={isQuotation ? 'QUOTATION' : 'SALES_INVOICE'} />
                                </Col>}
                                <Col>
                                    <Button type="default" style={{ borderColor: '#52c41a', color: '#52c41a' }} icon={<FileExcelOutlined />} onClick={handleExportExcel} loading={exportingExcel}>
                                        Xuất Excel
                                    </Button>
                                </Col>
                            </Row>
                        </div>}

                        <div style={{ padding: isMobile ? 6 : 10, background: '#f5f5f5', borderRadius: 4, marginBottom: 15 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
                                <div style={{ fontStyle: 'italic', color: '#666', fontSize: 12 }}>
                                    <InfoCircleOutlined /> Lấy từ "Pháp Nhân" của KH
                                </div>
                                {!lockedQuote && <Button
                                    size="small"
                                    icon={<SyncOutlined />}
                                    onClick={handleSyncCustomerLegalInfo}
                                    loading={syncingLegalInfo}
                                >
                                    Đồng bộ từ Pháp nhân KH
                                </Button>}
                            </div>
                            <Row gutter={16}>
                                <Col span={12}>
                                    <Form.Item name="vat_company_name" label="Tên đơn vị (Xuất HĐ)">
                                        <Input placeholder="Công ty TNHH..." />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="vat_tax_code" label="Mã số thuế">
                                        <Input placeholder="VD: 031..." />
                                    </Form.Item>
                                </Col>
                            </Row>

                            <Row gutter={16}>
                                <Col span={24}>
                                    <Form.Item name="vat_address" label="Địa chỉ xuất HĐ">
                                        <Input placeholder="Địa chỉ theo ĐKKD" />
                                    </Form.Item>
                                </Col>
                            </Row>

                            {/* NGUỜI LIÊN HỆ */}
                            <Row gutter={16}>
                                <Col span={24}>
                                    <Form.Item label="Người liên hệ (Sẽ in lên Báo giá/Hợp đồng)">
                                        <Select
                                            placeholder="Chọn người liên hệ..."
                                            allowClear
                                            value={currentContactName ? `${currentContactPhone || ''} - ${currentContactName || ''}` : undefined}
                                            onChange={(val) => {
                                                if (!val) {
                                                    editFields({ contact_name: null, contact_phone: null });
                                                } else {
                                                    const parts = val.split(' - ');
                                                    editFields({ contact_phone: parts[0], contact_name: parts[1] });
                                                }
                                            }}
                                        >
                                            {customerContacts.map((c: any) => (
                                                <Option key={c.id} value={`${c.phone || ''} - ${c.full_name}`}>{c.full_name} {c.phone ? `(${c.phone})` : ''} {c.job_title ? `- ${c.job_title}` : ''}</Option>
                                            ))}
                                        </Select>
                                        {/* Hidden fields to store real data */}
                                        <Form.Item name="contact_name" hidden><Input /></Form.Item>
                                        <Form.Item name="contact_phone" hidden><Input /></Form.Item>
                                    </Form.Item>
                                </Col>
                            </Row>
                            <Row gutter={16}>
                                <Col span={12}>
                                    <Form.Item name="vat_email" label="Email Nhận Hóa Đơn">
                                        <Input placeholder="email@example.com" />
                                    </Form.Item>
                                </Col>
                                <Col span={12}>
                                    <Form.Item name="vat_invoice_link" label="Link Hóa Đơn (Tự nhập tay nếu HĐ ngoài hệ thống)">
                                        <Input placeholder="https://..." prefix={<LinkOutlined />} />
                                    </Form.Item>
                                </Col>
                            </Row>
                            
                            {/* EasyInvoice Section */}
                            {!lockedQuote && <>
                            <Divider orientation="left">
                                <Space>
                                    <span>Tích Hợp EasyInvoice</span>
                                    {vatDataList.length > 0 && <Tag color="blue">{vatDataList.length} hóa đơn</Tag>}
                                </Space>
                            </Divider>

                            <div style={{ background: '#fafafa', padding: 15, borderRadius: 8, border: '1px solid #f0f0f0' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
                                    <div style={{ fontSize: 13, color: '#666', fontWeight: 500 }}>
                                        {vatDataList.length > 0 
                                            ? `Đã tạo / phát hành ${vatDataList.length} hóa đơn trên hệ thống EasyInvoice:`
                                            : 'Chưa tạo hóa đơn trên EasyInvoice cho đơn hàng này.'}
                                    </div>
                                    <Space size="small">
                                        {canSyncVatInvoices && vatDataList.length > 0 && (
                                            <Button
                                                disabled={loadingVatStatus || !!checkingInvoiceIkey}
                                                icon={<SyncOutlined />}
                                                onClick={() => handleCheckInvoiceStatus()}
                                                loading={checkingAllInvoices}
                                            >
                                                Đồng bộ tất cả trạng thái
                                            </Button>
                                        )}
                                        {canManageVatInvoices && <Button
                                            type="primary"
                                            icon={<FileTextOutlined />}
                                            onClick={handleIssueInvoiceDraft}
                                            loading={issuingInvoice}
                                        >
                                            {vatDataList.length > 0 ? '+ Tạo Thêm Hóa Đơn Nháp' : 'Tạo Hóa Đơn Nháp'}
                                        </Button>}
                                    </Space>
                                </div>

                                {vatDataList.length === 0 ? (
                                    <div style={{ textAlign: 'center', padding: '16px 0', color: '#888' }}>
                                        <p style={{ margin: 0 }}>Nhấn nút "Tạo Hóa Đơn Nháp" để kiểm tra số lượng và đẩy dữ liệu sang EasyInvoice.</p>
                                    </div>
                                ) : (
                                    <>
                                        <Table
                                            dataSource={vatDataList}
                                            rowKey={(r) => r.ikey || r.invoiceNo || Math.random().toString()}
                                            pagination={false}
                                            size="small"
                                            bordered
                                            scroll={{ x: 750 }}
                                            columns={[
                                                {
                                                    title: 'STT',
                                                    key: 'stt',
                                                    width: 45,
                                                    align: 'center',
                                                    render: (_: any, __: any, index: number) => index + 1
                                                },
                                                {
                                                    title: 'Mã Ikey',
                                                    dataIndex: 'ikey',
                                                    key: 'ikey',
                                                    width: 140,
                                                    render: (val: string) => <Tag color="geekblue" style={{ fontFamily: 'monospace' }}>{val}</Tag>
                                                },
                                                {
                                                    title: 'Số HĐ',
                                                    dataIndex: 'invoiceNo',
                                                    key: 'invoiceNo',
                                                    width: 100,
                                                    render: (val: string) => val ? <b style={{ color: '#096dd9' }}>{val}</b> : <span style={{ color: '#999', fontStyle: 'italic' }}>Chưa cấp số</span>
                                                },
                                                {
                                                    title: 'Mã tra cứu',
                                                    dataIndex: 'lookupCode',
                                                    key: 'lookupCode',
                                                    width: 110,
                                                    render: (val: string) => val || <span style={{ color: '#bbb' }}>-</span>
                                                },
                                                {
                                                    title: 'Ngày lập',
                                                    key: 'date',
                                                    width: 100,
                                                    render: (_: any, r: any) => formatInvoiceDate(r.issueDate || r.issuedAt)
                                                },
                                                {
                                                    title: 'Trạng thái',
                                                    dataIndex: 'invoiceStatus',
                                                    key: 'status',
                                                    width: 120,
                                                    render: (status: number) => {
                                                        if (status === 0) return <Tag color="orange">Bản nháp</Tag>;
                                                        if (status === 1) return <Tag color="blue">Đã ký</Tag>;
                                                        if (status === 2) return <Tag color="green">Đã khai thuế</Tag>;
                                                        if (status === 3) return <Tag color="purple">Bị thay thế</Tag>;
                                                        if (status === 4) return <Tag color="magenta">Bị điều chỉnh</Tag>;
                                                        if (status === 5) return <Tag color="red">Đã hủy</Tag>;
                                                        return <Tag color="default">Trạng thái {status}</Tag>;
                                                    }
                                                },
                                                {
                                                    title: 'Tổng tiền',
                                                    dataIndex: 'grandTotal',
                                                    key: 'grandTotal',
                                                    align: 'right',
                                                    width: 120,
                                                    render: (val: number) => val !== undefined && val !== null
                                                        ? <b style={{ color: '#d4380d' }}>{formatCurrencyVND(Number(val))}</b>
                                                        : '-'
                                                },
                                                {
                                                    title: 'Thao tác',
                                                    key: 'action',
                                                    align: 'center',
                                                    width: 220,
                                                    render: (_: any, r: any) => (
                                                        <Space size={4} wrap>
                                                            {r.linkView ? (
                                                                <Tooltip title="Mở Portal EasyInvoice">
                                                                    <Button size="small" type="primary" icon={<LinkOutlined />} href={r.linkView} target="_blank" />
                                                                </Tooltip>
                                                            ) : (
                                                                <Tooltip title="Chưa có Link Portal">
                                                                    <Button size="small" icon={<LinkOutlined />} disabled />
                                                                </Tooltip>
                                                            )}

                                                            {canDownloadInvoicePdf && <Tooltip title="Tải PDF Hóa Đơn">
                                                                <Button
                                                                    size="small"
                                                                    icon={<FilePdfOutlined />}
                                                                    onClick={() => handleDownloadInvoicePdf(r)}
                                                                    loading={downloadingInvoiceIkey === r.ikey}
                                                                />
                                                            </Tooltip>}

                                                            {canSyncVatInvoices && <Tooltip title="Kiểm tra trạng thái HĐ này">
                                                                <Button
                                                                    size="small"
                                                                    icon={<HistoryOutlined />}
                                                                    disabled={loadingVatStatus || checkingAllInvoices || !!checkingInvoiceIkey}
                                                                    onClick={() => handleCheckInvoiceStatus(r.ikey)}
                                                                    loading={checkingInvoiceIkey === r.ikey}
                                                                />
                                                            </Tooltip>}

                                                            <Tooltip title="Gửi Email HĐ cho KH">
                                                                {canManageVatInvoices && <Button
                                                                    size="small"
                                                                    icon={<MailOutlined />}
                                                                    onClick={() => handleOpenSendEmailModal(r)}
                                                                />}
                                                            </Tooltip>

                                                            {r.items && r.items.length > 0 && (
                                                                <Tooltip title="Xem chi tiết các mặt hàng đã xuất của HĐ này">
                                                                    <Button
                                                                        size="small"
                                                                        icon={<EyeOutlined />}
                                                                        onClick={() => handleViewInvoiceItems(r)}
                                                                    />
                                                                </Tooltip>
                                                            )}

                                                            {canDeleteDraftInvoice && r.invoiceStatus === 0 && (
                                                                <Popconfirm
                                                                    title="Bạn có chắc chắn muốn xóa bản nháp hóa đơn này?"
                                                                    onConfirm={() => handleDeleteDraftInvoice(r.ikey)}
                                                                    okText="Xóa"
                                                                    cancelText="Hủy"
                                                                    okButtonProps={{ danger: true }}
                                                                >
                                                                    <Tooltip title="Xóa hóa đơn nháp">
                                                                        <Button
                                                                            size="small"
                                                                            danger
                                                                            icon={<DeleteOutlined />}
                                                                            loading={deletingInvoiceIkey === r.ikey}
                                                                        />
                                                                    </Tooltip>
                                                                </Popconfirm>
                                                            )}
                                                        </Space>
                                                    )
                                                }
                                            ]}
                                        />

                                        {vatDataList.some(inv => inv.lastEmailSentAt) && (
                                            <div style={{ marginTop: 12, fontSize: 12, color: '#666', borderTop: '1px dashed #e8e8e8', paddingTop: 8 }}>
                                                <InfoCircleOutlined style={{ marginRight: 5, color: '#272F72' }} />
                                                Lịch sử gửi email gần nhất: {vatDataList.filter(inv => inv.lastEmailSentAt).map(inv => (
                                                    <span key={inv.ikey} style={{ marginRight: 15 }}>
                                                        <b>{inv.ikey}</b>: {formatVnDateTime(inv.lastEmailSentAt, '-', 'HH:mm DD/MM/YYYY')} tới <i>{inv.lastEmailSentTo}</i>
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                            </>}

                        </div>
                    </Form>
                </Tabs.TabPane>
                {activeInitialData?.id && !isQuotation && (
                    <>
                        {(canViewFinance || canViewSales) && (
                            <Tabs.TabPane tab={isMobile ? 'TT' : 'Thanh toán'} key="2">
                                <SalesPayments
                                    key={activeInitialData.id}
                                    payments={payments}
                                    orderId={activeInitialData.id}
                                    orderCode={activeInitialData.order_code}
                                    totalAmount={totalAmount || Number(activeInitialData.total_amount) || 0}
                                    paidAmount={activeInitialData.paid_amount || 0}
                                    customerName={activeInitialData?.customer?.name || activeInitialData?.customer_name}
                                    customerId={activeInitialData?.customer_id ?? activeInitialData?.customer?.id}
                                    orderStatus={activeInitialData.status ?? orderStatus}
                                    order={activeInitialData}
                                    autoOpenCreditOffset={pendingCreditModalAfterCreate}
                                    onAutoOpenCreditOffsetHandled={() => setPendingCreditModalAfterCreate(false)}
                                    onSuccess={safeOnSuccess}
                                />
                            </Tabs.TabPane>
                        )}
                        <Tabs.TabPane tab={isMobile ? 'GH' : 'Giao hàng & Kho'} key="3">
                            <div style={{ padding: isMobile ? 6 : 10, background: '#f5f5f5', borderRadius: 4, marginBottom: 15 }}>
                                <div style={{ fontStyle: 'italic', color: '#666', marginBottom: 10, fontSize: 12 }}>
                                    <InfoCircleOutlined /> Lấy từ "Danh sách chi nhánh" của Khách hàng
                                </div>
                                <Form form={form} layout="vertical" disabled={lockedQuote} onValuesChange={markQuoteDirty}>
                                    <Form.Item label="Địa chỉ / Chi nhánh giao hàng (In trên báo giá/Đơn hàng)">
                                        <Select
                                            mode="multiple"
                                            placeholder="Chọn chi nhánh/địa chỉ giao hàng..."
                                            allowClear
                                            value={currentShippingAddress ? currentShippingAddress.split('\n').filter((x: string) => x) : []}
                                            onChange={(val: string[]) => {
                                                editFields({ shipping_address: val.join('\n') });
                                            }}
                                            options={(selectedCustomer?.delivery_addresses || []).map((addr: any) => ({
                                                label: `${addr.name ? addr.name + ' - ' : ''}${addr.address}`,
                                                value: `${addr.name ? addr.name + ' - ' : ''}${addr.address}`
                                            }))}
                                        />
                                        <Form.Item name="shipping_address" hidden><Input /></Form.Item>
                                    </Form.Item>
                                </Form>
                            </div>
                            <SalesDeliveries order={initialData} products={products} customers={customers} onSuccess={safeOnSuccess}
                                onDeliveryChange={() => setDeliveryRevision(revision => revision + 1)} />
                        </Tabs.TabPane>
                        <Tabs.TabPane tab={isMobile ? 'Việc' : 'Công việc & Trao đổi'} key="4">
                            <Row gutter={[16, 16]}>
                                <Col xs={24} xl={14}>
                                    <Card size="small" title="Trao đổi" bodyStyle={{ padding: isMobile ? 8 : 12 }}>
                                        <SalesComments
                                            orderId={initialData.id}
                                            defaultTab={defaultCommentTab}
                                            highlightCommentId={highlightCommentId}
                                        />
                                    </Card>
                                </Col>
                                <Col xs={24} xl={10}>
                                    <Card size="small" title="Checklist công việc" bodyStyle={{ padding: isMobile ? 8 : 12 }}>
                                        {open && <SalesChecklistPanel
                                            key={initialData.id}
                                            orderId={initialData.id}
                                            orderStatus={orderStatus}
                                            assigneeName={initialData?.assigned_to?.full_name || initialData?.assigned_to?.username}
                                            onRefresh={safeOnSuccess}
                                        />}
                                    </Card>
                                </Col>
                            </Row>
                        </Tabs.TabPane>
                        {showSampleTab && (
                            <Tabs.TabPane tab={isMobile ? 'Mẫu' : 'Mẫu SX'} key="sample_images">
                                <SampleImagesTab
                                    orderId={initialData.id}
                                    initialImages={initialData.approved_sample_images || []}
                                    isApproved={initialData.is_production_sample_approved}
                                    onApprove={canUpdateSales ? handleApproveSamples : undefined}
                                    onSave={(images) => { initialData.approved_sample_images = images; }}
                                    isQuotation={isQuotation}
                                />
                            </Tabs.TabPane>
                        )}
                        <Tabs.TabPane tab={isMobile ? 'LS' : 'Lịch sử'} key="quotation_history">
                            <div>
                                <div style={{ marginBottom: 16 }}>
                                    <Segmented
                                        value={historySegment}
                                        onChange={(val) => setHistorySegment(val as OrderHistorySegment)}
                                        options={[
                                            { label: 'Lịch sử báo giá', value: 'quotation' },
                                            { label: 'Lịch sử hoạt động', value: 'activity' },
                                        ]}
                                    />
                                </div>
                                <div style={{ display: historySegment === 'quotation' ? undefined : 'none' }}>
                                    {revisionFailed
                                        ? <Alert type="error" showIcon message="Không tải được lịch sử báo giá." />
                                        : <QuotationHistoryTab revisions={revisions} products={products} customers={customers} />}
                                </div>
                                {(activityLogsMounted || historySegment === 'activity') && (
                                    <div style={{ display: historySegment === 'activity' ? undefined : 'none' }}>
                                        {open && <SalesActivityLogsTab key={`${initialData.id}-${confirmedOrder?.confirmed_at || 'pending'}`} orderId={initialData.id} />}
                                    </div>
                                )}
                            </div>
                        </Tabs.TabPane>
                        {showReturnsTab && (
                            <Tabs.TabPane tab={isMobile ? 'Trả' : 'Trả hàng'} key="returns">
                                <SalesReturnListPanel
                                    salesOrderId={initialData.id}
                                    onCreateReturn={canReturnThisOrder ? () => setReturnModalOpen(true) : undefined}
                                    onChanged={safeOnSuccess}
                                    refreshTrigger={returnsRefreshKey}
                                />
                            </Tabs.TabPane>
                        )}
                    </>
                )}
            </Tabs>
            </div>
            {composer && (() => {
                const summaryBody = (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Tổng tiền hàng</span><span>{formatCurrencyVND(quoteTotals.itemsSubtotal)}</span></div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Giảm giá</span><span>{formatCurrencyVND(quoteTotals.discountAmount)}</span></div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>VAT</span><span>{formatCurrencyVND(quoteTotals.vatAmount)}</span></div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>Phí vận chuyển</span><span>{formatCurrencyVND(quoteTotals.shippingFee)}</span></div>
                        <Divider style={{ margin: '6px 0' }} />
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 600, fontSize: 16 }}><span>Tổng cộng</span><span>{formatCurrencyVND(quoteTotals.totalAmount)}</span></div>
                    </div>
                );
                const summaryActions = (
                    <Space direction={narrow ? 'horizontal' : 'vertical'} style={{ width: narrow ? undefined : '100%' }} size={8} wrap>
                        {canSave && (
                            <Button type="primary" block={!narrow} icon={<SaveOutlined />} loading={loading} disabled={productsLoading} onClick={handleSave}>Lưu nháp</Button>
                        )}
                        {initialData?.id && <PrintButton data={initialData} type="QUOTATION" />}
                        {initialData?.uuid && (
                            <Button block={!narrow} icon={<LinkOutlined />} onClick={copyPortalLink}>Sao chép link gửi khách</Button>
                        )}
                        {!lockedQuote && actions.length > 0 && (
                            <Dropdown
                                trigger={['click']}
                                placement={narrow ? 'topRight' : 'bottomLeft'}
                                menu={{ items: actions.map(a => ({ key: a.key, label: a.label, icon: a.icon, danger: a.danger, disabled: a.disabled, onClick: a.onClick })) }}
                            >
                                <Button block={!narrow} icon={<MoreOutlined />}>Thao tác khác</Button>
                            </Dropdown>
                        )}
                    </Space>
                );
                if (narrow) {
                    return (
                        <div style={{ position: 'sticky', bottom: 0, marginTop: 16, zIndex: 20, background: '#fff', borderTop: '1px solid #f0f0f0', padding: '8px 12px', boxShadow: '0 -2px 8px rgba(0,0,0,0.08)' }}>
                            {summaryOpen && <div style={{ marginBottom: 8 }}>{summaryBody}</div>}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                <a onClick={() => setSummaryOpen(o => !o)} style={{ fontWeight: 600 }}>
                                    Tổng cộng {formatCurrencyVND(quoteTotals.totalAmount)} {summaryOpen ? <DownOutlined /> : <UpOutlined />}
                                </a>
                                {summaryActions}
                            </div>
                        </div>
                    );
                }
                return (
                    <aside style={{ width: 320, flexShrink: 0, position: 'sticky', top: 16, alignSelf: 'flex-start', background: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 8, padding: 16 }}>
                        <div style={{ fontWeight: 600, marginBottom: 10 }}>Tóm tắt báo giá</div>
                        {summaryBody}
                        <div style={{ marginTop: 16 }}>{summaryActions}</div>
                    </aside>
                );
            })()}
            </div>

            {/* CANCEL REASON MODAL */}
            <CancelOrderModal
                open={cancelModalOpen && canUpdateSales}
                cancelReason={cancelReason}
                onReasonChange={setCancelReason}
                onConfirm={handleCancelOrder}
                onCancel={() => setCancelModalOpen(false)}
            />

            {/* REVISION HISTORY MODAL */}
            <RevisionHistoryModal
                open={revisionModalOpen}
                onClose={() => setRevisionModalOpen(false)}
                revisions={revisions}
                products={products}
                customers={customers}
            />

            {/* CONTRACT BUILDER MODAL */}
            <ContractBuilderModal
                open={contractBuilderOpen}
                onCancel={() => setContractBuilderOpen(false)}
                onSuccess={onSuccess}
                initialData={initialData}
                templates={contractTemplates}
            />

            {/* COPY QUOTATION MODAL */}
            <Modal
                title={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <CopyOutlined style={{ color: '#272F72', fontSize: 18 }} />
                        <span style={{ fontSize: 16 }}>Copy Sản Phẩm Từ Báo Giá / Đơn Hàng Cũ</span>
                    </div>
                }
                open={copyQuotationModalOpen}
                onCancel={() => setCopyQuotationModalOpen(false)}
                footer={null}
                width={960}
            >
                <Alert
                    style={{ marginBottom: 14 }}
                    type="info"
                    showIcon
                    message={
                        <div>
                            <b>Hướng dẫn:</b> Bạn có thể chọn lọc theo khách hàng, tìm kiếm theo mã đơn hoặc bấm vào biểu tượng <b>[+]</b> để mở rộng xem chi tiết danh mục sản phẩm, đơn giá, màu sắc và ghi chú trước khi bấm <b>"Sao chép vào đơn hiện tại"</b>.
                        </div>
                    }
                />

                {/* Filter and Search Bar */}
                <div style={{ display: 'flex', gap: 12, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center', background: '#f8fafc', padding: 10, borderRadius: 6, border: '1px solid #e2e8f0' }}>
                    <div style={{ flex: 1, minWidth: 260 }}>
                        <div style={{ fontSize: 11, color: '#64748b', marginBottom: 2 }}>Lọc theo khách hàng:</div>
                        <Select
                            style={{ width: '100%' }}
                            value={selectedCopyCustomer}
                            onChange={setSelectedCopyCustomer}
                            showSearch
                            optionFilterProp="label"
                            options={[
                                { label: 'Tất cả khách hàng', value: 'ALL' },
                                ...customers.map((c: any) => ({ label: `${c.name} - ${c.phone || 'Chưa có SĐT'}`, value: c.id }))
                            ]}
                        />
                    </div>
                    <div style={{ width: 280 }}>
                        <div style={{ fontSize: 11, color: '#64748b', marginBottom: 2 }}>Tìm mã đơn / tên khách:</div>
                        <Input
                            placeholder="Nhập mã SO / báo giá..."
                            value={copySearchText}
                            onChange={e => setCopySearchText(e.target.value)}
                            allowClear
                            prefix={<SearchOutlined style={{ color: '#bfbfbf' }} />}
                        />
                    </div>
                    <Button 
                        icon={<ReloadOutlined />} 
                        loading={loadingQuotesList}
                        onClick={handleOpenCopyModal} 
                        style={{ alignSelf: 'flex-end' }}
                    >
                        Tải lại
                    </Button>
                </div>

                <Table
                    loading={loadingQuotesList}
                    dataSource={allSalesList.filter(q => {
                        if (initialData?.id && q.id === initialData.id) return false;
                        if (selectedCopyCustomer !== 'ALL' && q.customer?.id !== selectedCopyCustomer) return false;
                        if (copySearchText) {
                            const matchCode = q.order_code?.toLowerCase().includes(copySearchText.toLowerCase());
                            const matchName = q.customer?.name?.toLowerCase().includes(copySearchText.toLowerCase());
                            if (!matchCode && !matchName) return false;
                        }
                        return true;
                    })}
                    rowKey="id"
                    size="small"
                    pagination={{ pageSize: 8, showSizeChanger: true }}
                    expandable={{
                        expandedRowRender: (record: any) => {
                            const detail = quoteDetailsCache[record.id];
                            if (loadingQuoteId === record.id) {
                                return (
                                    <div style={{ textAlign: 'center', padding: '20px 0', background: '#fafafa', borderRadius: 6 }}>
                                        <Spin size="small" /> Đang tải chi tiết sản phẩm...
                                    </div>
                                );
                            }
                            if (!detail) {
                                return (
                                    <div style={{ color: '#999', padding: 12, background: '#fafafa', borderRadius: 6 }}>
                                        Chưa có dữ liệu chi tiết
                                    </div>
                                );
                            }
                            const items = detail.items || [];
                            return (
                                <div style={{ background: '#fcfcfc', padding: 12, borderRadius: 6, border: '1px solid #f0f0f0' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
                                        <span style={{ fontWeight: 600, color: '#1d39c4' }}>
                                            Chi tiết sản phẩm trong #{record.order_code} ({items.length} mặt hàng):
                                        </span>
                                        <Button
                                            size="small"
                                            type="primary"
                                            icon={<CopyOutlined />}
                                            onClick={() => handleCopyQuotation(record)}
                                        >
                                            Sao chép vào đơn hiện tại
                                        </Button>
                                    </div>
                                    <Table
                                        dataSource={items}
                                        rowKey={(i: any) => i.id || i.sku}
                                        size="small"
                                        pagination={false}
                                        columns={[
                                            {
                                                title: 'Hình ảnh',
                                                width: 55,
                                                render: (it: any) => (it.image_url || it.sample_image) ? (
                                                    <Image src={it.image_url || it.sample_image} width={34} height={34} style={{ objectFit: 'cover', borderRadius: 4 }} />
                                                ) : '-'
                                            },
                                            { title: 'SKU', dataIndex: 'sku', width: 120, render: (s: string) => <b>{s}</b> },
                                            { title: 'Tên SP / Mô tả', dataIndex: 'vat_content', render: (t: string, it: any) => t || it.product?.name || '-' },
                                            { title: 'Màu/Quy cách', dataIndex: 'variant_color', width: 130, render: (v: string) => v ? <Tag color="blue">{v}</Tag> : '-' },
                                            { title: 'SL', dataIndex: 'quantity', width: 60, align: 'center' as const, render: (q: any) => <b>{q}</b> },
                                            { title: 'Đơn giá', dataIndex: 'unit_price', width: 110, align: 'right' as const, render: formatCurrencyVND },
                                            { title: 'Thành tiền', width: 120, align: 'right' as const, render: (it: any) => <b style={{ color: '#d4380d' }}>{formatCurrencyVND(((Number(it.quantity) || 1) * (Number(it.unit_price) || 0)))}</b> },
                                            { title: 'Ghi chú', dataIndex: 'customer_note', ellipsis: true, render: (n: string, it: any) => n || it.note || '-' }
                                        ]}
                                    />
                                    {detail.note && (
                                        <div style={{ marginTop: 8, fontSize: 12, color: '#666', background: '#fff', padding: '6px 10px', borderRadius: 4, border: '1px dashed #d9d9d9' }}>
                                            <b>Ghi chú gửi khách:</b> {detail.note}
                                        </div>
                                    )}
                                    {detail.internal_note && (
                                        <div style={{ marginTop: 4, fontSize: 12, color: '#666', background: '#fff', padding: '6px 10px', borderRadius: 4, border: '1px dashed #d9d9d9' }}>
                                            <b>Ghi chú nội bộ:</b> {detail.internal_note}
                                        </div>
                                    )}
                                    {detail.terms_content && (
                                        <div style={{ marginTop: 4, fontSize: 12, color: '#888', background: '#fff', padding: '6px 10px', borderRadius: 4, border: '1px dashed #d9d9d9' }}>
                                            <b>Điều khoản:</b> {detail.terms_content.slice(0, 160)}...
                                        </div>
                                    )}
                                </div>
                            );
                        },
                        onExpand: handleExpandQuote,
                    }}
                    columns={[
                        { title: 'Mã Đơn / BG', dataIndex: 'order_code', width: 130, render: (v: string) => <Tag color="blue" style={{ fontWeight: 600 }}>{v}</Tag> },
                        { title: 'Khách hàng', render: (r: any) => <span><b>{r.customer?.name || '-'}</b>{r.customer?.phone ? <div style={{ fontSize: 11, color: '#8c8c8c' }}>{r.customer.phone}</div> : null}</span> },
                        { title: 'Ngày', dataIndex: 'order_date', width: 100, render: (d: string) => formatVnDate(d) },
                        { title: 'Trạng thái', dataIndex: 'status', width: 110, render: (v: string) => <Tag color={v === 'QUOTATION' ? 'orange' : 'green'}>{v === 'QUOTATION' ? 'Báo giá' : v}</Tag> },
                        { title: 'Tổng tiền', dataIndex: 'total_amount', width: 130, align: 'right' as const, render: (v: number) => <b style={{ color: '#cf1322' }}>{formatCurrencyVND(Number(v || 0))}</b> },
                        {
                            title: 'Thao tác',
                            key: 'act',
                            align: 'center' as const,
                            width: 120,
                            render: (record: any) => (
                                <Button
                                    size="small"
                                    type="primary"
                                    ghost
                                    icon={<CopyOutlined />}
                                    onClick={() => handleCopyQuotation(record)}
                                >
                                    Sao chép
                                </Button>
                            )
                        }
                    ]}
                />
            </Modal>

            {/* SEND ZNS MODAL */}
            {isMarketingEnabled && (
                <SendZnsModal
                    open={sendZnsModalOpen}
                    onCancel={() => setSendZnsModalOpen(false)}
                    onSuccess={() => reloadZns.current?.(initialData?.id)}
                    order={initialData}
                />
            )}
            {/* MODAL TẠO HÓA ĐƠN NHÁP EASYINVOICE */}
            <Modal
                title="Xác nhận thông tin & Chọn sản phẩm xuất hóa đơn"
                open={issueInvoiceModalOpen}
                onCancel={() => setIssueInvoiceModalOpen(false)}
                onOk={confirmIssueInvoiceDraft}
                confirmLoading={issuingInvoice}
                okText="Xác nhận Tạo HĐ"
                cancelText="Hủy"
                width={950}
                footer={[
                    <Button key="reset" onClick={handleResetDraftItems} style={{ float: 'left' }}>
                        Khôi phục danh sách
                    </Button>,
                    <Button key="cancel" onClick={() => setIssueInvoiceModalOpen(false)}>
                        Hủy
                    </Button>,
                    <Button key="ok" type="primary" loading={issuingInvoice} onClick={confirmIssueInvoiceDraft}>
                        Xác nhận Tạo HĐ
                    </Button>
                ]}
            >
                <Alert
                    message="Kiểm tra kỹ thông tin người mua và số lượng mặt hàng cần xuất cho hóa đơn này."
                    description="Hệ thống đã tính toán sẵn SL đã xuất từ các hóa đơn trước đó và gợi ý số lượng còn lại."
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                />
                
                <Card size="small" title="Thông tin người mua" style={{ marginBottom: 16 }}>
                    <Row gutter={[16, 8]}>
                        <Col span={8}><span style={{ color: '#888' }}>Tên đơn vị:</span></Col>
                        <Col span={16}><b>{form.getFieldValue('vat_company_name') || initialData?.customer?.legal_name || initialData?.customer?.name || ''}</b></Col>
                        
                        <Col span={8}><span style={{ color: '#888' }}>Mã số thuế:</span></Col>
                        <Col span={16}><b>{form.getFieldValue('vat_tax_code') || initialData?.customer?.tax_code || ''}</b></Col>
                        
                        <Col span={8}><span style={{ color: '#888' }}>Địa chỉ:</span></Col>
                        <Col span={16}><b>{form.getFieldValue('vat_address') || initialData?.customer?.legal_address || initialData?.customer?.address || ''}</b></Col>
                        
                        <Col span={8}><span style={{ color: '#888' }}>Người mua hàng:</span></Col>
                        <Col span={16}><b>{form.getFieldValue('contact_name') || form.getFieldValue('receiver_name') || 'Khách hàng'}</b></Col>
                        
                        <Col span={8}><span style={{ color: '#888' }}>Email nhận HĐ:</span></Col>
                        <Col span={16}><b>{form.getFieldValue('vat_email') || initialData?.customer?.einvoice_email || ''}</b></Col>

                        <Col span={8}><span style={{ color: '#888' }}>Hình thức thanh toán:</span></Col>
                        <Col span={16}><b>2 - Chuyển khoản</b></Col>
                    </Row>
                </Card>

                <Card 
                    size="small" 
                    title={
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span>Danh sách hàng hóa / dịch vụ xuất hóa đơn ({invoiceDraftItems.length} mặt hàng)</span>
                        </div>
                    }
                >
                    <Table
                        dataSource={invoiceDraftItems}
                        pagination={false}
                        size="small"
                        rowKey={(r, idx) => r.key || r.sku || String(idx)}
                        bordered
                        columns={[
                            {
                                title: 'STT',
                                key: 'stt',
                                width: 40,
                                align: 'center',
                                render: (_: any, __: any, index: number) => index + 1
                            },
                            {
                                title: 'Tên hàng hóa, dịch vụ',
                                dataIndex: 'productName',
                                render: (text: string, record: any) => (
                                    <div>
                                        <b>{text}</b>
                                        {record.sku && <div style={{ fontSize: 11, color: '#888' }}>SKU: {record.sku}</div>}
                                    </div>
                                )
                            },
                            {
                                title: 'ĐVT',
                                dataIndex: 'unit',
                                width: 80,
                                align: 'center',
                                render: (v: string, _: any, index: number) => (
                                    <Input
                                        size="small"
                                        value={v || 'Cái'}
                                        onChange={(e) => handleDraftItemUnitChange(index, e.target.value)}
                                        style={{ textAlign: 'center' }}
                                    />
                                )
                            },
                            {
                                title: 'Đơn giá',
                                dataIndex: 'unit_price',
                                align: 'right',
                                width: 100,
                                render: (val: number) => formatCurrencyVND(val)
                            },
                            {
                                title: 'SL Đơn',
                                dataIndex: 'order_quantity',
                                align: 'center',
                                width: 75,
                                render: (val: number) => <b>{val || 0}</b>
                            },
                            {
                                title: 'Đã xuất',
                                dataIndex: 'already_invoiced_quantity',
                                align: 'center',
                                width: 75,
                                render: (val: number) => (
                                    <Tag color={val > 0 ? 'orange' : 'default'} style={{ margin: 0 }}>
                                        {val || 0}
                                    </Tag>
                                )
                            },
                            {
                                title: 'Còn lại',
                                dataIndex: 'remaining_quantity',
                                align: 'center',
                                width: 75,
                                render: (val: number) => (
                                    <Tag color={val > 0 ? 'green' : 'default'} style={{ margin: 0 }}>
                                        {val || 0}
                                    </Tag>
                                )
                            },
                            {
                                title: 'Xuất đợt này',
                                key: 'quantity',
                                align: 'center',
                                width: 105,
                                render: (_: any, record: any, index: number) => (
                                    <InputNumber
                                        min={0}
                                        value={record.quantity}
                                        onChange={(val) => handleDraftItemQtyChange(index, val)}
                                        style={{ width: '100%' }}
                                    />
                                )
                            },
                            {
                                title: 'Thành tiền',
                                key: 'total',
                                align: 'right',
                                width: 115,
                                render: (_: any, record: any) => (
                                    <b style={{ color: '#096dd9' }}>
                                        {formatCurrencyVND(((Number(record.quantity) || 0) * (Number(record.unit_price) || 0)))}
                                    </b>
                                )
                            },
                            {
                                title: '',
                                key: 'action',
                                width: 45,
                                align: 'center',
                                render: (_: any, __: any, index: number) => (
                                    <Tooltip title="Bỏ mặt hàng này khỏi hóa đơn đợt này">
                                        <Button
                                            type="text"
                                            danger
                                            size="small"
                                            icon={<DeleteOutlined />}
                                            onClick={() => handleRemoveDraftItem(index)}
                                        />
                                    </Tooltip>
                                )
                            }
                        ]}
                        summary={(pageData) => {
                            let totalAmount = 0;
                            pageData.forEach((item: any) => {
                                totalAmount += (Number(item.quantity) || 0) * (Number(item.unit_price) || 0);
                            });
                            const discountAmt = Number(form.getFieldValue('discount_amount')) || 0;
                            const taxable = Math.max(0, totalAmount - discountAmt);
                            const vatRate = Number(form.getFieldValue('vat_rate')) || 0;
                            const vatAmount = Math.round(taxable * (vatRate / 100));
                            const shipping = Number(form.getFieldValue('shipping_fee')) || 0;
                            const grandTotal = taxable + vatAmount + shipping;
                            
                            return (
                                <>
                                    <Table.Summary.Row>
                                        <Table.Summary.Cell index={0} colSpan={7} align="right"><b>Cộng tiền hàng:</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={1} colSpan={2} align="right"><b>{formatCurrencyVND(totalAmount)}</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={2} />
                                    </Table.Summary.Row>
                                    {discountAmt > 0 && (
                                        <Table.Summary.Row>
                                            <Table.Summary.Cell index={0} colSpan={7} align="right"><b>Chiết khấu:</b></Table.Summary.Cell>
                                            <Table.Summary.Cell index={1} colSpan={2} align="right"><b style={{ color: '#cf1322' }}>-{formatCurrencyVND(discountAmt)}</b></Table.Summary.Cell>
                                            <Table.Summary.Cell index={2} />
                                        </Table.Summary.Row>
                                    )}
                                    <Table.Summary.Row>
                                        <Table.Summary.Cell index={0} colSpan={7} align="right"><b>Tiền thuế GTGT ({vatRate}%):</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={1} colSpan={2} align="right"><b>{formatCurrencyVND(vatAmount)}</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={2} />
                                    </Table.Summary.Row>
                                    {shipping > 0 && (
                                        <Table.Summary.Row>
                                            <Table.Summary.Cell index={0} colSpan={7} align="right"><b>Phí vận chuyển:</b></Table.Summary.Cell>
                                            <Table.Summary.Cell index={1} colSpan={2} align="right"><b>{formatCurrencyVND(shipping)}</b></Table.Summary.Cell>
                                            <Table.Summary.Cell index={2} />
                                        </Table.Summary.Row>
                                    )}
                                    <Table.Summary.Row>
                                        <Table.Summary.Cell index={0} colSpan={7} align="right"><b>Tổng tiền thanh toán:</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={1} colSpan={2} align="right"><b style={{ color: '#d4380d', fontSize: 14 }}>{formatCurrencyVND(grandTotal)}</b></Table.Summary.Cell>
                                        <Table.Summary.Cell index={2} />
                                    </Table.Summary.Row>
                                </>
                            );
                        }}
                    />
                </Card>
            </Modal>

            {/* MODAL XEM CHI TIẾT SẢN PHẨM CỦA HÓA ĐƠN */}
            <Modal
                title={`Chi tiết mặt hàng hóa đơn (${viewingInvoice?.ikey || ''})`}
                open={viewItemsModalOpen}
                onCancel={() => setViewItemsModalOpen(false)}
                footer={[
                    <Button key="close" onClick={() => setViewItemsModalOpen(false)}>
                        Đóng
                    </Button>
                ]}
                width={750}
            >
                {viewingInvoice && (
                    <>
                        <div style={{ marginBottom: 12 }}>
                            <span>Số hóa đơn: <b>{viewingInvoice.invoiceNo || 'Bản nháp'}</b></span>
                            <span style={{ marginLeft: 20 }}>Mã tra cứu: <b>{viewingInvoice.lookupCode || '-'}</b></span>
                            <span style={{ marginLeft: 20 }}>Ngày lập: <b>{formatInvoiceDate(viewingInvoice.issueDate || viewingInvoice.issuedAt)}</b></span>
                            <span style={{ marginLeft: 20 }}>Tổng tiền: <b style={{ color: '#d4380d' }}>{formatCurrencyVND(Number(viewingInvoice.grandTotal || 0))}</b></span>
                        </div>
                        <Table
                            dataSource={viewingInvoice.items || []}
                            pagination={false}
                            size="small"
                            rowKey={(r, idx) => r.sku || String(idx)}
                            bordered
                            columns={[
                                { title: 'STT', key: 'stt', width: 50, align: 'center', render: (_: any, __: any, idx: number) => idx + 1 },
                                { title: 'Mã SKU', dataIndex: 'sku', key: 'sku', width: 120 },
                                { title: 'Tên sản phẩm', dataIndex: 'productName', key: 'productName' },
                                { title: 'ĐVT', dataIndex: 'unit', key: 'unit', width: 70, align: 'center', render: (v: string) => v || 'Cái' },
                                { title: 'Số lượng', dataIndex: 'quantity', key: 'quantity', width: 85, align: 'right', render: (v: number) => <b>{v}</b> },
                                { title: 'Đơn giá', dataIndex: 'unit_price', key: 'unit_price', width: 110, align: 'right', render: (v: number) => formatCurrencyVND(v) },
                                { title: 'Thành tiền', dataIndex: 'total', key: 'total', width: 120, align: 'right', render: (v: number) => <b>{formatCurrencyVND(Number(v || 0))}</b> },
                            ]}
                        />
                    </>
                )}
            </Modal>

            {/* MODAL XÁC NHẬN GỬI EMAIL HÓA ĐƠN */}
            <Modal
                title={`Gửi Email Hóa Đơn Điện Tử (${emailInvoiceTarget?.ikey || ''})`}
                open={sendEmailModalOpen}
                onCancel={() => setSendEmailModalOpen(false)}
                onOk={confirmSendInvoiceEmail}
                confirmLoading={sendingInvoiceEmail}
                okText="Gửi Email"
                cancelText="Hủy"
            >
                <div style={{ marginBottom: 15 }}>
                    <p>Hệ thống sẽ gửi file PDF hóa đơn kèm thông tin tra cứu tới email khách hàng.</p>
                    <div style={{ marginBottom: 8, fontSize: 13, color: '#555' }}>
                        Email người nhận:
                    </div>
                    <Input
                        placeholder="Nhập email nhận hóa đơn..."
                        value={emailRecipient}
                        onChange={(e) => setEmailRecipient(e.target.value)}
                        prefix={<MailOutlined />}
                    />
                </div>
            </Modal>

            <CreateSalesReturnModal
                open={returnModalOpen}
                salesOrderId={initialData?.id || null}
                orderCode={initialData?.order_code}
                onClose={() => setReturnModalOpen(false)}
                onSuccess={() => {
                    setReturnsRefreshKey((k) => k + 1);
                    handleTabChange('returns');
                    safeOnSuccess();
                }}
            />

        </DetailShell>
    );
};

export default SalesOrderDetail;
