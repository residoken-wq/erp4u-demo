import { vnCalendarDay, formatVnDateTime } from '../utils/dateUtils';
import EmptyOptionsHint from '../components/common/EmptyOptionsHint';
import { inventoryStockValue } from '../utils/inventoryStockValue';
import {
    normalizeReceiptQuantity,
    getReceiptCustomerName as getReceiptCustomerNameHelper,
    getReceiptItemDeliveryInfo as getReceiptItemDeliveryInfoHelper,
} from '../utils/receiptQuantity';
import { calculateAvailableStock } from '../utils/salesPayStockHelpers';
import usePendingActions from '../hooks/usePendingActions';
import { createPaymentRequestId, resolveStableRequestId } from '../utils/paymentRequestId';
import React, { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { Table, Button, message, Card, Modal, Form, Input, Select, InputNumber, Row, Col, Tabs, Tag, Statistic, Radio, Divider, Space, Badge, Checkbox, Popconfirm, DatePicker, Alert, Tooltip } from 'antd';
import {
    ReloadOutlined, SwapOutlined, HistoryOutlined,
    AppstoreOutlined, ArrowUpOutlined, ArrowDownOutlined,
    InboxOutlined, ShopOutlined, AlertOutlined, CheckCircleOutlined, CarOutlined, PlusOutlined, EditOutlined, DeleteOutlined, InfoCircleOutlined, RollbackOutlined, AuditOutlined
} from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import { fetchLookup } from '../utils/lookups';
import dayjs from 'dayjs';
import { Link } from 'react-router-dom';
import useResponsiveModalWidth from '../hooks/useResponsiveModalWidth';
import useMobile from '../hooks/useMobile';
import LowStockPanel from '../components/inventory/LowStockPanel';
import DocumentScanButton from '../components/documents/DocumentScanButton';
import ScanReviewGoodsReceiptModal from '../components/documents/ScanReviewGoodsReceiptModal';
import OriginalDocumentLink from '../components/documents/OriginalDocumentLink';
import InventorySalesReturnsTab from '../components/inventory/InventorySalesReturnsTab';
import CreatePurchaseReturnModal from '../components/purchasing/CreatePurchaseReturnModal';
import PurchaseReturnListPanel from '../components/purchasing/PurchaseReturnListPanel';
import InventoryAdjustmentRequestsPanel from '../components/inventory/InventoryAdjustmentRequestsPanel';
import useAiScan from '../hooks/useAiScan';
import usePermission from '../hooks/usePermission';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { CatalogInactiveTag } from '../components/common/catalogStatus';
import {
    getGoodsReceiptConfirmBlockReason,
    getGoodsIssueParentBlockReason,
    getGoodsIssueDeleteBlockReason,
    canCreateMaterialReturnForIssue,
} from '../utils/stateGuards';
import {
    ALL_PANEL_KEYS,
    ALL_RESOURCE_KEYS,
    BadgeErrorMap,
    BadgeCountMap,
    BadgeKey,
    HistoryPageQuery,
    HistoryTransactionType,
    PENDING_PAGE_SIZE,
    PanelFlagMap,
    PanelSignalMap,
    PendingPageQuery,
    ResourceKey,
    ResourceStatus,
    ResourceStatusMap,
    createInitialBadgeCounts,
    createInitialBadgeErrors,
    createInitialPanelFlags,
    createInitialPanelSignals,
    createInitialResourceStatus,
    createInitialResourceStatusMap,
    getBadgesToFetchForTab,
    getResourceErrorMessage,
    getTabRequiredResources,
    hasActiveHistoryFilter,
    historyPageParams,
    isPanelTab,
    parseCountResponse,
    pendingPageParams,
    readPendingPageResponse,
    shouldFetchResource,
} from './inventory/inventoryTabState';
import { CUSTOMER_SEARCH_DEBOUNCE_MS, createLatestGate, pageToRetreatTo } from '../utils/customerPaging';


const { Option } = Select;

// ĐỊNH NGHĨA MẶC ĐỊNH KHI CHƯA TẢI DANH MỤC KHO TỪ API
const DEFAULT_WAREHOUSES = [
    { code: 'KHO_TP', name: 'Kho Thành Phẩm', color: 'green', allowedTypes: ['PRODUCT'], is_active: true, is_system: true, type: 'FINISHED_GOODS' },
    { code: 'KHO_BTP', name: 'Kho Bán Thành Phẩm', color: 'orange', allowedTypes: ['PRODUCT'], is_active: true, is_system: true, type: 'SEMI_FINISHED' },
    { code: 'KHO_NPL', name: 'Kho Nguyên Phụ Liệu', color: 'blue', allowedTypes: ['MATERIAL'], is_active: true, is_system: true, type: 'RAW_MATERIAL' },
    { code: 'KHO_LOI', name: 'Kho Hàng Lỗi', color: 'red', allowedTypes: ['PRODUCT'], is_active: true, is_system: true, type: 'DEFECTIVE' },
    { code: 'KHO_THANH_LY', name: 'Kho Thanh Lý', color: 'gray', allowedTypes: ['PRODUCT', 'MATERIAL'], is_active: true, is_system: true, type: 'LIQUIDATION' },
];

type IssueList = { items: any[]; truncated?: boolean; draft_count?: number };

function readIssueList(data: IssueList | any[] | null): IssueList {
    return Array.isArray(data) ? { items: data } : data ?? { items: [] };
}

const InventoryPage: React.FC = () => {
    const { pending, start, finish } = usePendingActions<number | 'receipt' | 'reset' | 'adjust' | 'transfer' | 'convertBtp'>();
    const confirmingReceipt = pending.has('receipt');
    const resettingStock = pending.has('reset');
    const adjustingStock = pending.has('adjust');
    const transferringStock = pending.has('transfer');
    const convertingBtp = pending.has('convertBtp');
    const [adjustRequestId, setAdjustRequestId] = useState('');
    const [transferRequestId, setTransferRequestId] = useState('');
    const [convertBtpRequestId, setConvertBtpRequestId] = useState('');
    const [loading, setLoading] = useState(false);
    const isMobile = useMobile();
    const actionStyle = isMobile ? { minHeight: 36 } : undefined;
    const receiptModalWidth = useResponsiveModalWidth(800);
    const detailModalWidth = useResponsiveModalWidth(900);

    const [isAiScanModalOpen, setIsAiScanModalOpen] = useState(false);
    const [aiScanData, setAiScanData] = useState<any>(null);

    useAiScan({
        expectedKind: 'delivery_note',
        onScanLoaded: (scanDetail) => {
            setAiScanData(scanDetail);
            setIsAiScanModalOpen(true);
        }
    });

    const [products, setProducts] = useState<any[]>([]);
    const [materials, setMaterials] = useState<any[]>([]);
    const [stocks, setStocks] = useState<any[]>([]); // Dữ liệu tồn chi tiết
    const [warehouses, setWarehouses] = useState<any[]>(DEFAULT_WAREHOUSES);
    const [history, setHistory] = useState<any[]>([]);
    const [historyPage, setHistoryPage] = useState(1);
    const [historyLimit, setHistoryLimit] = useState(PENDING_PAGE_SIZE);
    const [historyTotal, setHistoryTotal] = useState(0);
    const [historySearch, setHistorySearch] = useState('');
    const historySearchRef = useRef('');
    const [historySearchPending, setHistorySearchPending] = useState(false);
    const [historyType, setHistoryType] = useState<HistoryTransactionType | undefined>(undefined);
    const [historyWarehouse, setHistoryWarehouse] = useState<string | undefined>(undefined);
    const [historyFrom, setHistoryFrom] = useState<string | undefined>(undefined);
    const [historyTo, setHistoryTo] = useState<string | undefined>(undefined);
    const historyQueryRef = useRef<HistoryPageQuery>({ page: 1, limit: PENDING_PAGE_SIZE, q: '' });
    const historyGate = useRef(createLatestGate()).current;
    const [pendingReceipts, setPendingReceipts] = useState<any[]>([]);
    const [pendingDeliveries, setPendingDeliveries] = useState<any[]>([]); // <--- New State: Pending Export Requests
    const [receiptsPage, setReceiptsPage] = useState(1);
    const [receiptsLimit, setReceiptsLimit] = useState(PENDING_PAGE_SIZE);
    const [receiptsTotal, setReceiptsTotal] = useState(0);
    const [receiptsSearch, setReceiptsSearch] = useState('');
    const [receiptsSearchPending, setReceiptsSearchPending] = useState(false);
    const receiptsQueryRef = useRef<PendingPageQuery>({ page: 1, limit: PENDING_PAGE_SIZE, q: '' });
    const receiptsGate = useRef(createLatestGate()).current;

    const [deliveriesPage, setDeliveriesPage] = useState(1);
    const [deliveriesLimit, setDeliveriesLimit] = useState(PENDING_PAGE_SIZE);
    const [deliveriesTotal, setDeliveriesTotal] = useState(0);
    const [deliveriesSearch, setDeliveriesSearch] = useState('');
    const [deliveriesSearchPending, setDeliveriesSearchPending] = useState(false);
    const deliveriesQueryRef = useRef<PendingPageQuery>({ page: 1, limit: PENDING_PAGE_SIZE, q: '' });
    const deliveriesGate = useRef(createLatestGate()).current;
    const [completedDeliveries, setCompletedDeliveries] = useState<IssueList>({ items: [] });
    const [shippingCarriers, setShippingCarriers] = useState<any[]>([]); // <--- Shipping Carriers
    const [goodsIssues, setGoodsIssues] = useState<IssueList>({ items: [] });
    const [suppliers, setSuppliers] = useState<any[]>([]);
    const [purchaseReferences, setPurchaseReferences] = useState<Awaited<ReturnType<typeof fetchLookup<'purchase-orders'>>>>([]);
    const [recentPurchaseReferences, setRecentPurchaseReferences] = useState<typeof purchaseReferences>([]);
    const [purchaseSearch, setPurchaseSearch] = useState('');
    const [purchaseReferenceError, setPurchaseReferenceError] = useState(false);
    const [purchaseOrders, setPurchaseOrders] = useState<any[]>([]); // <--- POs
    const [productionPlans, setProductionPlans] = useState<any[]>([]); // <--- PFOs
    const [selectedSuppliers, setSelectedSuppliers] = useState<Record<string, number>>({});

    const [searchText, setSearchText] = useState('');

    const [searchParams] = useSearchParams();
    const [activeTab, setActiveTab] = useState(searchParams.get('tab') || 'ALL_STOCKS'); // Tab chính
    const activeTabRef = useRef(activeTab);
    const [lowStockReload, setLowStockReload] = useState(0);
    activeTabRef.current = activeTab;
    const [badgeCounts, setBadgeCounts] = useState<BadgeCountMap>(() => createInitialBadgeCounts());
    const [badgeErrors, setBadgeErrors] = useState<BadgeErrorMap>(() => createInitialBadgeErrors());
    const [resourceStatus, setResourceStatus] = useState<ResourceStatusMap>(() => createInitialResourceStatusMap());
    const resourceStatusRef = useRef<ResourceStatusMap>(resourceStatus);
    const seqRef = useRef<Record<ResourceKey, number>>(
        ALL_RESOURCE_KEYS.reduce((acc, k) => ({ ...acc, [k]: 0 }), {} as Record<ResourceKey, number>),
    );
    const badgeSeqRef = useRef<Record<BadgeKey, number>>({
        RECEIPTS: 0,
        EXPORT_REQUESTS: 0,
        GOODS_ISSUE: 0,
        SALES_RETURNS: 0,
        PURCHASE_RETURNS: 0,
        ADJUSTMENT_REQUESTS: 0,
    });
    const inFlightRef = useRef<Partial<Record<ResourceKey, Promise<void>>>>({});
    const mountedPanelsRef = useRef<PanelFlagMap>(createInitialPanelFlags());
    const stalePanelsRef = useRef<PanelFlagMap>(createInitialPanelFlags());
    const blockedPanelBadgeRef = useRef<PanelFlagMap>(createInitialPanelFlags());
    const [panelSignals, setPanelSignals] = useState<PanelSignalMap>(() => createInitialPanelSignals());
    const [returnIssueId, setReturnIssueId] = useState<number | null>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [adjustRequiresApproval, setAdjustRequiresApproval] = useState(false);

    // --- STATE ---
    const [showNegativeOnly, setShowNegativeOnly] = useState(false);
    const [resetCode, setResetCode] = useState('');
    const [isResetModalOpen, setIsResetModalOpen] = useState(false);

    // --- TRANSFER MODAL STATE ---
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
    const [transferForm] = Form.useForm();
    const [transferTarget, setTransferTarget] = useState<{ item: any, fromWh: string, toWh: string, title: string } | null>(null);

    // --- CONVERT BTP MODAL STATE ---
    const [isConvertBtpModalOpen, setIsConvertBtpModalOpen] = useState(false);
    const [convertBtpForm] = Form.useForm();
    const [convertBtpTarget, setConvertBtpTarget] = useState<any>(null);

    // --- CARRIER MODAL STATE ---
    const [isCarrierModalOpen, setIsCarrierModalOpen] = useState(false);
    const [carrierForm] = Form.useForm();
    const [editingCarrier, setEditingCarrier] = useState<any>(null);

    // --- CONFIRM RECEIPT MODAL STATE ---
    const [isConfirmReceiptModalOpen, setIsConfirmReceiptModalOpen] = useState(false);
    const [confirmReceiptForm] = Form.useForm();
    const [selectedReceipt, setSelectedReceipt] = useState<any>(null);

    // --- CONFIRM GOODS ISSUE MODAL STATE ---
    const [isConfirmGiModalOpen, setIsConfirmGiModalOpen] = useState(false);
    const [selectedGiForConfirm, setSelectedGiForConfirm] = useState<any>(null);
    const { pending: pendingGi, start: startGi, finish: finishGi } = usePendingActions<number>();
    const confirmingGi = pendingGi.has(selectedGiForConfirm?.id);
    const [confirmGiItems, setConfirmGiItems] = useState<any[]>([]);
    const [bulkSupplierId, setBulkSupplierId] = useState<number | null>(null);

    // --- EDIT GOODS ISSUE MODAL STATE ---
    const [isEditGiModalOpen, setIsEditGiModalOpen] = useState(false);
    const [selectedGiForEdit, setSelectedGiForEdit] = useState<any>(null);
    const [editGiItems, setEditGiItems] = useState<any[]>([]);
    const [editGiForm] = Form.useForm();

    const [form] = Form.useForm();


    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const adjustmentType = Form.useWatch('type', form);
    const itemType = Form.useWatch('itemType', form);

    const { canCreate, canUpdate, canDelete, canViewCost } = usePermission('INVENTORY');
    const { canUpdate: canApproveAdjustment } = usePermission('INVENTORY_ADJ_APPROVE');
    const { canView: canViewPurchasing, canCreate: canCreatePurchase } = usePermission('PURCHASE');
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);
    const { canView: canViewPlanningPerm, canCreate: canCreateProductionPerm } = usePermission('PRODUCTION');
    const canViewPlanning = isProductionEnabled && canViewPlanningPerm;
    const canCreateProduction = isProductionEnabled && canCreateProductionPerm;
    const canViewBooking = canViewPlanning && products.some(p => p?.booking_stock != null || p?.approved_booking_stock != null);
    const [purchaseLookupError, setPurchaseLookupError] = useState('');
    const [planningLookupError, setPlanningLookupError] = useState('');

    const updateResourceStatus = useCallback((key: ResourceKey, patch: Partial<ResourceStatus>) => {
        const next = { ...resourceStatusRef.current[key], ...patch };
        resourceStatusRef.current = { ...resourceStatusRef.current, [key]: next };
        setResourceStatus(resourceStatusRef.current);
    }, []);

    const updateBadgeCount = useCallback((key: BadgeKey, count: number) => {
        badgeSeqRef.current[key] += 1;
        setBadgeCounts(prev => (prev[key] === count ? prev : { ...prev, [key]: count }));
        setBadgeErrors(prev => (prev[key] ? { ...prev, [key]: false } : prev));
    }, []);

    const loadBadge = useCallback(async (key: BadgeKey) => {
        const reqSeq = ++badgeSeqRef.current[key];
        try {
            let res: { data: unknown };
            switch (key) {
                case 'RECEIPTS':
                    res = await api.get('/inventory/goods-receipt/pending?count_only=1');
                    break;
                case 'EXPORT_REQUESTS':
                    res = await api.get('/inventory/deliveries/pending?count_only=1');
                    break;
                case 'GOODS_ISSUE':
                    res = await api.get('/inventory/goods-issue?count_only=1');
                    break;
                case 'SALES_RETURNS':
                    res = await api.get('/inventory/sales-returns?status=APPROVED&count_only=1');
                    break;
                case 'PURCHASE_RETURNS':
                    res = await api.get('/inventory/purchase-returns?status=PENDING_STOCK&count_only=1');
                    break;
                case 'ADJUSTMENT_REQUESTS':
                    res = await api.get('/inventory/adjustment-requests?status=PENDING&count_only=1');
                    break;
            }
            if (reqSeq !== badgeSeqRef.current[key]) return;
            const count = parseCountResponse(res.data);
            if (count === null) {
                setBadgeErrors(prev => (prev[key] ? prev : { ...prev, [key]: true }));
                return;
            }
            setBadgeCounts(prev => (prev[key] === count ? prev : { ...prev, [key]: count }));
            setBadgeErrors(prev => (prev[key] ? { ...prev, [key]: false } : prev));
        } catch {
            if (reqSeq !== badgeSeqRef.current[key]) return;
            setBadgeErrors(prev => (prev[key] ? prev : { ...prev, [key]: true }));
        }
    }, []);

    const loadBadges = useCallback(async (keys: BadgeKey[]) => {
        await Promise.all(keys.map(k => loadBadge(k)));
    }, [loadBadge]);

    const fetchPagedWithRetreat = useCallback(async <Q extends PendingPageQuery>(opts: {
        url: string;
        key: 'pendingReceipts' | 'pendingDeliveries' | 'history';
        reqSeq: number;
        gate: ReturnType<typeof createLatestGate>;
        queryRef: React.MutableRefObject<Q>;
        toParams: (q: Q) => Record<string, string>;
        setItems: (items: any[]) => void;
        setTotal: (total: number) => void;
        setPage: (page: number) => void;
    }): Promise<number | null> => {
        const fetchOnce = async (query: Q) => {
            const turn = opts.gate.begin();
            const isCurrent = () => turn.isCurrent() && opts.reqSeq === seqRef.current[opts.key];
            const res = await api.get(opts.url, {
                params: opts.toParams(query),
                signal: turn.signal,
            });
            if (!isCurrent()) return null;
            return readPendingPageResponse(res.data);
        };

        const initial = await fetchOnce(opts.queryRef.current);
        if (!initial) return null;

        let finalItems = initial.items;
        let finalTotal = initial.total;
        const back = pageToRetreatTo(
            opts.queryRef.current.page,
            initial.total,
            initial.items.length,
            opts.queryRef.current.limit,
        );
        if (back !== null) {
            opts.queryRef.current = { ...opts.queryRef.current, page: back };
            opts.setPage(back);
            const retreated = await fetchOnce(opts.queryRef.current);
            if (!retreated) return null;
            finalItems = retreated.items;
            finalTotal = retreated.total;
        }

        opts.setItems(finalItems);
        opts.setTotal(finalTotal);
        return finalTotal;
    }, []);

    const loadPendingTabPage = useCallback(async (opts: {
        url: '/inventory/goods-receipt/pending' | '/inventory/deliveries/pending';
        key: 'pendingReceipts' | 'pendingDeliveries';
        badgeKey: 'RECEIPTS' | 'EXPORT_REQUESTS';
        reqSeq: number;
        gate: ReturnType<typeof createLatestGate>;
        queryRef: React.MutableRefObject<PendingPageQuery>;
        setItems: (items: any[]) => void;
        setTotal: (total: number) => void;
        setPage: (page: number) => void;
    }): Promise<boolean> => {
        const finalTotal = await fetchPagedWithRetreat({
            ...opts,
            toParams: pendingPageParams,
        });
        if (finalTotal === null) return false;
        if (opts.queryRef.current.q.trim()) {
            void loadBadge(opts.badgeKey);
        } else {
            updateBadgeCount(opts.badgeKey, finalTotal);
        }
        return true;
    }, [fetchPagedWithRetreat, loadBadge, updateBadgeCount]);

    const loadResource = useCallback((key: ResourceKey, force = false): Promise<void> => {
        const current = resourceStatusRef.current[key];
        if (!force && current.loading && !current.stale && inFlightRef.current[key]) {
            return inFlightRef.current[key]!;
        }
        if (!shouldFetchResource(current, force)) {
            return Promise.resolve();
        }
        const reqSeq = ++seqRef.current[key];
        updateResourceStatus(key, { loading: true, stale: false, error: null });
        if (key === 'shared') setLoading(true);

        const run = (async () => {
            try {
                if (key === 'shared') {
                    const [pRes, mRes, sRes, whRes] = await Promise.allSettled([
                        api.get('/products', { params: { include_inactive: true } }),
                        api.get('/materials', { params: { include_inactive: true } }),
                        api.get('/inventory/stocks'),
                        api.get('/inventory/warehouses'),
                    ]);
                    if (reqSeq !== seqRef.current.shared) return;
                    if (pRes.status === 'fulfilled') setProducts(Array.isArray(pRes.value.data) ? pRes.value.data : []);
                    if (mRes.status === 'fulfilled') setMaterials(Array.isArray(mRes.value.data) ? mRes.value.data : []);
                    if (sRes.status === 'fulfilled') setStocks(Array.isArray(sRes.value.data) ? sRes.value.data : []);
                    if (whRes.status === 'fulfilled' && Array.isArray(whRes.value.data) && whRes.value.data.length > 0) {
                        setWarehouses(
                            whRes.value.data
                                .filter((w: any) => w.type !== 'SAMPLE' && w.code !== 'KHO_MAU')
                                .map((w: any) => ({
                                    ...w,
                                    color: w.color || 'geekblue',
                                    allowedTypes: Array.isArray(w.allowed_types) && w.allowed_types.length > 0
                                        ? w.allowed_types
                                        : ['PRODUCT', 'MATERIAL'],
                                })),
                        );
                    }
                    const failed = [pRes, mRes, sRes, whRes].some(r => r.status === 'rejected');
                    if (failed) {
                        const errMsg = 'Đã xảy ra lỗi khi tải dữ liệu';
                        message.error(errMsg);
                        updateResourceStatus('shared', { error: errMsg });
                    } else {
                        updateResourceStatus('shared', { loaded: true, error: null });
                    }
                    return;
                }

                let applied = true;
                if (key === 'history') {
                    applied = (await fetchPagedWithRetreat({
                        url: '/inventory/history',
                        key: 'history',
                        reqSeq,
                        gate: historyGate,
                        queryRef: historyQueryRef,
                        toParams: historyPageParams,
                        setItems: setHistory,
                        setTotal: setHistoryTotal,
                        setPage: setHistoryPage,
                    })) !== null;
                } else if (key === 'pendingReceipts') {
                    applied = await loadPendingTabPage({
                        url: '/inventory/goods-receipt/pending',
                        key: 'pendingReceipts',
                        badgeKey: 'RECEIPTS',
                        reqSeq,
                        gate: receiptsGate,
                        queryRef: receiptsQueryRef,
                        setItems: setPendingReceipts,
                        setTotal: setReceiptsTotal,
                        setPage: setReceiptsPage,
                    });
                } else if (key === 'pendingDeliveries') {
                    applied = await loadPendingTabPage({
                        url: '/inventory/deliveries/pending',
                        key: 'pendingDeliveries',
                        badgeKey: 'EXPORT_REQUESTS',
                        reqSeq,
                        gate: deliveriesGate,
                        queryRef: deliveriesQueryRef,
                        setItems: setPendingDeliveries,
                        setTotal: setDeliveriesTotal,
                        setPage: setDeliveriesPage,
                    });
                } else if (key === 'completedDeliveries') {
                    const { data } = await api.get('/inventory/deliveries/completed?limit_mode=1');
                    if (reqSeq !== seqRef.current.completedDeliveries) return;
                    setCompletedDeliveries(readIssueList(data));
                } else if (key === 'shippingCarriers') {
                    const { data } = await api.get('/inventory/shipping-carriers');
                    if (reqSeq !== seqRef.current.shippingCarriers) return;
                    setShippingCarriers(Array.isArray(data) ? data : []);
                } else if (key === 'goodsIssues') {
                    const { data } = await api.get('/inventory/goods-issue?limit_mode=1');
                    if (reqSeq !== seqRef.current.goodsIssues) return;
                    const list = readIssueList(data);
                    setGoodsIssues(list);
                    if (typeof list.draft_count === 'number') {
                        updateBadgeCount('GOODS_ISSUE', list.draft_count);
                    }
                } else if (key === 'suppliers') {
                    const { data } = await api.get('/lookups/suppliers');
                    if (reqSeq !== seqRef.current.suppliers) return;
                    setSuppliers(Array.isArray(data) ? data : []);
                } else if (key === 'purchaseOrders') {
                    const { data } = await api.get('/purchasing?lite=1');
                    if (reqSeq !== seqRef.current.purchaseOrders) return;
                    setPurchaseOrders(Array.isArray(data) ? data : []);
                    setPurchaseLookupError('');
                } else if (key === 'purchaseReferences') {
                    const rows = await fetchLookup(api.get, 'purchase-orders', '');
                    if (reqSeq !== seqRef.current.purchaseReferences) return;
                    setPurchaseReferences(rows);
                    setRecentPurchaseReferences(rows);
                    setPurchaseReferenceError(false);
                } else if (key === 'productionPlans') {
                    if (!isProductionEnabled) {
                        setProductionPlans([]);
                        setPlanningLookupError('');
                        updateResourceStatus('productionPlans', { loaded: false, loading: false, stale: false, error: null });
                        return;
                    }
                    const { data } = await api.get('/planning?lite=1');
                    if (reqSeq !== seqRef.current.productionPlans) return;
                    setProductionPlans(Array.isArray(data) ? data : []);
                    setPlanningLookupError('');
                }

                if (applied && reqSeq === seqRef.current[key]) {
                    updateResourceStatus(key, { loaded: true, error: null });
                }
            } catch (error: any) {
                if (reqSeq !== seqRef.current[key]) return;
                if (error?.code === 'ERR_CANCELED' || error?.name === 'CanceledError' || error?.name === 'AbortError') {
                    return;
                }
                if (key === 'purchaseOrders') {
                    const errMsg = error?.response?.status === 403 ? 'Cần quyền PURCHASE:view để tra cứu PO.' : 'Lỗi tải PO.';
                    setPurchaseOrders([]);
                    setPurchaseLookupError(errMsg);
                    updateResourceStatus(key, { error: errMsg });
                } else if (key === 'purchaseReferences') {
                    setPurchaseReferenceError(true);
                    updateResourceStatus(key, { error: 'Lỗi tra cứu PO.' });
                } else if (key === 'productionPlans') {
                    const errMsg = error?.response?.status === 403 ? 'Cần quyền PRODUCTION:view để tra cứu lệnh sản xuất.' : 'Lỗi tải lệnh sản xuất.';
                    setProductionPlans([]);
                    setPlanningLookupError(errMsg);
                    updateResourceStatus(key, { error: errMsg });
                } else {
                    const errMsg = error?.response?.data?.message || 'Lỗi tải dữ liệu tab';
                    updateResourceStatus(key, { error: errMsg });
                    if (key === 'history') {
                        // Không để dòng của trang/bộ lọc trước nằm dưới bộ lọc mới
                        setHistory([]);
                        setHistoryTotal(0);
                    } else if (key === 'pendingReceipts') void loadBadge('RECEIPTS');
                    else if (key === 'pendingDeliveries') void loadBadge('EXPORT_REQUESTS');
                    else if (key === 'goodsIssues') void loadBadge('GOODS_ISSUE');
                }
            } finally {
                if (reqSeq === seqRef.current[key]) {
                    delete inFlightRef.current[key];
                    updateResourceStatus(key, { loading: false });
                    if (key === 'shared') setLoading(false);
                }
            }
        })();

        inFlightRef.current[key] = run;
        return run;
    }, [deliveriesGate, fetchPagedWithRetreat, historyGate, isProductionEnabled, loadBadge, loadPendingTabPage, receiptsGate, updateBadgeCount, updateResourceStatus]);

    const applyPendingSearch = useCallback((opts: {
        q: string;
        tab: 'RECEIPTS' | 'EXPORT_REQUESTS';
        key: 'pendingReceipts' | 'pendingDeliveries';
        queryRef: React.MutableRefObject<PendingPageQuery>;
        setPage: (p: number) => void;
    }) => {
        opts.queryRef.current = { ...opts.queryRef.current, page: 1, q: opts.q };
        opts.setPage(1);
        if (activeTabRef.current === opts.tab) {
            void loadResource(opts.key, true);
        } else {
            // Tab đang ẩn: bỏ lượt tải theo từ khoá cũ, lần mở tab sau tải lại theo từ khoá mới.
            (opts.key === 'pendingReceipts' ? receiptsGate : deliveriesGate).cancel();
            updateResourceStatus(opts.key, { stale: true });
        }
    }, [deliveriesGate, loadResource, receiptsGate, updateResourceStatus]);

    useEffect(() => {
        if (!receiptsSearchPending) return;
        const timer = setTimeout(() => {
            setReceiptsSearchPending(false);
            applyPendingSearch({
                q: receiptsSearch,
                tab: 'RECEIPTS',
                key: 'pendingReceipts',
                queryRef: receiptsQueryRef,
                setPage: setReceiptsPage,
            });
        }, CUSTOMER_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [applyPendingSearch, receiptsSearch, receiptsSearchPending]);

    useEffect(() => {
        if (!deliveriesSearchPending) return;
        const timer = setTimeout(() => {
            setDeliveriesSearchPending(false);
            applyPendingSearch({
                q: deliveriesSearch,
                tab: 'EXPORT_REQUESTS',
                key: 'pendingDeliveries',
                queryRef: deliveriesQueryRef,
                setPage: setDeliveriesPage,
            });
        }, CUSTOMER_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [applyPendingSearch, deliveriesSearch, deliveriesSearchPending]);

    const changePendingSearch = (target: 'receipts' | 'deliveries', value: string) => {
        if (target === 'receipts') {
            receiptsGate.cancel();
            setReceiptsSearchPending(true);
            setReceiptsSearch(value);
        } else {
            deliveriesGate.cancel();
            setDeliveriesSearchPending(true);
            setDeliveriesSearch(value);
        }
    };

    const flushPendingSearch = (target: 'receipts' | 'deliveries', value: string) => {
        if (target === 'receipts') {
            receiptsGate.cancel();
            setReceiptsSearch(value);
            setReceiptsSearchPending(false);
            applyPendingSearch({
                q: value,
                tab: 'RECEIPTS',
                key: 'pendingReceipts',
                queryRef: receiptsQueryRef,
                setPage: setReceiptsPage,
            });
        } else {
            deliveriesGate.cancel();
            setDeliveriesSearch(value);
            setDeliveriesSearchPending(false);
            applyPendingSearch({
                q: value,
                tab: 'EXPORT_REQUESTS',
                key: 'pendingDeliveries',
                queryRef: deliveriesQueryRef,
                setPage: setDeliveriesPage,
            });
        }
    };

    const changePendingPage = (target: 'receipts' | 'deliveries', nextPage: number, nextPageSize: number) => {
        if (target === 'receipts') {
            const page = nextPageSize !== receiptsQueryRef.current.limit ? 1 : nextPage;
            receiptsQueryRef.current = { ...receiptsQueryRef.current, page, limit: nextPageSize };
            setReceiptsPage(page);
            setReceiptsLimit(nextPageSize);
            void loadResource('pendingReceipts', true);
        } else {
            const page = nextPageSize !== deliveriesQueryRef.current.limit ? 1 : nextPage;
            deliveriesQueryRef.current = { ...deliveriesQueryRef.current, page, limit: nextPageSize };
            setDeliveriesPage(page);
            setDeliveriesLimit(nextPageSize);
            void loadResource('pendingDeliveries', true);
        }
    };

    const applyHistoryFilter = useCallback((patch: Partial<Omit<HistoryPageQuery, 'page' | 'limit'>>) => {
        historyGate.cancel();
        setHistorySearchPending(false);
        historyQueryRef.current = {
            ...historyQueryRef.current,
            q: historySearchRef.current,
            ...patch,
            page: 1,
        };
        setHistoryPage(1);
        if (activeTabRef.current === 'HISTORY') {
            void loadResource('history', true);
        } else {
            updateResourceStatus('history', { stale: true });
        }
    }, [historyGate, loadResource, updateResourceStatus]);

    useEffect(() => {
        if (!historySearchPending) return;
        const timer = setTimeout(() => {
            setHistorySearchPending(false);
            applyHistoryFilter({ q: historySearchRef.current });
        }, CUSTOMER_SEARCH_DEBOUNCE_MS);
        return () => clearTimeout(timer);
    }, [applyHistoryFilter, historySearch, historySearchPending]);

    const changeHistorySearch = (value: string) => {
        historyGate.cancel();
        historySearchRef.current = value;
        setHistorySearchPending(true);
        setHistorySearch(value);
    };

    const flushHistorySearch = (value: string) => {
        historySearchRef.current = value;
        setHistorySearch(value);
        applyHistoryFilter({ q: value });
    };

    const changeHistoryPage = (nextPage: number, nextPageSize: number) => {
        const page = nextPageSize !== historyQueryRef.current.limit ? 1 : nextPage;
        historyQueryRef.current = { ...historyQueryRef.current, page, limit: nextPageSize };
        setHistoryPage(page);
        setHistoryLimit(nextPageSize);
        void loadResource('history', true);
    };

    const ensureTabResources = useCallback((tab: string, force = false): Promise<void> => {
        const tasks: Promise<void>[] = [];
        if (isPanelTab(tab)) {
            const wasMounted = mountedPanelsRef.current[tab];
            const needsReload = force || stalePanelsRef.current[tab];
            mountedPanelsRef.current[tab] = true;
            if (wasMounted && needsReload) {
                stalePanelsRef.current[tab] = false;
                setPanelSignals(prev => ({ ...prev, [tab]: prev[tab] + 1 }));
            }
        }
        const keys = getTabRequiredResources(tab, { canViewPurchasing, canViewPlanning, isProductionEnabled });
        for (const key of keys) {
            tasks.push(loadResource(key, force));
        }
        return Promise.all(tasks).then(() => undefined);
    }, [canViewPlanning, canViewPurchasing, isProductionEnabled, loadResource]);

    const refreshAfterAction = useCallback(async (options?: {
        skipActivePanelSignal?: boolean;
        skipShared?: boolean;
        onlyCarrier?: boolean;
    }) => {
        if (options?.onlyCarrier) {
            await loadResource('shippingCarriers', true);
            return;
        }
        const currentTab = activeTabRef.current;
        if (currentTab === 'LOW_STOCK') setLowStockReload(n => n + 1);
        const activeKeys = new Set(getTabRequiredResources(currentTab, { canViewPurchasing, canViewPlanning, isProductionEnabled }));

        for (const key of ALL_RESOURCE_KEYS) {
            if (key === 'shared' || activeKeys.has(key)) continue;
            const st = resourceStatusRef.current[key];
            if (st.loaded || st.loading) {
                seqRef.current[key] += 1;
                delete inFlightRef.current[key];
                updateResourceStatus(key, { loading: false, stale: st.loaded });
            }
        }

        for (const panelKey of ALL_PANEL_KEYS) {
            if (panelKey !== currentTab && mountedPanelsRef.current[panelKey]) {
                stalePanelsRef.current[panelKey] = true;
                blockedPanelBadgeRef.current[panelKey] = true;
            }
        }

        if (isPanelTab(currentTab) && options?.skipActivePanelSignal) {
            stalePanelsRef.current[currentTab] = false;
        }

        const shouldReloadActiveTab = !isPanelTab(currentTab) || !options?.skipActivePanelSignal;
        await Promise.all([
            options?.skipShared ? Promise.resolve() : loadResource('shared', true),
            loadBadges(getBadgesToFetchForTab(currentTab)),
            shouldReloadActiveTab ? ensureTabResources(currentTab, true) : Promise.resolve(),
        ]);
    }, [canViewPlanning, canViewPurchasing, ensureTabResources, isProductionEnabled, loadBadges, loadResource, updateResourceStatus]);

    const fetchData = useCallback(() => refreshAfterAction(), [refreshAfterAction]);

    useEffect(() => {
        blockedPanelBadgeRef.current.SALES_RETURNS = false;
    }, [panelSignals.SALES_RETURNS]);

    useEffect(() => {
        blockedPanelBadgeRef.current.PURCHASE_RETURNS = false;
    }, [panelSignals.PURCHASE_RETURNS]);

    useEffect(() => {
        blockedPanelBadgeRef.current.ADJUSTMENT_REQUESTS = false;
    }, [panelSignals.ADJUSTMENT_REQUESTS]);

    const handlePanelChanged = useCallback(() => {
        refreshAfterAction({ skipActivePanelSignal: true });
    }, [refreshAfterAction]);

    const handleSalesReturnPendingCountChange = useCallback((count: number) => {
        if (blockedPanelBadgeRef.current.SALES_RETURNS) return;
        updateBadgeCount('SALES_RETURNS', count);
    }, [updateBadgeCount]);

    const handlePurchaseReturnPendingCountChange = useCallback((count: number) => {
        if (blockedPanelBadgeRef.current.PURCHASE_RETURNS) return;
        updateBadgeCount('PURCHASE_RETURNS', count);
    }, [updateBadgeCount]);

    const handleAdjustmentPendingCountChange = useCallback((count: number) => {
        if (blockedPanelBadgeRef.current.ADJUSTMENT_REQUESTS) return;
        updateBadgeCount('ADJUSTMENT_REQUESTS', count);
    }, [updateBadgeCount]);

    const handleAdjustmentBadgeRefresh = useCallback(() => {
        if (blockedPanelBadgeRef.current.ADJUSTMENT_REQUESTS) return;
        loadBadge('ADJUSTMENT_REQUESTS');
    }, [loadBadge]);

    useEffect(() => {
        loadResource('shared', true);
        loadBadges(getBadgesToFetchForTab(activeTabRef.current));
    }, [loadBadges, loadResource]);

    const prevPermsRef = useRef({ canViewPurchasing, canViewPlanning });
    useEffect(() => {
        if (prevPermsRef.current.canViewPurchasing !== canViewPurchasing) {
            prevPermsRef.current.canViewPurchasing = canViewPurchasing;
            seqRef.current.purchaseOrders += 1;
            seqRef.current.purchaseReferences += 1;
            delete inFlightRef.current.purchaseOrders;
            delete inFlightRef.current.purchaseReferences;
            setPurchaseOrders([]);
            setPurchaseReferences([]);
            setRecentPurchaseReferences([]);
            setPurchaseLookupError('');
            setPurchaseReferenceError(false);
            updateResourceStatus('purchaseOrders', createInitialResourceStatus());
            updateResourceStatus('purchaseReferences', createInitialResourceStatus());
        }
        if (prevPermsRef.current.canViewPlanning !== canViewPlanning) {
            prevPermsRef.current.canViewPlanning = canViewPlanning;
            seqRef.current.productionPlans += 1;
            delete inFlightRef.current.productionPlans;
            setProductionPlans([]);
            setPlanningLookupError('');
            updateResourceStatus('productionPlans', createInitialResourceStatus());
        }
        ensureTabResources(activeTab);
    }, [activeTab, canViewPurchasing, canViewPlanning, ensureTabResources, updateResourceStatus]);

    useEffect(() => {
        if (!isEditGiModalOpen || canViewPurchasing) return;
        const trimmed = purchaseSearch.trim();
        if (!trimmed) {
            if (recentPurchaseReferences.length > 0) {
                setPurchaseReferences(recentPurchaseReferences);
            }
            return;
        }
        let active = true;
        const timer = setTimeout(() => {
            fetchLookup(api.get, 'purchase-orders', trimmed)
                .then(rows => {
                    if (!active) return;
                    setPurchaseReferences(rows);
                    setPurchaseReferenceError(false);
                })
                .catch(() => {
                    if (!active) return;
                    setPurchaseReferences([]);
                    setPurchaseReferenceError(true);
                });
        }, 250);
        return () => {
            active = false;
            clearTimeout(timer);
        };
    }, [isEditGiModalOpen, canViewPurchasing, purchaseSearch, recentPurchaseReferences]);

    // Cài đặt duyệt điều chỉnh tồn (INVENTORY_ADJUSTMENT_REQUIRE_APPROVAL) để bắt buộc nhập lý do
    useEffect(() => {
        if (!isModalOpen) return;
        let active = true;
        api.get('/inventory/adjustment-requests/settings')
            .then(({ data }) => { if (active) setAdjustRequiresApproval(Boolean(data?.require_approval)); })
            .catch(() => { if (active) setAdjustRequiresApproval(false); });
        return () => { active = false; };
    }, [isModalOpen]);

    const openAdjustModal = (preset?: Record<string, any>) => {
        if (preset) {
            form.setFieldsValue(preset);
        } else {
            form.resetFields();
        }
        setAdjustRequestId(createPaymentRequestId('inv-adj'));
        setIsModalOpen(true);
    };

    const handleAdjust = async (values: any) => {
        if (!canCreate || !start('adjust')) return;
        const requestId = resolveStableRequestId(adjustRequestId, 'inv-adj');
        if (requestId !== adjustRequestId) {
            setAdjustRequestId(requestId);
        }
        try {
            const res = await api.post('/inventory/adjust', {
                ...values,
                client_request_id: requestId,
            });
            if (res?.data?.pending_approval) {
                message.success(`Đã tạo phiếu ${res.data.request?.code || ''} chờ duyệt. Tồn kho chỉ thay đổi sau khi được duyệt.`);
                if (activeTabRef.current === 'ADJUSTMENT_REQUESTS') {
                    setPanelSignals(prev => ({ ...prev, ADJUSTMENT_REQUESTS: prev.ADJUSTMENT_REQUESTS + 1 }));
                } else if (mountedPanelsRef.current.ADJUSTMENT_REQUESTS) {
                    stalePanelsRef.current.ADJUSTMENT_REQUESTS = true;
                    blockedPanelBadgeRef.current.ADJUSTMENT_REQUESTS = true;
                }
                loadBadge('ADJUSTMENT_REQUESTS');
            } else {
                message.success('Điều chỉnh thành công');
                await fetchData();
            }
            setAdjustRequestId('');
            setIsModalOpen(false);
            form.resetFields();
        } catch (error: any) {
            message.error(error?.response?.data?.message || 'Lỗi điều chỉnh kho');
        } finally {
            finish('adjust');
        }
    };

    const adjustItemLabel = (itemType: string, itemId: number) => {
        const list = itemType === 'PRODUCT' ? products : materials;
        const item = list.find((x: any) => x.id === itemId);
        if (!item) return `${itemType === 'PRODUCT' ? 'SP' : 'NPL'} #${itemId}`;
        return `${item.sku || item.code || ''} - ${item.name || ''}`;
    };

    const getStockQty = (type: string, id: number, whCode: string) => {
        if (type === 'PRODUCT') {
            const product = products.find(p => p.id === id);
            if (product && product.product_type === 'COMBO') {
                if (!product.combo_components || product.combo_components.length === 0) return 0;
                let minStock = Infinity;
                for (const comp of product.combo_components) {
                    const childStockRecord = stocks.find(s => s.item_type === 'PRODUCT' && Number(s.item_id) === comp.child_id && s.warehouse_code === whCode);
                    const childQty = childStockRecord ? Number(childStockRecord.quantity) : 0;
                    const possibleStock = Math.floor(childQty / (Number(comp.quantity) || 1));
                    if (possibleStock < minStock) {
                        minStock = possibleStock;
                    }
                }
                return minStock === Infinity ? 0 : minStock;
            }
        }
        
        const record = stocks.find(s => s.item_type === type && Number(s.item_id) === id && s.warehouse_code === whCode);
        return record ? Number(record.quantity) : 0;
    };

    // --- TRANSFER ---
    const openTransferModal = (record: any, actionType: 'REPORT_DEFECT' | 'RE_IMPORT' | 'LIQUIDATE') => {
        let fromWh = '', toWh = '';
        let title = '';

        if (actionType === 'REPORT_DEFECT') {
            fromWh = 'KHO_TP';
            toWh = 'KHO_LOI';
            title = `Báo lỗi SP: ${record.name} (${record.sku})`;
        } else if (actionType === 'RE_IMPORT') {
            fromWh = 'KHO_LOI';
            toWh = 'KHO_TP';
            title = `Tái nhập kho SP: ${record.name}`;
        } else if (actionType === 'LIQUIDATE') {
            fromWh = 'KHO_LOI';
            toWh = 'KHO_THANH_LY';
            title = `Thanh lý SP: ${record.name}`;
        }

        setTransferTarget({ item: record, fromWh, toWh, title });
        transferForm.setFieldsValue({ quantity: 1, note: '' });
        setTransferRequestId(createPaymentRequestId('inv-xfer'));
        setIsTransferModalOpen(true);
    };

    const handleTransfer = async () => {
        if (!canCreate || !transferTarget || !start('transfer')) return;
        try {
            const values = await transferForm.validateFields();
            const requestId = resolveStableRequestId(transferRequestId, 'inv-xfer');
            if (requestId !== transferRequestId) {
                setTransferRequestId(requestId);
            }

            await api.post('/inventory/transfer', {
                itemType: transferTarget.item.item_type,
                itemId: transferTarget.item.id,
                quantity: values.quantity,
                fromWh: transferTarget.fromWh,
                toWh: transferTarget.toWh,
                note: values.note,
                client_request_id: requestId,
            });

            message.success('Chuyển kho thành công');
            setTransferRequestId('');
            setIsTransferModalOpen(false);
            fetchData();
        } catch (e: any) {
            if (!e?.errorFields) {
                message.error(e?.response?.data?.message || 'Lỗi chuyển kho');
            }
        } finally {
            finish('transfer');
        }
    };

    // --- CONVERT BTP LOGIC ---
    const openConvertBtpModal = (record: any) => {
        setConvertBtpTarget(record);
        convertBtpForm.setFieldsValue({
            sourceSku: record.sku,
            quantity: 1,
            targetSku: undefined
        });
        setConvertBtpRequestId(createPaymentRequestId('inv-btp'));
        setIsConvertBtpModalOpen(true);
    };

    const handleConvertBtp = async () => {
        if (!canCreate || !convertBtpTarget || !start('convertBtp')) return;
        try {
            const values = await convertBtpForm.validateFields();
            const requestId = resolveStableRequestId(convertBtpRequestId, 'inv-btp');
            if (requestId !== convertBtpRequestId) {
                setConvertBtpRequestId(requestId);
            }

            await api.post('/inventory/convert-btp', {
                sourceSku: values.sourceSku,
                targetSku: values.targetSku,
                quantity: values.quantity,
                client_request_id: requestId,
            });

            message.success('Chuyển đổi BTP thành công');
            setConvertBtpRequestId('');
            setIsConvertBtpModalOpen(false);
            fetchData();
        } catch (e: any) {
            if (!e?.errorFields) {
                message.error(e.response?.data?.message || 'Lỗi chuyển đổi BTP');
            }
        } finally {
            finish('convertBtp');
        }
    };

    const openConfirmReceiptModal = (receipt: any) => {
        setSelectedReceipt(receipt);
        const initialValues: any = {
            actual_receive_date: vnCalendarDay(),
            shipping_fee: 0,
            delivery_note_url: ''
        };
        receipt.items.forEach((item: any) => {
            initialValues[`quantity_${item.id}`] = normalizeReceiptQuantity(item.quantity);
        });
        confirmReceiptForm.setFieldsValue(initialValues);
        setIsConfirmReceiptModalOpen(true);
    };

    const handleConfirmReceipt = async () => {
        if (!canCreate || !selectedReceipt || !start('receipt')) return;
        try {
            const values = await confirmReceiptForm.validateFields();
            
            const payload = {
                actual_receive_date: values.actual_receive_date ? values.actual_receive_date.format('YYYY-MM-DD') : undefined,
                shipping_fee: values.shipping_fee,
                delivery_note_url: values.delivery_note_url,
                items: selectedReceipt.items.map((item: any) => ({
                    id: item.id,
                    quantity: normalizeReceiptQuantity(item.quantity, values[`quantity_${item.id}`])
                }))
            };

            await api.post(`/inventory/goods-receipt/${selectedReceipt.id}/confirm`, payload);
            message.success('Đã nhập kho thành công');
            setIsConfirmReceiptModalOpen(false);
            fetchData();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi nhập kho');
        } finally {
            finish('receipt');
        }
    };

    const handleDeleteReceipt = async (id: number) => {
        if (!canDelete) return;
        try {
            await api.delete(`/inventory/goods-receipt/${id}`);
            message.success('Đã hủy phiếu nhập');
            fetchData();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi hủy phiếu nhập');
        }
    };

    const handleConfirmExport = async (id: number) => {
        if (!canCreate || !start(id)) return;
        try {
            // Defaulting to KHO_TP for now as per requirement, but could be selectable
            await api.post(`/inventory/deliveries/${id}/confirm`, { warehouse: 'KHO_TP' });
            message.success('Đã xác nhận xuất kho');
            await fetchData();
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi xác nhận xuất kho');
        } finally {
            finish(id);
        }
    };

    const getGiCustomerName = (gi: any) => {
        if (!gi) return '';
        // 1. Từ PFO
        const pfoId = gi.pfo_id || gi.plan_id;
        if (pfoId) {
            const pfo = productionPlans.find(p => p.id === pfoId);
            if (pfo?.sales_order?.customer?.name) return pfo.sales_order.customer.name;
            if (pfo?.sales_order?.customer_name) return pfo.sales_order.customer_name;
        }
        // 2. Từ PO
        const poId = gi.po_id;
        if (poId) {
            const po = purchaseOrders.find(p => p.id === poId);
            if (po?.pfo?.sales_order?.customer?.name) return po.pfo.sales_order.customer.name;
            if (po?.pfo?.sales_order?.customer_name) return po.pfo.sales_order.customer_name;
            if (po?.type === 'POOLED' && po.child_pos?.length > 0) {
                const names = new Set<string>();
                po.child_pos.forEach((c: any) => {
                    const n = c.pfo?.sales_order?.customer?.name || c.pfo?.sales_order?.customer_name;
                    if (n) names.add(n);
                });
                if (names.size > 0) return Array.from(names).join(', ');
            }
        }
        // 3. Trực tiếp từ relation nếu có
        if (gi.purchase_order?.pfo?.sales_order?.customer?.name) {
            return gi.purchase_order.pfo.sales_order.customer.name;
        }
        return '';
    };

    // --- HELPER LẤY THÔNG TIN QUẢN LÝ GIAO HÀNG & MA TRẬN CHO PHIẾU NHẬP KHO ---
    const getReceiptCustomerName = (receipt: any) =>
        getReceiptCustomerNameHelper(receipt, purchaseOrders);

    const getReceiptSupplierName = (receipt: any) => {
        const po = receipt.purchase_order || purchaseOrders.find(p => p.id === receipt.po_id);
        if (!po) return canViewPurchasing ? '' : recentPurchaseReferences.find(p => p.id === receipt.po_id)?.supplierName || '';
        return po.supplier?.name || po.supplier_name || (po.note?.split('NCC: ')[1] || '');
    };

    const getReceiptItemDeliveryInfo = (receipt: any, item: any, idx?: number) =>
        getReceiptItemDeliveryInfoHelper(receipt, item, idx, purchaseOrders);

    const getGiParentBlockReason = (r: any): string | null => {
        if (resourceStatus.goodsIssues.loading || resourceStatus.goodsIssues.error) {
            return resourceStatus.goodsIssues.error || 'Đang tải danh sách phiếu xuất NPL...';
        }
        const hasValidPos = resourceStatus.purchaseOrders.loaded && !resourceStatus.purchaseOrders.error && !resourceStatus.purchaseOrders.stale;
        const hasValidPlans = resourceStatus.productionPlans.loaded && !resourceStatus.productionPlans.error && !resourceStatus.productionPlans.stale;

        const freshPo = r?.purchase_order;
        const listPo = hasValidPos && r?.po_id ? purchaseOrders.find((p: any) => p.id === r.po_id) : null;
        const po = freshPo?.status ? freshPo : (listPo?.status ? listPo : (freshPo || listPo));

        const pfoId = r?.pfo_id || po?.pfo_id;
        const attachedPfo = r?.pfo?.status
            ? r.pfo
            : (freshPo?.pfo?.status ? freshPo.pfo : (listPo?.pfo?.status ? listPo.pfo : null));
        const planPfo = hasValidPlans && pfoId ? productionPlans.find((p: any) => p.id === pfoId) : null;
        const pfo = attachedPfo || (planPfo?.status ? planPfo : null);

        if (canViewPurchasing && r?.po_id && !po?.status && (!hasValidPos || resourceStatus.purchaseOrders.error)) {
            if (resourceStatus.purchaseOrders.loading) return 'Đang tải thông tin PO...';
            return resourceStatus.purchaseOrders.error || 'Chưa tải được thông tin PO để kiểm tra trạng thái';
        }
        if (canViewPlanning && pfoId && !pfo?.status && (!hasValidPlans || resourceStatus.productionPlans.error)) {
            if (resourceStatus.productionPlans.loading) return 'Đang tải thông tin Lệnh SX...';
            return resourceStatus.productionPlans.error || 'Chưa tải được thông tin Lệnh SX để kiểm tra trạng thái';
        }
        return getGoodsIssueParentBlockReason(pfo?.status, po?.status);
    };

    const openConfirmGiModal = (record: any) => {
        setSelectedGiForConfirm(record);
        setConfirmGiItems(record.items.map((i: any) => ({
            id: i.id,
            material_id: i.material_id,
            material: i.material,
            original_quantity: i.quantity,
            quantity: i.quantity,
            supplier_id: i.supplier_id || record.supplier_id || null
        })));
        setBulkSupplierId(record.supplier_id || null);
        setIsConfirmGiModalOpen(true);
    };

    const handleConfirmGiSubmit = async () => {
        if (!canCreate || !selectedGiForConfirm) return;
        const id = selectedGiForConfirm.id;
        if (!startGi(id)) return;
        try {
            const res = await api.post(`/inventory/goods-issue/${id}/confirm`, {
                supplier_id: bulkSupplierId,
                items: confirmGiItems
            });
            message.success('Đã xác nhận xuất kho!');
            if (Array.isArray(res?.data?.warnings) && res.data.warnings.length > 0) {
                res.data.warnings.forEach((w: string) => message.warning(w));
            }
            setIsConfirmGiModalOpen(false);
            await fetchData();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi xác nhận xuất kho');
        } finally {
            finishGi(id);
        }
    };

    const openEditGiModal = (record: any) => {
        setSelectedGiForEdit(record);
        setEditGiItems(record.items.map((i: any, index: number) => ({
            key: `item_${index}`,
            id: i.id,
            material_id: i.material_id,
            material: i.material,
            quantity: i.quantity,
            note: i.note,
            supplier_id: i.supplier_id || record.supplier_id || null
        })));
        editGiForm.setFieldsValue({
            pfo_id: record.pfo_id,
            po_id: record.po_id,
            supplier_id: record.supplier_id,
            note: record.note,
            vehicle: record.vehicle
        });
        setIsEditGiModalOpen(true);
    };

    const handleEditGiSubmit = async () => {
        if (!canUpdate || !selectedGiForEdit) return;
        try {
            const values = await editGiForm.validateFields();
            await api.put(`/inventory/goods-issue/${selectedGiForEdit.id}`, {
                ...values,
                items: editGiItems
            });
            message.success('Đã cập nhật Phiếu xuất kho!');
            setIsEditGiModalOpen(false);
            fetchData();
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi cập nhật Phiếu xuất kho');
        }
    };

    // --- SHIPPING CARRIER CRUD ---
    const openCarrierModal = (carrier?: any) => {
        if (carrier) {
            setEditingCarrier(carrier);
            carrierForm.setFieldsValue(carrier);
        } else {
            setEditingCarrier(null);
            carrierForm.resetFields();
        }
        setIsCarrierModalOpen(true);
    };

    const handleSaveCarrier = async () => {
        if (editingCarrier ? !canUpdate : !canCreate) return;
        try {
            const values = await carrierForm.validateFields();
            if (editingCarrier) {
                await api.put(`/inventory/shipping-carriers/${editingCarrier.id}`, values);
                message.success('Đã cập nhật đơn vị vận chuyển');
            } else {
                await api.post('/inventory/shipping-carriers', values);
                message.success('Đã thêm đơn vị vận chuyển');
            }
            setIsCarrierModalOpen(false);
            await refreshAfterAction({ onlyCarrier: true });
        } catch (e) {
            message.error('Lỗi lưu đơn vị vận chuyển');
        }
    };

    const handleDeleteCarrier = async (id: number) => {
        if (!canDelete) return;
        try {
            await api.delete(`/inventory/shipping-carriers/${id}`);
            message.success('Đã xóa đơn vị vận chuyển');
            await refreshAfterAction({ onlyCarrier: true });
        } catch (e) {
            message.error('Lỗi xóa');
        }
    };

    // --- PREPARE DATA TỔNG HỢP ---
    const masterData = useMemo(() => {
        const prodList = products.map(p => ({ ...p, item_type: 'PRODUCT', key: `P_${p.id}` }));
        const matList = materials.map(m => ({ ...m, item_type: 'MATERIAL', key: `M_${m.id}` }));
        return [...prodList, ...matList];
    }, [products, materials]);

    // --- LỌC DATA THEO SEARCH TEXT & FILTER ---
    const filteredMasterData = useMemo(() => {
        let data = masterData;

        // 1. Filter Text
        if (searchText) {
            const lower = searchText.toLowerCase();
            data = data.filter(item =>
                (item.name && item.name.toLowerCase().includes(lower)) ||
                (item.sku && item.sku.toLowerCase().includes(lower)) ||
                (item.code && item.code.toLowerCase().includes(lower))
            );
        }

        // 2. Filter Negative
        if (showNegativeOnly) {
            // Logic: Nếu đang xem All -> check total stock < 0. Nếu đang xem kho con -> check stock in that warehouse (nhưng logic kho con nằm ở getDataByWarehouse).
            // Tuy nhiên filteredMasterData là nguồn chung.
            // Giải pháp: Ở đây ta chỉ lọc những item mà CÓ ÍT NHẤT 1 kho bị âm HOẶC tổng âm?
            // Đơn giản nhất: Lọc những item có quantity_in_stock < 0 (Tổng âm).
            // User request: "tìm các sản phẩm đang bị âm số lượng". Thường là tổng âm hoặc âm kho.
            // Hãy check quantity_in_stock < 0.
            data = data.filter(item => Number(item.quantity_in_stock || 0) < 0);
        }

        return data;
    }, [masterData, searchText, showNegativeOnly]);

    // Tổng từng kho không đổi theo ô tìm kiếm; combo là tồn ảo suy ra từ thành phần nên không cộng.
    const warehouseTotals = useMemo(() => {
        const counted = new Set(masterData
            .filter(item => item.product_type !== 'COMBO')
            .map(item => `${item.item_type}_${item.id}`));
        const allowed = new Map(warehouses.map(w => [w.code, w.allowedTypes || ['PRODUCT', 'MATERIAL']]));
        const totals = new Map<string, number>();
        for (const s of stocks) {
            if (!counted.has(`${s.item_type}_${s.item_id}`) || !allowed.get(s.warehouse_code)?.includes(s.item_type)) continue;
            totals.set(s.warehouse_code, (totals.get(s.warehouse_code) ?? 0) + Number(s.quantity || 0));
        }
        return totals;
    }, [masterData, warehouses, stocks]);

    const activeWarehouses = useMemo(
        () => warehouses.filter(w => w.is_active !== false),
        [warehouses],
    );

    const visibleTabWarehouses = useMemo(() => {
        return warehouses.filter(w => {
            if (w.is_active !== false) return true;
            return stocks.some(s => s.warehouse_code === w.code && Number(s.quantity || 0) !== 0);
        });
    }, [warehouses, stocks]);

    // --- HÀM LỌC DATA THEO KHO ---
    const getDataByWarehouse = (whCode: string) => {
        const whConfig = warehouses.find(w => w.code === whCode);
        if (!whConfig) return [];
        const allowed = whConfig.allowedTypes || ['PRODUCT', 'MATERIAL'];
        let data = filteredMasterData.filter(item => allowed.includes(item.item_type));

        // Fix: Đối với Kho Lỗi, Kho Thanh Lý, Kho BTP, chỉ hiển thị những sản phẩm có tồn kho khác 0
        if (whCode === 'KHO_LOI' || whCode === 'KHO_THANH_LY' || whCode === 'KHO_BTP') {
            data = data.filter(item => getStockQty(item.item_type, item.id, whCode) !== 0);
        }

        return data;
    };

    // ...



    // Cột hiển thị linh động theo Kho
    const getStockColumns = (whCode?: string) => [
        {
            title: 'Phân loại', dataIndex: 'item_type', width: 100,
            render: (t: string) => t === 'PRODUCT' ? <Tag color="blue">Sản phẩm</Tag> : <Tag color="cyan">Nguyên liệu</Tag>
        },
        { title: 'Mã', dataIndex: 'sku', render: (t: any, r: any) => <b>{t || r.code}</b> },
        { title: 'Tên hàng', dataIndex: 'name', render: (val: string, r: any) => {
            if (whCode === 'KHO_BTP' && r.item_type === 'PRODUCT') {
                const btpStock = stocks.find(s => s.item_type === 'PRODUCT' && Number(s.item_id) === Number(r.id) && s.warehouse_code === 'KHO_BTP');
                if (btpStock && btpStock.btp_name) {
                    return <span style={{ color: '#272F72', fontWeight: 500 }}>{btpStock.btp_name}</span>;
                }
            }
            return <>{val}<CatalogInactiveTag row={r} /></>;
        } },
        { title: 'ĐVT', dataIndex: 'unit', align: 'center' as const, width: 80 },
        {
            title: whCode ? `Tồn ${warehouses.find(w => w.code === whCode)?.name || whCode}` : 'Tổng Tồn Hệ Thống',
            key: 'qty', align: 'right' as const, width: 150,
            render: (_: any, r: any) => {
                const qty = whCode
                    ? getStockQty(r.item_type, r.id, whCode)
                    : Number(r.quantity_in_stock || 0); // Nếu xem tất cả thì lấy tổng

                return <Tag color={qty > 0 ? 'green' : 'red'} style={{ fontSize: 14, fontWeight: 'bold' }}>{qty.toLocaleString()}</Tag>
            }
        },
        {
            title: '', key: 'action', align: 'center' as const, width: 180,
            render: (_: any, r: any) => canCreate && (
                <Space>
                    <Button size="small" icon={<SwapOutlined />} onClick={() => {
                        openAdjustModal({
                            itemType: r.item_type,
                            itemId: r.id,
                            type: 'IMPORT',
                            warehouse: whCode || 'KHO_TP' // Default
                        });
                    }}>Đ/C</Button>

                    {/* KHO LỖI: HIỆN NÚT XỬ LÝ */}
                    {whCode === 'KHO_LOI' && (
                        <>
                            <Button size="small" type="primary" ghost icon={<InboxOutlined />} title="Tái nhập kho tốt" onClick={() => openTransferModal(r, 'RE_IMPORT')} />
                            <Button size="small" danger icon={<ShopOutlined />} title="Thanh lý" onClick={() => openTransferModal(r, 'LIQUIDATE')} />
                        </>
                    )}

                    {/* KHO BTP: NÚT CHUYỂN ĐỔI */}
                    {whCode === 'KHO_BTP' && r.item_type === 'PRODUCT' && (
                        <Button size="small" type="primary" ghost icon={<SwapOutlined />} title="Chuyển đổi BTP" onClick={() => openConvertBtpModal(r)} />
                    )}

                    {/* KHO THƯỜNG HOẶC ALL: HIỆN NÚT BÁO LỖI (CHỈ CHO PRODUCT) */}
                    {whCode !== 'KHO_LOI' && whCode !== 'KHO_THANH_LY' && r.item_type === 'PRODUCT' && (
                        <Button size="small" type="dashed" danger icon={<AlertOutlined />} title="Báo lỗi (Chuyển sang Kho Lỗi)" onClick={() => openTransferModal(r, 'REPORT_DEFECT')} />
                    )}
                </Space>
            )
        }
    ];

    const historyColumns = [
        { title: 'Thời gian', dataIndex: 'created_at', width: 140, render: (t: any) => <span style={{ fontSize: 12 }}>{formatVnDateTime(t, '-', 'DD/MM/YY HH:mm')}</span> },
        { title: 'Kho', dataIndex: 'warehouse', width: 120, render: (w: string) => { const wh = warehouses.find(x => x.code === w); return <Tag color={wh?.color}>{wh?.name || w}</Tag> } },
        {
            title: 'GD', dataIndex: 'type', width: 105,
            render: (t: string) => {
                if (t === 'OPENING') return <Tag color="purple">Tồn đầu kỳ</Tag>;
                return t === 'IMPORT'
                    ? <span style={{ color: 'green' }}><ArrowDownOutlined /> Nhập</span>
                    : <span style={{ color: 'red' }}><ArrowUpOutlined /> Xuất</span>;
            }
        },
        { title: 'Mã Hàng', dataIndex: 'item_code', width: 120, render: (t: any) => <b>{t}</b> },
        { title: 'SL', dataIndex: 'quantity', align: 'right' as const, width: 80, render: (v: any, r: any) => <b style={{ color: r.type === 'EXPORT' ? 'red' : 'green' }}>{r.type === 'EXPORT' ? '-' : '+'}{Number(v).toLocaleString()}</b> },
        { title: 'Tồn sau', dataIndex: 'balance_after', align: 'right' as const, width: 80, render: (v: any) => Number(v).toLocaleString() },
        { title: 'Ref', dataIndex: 'reference_code', render: (t: any) => <Tag>{t}</Tag> },
        { title: 'Người Cập Nhật', dataIndex: 'updated_by', width: 130, render: (t: any) => t ? <Tag color="blue">{t}</Tag> : '-' },
        { title: 'Note', dataIndex: 'note' }
    ];

    // List item cho Select trong Modal (Chỉ hiện item đúng loại đã chọn)
    const inactiveSuffix = (row: { is_active?: boolean | null }) => (row?.is_active === false ? ' (Ngừng sử dụng)' : '');
    const itemList = useMemo(() => {
        if (itemType === 'PRODUCT') {
            return products
                .filter(p => p.product_type !== 'COMBO')
                .map(p => ({ label: `${p.sku} - ${p.name}${inactiveSuffix(p)}`, value: p.id }));
        }
        // Điều chỉnh / kiểm kê vẫn cho chọn mặt hàng ngừng dùng để đưa tồn về đúng số thực tế
        if (itemType === 'MATERIAL') return materials.map(m => ({ label: `${m.code} - ${m.name}${inactiveSuffix(m)}`, value: m.id }));
        return [];
    }, [itemType, products, materials]);

    // --- ADMIN RESET ---

    const handleSystemReset = async () => {
        if (!canDelete) return;
        if (resetCode !== 'RESET') return message.error('Mã xác nhận không đúng');
        if (!start('reset')) return;
        try {
            await api.post('/inventory/reset');
            message.success('Hệ thống kho đã được Reset về 0');
            setIsResetModalOpen(false);
            setResetCode('');
            fetchData();
        } catch (e) {
            message.error('Lỗi reset hệ thống');
        } finally {
            finish('reset');
        }
    };

    return (
        <div style={{ minWidth: 0, maxWidth: '100%' }}>
            {/* --- DASHBOARD MINI - HORIZONTAL SCROLL ON MOBILE --- */}
            <div style={{ overflowX: isMobile ? 'auto' : 'visible', marginBottom: 16 }}>
                <Row gutter={[isMobile ? 8 : 16, 8]} wrap={!isMobile} style={{ flexWrap: isMobile ? 'nowrap' : 'wrap', minWidth: isMobile ? 700 : 'auto' }}>
                    {activeWarehouses.map(wh => {
                        const totalInWh = warehouseTotals.get(wh.code) ?? 0;
                        return (
                            <Col flex={isMobile ? '140px' : 1} key={wh.code}>
                                <Card size="small" bodyStyle={{ padding: isMobile ? 8 : 12 }} style={{ borderTop: `3px solid ${wh.color || 'geekblue'}` }}>
                                    <Statistic
                                        title={<span style={{ fontSize: isMobile ? 11 : 14 }}>{wh.name.split('.')[1] || wh.name}</span>}
                                        value={totalInWh}
                                        valueStyle={{ color: wh.color || '#272F72', fontSize: isMobile ? 16 : 24 }}
                                        prefix={<AppstoreOutlined />}
                                        suffix="đv"
                                    />
                                </Card>
                            </Col>
                        )
                    })}
                </Row>
            </div>

            <Card
                style={{ minWidth: 0, maxWidth: '100%' }}
                styles={{
                    extra: { minWidth: 0, paddingBlock: 8 },
                    body: { minWidth: 0, padding: isMobile ? '8px 12px' : undefined },
                }}
                title={<span style={{ fontSize: isMobile ? 14 : 16 }}>Kho Hàng</span>}
                extra={
                    isMobile ? (
                        <Space size={4}>
                            <Input.Search
                                placeholder="Tìm..."
                                onSearch={val => setSearchText(val)}
                                onChange={e => setSearchText(e.target.value)}
                                style={{ width: 120 }}
                                allowClear
                            />
                            <Button icon={<ReloadOutlined />} onClick={fetchData} />
                        </Space>
                    ) : (
                        <Space wrap style={{ justifyContent: 'flex-end' }}>
                            <Tag color="gold" style={{ fontSize: 14, padding: '5px 10px' }}>
                                Tổng giá trị: <b>{canViewCost ? `${filteredMasterData.reduce((sum, item) => sum + inventoryStockValue(item), 0).toLocaleString()} ₫` : '—'}</b>
                            </Tag>
                            <Divider type="vertical" />
                            <Input.Search
                                placeholder="Tìm tên SP / SKU..."
                                onSearch={val => setSearchText(val)}
                                onChange={e => setSearchText(e.target.value)}
                                style={{ width: 250 }}
                                allowClear
                            />
                            <Checkbox checked={showNegativeOnly} onChange={e => setShowNegativeOnly(e.target.checked)} style={{ marginLeft: 10 }}>
                                <span style={{ color: showNegativeOnly ? 'red' : 'inherit' }}>Chỉ hiện tồn âm</span>
                            </Checkbox>
                            <Divider type="vertical" />
                            {canCreate && <DocumentScanButton
                                kind="delivery_note"
                                moduleCode="INVENTORY"
                                buttonText="Quét Phiếu Giao Hàng"
                                onSuccess={(scanRes) => {
                                    setAiScanData(scanRes);
                                    setIsAiScanModalOpen(true);
                                }}
                            />}
                            <Link to="/inventory/warehouses"><Button>Danh mục kho</Button></Link>
                            <Link to="/inventory/opening-stock"><Button>Tồn đầu kỳ</Button></Link>
                            <Link to="/inventory/stocktake"><Button>Kiểm kê kho</Button></Link>
                            {canCreate && <Button type="primary" icon={<SwapOutlined />} onClick={() => openAdjustModal()}>Điều Chỉnh Kho</Button>}
                            <Button icon={<ReloadOutlined />} onClick={fetchData}>Làm mới</Button>
                            {canDelete && <Button type="text" danger icon={<AlertOutlined />} onClick={() => setIsResetModalOpen(true)} title="Admin Reset System" />}
                        </Space>
                    )
                }
            >
                {resourceStatus.shared.error && (
                    <Alert
                        type="error"
                        showIcon
                        message={resourceStatus.shared.error}
                        action={<Button size="small" onClick={() => loadResource('shared', true)}>Thử lại</Button>}
                        style={{ marginBottom: 12 }}
                    />
                )}
                {Object.values(badgeErrors).some(Boolean) && (
                    <Alert
                        type="warning"
                        showIcon
                        message="Không tải được một số số đếm badge."
                        action={<Button size="small" onClick={() => loadBadges(getBadgesToFetchForTab(activeTab))}>Thử lại</Button>}
                        style={{ marginBottom: 12 }}
                    />
                )}
                <Tabs activeKey={activeTab} onChange={setActiveTab} type="card" size="small" style={{ minWidth: 0, maxWidth: '100%' }}>
                    {/* TAB TỔNG HỢP: HIỆN TẤT CẢ */}
                    <Tabs.TabPane tab={<span><AppstoreOutlined /> Toàn bộ hệ thống</span>} key="ALL_STOCKS">
                        <Table dataSource={filteredMasterData} columns={getStockColumns()} loading={loading} size="small" rowKey="key" scroll={{ x: 'max-content' }} pagination={{ pageSize: 10 }} />
                    </Tabs.TabPane>

                    {/* CÁC TAB KHO CON: LỌC THEO LOGIC */}
                    {visibleTabWarehouses.map(wh => (
                        <Tabs.TabPane
                            tab={
                                <span style={{ color: wh.color || undefined }}>
                                    {wh.name}
                                    {wh.is_active === false && <Tag color="default" style={{ marginLeft: 6 }}>Ngừng dùng</Tag>}
                                </span>
                            }
                            key={wh.code}
                        >
                            <Table
                                scroll={{ x: 'max-content' }}
                                dataSource={getDataByWarehouse(wh.code)} // <--- LỌC DỮ LIỆU Ở ĐÂY
                                columns={getStockColumns(wh.code)}
                                loading={loading}
                                size="small"
                                rowKey="key"
                                pagination={{ pageSize: 10 }}
                            />
                        </Tabs.TabPane>
                    ))}

                    {/* TAB HẾT VÀ SẮP HẾT (chỉ gọi API khi mở tab; mở lại thì tải lại) */}
                    <Tabs.TabPane tab={<span><AlertOutlined /> Hết và sắp hết</span>} key="LOW_STOCK" destroyInactiveTabPane>
                        <LowStockPanel reloadSignal={lowStockReload} />
                    </Tabs.TabPane>

                    {/* TAB LỊCH SỬ */}
                    <Tabs.TabPane tab={<span><HistoryOutlined /> Nhật Ký GD</span>} key="HISTORY">
                        <div style={{ marginBottom: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                            <Input.Search
                                placeholder="Tìm mã hàng, mã chứng từ..."
                                value={historySearch}
                                onChange={e => changeHistorySearch(e.target.value)}
                                onSearch={val => flushHistorySearch(val)}
                                style={{ width: isMobile ? '100%' : 260, maxWidth: '100%' }}
                                allowClear
                            />
                            <Select
                                placeholder="Loại giao dịch"
                                allowClear
                                value={historyType}
                                onChange={(val: HistoryTransactionType | undefined) => {
                                    const next = val || undefined;
                                    setHistoryType(next);
                                    applyHistoryFilter({ type: next });
                                }}
                                style={{ width: isMobile ? 'calc(50% - 4px)' : 150, minWidth: 130 }}
                            >
                                <Option value="IMPORT">Nhập kho</Option>
                                <Option value="EXPORT">Xuất kho</Option>
                                <Option value="OPENING">Tồn đầu kỳ</Option>
                            </Select>
                            <Select
                                placeholder="Tất cả kho"
                                allowClear
                                showSearch
                                optionFilterProp="children"
                                value={historyWarehouse}
                                onChange={(val: string | undefined) => {
                                    const next = val || undefined;
                                    setHistoryWarehouse(next);
                                    applyHistoryFilter({ warehouse: next });
                                }}
                                style={{ width: isMobile ? 'calc(50% - 4px)' : 180, minWidth: 140 }}
                            >
                                {warehouses.map(wh => <Option key={wh.code} value={wh.code}>{wh.name}</Option>)}
                            </Select>
                            <DatePicker
                                format="DD/MM/YYYY"
                                placeholder="Từ ngày"
                                value={historyFrom ? dayjs(historyFrom) : null}
                                disabledDate={d => Boolean(historyTo && d.format('YYYY-MM-DD') > historyTo)}
                                onChange={d => {
                                    const nextFrom = d ? d.format('YYYY-MM-DD') : undefined;
                                    const nextTo = nextFrom && historyTo && nextFrom > historyTo ? nextFrom : historyTo;
                                    setHistoryFrom(nextFrom);
                                    if (nextTo !== historyTo) setHistoryTo(nextTo);
                                    applyHistoryFilter({ from: nextFrom, to: nextTo });
                                }}
                                style={{ width: isMobile ? 'calc(50% - 4px)' : 140, minWidth: 120 }}
                                allowClear
                            />
                            <DatePicker
                                format="DD/MM/YYYY"
                                placeholder="Đến ngày"
                                value={historyTo ? dayjs(historyTo) : null}
                                disabledDate={d => Boolean(historyFrom && d.format('YYYY-MM-DD') < historyFrom)}
                                onChange={d => {
                                    const nextTo = d ? d.format('YYYY-MM-DD') : undefined;
                                    const nextFrom = nextTo && historyFrom && historyFrom > nextTo ? nextTo : historyFrom;
                                    setHistoryTo(nextTo);
                                    if (nextFrom !== historyFrom) setHistoryFrom(nextFrom);
                                    applyHistoryFilter({ from: nextFrom, to: nextTo });
                                }}
                                style={{ width: isMobile ? 'calc(50% - 4px)' : 140, minWidth: 120 }}
                                allowClear
                            />
                        </div>
                        {resourceStatus.history.error && (
                            <Alert
                                type="error"
                                showIcon
                                message={resourceStatus.history.error}
                                action={<Button size="small" onClick={() => loadResource('history', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        <Table
                            dataSource={history}
                            columns={historyColumns}
                            loading={resourceStatus.history.loading}
                            size="small"
                            rowKey="id"
                            scroll={{ x: 'max-content' }}
                            locale={{
                                emptyText: resourceStatus.history.error ? 'Chưa tải được giao dịch' : hasActiveHistoryFilter({
                                    q: historySearch,
                                    type: historyType,
                                    warehouse: historyWarehouse,
                                    from: historyFrom,
                                    to: historyTo,
                                })
                                    ? 'Không có giao dịch phù hợp bộ lọc'
                                    : 'Chưa có giao dịch nào',
                            }}
                            pagination={{
                                current: historyPage,
                                pageSize: historyLimit,
                                total: historyTotal,
                                showSizeChanger: true,
                                pageSizeOptions: ['10', '20', '50', '100'],
                                showTotal: (t) => `Tổng ${t} giao dịch`,
                                onChange: (p, ps) => changeHistoryPage(p, ps),
                            }}
                        />
                    </Tabs.TabPane>

                    {/* TAB YÊU CẦU XUẤT KHO (New) */}
                    <Tabs.TabPane tab={<span><ArrowUpOutlined /> Yêu cầu Xuất kho <Badge count={badgeCounts.EXPORT_REQUESTS ?? 0} offset={[5, 0]} /></span>} key="EXPORT_REQUESTS">
                        <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <Input.Search
                                placeholder="Tìm mã PXK, mã đơn hàng, khách hàng..."
                                value={deliveriesSearch}
                                onChange={e => changePendingSearch('deliveries', e.target.value)}
                                onSearch={val => flushPendingSearch('deliveries', val)}
                                style={{ width: 320, maxWidth: '100%' }}
                                allowClear
                            />
                        </div>
                        {resourceStatus.pendingDeliveries.error && (
                            <Alert
                                type="error"
                                showIcon
                                message={resourceStatus.pendingDeliveries.error}
                                action={<Button size="small" onClick={() => loadResource('pendingDeliveries', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={pendingDeliveries}
                            loading={resourceStatus.pendingDeliveries.loading}
                            rowKey="id"
                            size="small"
                            pagination={{
                                current: deliveriesPage,
                                pageSize: deliveriesLimit,
                                total: deliveriesTotal,
                                showSizeChanger: true,
                                pageSizeOptions: ['10', '20', '50', '100'],
                                showTotal: (t) => `Tổng ${t} phiếu`,
                                onChange: (p, ps) => changePendingPage('deliveries', p, ps),
                            }}
                            expandable={{
                                expandedRowRender: record => (
                                    <Table
                                        scroll={{ x: 'max-content' }}
                                        dataSource={record.items}
                                        size="small"
                                        pagination={false}
                                        columns={[
                                            { title: 'SKU', dataIndex: 'sku', render: (t: any) => <b>{t}</b> },
                                            { title: 'Số lượng', dataIndex: 'quantity', render: (v: number) => <b>{Number(v).toLocaleString()}</b> },
                                            {
                                                title: 'Tồn kho thực tế',
                                                render: (_: any, item: any) => {
                                                    const prod = products.find(p => p.sku === item.sku);
                                                    return <b>{prod ? Number(prod.quantity_in_stock || 0).toLocaleString() : '-'}</b>;
                                                }
                                            },
                                            {
                                                title: 'Tồn kho khả dụng',
                                                render: (_: any, item: any) => {
                                                    const prod = products.find(p => p.sku === item.sku);
                                                    if (!prod) return <b>-</b>;
                                                    const available = calculateAvailableStock({
                                                        availableStock: prod.available_stock,
                                                        totalStock: prod.quantity_in_stock,
                                                        bookingStock: prod.booking_stock,
                                                        approvedBookingStock: prod.approved_booking_stock,
                                                    });
                                                    return <b>{available.toLocaleString()}</b>;
                                                }
                                            },
                                            ...(canViewBooking ? [
                                                {
                                                    title: 'Booking',
                                                    render: (_: any, item: any) => {
                                                        const prod = products.find(p => p.sku === item.sku);
                                                        return <b>{prod && prod.booking_stock != null ? Number(prod.booking_stock).toLocaleString() : '-'}</b>;
                                                    }
                                                },
                                                {
                                                    title: 'Approve',
                                                    render: (_: any, item: any) => {
                                                        const prod = products.find(p => p.sku === item.sku);
                                                        return <b>{prod && prod.approved_booking_stock != null ? Number(prod.approved_booking_stock).toLocaleString() : '-'}</b>;
                                                    }
                                                },
                                            ] : []),
                                            { title: 'Ghi chú', dataIndex: 'note' },
                                        ]}
                                    />
                                )
                            }}
                            columns={[
                                { title: 'Mã PXK', dataIndex: 'code', render: (t: any) => <b>{t}</b> },
                                { title: 'Đơn hàng', render: (r: any) => <Tag color="blue">{r.sales_order?.order_code}</Tag> },
                                { title: 'Khách hàng', render: (r: any) => r.sales_order?.customer?.name || r.sales_order?.customer_name },
                                { title: 'Ngày giao', dataIndex: 'delivery_date', render: (t: any) => dayjs(t).format('DD/MM/YYYY') },
                                { title: 'Ghi chú', dataIndex: 'note' },
                                {
                                    title: 'Thao tác', render: (r: any) => {
                                        const deliveryListBlockReason = resourceStatus.pendingDeliveries.error
                                            || (resourceStatus.pendingDeliveries.loading ? 'Đang tải danh sách phiếu xuất...' : null);
                                        return canCreate && (
                                            <Tooltip title={deliveryListBlockReason || ''}>
                                                <Popconfirm
                                                    title={`Xác nhận đủ hàng và xuất kho phiếu ${r.code || "#" + r.id}?`}
                                                    disabled={Boolean(deliveryListBlockReason) || pending.has(r.id)}
                                                    onConfirm={() => handleConfirmExport(r.id)}
                                                >
                                                    <Button style={actionStyle}
                                                        type="primary"
                                                        danger
                                                        size="small"
                                                        icon={<CheckCircleOutlined />}
                                                        loading={pending.has(r.id)}
                                                        disabled={Boolean(deliveryListBlockReason) || pending.has(r.id)}
                                                    >
                                                        Xuất Kho
                                                    </Button>
                                                </Popconfirm>
                                            </Tooltip>
                                        );
                                    }
                                }
                            ]}
                        />
                    </Tabs.TabPane>

                    {/* TAB DANH SÁCH PHIẾU XUẤT KHO ĐÃ HOÀN THÀNH (New) */}
                    <Tabs.TabPane tab={<span><CheckCircleOutlined /> Phiếu Xuất kho</span>} key="COMPLETED_EXPORTS">
                        {resourceStatus.completedDeliveries.error && (
                            <Alert
                                type="error"
                                showIcon
                                message={resourceStatus.completedDeliveries.error}
                                action={<Button size="small" onClick={() => loadResource('completedDeliveries', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        {completedDeliveries.truncated && (
                            <Alert type="info" message="Đang hiển thị 500 phiếu gần nhất" style={{ marginBottom: 12 }} />
                        )}
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={completedDeliveries.items}
                            loading={resourceStatus.completedDeliveries.loading}
                            rowKey="id"
                            size="small"
                            expandable={{
                                expandedRowRender: record => (
                                    <Table
                                        scroll={{ x: 'max-content' }}
                                        dataSource={record.items}
                                        size="small"
                                        pagination={false}
                                        columns={[
                                            { title: 'SKU', dataIndex: 'sku', render: (t: any) => <b>{t}</b> },
                                            { title: 'Số lượng', dataIndex: 'quantity', render: (v: number) => <b>{Number(v).toLocaleString()}</b> },
                                            { title: 'Ghi chú', dataIndex: 'note' },
                                        ]}
                                    />
                                )
                            }}
                            columns={[
                                { title: 'Mã PXK', dataIndex: 'code', render: (t: any) => <b>{t}</b> },
                                { title: 'Đơn hàng', render: (r: any) => <Tag color="blue">{r.sales_order?.order_code}</Tag> },
                                { title: 'Khách hàng', render: (r: any) => r.sales_order?.customer?.name || r.sales_order?.customer_name },
                                { title: 'Ngày giao', dataIndex: 'delivery_date', render: (t: any) => dayjs(t).format('DD/MM/YYYY') },
                                { title: 'Trạng thái', dataIndex: 'status', render: () => <Tag color="green">Đã xuất kho</Tag> },
                                { title: 'Ghi chú', dataIndex: 'note' }
                            ]}
                        />
                    </Tabs.TabPane>

                    {/* TAB PHIẾU XUẤT NPL (GIA CÔNG) */}
                    <Tabs.TabPane tab={<span><AppstoreOutlined /> Xuất NPL gia công {badgeCounts.GOODS_ISSUE != null && badgeCounts.GOODS_ISSUE > 0 && <Tag color="blue" style={{ borderRadius: 10, marginLeft: 4 }}>{badgeCounts.GOODS_ISSUE}</Tag>}</span>} key="GOODS_ISSUE">
                        {getResourceErrorMessage(resourceStatus, getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing, canViewPlanning, isProductionEnabled })) && (
                            <Alert
                                type="error"
                                showIcon
                                message={getResourceErrorMessage(resourceStatus, getTabRequiredResources('GOODS_ISSUE', { canViewPurchasing, canViewPlanning, isProductionEnabled }))}
                                action={<Button size="small" onClick={() => ensureTabResources('GOODS_ISSUE', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        {goodsIssues.truncated && (
                            <Alert type="info" message="Đang hiển thị 500 phiếu: phiếu nháp trước, sau đó các phiếu cập nhật gần nhất" style={{ marginBottom: 12 }} />
                        )}
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={goodsIssues.items}
                            loading={resourceStatus.goodsIssues.loading}
                            rowKey="id"
                            size="small"
                            expandable={{
                                expandedRowRender: record => (
                                    <Table
                                        scroll={{ x: 'max-content' }}
                                        dataSource={record.items}
                                        size="small"
                                        pagination={false}
                                        columns={[
                                            { title: 'NPL', dataIndex: ['material', 'name'] },
                                            { title: 'Mã NPL', dataIndex: ['material', 'code'] },
                                            { title: 'Số lượng xuất', dataIndex: 'quantity', render: (v: number) => <b>{Number(v).toLocaleString()}</b> },
                                        ]}
                                    />
                                )
                            }}
                            columns={[
                                { title: 'Mã PXK', dataIndex: 'code', render: (t: any) => <b>{t}</b> },
                                { title: 'PO / Plan', render: (r: any) => r.po_id ? <Tag color="blue">{(!canViewPurchasing && recentPurchaseReferences.find(p => p.id === r.po_id)?.code) || `PO #${r.po_id}`}</Tag> : '-' },
                                { title: 'Nhà Gia Công', render: (r: any) => {
                                    const giListBlocked = Boolean(resourceStatus.goodsIssues.error || resourceStatus.goodsIssues.loading);
                                    if (r.status === 'DRAFT') {
                                        return (
                                            <Select 
                                                size="small" 
                                                style={{ width: 150 }} 
                                                disabled={giListBlocked}
                                                value={selectedSuppliers[r.id] || r.supplier_id} 
                                                onChange={(val) => setSelectedSuppliers(prev => ({ ...prev, [r.id]: val }))}
                                                placeholder="Chọn nhà gia công"
                                                showSearch
                                                optionFilterProp="children"
                                                allowClear
                                            >
                                                {suppliers.map(s => <Option key={s.id} value={s.id}>{s.name || s.supplier_name}</Option>)}
                                            </Select>
                                        );
                                    }
                                    return r.supplier?.name || '-';
                                } },
                                { title: 'Loại', dataIndex: 'type', render: (t: any) => t === 'OUTSOURCING' ? <Tag color="orange">Gia công</Tag> : <Tag>{t}</Tag> },
                                { title: 'Trạng thái', dataIndex: 'status', render: (t: any) => {
                                    if (t === 'DRAFT') return <Tag color="blue">Nháp</Tag>;
                                    if (t === 'CONFIRMED') return <Tag color="orange">Đã duyệt (Chờ giao)</Tag>;
                                    if (t === 'DELIVERED') return <Tag color="green">Đã nhận (NCC)</Tag>;
                                    return <Tag>{t}</Tag>;
                                }},
                                { title: 'Ngày tạo', dataIndex: 'created_at', render: (t: any) => formatVnDateTime(t, '-', 'DD/MM/YY HH:mm') },
                                { title: 'Ghi chú', dataIndex: 'note' },
                                {
                                    title: 'Thao tác', render: (r: any) => {
                                        const giListBlockReason = resourceStatus.goodsIssues.error
                                            || (resourceStatus.goodsIssues.loading ? 'Đang tải danh sách phiếu xuất NPL...' : null);
                                        const parentBlockReason = getGiParentBlockReason(r);
                                        const deleteBlockReason = giListBlockReason || getGoodsIssueDeleteBlockReason(r.status);
                                        return (
                                            <Space wrap={isMobile} size={isMobile ? 10 : 8}>
                                                {canCreate && r.status === 'DRAFT' && (
                                                    <Tooltip title={parentBlockReason || ''}>
                                                        <Button
                                                            style={actionStyle}
                                                            type="primary"
                                                            size="small"
                                                            icon={<CheckCircleOutlined />}
                                                            loading={pendingGi.has(r.id)}
                                                            disabled={Boolean(parentBlockReason) || pendingGi.has(r.id)}
                                                            onClick={() => openConfirmGiModal(r)}
                                                        >
                                                            Xác nhận xuất
                                                        </Button>
                                                    </Tooltip>
                                                )}
                                                {canUpdate && (
                                                    <Tooltip title={parentBlockReason || ''}>
                                                        <Button
                                                            style={actionStyle}
                                                            size="small"
                                                            icon={<EditOutlined />}
                                                            disabled={Boolean(parentBlockReason)}
                                                            onClick={() => openEditGiModal(r)}
                                                        >
                                                            Sửa
                                                        </Button>
                                                    </Tooltip>
                                                )}
                                                {canCreate && r.status === 'CONFIRMED' && (
                                                    parentBlockReason ? (
                                                        <Tooltip title={parentBlockReason}>
                                                            <Button style={actionStyle} size="small" icon={<CarOutlined />} disabled>Đã giao NCC</Button>
                                                        </Tooltip>
                                                    ) : (
                                                        <Popconfirm title="Đã giao đến NCC thành công?" onConfirm={async () => {
                                                            try {
                                                                await api.post(`/inventory/goods-issue/${r.id}/delivered`);
                                                                message.success('Đã xác nhận giao hàng!');
                                                                fetchData();
                                                            } catch (e: any) {
                                                                message.error(e.response?.data?.message || 'Lỗi xác nhận');
                                                            }
                                                        }}>
                                                            <Button style={{ backgroundColor: '#52c41a', color: '#fff', ...(actionStyle || {}) }} size="small" icon={<CarOutlined />}>Đã giao NCC</Button>
                                                        </Popconfirm>
                                                    )
                                                )}
                                                {(canCreate || canCreateProduction || canCreatePurchase) && canCreateMaterialReturnForIssue(r.status, r.type || 'OUTSOURCING') && (
                                                    <Tooltip title={giListBlockReason || ''}>
                                                        <Button
                                                            size="small"
                                                            icon={<RollbackOutlined />}
                                                            disabled={Boolean(giListBlockReason)}
                                                            style={{ color: '#722ed1', borderColor: '#722ed1', ...(actionStyle || {}) }}
                                                            onClick={() => setReturnIssueId(r.id)}
                                                        >
                                                            Hoàn NPL
                                                        </Button>
                                                    </Tooltip>
                                                )}
                                                {canDelete && (
                                                    deleteBlockReason ? (
                                                        <Tooltip title={deleteBlockReason}>
                                                            <Button style={actionStyle} size="small" danger icon={<DeleteOutlined />} disabled>Xóa</Button>
                                                        </Tooltip>
                                                    ) : (
                                                        <Popconfirm
                                                            title="Xóa phiếu xuất kho này? (Nếu phiếu bị trùng hoặc không dùng)"
                                                            okText="Xóa"
                                                            cancelText="Hủy"
                                                            okButtonProps={{ danger: true }}
                                                            onConfirm={async () => {
                                                                try {
                                                                    await api.delete(`/inventory/goods-issue/${r.id}`);
                                                                    message.success('Đã xóa phiếu xuất kho thành công');
                                                                    fetchData();
                                                                } catch (e: any) {
                                                                    message.error(e.response?.data?.message || 'Lỗi xóa phiếu xuất kho');
                                                                }
                                                            }}
                                                        >
                                                            <Button style={actionStyle} size="small" danger icon={<DeleteOutlined />}>Xóa</Button>
                                                        </Popconfirm>
                                                    )
                                                )}
                                            </Space>
                                        );
                                    }
                                }
                            ]}
                        />
                    </Tabs.TabPane>

                    {/* TAB PHIẾU NHẬP KHO CHỜ DUYỆT */}
                    <Tabs.TabPane tab={<span><InboxOutlined /> Nhập chờ duyệt <Badge count={badgeCounts.RECEIPTS ?? 0} offset={[5, 0]} /></span>} key="RECEIPTS">
                        <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <Input.Search
                                placeholder="Tìm mã phiếu, mã PO, mã đơn, khách hàng, NCC..."
                                value={receiptsSearch}
                                onChange={e => changePendingSearch('receipts', e.target.value)}
                                onSearch={val => flushPendingSearch('receipts', val)}
                                style={{ width: 360, maxWidth: '100%' }}
                                allowClear
                            />
                        </div>
                        {getResourceErrorMessage(resourceStatus, getTabRequiredResources('RECEIPTS', { canViewPurchasing, canViewPlanning, isProductionEnabled })) && (
                            <Alert
                                type="error"
                                showIcon
                                message={getResourceErrorMessage(resourceStatus, getTabRequiredResources('RECEIPTS', { canViewPurchasing, canViewPlanning, isProductionEnabled }))}
                                action={<Button size="small" onClick={() => ensureTabResources('RECEIPTS', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={pendingReceipts}
                            loading={resourceStatus.pendingReceipts.loading}
                            rowKey="id"
                            size="small"
                            pagination={{
                                current: receiptsPage,
                                pageSize: receiptsLimit,
                                total: receiptsTotal,
                                showSizeChanger: true,
                                pageSizeOptions: ['10', '20', '50', '100'],
                                showTotal: (t) => `Tổng ${t} phiếu`,
                                onChange: (p, ps) => changePendingPage('receipts', p, ps),
                            }}
                            expandable={{
                                defaultExpandAllRows: true,
                                expandedRowRender: record => (
                                    <div style={{ margin: '6px 0', background: '#fafafa', padding: '10px 14px', borderRadius: 6, border: '1px solid #e8e8e8' }}>
                                        <div style={{ marginBottom: 8, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ fontWeight: 600, color: '#272F72', fontSize: 13 }}>
                                                Chi tiết hàng hóa & Quản lý giao hàng theo PO (Ma trận Cây / Cuộn / Kiện):
                                            </span>
                                        </div>
                                        <Table
                                            dataSource={record.items}
                                            rowKey="id"
                                            size="small"
                                            pagination={false}
                                            scroll={{ x: 1100 }}
                                            columns={[
                                                { 
                                                    title: 'Mã PO Form', 
                                                    width: 80, 
                                                    align: 'center', 
                                                    render: (_: any, item: any, idx: number) => {
                                                        const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                        return <b>{info.poFormCode}</b>;
                                                    } 
                                                },
                                                { 
                                                    title: 'Tên NPL / Sản phẩm', 
                                                    width: 220,
                                                    render: (_: any, item: any) => {
                                                        const name = item.material?.name || item.product?.name || item.material?.code || item.product?.sku || '-';
                                                        const unit = item.material?.unit || item.product?.unit || '';
                                                        return (
                                                            <div>
                                                                <span style={{ fontWeight: 600 }}>{name}</span>
                                                                {unit && <Tag color="default" style={{ marginLeft: 6, fontSize: 11 }}>{unit}</Tag>}
                                                            </div>
                                                        );
                                                    } 
                                                },
                                                { 
                                                    title: 'Mã NPL / SKU', 
                                                    width: 140,
                                                    render: (_: any, item: any) => item.material?.code || item.product?.sku || item.product?.code || '-' 
                                                },
                                                { 
                                                    title: 'Tổng SL ĐM', 
                                                    width: 90, 
                                                    align: 'right', 
                                                    render: (_: any, item: any, idx: number) => {
                                                        const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                        return <b>{info.normQty > 0 ? info.normQty.toLocaleString() : '-'}</b>;
                                                    } 
                                                },
                                                { 
                                                    title: 'Tổng SL đặt', 
                                                    width: 90, 
                                                    align: 'right', 
                                                    render: (_: any, item: any, idx: number) => {
                                                        const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                        return <b style={{ color: '#272F72' }}>{info.orderQty > 0 ? info.orderQty.toLocaleString() : '-'}</b>;
                                                    } 
                                                },
                                                { 
                                                    title: 'Tổng SL giao', 
                                                    width: 90, 
                                                    align: 'right', 
                                                    render: (_: any, item: any, idx: number) => {
                                                        const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                        return <b style={{ color: '#52c41a', fontSize: 13 }}>{info.deliveryQty.toLocaleString()}</b>;
                                                    } 
                                                },
                                                {
                                                    title: 'N1',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.n1.order !== null && info.matrix.n1.order !== undefined && info.matrix.n1.order !== '' ? info.matrix.n1.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.n1.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'N2',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.n2.order !== null && info.matrix.n2.order !== undefined && info.matrix.n2.order !== '' ? info.matrix.n2.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.n2.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'C1',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.c1.order !== null && info.matrix.c1.order !== undefined && info.matrix.c1.order !== '' ? info.matrix.c1.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.c1.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'C2',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.c2.order !== null && info.matrix.c2.order !== undefined && info.matrix.c2.order !== '' ? info.matrix.c2.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.c2.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'G1',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.g1.order !== null && info.matrix.g1.order !== undefined && info.matrix.g1.order !== '' ? info.matrix.g1.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.g1.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'G2',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.g2.order !== null && info.matrix.g2.order !== undefined && info.matrix.g2.order !== '' ? info.matrix.g2.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.g2.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'Kiện lẻ',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.odd.order !== null && info.matrix.odd.order !== undefined && info.matrix.odd.order !== '' ? info.matrix.odd.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.odd.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                },
                                                {
                                                    title: 'Kiện viền',
                                                    children: [
                                                        { 
                                                            title: 'Đặt', 
                                                            width: 50, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                return info.matrix.border.order !== null && info.matrix.border.order !== undefined && info.matrix.border.order !== '' ? info.matrix.border.order : '-';
                                                            } 
                                                        },
                                                        { 
                                                            title: 'Giao', 
                                                            width: 55, 
                                                            align: 'center', 
                                                            render: (_: any, item: any, idx: number) => {
                                                                const info = getReceiptItemDeliveryInfo(record, item, idx);
                                                                const val = info.matrix.border.delivery;
                                                                return val !== null && val !== undefined && val !== '' ? <b style={{ color: '#52c41a' }}>{val}</b> : <span style={{ color: '#bfbfbf' }}>0</span>;
                                                            } 
                                                        }
                                                    ]
                                                }
                                            ]}
                                        />
                                    </div>
                                )
                            }}
                            columns={[
                                { 
                                    title: 'Mã Phiếu', 
                                    dataIndex: 'code', 
                                    width: 170,
                                    render: (t: any) => <b style={{ color: '#272F72' }}>{t}</b> 
                                },
                                { 
                                    title: 'PO Liên Quan & Đối Tác', 
                                    width: 280,
                                    render: (r: any) => {
                                        const custName = getReceiptCustomerName(r);
                                        const suppName = getReceiptSupplierName(r);
                                        const poCode = r.purchase_order?.po_code || (!canViewPurchasing && recentPurchaseReferences.find(p => p.id === r.po_id)?.code) || (r.po_id ? `PO #${r.po_id}` : '-');
                                        return (
                                            <div>
                                                <div>
                                                    <Tag color="blue" style={{ fontWeight: 600 }}>{poCode}</Tag>
                                                    {suppName && <span style={{ color: '#555', fontSize: 12 }}>{suppName}</span>}
                                                </div>
                                                {custName && (
                                                    <div style={{ marginTop: 2, fontSize: 12, color: '#722ed1' }}>
                                                        KH: <b>{custName}</b>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    }
                                },
                                {
                                    title: 'Tổng SL Đặt (PO)',
                                    width: 130,
                                    align: 'right',
                                    render: (r: any) => {
                                        const totalOrder = (r.items || []).reduce((acc: number, item: any, idx: number) => {
                                            const info = getReceiptItemDeliveryInfo(r, item, idx);
                                            return acc + Number(info.orderQty || 0);
                                        }, 0);
                                        return <b style={{ color: '#272F72' }}>{totalOrder > 0 ? totalOrder.toLocaleString() : '-'}</b>;
                                    }
                                },
                                {
                                    title: 'Tổng SL Giao (PNK)',
                                    width: 140,
                                    align: 'right',
                                    render: (r: any) => {
                                        const totalDelivery = (r.items || []).reduce((acc: number, item: any) => acc + Number(item.quantity || 0), 0);
                                        return <b style={{ color: '#52c41a', fontSize: 13 }}>{totalDelivery.toLocaleString()}</b>;
                                    }
                                },
                                { 
                                    title: 'Ngày tạo', 
                                    dataIndex: 'created_at', 
                                    width: 130,
                                    render: (t: any) => formatVnDateTime(t, '-', 'DD/MM/YY HH:mm') 
                                },
                                { 
                                    title: 'Ghi chú', 
                                    dataIndex: 'note',
                                    render: (t: string) => t || '-'
                                },
                                {
                                    title: 'Thao tác', 
                                    width: 170,
                                    render: (r: any) => {
                                        const receiptListBlockReason = resourceStatus.pendingReceipts.error
                                            || (resourceStatus.pendingReceipts.loading ? 'Đang tải danh sách phiếu nhập...' : null);
                                        const hasValidPos = resourceStatus.purchaseOrders.loaded && !resourceStatus.purchaseOrders.error && !resourceStatus.purchaseOrders.stale;
                                        const po = r.purchase_order || (hasValidPos ? purchaseOrders.find((p: any) => p.id === r.po_id) : null);
                                        const poBusy = canViewPurchasing && Boolean(r.po_id) && !r.purchase_order && (resourceStatus.purchaseOrders.loading || Boolean(resourceStatus.purchaseOrders.error));
                                        const confirmBlockReason = receiptListBlockReason
                                            || (poBusy
                                                ? (resourceStatus.purchaseOrders.error || 'Đang tải thông tin PO...')
                                                : getGoodsReceiptConfirmBlockReason(po?.status));
                                        return (
                                            <Space wrap={isMobile} size={isMobile ? 10 : 8}>
                                                {canCreate && (
                                                    <Tooltip title={confirmBlockReason || ''}>
                                                        <Button style={actionStyle}
                                                            type="primary"
                                                            size="small"
                                                            icon={<CheckCircleOutlined />}
                                                            disabled={Boolean(confirmBlockReason) || confirmingReceipt}
                                                            loading={confirmingReceipt && selectedReceipt?.id === r.id}
                                                            onClick={() => openConfirmReceiptModal(r)}
                                                        >
                                                            Nhập Kho
                                                        </Button>
                                                    </Tooltip>
                                                )}
                                                {canDelete && (
                                                    <Tooltip title={receiptListBlockReason || ''}>
                                                        <Popconfirm title="Bạn có chắc chắn muốn xóa phiếu nhập này?" disabled={Boolean(receiptListBlockReason)} onConfirm={() => handleDeleteReceipt(r.id)}>
                                                            <Button style={actionStyle} danger size="small" icon={<DeleteOutlined />} disabled={Boolean(receiptListBlockReason)}>Xóa</Button>
                                                        </Popconfirm>
                                                    </Tooltip>
                                                )}
                                                <OriginalDocumentLink resultType="goods_receipt" resultId={r.id} />
                                            </Space>
                                        );
                                    }
                                }
                            ]}
                        />
                    </Tabs.TabPane>

                    {/* TAB NHẬP LẠI HÀNG KHÁCH TRẢ */}
                    <Tabs.TabPane tab={<span><RollbackOutlined /> Hàng Khách Trả <Badge count={badgeCounts.SALES_RETURNS ?? 0} offset={[5, 0]} /></span>} key="SALES_RETURNS">
                        <InventorySalesReturnsTab
                            refreshSignal={panelSignals.SALES_RETURNS}
                            onSuccess={handlePanelChanged}
                            onPendingCountChange={handleSalesReturnPendingCountChange}
                        />
                    </Tabs.TabPane>

                    {/* TAB TRẢ HÀNG NCC / NHẬP HOÀN NPL */}
                    <Tabs.TabPane tab={<span><RollbackOutlined /> Trả hàng NCC / Hoàn NPL <Badge count={badgeCounts.PURCHASE_RETURNS ?? 0} offset={[5, 0]} /></span>} key="PURCHASE_RETURNS">
                        <PurchaseReturnListPanel
                            mode="INVENTORY"
                            refreshTrigger={panelSignals.PURCHASE_RETURNS}
                            onChanged={handlePanelChanged}
                            onPendingCountChange={handlePurchaseReturnPendingCountChange}
                        />
                    </Tabs.TabPane>

                    {/* TAB PHIẾU ĐIỀU CHỈNH TỒN CHỜ DUYỆT */}
                    <Tabs.TabPane tab={<span><AuditOutlined /> Điều chỉnh chờ duyệt <Badge count={badgeCounts.ADJUSTMENT_REQUESTS ?? 0} offset={[5, 0]} /></span>} key="ADJUSTMENT_REQUESTS">
                        <InventoryAdjustmentRequestsPanel
                            canUpdate={canApproveAdjustment}
                            itemLabel={adjustItemLabel}
                            refreshKey={panelSignals.ADJUSTMENT_REQUESTS}
                            onChanged={handlePanelChanged}
                            onPendingCountChange={handleAdjustmentPendingCountChange}
                            onBadgeRefresh={handleAdjustmentBadgeRefresh}
                        />
                    </Tabs.TabPane>

                    {/* TAB ĐƠN VỊ VẬN CHUYỂN */}
                    <Tabs.TabPane tab={<span><CarOutlined /> Đơn vị vận chuyển</span>} key="CARRIERS">
                        {resourceStatus.shippingCarriers.error && (
                            <Alert
                                type="error"
                                showIcon
                                message={resourceStatus.shippingCarriers.error}
                                action={<Button size="small" onClick={() => loadResource('shippingCarriers', true)}>Thử lại</Button>}
                                style={{ marginBottom: 12 }}
                            />
                        )}
                        <div style={{ marginBottom: 10 }}>
                            {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => openCarrierModal()}>Thêm ĐVVC</Button>}
                        </div>
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={shippingCarriers}
                            loading={resourceStatus.shippingCarriers.loading}
                            rowKey="id"
                            size="small"
                            columns={[
                                { title: 'Mã', dataIndex: 'code', width: 100, render: (t: any) => <b>{t}</b> },
                                { title: 'Tên đơn vị', dataIndex: 'name' },
                                { title: 'SĐT', dataIndex: 'phone', width: 120 },
                                { title: 'Website', dataIndex: 'website', render: (t: any) => t ? <a href={t} target="_blank" rel="noreferrer">{t}</a> : '-' },
                                { title: 'Trạng thái', dataIndex: 'is_active', width: 100, render: (v: boolean) => v ? <Tag color="green">Hoạt động</Tag> : <Tag color="red">Đã tắt</Tag> },
                                {
                                    title: '', width: 100, render: (_: any, r: any) => (
                                        <Space>
                                            {canUpdate && <Button size="small" icon={<EditOutlined />} onClick={() => openCarrierModal(r)} />}
                                            {canDelete && <Popconfirm title="Xóa đơn vị này?" onConfirm={() => handleDeleteCarrier(r.id)}>
                                                <Button size="small" danger icon={<DeleteOutlined />} />
                                            </Popconfirm>}
                                        </Space>
                                    )
                                }
                            ]}
                        />
                    </Tabs.TabPane>
                </Tabs>
            </Card>

            {/* MODAL ĐIỀU CHỈNH */}
            <Modal
                title="Phiếu Điều Chỉnh Kho"
                open={isModalOpen && canCreate}
                onCancel={() => { if (!adjustingStock) setIsModalOpen(false); }}
                onOk={() => form.submit()}
                confirmLoading={adjustingStock}
                cancelButtonProps={{ disabled: adjustingStock }}
                okText="Xác nhận"
            >
                <Form form={form} layout="vertical" onFinish={handleAdjust} initialValues={{ type: 'IMPORT', itemType: 'PRODUCT', warehouse: 'KHO_TP', quantity: 1 }}>

                    <Form.Item name="warehouse" label="Chọn Kho tác động" rules={[{ required: true }]}>
                        <Select showSearch optionFilterProp="children">
                            {activeWarehouses.map(w => <Option key={w.code} value={w.code}>{w.code} - {w.name}</Option>)}
                        </Select>
                    </Form.Item>

                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="type" label="Hành động">
                                <Radio.Group buttonStyle="solid">
                                    <Radio.Button value="IMPORT">NHẬP (+)</Radio.Button>
                                    <Radio.Button value="EXPORT">XUẤT (-)</Radio.Button>
                                </Radio.Group>
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="itemType" label="Loại hàng">
                                <Select><Option value="PRODUCT">Sản phẩm</Option><Option value="MATERIAL">Nguyên liệu</Option></Select>
                            </Form.Item>
                        </Col>
                    </Row>

                    <Form.Item name="itemId" label="Mã hàng" rules={[{ required: true }]}>
                        <Select showSearch optionFilterProp="label" options={itemList} placeholder="Tìm kiếm..."
                            notFoundContent={
                                <EmptyOptionsHint loading={resourceStatus.shared.loading} error={resourceStatus.shared.error}
                                    hasOptions={itemList.length > 0}
                                    label={itemType === 'MATERIAL' ? 'nguyên vật liệu' : 'sản phẩm'}
                                    to={itemType === 'MATERIAL' ? '/materials' : '/products'} />
                            }
                        />
                    </Form.Item>

                    <Row gutter={16}>
                        <Col span={12}><Form.Item name="quantity" label="Số lượng" rules={[{ required: true }]}><InputNumber style={{ width: '100%' }} min={0} /></Form.Item></Col>
                        <Col span={12}><Form.Item name="ref" label="Mã tham chiếu"><Input placeholder="VD: KK-01" /></Form.Item></Col>
                    </Row>
                    <Form.Item
                        name="reason"
                        label="Lý do điều chỉnh"
                        rules={adjustRequiresApproval ? [{ required: true, whitespace: true, message: 'Bắt buộc nhập lý do khi điều chỉnh tồn cần duyệt' }] : []}
                        extra={adjustRequiresApproval ? 'Điều chỉnh tồn đang cần duyệt: phiếu sẽ chờ người có quyền cập nhật kho duyệt.' : undefined}
                    >
                        <Input.TextArea rows={2} maxLength={1000} placeholder="VD: Hàng hỏng do ẩm, chênh lệch kiểm đếm..." />
                    </Form.Item>
                    <Form.Item name="note" label="Ghi chú"><Input.TextArea rows={2} /></Form.Item>
                </Form>
            </Modal>

            {/* MODAL RESET ADMIN */}
            <Modal
                title={<span style={{ color: 'red' }}><AlertOutlined /> DANGER ZONE: Reset Inventory</span>}
                open={isResetModalOpen && canDelete}
                onCancel={() => { if (!resettingStock) setIsResetModalOpen(false); }}
                onOk={handleSystemReset}
                confirmLoading={resettingStock}
                okText="Xác nhận XÓA HẾT"
                okButtonProps={{ danger: true }}
            >
                <div style={{ background: '#fff1f0', padding: 15, borderRadius: 8, border: '1px solid #ffccc7', marginBottom: 15 }}>
                    <p><b>Cảnh báo:</b> Hành động này sẽ:</p>
                    <ul>
                        <li>Xóa toàn bộ lịch sử giao dịch kho (History).</li>
                        <li>Xóa sạch số lượng tồn kho chi tiết trong các kho (Stocks).</li>
                        <li>Đưa số lượng tồn của TẤT CẢ Sản phẩm và Nguyên liệu về 0.</li>
                    </ul>
                    <p style={{ color: 'red', fontWeight: 'bold' }}>Dữ liệu không thể khôi phục!</p>
                </div>
                <Form layout="vertical">
                    <Form.Item label="Nhập chữ 'RESET' để xác nhận">
                        <Input value={resetCode} onChange={e => setResetCode(e.target.value)} placeholder="RESET" />
                    </Form.Item>
                </Form>
            </Modal>

            {/* MODAL CHUYỂN KHO (TRANSFER) */}
            <Modal
                title={transferTarget?.title}
                open={isTransferModalOpen && canCreate}
                onCancel={() => { if (!transferringStock) setIsTransferModalOpen(false); }}
                onOk={handleTransfer}
                confirmLoading={transferringStock}
                cancelButtonProps={{ disabled: transferringStock }}
                okText="Xác nhận Chuyển"
            >
                <Form form={transferForm} layout="vertical">
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item label="Từ Kho">
                                <Input value={warehouses.find(w => w.code === transferTarget?.fromWh)?.name || transferTarget?.fromWh} disabled style={{ color: 'red', fontWeight: 'bold' }} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item label="Đến Kho">
                                <Input value={warehouses.find(w => w.code === transferTarget?.toWh)?.name || transferTarget?.toWh} disabled style={{ color: 'green', fontWeight: 'bold' }} />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="quantity" label="Số lượng chuyển" rules={[{ required: true }]}>
                                <InputNumber style={{ width: '100%' }} min={1} />
                            </Form.Item>
                        </Col>
                    </Row>

                    <Form.Item name="note" label="Ghi chú / Lý do">
                        <Input.TextArea rows={2} placeholder="VD: Hàng bị móp méo / Đã sửa xong..." />
                    </Form.Item>
                </Form>
            </Modal>

            {/* MODAL CHUYỂN ĐỔI BTP */}
            <Modal
                title={`Chuyển đổi BTP: ${convertBtpTarget?.name || ''}`}
                open={isConvertBtpModalOpen && canCreate}
                onCancel={() => { if (!convertingBtp) setIsConvertBtpModalOpen(false); }}
                onOk={handleConvertBtp}
                confirmLoading={convertingBtp}
                cancelButtonProps={{ disabled: convertingBtp }}
                okText="Xác nhận Chuyển đổi"
            >
                <div style={{ background: '#e6f7ff', padding: 12, borderRadius: 8, marginBottom: 16 }}>
                    <InfoCircleOutlined style={{ color: '#272F72', marginRight: 8 }} />
                    Tính năng này cho phép chuyển đổi tồn kho BTP của biến thể này sang biến thể khác <b>cùng sản phẩm cha</b>.
                </div>
                <Form form={convertBtpForm} layout="vertical">
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="sourceSku" label="Mã BTP Nguồn (Bị trừ)" rules={[{ required: true }]}>
                                <Input disabled style={{ fontWeight: 'bold', color: 'red' }} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="quantity" label="Số lượng chuyển" rules={[{ required: true, message: 'Nhập số lượng' }]}>
                                <InputNumber style={{ width: '100%' }} min={1} max={convertBtpTarget ? getStockQty('PRODUCT', convertBtpTarget.id, 'KHO_BTP') : undefined} />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="targetSku" label="Chọn Mã BTP Đích (Được cộng)" rules={[{ required: true, message: 'Chọn mã đích' }]}>
                        <Select
                            showSearch
                            optionFilterProp="children"
                            placeholder="Chọn biến thể đích..."
                        >
                            {products
                                .filter(p => p.name === convertBtpTarget?.name && p.sku !== convertBtpTarget?.sku)
                                .map(p => (
                                    <Option key={p.sku} value={p.sku}>{p.sku} - {p.name}</Option>
                                ))
                            }
                        </Select>
                    </Form.Item>
                </Form>
            </Modal>

            {/* MODAL ĐƠN VỊ VẬN CHUYỂN */}
            <Modal
                title={editingCarrier ? 'Cập nhật ĐVVC' : 'Thêm Đơn vị vận chuyển'}
                open={isCarrierModalOpen && (editingCarrier ? canUpdate : canCreate)}
                onCancel={() => setIsCarrierModalOpen(false)}
                onOk={handleSaveCarrier}
                okText="Lưu"
            >
                <Form form={carrierForm} layout="vertical" initialValues={{ is_active: true }}>
                    <Row gutter={16}>
                        <Col span={8}>
                            <Form.Item name="code" label="Mã" rules={[{ required: true }]}>
                                <Input placeholder="VD: GHTK" />
                            </Form.Item>
                        </Col>
                        <Col span={16}>
                            <Form.Item name="name" label="Tên đơn vị" rules={[{ required: true }]}>
                                <Input placeholder="VD: Giao Hàng Tiết Kiệm" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="phone" label="Số điện thoại">
                                <Input placeholder="Hotline" />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="website" label="Website">
                                <Input placeholder="https://..." />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="tracking_url" label="URL tra cứu vận đơn">
                        <Input placeholder="VD: https://ghtk.vn/tracking?code={code}" />
                    </Form.Item>
                    <Form.Item name="is_active" valuePropName="checked">
                        <Checkbox>Đang hoạt động</Checkbox>
                    </Form.Item>
                </Form>
            </Modal>

            {/* MODAL XÁC NHẬN NHẬP KHO */}
            <Modal
                title={`Xác nhận nhận hàng & Nhập kho ${selectedReceipt?.code || (selectedReceipt ? "#" + selectedReceipt.id : "")}`}
                open={isConfirmReceiptModalOpen && canCreate}
                onCancel={() => { if (!confirmingReceipt) setIsConfirmReceiptModalOpen(false); }}
                onOk={handleConfirmReceipt}
                confirmLoading={confirmingReceipt}
                okText="Xác nhận Nhập Kho"
                width={receiptModalWidth}
            >
                <Form form={confirmReceiptForm} layout="vertical">
                    <Row gutter={16}>
                        <Col span={12}>
                            <Form.Item name="actual_receive_date" label="Ngày nhận hàng thực tế" rules={[{ required: true }]}>
                                <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="shipping_fee" label="Phí vận chuyển (VND)">
                                <InputNumber<number | string>
                                    style={{ width: '100%' }}
                                    formatter={value => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                    parser={value => (value ?? '').replace(/\$\s?|,/g, '')}
                                    min={0}
                                />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Form.Item name="delivery_note_url" label="Link / URL Phiếu giao hàng (Hoặc ghi chú file)">
                        <Input placeholder="Nhập đường dẫn lưu trữ file hoặc ghi chú..." />
                    </Form.Item>

                    <Divider orientation="left">Chi tiết hàng hóa thực nhận</Divider>
                    {selectedReceipt && (
                        <Table
                            scroll={{ x: 'max-content' }}
                            dataSource={selectedReceipt.items}
                            rowKey="id"
                            size="small"
                            pagination={false}
                            columns={[
                                { 
                                    title: 'Vật tư / SP', 
                                    render: (r: any) => {
                                        const name = r.material?.name || r.product?.name || '-';
                                        const unit = r.material?.unit || r.product?.unit || '';
                                        return (
                                            <div>
                                                <b>{name}</b>
                                                {unit && <Tag style={{ marginLeft: 6, fontSize: 11 }}>{unit}</Tag>}
                                            </div>
                                        );
                                    } 
                                },
                                { title: 'Mã', render: (r: any) => r.material?.code || r.product?.sku || r.product?.code || '-' },
                                {
                                    title: 'Tổng SL Đặt',
                                    align: 'right',
                                    render: (_: any, r: any, idx: number) => {
                                        const info = getReceiptItemDeliveryInfo(selectedReceipt, r, idx);
                                        return <b style={{ color: '#272F72' }}>{info.orderQty > 0 ? info.orderQty.toLocaleString() : '-'}</b>;
                                    }
                                },
                                { 
                                    title: 'SL Giao (PNK)', 
                                    dataIndex: 'quantity', 
                                    align: 'right', 
                                    render: (v: number) => <b style={{ color: '#52c41a' }}>{Number(v).toLocaleString()}</b> 
                                },
                                {
                                    title: 'Ma trận Giao hàng',
                                    render: (_: any, r: any, idx: number) => {
                                        const info = getReceiptItemDeliveryInfo(selectedReceipt, r, idx);
                                        const m = info.matrix;
                                        const parts: string[] = [];
                                        if (m.n1.delivery) parts.push(`N1: ${m.n1.delivery}`);
                                        if (m.n2.delivery) parts.push(`N2: ${m.n2.delivery}`);
                                        if (m.c1.delivery) parts.push(`C1: ${m.c1.delivery}`);
                                        if (m.c2.delivery) parts.push(`C2: ${m.c2.delivery}`);
                                        if (m.g1.delivery) parts.push(`G1: ${m.g1.delivery}`);
                                        if (m.g2.delivery) parts.push(`G2: ${m.g2.delivery}`);
                                        if (m.odd.delivery) parts.push(`Kiện lẻ: ${m.odd.delivery}`);
                                        if (m.border.delivery) parts.push(`Kiện viền: ${m.border.delivery}`);
                                        if (parts.length === 0) return <span style={{ color: '#bfbfbf' }}>-</span>;
                                        return <Tag color="green">{parts.join(', ')}</Tag>;
                                    }
                                },
                                {
                                    title: 'SỐ LƯỢNG THỰC NHẬN',
                                    align: 'center',
                                    render: (r: any) => (
                                        <Form.Item
                                            name={`quantity_${r.id}`}
                                            noStyle
                                            rules={[{ required: true, message: 'Nhập số lượng' }]}
                                        >
                                            <InputNumber min={0} style={{ width: 110, fontWeight: 600 }} />
                                        </Form.Item>
                                    )
                                }
                            ]}
                        />
                    )}
                </Form>
            </Modal>

            {/* MODAL XÁC NHẬN XUẤT NPL */}
            <Modal
                title={
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingRight: 32 }}>
                        <span>Xác nhận xuất kho NPL - {selectedGiForConfirm?.code || ''}</span>
                        {getGiCustomerName(selectedGiForConfirm) && (
                            <span style={{ fontSize: 14, fontWeight: 'normal', color: '#666' }}>
                                KH: <b style={{ color: '#272F72' }}>{getGiCustomerName(selectedGiForConfirm)}</b>
                            </span>
                        )}
                    </div>
                }
                open={isConfirmGiModalOpen && canCreate}
                onCancel={() => { if (!confirmingGi) setIsConfirmGiModalOpen(false); }}
                onOk={handleConfirmGiSubmit}
                confirmLoading={confirmingGi}
                width={detailModalWidth}
                okText="Xác nhận"
                cancelText="Hủy"
            >
                <div style={{ marginBottom: 16 }}>
                    <span style={{ marginRight: 8, fontWeight: 'bold' }}>Gán nhanh nhà gia công:</span>
                    <Select
                        style={{ width: 250 }}
                        placeholder="Chọn nhà gia công chung"
                        allowClear
                        showSearch
                        optionFilterProp="children"
                        value={bulkSupplierId}
                        onChange={(val) => {
                            setBulkSupplierId(val);
                            setConfirmGiItems(prev => prev.map(item => ({ ...item, supplier_id: val })));
                        }}
                    >
                        {suppliers.map(s => <Option key={s.id} value={s.id}>{s.name || s.supplier_name}</Option>)}
                    </Select>
                </div>
                <Table
                    scroll={{ x: 'max-content' }}
                    dataSource={confirmGiItems}
                    rowKey="id"
                    size="small"
                    pagination={false}
                    columns={[
                        { title: 'Tên NPL', dataIndex: ['material', 'name'] },
                        { title: 'Mã NPL', dataIndex: ['material', 'code'] },
                        { title: 'SL Yêu cầu', dataIndex: 'original_quantity', render: (v: number) => <b>{Number(v).toLocaleString()}</b> },
                        {
                            title: 'Tồn kho',
                            render: (_: any, r: any) => {
                                const mat = materials.find(m => m.id === r.material_id);
                                return <b>{mat ? Number(mat.quantity_in_stock || 0).toLocaleString() : '-'}</b>;
                            }
                        },
                        {
                            title: 'Thực cấp',
                            width: 120,
                            render: (_: any, r: any, index: number) => (
                                <InputNumber
                                    min={0}
                                    value={r.quantity}
                                    onChange={(val) => {
                                        const newItems = [...confirmGiItems];
                                        newItems[index].quantity = val || 0;
                                        setConfirmGiItems(newItems);
                                    }}
                                />
                            )
                        },
                        {
                            title: 'Nhà gia công',
                            width: 250,
                            render: (_: any, r: any, index: number) => (
                                <Select
                                    style={{ width: '100%' }}
                                    placeholder="Chọn NGC"
                                    allowClear
                                    showSearch
                                    optionFilterProp="children"
                                    value={r.supplier_id}
                                    onChange={(val) => {
                                        const newItems = [...confirmGiItems];
                                        newItems[index].supplier_id = val;
                                        setConfirmGiItems(newItems);
                                    }}
                                >
                                    {suppliers.map(s => <Option key={s.id} value={s.id}>{s.name || s.supplier_name}</Option>)}
                                </Select>
                            )
                        }
                    ]}
                />
            </Modal>

            {/* MODAL SỬA PHIẾU XUẤT NPL */}
            <Modal
                title={
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingRight: 32 }}>
                        <span>Sửa phiếu xuất kho NPL - {selectedGiForEdit?.code || ''}</span>
                        {(() => {
                            const currentPfoId = editGiForm.getFieldValue('pfo_id');
                            const currentPoId = editGiForm.getFieldValue('po_id');
                            let custName = '';
                            if (currentPfoId) {
                                const pfo = productionPlans.find(p => p.id === currentPfoId);
                                custName = pfo?.sales_order?.customer?.name || pfo?.sales_order?.customer_name || '';
                            }
                            if (!custName && currentPoId) {
                                const po = purchaseOrders.find(p => p.id === currentPoId);
                                custName = po?.pfo?.sales_order?.customer?.name || po?.pfo?.sales_order?.customer_name || '';
                            }
                            if (!custName) custName = getGiCustomerName(selectedGiForEdit);
                            return custName ? (
                                <span style={{ fontSize: 14, fontWeight: 'normal', color: '#666' }}>
                                    KH: <b style={{ color: '#272F72' }}>{custName}</b>
                                </span>
                            ) : null;
                        })()}
                    </div>
                }
                open={isEditGiModalOpen && canUpdate}
                onCancel={() => setIsEditGiModalOpen(false)}
                onOk={handleEditGiSubmit}
                width={detailModalWidth}
                okText="Lưu thay đổi"
                cancelText="Hủy"
            >
                {canViewPurchasing && purchaseLookupError && <p>{purchaseLookupError}</p>}
                {!canViewPurchasing && purchaseReferenceError && <p>Lỗi tra cứu PO.</p>}
                {isProductionEnabled && (!canViewPlanning || planningLookupError) && <p>{planningLookupError || 'Cần quyền PRODUCTION:view để tra cứu lệnh sản xuất.'}</p>}
                <Form form={editGiForm} layout="vertical">
                    <Row gutter={16}>
                        <Col span={8}>
                            <Form.Item name="pfo_id" label="Lệnh SX (PFO)">
                                <Select showSearch allowClear optionFilterProp="children" placeholder="Chọn Lệnh SX" disabled={!canViewPlanning || !!planningLookupError || selectedGiForEdit?.status !== 'DRAFT'}>
                                    {productionPlans.map(p => {
                                        const custName = p.sales_order?.customer?.name || p.sales_order?.customer_name || '';
                                        return <Option key={p.id} value={p.id}>{p.code}{custName ? ` - ${custName}` : ''}</Option>;
                                    })}
                                </Select>
                            </Form.Item>
                            {(() => {
                                const selectedPfoId = editGiForm.getFieldValue('pfo_id');
                                const selectedPfo = selectedPfoId ? productionPlans.find(p => p.id === selectedPfoId) : null;
                                const custName = selectedPfo?.sales_order?.customer?.name || selectedPfo?.sales_order?.customer_name;
                                return custName ? <div style={{ marginTop: -16, marginBottom: 8, fontSize: 12, color: '#272F72' }}>KH: <b>{custName}</b></div> : null;
                            })()}
                        </Col>
                        <Col span={8}>
                            <Form.Item name="po_id" label={canViewPurchasing ? 'PO Gia công' : 'PO tham chiếu'}>
                                <Select 
                                    showSearch 
                                    allowClear 
                                    optionFilterProp="children" 
                                    placeholder="Chọn PO"
                                    filterOption={canViewPurchasing ? undefined : false}
                                    onSearch={canViewPurchasing ? undefined : setPurchaseSearch}
                                    disabled={(canViewPurchasing && !!purchaseLookupError) || selectedGiForEdit?.status !== 'DRAFT'}
                                    onChange={(val) => {
                                        if (!canViewPurchasing) setPurchaseSearch('');
                                        if (canViewPurchasing && val) {
                                            const po = purchaseOrders.find(p => p.id === val);
                                            if (po && po.supplier_id) {
                                                editGiForm.setFieldsValue({ supplier_id: po.supplier_id });
                                            }
                                        }
                                    }}
                                >
                                    {canViewPurchasing ? purchaseOrders.map(p => {
                                        const custName = p.pfo?.sales_order?.customer?.name || p.pfo?.sales_order?.customer_name || '';
                                        return (
                                            <Option key={p.id} value={p.id}>
                                                {p.po_code} {p.supplier ? `- ${p.supplier.name || p.supplier.supplier_name}` : ''}{custName ? ` (${custName})` : ''}
                                            </Option>
                                        );
                                    }) : purchaseReferences.map(p => <Option key={p.id} value={p.id}>{p.label}</Option>)}
                                </Select>
                            </Form.Item>
                            {(() => {
                                const selectedPoId = editGiForm.getFieldValue('po_id');
                                const selectedPo = selectedPoId ? purchaseOrders.find(p => p.id === selectedPoId) : null;
                                const custName = selectedPo?.pfo?.sales_order?.customer?.name || selectedPo?.pfo?.sales_order?.customer_name;
                                return custName ? <div style={{ marginTop: -16, marginBottom: 8, fontSize: 12, color: '#272F72' }}>KH: <b>{custName}</b></div> : null;
                            })()}
                        </Col>
                        <Col span={8}>
                            <Form.Item name="supplier_id" label="Nhà Gia công (Mặc định)">
                                <Select showSearch allowClear optionFilterProp="children" placeholder="Chọn NGC" disabled={selectedGiForEdit?.status !== 'DRAFT'}>
                                    {suppliers.map(s => <Option key={s.id} value={s.id}>{s.name || s.supplier_name}</Option>)}
                                </Select>
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="note" label="Ghi chú">
                                <Input.TextArea rows={2} />
                            </Form.Item>
                        </Col>
                        <Col span={12}>
                            <Form.Item name="vehicle" label="Phương tiện/Biển số">
                                <Input />
                            </Form.Item>
                        </Col>
                    </Row>
                </Form>
                
                {selectedGiForEdit?.status === 'DRAFT' ? (
                    <div style={{ marginBottom: 16 }}>
                        <Select
                            showSearch
                            style={{ width: 300, marginRight: 8 }}
                            placeholder="Thêm NPL vào phiếu..."
                            optionFilterProp="children"
                            onChange={(val) => {
                                const mat = materials.find(m => m.id === val);
                                if (mat) {
                                    setEditGiItems([...editGiItems, {
                                        key: `new_${Date.now()}`,
                                        material_id: mat.id,
                                        material: mat,
                                        quantity: 1,
                                        note: ''
                                    }]);
                                }
                            }}
                            value={null}
                        >
                            {materials.filter(m => m.is_active !== false).map(m => (
                                <Option key={m.id} value={m.id}>{m.code} - {m.name}</Option>
                            ))}
                        </Select>
                    </div>
                ) : (
                    <Alert type="warning" message="Phiếu đã chốt, không thể thay đổi danh sách vật tư và số lượng" style={{ marginBottom: 16 }} />
                )}
                <Table
                    scroll={{ x: 'max-content' }}
                    dataSource={editGiItems}
                    rowKey="key"
                    size="small"
                    pagination={false}
                    columns={[
                        { title: 'Tên NPL', dataIndex: ['material', 'name'] },
                        { title: 'Mã NPL', dataIndex: ['material', 'code'] },
                        {
                            title: 'Số lượng xuất',
                            width: 150,
                            render: (_: any, r: any, index: number) => (
                                <InputNumber
                                    min={0.01}
                                    step={0.01}
                                    value={r.quantity}
                                    disabled={selectedGiForEdit?.status !== 'DRAFT'}
                                    onChange={(val) => {
                                        const newItems = [...editGiItems];
                                        newItems[index].quantity = val || 0;
                                        setEditGiItems(newItems);
                                    }}
                                />
                            )
                        },
                        {
                            title: '',
                            width: 60,
                            render: (_: any, r: any, index: number) => (
                                <Button
                                    danger
                                    size="small"
                                    icon={<DeleteOutlined />}
                                    disabled={selectedGiForEdit?.status !== 'DRAFT'}
                                    onClick={() => {
                                        const newItems = [...editGiItems];
                                        newItems.splice(index, 1);
                                        setEditGiItems(newItems);
                                    }}
                                />
                            )
                        }
                    ]}
                />
            </Modal>

            {aiScanData && (
                <ScanReviewGoodsReceiptModal
                    open={isAiScanModalOpen}
                    onClose={() => setIsAiScanModalOpen(false)}
                    scan={aiScanData}
                    onSuccess={() => {
                        setIsAiScanModalOpen(false);
                        fetchData();
                    }}
                />
            )}

            <CreatePurchaseReturnModal
                open={Boolean(returnIssueId)}
                returnType="OUTSOURCING_MATERIAL_RETURN"
                goodsIssueId={returnIssueId}
                onClose={() => setReturnIssueId(null)}
                onSuccess={fetchData}
            />
        </div>
    );
};

export default InventoryPage;
