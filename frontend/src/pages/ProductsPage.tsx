import type { OptionsState } from '../components/common/EmptyOptionsHint';
import React, { useEffect, useLayoutEffect, useState, useMemo, useRef, useCallback } from 'react';
import { Table, Button, message, Card, Modal, Form, Input, Select, Tag, Popconfirm, Row, Col, Divider, Tabs, InputNumber, Tooltip, Space, Badge, Checkbox, DatePicker, Dropdown, Slider, Popover, Alert, Spin } from 'antd';
import type { MenuProps } from 'antd';
import type { TablePaginationConfig } from 'antd/es/table';
import type { FilterValue, SorterResult } from 'antd/es/table/interface';
import { PlusOutlined, EditOutlined, DeleteOutlined, SearchOutlined, DollarOutlined, ExperimentOutlined, AppstoreOutlined, BuildOutlined, SettingOutlined, SyncOutlined, LinkOutlined, TagOutlined, FileTextOutlined, SendOutlined, ForkOutlined, ScissorOutlined, FolderOpenOutlined, EyeOutlined, PrinterOutlined, StarOutlined, StarFilled, BranchesOutlined, WarningOutlined, CloseCircleOutlined, ApartmentOutlined, HistoryOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { fetchLookup } from '../utils/lookups';
import useResponsiveModalWidth from '../hooks/useResponsiveModalWidth';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { useEntitlements } from '../hooks/useEntitlements';
import { productsPackageFlags } from '../utils/productsPackageFlags';
import { CatalogActiveButton, CatalogInactiveTag, ShowInactiveSwitch, handleCatalogDeleteError } from '../components/common/catalogStatus';
import { catalogListParams } from '../utils/catalogLifecycle';
import {
    PRODUCTS_API_CAPABILITIES,
    MAX_PRODUCT_CATEGORY_FILTER_IDS,
    ProductsQueryState,
    ProductViewMode,
    ProductKindFilter,
    ProductSortField,
    ProductSortOrder,
    buildProductsListParams,
    buildProductsSummaryParams,
    buildProductPrintParams,
    buildProductSimilarParams,
    buildDescendantsCacheKey,
    normalizeCategoryIdsFilter,
    sanitizeProductSortField,
    resolveProductPrintPriceMode,
    mergeSimilarModalItems,
    MAX_SIMILAR_PAGE,
    parseProductExportRows,
    resolveValidPageAfterLoad,
    resolveRefreshQueryState,
    areProductsQueriesEqual,
    areProductsSummaryQueriesEqual,
    shouldRefetchProductsList,
    productsQueryKey,
    resolveProductsListView,
    pickUntouchedFields,
    shouldRefetchProductsSummary,
    shouldShowBookingColumns,
    isRequestAbortedError,
    LatestRequestTracker,
    exceedsProductCategoryLimit,
    availableProductStock,
    isRestrictedProductMode,
} from '../utils/productsPaging';
import { prepareProductSavePayload } from '../utils/comboCostHelper';
import { MIN_STOCK_HINT, withMinStockForSave } from '../utils/minStock';
import { buildVariantNaming } from '../utils/variantNaming';
import { escapeHtml } from '../utils/sanitizeHtml';
import { sanitizePrintImageUrl } from '../utils/portalPrintHtml';

// --- IMPORTS CÁC COMPONENT ĐÃ TÁCH ---
import ProductBOMTab from '../components/products/ProductBOMTab';
import ProductRoutingTab from '../components/products/ProductRoutingTab';
import ProductVariantsTab from '../components/products/ProductVariantsTab';
import ProductPatternTab from '../components/products/ProductPatternTab';
import ProductLogisticsTab from '../components/products/ProductLogisticsTab';
import ProductSemiFinishedTab from '../components/products/ProductSemiFinishedTab'; // <--- MỚI
import RootProductChildrenTable from '../components/products/RootProductChildrenTable';
import ProductSalesHistoryTab from '../components/products/ProductSalesHistoryTab';
// -------------------------------------

const { TextArea } = Input;
const { Option } = Select;

// Sub-component cảnh báo tên sản phẩm trùng lặp trong Form
const SimilarNameWarning: React.FC<{
    form: any;
    editingItem: any;
    showInactive: boolean;
}> = ({ form, editingItem, showInactive }) => {
    const productName = Form.useWatch('name', form);
    const [similarList, setSimilarList] = useState<any[]>([]);
    const trackerRef = useRef(new LatestRequestTracker());

    useEffect(() => {
        trackerRef.current.abort();
        setSimilarList([]);
        if (!productName || typeof productName !== 'string' || productName.trim().length < 3) {
            return;
        }
        const timer = setTimeout(async () => {
            const { seq, signal } = trackerRef.current.next();
            try {
                const res = await api.get('/products/similar', {
                    params: buildProductSimilarParams({
                        name: productName,
                        excludeId: editingItem?.id,
                        threshold: 50,
                        limit: 5,
                        includeInactive: showInactive,
                    }),
                    signal,
                });
                if (!trackerRef.current.isCurrent(seq)) return;
                setSimilarList(Array.isArray(res.data?.items) ? res.data.items : []);
            } catch (err) {
                if (isRequestAbortedError(err) || !trackerRef.current.isCurrent(seq)) return;
                setSimilarList([]);
            }
        }, 300);

        return () => {
            clearTimeout(timer);
            trackerRef.current.abort();
        };
    }, [productName, editingItem?.id, showInactive]);

    useEffect(() => {
        return () => {
            trackerRef.current.abort();
        };
    }, []);

    if (similarList.length === 0) return null;

    return (
        <div style={{ marginTop: 6, marginBottom: 8, padding: '8px 12px', background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 6, fontSize: 12 }}>
            <div style={{ color: '#d46b08', fontWeight: 'bold', marginBottom: 4 }}>
                <WarningOutlined style={{ marginRight: 6 }} />
                Phát hiện {similarList.length} sản phẩm đã có tên gần giống (≥50%):
            </div>
            <div style={{ maxHeight: 120, overflowY: 'auto' }}>
                {similarList.map((m: any) => (
                    <div key={m.product.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '3px 0', borderBottom: '1px dashed #fff1b8' }}>
                        <span style={{ color: '#262626' }}>
                            • <b>{m.product.sku}</b>: {m.product.name}
                        </span>
                        <Tag color={m.similarity >= 0.8 ? 'red' : m.similarity >= 0.6 ? 'orange' : 'blue'} style={{ fontSize: 10, margin: 0 }}>
                            {(m.similarity * 100).toFixed(0)}%
                        </Tag>
                    </div>
                ))}
            </div>
        </div>
    );
};

const ProductsPage: React.FC = () => {
    const [data, setData] = useState<any[]>([]);
    const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
    const [total, setTotal] = useState<number>(0);
    const [page, setPage] = useState<number>(1);
    const [pageSize, setPageSize] = useState<number>(20);
    const [sortField, setSortField] = useState<ProductSortField | null>(null);
    const [sortOrder, setSortOrder] = useState<ProductSortOrder>(null);
    const [columnCategoryIds, setColumnCategoryIds] = useState<number[]>([]);
    const [showInactive, setShowInactive] = useState(false);
    const [loading, setLoading] = useState(false);
    const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
    const [listErrorKey, setListErrorKey] = useState<string | null>(null);
    const [detailLoadFailed, setDetailLoadFailed] = useState(false);
    const [searchText, setSearchText] = useState('');
    const [debouncedQ, setDebouncedQ] = useState('');
    const isMobile = useMobile();
    const productModalWidth = useResponsiveModalWidth(1400);
    const variantAndBookingModalWidth = useResponsiveModalWidth(800);
    const similarProductsModalWidth = useResponsiveModalWidth(950);

    // Advanced Filters
    const [filterCategory, setFilterCategory] = useState<number | null>(null);
    const [filterType, setFilterType] = useState<ProductKindFilter>('ALL'); // 'ALL', 'STANDARD', 'COMBO'
    const [filterMonth, setFilterMonth] = useState<string | null>(null); // YYYY-MM

    // Duplicate Filter State
    const [duplicateFilterActive, setDuplicateFilterActive] = useState<boolean>(false);
    const [duplicateThresholdInput, setDuplicateThresholdInput] = useState<number>(50); // % (30 -> 100)
    const [duplicateThreshold, setDuplicateThreshold] = useState<number>(50); // % (30 -> 100)
    const [duplicateSameCategoryOnly, setDuplicateSameCategoryOnly] = useState<boolean>(false);
    const [similarModalTarget, setSimilarModalTarget] = useState<any | null>(null);
    const [similarModalThresholdInput, setSimilarModalThresholdInput] = useState<number>(50);
    const [similarModalThreshold, setSimilarModalThreshold] = useState<number>(50);
    const [similarModalResults, setSimilarModalResults] = useState<any[]>([]);
    const [similarModalTotal, setSimilarModalTotal] = useState<number>(0);
    const [similarModalPage, setSimilarModalPage] = useState<number>(1);
    const [similarModalHasMore, setSimilarModalHasMore] = useState<boolean>(false);
    const [similarModalLoading, setSimilarModalLoading] = useState<boolean>(false);
    const [similarModalLoadingMore, setSimilarModalLoadingMore] = useState<boolean>(false);

    // Summary & Hierarchy Expansion State
    const [summary, setSummary] = useState<{ root_count: number; duplicate_count: number; group_count: number }>({
        root_count: 0,
        duplicate_count: 0,
        group_count: 0,
    });
    const [expandedRowKeys, setExpandedRowKeys] = useState<React.Key[]>([]);
    const [descendantsCache, setDescendantsCache] = useState<Record<string, any[]>>({});
    const [descendantsLoading, setDescendantsLoading] = useState<Record<string, boolean>>({});
    const [variantsData, setVariantsData] = useState<any[]>([]);

    const listTrackerRef = useRef(new LatestRequestTracker());
    const summaryTrackerRef = useRef(new LatestRequestTracker());
    const detailTrackerRef = useRef(new LatestRequestTracker());
    const similarModalTrackerRef = useRef(new LatestRequestTracker());
    const lastListQueryRef = useRef<ProductsQueryState | null>(null);
    const lastSummaryQueryRef = useRef<ProductsQueryState | null>(null);
    const descendantsTrackersRef = useRef<Map<string, LatestRequestTracker>>(new Map());

    // UI State
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<any>(null);
    const [activeTab, setActiveTab] = useState('1');

    // Variant State
    const [isVariantModalOpen, setIsVariantModalOpen] = useState(false);
    const [baseProductForVariant, setBaseProductForVariant] = useState<any>(null);

    // Master Data
    const [categories, setCategories] = useState<any[]>([]);
    const [materialState, setMaterialState] = useState<OptionsState>({ loading: true });
    const [materials, setMaterials] = useState<any[]>([]);
    const [supplierState, setSupplierState] = useState<OptionsState>({ loading: true });
    const [suppliers, setSuppliers] = useState<any[]>([]);
    const [processSearch, setProcessSearch] = useState('');
    const [processes, setProcesses] = useState<any[]>([]);

    // Sub-data State 
    const [boms, setBoms] = useState<any[]>([]);
    const [routings, setRoutings] = useState<any[]>([]);
    const [logistics, setLogistics] = useState<any[]>([]); // State cho Logistics
    const [components, setComponents] = useState<any[]>([]);

    // Permission State
    const { canCreate, canUpdate, canDelete, canViewCost } = usePermission('PRODUCT');
    const canViewBulkCost = usePermission(['PRODUCT', 'PRODUCTION', 'FINANCE'], 'view_cost_price');
    const { canView: canViewProduction, canCreate: canSyncBooking } = usePermission('PRODUCTION');
    const { isEnabled, loading: entLoading } = useEntitlements();
    const { hasProduction, canViewBooking } = productsPackageFlags({ entLoading, isEnabled, canViewProduction });
    const showBookingColumns = shouldShowBookingColumns({ hasProduction, canViewProduction });
    const [processLoading, setProcessLoading] = useState(false);
    const [processError, setProcessError] = useState('');

    // Booking Detail State
    const [bookingDetailModalOpen, setBookingDetailModalOpen] = useState(false);
    const [bookingDetailSku, setBookingDetailSku] = useState<string>('');
    const [bookingDetailData, setBookingDetailData] = useState<any[]>([]);
    const [bookingDetailLoading, setBookingDetailLoading] = useState(false);
    const [bookingDetailFilter, setBookingDetailFilter] = useState<'ALL' | 'CONFIRMED'>('ALL');

    const bookingDetailTracker = useRef(new LatestRequestTracker());
    const activeBookingSku = useRef<string | null>(null);
    const closeBookingDetail = useCallback(() => {
        bookingDetailTracker.current.abort();
        activeBookingSku.current = null;
        setBookingDetailModalOpen(false);
        setBookingDetailSku('');
        setBookingDetailData([]);
        setBookingDetailLoading(false);
    }, []);

    useLayoutEffect(() => {
        if (!canViewBooking) closeBookingDetail();
        return () => bookingDetailTracker.current.abort();
    }, [canViewBooking, closeBookingDetail]);

    const fetchBookingsBySku = async (sku: string, filter: 'ALL' | 'CONFIRMED' = 'ALL') => {
        if (!canViewBooking) return;
        const { seq, signal } = bookingDetailTracker.current.next();
        activeBookingSku.current = sku;
        const isCurrent = () => activeBookingSku.current === sku && bookingDetailTracker.current.isCurrent(seq);
        setBookingDetailSku(sku);
        setBookingDetailModalOpen(true);
        setBookingDetailData([]);
        setBookingDetailLoading(true);
        setBookingDetailFilter(filter);
        try {
            const res = await api.get(`/planning/bookings/${encodeURIComponent(sku)}`, { signal });
            if (!isCurrent()) return;
            const all = Array.isArray(res.data) ? res.data : [];
            setBookingDetailData(filter === 'CONFIRMED' ? all.filter((d: any) => d.booking_status === 'CONFIRMED') : all);
        } catch (e) {
            if (!isCurrent() || isRequestAbortedError(e)) return;
            closeBookingDetail();
            message.error((e as { response?: { status?: number } }).response?.status === 403 ? 'Cần quyền PRODUCTION:view để xem danh sách booking.' : 'Lỗi tải danh sách booking');
        } finally {
            if (isCurrent()) setBookingDetailLoading(false);
            bookingDetailTracker.current.complete(seq);
        }
    };

    const [form] = Form.useForm();
    const [variantForm] = Form.useForm();

    const getCategoryName = (id: number) => {
        return categories.find(c => c.id === id)?.name || 'N/A';
    }

    // 1. Fetch Master Data (chỉ tải một lần khi mở trang)
    const fetchMasterData = useCallback(async () => {
        try {
            const resCat = await api.get('/lookups/categories');
            const sortedCategories = Array.isArray(resCat.data)
                ? resCat.data.sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''))
                : [];
            setCategories(sortedCategories);
        } catch { message.error('Lỗi tải danh mục'); }
        try {
            const resMat = await api.get('/lookups/materials');
            const normalizedMaterials = Array.isArray(resMat.data)
                ? resMat.data.map(m => ({
                    value: m.id,
                    label: `${m.sku || m.code} - ${m.name}`
                }))
                : [];
            setMaterials(normalizedMaterials);
            setMaterialState({ error: !Array.isArray(resMat.data) });
        } catch { setMaterialState({ error: true }); message.error('Lỗi tải nguyên liệu'); }
        try {
            const resSup = await api.get('/lookups/suppliers');
            setSuppliers(Array.isArray(resSup.data) ? resSup.data : []);
            setSupplierState({ error: !Array.isArray(resSup.data) });
        } catch { setSupplierState({ error: true }); message.error('Lỗi tải nhà cung cấp'); }
    }, []);

    useEffect(() => {
        fetchMasterData();
    }, [fetchMasterData]);

    // Debounce q 300ms và về trang 1 khi đổi từ khóa
    useEffect(() => {
        if (searchText === debouncedQ) return;
        const timer = setTimeout(() => {
            setDebouncedQ(searchText);
            setPage(1);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchText, debouncedQ]);

    useEffect(() => {
        setProcesses([]);
        setProcessError('');
        if (!hasProduction) return;
        let active = true;
        setProcessLoading(true);
        const request = canViewProduction
            ? api.get('/processes').then(({ data }) => data)
            : fetchLookup(api.get, 'processes', processSearch);
        request.then(data => {
            if (active) setProcesses(Array.isArray(data) ? data : []);
        }).catch(error => {
            if (active) setProcessError(canViewProduction && error.response?.status === 403 ? 'Cần quyền PRODUCTION:view để chọn công đoạn.' : 'Lỗi tải công đoạn.');
        }).finally(() => { if (active) setProcessLoading(false); });
        return () => { active = false; };
    }, [hasProduction, canViewProduction, processSearch]);

    // Debounce ngưỡng trùng 300ms để tránh gửi request liên tục khi kéo slider
    useEffect(() => {
        if (duplicateThresholdInput === duplicateThreshold) return;
        const timer = setTimeout(() => {
            setDuplicateThreshold(duplicateThresholdInput);
            setPage(1);
        }, 300);
        return () => clearTimeout(timer);
    }, [duplicateThresholdInput, duplicateThreshold]);

    // Debounce ngưỡng trong modal sản phẩm tương tự 300ms
    useEffect(() => {
        if (similarModalThresholdInput === similarModalThreshold) return;
        const timer = setTimeout(() => {
            setSimilarModalThreshold(similarModalThresholdInput);
        }, 300);
        return () => clearTimeout(timer);
    }, [similarModalThresholdInput, similarModalThreshold]);

    // Nếu mất quyền giá vốn thì bỏ sort theo cost_price ngay để tránh 400
    useEffect(() => {
        if (!canViewCost && sortField === 'cost_price') {
            setSortField(null);
            setSortOrder(null);
        }
    }, [canViewCost, sortField]);


    // 2. Detail Data Fetcher
    const fetchDetailData = async (id: number) => {
        if (!id) return;
        const { seq, signal } = detailTrackerRef.current.next();
        try {
            const res = await api.get(`/products/${id}`, { signal });
            if (!detailTrackerRef.current.isCurrent(seq)) return;
            const product = res.data;

            // Cập nhật lại form với đầy đủ dữ liệu (vì danh sách chỉ load vắn tắt)
            setEditingItem((prev: any) => (prev && prev.id === id ? product : prev));
            // Không đè giá trị người dùng đã gõ trong lúc chờ chi tiết về
            form.setFieldsValue(pickUntouchedFields(product ?? {}, (name) => form.isFieldTouched(name)));
            setDetailLoadFailed(false);

            const [bomsResult, routingsResult, logisticsResult, componentsResult, variantsResult] = await Promise.allSettled([
                hasProduction
                    ? api.get(`/products/${encodeURIComponent(product.sku)}/boms`, { signal })
                    : Promise.resolve(null),
                hasProduction
                    ? api.get(`/products/${id}/routings`, { signal })
                    : Promise.resolve(null),
                api.get(`/products/${id}/logistics`, { signal }),
                api.get(`/products/combo/${encodeURIComponent(product.sku)}`, { signal }),
                api.get(`/products/${id}/variants`, { params: catalogListParams(showInactive), signal }),
            ]);
            if (!detailTrackerRef.current.isCurrent(seq)) return;

            let hasNonAbortDetailError = false;

            if (hasProduction) {
                if (bomsResult.status === 'fulfilled') {
                    setBoms(bomsResult.value?.data || []);
                } else if (!isRequestAbortedError(bomsResult.reason)) {
                    setBoms([]);
                    hasNonAbortDetailError = true;
                }

                if (routingsResult.status === 'fulfilled') {
                    setRoutings(routingsResult.value?.data || []);
                } else if (!isRequestAbortedError(routingsResult.reason)) {
                    setRoutings([]);
                    hasNonAbortDetailError = true;
                }
            }

            if (logisticsResult.status === 'fulfilled') {
                setLogistics(logisticsResult.value?.data || []);
            } else if (!isRequestAbortedError(logisticsResult.reason)) {
                setLogistics([]);
                hasNonAbortDetailError = true;
            }

            if (componentsResult.status === 'fulfilled') {
                setComponents(componentsResult.value?.data || []);
            } else if (!isRequestAbortedError(componentsResult.reason)) {
                setComponents([]);
                hasNonAbortDetailError = true;
            }

            if (variantsResult.status === 'fulfilled') {
                const rawVariants = variantsResult.value?.data;
                setVariantsData(
                    Array.isArray(rawVariants)
                        ? rawVariants
                        : (Array.isArray(rawVariants?.items) ? rawVariants.items : []),
                );
            } else if (!isRequestAbortedError(variantsResult.reason)) {
                setVariantsData([]);
            }

            if (hasNonAbortDetailError) {
                message.error('Lỗi tải chi tiết');
            }
        } catch (e) {
            if (isRequestAbortedError(e) || !detailTrackerRef.current.isCurrent(seq)) return;
            setBoms([]);
            setRoutings([]);
            setComponents([]);
            setLogistics([]);
            setDetailLoadFailed(true);
            message.error('Lỗi tải chi tiết sản phẩm. Không thể lưu cho đến khi tải lại được chi tiết (đóng và mở lại form).');
        }
    };

    useLayoutEffect(() => {
        setBoms([]);
        setRoutings([]);
        setComponents([]);
        setLogistics([]);
        return () => detailTrackerRef.current.abort();
    }, [editingItem?.id, isModalOpen, hasProduction]);

    useEffect(() => {
        if (isModalOpen && editingItem?.id && !entLoading) fetchDetailData(editingItem.id);
    }, [isModalOpen, editingItem?.id, entLoading, hasProduction, showInactive]);

    useEffect(() => {
        if (!similarModalTarget?.id) {
            similarModalTrackerRef.current.abort();
            setSimilarModalResults([]);
            setSimilarModalTotal(0);
            setSimilarModalPage(1);
            setSimilarModalHasMore(false);
            setSimilarModalLoading(false);
            setSimilarModalLoadingMore(false);
            return;
        }
        const { seq, signal } = similarModalTrackerRef.current.next();
        setSimilarModalPage(1);
        setSimilarModalHasMore(false);
        setSimilarModalLoadingMore(false);
        setSimilarModalLoading(true);
        api.get('/products/similar', {
            params: buildProductSimilarParams({
                name: similarModalTarget.name || '',
                excludeId: similarModalTarget.id,
                threshold: similarModalThreshold,
                limit: 20,
                page: 1,
                includeInactive: showInactive,
            }),
            signal,
        }).then((res) => {
            if (!similarModalTrackerRef.current.isCurrent(seq)) return;
            const items = Array.isArray(res.data?.items) ? res.data.items : [];
            const nextTotal = Number(res.data?.total ?? items.length);
            setSimilarModalResults(items);
            setSimilarModalTotal(nextTotal);
            setSimilarModalPage(1);
            setSimilarModalHasMore(items.length > 0 && items.length < nextTotal);
        }).catch((err) => {
            if (isRequestAbortedError(err) || !similarModalTrackerRef.current.isCurrent(seq)) return;
            setSimilarModalResults([]);
            setSimilarModalTotal(0);
            setSimilarModalHasMore(false);
            message.error('Lỗi tìm sản phẩm tương tự');
        }).finally(() => {
            similarModalTrackerRef.current.complete(seq);
            if (similarModalTrackerRef.current.isCurrent(seq) || !similarModalTrackerRef.current.isActive()) {
                setSimilarModalLoading(false);
            }
        });
    }, [similarModalTarget, similarModalThreshold, showInactive]);

    const handleLoadMoreSimilar = useCallback(async () => {
        if (!similarModalTarget?.id || similarModalLoading || similarModalLoadingMore || !similarModalHasMore || similarModalPage >= MAX_SIMILAR_PAGE) {
            return;
        }
        const nextPage = similarModalPage + 1;
        const { seq, signal } = similarModalTrackerRef.current.next();
        setSimilarModalLoadingMore(true);
        try {
            const res = await api.get('/products/similar', {
                params: buildProductSimilarParams({
                    name: similarModalTarget.name || '',
                    excludeId: similarModalTarget.id,
                    threshold: similarModalThreshold,
                    limit: 20,
                    page: nextPage,
                    includeInactive: showInactive,
                }),
                signal,
            });
            if (!similarModalTrackerRef.current.isCurrent(seq)) return;
            const incoming = Array.isArray(res.data?.items) ? res.data.items : [];
            const { items: merged, addedCount } = mergeSimilarModalItems(similarModalResults, incoming);
            const nextTotal = Number(res.data?.total ?? merged.length);
            setSimilarModalResults(merged);
            setSimilarModalTotal(nextTotal);
            setSimilarModalPage(nextPage);
            setSimilarModalHasMore(addedCount > 0 && merged.length < nextTotal);
        } catch (err) {
            if (isRequestAbortedError(err) || !similarModalTrackerRef.current.isCurrent(seq)) return;
            if ((err as { response?: { status?: number } })?.response?.status === 400) {
                setSimilarModalHasMore(false);
                message.error('Không thể tải thêm. Vui lòng thu hẹp tìm kiếm.');
            } else {
                message.error('Lỗi tải thêm sản phẩm tương tự');
            }
        } finally {
            similarModalTrackerRef.current.complete(seq);
            if (similarModalTrackerRef.current.isCurrent(seq) || !similarModalTrackerRef.current.isActive()) {
                setSimilarModalLoadingMore(false);
            }
        }
    }, [
        similarModalTarget,
        similarModalLoading,
        similarModalLoadingMore,
        similarModalHasMore,
        similarModalPage,
        similarModalThreshold,
        showInactive,
        similarModalResults,
    ]);

    // --- FILTER VARIANT VS BASE ---
    const [viewMode, setViewMode] = useState<ProductViewMode>('MAIN'); // 'MAIN' | 'SEMI' | 'FLAGGED' | 'ROOT'

    const queryState: ProductsQueryState = useMemo(() => ({
        page,
        pageSize,
        viewMode,
        categoryId: filterCategory,
        columnCategoryIds,
        month: canViewBooking ? filterMonth : null,
        kind: filterType,
        duplicates: duplicateFilterActive,
        threshold: duplicateThreshold,
        sameCategoryOnly: duplicateSameCategoryOnly,
        includeInactive: showInactive,
        q: debouncedQ,
        sortField,
        sortOrder,
    }), [
        page,
        pageSize,
        viewMode,
        filterCategory,
        columnCategoryIds,
        filterMonth,
        canViewBooking,
        filterType,
        duplicateFilterActive,
        duplicateThreshold,
        duplicateSameCategoryOnly,
        showInactive,
        debouncedQ,
        sortField,
        sortOrder,
    ]);

    const latestQueryStateRef = useRef<ProductsQueryState>(queryState);
    latestQueryStateRef.current = queryState;

    const invalidateDescendantsCache = useCallback(() => {
        descendantsTrackersRef.current.forEach((tracker) => tracker.abort());
        descendantsTrackersRef.current.clear();
        setDescendantsCache({});
        setDescendantsLoading({});
        setExpandedRowKeys([]);
    }, []);

    const fetchProductsList = useCallback(async (targetState: ProductsQueryState) => {
        const { seq, signal } = listTrackerRef.current.next();
        setLoading(true);
        try {
            const res = await api.get('/products', {
                params: buildProductsListParams(targetState, PRODUCTS_API_CAPABILITIES, { canViewCost }),
                signal,
            });
            if (
                !listTrackerRef.current.isCurrent(seq) ||
                !areProductsQueriesEqual(targetState, latestQueryStateRef.current)
            ) {
                return;
            }
            const items = Array.isArray(res.data?.items)
                ? res.data.items
                : (Array.isArray(res.data) ? res.data : []);
            const nextTotal = Number(res.data?.total ?? items.length);
            const nextValidPage = resolveValidPageAfterLoad(
                targetState.page,
                targetState.pageSize,
                items.length,
                nextTotal,
            );
            if (nextValidPage !== null) {
                setTotal(nextTotal);
                setData([]);
                setPage(nextValidPage);
                return;
            }
            setData(items);
            setLoadedMonth(targetState.month ?? null);
            setTotal(nextTotal);
            setLoadedListKey(productsQueryKey(targetState));
            setListErrorKey(null);
        } catch (err) {
            if (isRequestAbortedError(err) || !listTrackerRef.current.isCurrent(seq)) return;
            setListErrorKey(productsQueryKey(targetState));
            message.error('Lỗi tải dữ liệu');
        } finally {
            listTrackerRef.current.complete(seq);
            if (listTrackerRef.current.isCurrent(seq) || !listTrackerRef.current.isActive()) {
                setLoading(false);
            }
        }
    }, [canViewCost]);

    const fetchProductsSummary = useCallback(async (targetState: ProductsQueryState) => {
        const { seq, signal } = summaryTrackerRef.current.next();
        try {
            const res = await api.get('/products/summary', {
                params: buildProductsSummaryParams(targetState),
                signal,
            });
            if (
                !summaryTrackerRef.current.isCurrent(seq) ||
                !areProductsSummaryQueriesEqual(targetState, latestQueryStateRef.current)
            ) {
                return;
            }
            setSummary({
                root_count: Number(res.data?.root_count ?? 0),
                duplicate_count: Number(res.data?.duplicate_count ?? 0),
                group_count: Number(res.data?.group_count ?? 0),
            });
        } catch (err) {
            if (isRequestAbortedError(err) || !summaryTrackerRef.current.isCurrent(seq)) return;
        }
    }, []);

    const refreshProducts = useCallback(() => {
        const currentQuery = resolveRefreshQueryState(latestQueryStateRef.current);
        invalidateDescendantsCache();
        lastListQueryRef.current = currentQuery;
        lastSummaryQueryRef.current = currentQuery;
        fetchProductsList(currentQuery);
        fetchProductsSummary(currentQuery);
    }, [invalidateDescendantsCache, fetchProductsList, fetchProductsSummary]);

    useEffect(() => {
        if (!shouldRefetchProductsList(lastListQueryRef.current, queryState)) {
            return;
        }
        lastListQueryRef.current = queryState;
        fetchProductsList(queryState);
    }, [fetchProductsList, queryState]);

    useEffect(() => {
        if (!shouldRefetchProductsSummary(lastSummaryQueryRef.current, queryState)) {
            return;
        }
        lastSummaryQueryRef.current = queryState;
        fetchProductsSummary(queryState);
    }, [fetchProductsSummary, queryState]);

    useEffect(() => {
        if (viewMode !== 'ROOT') {
            invalidateDescendantsCache();
        }
    }, [viewMode, invalidateDescendantsCache]);

    useEffect(() => {
        invalidateDescendantsCache();
    }, [showInactive, invalidateDescendantsCache]);

    useEffect(() => {
        return () => {
            lastListQueryRef.current = null;
            lastSummaryQueryRef.current = null;
            listTrackerRef.current.abort();
            summaryTrackerRef.current.abort();
            detailTrackerRef.current.abort();
            similarModalTrackerRef.current.abort();
            descendantsTrackersRef.current.forEach((tracker) => tracker.abort());
            descendantsTrackersRef.current.clear();
        };
    }, []);

    const loadDescendantsForRoot = useCallback(async (rootId: number) => {
        const cacheKey = buildDescendantsCacheKey(rootId, showInactive);
        let tracker = descendantsTrackersRef.current.get(cacheKey);
        if (!tracker) {
            tracker = new LatestRequestTracker();
            descendantsTrackersRef.current.set(cacheKey, tracker);
        }
        const { seq, signal } = tracker.next();
        setDescendantsLoading((prev) => ({ ...prev, [cacheKey]: true }));
        try {
            const res = await api.get(`/products/${rootId}/descendants`, {
                params: catalogListParams(showInactive),
                signal,
            });
            if (!tracker.isCurrent(seq)) return;
            const rows = Array.isArray(res.data)
                ? res.data
                : (Array.isArray(res.data?.items) ? res.data.items : []);
            setDescendantsCache((prev) => ({ ...prev, [cacheKey]: rows }));
        } catch (err) {
            if (isRequestAbortedError(err) || !tracker.isCurrent(seq)) return;
            message.error('Lỗi tải danh sách sản phẩm con');
        } finally {
            tracker.complete(seq);
            if (tracker.isCurrent(seq) || !tracker.isActive()) {
                setDescendantsLoading((prev) => ({ ...prev, [cacheKey]: false }));
            }
        }
    }, [showInactive]);

    const handleExpandRootRow = useCallback((expanded: boolean, record: any) => {
        const rootId = Number(record.id);
        const cacheKey = buildDescendantsCacheKey(rootId, showInactive);
        setExpandedRowKeys((prev) =>
            expanded
                ? (prev.includes(rootId) ? prev : [...prev, rootId])
                : prev.filter((k) => k !== rootId),
        );
        if (expanded && !descendantsCache[cacheKey]) {
            loadDescendantsForRoot(rootId);
        }
    }, [descendantsCache, loadDescendantsForRoot, showInactive]);

    // 3. Main CRUD
    const handleSave = async (values: any) => {
        if (!(editingItem ? canUpdate : canCreate)) return;
        if (editingItem && detailLoadFailed) {
            message.error('Chưa tải được chi tiết sản phẩm nên không thể lưu. Hãy đóng và mở lại form.');
            return;
        }
        try {
            const payload = prepareProductSavePayload(
                withMinStockForSave(values, { isCombo: editingItem?.product_type === 'COMBO', editing: editingItem }),
                { canViewCost, editingProductType: editingItem?.product_type },
            );
            let savedProduct: any;

            if (editingItem) {
                const res = await api.put(`/products/${editingItem.id}`, payload);
                savedProduct = res.data;
                if (savedProduct) {
                    setEditingItem(savedProduct);
                    form.setFieldsValue(savedProduct);
                }
                message.success('Đã lưu thành công');
                setIsModalOpen(false);
                refreshProducts();
            } else {
                const res = await api.post(`/products`, payload);
                savedProduct = res.data;
                message.success(hasProduction ? 'Đã tạo sản phẩm mới thành công. Vui lòng thiết lập BOM/Quy trình.' : 'Đã tạo sản phẩm mới thành công.');
                setEditingItem(savedProduct);
                form.setFieldsValue(savedProduct);
                setActiveTab(hasProduction ? '2' : '1');
                refreshProducts();
            }
        } catch (e) { message.error('Lỗi lưu'); }
    };

    const handleDelete = async (id: number) => {
        try { await api.delete(`/products/${id}`); message.success('Đã xóa'); refreshProducts(); }
        catch (e: any) { handleCatalogDeleteError(e, { resource: 'products', id, canUpdate, onChanged: refreshProducts }); }
    };

    const handleToggleFlag = async (record: any) => {
        if (!canUpdate) return;
        try {
            await api.put(`/products/${record.id}`, { is_flagged: !record.is_flagged });
            message.success(record.is_flagged ? 'Đã bỏ đánh dấu ưu tiên' : 'Đã đánh dấu ưu tiên');
            refreshProducts();
        } catch (e) {
            message.error('Lỗi cập nhật trạng thái');
        }
    };

    const openEdit = (item: any) => {
        form.resetFields();
        setVariantsData([]);
        setDetailLoadFailed(false);
        setEditingItem(item);

        let initialProfitMargin = 30;
        if (item.category_id) {
            const category = categories.find(c => c.id === item.category_id);
            if (category && category.profit_margin !== undefined) {
                initialProfitMargin = category.profit_margin;
            }
        }

        const initialValues = {
            ...item,
            profit_margin: item.profit_margin !== undefined ? item.profit_margin : initialProfitMargin,
        };

        form.setFieldsValue(initialValues);
        setActiveTab('1');
        setIsModalOpen(true);
    };

    const openCreateVariant = (item: any) => {
        setBaseProductForVariant(item);
        variantForm.resetFields();
        variantForm.setFieldsValue({
            base_sku: item.sku,
            base_name: item.name,
        });
        setIsVariantModalOpen(true);
    }

    const handleCreateVariant = async (values: any) => {
        if (!canCreate) return;
        const { base_sku, front_color, back_color, size, logo, design } = values;
        const { newSku, newName } = buildVariantNaming(baseProductForVariant.name, values);

        const payload = {
            baseSku: base_sku,
            newSku: newSku,
            newName: newName,
            attributes: { front_color, back_color, size, logo, design }
        };

        try {
            await api.post(`/products/create-variant`, payload);
            message.success(`Đã tạo biến thể mới: ${newSku}`);
            setIsVariantModalOpen(false);
            refreshProducts();
        } catch (e: any) {
            const errorMessage = e?.response?.data?.message || e?.message || "Đã xảy ra lỗi không xác định.";
            message.error(`Lỗi tạo biến thể: ${errorMessage}`);
        }
    }

    const handleCalculateCost = async (sku: string) => {
        try {
            if (!canViewCost) return;
            const url = `/products/calculate-cost/${encodeURIComponent(sku)}`;
            const res = canUpdate ? await api.post(url) : await api.get(url);
            message.success(`${canUpdate ? 'Giá vốn mới' : 'Giá vốn dự tính'}: ${Number(res.data.new_cost_price).toLocaleString()} ₫`);
            if (!canUpdate) return;
            refreshProducts();
            if (editingItem) {
                const updatedItem = await api.get(`/products/${editingItem.id}`);
                setEditingItem(updatedItem.data);
                form.setFieldsValue(updatedItem.data);
                fetchDetailData(editingItem.id);
            }
        } catch (e) { message.error('Lỗi tính giá vốn'); }
    };

    // Phân rã chi phí giá vốn của sản phẩm đang mở (BOM + Gia công + Logistics + BTP manual nếu có)
    const currentCostBreakdown = useMemo(() => {
        if (!editingItem) return { bomCost: 0, routingCost: 0, logisticsCost: 0, btpCost: 0, total: 0 };
        
        // 1. BOM cost
        const bomCost = (boms || []).reduce((sum, item) => {
            const materialCost = Number(item.material?.cost_price || item.material?.cost_per_unit || 0);
            const qty = Number(item.quantity || 0);
            const waste = Number(item.waste_percent || 0) / 100;
            return sum + (materialCost * qty * (1 + waste));
        }, 0);

        // 2. Routing cost (chỉ tính is_required === true)
        const routingCost = (routings || []).filter(r => r.is_required).reduce((sum, r) => sum + Number(r.cost || 0), 0);

        // 3. Logistics cost
        const logisticsCost = (logistics || []).reduce((sum, l) => sum + Number(l.cost || 0), 0);

        // 4. BTP cost (chỉ tính khi include_in_cost === true)
        const btpCost = (components || [])
            .filter(c => c.include_in_cost && c.child_product)
            .reduce((sum, c) => sum + (Number(c.child_product?.cost_price || 0) * Number(c.quantity || 0)), 0);

        return {
            bomCost: Math.round(bomCost),
            routingCost: Math.round(routingCost),
            logisticsCost: Math.round(logisticsCost),
            btpCost: Math.round(btpCost),
            total: Math.round(bomCost + routingCost + logisticsCost + btpCost)
        };
    }, [editingItem, boms, routings, logistics, components]);

    const currentListKey = productsQueryKey(queryState);
    const listView = resolveProductsListView({
        currentKey: currentListKey,
        loadedKey: loadedListKey,
        errorKey: listErrorKey,
        loading,
    });
    const filteredData = useMemo(
        () => (listView.showRows && loadedMonth === queryState.month ? data : []),
        [listView.showRows, loadedMonth, queryState.month, data],
    );
    const restricted = isRestrictedProductMode(queryState);
    const allowColumnCategories = PRODUCTS_API_CAPABILITIES.columnCategoryIds && !restricted;
    const printReason = restricted
        ? 'API in toàn bộ danh sách chưa hỗ trợ sản phẩm gốc hoặc lọc trùng. Hãy chọn tab khác và tắt lọc trùng.'
        : undefined;

    const changeMode = (mode: ProductViewMode, duplicates: boolean) => {
        if (isRestrictedProductMode({ viewMode: mode, duplicates })) {
            setColumnCategoryIds([]);
            if (!sanitizeProductSortField(sortField, canViewCost, true)) {
                setSortField(null);
                setSortOrder(null);
            }
        }
        setViewMode(mode);
        setDuplicateFilterActive(duplicates);
        setPage(1);
    };

    const validCategories = (category: number | null, ids: unknown[]) => {
        if (!exceedsProductCategoryLimit(category, ids)) return true;
        message.warning(`Ô Danh mục và bộ lọc cột được gộp theo điều kiện HOẶC, tối đa ${MAX_PRODUCT_CATEGORY_FILTER_IDS} danh mục khác nhau.`);
        return false;
    };

    const variantTabData = useMemo(() => {
        const seen = new Set<number>();
        const merged: any[] = [];
        for (const item of [...variantsData, ...filteredData]) {
            const id = Number(item?.id);
            if (!id || seen.has(id)) continue;
            seen.add(id);
            merged.push(item);
        }
        return merged;
    }, [variantsData, filteredData]);

    const handleTableChange = (
        pagination: TablePaginationConfig,
        filters: Record<string, FilterValue | null>,
        sorter: SorterResult<any> | SorterResult<any>[],
    ) => {
        const nextPageSize = pagination.pageSize || 20;
        const singleSorter = Array.isArray(sorter) ? sorter[0] : sorter;
        const rawField = singleSorter?.order ? String(singleSorter.field || singleSorter.columnKey || '') : '';
        const nextSortField = sanitizeProductSortField(rawField, canViewCost, restricted);
        const nextSortOrder: ProductSortOrder =
            nextSortField && (singleSorter?.order === 'ascend' || singleSorter?.order === 'descend')
                ? singleSorter.order
                : null;
        const rawCatFilter = Array.isArray(filters?.category_id) ? filters.category_id : [];
        if (allowColumnCategories && !validCategories(filterCategory, rawCatFilter)) return;
        const nextColumnCatIds = allowColumnCategories
            ? normalizeCategoryIdsFilter(rawCatFilter)
            : [];

        const sameColumnCats =
            nextColumnCatIds.length === columnCategoryIds.length &&
            nextColumnCatIds.every((id, idx) => id === columnCategoryIds[idx]);

        const conditionsChanged =
            nextPageSize !== pageSize ||
            nextSortField !== sortField ||
            nextSortOrder !== sortOrder ||
            !sameColumnCats;

        setPageSize(nextPageSize);
        setSortField(nextSortField);
        setSortOrder(nextSortOrder);
        if (allowColumnCategories) {
            setColumnCategoryIds(nextColumnCatIds);
        }
        setPage(conditionsChanged ? 1 : (pagination.current || 1));
    };


    // Helper to extract ID from Drive Link and return thumbnail URL
    const getGoogleDriveImageUrl = (link: string) => {
        if (!link) return null;
        try {
            let id = '';
            const url = new URL(link);
            if (url.hostname.includes('drive.google.com')) {
                if (url.pathname.includes('/file/d/')) {
                    const parts = url.pathname.split('/');
                    const idx = parts.indexOf('d');
                    if (idx !== -1 && idx + 1 < parts.length) {
                        id = parts[idx + 1];
                    }
                } else if (url.searchParams.has('id')) {
                    id = url.searchParams.get('id') || '';
                }
            }

            if (id) {
                // Use lh3.googleusercontent.com for high-res thumbnail that doesn't require auth for public links usually
                // or drive.google.com/thumbnail?id=ID
                return `https://drive.google.com/thumbnail?id=${id}&sz=w200`;
            }
        } catch (e) {
            return null; // Invalid URL
        }
        return link; // Return original if not a drive link (maybe direct url)
    };


    const columns = [
        {
            title: 'Ảnh', dataIndex: 'image_url', width: 80, align: 'center' as const,
            render: (link: string) => {
                const src = getGoogleDriveImageUrl(link);
                return src ? <img src={src} alt="product" style={{ width: 50, height: 50, objectFit: 'cover', borderRadius: 4 }} /> : <div style={{ width: 50, height: 50, background: '#f0f0f0', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ccc' }}><FileTextOutlined /></div>;
            }
        },
        {
            title: 'Mã (SKU)', key: 'sku', dataIndex: 'sku', width: 160, render: (t: any, r: any) => (
                <Space>
                    <Tooltip title={r.is_flagged ? "Bỏ ưu tiên" : "Đánh dấu ưu tiên hiển thị tồn kho"}>
                        {r.is_flagged ? 
                            <StarFilled style={{ color: '#faad14', cursor: 'pointer', fontSize: 16 }} onClick={canUpdate ? (e) => { e.stopPropagation(); handleToggleFlag(r); } : undefined} /> :
                            <StarOutlined style={{ color: '#d9d9d9', cursor: 'pointer', fontSize: 16 }} onClick={canUpdate ? (e) => { e.stopPropagation(); handleToggleFlag(r); } : undefined} />}
                    </Tooltip>
                    <b>{t}</b>
                </Space>
            ),
            sorter: true,
            sortOrder: sortField === 'sku' ? sortOrder : null,
        },
        {
            title: 'Tên Sản Phẩm', key: 'name', dataIndex: 'name',
            render: (t: any, r: any) => (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <Space size={4}>
                        <TagOutlined /> <b>{t}</b><CatalogInactiveTag row={r} />
                    </Space>
                    {r.duplicateMatches && r.duplicateMatches.length > 0 && (
                        <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap', marginTop: 2 }}>
                            {r.duplicateGroupLabel && (
                                <Tag color={r.duplicateGroupColor || 'blue'} style={{ fontSize: 11, padding: '0 4px', margin: 0 }}>
                                    {r.duplicateGroupLabel}
                                </Tag>
                            )}
                            <Popover
                                placement="right"
                                title={<span style={{ fontWeight: 'bold' }}>Sản phẩm tương tự với &quot;{r.sku}&quot; (≥{duplicateThreshold}%)</span>}
                                content={
                                    <div style={{ maxWidth: 440, maxHeight: 260, overflowY: 'auto' }}>
                                        <Table
                                            scroll={{ x: 'max-content' }}
                                            size="small"
                                            pagination={false}
                                            dataSource={r.duplicateMatches}
                                            rowKey={(m: any) => m.product?.id || m.product?.sku}
                                            columns={[
                                                { title: 'SKU', dataIndex: ['product', 'sku'], width: 100, render: (sku: string) => <b>{sku}</b> },
                                                { title: 'Tên sản phẩm', dataIndex: ['product', 'name'] },
                                                {
                                                    title: 'Độ giống', dataIndex: 'similarity', width: 85, align: 'right' as const,
                                                    render: (sim: number) => (
                                                        <Tag color={sim >= 0.8 ? 'red' : sim >= 0.6 ? 'orange' : 'blue'}>
                                                            {(sim * 100).toFixed(0)}%
                                                        </Tag>
                                                    )
                                                },
                                                {
                                                    title: '', key: 'act', width: 55, align: 'center' as const,
                                                    render: (_: any, m: any) => (
                                                        <Button size="small" type="link" icon={<EditOutlined />} onClick={() => openEdit(m.product)}>Sửa</Button>
                                                    )
                                                }
                                            ]}
                                        />
                                    </div>
                                }
                                trigger="hover"
                            >
                                <Tag 
                                    color={r.maxSimilarity >= 0.8 ? 'red' : r.maxSimilarity >= 0.6 ? 'orange' : 'cyan'} 
                                    style={{ cursor: 'pointer', fontSize: 11, padding: '0 4px', margin: 0 }}
                                >
                                    Trùng {(r.maxSimilarity * 100).toFixed(0)}% ({r.duplicateMatches.length} SP)
                                </Tag>
                            </Popover>
                        </div>
                    )}
                </div>
            ),
            sorter: true,
            sortOrder: sortField === 'name' ? sortOrder : null,
        },
        {
            title: 'Phân loại', key: 'category_id', dataIndex: 'category_id', width: 150,
            render: (id: number) => <Tag color="blue">{getCategoryName(id)}</Tag>,
            ...(allowColumnCategories ? {
                filters: categories.map(c => ({ text: c.name, value: c.id })),
                filteredValue: columnCategoryIds.length > 0 ? columnCategoryIds : null,
            } : {}),
        },
        {
            title: 'SP Con (Biến thể)',
            key: 'child_count',
            width: 140,
            align: 'center' as const,
            hidden: viewMode !== 'ROOT',
            render: (_: any, r: any) => {
                const count = r.childCount || (r.children ? r.children.length : 0);
                return (
                    <Tag color="geekblue" style={{ fontWeight: 600, borderRadius: 12, padding: '2px 8px' }}>
                        {count} SP con
                    </Tag>
                );
            },
        },
        {
            title: 'Giá vốn', key: 'cost_price', dataIndex: 'cost_price', width: 100, align: 'right' as const,
            render: (v: any) => v != null && !isNaN(Number(v)) ? <span style={{ fontWeight: 'bold', color: 'red' }}>{Number(v).toLocaleString()}</span> : '—',
            sorter: canViewCost && !restricted,
            sortOrder: canViewCost && sortField === 'cost_price' ? sortOrder : null,
            hidden: !canViewCost // Ẩn cột nếu không có quyền
        },
        {
            title: 'Giá bán', key: 'base_price', dataIndex: 'base_price', width: 100, align: 'right' as const,
            render: (v: number) => <span style={{ fontWeight: 'bold', color: 'green' }}>{Number(v).toLocaleString()}</span>,
            sorter: !restricted,
            sortOrder: sortField === 'base_price' ? sortOrder : null,
        },
        {
            title: 'Tồn kho thật', key: 'quantity_in_stock', dataIndex: 'quantity_in_stock', width: 90, align: 'right' as const,
            render: (v: number) => <span style={{ color: '#595959' }}>{Number(v || 0).toLocaleString()}</span>,
            sorter: !restricted,
            sortOrder: sortField === 'quantity_in_stock' ? sortOrder : null,
        },
        {
            title: 'Giá trị tồn', key: 'inventory_value', width: 100, align: 'right' as const,
            render: (r: any) => {
                if (!canViewCost) return '—';
                if (r.cost_price == null) return '—';
                const cost = Number(r.cost_price);
                const val = Number(r.quantity_in_stock || 0) * cost;
                return <span style={{ color: '#272F72' }}>{val.toLocaleString()}</span>;
            },
            hidden: !canViewCost
        },
        {
            hidden: !canViewBooking,
            title: filterMonth ? `Đã Book (${filterMonth})` : 'Đã Booking', dataIndex: 'display_booking_stock', width: 100, align: 'right' as const,
            render: (v: number, record: any) => {
                const val = Number(v || 0);
                return (
                    <span style={{ color: val > 0 ? '#fa8c16' : '#d9d9d9' }}>
                        {val.toLocaleString()}
                        {canViewBooking && val > 0 && !filterMonth && (
                            <Tooltip title="Xem danh sách đơn hàng đã book">
                                <EyeOutlined
                                    style={{ marginLeft: 6, cursor: 'pointer', color: '#272F72' }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        fetchBookingsBySku(record.sku);
                                    }}
                                />
                            </Tooltip>
                        )}
                    </span>
                );
            },
        },
        {
            hidden: !canViewBooking,
            title: filterMonth ? `Approved (${filterMonth})` : 'Approved', dataIndex: 'display_approved_booking_stock', width: 100, align: 'right' as const,
            render: (v: number, record: any) => {
                const val = Number(v || 0);
                return (
                    <span style={{ color: val > 0 ? '#52c41a' : '#d9d9d9', fontWeight: val > 0 ? 'bold' : 'normal' }}>
                        {val.toLocaleString()}
                        {canViewBooking && val > 0 && !filterMonth && (
                            <Tooltip title="Xem danh sách đơn hàng đã duyệt">
                                <EyeOutlined
                                    style={{ marginLeft: 6, cursor: 'pointer', color: '#52c41a' }}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        fetchBookingsBySku(record.sku, 'CONFIRMED');
                                    }}
                                />
                            </Tooltip>
                        )}
                    </span>
                );
            },
        },
        {
            hidden: !hasProduction,
            title: 'Khả dụng', key: 'available_stock', width: 90, align: 'right' as const,
            render: (r: any) => {
                const available = availableProductStock(r);
                return <Badge count={available} showZero overflowCount={999} style={{ backgroundColor: available > 0 ? '#52c41a' : '#faad14' }} />
            },
        },
        {
            title: '', key: 'action', width: 210, ...(isMobile ? {} : { fixed: 'right' as const }), align: 'center' as const,
            render: (_: any, r: any) => (
                <Space size="small">
                    <Tooltip title="Tìm sản phẩm có tên tương tự">
                        <Button 
                            icon={<BranchesOutlined />} 
                            size="small" 
                            style={{ color: '#fa8c16' }}
                            onClick={() => {
                                setSimilarModalTarget(r);
                                setSimilarModalThresholdInput(50);
                                setSimilarModalThreshold(50);
                            }} 
                        />
                    </Tooltip>
                    {canCreate && (
                        <Tooltip title="Tạo Biến thể mới từ Sản phẩm này">
                            <Button icon={<ForkOutlined />} size="small" type="default" onClick={() => openCreateVariant(r)} />
                        </Tooltip>
                    )}
                    {canViewCost && (
                        <Tooltip title="Tính Giá Vốn"><Button icon={<DollarOutlined />} size="small" onClick={() => handleCalculateCost(r.sku)} type="primary" ghost /></Tooltip>
                    )}
                    {canUpdate && <Button icon={<EditOutlined />} size="small" onClick={() => openEdit(r)} />}
                    <CatalogActiveButton resource="products" row={r} canUpdate={canUpdate} onChanged={refreshProducts} stockQty={r.quantity_in_stock} />
                    {canDelete && <Popconfirm title={`Xóa sản phẩm ${r.sku} — ${r.name}? Thao tác không thể hoàn tác.`} onConfirm={() => handleDelete(r.id)}><Button icon={<DeleteOutlined />} size="small" danger /></Popconfirm>}
                </Space>
            )
        }
    ];

    const handleRefreshComboDescription = () => {
        if (!components || components.length === 0) {
            message.warning('Sản phẩm này chưa có thành phần con nào');
            return;
        }

        const newDescription = components
            .filter(c => c.child_product)
            .map(c => {
                const p = c.child_product;
                if (p.customer_description) {
                    return p.customer_description;
                }
                return `- ${p.name} (x${c.quantity})`;
            })
            .join('\n\n');

        form.setFieldsValue({ customer_description: newDescription });
        message.success('Đã làm mới mô tả từ các sản phẩm con');
    };

    const handleFormValuesChange = (changedValues: any) => {
        if (changedValues.category_id !== undefined) {
            const newCategoryId = changedValues.category_id;
            const category = categories.find(c => c.id === newCategoryId);

            if (category && category.profit_margin !== undefined) {
                if (form.getFieldValue('profit_margin') !== category.profit_margin) {
                    form.setFieldsValue({ profit_margin: category.profit_margin });
                }
            } else {
                form.setFieldsValue({ profit_margin: 30 });
            }
        }
    };

    const handleCalculateAllCosts = () => {
        if (!canUpdate || !canViewBulkCost) return;
        Modal.confirm({
            title: 'Cập nhật giá toàn bộ sản phẩm?',
            content: 'Hệ thống sẽ tính toán lại giá vốn cho TẤT CẢ sản phẩm (bao gồm cả Combo). Quá trình này có thể mất vài phút.',
            okText: 'Đồng ý cập nhật',
            cancelText: 'Hủy',
            onOk: async () => {
                const hide = message.loading('Đang tính toán lại toàn bộ giá...', 0);
                try {
                    const res = await api.post(`/products/calculate-all-costs`);
                    hide();
                    message.success(`Cập nhật thành công! Đã xử lý ${res.data.count} sản phẩm.`);
                    refreshProducts();
                } catch (e) {
                    hide();
                    message.error('Lỗi khi cập nhật giá hàng loạt.');
                }
            }
        });
    };

    const handleSyncBookingStocks = () => {
        if (!canViewBooking || !canSyncBooking || !canViewCost) return;
        Modal.confirm({
            title: 'Đồng bộ toàn bộ tồn kho booking?',
            content: 'Hệ thống sẽ tính toán lại tồn kho Đã Book và Approved cho tất cả sản phẩm dựa trên các đơn đặt hàng hiện tại. Bạn có chắc chắn muốn chạy?',
            okText: 'Đồng ý đồng bộ',
            cancelText: 'Hủy',
            onOk: async () => {
                const hide = message.loading('Đang đồng bộ số liệu...', 0);
                try {
                    const res = await api.post(`/planning/sync-booking-stock`);
                    hide();
                    message.success(res.data?.message || 'Đồng bộ thành công!');
                    refreshProducts();
                } catch (e) {
                    hide();
                    message.error('Lỗi khi đồng bộ booking stock.');
                }
            }
        });
    };

    const printAccessRef = useRef({ canViewCost, showBookingColumns });
    const printControllerRef = useRef<AbortController | null>(null);
    useLayoutEffect(() => {
        printAccessRef.current = { canViewCost, showBookingColumns };
    }, [canViewCost, showBookingColumns]);

    useLayoutEffect(() => {
        const controller = new AbortController();
        printControllerRef.current = controller;
        return () => controller.abort();
    }, [canViewCost, canViewProduction, hasProduction, entLoading]);

    const buildPrintHtml = (
        rows: any[], option: 1 | 2,
        { canViewCost, showBookingColumns }: typeof printAccessRef.current,
    ) => {
        return `
            <!DOCTYPE html>
            <html>
            <head>
                <title>In Danh Sách Sản Phẩm</title>
                <style>
                    @page { size: landscape; margin: 8mm 10mm 8mm 10mm; }
                    * { box-sizing: border-box; }
                    body { 
                        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; 
                        font-size: 12px; 
                        color: #333; 
                        margin: 0;
                        padding: 10px;
                        -webkit-print-color-adjust: exact !important; 
                        print-color-adjust: exact !important; 
                    }
                    @media print {
                        body { padding: 0 !important; }
                    }
                    h2 { text-align: center; margin-bottom: 15px; text-transform: uppercase; }
                    table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
                    th, td { border: 1px solid #000; padding: 6px 8px; text-align: left; vertical-align: middle; }
                    th { background-color: #f0f0f0; font-weight: bold; text-align: center; }
                    .text-right { text-align: right; }
                    .text-center { text-align: center; }
                    .product-img { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; }
                    .empty-note { min-width: 130px; }
                </style>
            </head>
            <body>
                <h2>Danh Sách Sản Phẩm</h2>
                <table>
                    <thead>
                        <tr>
                            <th>STT</th>
                            <th>Ảnh</th>
                            <th>Mã (SKU)</th>
                            <th>Tên Sản Phẩm</th>
                            ${option === 1 && canViewCost ? '<th>Giá vốn</th>' : ''}
                            ${option === 1 ? '<th>Giá bán</th>' : ''}
                            <th>Tồn kho thật</th>
                            ${option === 1 && canViewCost ? '<th>Giá trị tồn</th>' : ''}
                            ${showBookingColumns ? '<th>Đã Booking</th>\n                            <th>Approved</th>' : ''}
                            ${hasProduction ? '<th>Khả dụng</th>' : ''}
                            <th class="empty-note">Ghi chú</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows.map((item, index) => {
                            const available = availableProductStock(item);
                            const inventoryValue = item.cost_price != null ? Number(item.quantity_in_stock || 0) * Number(item.cost_price) : 0;
                            const rawSrc = getGoogleDriveImageUrl(item.image_url);
                            const src = sanitizePrintImageUrl(rawSrc);
                            const imgHtml = src ? `<img src="${escapeHtml(src)}" class="product-img" />` : '';
                            
                            return `
                            <tr>
                                <td class="text-center">${index + 1}</td>
                                <td class="text-center">${imgHtml}</td>
                                <td><b>${escapeHtml(item.sku || '')}</b></td>
                                <td>${escapeHtml(item.name || '')}</td>
                                ${option === 1 && canViewCost ? `<td class="text-right">${item.cost_price != null ? Number(item.cost_price).toLocaleString() : '—'}</td>` : ''}
                                ${option === 1 ? `<td class="text-right">${item.base_price != null ? Number(item.base_price).toLocaleString() : '—'}</td>` : ''}
                                <td class="text-right">${Number(item.quantity_in_stock || 0).toLocaleString()}</td>
                                ${option === 1 && canViewCost ? `<td class="text-right">${item.cost_price != null ? inventoryValue.toLocaleString() : '—'}</td>` : ''}
                                ${showBookingColumns ? `<td class="text-right">${Number(item.display_booking_stock || 0).toLocaleString()}</td>
                                <td class="text-right">${Number(item.display_approved_booking_stock || 0).toLocaleString()}</td>` : ''}
                                ${hasProduction ? `<td class="text-right">${available.toLocaleString()}</td>` : ''}
                                <td></td>
                            </tr>
                            `;
                        }).join('')}
                    </tbody>
                </table>
            </body>
            </html>
        `;
    };

    const handlePrint = async (option: 1 | 2) => {
        if (restricted) return;
        const signal = printControllerRef.current?.signal;
        if (!signal || signal.aborted) return;
        const printWindow = window.open('', '_blank');
        if (!printWindow) {
            message.error('Trình duyệt đã chặn popup. Vui lòng cho phép popup để in.');
            return;
        }

        const cancelPrint = () => printWindow.close();
        signal.addEventListener('abort', cancelPrint, { once: true });
        let rawRows: any[] = filteredData;
        if (PRODUCTS_API_CAPABILITIES.printExportApi) {
            printWindow.document.write('<p style="font-family:sans-serif;padding:16px">Đang tải dữ liệu in...</p>');
            try {
                const priceMode = resolveProductPrintPriceMode(option, canViewCost);
                const res = await api.get('/products/export', {
                    params: buildProductPrintParams(queryState, priceMode, PRODUCTS_API_CAPABILITIES, { canViewCost }),
                    signal,
                });
                if (signal.aborted) return;
                const parsed = parseProductExportRows(res.data);
                if (!parsed) {
                    signal.removeEventListener('abort', cancelPrint);
                    printWindow.close();
                    message.error('Dữ liệu in không hợp lệ. Cần danh sách sản phẩm dạng mảng hoặc trường items dạng mảng.');
                    return;
                }
                rawRows = parsed;
            } catch (e: any) {
                signal.removeEventListener('abort', cancelPrint);
                if (signal.aborted) return;
                printWindow.close();
                message.error(e?.response?.data?.message || 'Lỗi tải dữ liệu in danh sách sản phẩm.');
                return;
            }
        } else if (total > filteredData.length) {
            message.info('API in toàn tập (/products/export) chưa bật trên nhánh hiện tại; đang in trang hiện tại.');
        }

        const access = printAccessRef.current;
        if (signal.aborted || printWindow.closed || access.canViewCost !== canViewCost || access.showBookingColumns !== showBookingColumns) {
            signal.removeEventListener('abort', cancelPrint);
            printWindow.close();
            return;
        }
        const rowsToPrint = rawRows;
        const tableHTML = buildPrintHtml(rowsToPrint, option, access);
        printWindow.document.open();
        printWindow.document.write(tableHTML);
        printWindow.document.close();
        printWindow.focus();
        
        setTimeout(() => {
            signal.removeEventListener('abort', cancelPrint);
            if (!signal.aborted && !printWindow.closed) printWindow.print();
        }, 1000);
    };

    const printMenuProps: MenuProps = {
        items: [
            { key: '1', label: 'In tất cả các cột', onClick: () => handlePrint(1) },
            { key: '2', label: 'In ẩn giá vốn/giá bán', onClick: () => handlePrint(2) },
        ],
    };

    return (
        <Card
            bodyStyle={{ padding: isMobile ? '8px 12px' : undefined }}
            title={<span style={{ fontSize: isMobile ? 14 : 16 }}>Sản Phẩm</span>}
            extra={
                isMobile ? (
                    <Space size={4}>
                        <Input placeholder="Tìm..." prefix={<SearchOutlined />} value={searchText} onChange={e => setSearchText(e.target.value)} style={{ width: 120 }} allowClear />
                        <Tooltip title={duplicateFilterActive ? "Tắt lọc trùng" : "Lọc trùng tên SP"}>
                            <Button 
                                type={duplicateFilterActive ? 'primary' : 'default'} 
                                danger={duplicateFilterActive} 
                                icon={<BranchesOutlined />} 
                                onClick={() => changeMode(viewMode, !duplicateFilterActive)}
                            />
                        </Tooltip>
                        <Tooltip title={printReason}>
                            <span>
                                <Dropdown disabled={restricted} menu={printMenuProps} placement="bottomRight" trigger={['click']}>
                                    <Button disabled={restricted} icon={<PrinterOutlined />} />
                                </Dropdown>
                            </span>
                        </Tooltip>
                        <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingItem(null); setVariantsData([]); form.resetFields(); setIsModalOpen(true); setActiveTab('1') }} />
                    </Space>
                ) : (
                    <Space wrap style={{ rowGap: 10 }}>
                        <Button
                            type={duplicateFilterActive ? 'primary' : 'default'}
                            danger={duplicateFilterActive}
                            icon={<BranchesOutlined />}
                            onClick={() => changeMode(viewMode, !duplicateFilterActive)}
                            style={{ fontWeight: duplicateFilterActive ? 'bold' : 'normal' }}
                        >
                            {duplicateFilterActive ? 'Đang lọc trùng' : 'Lọc trùng tên SP'}
                            {summary.duplicate_count > 0 && (
                                <Badge
                                    count={summary.duplicate_count}
                                    overflowCount={999}
                                    style={{
                                        backgroundColor: duplicateFilterActive ? '#fff' : '#f5222d',
                                        color: duplicateFilterActive ? '#ff4d4f' : '#fff',
                                        marginLeft: 6,
                                        boxShadow: 'none'
                                    }}
                                />
                            )}
                        </Button>
                        <Select
                            placeholder="Danh mục"
                            allowClear
                            value={filterCategory}
                            onChange={(val) => {
                                if (!validCategories(val ?? null, columnCategoryIds)) return;
                                setFilterCategory(val ?? null);
                                setPage(1);
                            }}
                            style={{ width: 250 }}
                            options={categories.map(c => ({ label: c.name, value: c.id }))}
                            showSearch
                            optionFilterProp="label"
                        />
                        <Select
                            value={filterType}
                            onChange={(val) => { setFilterType(val); setPage(1); }}
                            style={{ width: 150 }}
                            options={[
                                { label: 'Tất cả loại SP', value: 'ALL' },
                                { label: 'Sản phẩm thường', value: 'STANDARD' },
                                { label: 'Combo', value: 'COMBO' },
                            ]}
                        />
                        {hasProduction && <DatePicker
                            picker="month"
                            format="YYYY-MM"
                            placeholder="Lọc Booking (Tháng/Năm)"
                            disabled={!canViewBooking}
                            title={!canViewBooking ? 'Cần quyền PRODUCTION:view để lọc booking.' : undefined}
                            onChange={date => {
                                setFilterMonth(date?.format('YYYY-MM') ?? null);
                                setPage(1);
                            }}
                            allowClear
                            style={{ width: 220 }}
                        />}
                        <Input placeholder="Tìm kiếm SKU/Tên..." prefix={<SearchOutlined />} value={searchText} onChange={e => setSearchText(e.target.value)} style={{ width: 250 }} allowClear />
                        {canUpdate && canViewBulkCost && <Button icon={<SyncOutlined />} onClick={handleCalculateAllCosts}>Cập nhật tất cả giá</Button>}
                        {canViewBooking && canViewCost && canSyncBooking && <Button icon={<SyncOutlined />} onClick={handleSyncBookingStocks}>Đồng bộ Booking Stock</Button>}
                        <Tooltip title={printReason}>
                            <span>
                                <Dropdown disabled={restricted} menu={printMenuProps} placement="bottomRight">
                                    <Button disabled={restricted} icon={<PrinterOutlined />}>In DS</Button>
                                </Dropdown>
                            </span>
                        </Tooltip>
                        <ShowInactiveSwitch checked={showInactive} onChange={(checked) => { setShowInactive(checked); setPage(1); }} />
                        {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => { setEditingItem(null); setVariantsData([]); form.resetFields(); setIsModalOpen(true); setActiveTab('1') }}>Thêm Mới</Button>}
                    </Space>
                )
            }
        >
            {duplicateFilterActive && (
                <Card 
                    size="small" 
                    style={{ 
                        marginBottom: 16, 
                        background: '#fffbe6', 
                        borderColor: '#ffe58f',
                        borderRadius: 8,
                        boxShadow: '0 2px 8px rgba(250, 140, 22, 0.15)'
                    }}
                >
                    <Row gutter={[16, 12]} align="middle">
                        <Col xs={24} md={10}>
                            <Space align="center" style={{ width: '100%', flexWrap: 'wrap' }}>
                                <span style={{ fontWeight: 'bold', whiteSpace: 'nowrap' }}>
                                    <BranchesOutlined style={{ color: '#fa8c16', marginRight: 4 }} />
                                    Ngưỡng tương đồng:
                                </span>
                                <Slider
                                    min={30}
                                    max={100}
                                    step={5}
                                    value={duplicateThresholdInput}
                                    onChange={(v) => { setDuplicateThresholdInput(v); }}
                                    style={{ width: 140, display: 'inline-block', margin: '0 8px' }}
                                />
                                <InputNumber
                                    min={30}
                                    max={100}
                                    step={5}
                                    value={duplicateThresholdInput}
                                    onChange={v => { setDuplicateThresholdInput(v || 50); }}
                                    formatter={v => `${v}%`}
                                    parser={v => Number(v?.replace('%', '') || 50)}
                                    style={{ width: 75 }}
                                    size="small"
                                />
                            </Space>
                        </Col>
                        <Col xs={24} md={8}>
                            <Space size={4} wrap>
                                <span style={{ fontSize: 12, color: '#8c8c8c', marginRight: 4 }}>Chọn nhanh:</span>
                                {[50, 60, 70, 80, 90, 100].map(val => (
                                    <Tag.CheckableTag
                                        key={val}
                                        checked={duplicateThresholdInput === val}
                                        onChange={() => { setDuplicateThresholdInput(val); setDuplicateThreshold(val); setPage(1); }}
                                        style={{ 
                                            border: duplicateThresholdInput === val ? '1px solid #fa8c16' : '1px solid #d9d9d9',
                                            background: duplicateThresholdInput === val ? '#fa8c16' : '#fff',
                                            color: duplicateThresholdInput === val ? '#fff' : '#595959',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        {val === 100 ? '100% (Tuyệt đối)' : `${val}%`}
                                    </Tag.CheckableTag>
                                ))}
                            </Space>
                        </Col>
                        <Col xs={24} md={6} style={{ textAlign: isMobile ? 'left' : 'right' }}>
                            <Space>
                                <Checkbox
                                    checked={duplicateSameCategoryOnly}
                                    onChange={e => { setDuplicateSameCategoryOnly(e.target.checked); setPage(1); }}
                                >
                                    Cùng danh mục
                                </Checkbox>
                                <Button 
                                    size="small" 
                                    icon={<CloseCircleOutlined />} 
                                    onClick={() => { setDuplicateFilterActive(false); setPage(1); }}
                                >
                                    Tắt lọc
                                </Button>
                            </Space>
                        </Col>
                        <Col span={24}>
                            <Alert
                                type={summary.duplicate_count > 0 ? "warning" : "info"}
                                showIcon
                                message={
                                    <span>
                                        Phát hiện <b>{summary.duplicate_count}</b> sản phẩm thuộc <b>{summary.group_count}</b> nhóm có tên tương tự nhau (Độ tương đồng ≥ <b>{duplicateThreshold}%</b>).
                                        {summary.duplicate_count > 0 && " Các sản phẩm cùng nhóm được tự động gom cạnh nhau để tiện đối chiếu."}
                                    </span>
                                }
                                style={{ padding: '6px 12px' }}
                            />
                        </Col>
                    </Row>
                </Card>
            )}

            <Tabs
                activeKey={viewMode}
                onChange={key => changeMode(key as ProductViewMode, duplicateFilterActive)}
                size={isMobile ? 'small' : 'middle'}
                items={[
                    { key: 'MAIN', label: <span><AppstoreOutlined /> {isMobile ? 'SP' : 'Danh Sách Sản Phẩm'}</span> },
                    { key: 'FLAGGED', label: <span><StarFilled style={{ color: '#faad14' }} /> {isMobile ? 'Ưu tiên' : 'Sản Phẩm Ưu Tiên'}</span> },
                    ...(hasProduction ? [{ key: 'SEMI', label: <span><BuildOutlined /> {isMobile ? 'BOM' : 'Bán Thành Phẩm (BOM)'}</span> }] : []),
                    { 
                        key: 'ROOT', 
                        label: (
                            <span>
                                <ApartmentOutlined /> {isMobile ? 'Gốc' : 'Sản Phẩm Gốc'}
                                <Badge 
                                    count={summary.root_count} 
                                    overflowCount={999} 
                                    style={{ marginLeft: 6, backgroundColor: '#108ee9' }} 
                                />
                            </span>
                        ) 
                    }
                ]}
                style={{ marginBottom: 16 }}
            />
            {listView.showError && (
                <Alert
                    type="error"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Không tải được danh sách sản phẩm cho bộ lọc/trang này."
                    action={<Button size="small" loading={loading} onClick={refreshProducts}>Thử lại</Button>}
                />
            )}
            <Table
                dataSource={filteredData}
                columns={columns.filter(c => !c.hidden)} 
                rowKey="id" 
                loading={loading}
                size="middle" 
                bordered
                scroll={{ x: 'max-content', y: 'calc(100vh - 300px)' }} 
                onChange={handleTableChange}
                expandable={viewMode === 'ROOT' ? {
                    expandedRowKeys,
                    onExpand: handleExpandRootRow,
                    expandedRowRender: (record: any) => {
                        const rootId = Number(record.id);
                        const cacheKey = buildDescendantsCacheKey(rootId, showInactive);
                        const cachedDescendants = descendantsCache[cacheKey];
                        if (descendantsLoading[cacheKey] && !cachedDescendants) {
                            return (
                                <div style={{ margin: '6px 0 10px 48px', padding: '12px 16px', background: '#fafafa', borderRadius: 8 }}>
                                    <Spin size="small" /> Đang tải danh sách sản phẩm con...
                                </div>
                            );
                        }
                        return (
                            <RootProductChildrenTable 
                                rootProduct={{ ...record, descendants: cachedDescendants || [] }} 
                                onEditChild={openEdit} 
                                canViewCost={canViewCost}
                            />
                        );
                    },
                    rowExpandable: (record: any) => (record.childCount || 0) > 0 || (record.totalDescendantCount || 0) > 0
                } : undefined}
                pagination={{
                    current: page,
                    pageSize,
                    total,
                    showSizeChanger: true,
                    pageSizeOptions: ['20', '50', '100'],
                    showTotal: (t) => `Tổng số ${t} sản phẩm`
                }}
            />

            <Modal title={editingItem ? `Cập nhật: ${editingItem.sku}` : "Thêm Sản Phẩm Mới"}
                open={isModalOpen}
                onCancel={() => { detailTrackerRef.current.abort(); setVariantsData([]); setIsModalOpen(false); }}
                onOk={() => {
                    if (activeTab === '1') { form.submit(); } else { detailTrackerRef.current.abort(); setVariantsData([]); setIsModalOpen(false); }
                }}
                width={productModalWidth}
                okText={editingItem ? "Lưu Thông Tin Chung" : "Tạo Sản Phẩm & Tiếp tục"}
            >
                <Tabs activeKey={activeTab} onChange={setActiveTab} items={[
                    {
                        key: '1', label: <span><BuildOutlined /> Thông Tin Chung</span>,
                        children: (
                            <Form form={form} layout="vertical" onFinish={handleSave} initialValues={{ is_active: true }} onValuesChange={handleFormValuesChange}>
                                <Row gutter={16}>
                                    <Col xs={24} md={8}>
                                        <Form.Item name="sku" label="Mã Sản Phẩm (SKU)" rules={[{ required: true }]}><Input /></Form.Item>
                                        <Form.Item name="name" label="Tên Sản Phẩm" rules={[{ required: true }]}><Input /></Form.Item>
                                        <SimilarNameWarning form={form} editingItem={editingItem} showInactive={showInactive} />
                                        <Row gutter={16}>
                                            <Col xs={24} sm={12}><Form.Item name="unit" label="ĐVT"><Input /></Form.Item></Col>
                                            <Col xs={24} sm={12}><Form.Item name="is_active" label="Trạng thái"><Select><Option value={true}>Hoạt động</Option><Option value={false}>Ngừng bán</Option></Select></Form.Item></Col>
                                        </Row>
                                        <Form.Item name="category_id" label="Phân loại"><Select showSearch optionFilterProp="label" options={categories.map(c => ({ label: c.name, value: c.id }))} /></Form.Item>
                                    </Col>

                                    <Col xs={24} md={8}>
                                        <Divider orientation="left">Thông tin Giá & Tồn</Divider>
                                        <Form.Item label="Link hình ảnh (Google Drive)" tooltip="Paste link chia sẻ (Public) từ Google Drive. Hệ thống sẽ tự tạo thumbnail.">
                                            <Space.Compact style={{ width: '100%' }}>
                                                <Form.Item name="image_url" noStyle>
                                                    <Input prefix={<LinkOutlined />} placeholder="https://drive.google.com/..." allowClear />
                                                </Form.Item>
                                                <Button icon={<FolderOpenOutlined />} onClick={async () => {
                                                    try {
                                                        const res = await api.get(`/system/config/SALES_SHARED_DRIVE_LINK`);
                                                        const link = res.data?.value || 'https://drive.google.com/drive/u/0/';
                                                        window.open(link, '_blank');
                                                    } catch {
                                                        message.error('Không tìm thấy link cấu hình!');
                                                        window.open('https://drive.google.com/drive/u/0/', '_blank');
                                                    }
                                                }}>Mở Kho Ảnh</Button>
                                            </Space.Compact>
                                        </Form.Item>

                                        <Form.Item shouldUpdate={(prev, curr) => prev.image_url !== curr.image_url}>
                                            {({ getFieldValue }) => {
                                                const url = getFieldValue('image_url');
                                                const src = getGoogleDriveImageUrl(url);
                                                return src ? (
                                                    <div style={{ textAlign: 'center', marginBottom: 20 }}>
                                                        <img src={src} alt="Preview" style={{ maxWidth: '100%', maxHeight: 200, borderRadius: 8, border: '1px solid #d9d9d9' }} />
                                                    </div>
                                                ) : null;
                                            }}
                                        </Form.Item>

                                        <Form.Item name="base_price" label="Giá bán (Chưa KM)"><InputNumber style={{ width: '100%' }} addonAfter="₫" formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} /></Form.Item>

                                        {canViewCost && (
                                            <>
                                                <Form.Item 
                                                    name="cost_price" 
                                                    label="Giá vốn (Hệ thống tính)" 
                                                    tooltip="Hệ thống tính tự động = Tab BOM + Tab Gia Công + Tab Logistic & Khác (và BTP nếu được chọn tính vào giá). Click biểu tượng để tính lại."
                                                    style={{ marginBottom: editingItem ? 8 : 24 }}
                                                >
                                                    <InputNumber 
                                                        style={{ width: '100%' }} 
                                                        addonAfter={
                                                            <Tooltip title="Tính lại Giá vốn (BOM + Gia công + Logistics + BTP manual nếu có)">
                                                                <SyncOutlined onClick={() => handleCalculateCost(form.getFieldValue('sku'))} style={{ cursor: 'pointer' }} />
                                                            </Tooltip>
                                                        } 
                                                        formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} 
                                                        disabled 
                                                    />
                                                </Form.Item>
                                                {hasProduction && editingItem && (
                                                    <div style={{ background: '#f5f5f5', padding: '6px 10px', borderRadius: 6, marginBottom: 16, fontSize: 12 }}>
                                                        <div style={{ color: '#595959', marginBottom: 2 }}>
                                                            <b>Phân rã giá vốn:</b>
                                                        </div>
                                                        <Space size={4} wrap>
                                                            <Tag color="cyan">BOM: {currentCostBreakdown.bomCost.toLocaleString()} ₫</Tag>
                                                            <span>+</span>
                                                            <Tag color="geekblue">Gia công: {currentCostBreakdown.routingCost.toLocaleString()} ₫</Tag>
                                                            <span>+</span>
                                                            <Tag color="purple">Logistics: {currentCostBreakdown.logisticsCost.toLocaleString()} ₫</Tag>
                                                            {currentCostBreakdown.btpCost > 0 && (
                                                                <>
                                                                    <span>+</span>
                                                                    <Tag color="magenta">BTP (Manual): {currentCostBreakdown.btpCost.toLocaleString()} ₫</Tag>
                                                                </>
                                                            )}
                                                        </Space>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        {canViewCost && (
                                            <Form.Item name="profit_margin" label="Lợi nhuận mong muốn (%)" tooltip="Lấy từ Danh mục nếu tạo mới, có thể override tại đây"><InputNumber style={{ width: '100%' }} addonAfter="%" min={0} max={99} /></Form.Item>
                                        )}
                                        <Form.Item name="quantity_in_stock" label="Tồn kho"><InputNumber style={{ width: '100%' }} disabled /></Form.Item>
                                        {editingItem?.product_type !== 'COMBO' && (
                                            <Form.Item name="min_stock" label="Tồn tối thiểu" extra={MIN_STOCK_HINT}>
                                                <InputNumber style={{ width: '100%' }} min={0} precision={2} />
                                            </Form.Item>
                                        )}
                                    </Col>

                                    <Col xs={24} md={8}>
                                        <Divider orientation="left"><FileTextOutlined /> Mô tả & Thông tin chi tiết</Divider>
                                        <Form.Item 
                                            name="customer_description" 
                                            label={
                                                <Space>
                                                    Mô tả Khách hàng/Bán hàng
                                                    {editingItem?.product_type === 'COMBO' && (
                                                        <Tooltip title="Làm mới mô tả từ sản phẩm con">
                                                            <SyncOutlined 
                                                                onClick={handleRefreshComboDescription} 
                                                                style={{ color: '#272F72', cursor: 'pointer' }} 
                                                            />
                                                        </Tooltip>
                                                    )}
                                                </Space>
                                            }
                                            tooltip="Hiển thị trên Báo giá, SO, Phiếu giao hàng"
                                        >
                                            <TextArea rows={3} placeholder="Mô tả thương mại, chất liệu cơ bản, v.v." />
                                        </Form.Item>
                                        <Form.Item name="processing_description" label="Mô tả Gia công/Sản xuất" tooltip="Hiển thị trên PO Gia công, Lệnh sản xuất"><TextArea rows={3} placeholder="Yêu cầu kỹ thuật, chi tiết may/cắt, v.v." /></Form.Item>
                                        <Form.Item name="vat_description" label="Mô tả VAT" tooltip="Hiển thị trên đơn hàng để xuất hóa đơn"><TextArea rows={2} placeholder="Mô tả xuất hóa đơn..." /></Form.Item>

                                        {/* BIẾN THỂ: Luôn hiển thị để cho phép thêm/sửa thuộc tính */}
                                        <>
                                            <Divider orientation="left"><ForkOutlined /> Thuộc tính Biến thể</Divider>
                                            <Row gutter={10}>
                                                <Col xs={24} sm={12}><Form.Item name={['attributes', 'front_color']} label="Màu sắc (Mặt trước)"><Input /></Form.Item></Col>
                                                <Col xs={24} sm={12}><Form.Item name={['attributes', 'back_color']} label="Màu sắc (Mặt sau)"><Input /></Form.Item></Col>
                                                <Col xs={24} sm={12}><Form.Item name={['attributes', 'size']} label="Kích thước"><Input /></Form.Item></Col>
                                                <Col xs={24} sm={12}><Form.Item name={['attributes', 'logo']} label="Logo (Hình in/Thêu)"><Input /></Form.Item></Col>
                                                <Col xs={24} sm={12}><Form.Item name={['attributes', 'design']} label="Design (Thiết kế)"><Input /></Form.Item></Col>
                                            </Row>
                                        </>
                                    </Col>
                                </Row>
                            </Form>
                        )
                    },
                    {
                        key: '2', label: <span><AppstoreOutlined /> BOM (Nguyên liệu)</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductBOMTab
                                editingItem={editingItem}
                                boms={boms}
                                materials={materials}
                                materialState={materialState}
                                fetchDetailData={fetchDetailData}
                                setBoms={setBoms}
                            />
                        )
                    },
                    {
                        key: '3', label: <span><ExperimentOutlined /> Quy Trình Gia Công</span>,
                        disabled: !editingItem,
                        children: (
                            <>
                            {processError && <p>{processError}</p>}
                            <ProductRoutingTab
                                editingItem={editingItem}
                                routings={routings}
                                suppliers={suppliers}
                                supplierState={supplierState}
                                processes={processes}
                                processState={{ loading: processLoading, error: processError }}
                                searchingProcesses={!canViewProduction && !!processSearch.trim()}
                                onProcessSearch={canViewProduction ? undefined : setProcessSearch}
                                fetchDetailData={fetchDetailData}
                                setRoutings={setRoutings}
                            />
                            </>
                        )
                    },
                    {
                        key: '7', label: <span><ScissorOutlined /> Sơ đồ & Định mức</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductPatternTab editingItem={editingItem} />
                        )
                    },
                    // --- MỚI: TAB LOGISTICS ---
                    {
                        key: '4', label: <span><SendOutlined /> Logistics & Khác</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductLogisticsTab
                                editingItem={editingItem}
                                logistics={logistics}
                                fetchDetailData={fetchDetailData}
                                setLogistics={setLogistics}
                            />
                        )
                    },
                    // --- MỚI: TAB BÁN THÀNH PHẨM ---
                    {
                        key: '8', label: <span><AppstoreOutlined /> Bán Thành Phẩm</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductSemiFinishedTab
                                editingItem={editingItem}
                                materials={materials}
                                fetchDetailData={fetchDetailData}
                                components={components}
                                boms={boms}
                            />
                        )
                    },
                    // --------------------------
                    // --------------------------
                    {
                        key: '5', label: <span><HistoryOutlined /> Lịch Sử Bán Hàng</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductSalesHistoryTab editingItem={editingItem} />
                        )
                    },
                    {
                        key: '6',
                        label: <span><SyncOutlined /> Quản lý Biến thể</span>,
                        disabled: !editingItem,
                        children: (
                            <ProductVariantsTab
                                editingItem={editingItem}
                                data={variantTabData}
                                fetchData={refreshProducts}
                                fetchDetailData={fetchDetailData}
                            />
                        )
                    }
                ].filter(tab => hasProduction || !['2', '3', '8'].includes(tab.key))} />
            </Modal>

            <Modal
                title={`Tạo Biến thể mới từ ${baseProductForVariant?.sku}`}
                open={isVariantModalOpen}
                onCancel={() => setIsVariantModalOpen(false)}
                okText="Tạo & Sao chép BOM"
                onOk={() => variantForm.submit()}
                destroyOnClose={true}
                width={variantAndBookingModalWidth}
            >
                <Form form={variantForm} layout="vertical" onFinish={handleCreateVariant} initialValues={{ base_sku: baseProductForVariant?.sku }}>
                    <Form.Item name="base_sku" label="SKU Gốc" ><Input disabled /></Form.Item>
                    <Divider />
                    <Row gutter={16}>
                        <Col xs={24} sm={12}>
                            <Form.Item name="variant_sku_suffix" label="Hậu tố SKU Biến thể" rules={[{ required: true, message: 'Nhập hậu tố SKU (VD: RED)' }]}>
                                <Input addonBefore={baseProductForVariant?.sku} addonAfter='_' placeholder="VD: RED, L" />
                            </Form.Item>
                        </Col>
                        <Col xs={24} sm={12}>
                            <Form.Item name="variant_name_suffix" label="Hậu tố Tên Biến thể">
                                <Input addonBefore={baseProductForVariant?.name + ' '} placeholder="VD: Đỏ, Size L" />
                            </Form.Item>
                        </Col>
                    </Row>
                    <Divider orientation="left">Thuộc tính Biến thể</Divider>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}><Form.Item name="front_color" label="Màu sắc (Mặt trước)"><Input placeholder="VD: Đỏ, Xanh Navy" /></Form.Item></Col>
                        <Col xs={24} sm={12}><Form.Item name="back_color" label="Màu sắc (Mặt sau)"><Input placeholder="VD: Đen, Trắng" /></Form.Item></Col>
                    </Row>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}><Form.Item name="size" label="Kích thước (Size)"><Input placeholder="VD: L, 40x60cm" /></Form.Item></Col>
                        <Col xs={24} sm={12}><Form.Item name="logo" label="Logo (Hình in/Thêu)"><Input placeholder="VD: Logo ngực trái, In Pet" /></Form.Item></Col>
                    </Row>
                    <Row gutter={16}>
                        <Col xs={24} sm={12}><Form.Item name="design" label="Design (Thiết kế)"><Input placeholder="VD: Mẫu A, Hình in rồng" /></Form.Item></Col>
                    </Row>
                </Form>
            </Modal>

            {/* Booking Detail Modal */}
            <Modal
                title={`Danh sách đơn hàng ${bookingDetailFilter === 'CONFIRMED' ? 'đã duyệt (Approved)' : 'đã book'} - ${bookingDetailSku}`}
                open={canViewBooking && bookingDetailModalOpen}
                onCancel={closeBookingDetail}
                footer={null}
                width={variantAndBookingModalWidth}
            >
                <Table
                    dataSource={bookingDetailData}
                    loading={bookingDetailLoading}
                    rowKey="id"
                    size="small"
                    pagination={false}
                    scroll={{ y: 350 }}
                    columns={[
                        { title: 'Mã SO', dataIndex: 'order_code', render: (t: string) => <b>{t}</b> },
                        { title: 'Khách hàng', dataIndex: 'customer_name' },
                        { title: 'SL Book', dataIndex: 'booked_quantity', align: 'center' as const, render: (v: number) => Number(v || 0).toLocaleString() },
                        {
                            title: 'Trạng thái', dataIndex: 'booking_status', align: 'center' as const,
                            render: (s: string) => {
                                if (s === 'CONFIRMED') return <Tag color="green">Đã duyệt</Tag>;
                                if (s === 'TEMPORARY') return <Tag color="orange">Chờ duyệt</Tag>;
                                return <Tag>{s}</Tag>;
                            }
                        },
                        { title: 'Mã KH SX', dataIndex: 'plan_code' },
                        { title: 'NV Sale', dataIndex: 'assigned_to_name' },
                    ]}
                />
            </Modal>

            {/* Modal Tìm kiếm Sản phẩm có tên tương tự */}
            <Modal
                title={
                    <Space>
                        <BranchesOutlined style={{ color: '#fa8c16' }} />
                        <span>Sản phẩm có tên tương tự với: <b>[{similarModalTarget?.sku}] {similarModalTarget?.name}</b></span>
                    </Space>
                }
                open={!!similarModalTarget}
                onCancel={() => setSimilarModalTarget(null)}
                footer={[
                    <Button key="close" type="primary" onClick={() => setSimilarModalTarget(null)}>
                        Đóng
                    </Button>
                ]}
                width={similarProductsModalWidth}
            >
                {similarModalTarget && (
                    <div>
                        <Row gutter={[16, 12]} align="middle" style={{ marginBottom: 16, background: '#f5f5f5', padding: '10px 14px', borderRadius: 6 }}>
                            <Col xs={24} md={12}>
                                <Space align="center" style={{ width: '100%', flexWrap: 'wrap' }}>
                                    <span style={{ fontWeight: 'bold' }}>Ngưỡng tương đồng:</span>
                                    <Slider
                                        min={30}
                                        max={100}
                                        step={5}
                                        value={similarModalThresholdInput}
                                        onChange={setSimilarModalThresholdInput}
                                        style={{ width: 140, display: 'inline-block', margin: '0 8px' }}
                                    />
                                    <Tag color="blue">{similarModalThresholdInput}%</Tag>
                                </Space>
                            </Col>
                            <Col xs={24} md={12} style={{ textAlign: isMobile ? 'left' : 'right' }}>
                                <Space size={4} wrap>
                                    {[50, 60, 70, 80, 90, 100].map(val => (
                                        <Tag.CheckableTag
                                            key={val}
                                            checked={similarModalThresholdInput === val}
                                            onChange={() => {
                                                setSimilarModalThresholdInput(val);
                                                setSimilarModalThreshold(val);
                                            }}
                                        >
                                            {val === 100 ? '100%' : `${val}%`}
                                        </Tag.CheckableTag>
                                    ))}
                                </Space>
                            </Col>
                        </Row>

                        <>
                            <div style={{ marginBottom: 8, color: '#595959', fontSize: 13 }}>
                                Tìm thấy <b>{similarModalTotal}</b> sản phẩm có tên tương đồng (≥ {similarModalThreshold}%):
                                {similarModalTotal > similarModalResults.length && (
                                    <span style={{ color: '#8c8c8c', marginLeft: 6 }}>
                                        (hiển thị {similarModalResults.length}/{similarModalTotal} kết quả khớp nhất)
                                    </span>
                                )}
                            </div>
                            <Table
                                scroll={{ x: 'max-content' }}
                                dataSource={similarModalResults}
                                loading={similarModalLoading}
                                rowKey={(m: any) => m.product?.id || m.product?.sku}
                                size="small"
                                pagination={{ pageSize: 10 }}
                                columns={[
                                    {
                                        title: 'Ảnh', dataIndex: ['product', 'image_url'], width: 60, align: 'center' as const,
                                        render: (link: string) => {
                                            const src = getGoogleDriveImageUrl(link);
                                            return src ? <img src={src} alt="sp" style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 4 }} /> : <FileTextOutlined style={{ color: '#ccc' }} />;
                                        }
                                    },
                                    {
                                        title: 'Mã (SKU)', dataIndex: ['product', 'sku'], width: 130,
                                        render: (sku: string) => <b>{sku}</b>
                                    },
                                    {
                                        title: 'Tên Sản Phẩm', dataIndex: ['product', 'name']
                                    },
                                    {
                                        title: 'Phân loại', dataIndex: ['product', 'category_id'], width: 140,
                                        render: (catId: number) => <Tag color="blue">{getCategoryName(catId)}</Tag>
                                    },
                                    {
                                        title: 'Giá bán', dataIndex: ['product', 'base_price'], width: 105, align: 'right' as const,
                                        render: (v: number) => <span style={{ color: 'green', fontWeight: 'bold' }}>{Number(v || 0).toLocaleString()} ₫</span>
                                    },
                                    {
                                        title: 'Tồn kho', dataIndex: ['product', 'quantity_in_stock'], width: 85, align: 'right' as const,
                                        render: (v: number) => Number(v || 0).toLocaleString()
                                    },
                                    {
                                        title: 'Độ giống', dataIndex: 'similarity', width: 95, align: 'center' as const,
                                        render: (sim: number) => (
                                            <Tag color={sim >= 0.8 ? 'red' : sim >= 0.6 ? 'orange' : 'cyan'} style={{ fontWeight: 'bold' }}>
                                                {(sim * 100).toFixed(0)}%
                                            </Tag>
                                        )
                                    },
                                    {
                                        title: 'Thao tác', key: 'action', width: 85, align: 'center' as const,
                                        render: (_: any, m: any) => (
                                            <Button
                                                size="small"
                                                icon={<EditOutlined />}
                                                onClick={() => {
                                                    setSimilarModalTarget(null);
                                                    openEdit(m.product);
                                                }}
                                            >
                                                Sửa
                                            </Button>
                                        )
                                    }
                                ]}
                            />
                            {similarModalPage >= MAX_SIMILAR_PAGE && similarModalResults.length < similarModalTotal && (
                                <p>Đã đến giới hạn 500 trang. Vui lòng thu hẹp tìm kiếm.</p>
                            )}
                            {similarModalPage < MAX_SIMILAR_PAGE && similarModalHasMore && similarModalResults.length < similarModalTotal && (
                                <div style={{ textAlign: 'center', marginTop: 12 }}>
                                    <Button
                                        onClick={handleLoadMoreSimilar}
                                        loading={similarModalLoadingMore}
                                    >
                                        Tải thêm ({similarModalResults.length}/{similarModalTotal})
                                    </Button>
                                </div>
                            )}
                        </>
                    </div>
                )}
            </Modal>
        </Card>
    );
};
export default ProductsPage;
