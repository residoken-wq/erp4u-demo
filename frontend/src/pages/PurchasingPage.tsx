import { poUpdatePayload } from '../utils/poUpdatePayload';
import { draftNeedsSupplier, PO_DRAFT_STAFF_REMINDER, showPoDraftStaffReminder } from '../utils/poPortalActions';
import { vnCalendarDay, formatVnDate, formatVnDateTime } from '../utils/dateUtils';
import React, { useEffect, useState } from 'react';
import { Table, Tag, Button, Card, Tabs, Space, Tooltip, Popconfirm, message, Modal, Descriptions, Divider, Input, Statistic, Row, Col, InputNumber, Select, DatePicker, Form, Alert, AutoComplete, Checkbox } from 'antd';
import { ReloadOutlined, EyeOutlined, DeleteOutlined, SendOutlined, CheckCircleOutlined, ShopOutlined, ScissorOutlined, PrinterOutlined, SearchOutlined, DollarOutlined, CarOutlined, LinkOutlined, ImportOutlined, FileExcelOutlined, RollbackOutlined, ClockCircleOutlined, CloseCircleOutlined } from '@ant-design/icons';
import { useSearchParams } from 'react-router-dom';
import api from '../utils/api';
import {
    MAX_PO_SEARCH,
    parsePurchasingListState,
    serializePurchasingListState,
    type PurchasingSort,
    type PurchasingTab,
    type SupplierFilter,
} from '../utils/purchasingListState';
import {
    antdSorterToPurchasingSort,
    buildSupplierFilterOptions,
    createPurchasingPageGate,
    isPagedPurchasingTab,
    mergePageSelection,
    reconcilePurchasingSelection,
    batchDeleteWarning,
    purchasingPageFallback,
    purchasingPageParams,
    sortToAntdOrder,
    supportsSupplierAndHideDelivered,
    type PurchasingPageResponse,
} from '../utils/purchasingPage';
import dayjs from 'dayjs';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import { canFetchProductDesignMarkers } from '../utils/premiumGuards';
import OutsourcingMaterialIssueModal from '../components/purchasing/OutsourcingMaterialIssueModal';
import POPayments from '../components/purchasing/POPayments';
import POBtpTab from '../components/purchasing/POBtpTab';
import CreatePurchaseReturnModal from '../components/purchasing/CreatePurchaseReturnModal';
import PurchaseReturnListPanel from '../components/purchasing/PurchaseReturnListPanel';
import { getVendorReturnBlockReason } from '../utils/stateGuards';
import { handlePrintPO } from '../utils/printPurchasingTemplate';
import { exportPOToExcel } from '../utils/exportPOToExcel';
import useAiDraft from '../hooks/useAiDraft';
import DraftPurchaseOrderModal from '../components/purchasing/DraftPurchaseOrderModal';
import PoGcReceiptModal from '../components/purchasing/PoGcReceiptModal';
import DocumentScanButton from '../components/documents/DocumentScanButton';
import ScanReviewPurchaseOrderModal from '../components/documents/ScanReviewPurchaseOrderModal';
import OriginalDocumentLink from '../components/documents/OriginalDocumentLink';
import useAiScan from '../hooks/useAiScan';
import PoPortalLinkActions from '../components/purchasing/PoPortalLinkActions';
import PoItemQcCell from '../components/purchasing/PoItemQcCell';
import {
    applyPortalLinkToPo,
    applyQcExtraToPo,
    mergePoPortalExpiry,
    shouldShowPoQcColumn,
} from '../utils/portalLinkHelper';
import { withCurrentCatalogOption } from '../utils/catalogLifecycle';
import {
    calculatePurchaseLineSubtotal,
    calculatePurchaseOrderTotals,
    sumCompletedPoReceiptsShippingFee,
} from '../utils/poCalculation';
import {
    buildMatrixReceiptItems,
    buildSyncedPackingList,
    duplicateLinePrice,
    findMatchingPOItem,
} from '../utils/poPackingList';
import { buildPooledReceiptItems } from '../utils/pooledReceipt';
import { pooledPoTotals, receiptOrderIds, selectedSupplierIds } from '../utils/pooledPoDetail';

const mapPooledAggregatedItems = (aggregatedItems: any[]) =>
    (aggregatedItems || []).map((item: any, idx: number) => ({
        id: `agg-${idx}`,
        material: item.material_id
            ? {
                  id: item.material_id,
                  name: item.material_name,
                  code: item.material_code,
                  unit: item.unit,
                  conversion_factor: item.conversion_factor,
                  purchase_unit: item.purchase_unit,
              }
            : null,
        material_id: item.material_id,
        product: item.product || null,
        product_id: item.product_id || null,
        description: item.material_name,
        quantity: item.total_ordered,
        raw_quantity: item.total_ordered,
        total_quantity: item.total_ordered,
        unit_price: item.unit_price || 0,
        subtotal: item.total_subtotal || (item.total_ordered * (item.unit_price || 0)),
        note: `Từ ${item.po_sources?.length || 0} PO: ${(item.po_sources || []).join(', ')}`,
        po_details: item.po_details || [],
        wastage_rate: 0,
    }));

const { RangePicker } = DatePicker;

const listStorageKey = 'erp4u.purchasing.list.v1';

const PurchasingPage: React.FC = () => {
    const [searchParams, setSearchParams] = useSearchParams();
    const [savedState] = useState(() => {
        try {
            return parsePurchasingListState(sessionStorage.getItem(listStorageKey));
        } catch {
            return null;
        }
    });
    const [result, setResult] = useState<PurchasingPageResponse | null>(null);
    const data = result?.items ?? [];
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [activeTab, setActiveTab] = useState<PurchasingTab>(savedState?.activeTab ?? 'ALL');
    const [searchText, setSearchText] = useState(savedState?.searchText ?? '');
    const [dateRange, setDateRange] = useState<[dayjs.Dayjs | null, dayjs.Dayjs | null]>(savedState?.dateRange ?? [null, null]);
    const [hideDelivered, setHideDelivered] = useState<boolean>(savedState?.hideDelivered ?? true);
    const [supplierFilter, setSupplierFilter] = useState<SupplierFilter>(savedState?.supplierFilter ?? 'ALL');
    const [sort, setSort] = useState<PurchasingSort>(savedState?.sort ?? 'created_at:desc');
    const [page, setPage] = useState<number>(savedState?.page ?? 1);
    const [pageSize, setPageSize] = useState<20 | 50 | 100>(savedState?.pageSize ?? 20);
    const [revision, setRevision] = useState(0);
    const [gate] = useState(createPurchasingPageGate);
    const [requirementsGate] = useState(createPurchasingPageGate);
    const [requirements, setRequirements] = useState<any[]>([]);
    const [selectedReqs, setSelectedReqs] = useState<any[]>([]);
    const [selectedMainRows, setSelectedMainRows] = useState<any[]>([]);
    const selection = React.useRef({ selectedReqs, selectedMainRows, activeTab });
    React.useLayoutEffect(() => {
        selection.current = { selectedReqs, selectedMainRows, activeTab };
    }, [selectedReqs, selectedMainRows, activeTab]);

    const refreshSelection = (rows: any[], complete: boolean, requirementsTab: boolean) => {
        const current = selection.current;
        const selected = requirementsTab ? current.selectedReqs : current.selectedMainRows;
        if (!selected.length) return;
        const { kept, removed } = reconcilePurchasingSelection(selected, rows, complete);
        // Hai phản hồi có thể về trước lần render tiếp theo.
        if (requirementsTab) current.selectedReqs = kept;
        else current.selectedMainRows = kept;
        if (requirementsTab) setSelectedReqs(kept);
        else setSelectedMainRows(kept);
        if (removed.length) message.warning(`Đã bỏ chọn PO ${removed.join(', ')} vì trạng thái đã đổi`);
    };
    const lastSearch = React.useRef(searchText);
    const [btpPurchaseOrders, setBtpPurchaseOrders] = useState<any[]>([]);
    const isMobile = useMobile();
    const { canCreate, canUpdate, canDelete } = usePermission('PURCHASE');
    const { canUpdate: canRevertStatus } = usePermission('DOC_STATUS_REVERT');
    const { canView: canViewFinance } = usePermission('FINANCE');
    const { canCreate: canCreateInventory, canView: canViewInventory } = usePermission('INVENTORY');
    // GET /designs/print-designs (cloud) kiểm @RequirePermission('PRODUCT','can_view') (luôn áp dụng) + @AnyPerm(PRODUCT|PRODUCTION) → thực tế cần PRODUCT:view
    const { canView: canViewDesign } = usePermission('PRODUCT');
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const isDesignEnabled = !entitlementsLoading && isEnabled(PackageKey.DESIGN);
    const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);
    const isProductionEnabled = !entitlementsLoading && isEnabled(PackageKey.PRODUCTION);
    const canFetchDesignMarkers = canFetchProductDesignMarkers({
        entitlementsLoading,
        isDesignEnabled: isEnabled(PackageKey.DESIGN),
        canViewDesign,
    });

    const [isAiDraftModalOpen, setIsAiDraftModalOpen] = useState(false);
    const [aiDraftData, setAiDraftData] = useState<any>(null);

    useAiDraft({
        expectedKind: 'purchase_order',
        onDraftLoaded: (draftDetail) => {
            setAiDraftData(draftDetail);
            setIsAiDraftModalOpen(true);
        }
    });

    const [isAiScanModalOpen, setIsAiScanModalOpen] = useState(false);
    const [aiScanData, setAiScanData] = useState<any>(null);

    useAiScan({
        expectedKind: 'supplier_quote',
        onScanLoaded: (scanDetail) => {
            setAiScanData(scanDetail);
            setIsAiScanModalOpen(true);
        }
    });

    // Detail Modal State
    const [isDetailOpen, setIsDetailOpen] = useState(false);
    const [currentPO, setCurrentPO] = useState<any>(null);
    const [editingItems, setEditingItems] = useState<any[]>([]);

    const [packingList, setPackingList] = useState<any[]>([]); // Matrix data
    const [isPrintModalOpen, setIsPrintModalOpen] = useState(false); // Print Selection Modal
    const [planProducts, setPlanProducts] = useState<any[]>([]); // Products in related Plan
    const [planSearchText, setPlanSearchText] = useState('');
    const [products, setProducts] = useState<any[]>([]); // All Products for Relinking
    const [suppliers, setSuppliers] = useState<any[]>([]);
    const [projects, setProjects] = useState<any[]>([]);
    const [projectTasks, setProjectTasks] = useState<any[]>([]);

    const loadProjectTasks = async (projectId?: number | string) => {
        if (!projectId || !isProjectsEnabled) {
            setProjectTasks([]);
            return;
        }
        try {
            const res = await api.get(`/lookups/project-tasks?project_id=${projectId}`);
            setProjectTasks(Array.isArray(res.data) ? res.data : []);
        } catch {
            setProjectTasks([]);
        }
    };

    useEffect(() => {
        if (currentPO?.project_id && isProjectsEnabled) {
            loadProjectTasks(currentPO.project_id);
        } else {
            setProjectTasks([]);
        }
    }, [currentPO?.project_id, isProjectsEnabled]);
    const [companyConfig, setCompanyConfig] = useState<any>(null);

    // --- MỚI: Print Designs ---
    const [printDesigns, setPrintDesigns] = useState<any[]>([]);

    // Delivery Matrix State
    const [deliveryMatrix, setDeliveryMatrix] = useState<any[]>([]);
    const [isDeliveryLoading, setIsDeliveryLoading] = useState(false);
    const [poReceipts, setPoReceipts] = useState<any[]>([]); // PNK history
    const receiptRequest = React.useRef(0);
    const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
    const [isGcReceiptOpen, setIsGcReceiptOpen] = useState(false);
    const [issueModalPO, setIssueModalPO] = useState<any>(null);
    const [poReturnableInfo, setPoReturnableInfo] = useState<any>(null);
    const [isCreateReturnOpen, setIsCreateReturnOpen] = useState(false);
    const [returnReceiptId, setReturnReceiptId] = useState<number | null>(null);
    const [poReturnRefresh, setPoReturnRefresh] = useState(0);

    const loadPoReturnable = async (poId: number) => {
        try {
            const res = await api.get(`/inventory/purchase-returns/returnable/po/${poId}`);
            setPoReturnableInfo(res.data);
        } catch {
            setPoReturnableInfo(null);
        }
    };

    const fetchData = () => {
        gate.reset();
        setRevision(v => v + 1);
    };

    useEffect(() => {
        try {
            sessionStorage.setItem(listStorageKey, serializePurchasingListState({
                activeTab,
                searchText,
                dateRange,
                hideDelivered,
                supplierFilter,
                sort,
                page,
                pageSize,
            }));
        } catch {
            // Filters still work in memory when sessionStorage is unavailable.
        }
    }, [activeTab, searchText, dateRange, hideDelivered, supplierFilter, sort, page, pageSize]);

    useEffect(() => {
        api.get(`/products`).then(res => setProducts(res.data)).catch(console.error);
        api.get(`/lookups/suppliers`).then(res => setSuppliers(res.data)).catch(console.error);
        api.get(`/system/company`).then(res => setCompanyConfig(res.data)).catch(console.error);
    }, []);

    React.useLayoutEffect(() => {
        if (!isPagedPurchasingTab(activeTab)) {
            gate.reset();
            if (!activeTab.startsWith('REQ')) setLoading(false);
            setLoadError(false);
            return;
        }
        const params = purchasingPageParams(
            { tab: activeTab, searchText, dateRange, hideDelivered, supplierFilter, sort },
            page,
            pageSize,
        );
        const request = gate.begin();
        setLoading(true);
        setLoadError(false);
        const load = async () => {
            lastSearch.current = searchText;
            try {
                const res = await api.get<PurchasingPageResponse>('/purchasing', { params });
                const next = request.accept(res.data);
                if (!next) return;
                const target = purchasingPageFallback(page, pageSize, next);
                if (target !== page) {
                    setPage(target);
                    return;
                }
                setResult(next);
                refreshSelection(next.items, false, false);
            } catch {
                if (!request.current()) return;
                gate.reset();
                setResult(null);
                setLoadError(true);
                message.error('Lỗi tải dữ liệu PO');
            }
            setLoading(false);
        };
        const delay = lastSearch.current === searchText ? 0 : 300;
        const timer = window.setTimeout(load, delay);
        return () => {
            window.clearTimeout(timer);
            request.cancel();
        };
    }, [activeTab, searchText, dateRange, hideDelivered, supplierFilter, sort, page, pageSize, revision, gate]);

    useEffect(() => {
        if (!isProjectsEnabled) {
            setProjects([]);
            setProjectTasks([]);
            return;
        }
        api.get(`/lookups/projects`).then(res => setProjects(res.data)).catch(console.error);
    }, [isProjectsEnabled]);

    useEffect(() => {
        if (!canFetchDesignMarkers) {
            setPrintDesigns([]);
            return;
        }
        api.get(`/designs/print-designs`).then(res => setPrintDesigns(res.data)).catch(() => ({ data: [] }));
    }, [canFetchDesignMarkers]);

    const syncPoPortalExpiry = async (poId: number) => {
        try {
            const detailRes = await api.get(`/purchasing/${poId}`);
            const nextExpiresAt = detailRes.data?.portal_expires_at ?? null;
            setCurrentPO((prev: any) => mergePoPortalExpiry(prev, poId, nextExpiresAt));
        } catch {
            // Giữ trạng thái vừa cập nhật nếu tải lại chi tiết lỗi mạng
        }
    };

    const handleStatusChange = async (id: number, status: string) => {
        if (!canUpdate) return;
        try {
            await api.post(`/purchasing/${id}/status`, { status });
            message.success(status === 'CANCELLED' ? 'Đã hủy đơn mua hàng' : 'Cập nhật trạng thái thành công');
            setSelectedMainRows([]);
            fetchData();
            const isTargetOpen = currentPO?.id === id;
            if (isTargetOpen) {
                setCurrentPO((prev: any) => (prev && prev.id === id ? { ...prev, status } : prev));
                if (isDetailOpen) {
                    await syncPoPortalExpiry(id);
                }
            }
        } catch (e: any) {
            const errMsg = e?.response?.data?.message || 'Lỗi cập nhật';
            message.error(errMsg);
        }
    };

    // Status actions that need a reason: close short-shipped PO, revert to draft.
    const [reasonAction, setReasonAction] = useState<null | 'close-short' | 'revert-to-draft'>(null);
    const [reasonText, setReasonText] = useState('');
    const [reasonSubmitting, setReasonSubmitting] = useState(false);

    const submitReasonAction = async () => {
        if (!currentPO?.id || !reasonAction) return;
        if (reasonAction === 'revert-to-draft' && !canRevertStatus) return;
        const reason = reasonText.trim();
        if (!reason) {
            message.warning('Vui lòng nhập lý do');
            return;
        }
        setReasonSubmitting(true);
        try {
            const id = currentPO.id;
            const res = reasonAction === 'close-short'
                ? await api.post(`/purchasing/${id}/close-short`, { reason })
                : await api.post(`/purchasing/${id}/revert-to-draft`, { reason });
            message.success(reasonAction === 'close-short' ? 'Đã đóng đơn mua giao thiếu' : 'Đã chuyển đơn mua về nháp');
            setCurrentPO((prev: any) =>
                prev && prev.id === id
                    ? {
                          ...prev,
                          status: res.data?.status ?? prev.status,
                          delivery_info: res.data?.delivery_info ?? prev.delivery_info,
                          remaining_amount: reasonAction === 'close-short' ? res.data?.remaining_amount ?? prev.remaining_amount : 0,
                      }
                    : prev,
            );
            setReasonAction(null);
            setReasonText('');
            setSelectedMainRows([]);
            fetchData();
            await syncPoPortalExpiry(id);
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi cập nhật');
        } finally {
            setReasonSubmitting(false);
        }
    };

    const handleDelete = async (id: number) => {
        if (!canDelete) return;
        try {
            await api.delete(`/purchasing/${id}`);
            message.success('Đã xóa PO');
            setSelectedMainRows([]);
            fetchData();
        } catch (e) { message.error('Lỗi xóa PO'); }
    };

    const handleBatchDelete = async (ids: number[]) => {
        if (!canDelete) return;
        try {
            const res = await api.post(`/purchasing/batch-delete`, { ids });
            const deleted = res.data?.deletedCount ?? 0;
            const warning = batchDeleteWarning(ids.length, deleted, res.data?.skipped);
            if (warning) message.warning(warning, 8);
            else message.success(`Đã xóa ${deleted} PO (DRAFT)`);
            setSelectedMainRows([]);
            setSelectedReqs([]);
            fetchData();
        } catch (e) { message.error('Lỗi xóa PO'); }
    };

    // Helper tìm dòng PO & đồng bộ Packing List được tách sang ../utils/poPackingList.ts

    // --- HÀM TẢI THÔNG TIN SẢN PHẨM & ĐỊNH MỨC NPL TỪ KẾ HOẠCH (PFO) ---
    const loadPlanProductsData = async (pfoIds: number[], targetMaterialIds: Set<number>, targetMaterialNames: Set<string>) => {
        if (!isProductionEnabled || !pfoIds || pfoIds.length === 0) return [];
        try {
            const prods = new Map<string, any>();

            const addProductToMap = (product: any, qty: number) => {
                if (!product) return;
                const isCombo = product.product_type === 'COMBO' || (product.components && product.components.length > 0);

                if (isCombo && product.components && product.components.length > 0) {
                    product.components.forEach((comp: any) => {
                        if (comp.child_product) {
                            addProductToMap(comp.child_product, qty * Number(comp.quantity || 1));
                        }
                    });
                } else {
                    const sku = product.sku || product.name;
                    if (!prods.has(sku)) {
                        prods.set(sku, {
                            sku: product.sku || sku,
                            name: product.name || sku,
                            quantity: 0,
                            product: product
                        });
                    }
                    const p = prods.get(sku);
                    p.quantity += Number(qty || 0);
                }
            };

            for (const pfoId of pfoIds) {
                let pfoData: any = null;
                try {
                    const res = await api.get(`/planning/pfo/${pfoId}`);
                    pfoData = res.data;
                } catch (err) {
                    console.error('Error fetching PFO', pfoId, err);
                }

                if (pfoData) {
                    // Trích xuất Sales Orders
                    const salesOrders = Array.isArray(pfoData.sales_orders)
                        ? pfoData.sales_orders
                        : (pfoData.sales_order ? [pfoData.sales_order] : []);

                    salesOrders.forEach((so: any) => {
                        const itemsList = so.items || [];
                        itemsList.forEach((soItem: any) => {
                            let prod = soItem.product;
                            if (!prod && soItem.sku && products.length > 0) {
                                prod = products.find(p => p.sku === soItem.sku);
                            }
                            if (prod) {
                                addProductToMap(prod, Number(soItem.quantity || 0));
                            } else {
                                const sku = soItem.sku || soItem.product_name || 'SP';
                                if (!prods.has(sku)) {
                                    prods.set(sku, {
                                        sku: soItem.sku || sku,
                                        name: soItem.product_name || soItem.name || sku,
                                        quantity: 0,
                                        product: null
                                    });
                                }
                                prods.get(sku).quantity += Number(soItem.quantity || 0);
                            }
                        });
                    });
                }
            }

            // Tính toán định mức BOM NPL cho từng sản phẩm
            const finalProducts = Array.from(prods.values()).map((p: any) => {
                let unitNorm = 0;
                let materials: any[] = [];
                const prodObj = p.product || products.find(prod => prod.sku === p.sku);

                if (prodObj && prodObj.boms && Array.isArray(prodObj.boms)) {
                    prodObj.boms.forEach((bom: any) => {
                        const matId = Number(bom.material?.id || bom.material_id || 0);
                        const matName = (bom.material?.name || '').toLowerCase().trim();
                        const matCode = bom.material?.code || bom.material_code || '';

                        const isMatch = targetMaterialIds.size === 0 || 
                            targetMaterialIds.has(matId) || 
                            (matName && targetMaterialNames.has(matName));

                        if (isMatch) {
                            const qty = Number(bom.quantity || 0);
                            unitNorm += qty;
                            materials.push({
                                key: bom.id || `${p.sku}-${matId || matName}`,
                                material_name: bom.material?.name || bom.material_name || matName || 'NPL',
                                material_code: matCode,
                                unit_norm: qty,
                                total_norm: qty * Number(p.quantity || 0)
                            });
                        }
                    });
                }

                return {
                    ...p,
                    unit_norm: unitNorm > 0 ? unitNorm : 0,
                    total_norm: (unitNorm > 0 ? unitNorm : 0) * Number(p.quantity || 0),
                    materials
                };
            });

            return finalProducts;
        } catch (err) {
            console.error('Error in loadPlanProductsData:', err);
            return [];
        }
    };

    const viewDetail = async (record: any) => {
        try {
            receiptRequest.current++;
            setPoReceipts([]);
            // Gọi API để lấy data enriched thay vì dùng record từ list
            const res = await api.get(`/purchasing/${record.id}`);
            const poDetail = res.data;

            setCurrentPO(poDetail);
            if (poDetail?.type === 'OUTSOURCING') {
                setBtpPurchaseOrders([]);
                api.get('/purchasing?lite=1&btp=1')
                    .then(r => {
                        if (!Array.isArray(r.data)) throw new Error();
                        setBtpPurchaseOrders(r.data);
                    })
                    .catch(() => message.error('Lỗi tải danh sách PO gia công cho BTP'));
            }
            if (poDetail.project_id) {
                loadProjectTasks(poDetail.project_id);
            } else {
                setProjectTasks([]);
            }

            // --- POOLED PO: Lấy dữ liệu gộp từ child POs ---
            if (poDetail.type === 'POOLED') {
                let aggData: any = null;
                try {
                    const aggRes = await api.get(`/purchasing/pooled/${poDetail.id}/aggregate`);
                    aggData = aggRes.data;
                    const aggItems = mapPooledAggregatedItems(aggData.aggregated_items || []);
                    setEditingItems(aggItems);

                    // Đồng bộ packing list cho PO Gộp: lấy từ chính PO hoặc fallback từ các PO con
                    const syncedPacking = buildSyncedPackingList(
                        poDetail.packing_list_details,
                        aggItems,
                        aggData?.aggregated_packing_list,
                        true // isPooled
                    );
                    setPackingList(syncedPacking);
                } catch (e) {
                    console.error('Error fetching pooled aggregate', e);
                    setEditingItems([]);
                    setPackingList([]);
                }
                setIsDetailOpen(true);

                // Fetch Plan Products for pooled
                setPlanProducts([]);
                const pfoIds = new Set<number>();
                const targetMaterialIds = new Set<number>();
                const targetMaterialNames = new Set<string>();

                if (aggData && aggData.pooled_po?.child_pos) {
                    aggData.pooled_po.child_pos.forEach((child: any) => {
                        if (child.pfo_id) pfoIds.add(child.pfo_id);
                        child.items?.forEach((item: any) => {
                            if (item.pfo_id) pfoIds.add(item.pfo_id);
                            if (item.plan_id) pfoIds.add(item.plan_id);
                            if (item.material_id) targetMaterialIds.add(Number(item.material_id));
                            if (item.material?.id) targetMaterialIds.add(Number(item.material.id));
                            const name = item.material?.name || item.description || item.reference_name;
                            if (name) targetMaterialNames.add(name.toLowerCase().trim());
                        });
                    });
                }

                if (pfoIds.size > 0) {
                    const finalProds = await loadPlanProductsData(Array.from(pfoIds), targetMaterialIds, targetMaterialNames);
                    setPlanProducts(finalProds);
                }

                void fetchReceiptHistory(poDetail);
                loadPoReturnable(poDetail.id);
                return; // Early return — skip normal items/plan logic
            }

            // Clone items for editing (Normal PO)
            const normalItems = poDetail.items ? poDetail.items.map((i: any) => ({ ...i })) : [];
            setEditingItems(normalItems);

            // Đồng bộ packing list cho Normal PO: đảm bảo luôn có đủ tất cả NPL
            const syncedPacking = buildSyncedPackingList(
                poDetail.packing_list_details,
                normalItems
            );
            setPackingList(syncedPacking);
            setIsDetailOpen(true);

            // Fetch Plan Products for Normal PO
            setPlanProducts([]);
            const pfoIds = new Set<number>();
            if (poDetail.pfo_id) pfoIds.add(poDetail.pfo_id);

            // Thu thập từ items
            if (poDetail.items && poDetail.items.length > 0) {
                poDetail.items.forEach((i: any) => {
                    if (i.pfo_id) pfoIds.add(i.pfo_id);
                    if (i.plan_id) pfoIds.add(i.plan_id);
                });
            }

            // Fallback: Tìm ID trong mã PO (VD: PO-NPL-PFO6-6446 -> PFO 6)
            if (pfoIds.size === 0 && poDetail.po_code) {
                const match = poDetail.po_code.match(/PFO(\d+)/i);
                if (match && match[1]) {
                    pfoIds.add(Number(match[1]));
                }
            }

            const targetMaterialIds = new Set<number>(
                (poDetail.items || []).map((i: any) => Number(i.material_id || i.material?.id)).filter(Boolean)
            );
            const targetMaterialNames = new Set<string>(
                (poDetail.items || []).map((i: any) => (i.material?.name || i.description || i.reference_name || '').toLowerCase().trim()).filter(Boolean)
            );

            if (pfoIds.size > 0) {
                const finalProds = await loadPlanProductsData(Array.from(pfoIds), targetMaterialIds, targetMaterialNames);
                setPlanProducts(finalProds);

                // Fallback enrich PO Items from Plan Products nếu bị thiếu
                const newEditingItems = (poDetail.items || []).map((i: any) => ({ ...i }));
                let hasUpdate = false;
                newEditingItems.forEach((item: any) => {
                    if (!item.product && item.description) {
                        const match = item.description.match(/\(([^)]+)\)\s*$/);
                        if (match && match[1]) {
                            const sku = match[1].trim();
                            const found = finalProds.find(p => p.sku === sku);
                            if (found && found.product) {
                                item.product = found.product;
                                item.product_id = found.product.id;
                                hasUpdate = true;
                            }
                        }
                    }
                });
                if (hasUpdate) {
                    setEditingItems(newEditingItems);
                }
            }

            await fetchReceiptHistory(poDetail);
            loadPoReturnable(poDetail.id);
        } catch (e) {
            message.error('Lỗi tải chi tiết PO');
            console.error('Error fetching PO detail', e);
        }
    };

    const fetchReceiptHistory = async (order: any) => {
        const request = ++receiptRequest.current;
        setIsDeliveryLoading(true);
        try {
            const batches = await Promise.all(receiptOrderIds(order).map(async id => {
                const { data } = await api.get(`/inventory/goods-receipt/po/${id}`);
                return Array.isArray(data) ? data : [];
            }));
            if (request === receiptRequest.current) {
                const rows = batches.flat();
                if (order.type === 'POOLED') rows.sort((a, b) => b.id - a.id);
                setPoReceipts(rows);
            }
        } catch (e) {
            console.error('Error fetching PO receipts', e);
            if (order.type === 'POOLED' && request === receiptRequest.current) {
                message.warning('Không tải được đầy đủ lịch sử nhập kho của PO gộp.');
            }
        } finally {
            if (request === receiptRequest.current) setIsDeliveryLoading(false);
        }
    };

    const renderPackingName = (row: any) => {
        const price = duplicateLinePrice(editingItems, row);
        return (
            <span>
                {row.material_name}
                {price != null && <div style={{ fontSize: 12, color: '#64748b' }}>Đơn giá {price.toLocaleString('vi-VN')} đ</div>}
            </span>
        );
    };

    const canCreateReceipt = canCreateInventory || canUpdate;
    const missingDraftSupplier = draftNeedsSupplier(currentPO?.status, currentPO?.supplier?.id ?? currentPO?.supplier_id);
    const receiptStatusBlocked = canCreateInventory
        ? ['CANCELLED', 'COMPLETED'].includes(currentPO?.status)
        : !['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'].includes(currentPO?.status);

    const postReceiptDraft = (poId: number, items: any[], note: string, receiveDate?: string | null) =>
        canCreateInventory
            ? api.post('/inventory/goods-receipt/draft', { po_id: poId, items, note, ...(receiveDate ? { actual_receive_date: receiveDate } : {}) })
            : api.post(`/purchasing/${poId}/goods-receipt-draft`, { items, note, ...(receiveDate ? { actual_receive_date: receiveDate } : {}) });

    // PO gia công: tạo phiếu nháp từ modal chọn SL giao; lỗi (vượt SL, trùng...) hiển thị rồi ném lại để modal giữ nguyên dữ liệu.
    const handleSubmitGcReceipt = async (lines: any[], note: string, receiveDate: string | null) => {
        if (!canCreateReceipt || !currentPO || receiptStatusBlocked) return;
        try {
            await postReceiptDraft(currentPO.id, lines, note || `Nhập kho từ PO ${currentPO.po_code} (Đợt ${poReceipts.filter((r: any) => r.status !== 'CANCELLED').length + 1})`, receiveDate);
        } catch (error: any) {
            message.error(error?.response?.data?.message || 'Lỗi tạo phiếu nhập kho');
            return;
        }
        message.success('Đã tạo phiếu nhập kho nháp');
        setIsGcReceiptOpen(false);
        await fetchReceiptHistory(currentPO);
    };

    const savingMatrix = React.useRef(false);
    const [isSavingMatrix, setIsSavingMatrix] = useState(false);
    const handleCreateMatrixReceipt = async () => {
        if (savingMatrix.current || isDeliveryLoading) return;
        if (!canCreateReceipt || !currentPO || (!canCreateInventory && receiptStatusBlocked)) return;
        // Filter rows that have input
        const validRows = packingList.filter(r =>
            Number(r.n1_input || 0) > 0 || Number(r.n2_input || 0) > 0 ||
            Number(r.c1_input || 0) > 0 || Number(r.c2_input || 0) > 0 ||
            Number(r.g1_input || 0) > 0 || Number(r.g2_input || 0) > 0 ||
            Number(r.odd_input || 0) > 0 || Number(r.border_input || 0) > 0
        );

        if (validRows.length === 0) return message.warning('Vui lòng nhập số lượng thực nhận vào cột "Giao"');

        savingMatrix.current = true;
        setIsSavingMatrix(true);
        try {
            const isPooled = currentPO.type === 'POOLED';
            const poItems = (isPooled || canCreateInventory) ? editingItems : currentPO.items;
            await postReceiptDraft(
                currentPO.id,
                buildMatrixReceiptItems(validRows, poItems, canCreateInventory, { isPooled }),
                `Nhập kho (Matrix) từ PO ${currentPO.po_code}`,
            );
            message.success('Đã tạo phiếu nhập kho (Draft)');
            // Xoá số vừa nhập, nếu không bấm lại sẽ tạo thêm một phiếu nháp giống hệt.
            setPackingList(list => list.map(row => Object.fromEntries(
                Object.entries(row).filter(([key]) => !key.endsWith('_input')),
            )));
            await fetchReceiptHistory(currentPO);
            if (isPooled) {
                try {
                    const aggRes = await api.get(`/purchasing/pooled/${currentPO.id}/aggregate`);
                    setEditingItems(mapPooledAggregatedItems(aggRes.data?.aggregated_items || []));
                } catch (e) { console.error('Error refreshing pooled aggregate', e); }
            }
        } catch (e: any) { message.error(e?.response?.data?.message || e?.message || 'Lỗi tạo phiếu nhập'); }
        finally {
            savingMatrix.current = false;
            setIsSavingMatrix(false);
        }
    };

    // ----------------------------------------

    const getCustomerName = (r: any) => {
        // Normal PO: check pfo.sales_order.customer
        const pfo = r.pfo || r.plan;
        if (pfo) {
            if (pfo.sales_order) {
                const name = pfo.sales_order.customer?.name || pfo.sales_order.customer_name;
                if (name) return name;
            }
            if (pfo.sales_orders && pfo.sales_orders.length > 0) {
                const names = Array.from(new Set(pfo.sales_orders.map((so: any) => so?.customer?.name || so?.customer_name).filter(Boolean)));
                if (names.length > 0) return names.join(', ');
            }
        }

        // POOLED PO: aggregate customer names from child POs
        if (r.type === 'POOLED' && r.child_pos && r.child_pos.length > 0) {
            const names = new Set<string>();
            for (const child of r.child_pos) {
                const childPfo = child.pfo || child.plan;
                if (childPfo?.sales_order) {
                    const n = childPfo.sales_order.customer?.name || childPfo.sales_order.customer_name;
                    if (n) names.add(n);
                }
            }
            if (names.size > 0) return Array.from(names).join(', ');
        }
        return '-';
    };

    useEffect(() => {
        const poParam = searchParams.get('po') || searchParams.get('id');
        if (!poParam) return;
        const poId = Number(poParam);
        if (Number.isInteger(poId) && poId > 0) {
            void viewDetail({ id: poId });
        }
        const remaining = new URLSearchParams(searchParams);
        remaining.delete('po');
        remaining.delete('id');
        setSearchParams(remaining, { replace: true });
    }, [searchParams]);

    const columns = [
        { title: 'Mã PO', key: 'po_code', dataIndex: 'po_code', sorter: true, sortOrder: sortToAntdOrder(sort, 'po_code'), render: (t: any, r: any) => <Space><a onClick={() => viewDetail(r)}><b>{t}</b></a>{r.parent_po_id && <Tooltip title="PO này đã được gộp chung"><Tag color="purple" style={{ margin: 0, fontSize: 10, lineHeight: '16px' }}>Đã gộp</Tag></Tooltip>}</Space> },
        { title: 'Khách hàng', key: 'customer', render: (r: any) => getCustomerName(r) },
        { title: 'Loại', dataIndex: 'type', align: 'center' as const, width: 100, render: (t: string) => t === 'MATERIAL' ? <Tag color="blue">NPL</Tag> : t === 'POOLED' ? <Tag color="purple">Gộp</Tag> : <Tag color="orange">Gia công</Tag> },
        { title: 'Ngày', key: 'created_at', dataIndex: 'created_at', sorter: true, sortOrder: sortToAntdOrder(sort, 'created_at'), render: (t: any) => formatVnDate(t) },
        { title: 'Đối tác', dataIndex: 'supplier', render: (s: any, r: any) => s?.name || (r.note?.split('NCC: ')[1] || '-') },
        { title: 'Tổng tiền', key: 'total_amount', dataIndex: 'total_amount', sorter: true, sortOrder: sortToAntdOrder(sort, 'total_amount'), align: 'right' as const, render: (v: number) => <b>{Number(v).toLocaleString()}</b> },
        { title: 'Trạng thái', dataIndex: 'status', align: 'center' as const, render: (t: string) => <Tag color={t === 'COMPLETED' ? 'green' : t === 'DELIVERED' ? 'cyan' : t === 'PARTIAL_DELIVERED' ? 'orange' : t === 'ORDERED' ? 'geekblue' : t === 'SENT' ? 'blue' : t === 'CONFIRMED' ? 'purple' : 'default'}>{t === 'DELIVERED' ? 'Đã giao đủ' : t === 'PARTIAL_DELIVERED' ? 'Giao 1 phần' : t === 'ORDERED' ? 'Đã đặt' : t === 'CONFIRMED' ? 'Đã xác nhận' : t === 'SENT' ? 'Đã gửi' : t === 'COMPLETED' ? 'Hoàn thành' : t === 'DRAFT' ? 'Nháp' : t === 'CANCELLED' ? 'Đã hủy' : t}</Tag> },
        {
            title: '', key: 'act', align: 'right' as const, fixed: isMobile ? undefined : 'right' as const,
            render: (r: any) => (
                <Space>
                    {canCreateInventory && canViewInventory && r.type === 'OUTSOURCING' && (<Tooltip title="Xuất Kho NPL"><Button size="small" style={{ color: '#fa8c16', borderColor: '#fa8c16' }} icon={<CarOutlined />} onClick={() => { setIssueModalPO(r); setIsIssueModalOpen(true); }} /></Tooltip>)}
                    <Tooltip title="Xem"><Button size="small" icon={<EyeOutlined />} onClick={() => viewDetail(r)} /></Tooltip>
                    {canUpdate && r.status !== 'CANCELLED' && (
                        <Popconfirm
                            title={`Hủy đơn mua hàng ${r.po_code}?`}
                            okText="Hủy PO"
                            cancelText="Đóng"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => handleStatusChange(r.id, 'CANCELLED')}
                        >
                            <Tooltip title="Hủy PO">
                                <Button size="small" danger>Hủy</Button>
                            </Tooltip>
                        </Popconfirm>
                    )}
                    {r.status === 'DRAFT' && canDelete && (<Popconfirm title={`Xóa đơn mua hàng nháp ${r.po_code}? Thao tác không thể hoàn tác.`} onConfirm={() => handleDelete(r.id)}><Button size="small" danger icon={<DeleteOutlined />} /></Popconfirm>)}
                </Space>
            )
        }
    ];

    const handleTabChange = (nextTab: string) => {
        gate.reset();
        requirementsGate.reset();
        setRequirements([]);
        setResult(null);
        setActiveTab(nextTab as PurchasingTab);
        setSupplierFilter('ALL');
        setPage(1);
        setSelectedMainRows([]);
        setSelectedReqs([]);
    };

    const handleSearchChange = (value: string) => {
        gate.reset();
        setSearchText(value);
        setPage(1);
        setSelectedMainRows([]);
    };

    const handleDateRangeChange = (dates: [dayjs.Dayjs | null, dayjs.Dayjs | null] | null) => {
        gate.reset();
        setDateRange(dates ?? [null, null]);
        setPage(1);
        setSelectedMainRows([]);
    };

    const handleSupplierFilterChange = (value: SupplierFilter) => {
        gate.reset();
        setSupplierFilter(value);
        setPage(1);
        setSelectedMainRows([]);
    };

    const handleHideDeliveredChange = (checked: boolean) => {
        gate.reset();
        setHideDelivered(checked);
        setPage(1);
    };

    const handleTableSortChange = (sorter: unknown) => {
        gate.reset();
        setSort(antdSorterToPurchasingSort(sorter));
        setPage(1);
    };

    // --- LOGIC REQUIREMENT (PO GỘP) ---

    const filteredRequirements = requirements.filter((r: any) => {
        if (!searchText) return true;
        const q = searchText.toLowerCase();
        const poMatch = r.po_code?.toLowerCase().includes(q);
        const supplierMatch = (r.supplier?.name || r.note?.split('NCC: ')[1] || '').toLowerCase().includes(q);
        const customerNames = getCustomerName(r);
        const customerMatch = customerNames.toLowerCase().includes(q);
        return poMatch || supplierMatch || customerMatch;
    });

    const fetchRequirements = async (tab: PurchasingTab) => {
        const requirementsTab = tab.startsWith('REQ');
        const request = requirementsGate.begin();
        if (requirementsTab) setLoading(true);
        try {
            const type = tab === 'REQ_GC' || tab === 'OUTSOURCING' ? 'OUTSOURCING' : 'MATERIAL';
            const res = await api.get('/purchasing/available-for-pooling', { params: { type } });
            if (!request.current()) return;
            if (!Array.isArray(res.data)) throw new Error();
            if (requirementsTab) setRequirements(res.data);
            refreshSelection(res.data, true, requirementsTab);
        } catch {
            if (request.current()) message.error('Lỗi tải danh sách PO có thể gộp');
        } finally {
            if (requirementsTab && request.current()) setLoading(false);
        }
    };

    React.useLayoutEffect(() => {
        if (!activeTab.startsWith('REQ')) return;
        fetchRequirements(activeTab);
        return () => requirementsGate.reset();
    }, [activeTab, revision, requirementsGate]);

    const handleCreatePooledPO = async () => {
        if (!canCreate) return;
        // Hỗ trợ gộp từ cả tab chính (MATERIAL/OUTSOURCING) lẫn tab REQ
        const selected = (activeTab === 'MATERIAL' || activeTab === 'OUTSOURCING') ? selectedMainRows : selectedReqs;
        if (selected.length === 0) return message.warning('Chọn ít nhất 1 PO để gộp');
        // Check types
        const types = new Set(selected.map(r => r.type));
        if (types.size > 1) return message.error('Không thể gộp NPL và Gia công chung 1 đơn');

        // Check all selected are DRAFT
        const nonDraft = selected.filter(r => r.status !== 'DRAFT');
        if (nonDraft.length > 0) return message.error(`Chỉ gộp được PO ở trạng thái DRAFT. Có ${nonDraft.length} PO không hợp lệ.`);

        // Temporarily store selected for proceedCreatePooled
        setSelectedReqs(selected);

        const ids = selectedSupplierIds(selected);
        if (ids.length > 1) return message.error('Không thể gộp các PO khác nhà cung cấp.');
        setTargetSupplierId(ids[0] ?? null);
        setIsSelectSupplierOpen(true);
    };

    // Auxiliary state for selecting supplier
    const [isSelectSupplierOpen, setIsSelectSupplierOpen] = useState(false);
    const [targetSupplierId, setTargetSupplierId] = useState<number | null>(null);
    // const [suppliers, setSuppliers] = useState<any[]>([]); // REMOVED DUPLICATE

    // useEffect(() => {
    //     axios.get(`${API_URL}/suppliers`).then(res => setSuppliers(res.data));
    // }, []);

    const proceedCreatePooled = async (supId: number | null) => {
        if (!canCreate) return;
        try {
            await api.post(`/purchasing/create-pooled`, {
                supplier_id: supId,
                child_po_ids: selectedReqs.map(r => r.id)  // FIX: Đổi tên field
            });
            message.success('Gộp PO thành công!');
            setIsSelectSupplierOpen(false);
            setSelectedReqs([]);
            setSelectedMainRows([]);
            fetchData(); // Refresh main list
        } catch (e: any) {
            message.error(e?.response?.data?.message || 'Lỗi gộp PO');
            setIsSelectSupplierOpen(false);
            if (selection.current.activeTab !== activeTab) return;
            fetchData();
            if (supportsSupplierAndHideDelivered(activeTab)) {
                setSelectedReqs([]);
                fetchRequirements(activeTab);
            }
        }
    }

    const handleSavePOChanges = async () => {
        if (!canUpdate) return;
        try {
            const res = await api.put(`/purchasing/${currentPO.id}`, poUpdatePayload(currentPO, editingItems, packingList));
            message.success('Đã lưu thay đổi PO');
            fetchData(); // Refresh global list
            
            // Update local currentPO using backend-computed total_amount
            const savedPO = res?.data && typeof res.data === 'object' ? res.data : {};
            setCurrentPO((prev: any) => ({
                ...prev,
                ...savedPO,
                supplier: savedPO.supplier ?? prev?.supplier,
                pfo: savedPO.pfo ?? prev?.pfo,
                items: savedPO.items ?? editingItems,
                packing_list_details: savedPO.packing_list_details ?? packingList,
            }));
        } catch (e: any) {
            const errMsg = e?.response?.data?.message || 'Lỗi lưu PO';
            message.error(errMsg);
        }
    };

    const handleCreateReceipt = async () => {
        if (!canCreateReceipt || !currentPO || receiptStatusBlocked) return;

        let receiptItems: any[] = [];
        let hasConfiguredOutputs = false;

        if (currentPO.type === 'POOLED') {
            try {
                receiptItems = buildPooledReceiptItems(editingItems);
            } catch (err: any) {
                return message.error(err?.message || 'Không xác định được dòng PO con');
            }
            if (receiptItems.length === 0) {
                const hasChildBtp = (currentPO.child_pos || []).some(
                    (c: any) =>
                        c?.status !== 'CANCELLED' &&
                        Array.isArray(c?.semi_finished_products) &&
                        c.semi_finished_products.length > 0,
                );
                if (hasChildBtp && editingItems.length === 0) {
                    return message.warning('PO gộp gia công có thành phẩm cấu hình riêng: hãy nhập kho theo từng PO con');
                }
                return message.info('Đơn hàng này đã được tạo phiếu nhập kho cho toàn bộ số lượng!');
            }
        } else {
            // Ưu tiên nhập kho Bán Thành Phẩm nếu PO là loại Gia Công và có cấu hình BTP
            if (currentPO.type === 'OUTSOURCING' && currentPO.semi_finished_products) {
                let btpList = [];
                try {
                    btpList = typeof currentPO.semi_finished_products === 'string'
                        ? JSON.parse(currentPO.semi_finished_products)
                        : currentPO.semi_finished_products;
                } catch (e) {}

                if (Array.isArray(btpList) && btpList.length > 0) {
                    hasConfiguredOutputs = true;
                    receiptItems = btpList.map((btp: any) => ({
                        product_id: btp.product_id,
                        quantity: btp.output_quantity !== undefined ? btp.output_quantity : (btp.quantity || 1)
                    }));
                    if (!canCreateInventory) {
                        const remaining = new Map<number, number>();
                        receiptItems.forEach(({ product_id, quantity }) => {
                            if (product_id) {
                                const id = Number(product_id);
                                remaining.set(id, (remaining.get(id) ?? 0) + Math.round(Number(quantity) * 100));
                            }
                        });
                        poReceipts.filter(r => r.status !== 'CANCELLED').forEach(r => {
                            r.items?.forEach((line: any) => {
                                if (!line.po_item_id && !line.material_id && remaining.has(line.product_id)) {
                                    remaining.set(line.product_id, remaining.get(line.product_id)! - Math.round(Number(line.quantity) * 100));
                                }
                            });
                        });
                        receiptItems = Array.from(remaining)
                            .filter(([, units]) => units > 0)
                            .map(([product_id, units]) => ({ product_id, quantity: units / 100 }));
                    }
                }
            }

            // Tính tổng số lượng đã nhập từ các PNK trước (dựa vào poReceipts)
            const poItems: any[] = currentPO.items || [];
            const receivedQtyMap: Record<number, number> = {};
            poReceipts.forEach(receipt => {
                if (!canCreateInventory && receipt.status === 'CANCELLED') return;
                (receipt.items || []).forEach((ri: any) => {
                    let itemId = ri.po_item_id;
                    if (!itemId && !canCreateInventory) {
                        const matches = poItems.filter(i => ri.material_id
                            ? i.material_id === ri.material_id
                            : ri.product_id && i.product_id === ri.product_id);
                        if (matches.length === 1) itemId = matches[0].id;
                    }
                    if (itemId) {
                        receivedQtyMap[itemId] = (receivedQtyMap[itemId] || 0) + Number(ri.quantity || 0);
                    }
                });
            });

            // Nếu không có BTP, thì lấy theo danh sách items của PO, chỉ lấy số lượng còn thiếu
            if (receiptItems.length === 0 && !hasConfiguredOutputs) {
                const items = canCreateInventory && editingItems?.length > 0 ? editingItems : poItems;
                if (items.length === 0) return message.warning('Không có hàng hóa nào');

                items.forEach((i: any) => {
                    const orderedQty = Number(i.quantity || 0);
                    const receivedQty = receivedQtyMap[i.id] || 0;
                    const remainingQty = Math.max(0, canCreateInventory ? orderedQty - receivedQty : Math.round((orderedQty - receivedQty) * 100) / 100);

                    if (remainingQty > 0) {
                        receiptItems.push({
                            po_item_id: i.id,
                            material_id: i.material?.id || i.material_id,
                            product_id: i.product?.id || i.product_id,
                            quantity: remainingQty
                        });
                    }
                });
            }
        }
        if (receiptItems.length === 0) {
            return message.info('Đơn hàng này đã được tạo phiếu nhập kho cho toàn bộ số lượng!');
        }

        try {
            await postReceiptDraft(currentPO.id, receiptItems, `Nhập kho từ PO ${currentPO.po_code} (Đợt ${poReceipts.length + 1})`);
            message.success('Đã tạo phiếu nhập kho nháp');
            setIsDetailOpen(false);
        } catch (error: any) {
            message.error(error?.response?.data?.message || 'Lỗi tạo phiếu nhập kho');
        }
    };

    const handlePrint = (template: string, showPrice = true) => {
        const printData = {
            ...currentPO,
            items: currentPO?.type === 'POOLED' ? editingItems : (currentPO?.items || editingItems)
        };
        handlePrintPO(printData, packingList, template, showPrice, companyConfig);
    };

    // ----------------------------------
    const expandedRowRender = (record: any) => {
        if (!record.items || record.items.length === 0) return <div style={{ color: '#888', padding: '10px 20px' }}>Không có chi tiết hàng hóa</div>;
        
        const itemColumns = [
            { title: 'Tên hàng / Mô tả', render: (r: any) => r.material?.name || r.product?.name || r.description || '-' },
            ...(record.type === 'OUTSOURCING' ? [
                { title: 'Màu MT', render: (r: any) => r.product?.attributes?.front_color || '-' },
                { title: 'Màu MS', render: (r: any) => r.product?.attributes?.back_color || '-' }
            ] : []),
            ...(record.type === 'MATERIAL' ? [
                { title: 'Màu vải MT', render: (r: any) => r.front_color || '-' },
                { title: 'Màu vải MS', render: (r: any) => r.back_color || '-' }
            ] : []),
            { 
                title: 'Số lượng (Gốc)', 
                dataIndex: 'quantity', 
                align: 'center' as const, 
                render: (v: number, r: any) => `${Number(v || 0).toLocaleString()} ${r.material?.unit || ''}` 
            },
            { 
                title: 'SL Quy Đổi (Mua)', 
                align: 'center' as const, 
                render: (r: any) => {
                    const factor = r.material ? Number(r.material.conversion_factor || 1) : 1;
                    const unit = r.material ? r.material.purchase_unit : '';
                    const val = factor > 1 ? (r.quantity || 0) / factor : (r.quantity || 0);
                    return r.material && factor > 1 && unit ? `${Number(val.toFixed(2)).toLocaleString()} ${unit}` : '-';
                }
            },
            { title: 'Đơn giá (Gốc)', dataIndex: 'unit_price', align: 'right' as const, render: (v: number) => Number(v || 0).toLocaleString() },
            { title: 'Thành tiền', align: 'right' as const, render: (r: any) => <b>{calculatePurchaseLineSubtotal(r.quantity, r.unit_price).toLocaleString()}</b> }
        ];

        return (
            <Table
                columns={itemColumns}
                dataSource={record.items}
                pagination={false}
                size="small"
                rowKey="id"
                style={{ margin: '10px 0', backgroundColor: '#fafafa', border: '1px solid #f0f0f0', borderRadius: 4, padding: '10px 20px' }}
            />
        );
    };

    const uniqueFrontColors = Array.from(new Set(products.map(p => {
        let attr = p.attributes;
        if (typeof attr === 'string') {
            try { attr = JSON.parse(attr); } catch (e) { attr = {}; }
        }
        return attr?.front_color;
    }).filter(Boolean)));
    
    const uniqueBackColors = Array.from(new Set(products.map(p => {
        let attr = p.attributes;
        if (typeof attr === 'string') {
            try { attr = JSON.parse(attr); } catch (e) { attr = {}; }
        }
        return attr?.back_color;
    }).filter(Boolean)));

    const receiptShippingFee = poReceipts.length > 0
        ? sumCompletedPoReceiptsShippingFee(poReceipts)
        : Math.round(Number(currentPO?.receipt_shipping_fee || 0));

    const pooledDetail = currentPO?.type === 'POOLED';
    const modalPoTotals = pooledDetail
        ? pooledPoTotals(currentPO)
        : calculatePurchaseOrderTotals({
            items: editingItems,
            vatRate: currentPO?.vat_rate,
            vatBasis: currentPO?.vat_basis,
        });
    const pooledVat = pooledDetail && (currentPO.vat_breakdown || []).map(
        ({ rate, amount }: { rate: number; amount: number }) => (
            <span key={rate}>VAT {rate}%: <b>{Number(amount).toLocaleString()} ₫</b></span>
        ),
    );

    const modalRemainingAmount =
        currentPO?.remaining_amount !== undefined && currentPO?.remaining_amount !== null
            ? Math.min(
                  Number(currentPO.remaining_amount),
                  Math.max(0, modalPoTotals.totalAmount - Number(currentPO?.paid_amount || 0)),
              )
            : Math.max(0, modalPoTotals.totalAmount - Number(currentPO?.paid_amount || 0));

    return (
        <div>
            <Card
                bodyStyle={{ padding: isMobile ? '8px 12px' : undefined }}
                title={<span style={{ fontSize: isMobile ? 14 : 16 }}>Mua Hàng</span>}
                extra={
                    isMobile ? (
                        <Space size={4}>
                            <Input prefix={<SearchOutlined />} placeholder="Tìm..." maxLength={MAX_PO_SEARCH} value={searchText} onChange={e => handleSearchChange(e.target.value)} style={{ width: 100 }} allowClear />
                            <Button icon={<ReloadOutlined />} onClick={() => fetchData()} />
                        </Space>
                    ) : (
                        <Space wrap>
                            {canCreate && <DocumentScanButton
                                kind="supplier_quote"
                                moduleCode="PURCHASE"
                                onSuccess={(scanRes) => {
                                    setAiScanData(scanRes);
                                    setIsAiScanModalOpen(true);
                                }}
                            />}
                            {canCreate && (activeTab === 'REQ_NPL' || activeTab === 'REQ_GC') && <Button type="primary" onClick={handleCreatePooledPO} disabled={selectedReqs.length === 0}>+ Tạo PO Gộp ({selectedReqs.length})</Button>}
                            {canCreate && supportsSupplierAndHideDelivered(activeTab) && <Button type="primary" onClick={handleCreatePooledPO} disabled={selectedMainRows.length === 0} icon={<LinkOutlined />}>Gộp PO ({selectedMainRows.length})</Button>}
                            {canDelete && supportsSupplierAndHideDelivered(activeTab) && selectedMainRows.length > 0 && (
                                <Popconfirm title={`Xóa ${selectedMainRows.length} PO đã chọn?`} onConfirm={() => handleBatchDelete(selectedMainRows.map(r => r.id))}>
                                    <Button danger icon={<DeleteOutlined />}>Xóa PO ({selectedMainRows.length})</Button>
                                </Popconfirm>
                            )}
                            {activeTab === 'POOLED' && canDelete && <Popconfirm title="Xóa tất cả PO Gộp?" onConfirm={async () => {
                                if (!canDelete) return;
                                await api.delete(`/purchasing/pooled/all`);
                                message.success('Đã xóa dữ liệu gộp');
                                setSelectedMainRows([]);
                                fetchData();
                            }}><Button danger>Xóa Data Gộp (Test)</Button></Popconfirm>}
                            <RangePicker value={dateRange as any} onChange={(dates) => handleDateRangeChange(dates as any)} format="DD/MM/YYYY" allowClear style={{ width: 220 }} />
                            <Input prefix={<SearchOutlined />} placeholder="Tìm PO..." maxLength={MAX_PO_SEARCH} value={searchText} onChange={e => handleSearchChange(e.target.value)} style={{ width: 160 }} allowClear />
                            <Button icon={<ReloadOutlined />} onClick={() => fetchData()}>Làm mới</Button>
                        </Space>
                    )
                }
            >
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Tabs style={{ maxWidth: '100%' }} activeKey={activeTab} onChange={handleTabChange} size={isMobile ? 'small' : 'middle'} items={[
                        { key: 'ALL', label: isMobile ? 'Tất cả' : 'Tất cả PO' },
                        { key: 'MATERIAL', label: isMobile ? 'NPL' : 'Mua NPL' },
                        { key: 'OUTSOURCING', label: isMobile ? 'GC' : 'Gia Công' },
                        { key: 'POOLED', label: isMobile ? 'Gộp' : 'PO Gộp' },
                        { key: 'REQ_NPL', label: isMobile ? 'NC NPL' : 'Tổng Hợp Nhu Cầu NPL' },
                        { key: 'REQ_GC', label: isMobile ? 'NC GC' : 'Tổng Hợp Nhu Cầu GC' },
                        { key: 'PURCHASE_RETURNS', label: isMobile ? 'Trả NCC' : 'Trả hàng NCC' }
                    ]} />
                </div>

                {isPagedPurchasingTab(activeTab) && (isMobile || supportsSupplierAndHideDelivered(activeTab)) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                        {isMobile && (
                            <RangePicker
                                value={dateRange as any}
                                onChange={(dates) => handleDateRangeChange(dates as any)}
                                format="DD/MM/YYYY"
                                allowClear
                                style={{ width: '100%' }}
                            />
                        )}
                        {supportsSupplierAndHideDelivered(activeTab) && (
                            <>
                                <Select
                                    showSearch
                                    optionFilterProp="label"
                                    aria-label="Nhà cung cấp"
                                    placeholder="Nhà cung cấp"
                                    style={{ width: isMobile ? '100%' : 280 }}
                                    value={supplierFilter}
                                    onChange={handleSupplierFilterChange}
                                    options={buildSupplierFilterOptions(result?.supplier_groups ?? [], supplierFilter)}
                                />
                                <Checkbox checked={hideDelivered} onChange={(e) => handleHideDeliveredChange(e.target.checked)}>
                                    Ẩn PO đã giao đủ
                                </Checkbox>
                            </>
                        )}
                    </div>
                )}

                {supportsSupplierAndHideDelivered(activeTab) && selectedMainRows.length > 0 && (
                    <div style={{ marginBottom: 12, padding: '8px 12px', background: '#f0f5ff', border: '1px solid #adc6ff', borderRadius: 6, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                        <Space wrap>
                            <span>Đã chọn <b>{selectedMainRows.length}</b> đơn</span>
                            <Button size="small" onClick={() => setSelectedMainRows([])}>Bỏ chọn</Button>
                        </Space>
                        {isMobile && (
                            <Space wrap>
                                {canCreate && <Button size="small" type="primary" onClick={handleCreatePooledPO} icon={<LinkOutlined />}>Gộp PO ({selectedMainRows.length})</Button>}
                                {canDelete && (
                                    <Popconfirm title={`Xóa ${selectedMainRows.length} PO đã chọn?`} onConfirm={() => handleBatchDelete(selectedMainRows.map(r => r.id))}>
                                        <Button size="small" danger icon={<DeleteOutlined />}>Xóa PO ({selectedMainRows.length})</Button>
                                    </Popconfirm>
                                )}
                            </Space>
                        )}
                    </div>
                )}

                {isPagedPurchasingTab(activeTab) && loadError && (
                    <Alert
                        type="error"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message="Không tải được danh sách đơn mua hàng"
                        action={<Button size="small" onClick={fetchData}>Thử lại</Button>}
                    />
                )}

                {activeTab === 'PURCHASE_RETURNS' ? (
                    <PurchaseReturnListPanel
                        mode="PURCHASING"
                        refreshTrigger={poReturnRefresh}
                        onChanged={fetchData}
                    />
                ) : (activeTab === 'REQ_NPL' || activeTab === 'REQ_GC') ? (
                    (() => {
                        const supplierGroups: Record<string, any[]> = {};
                        let totalOverallAmount = 0;
                        filteredRequirements.forEach(d => {
                            const supplierName = d.supplier?.name || (d.note?.split('NCC: ')[1]) || 'Chưa chỉ định NCC';
                            if (!supplierGroups[supplierName]) supplierGroups[supplierName] = [];
                            supplierGroups[supplierName].push(d);
                            totalOverallAmount += (Number(d.total_amount) || 0);
                        });
                        const sortedSuppliers = Object.keys(supplierGroups).sort((a, b) => {
                            if (a === 'Chưa chỉ định NCC') return 1;
                            if (b === 'Chưa chỉ định NCC') return -1;
                            return a.localeCompare(b);
                        });
                        
                        const reqColumns = [
                            { title: 'Mã PO', dataIndex: 'po_code', width: 150, render: (t: any, r: any) => <a onClick={() => viewDetail(r)}><Tag color="blue"><b>{t}</b></Tag></a> },
                            { title: 'Khách hàng', key: 'customer', render: (r: any) => getCustomerName(r) },
                            { title: 'NCC', dataIndex: 'supplier', render: (s: any) => <Tag color="purple">{s?.name || '-'}</Tag> },
                            { title: 'Số mặt hàng', width: 100, align: 'center' as const, render: (r: any) => r.items?.length || 0 },
                            { title: 'Tổng tiền', dataIndex: 'total_amount', align: 'right' as const, render: (v: number) => <b>{Number(v).toLocaleString(undefined, { style: 'currency', currency: 'VND' })}</b> },
                            { title: 'Trạng thái', dataIndex: 'status', width: 100, align: 'center' as const, render: (t: string) => <Tag color={t === 'COMPLETED' ? 'green' : t === 'DELIVERED' ? 'cyan' : t === 'PARTIAL_DELIVERED' ? 'orange' : t === 'ORDERED' ? 'blue' : 'default'}>{t === 'PARTIAL_DELIVERED' ? 'Giao 1 phần' : t === 'DELIVERED' ? 'Đã giao đủ' : t === 'DRAFT' ? 'Nháp' : t}</Tag> },
                            { title: 'Ngày tạo', dataIndex: 'created_at', width: 100, align: 'right' as const, render: (t: any) => vnCalendarDay(t).format('DD/MM/YY') }
                        ];

                        if (sortedSuppliers.length === 0) return <Alert message={loading ? 'Đang tải nhu cầu…' : 'Không có dữ liệu tổng hợp nhu cầu'} type="info" />;
                        
                        return (
                            <div>
                                <div style={{ marginBottom: 16, fontWeight: 600, fontSize: 14, color: '#cf1322' }}>
                                    Tổng cộng tất cả: {totalOverallAmount.toLocaleString(undefined, { style: 'currency', currency: 'VND' })}
                                </div>
                                <Tabs 
                                    tabPosition="top" 
                                    size="small" 
                                    type="card" 
                                    onChange={() => setSelectedReqs([])}
                                    items={sortedSuppliers.map(supName => {
                                        const totalAmount = supplierGroups[supName].reduce((acc, curr) => acc + (Number(curr.total_amount) || 0), 0);
                                        return {
                                            key: supName,
                                            label: (
                                                <div>
                                                    <div>{supName} ({supplierGroups[supName].length})</div>
                                                    <div style={{ fontSize: 11, color: '#cf1322', marginTop: 2 }}>
                                                        {totalAmount.toLocaleString(undefined, { style: 'currency', currency: 'VND' })}
                                                    </div>
                                                </div>
                                            ),
                                            children: (
                                                <Table
                                                    dataSource={supplierGroups[supName]}
                                                    columns={reqColumns}
                                                    rowKey="id"
                                                    loading={loading}
                                                    rowSelection={{
                                                        type: 'checkbox',
                                                        selectedRowKeys: selectedReqs.map(r => r.id),
                                                        onChange: (_, rows) => setSelectedReqs(rows)
                                                    }}
                                                    expandable={{ expandedRowRender, rowExpandable: record => record.items && record.items.length > 0 }}
                                                />
                                            )
                                        };
                                    })} 
                                />
                            </div>
                        );
                    })()
                ) : (
                    <Table
                        dataSource={data}
                        columns={columns}
                        rowKey="id"
                        loading={loading}
                        scroll={{ x: 'max-content' }}
                        locale={{ emptyText: loadError ? 'Chưa tải được dữ liệu' : 'Không có dữ liệu PO nào cho tab này' }}
                        expandable={{ expandedRowRender, rowExpandable: record => record.items && record.items.length > 0 }}
                        rowSelection={
                            supportsSupplierAndHideDelivered(activeTab)
                                ? {
                                      type: 'checkbox',
                                      selectedRowKeys: selectedMainRows.map(r => r.id),
                                      onChange: (keys) => setSelectedMainRows(prev => mergePageSelection(prev, data, keys)),
                                      getCheckboxProps: (record: any) => ({
                                          disabled: record.status !== 'DRAFT' || record.type === 'POOLED' || record.parent_po_id != null,
                                      }),
                                  }
                                : undefined
                        }
                        pagination={{
                            current: page,
                            pageSize,
                            total: result?.total ?? 0,
                            disabled: loading,
                            showSizeChanger: true,
                            pageSizeOptions: [20, 50, 100],
                            showTotal: (total) => `Tổng ${total} đơn`,
                            onChange: (nextPage, nextSize) => {
                                setPage(nextSize === pageSize ? nextPage : 1);
                                setPageSize(nextSize as 20 | 50 | 100);
                            },
                        }}
                        onChange={(_pagination, _filters, sorter, extra) => {
                            if (extra.action === 'sort') {
                                handleTableSortChange(sorter);
                            }
                        }}
                    />
                )}
            </Card>

            <Modal title="Chọn Nhà Cung Cấp cho PO" open={isSelectSupplierOpen} onCancel={() => setIsSelectSupplierOpen(false)} onOk={() => proceedCreatePooled(targetSupplierId)}>
                <p>Bạn đang tạo PO gộp cho {selectedReqs.length} vật tư. Vui lòng chọn NCC:</p>
                <Select
                    style={{ width: '100%' }}
                    value={targetSupplierId}
                    disabled={selectedSupplierIds(selectedReqs).length > 0}
                    placeholder="Chọn NCC..."
                    showSearch optionFilterProp="label"
                    onChange={v => setTargetSupplierId(v)}
                    options={suppliers.map(s => ({ label: s.name, value: s.id }))}
                />
            </Modal>

            {/* MODAL DETAIL */}
            <Modal
                title={
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingRight: 32 }}>
                        <span>Chi tiết: {currentPO?.po_code}</span>
                        {currentPO && getCustomerName(currentPO) !== '-' && (
                            <span style={{ fontSize: 14, fontWeight: 'normal', color: '#666' }}>
                                KH: {getCustomerName(currentPO)}
                            </span>
                        )}
                    </div>
                }
                open={isDetailOpen}
                onCancel={() => setIsDetailOpen(false)}
                width={1200}
                style={{ top: 20 }}
                footer={[
                    <PoPortalLinkActions
                        key="portal"
                        po={currentPO}
                        canUpdate={canUpdate}
                        isOpen={isDetailOpen}
                        onLinkRenewed={(poId, uuid, expiresAt) =>
                            setCurrentPO((prev: any) => applyPortalLinkToPo(prev, poId, uuid, expiresAt))
                        }
                    />,
                    <Button key="print" icon={<PrinterOutlined />} onClick={() => setIsPrintModalOpen(true)}>In PO</Button>,
                    <Button key="export" icon={<FileExcelOutlined />} onClick={() => exportPOToExcel(currentPO, editingItems, packingList)} style={{ backgroundColor: '#107c41', color: 'white' }}>Xuất Excel</Button>,
                    canCreateReceipt && (
                        <Tooltip title={currentPO && receiptStatusBlocked ? `Không thể tạo phiếu nhập khi PO ở trạng thái ${currentPO.status}` : ''}>
                            <Button
                                key="receipt"
                                icon={<ImportOutlined />}
                                type="dashed"
                                disabled={receiptStatusBlocked}
                                onClick={currentPO?.type === 'OUTSOURCING' ? () => setIsGcReceiptOpen(true) : handleCreateReceipt}
                            >
                                Tạo Phiếu Kho
                            </Button>
                        </Tooltip>
                    ),
                    canUpdate && currentPO?.type !== 'POOLED' && currentPO?.status === 'PARTIAL_DELIVERED' && (
                        <Button key="close-short" onClick={() => { setReasonText(''); setReasonAction('close-short'); }}>Đóng PO giao thiếu</Button>
                    ),
                    canRevertStatus && ['SENT', 'CONFIRMED', 'ORDERED'].includes(currentPO?.status) && Number(currentPO?.paid_amount || 0) === 0 && (
                        <Button key="revert-draft" icon={<RollbackOutlined />} onClick={() => { setReasonText(''); setReasonAction('revert-to-draft'); }}>Chuyển về nháp</Button>
                    ),
                    canUpdate && currentPO?.status !== 'CANCELLED' && (
                        <Popconfirm
                            key="cancel-po"
                            title={`Xác nhận hủy đơn mua hàng ${currentPO?.po_code || ''}?`}
                            okText="Hủy PO"
                            cancelText="Đóng"
                            okButtonProps={{ danger: true }}
                            onConfirm={() => handleStatusChange(currentPO.id, 'CANCELLED')}
                        >
                            <Button danger>Hủy PO</Button>
                        </Popconfirm>
                    ),
                    canUpdate && <Button key="save" type="primary" onClick={handleSavePOChanges}>Lưu Thay Đổi</Button>,
                    <Button key="close" onClick={() => setIsDetailOpen(false)}>Đóng</Button>
                ]}
            >
                <Modal
                    open={reasonAction !== null}
                    title={reasonAction === 'close-short' ? `Đóng đơn mua giao thiếu ${currentPO?.po_code || ''}` : `Chuyển đơn mua ${currentPO?.po_code || ''} về nháp`}
                    okText="Xác nhận"
                    cancelText="Hủy"
                    confirmLoading={reasonSubmitting}
                    okButtonProps={{ disabled: !reasonText.trim() }}
                    onOk={submitReasonAction}
                    onCancel={() => setReasonAction(null)}
                    destroyOnClose
                >
                    <Alert
                        type="info"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={reasonAction === 'close-short'
                            ? 'Đơn sẽ được đóng, không nhận thêm hàng. Công nợ phải trả tính theo giá trị hàng đã thực nhận.'
                            : 'Chỉ áp dụng khi đơn chưa có phiếu nhập/xuất kho và chưa thanh toán.'}
                    />
                    <Input.TextArea
                        rows={3}
                        maxLength={500}
                        placeholder="Lý do (bắt buộc)"
                        value={reasonText}
                        onChange={(e) => setReasonText(e.target.value)}
                    />
                </Modal>
                {showPoDraftStaffReminder(currentPO?.status) && (
                    <Alert type="info" showIcon style={{ marginBottom: 12 }} message={PO_DRAFT_STAFF_REMINDER} />
                )}
                {currentPO?.delivery_info?.short_close && (
                    <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Đơn đã đóng giao thiếu lúc ${formatVnDateTime(currentPO.delivery_info.short_close.closed_at)}${currentPO.delivery_info.short_close.closed_by?.username ? ` bởi ${currentPO.delivery_info.short_close.closed_by.username}` : ''}`}
                        description={`Lý do: ${currentPO.delivery_info.short_close.reason}`}
                    />
                )}
                <Descriptions size="small" bordered column={2} style={{ marginBottom: 16 }}>
                    {currentPO?.id && (
                        <Descriptions.Item label="Chứng từ gốc" span={2}>
                            <OriginalDocumentLink resultType="purchase_order" resultId={currentPO.id} />
                        </Descriptions.Item>
                    )}
                    <Descriptions.Item label="NCC">
                        <Select
                            showSearch
                            style={{ width: 250 }}
                            disabled={Boolean(currentPO?.parent_po_id)}
                            value={currentPO?.supplier?.id}
                            onChange={(id) => setCurrentPO({ ...currentPO, supplier: { ...currentPO.supplier, id: id, name: suppliers.find(s => s.id === id)?.name, is_active: suppliers.find(s => s.id === id)?.is_active } })}
                            options={withCurrentCatalogOption(
                                suppliers.map((s: any) => ({ label: s.name, value: s.id })),
                                currentPO?.supplier?.id,
                                currentPO?.supplier,
                            )}
                            optionFilterProp="label"
                        />
                    </Descriptions.Item>
                    <Descriptions.Item label="Trạng thái">
                        <Space direction="vertical" size={4}>
                            <Select
                                style={{ width: 150 }}
                                value={currentPO?.status || 'DRAFT'}
                                disabled={!canUpdate}
                                onChange={(status) => handleStatusChange(currentPO.id, status)}
                                options={[
                                    { value: 'DRAFT', disabled: true, label: 'Nháp' },
                                    { value: 'SENT', disabled: missingDraftSupplier || currentPO?.status !== 'DRAFT', label: 'Đã gửi NCC' },
                                    { value: 'CONFIRMED', disabled: missingDraftSupplier || !['DRAFT', 'SENT'].includes(currentPO?.status), label: 'NCC xác nhận' },
                                    { value: 'ORDERED', disabled: currentPO?.status !== 'CONFIRMED', label: 'Đã đặt hàng' },
                                    { value: 'PARTIAL_DELIVERED', disabled: true, label: <><ClockCircleOutlined /> Giao 1 phần</> },
                                    { value: 'DELIVERED', disabled: currentPO?.type !== 'OUTSOURCING' || !['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'].includes(currentPO.status), label: <><CheckCircleOutlined /> Đã giao đủ</> },
                                    { value: 'COMPLETED', disabled: currentPO?.status !== 'DELIVERED', label: <><DollarOutlined /> Đã thanh toán</> },
                                    { value: 'CANCELLED', disabled: !['DRAFT', 'SENT', 'CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'].includes(currentPO?.status), label: <><CloseCircleOutlined /> Đã hủy</> },
                                ]}
                            />
                            {missingDraftSupplier && <div>Chọn nhà cung cấp và lưu trước khi gửi đơn.</div>}
                        </Space>
                    </Descriptions.Item>
                    <Descriptions.Item label="Tiền hàng">
                        <b>{modalPoTotals.preVatAmount.toLocaleString()} ₫</b>
                    </Descriptions.Item>
                    <Descriptions.Item label="Thuế VAT">
                        {pooledDetail ? <Space wrap>{pooledVat}</Space> : (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <InputNumber 
                                size="small"
                                addonBefore="VAT %" 
                                style={{ width: 120 }} 
                                min={0} max={100} 
                                value={currentPO?.vat_rate} 
                                onChange={v => setCurrentPO({...currentPO, vat_rate: v})} 
                            />
                            <span>= <b>{modalPoTotals.vatAmount.toLocaleString()} ₫</b></span>
                            {currentPO?.vat_basis === 'PRE_VAT' && <Tag color="default">Trước VAT</Tag>}
                        </div>
                        )}
                    </Descriptions.Item>
                    {pooledDetail && <Descriptions.Item label="Phí trên PO">
                        <b>{modalPoTotals.shippingFee.toLocaleString()} ₫</b>
                    </Descriptions.Item>}
                    <Descriptions.Item label="Tổng tiền" span={2}>
                        <div>
                            <b style={{ fontSize: 16 }}>{modalPoTotals.totalAmount.toLocaleString()} ₫</b>
                            {receiptShippingFee > 0 && (
                                <div style={{ color: '#8c8c8c', fontSize: 12, marginTop: 2 }}>
                                    Phí vận chuyển (phiếu nhập kho): {receiptShippingFee.toLocaleString()} ₫ — không tính vào công nợ NCC
                                </div>
                            )}
                        </div>
                    </Descriptions.Item>
                    <Descriptions.Item label="Đã trả" contentStyle={{ color: 'green', fontWeight: 'bold' }}>{Number(currentPO?.paid_amount).toLocaleString()} ₫</Descriptions.Item>
                    <Descriptions.Item label="Còn lại" contentStyle={{ color: 'red' }}>{modalRemainingAmount.toLocaleString()} ₫</Descriptions.Item>
                    <Descriptions.Item label="Ngày giao hàng">
                        <DatePicker
                            style={{ width: '100%' }}
                            value={currentPO?.expected_delivery_date ? vnCalendarDay(currentPO.expected_delivery_date) : null}
                            onChange={(d) => setCurrentPO({ ...currentPO, expected_delivery_date: d ? d.format('YYYY-MM-DD') : null })}
                            format="DD/MM/YYYY"
                        />
                    </Descriptions.Item>
                    <Descriptions.Item label="Timeline KHSX" span={2}>
                        {currentPO?.pfo?.planned_start_date && currentPO?.pfo?.committed_finish_date ? (
                            <span style={{ color: '#272F72', fontWeight: 500 }}>
                                {dayjs(currentPO.pfo.planned_start_date).format('DD/MM/YYYY')} - {dayjs(currentPO.pfo.committed_finish_date).format('DD/MM/YYYY')}
                            </span>
                        ) : (
                            <span style={{ color: '#999' }}>Chưa có KHSX</span>
                        )}
                    </Descriptions.Item>
                    {isProjectsEnabled && (
                    <Descriptions.Item label="Dự án & Task" span={1}>
                        <div style={{ display: 'flex', gap: 5, flexDirection: 'column' }}>
                            <Select 
                                allowClear 
                                placeholder="Chọn dự án..." 
                                style={{ width: '100%' }}
                                value={currentPO?.project_id}
                                onChange={(val) => setCurrentPO({ ...currentPO, project_id: val, task_id: null })}
                            >
                                {projects.map(p => <Select.Option key={p.id} value={p.id}>{p.title || p.name}</Select.Option>)}
                            </Select>
                            <Select 
                                allowClear 
                                placeholder="Chọn công việc (Task)..." 
                                style={{ width: '100%' }}
                                disabled={!currentPO?.project_id}
                                value={currentPO?.task_id}
                                onChange={(val) => setCurrentPO({ ...currentPO, task_id: val })}
                            >
                                {projectTasks.map((t: any) =>
                                    <Select.Option key={t.id} value={t.id}>{t.title}</Select.Option>
                                )}
                            </Select>
                        </div>
                    </Descriptions.Item>
                    )}
                    <Descriptions.Item label="Ghi chú chung" span={isProjectsEnabled ? 2 : 3}>
                        <Input.TextArea
                            rows={2}
                            value={currentPO?.note}
                            onChange={(e) => setCurrentPO({ ...currentPO, note: e.target.value })}
                            placeholder="Ghi chú chung cho đơn hàng..."
                        />
                    </Descriptions.Item>
                </Descriptions>

                <Tabs defaultActiveKey="1" items={[
                    {
                        key: '1', label: 'Chi tiết Đơn hàng', children: (
                            <>
                            {pooledDetail && <p>Sửa giá, số lượng ở từng PO con</p>}
                            <Table
                                dataSource={editingItems}
                                rowKey="id"
                                pagination={false}
                                size="small"
                                expandable={{
                                    expandedRowRender: (r: any) => {
                                        let materialHtml = null;
                                        if (currentPO?.type === 'MATERIAL' && r.material) {
                                            const relatedProducts = planProducts.filter(p => 
                                                p.materials && p.materials.some((m: any) => m.key === r.material.id)
                                            );
                                            if (relatedProducts.length > 0) {
                                                materialHtml = (
                                                    <div style={{ paddingLeft: 30, color: '#272F72', fontSize: 13, marginBottom: 8 }}>
                                                        <b style={{color: '#666'}}>Dùng cho SP (SO):</b> {relatedProducts.map(p => `${p.product?.name || p.name} (${p.quantity})`).join(', ')}
                                                    </div>
                                                );
                                            }
                                        }
                                        
                                        let poDetailsHtml = null;
                                        if (r.po_details && r.po_details.length > 0) {
                                            poDetailsHtml = (
                                                <div style={{ padding: '10px 20px', backgroundColor: '#fafafa', borderRadius: 4, border: '1px solid #e8e8e8' }}>
                                                    <div style={{ marginBottom: 8, fontWeight: 'bold', color: '#272F72' }}>Chi tiết từng PO:</div>
                                                    <Table
                                                        dataSource={r.po_details}
                                                        rowKey="po_code"
                                                        pagination={false}
                                                        size="small"
                                                        columns={[
                                                            { title: 'Mã PO', dataIndex: 'po_code', width: 150 },
                                                            { title: 'Số lượng', dataIndex: 'quantity', width: 120, align: 'right', render: v => Number(v || 0).toLocaleString() },
                                                            { title: 'Đơn giá', dataIndex: 'unit_price', width: 120, align: 'right', render: v => Number(v || 0).toLocaleString() },
                                                            { title: 'Thành tiền', dataIndex: 'subtotal', align: 'right', render: v => <b>{Number(v || 0).toLocaleString()}</b> }
                                                        ]}
                                                    />
                                                </div>
                                            );
                                        }

                                        if (!materialHtml && !poDetailsHtml) return null;
                                        
                                        return (
                                            <>
                                                {materialHtml}
                                                {poDetailsHtml}
                                            </>
                                        );
                                    },
                                    rowExpandable: (r: any) => {
                                        let hasMaterialInfo = false;
                                        if (currentPO?.type === 'MATERIAL' && r.material) {
                                            hasMaterialInfo = planProducts.some(p => p.materials && p.materials.some((m: any) => m.key === r.material.id));
                                        }
                                        let hasPoDetails = r.po_details && r.po_details.length > 0;
                                        return hasMaterialInfo || hasPoDetails;
                                    }
                                }}
                                columns={[
                                    {
                                        title: 'Tên hàng', width: 200, render: (r: any, _: any, index: number) => {
                                            // Handle Product Relinking (Select)
                                            if (r.product || (!r.material && r.description)) {
                                                return <Select
                                                disabled={pooledDetail}
                                                    showSearch
                                                    style={{ width: '100%' }}
                                                    value={r.product_id || r.product?.id}
                                                    placeholder="Chọn sản phẩm..."
                                                    optionFilterProp="label"
                                                    onChange={(val) => {
                                                        const p = products.find(prod => prod.id === val);
                                                        const newItems = [...editingItems];
                                                        if (p) {
                                                            newItems[index].product = p;
                                                            newItems[index].product_id = p.id;
                                                            // Optional: Update description? 
                                                            // Ideally we keep existing desc or allow manual update, 
                                                            // but changing product usually implies a fix.
                                                            // We leave description column to handle display based on NEW product.
                                                        }
                                                        setEditingItems(newItems);
                                                    }}
                                                    options={products.map(p => ({ label: p.name, value: p.id }))}
                                                />
                                            }

                                            // Material Fallback
                                            if (r.material) return <b>{r.material.name}</b>;

                                            return r.description;
                                        }
                                    },
                                    ...((currentPO?.type === 'OUTSOURCING' || (currentPO?.type === 'POOLED' && editingItems.some((i: any) => !i.material))) ? [
                                        { title: 'Màu MT', width: 100, render: (r: any) => <span>{r.product?.attributes?.front_color || '-'}</span> },
                                        { title: 'Màu MS', width: 100, render: (r: any) => <span>{r.product?.attributes?.back_color || '-'}</span> }
                                    ] : []),
                                    ...(currentPO?.type === 'MATERIAL' ? [
                                        {
                                            title: 'Màu vải MT', width: 120, render: (r: any, _: any, index: number) => (
                                                <AutoComplete
                                                    allowClear
                                                    style={{ width: '100%' }}
                                                    placeholder="Chọn màu..."
                                                    value={r.front_color}
                                                    onChange={(val) => {
                                                        const newItems = [...editingItems];
                                                        newItems[index].front_color = val;
                                                        setEditingItems(newItems);
                                                    }}
                                                    options={uniqueFrontColors.map(c => ({ value: c as string }))}
                                                    filterOption={(inputValue, option) =>
                                                        (option?.value as string)?.toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
                                                    }
                                                />
                                            )
                                        },
                                        {
                                            title: 'Màu vải MS', width: 120, render: (r: any, _: any, index: number) => (
                                                <AutoComplete
                                                    allowClear
                                                    style={{ width: '100%' }}
                                                    placeholder="Chọn màu..."
                                                    value={r.back_color}
                                                    onChange={(val) => {
                                                        const newItems = [...editingItems];
                                                        newItems[index].back_color = val;
                                                        setEditingItems(newItems);
                                                    }}
                                                    options={uniqueBackColors.map(c => ({ value: c as string }))}
                                                    filterOption={(inputValue, option) =>
                                                        (option?.value as string)?.toUpperCase().indexOf(inputValue.toUpperCase()) !== -1
                                                    }
                                                />
                                            )
                                        }
                                    ] : []),
                                    {
                                        title: 'Mô tả', width: 200, render: (r: any, _: any, index: number) => {
                                            let defaultContent = '';
                                            if (currentPO?.type === 'MATERIAL') {
                                                const mt = r.front_color || '';
                                                const ms = r.back_color || '';
                                                const name = r.material?.name || r.product?.name || r.description || '';
                                                if (mt || ms) {
                                                    defaultContent = `${mt}${ms ? '/' + ms : ''}---${name}`;
                                                } else {
                                                    defaultContent = name;
                                                }
                                            } else {
                                                if (r.product?.processing_description) {
                                                    defaultContent = r.product.processing_description;
                                                } else if (!r.material && r.description) {
                                                    const match = r.description.match(/^(.+?)\s*\([^)]+\)\s*$/);
                                                    if (match) defaultContent = match[1].trim();
                                                    else defaultContent = r.description;
                                                } else if (r.product?.name) {
                                                    defaultContent = r.product.name;
                                                }
                                            }

                                            let displayValue = r.description !== undefined && r.description !== null ? r.description : defaultContent;
                                            if (currentPO?.type === 'OUTSOURCING' && r.product?.processing_description) {
                                                if (!r.description || (r.product.sku && r.description.includes(r.product.sku))) {
                                                    displayValue = r.product.processing_description;
                                                }
                                            }

                                            return <Input.TextArea 
                                                disabled={pooledDetail}
                                                autoSize={{ minRows: 1, maxRows: 3 }}
                                                placeholder="Nhập mô tả..."
                                                value={displayValue}
                                                onChange={(e) => {
                                                    const newItems = [...editingItems];
                                                    newItems[index].description = e.target.value;
                                                    setEditingItems(newItems);
                                                }}
                                            />;
                                        }
                                    },
                                    { title: 'Tổng Cần (Gốc)', width: 80, align: 'center', render: (r: any) => <span>{Number(r.raw_quantity || 0).toLocaleString()} {r.material?.unit}</span> },
                                    { title: '% Hao hụt', width: 70, align: 'center', render: (r: any) => <Tag color="orange">{r.wastage_rate || 0}%</Tag> },
                                    { title: 'Tổng (+Hao hụt) (Gốc)', width: 100, align: 'center', render: (r: any) => <b>{Number(r.total_quantity || r.quantity).toLocaleString()} {r.material?.unit}</b> },
                                    {
                                        title: 'SL Quy Đổi (Mua)', width: 110, render: (r: any, _: any, index: number) => {
                                            const factor = r.material ? Number(r.material.conversion_factor || 1) : 1;
                                            const unit = r.material ? r.material.purchase_unit : '';

                                            const val = factor > 1 ? Number(((r.quantity || 0) / factor).toFixed(2)) : (r.quantity || 0);
                                            return <InputNumber
                                                disabled={pooledDetail}
                                                value={val}
                                                min={0}
                                                style={{ width: '100%' }}
                                                onChange={(v) => {
                                                    const newQ = factor > 1 ? Number(v) * factor : Number(v);
                                                    const newItems = [...editingItems];
                                                    newItems[index].quantity = newQ;
                                                    // Note: Giữ nguyên logic subtotal = SL Gốc * Đơn giá (gốc)
                                                    newItems[index].subtotal = calculatePurchaseLineSubtotal(newQ, newItems[index].unit_price);
                                                    setEditingItems(newItems);
                                                }}
                                                addonAfter={unit}
                                            />
                                        }
                                    },
                                    {
                                        title: 'Đơn giá (theo ĐVT Gốc)', width: 160, render: (r: any, _: any, index: number) => (
                                            <InputNumber
                                                disabled={pooledDetail}
                                                value={r.unit_price}
                                                min={0}
                                                style={{ width: '100%' }}
                                                formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                                onChange={(v) => {
                                                    const newItems = [...editingItems];
                                                    newItems[index].unit_price = Number(v);
                                                    newItems[index].subtotal = calculatePurchaseLineSubtotal(newItems[index].quantity, v);
                                                    setEditingItems(newItems);
                                                }}
                                            />
                                        )
                                    },
                                    {
                                        title: 'Ghi chú', width: 210, render: (r: any, _: any, index: number) => (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <Input.TextArea
                                                    disabled={pooledDetail}
                                                    autoSize={{ minRows: 1, maxRows: 3 }}
                                                    placeholder="Ghi chú PO (in/NCC)..."
                                                    value={r.note}
                                                    onChange={(e) => {
                                                        const newItems = [...editingItems];
                                                        newItems[index].note = e.target.value;
                                                        setEditingItems(newItems);
                                                    }}
                                                />
                                                <Input.TextArea
                                                    disabled={pooledDetail}
                                                    autoSize={{ minRows: 1, maxRows: 3 }}
                                                    placeholder="Ghi chú gửi xưởng (NCC xem được trên cổng)..."
                                                    value={r.internal_note}
                                                    style={{ color: '#cf1322', fontSize: 12 }}
                                                    onChange={(e) => {
                                                        const newItems = [...editingItems];
                                                        newItems[index].internal_note = e.target.value;
                                                        setEditingItems(newItems);
                                                    }}
                                                />
                                                {!pooledDetail && (
                                                    <label style={{ fontSize: 12 }}>
                                                        Ghi chú nội bộ (chỉ nhân viên thấy)
                                                        <Input.TextArea
                                                            disabled={!canUpdate}
                                                            autoSize={{ minRows: 1, maxRows: 3 }}
                                                            maxLength={1000}
                                                            value={r.staff_note ?? ''}
                                                            onChange={(e) => setEditingItems(items => items.map((item, idx) =>
                                                                idx === index ? { ...item, staff_note: e.target.value } : item
                                                            ))}
                                                        />
                                                    </label>
                                                )}
                                            </div>
                                        )
                                    },
                                    {
                                        title: 'Thành tiền',
                                        render: (r: any) => {
                                            const lineSubtotal = currentPO?.type === 'POOLED' && r.subtotal !== undefined && r.subtotal !== null
                                                ? Number(r.subtotal)
                                                : calculatePurchaseLineSubtotal(r.quantity, r.unit_price);
                                            return <b>{lineSubtotal.toLocaleString()}</b>;
                                        }
                                    },
                                    ...(shouldShowPoQcColumn(currentPO) ? [{
                                        title: 'Lượt QC',
                                        width: 150,
                                        render: (r: any) => (
                                            <PoItemQcCell
                                                po={currentPO}
                                                itemId={r.id}
                                                canUpdate={canUpdate}
                                                onExtraAdded={(poId, itemId, newRemaining, count) =>
                                                    setCurrentPO((prev: any) => applyQcExtraToPo(prev, itemId, newRemaining, count, poId))
                                                }
                                            />
                                        )
                                    }] : [])

                                ]}

                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 24, marginTop: 12, padding: '8px 12px', background: '#fafafa', borderRadius: 4, border: '1px solid #f0f0f0' }}>
                                <span>Tiền hàng: <b>{modalPoTotals.preVatAmount.toLocaleString()} ₫</b></span>
                                {pooledDetail ? <>
                                    {pooledVat}
                                    <span>Phí trên PO: <b>{modalPoTotals.shippingFee.toLocaleString()} ₫</b></span>
                                </> : <span>VAT: <b>{modalPoTotals.vatAmount.toLocaleString()} ₫</b></span>}
                                <span>Tổng tiền PO: <b style={{ color: '#cf1322' }}>{modalPoTotals.totalAmount.toLocaleString()} ₫</b></span>
                                {receiptShippingFee > 0 && (
                                    <span style={{ color: '#8c8c8c' }}>
                                        Phí vận chuyển (phiếu nhập kho): {receiptShippingFee.toLocaleString()} ₫ — không tính vào công nợ NCC
                                    </span>
                                )}
                            </div>
                            </>
                        )
                    },
                    // Renamed from key '3' to '2' effectively in the UI flow, or just keep key logic simpler
                    // Removed old "Thông tin giao hàng" tab that used removed state variables.

                    // Only show Packing Matrix for MATERIAL POs
                    ...(currentPO?.type !== 'OUTSOURCING' ? [{
                        key: '3', label: 'Thông tin đóng gói', children: (
                            <div>
                                <div style={{ marginBottom: 10 }}>
                                    <span style={{ marginLeft: 10, color: '#888' }}>Thông tin đóng gói được tạo tự động từ danh sách NPL</span>
                                </div>
                                <Table
                                    dataSource={packingList}
                                    rowKey="id"
                                    pagination={false}
                                    size="small"
                                    scroll={{ x: 1200 }}
                                    columns={[
                                        {
                                            title: 'Mã PO Form', width: 100, align: 'center', render: (t: any, r: any, idx: number) => <b>{idx + 1}</b>
                                        },
                                        {
                                            title: 'Tên NPL', width: 250, render: (_t, r) => renderPackingName(r)
                                        },
                                        {
                                            title: 'Tổng SL', width: 100, align: 'right', render: (t, r, idx) => {
                                                const matchingItem = findMatchingPOItem(editingItems, r);
                                                const qty = matchingItem ? Number(matchingItem.quantity) : (r.quantity ? Number(r.quantity) : 0);
                                                return <b>{qty > 0 ? qty.toLocaleString() : '-'}</b>;
                                            }
                                        },
                                        {
                                            title: 'N1', width: 100, render: (t, r, idx) => <Input value={r.n1} onChange={e => {
                                                const list = [...packingList]; list[idx].n1 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'N2', width: 100, render: (t, r, idx) => <Input value={r.n2} onChange={e => {
                                                const list = [...packingList]; list[idx].n2 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'C1', width: 100, render: (t, r, idx) => <Input value={r.c1} onChange={e => {
                                                const list = [...packingList]; list[idx].c1 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'C2', width: 100, render: (t, r, idx) => <Input value={r.c2} onChange={e => {
                                                const list = [...packingList]; list[idx].c2 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'G1', width: 100, render: (t, r, idx) => <Input value={r.g1} onChange={e => {
                                                const list = [...packingList]; list[idx].g1 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'G2', width: 100, render: (t, r, idx) => <Input value={r.g2} onChange={e => {
                                                const list = [...packingList]; list[idx].g2 = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'Kiện lẻ', width: 100, render: (t, r, idx) => <Input value={r.odd} onChange={e => {
                                                const list = [...packingList]; list[idx].odd = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'Kiện viền', width: 100, render: (t, r, idx) => <Input value={r.border} onChange={e => {
                                                const list = [...packingList]; list[idx].border = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: 'Tổng Nhập', width: 80, render: (t, r) => {
                                                const total =
                                                    Number(r.n1 || 0) + Number(r.n2 || 0) +
                                                    Number(r.c1 || 0) + Number(r.c2 || 0) +
                                                    Number(r.g1 || 0) + Number(r.g2 || 0) +
                                                    Number(r.odd || 0) + Number(r.border || 0);
                                                return <b>{total}</b>;
                                            }
                                        },
                                        {
                                            title: 'Ghi chú', render: (t, r, idx) => <Input value={r.note} onChange={e => {
                                                const list = [...packingList]; list[idx].note = e.target.value; setPackingList(list);
                                            }} />
                                        },
                                        {
                                            title: '', width: 40, fixed: 'right' as const, render: (t, r, idx) => <Button danger icon={<DeleteOutlined />} size="small" type="text" onClick={() => {
                                                const list = [...packingList]; list.splice(idx, 1); setPackingList(list);
                                            }} />
                                        }
                                    ]}
                                />

                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                                    <b>Thông tin Sản phẩm trong Kế hoạch</b>
                                    <Input
                                        placeholder="Tìm kiếm sản phẩm (Tên, SKU)"
                                        style={{ width: 300 }}
                                        allowClear
                                        prefix={<SearchOutlined />}
                                        value={planSearchText}
                                        onChange={e => setPlanSearchText(e.target.value)}
                                    />
                                </div>
                                <Table
                                    dataSource={planProducts.filter(p => !planSearchText ||
                                        p.sku.toLowerCase().includes(planSearchText.toLowerCase()) ||
                                        p.name.toLowerCase().includes(planSearchText.toLowerCase())
                                    )}
                                    rowKey="sku"
                                    size="small"
                                    pagination={{ pageSize: 10 }}
                                    columns={[
                                        { title: 'SKU', dataIndex: 'sku', width: 150 },
                                        { title: 'Tên sản phẩm', dataIndex: 'name' },
                                        { title: 'Tổng SL (Sản phẩm)', dataIndex: 'quantity', width: 150, align: 'right', render: v => <b>{Number(v).toLocaleString()}</b> }
                                    ]}
                                    expandable={{
                                        expandedRowRender: record => (
                                            <div style={{ padding: '10px 20px', backgroundColor: '#f9f9f9', borderRadius: 4 }}>
                                                <div style={{ marginBottom: 5, fontWeight: 'bold', color: '#272F72' }}>Chi tiết NPL cần thiết:</div>
                                                <Table
                                                    dataSource={record.materials}
                                                    rowKey="key"
                                                    pagination={false}
                                                    size="small"
                                                    columns={[
                                                        { title: 'Mã NPL', dataIndex: 'material_code', width: 120 },
                                                        { title: 'Tên NPL', dataIndex: 'material_name' },
                                                        { title: 'ĐM / 1 SP', dataIndex: 'unit_norm', width: 120, align: 'right', render: v => Number(v).toLocaleString() },
                                                        { title: 'Tổng Cần', dataIndex: 'total_norm', width: 120, align: 'right', render: v => <b style={{ color: '#fa8c16' }}>{Number(v).toLocaleString()}</b> }
                                                    ]}
                                                />
                                            </div>
                                        ),
                                        rowExpandable: record => record.materials && record.materials.length > 0,
                                    }}
                                />
                            </div>
                        )
                    },
                    {
                        key: '4', label: 'Quản lý Giao hàng', children: (
                            <div>
                                <div style={{ marginBottom: 10, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: '#888' }}>
                                        Theo dõi tiến độ giao hàng và tạo phiếu nhập kho.
                                    </span>
                                    <Space>
                                        {canCreateReceipt && <Button type="primary" ghost size="small" disabled={!canCreateInventory && receiptStatusBlocked} onClick={handleCreateMatrixReceipt} loading={isSavingMatrix || isDeliveryLoading}>+ Tạo Phiếu Kho (Theo Form)</Button>}
                                        {(canCreate || canCreateInventory) && (() => {
                                            const totalReturnable = (poReturnableInfo?.receipt_items || []).reduce(
                                                (sum: number, it: any) => sum + Number(it.returnable_quantity || 0),
                                                0,
                                            );
                                            const hasCompletedReceipt = poReturnableInfo
                                                ? Boolean(poReturnableInfo.eligible)
                                                : (poReceipts || []).some((r: any) => r.status === 'COMPLETED');
                                            const blockReason =
                                                getVendorReturnBlockReason(currentPO?.status, hasCompletedReceipt) ||
                                                (poReturnableInfo && !poReturnableInfo.eligible
                                                    ? poReturnableInfo.ineligible_reason
                                                    : poReturnableInfo && totalReturnable <= 0
                                                    ? 'Đã hết số lượng còn được trả trên các phiếu nhập kho'
                                                    : null);
                                            return (
                                                <Tooltip title={blockReason || ''}>
                                                    <Button
                                                        danger
                                                        size="small"
                                                        icon={<RollbackOutlined />}
                                                        disabled={Boolean(blockReason)}
                                                        onClick={() => {
                                                            setReturnReceiptId(null);
                                                            setIsCreateReturnOpen(true);
                                                        }}
                                                    >
                                                        {currentPO?.type === 'POOLED' ? 'Trả hàng theo PO con' : 'Trả hàng NCC'}
                                                    </Button>
                                                </Tooltip>
                                            );
                                        })()}
                                        {canUpdate && currentPO?.type === 'OUTSOURCING' && ['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED'].includes(currentPO.status) && (
                                            <Popconfirm title="Xác nhận đã giao đủ hàng?" onConfirm={() => handleStatusChange(currentPO.id, 'DELIVERED')}>
                                                <Button type="primary" style={{ background: '#52c41a', borderColor: '#52c41a' }} size="small" icon={<CheckCircleOutlined />}>Đã giao đủ</Button>
                                            </Popconfirm>
                                        )}
                                    </Space>
                                </div>

                                {/* MỚI: Bảng Lịch sử Phiếu Nhập Kho */}
                                {poReceipts && poReceipts.length > 0 ? (
                                    <div style={{ marginBottom: 16 }}>
                                        <div style={{ fontWeight: 600, color: '#272F72', marginBottom: 8 }}>Lịch sử Phiếu Nhập Kho</div>
                                        <Table
                                            dataSource={poReceipts}
                                            rowKey="id"
                                            size="small"
                                            pagination={false}
                                            columns={[
                                                { title: 'Mã PNK', dataIndex: 'code', render: (t) => <b>{t}</b> },
                                                { 
                                                    title: 'Trạng thái', 
                                                    dataIndex: 'status', 
                                                    render: (s) => (
                                                        <Tag color={s === 'COMPLETED' ? 'green' : s === 'DRAFT' ? 'orange' : 'default'}>
                                                            {s === 'COMPLETED' ? 'Đã nhập kho' : s === 'DRAFT' ? 'Chờ duyệt' : s}
                                                        </Tag>
                                                    ) 
                                                },
                                                { title: 'Ngày tạo', dataIndex: 'created_at', render: (t) => formatVnDateTime(t) },
                                                { 
                                                    title: 'Tổng SL', 
                                                    render: (_, r) => {
                                                        const total = (r.items || []).reduce((acc: number, item: any) => acc + Number(item.quantity || 0), 0);
                                                        return <b>{total.toLocaleString()}</b>;
                                                    } 
                                                },
                                                { title: 'Ghi chú', dataIndex: 'note' },
                                                {
                                                    title: 'Thao tác',
                                                    width: 115,
                                                    align: 'right' as const,
                                                    render: (_: any, r: any) =>
                                                        (canCreate || canCreateInventory) && r.status === 'COMPLETED' ? (
                                                            <Button
                                                                size="small"
                                                                danger
                                                                icon={<RollbackOutlined />}
                                                                onClick={() => {
                                                                    setReturnReceiptId(r.id);
                                                                    setIsCreateReturnOpen(true);
                                                                }}
                                                            >
                                                                Trả hàng
                                                            </Button>
                                                        ) : null,
                                                },
                                            ]}
                                        />
                                    </div>
                                ) : null}

                                <div style={{ fontWeight: 600, color: '#cf1322', marginBottom: 8, marginTop: 16 }}>Chi tiết hàng hóa & Quản lý giao hàng theo PO (Ma trận Cây / Cuộn / Kiện):</div>
                                <Table
                                    dataSource={packingList}
                                    rowKey="id"
                                    size="small"
                                    pagination={false}
                                    scroll={{ x: 1200 }}
                                    columns={[
                                        { title: 'Mã PO Form', dataIndex: 'po_form_code', width: 80, align: 'center', render: (t: any, r: any, idx: number) => <b>{idx + 1}</b> },
                                        { title: 'Tên NPL', dataIndex: 'material_name', width: 200, render: (_t: any, r: any) => renderPackingName(r) },
                                        {
                                            title: 'Tổng SL ĐM', width: 80, align: 'right', render: (t, r, idx) => {
                                                const matchingItem = findMatchingPOItem(editingItems, r);
                                                const qty = matchingItem ? Number(matchingItem.quantity) : (r.quantity ? Number(r.quantity) : 0);
                                                return <b>{qty > 0 ? qty.toLocaleString() : '-'}</b>;
                                            }
                                        },
                                        {
                                            title: 'Tổng SL đặt', width: 80, align: 'right', render: (t, r) => {
                                                const total =
                                                    Number(r.n1 || 0) + Number(r.n2 || 0) +
                                                    Number(r.c1 || 0) + Number(r.c2 || 0) +
                                                    Number(r.g1 || 0) + Number(r.g2 || 0) +
                                                    Number(r.odd || 0) + Number(r.border || 0);
                                                return <b>{total}</b>
                                            }
                                        },
                                        {
                                            title: 'Tổng SL giao', width: 80, align: 'right', render: (t, r) => {
                                                const total =
                                                    Number(r.n1_input || 0) + Number(r.n2_input || 0) +
                                                    Number(r.c1_input || 0) + Number(r.c2_input || 0) +
                                                    Number(r.g1_input || 0) + Number(r.g2_input || 0) +
                                                    Number(r.odd_input || 0) + Number(r.border_input || 0);
                                                return <b style={{ color: total > 0 ? 'green' : 'inherit' }}>{total}</b>
                                            }
                                        },
                                        {
                                            title: 'N1', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'n1', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.n1_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].n1_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'N2', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'n2', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.n2_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].n2_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'C1', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'c1', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.c1_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].c1_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'C2', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'c2', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.c2_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].c2_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'G1', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'g1', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.g1_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].g1_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'G2', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'g2', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.g2_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].g2_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'Kiện lẻ', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'odd', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.odd_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].odd_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        },
                                        {
                                            title: 'Kiện viền', children: [
                                                { title: 'Đặt', width: 50, dataIndex: 'border', align: 'center', render: v => v || '-' },
                                                {
                                                    title: 'Giao', width: 60, align: 'center', render: (v, r: any, idx) => <Input size="small" style={{ textAlign: 'center', color: 'green' }} placeholder="0" value={r.border_input} onChange={(e) => {
                                                        const list = [...packingList]; list[idx].border_input = e.target.value; setPackingList(list);
                                                    }} />
                                                }
                                            ]
                                        }
                                    ]}
                                />
                            </div>
                        )
                    }] : []),
                    // --- MỚI: Tab Thiết kế & In ấn cho Gia công, PO NPL và PO Gộp ---
                    ...(isDesignEnabled ? [{
                        key: 'design_tab',
                        label: 'Thiết kế & In ấn',
                        children: (
                            <div>
                                <div style={{ marginBottom: 16 }}>
                                    <b>Cập nhật Thiết kế cho NPL / Sản phẩm:</b>
                                    <p style={{ color: '#888' }}>Liên kết mẫu in ấn/thêu/sơ đồ rập để quản lý quy cách sản xuất, định mức khổ vải và số mét in ấn theo sơ đồ.</p>
                                </div>
                                <Table
                                    dataSource={editingItems}
                                    rowKey={(r, idx) => r.id || idx}
                                    pagination={false}
                                    size="small"
                                    columns={[
                                        { title: 'Sản phẩm / NPL', render: (r: any) => r.product?.name || r.material?.name || r.description },
                                        {
                                            title: 'Chọn Sơ đồ Thiết kế / Rập',
                                            width: 500,
                                            render: (r: any, _: any, index: number) => (
                                                <Select
                                                    showSearch
                                                    allowClear
                                                    placeholder="Chọn sơ đồ In/Thêu/Rập..."
                                                    style={{ width: '100%', minWidth: 400 }}
                                                    value={r.print_design_id || r.print_design?.id}
                                                    onDropdownVisibleChange={(open) => {
                                                        if (open && canFetchDesignMarkers) {
                                                            api.get(`/designs/print-designs`).then(res => setPrintDesigns(res.data)).catch(() => ({ data: [] }));
                                                        }
                                                    }}
                                                    onChange={(val) => {
                                                        const newItems = [...editingItems];
                                                        newItems[index].print_design_id = val;
                                                        const foundDesign = printDesigns.find(d => d.id === val);
                                                        newItems[index].print_design = foundDesign;
                                                        
                                                        // Tự động tính toán số mét in/cắt theo sơ đồ nếu có
                                                        if (val && foundDesign) {
                                                            const pd = foundDesign;
                                                            if (pd.type === 'PRINT' && pd.tech_pack?.binsByFace) {
                                                                let maxH = 0;
                                                                Object.values(pd.tech_pack.binsByFace).forEach((bins: any) => {
                                                                    if (Array.isArray(bins)) {
                                                                        bins.forEach((b: any) => {
                                                                            if (b.h > maxH) maxH = b.h;
                                                                        });
                                                                    }
                                                                });
                                                                if (maxH > 0) {
                                                                    // Quy đổi cm sang m nếu cần
                                                                    const meters = maxH > 100 ? maxH / 100 : maxH;
                                                                    if (currentPO?.type === 'OUTSOURCING' || newItems[index].material?.unit?.toLowerCase().includes('m') || !newItems[index].material) {
                                                                        const nextQty = Number(meters.toFixed(2));
                                                                        newItems[index].quantity = nextQty;
                                                                        newItems[index].qty = nextQty;
                                                                        newItems[index].subtotal = calculatePurchaseLineSubtotal(nextQty, newItems[index].unit_price);
                                                                    }
                                                                }
                                                            }
                                                        }
                                                        
                                                        setEditingItems(newItems);
                                                    }}
                                                    filterOption={(input, option) => {
                                                        const text = option?.['data-search'] || '';
                                                        return typeof text === 'string' && text.toLowerCase().includes(input.toLowerCase());
                                                    }}
                                                    popupMatchSelectWidth={false}
                                                >
                                                    {printDesigns.map(pd => (
                                                        <Select.Option key={pd.id} value={pd.id} data-search={`[${pd.code}] ${pd.name} ${pd.type}`}>
                                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', padding: '4px 0', borderBottom: '1px solid #f0f0f0' }}>
                                                                <div style={{ fontWeight: 'bold', whiteSpace: 'normal', lineHeight: '1.2' }}>{pd.name}</div>
                                                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                                                                    <span style={{ fontSize: '12px', color: '#888' }}>{pd.code}</span>
                                                                    <Tag color={pd.type === 'PRINT' ? 'blue' : 'purple'} style={{ margin: 0, fontSize: 10, lineHeight: '14px' }}>{pd.type}</Tag>
                                                                    {pd.created_at && <span style={{ fontSize: '11px', color: '#bfbfbf' }}>{formatVnDate(pd.created_at)}</span>}
                                                                </div>
                                                            </div>
                                                        </Select.Option>
                                                    ))}
                                                </Select>
                                            )
                                        },
                                {
                                    title: 'Trạng thái Sơ đồ',
                                    render: (r: any) => {
                                        if (!r.print_design_id && !r.print_design) return <Tag color="default">Chưa liên kết</Tag>;
                                        return <Tag color="blue">Đã liên kết sơ đồ</Tag>;
                                    }
                                }
                            ]}
                        />
                    </div>
                )
            },
            // --- MỚI: Tab Sơ đồ rập cho Gia công, PO NPL và PO Gộp ---
            {
                key: 'sodo_tab',
                        label: 'Sơ đồ rập',
                        children: (
                            <div style={{ maxHeight: 600, overflowY: 'auto' }}>
                                {editingItems.filter((i: any) => i.print_design?.tech_pack?.resultsByFace).map((item: any, idx: number) => {
                                    const faces = item.print_design.tech_pack.faces || [];
                                    const resultsByFace = item.print_design.tech_pack.resultsByFace;
                                    
                                    const dataSource = faces.map((face: any) => {
                                        const stats = resultsByFace[face.id]?.stats;
                                        if (!stats) return null;
                                        return {
                                            key: face.id,
                                            name: face.name,
                                            runs: stats.runs,
                                            qtyPerFile: stats.qtyPerFile,
                                            totalQty: stats.totalQty,
                                            productQuantity: stats.productQuantity,
                                            width: stats.width,
                                            length: stats.length,
                                            remainderQty: stats.remainderQty,
                                            remainderLength: stats.remainderLength,
                                            expectedTotalLength: stats.expectedTotalLength,
                                            wasteArea: stats.wasteArea
                                        };
                                    }).filter(Boolean);

                                    return (
                                        <Card size="small" title={`Sơ đồ: ${item.description || item.product?.name || item.material?.name}`} key={idx} style={{ marginBottom: 16 }}>
                                            <Table
                                                size="small"
                                                pagination={false}
                                                dataSource={dataSource}
                                                columns={[
                                                    { title: 'Nội dung in / Rập', dataIndex: 'name', render: (t: string) => <b>{t}</b> },
                                                    { title: 'Số lượng SP', dataIndex: 'productQuantity', render: (v: number) => <b>{v || '-'}</b> },
                                                    { title: 'Số lần in / cắt', dataIndex: 'runs', render: (v: number, r: any) => r.remainderQty > 0 ? <span>{v} <br/><small style={{color: '#888'}}>+1 (lượt cuối)</small></span> : v },
                                                    { title: 'Số con/file', dataIndex: 'qtyPerFile', render: (v: number, r: any) => r.remainderQty > 0 ? <span>{v} <br/><small style={{color: '#888'}}>+ {r.remainderQty} (lượt cuối)</small></span> : v },
                                                    { title: 'Tổng mét vải (m)', dataIndex: 'expectedTotalLength', render: (v: number) => <b style={{ color: '#52c41a' }}>{(Number(v || 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b> },
                                                    { title: 'Khổ (cm)', dataIndex: 'width' },
                                                    { title: 'Kích thước / file (cm)', dataIndex: 'length', render: (v: number, r: any) => r.remainderQty > 0 ? <span><span style={{ color: '#cf1322' }}>{v?.toFixed(2)}</span> <br/><small style={{color: '#cf1322'}}>+ {r.remainderLength?.toFixed(2)} (lượt cuối)</small></span> : <span style={{ color: '#cf1322' }}>{v?.toFixed(2)}</span> },
                                                    { title: 'Dự kiến cần (m)', render: (r: any) => {
                                                        const factor = item.material ? Number(item.material.conversion_factor || 1) : 1;
                                                        const val = factor > 1 ? Number(((item.quantity || 0) / factor).toFixed(2)) : (item.quantity || 0);
                                                        return <b style={{ color: '#272F72' }}>{Number(val || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</b>;
                                                    }},
                                                    { title: 'Diện tích dư cuối (m²)', dataIndex: 'wasteArea', render: (v: number) => (Number(v || 0) / 10000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) },
                                                ]}
                                            />
                                        </Card>
                                    );
                                })}
                                {editingItems.filter((i: any) => i.print_design?.tech_pack?.resultsByFace).length === 0 && (
                                    <Alert message="Chưa có thông tin sơ đồ rập nào được liên kết trong đơn hàng này. Bạn có thể liên kết Sơ đồ tại tab 'Thiết kế & In ấn'." type="info" showIcon />
                                )}
                            </div>
                        )
                    }] : []),
                    // --- MỚI: Tab Bán Thành Phẩm cho PO Gia công (OUTSOURCING) ---
                    ...(currentPO?.type === 'OUTSOURCING' ? [{
                        key: 'btp_tab',
                        label: (
                            <span>
                                Bán thành phẩm
                                {Array.isArray(currentPO?.semi_finished_products) && currentPO.semi_finished_products.length > 0 && (
                                    <Tag color="purple" style={{ marginLeft: 6 }}>
                                        {currentPO.semi_finished_products.length}
                                    </Tag>
                                )}
                            </span>
                        ),
                        children: (
                            <POBtpTab
                                currentPO={currentPO}
                                suppliers={suppliers}
                                products={products}
                                planProducts={planProducts}
                                purchaseOrders={btpPurchaseOrders}
                                onSave={(btpList) => {
                                    setCurrentPO((prev: any) => ({ ...prev, semi_finished_products: btpList }));
                                    fetchData();
                                }}
                            />
                        )
                    }] : []),
                    // --- MỚI: Tab Lịch sử thanh toán (chỉ hiện khi có quyền FINANCE:view) ---
                    ...(canViewFinance ? [{
                        key: 'payment_history_tab',
                        label: (
                            <span>
                                Lịch sử thanh toán
                                {Number(currentPO?.paid_amount || 0) > 0 && (
                                    <Tag color="green" style={{ marginLeft: 6 }}>
                                        {Number(currentPO.paid_amount).toLocaleString()} ₫
                                    </Tag>
                                )}
                            </span>
                        ),
                        children: (
                            <POPayments
                                po={currentPO}
                                onSuccess={() => {
                                    fetchData();
                                    if (currentPO?.id) {
                                        api.get(`/purchasing/${currentPO.id}`).then(res => {
                                            setCurrentPO(res.data);
                                        }).catch(console.error);
                                    }
                                }}
                            />
                        )
                    }] : []),
                    {
                        key: 'purchase_returns_tab',
                        label: (
                            <span>
                                <RollbackOutlined /> Phiếu trả hàng NCC
                            </span>
                        ),
                        children: (
                            <PurchaseReturnListPanel
                                mode="PURCHASING"
                                poId={currentPO?.id}
                                refreshTrigger={poReturnRefresh}
                                onChanged={() => {
                                    fetchData();
                                    if (currentPO?.id) loadPoReturnable(currentPO.id);
                                }}
                            />
                        )
                    }
                ]}
                />
            </Modal>


            {/* MODAL PRINT SELECTION */}
            <Modal title="Chọn Mẫu In PO" open={isPrintModalOpen} onCancel={() => setIsPrintModalOpen(false)} footer={null}>
                <Space direction="vertical" style={{ width: '100%' }}>
                    {currentPO?.supplier?.po_template && (
                        <Button type="primary" block onClick={() => handlePrint('SUPPLIER_TEMPLATE')}>Mẫu của NCC / NGC (Tùy chỉnh)</Button>
                    )}
                    <Button block onClick={() => handlePrint('STANDARD')}>Mẫu Tiêu Chuẩn (Đơn hàng)</Button>
                    <Button block onClick={() => handlePrint('OUTSOURCING', true)}>Mẫu Gia Công (Có Đơn giá)</Button>
                    <Button block onClick={() => handlePrint('OUTSOURCING', false)}>Mẫu Gia Công (Không Đơn giá)</Button>
                    <Button block onClick={() => handlePrint('CARA')}>Mẫu Đóng Gói (Cara Style)</Button>
                    <Button block onClick={() => handlePrint('HQ')}>Mẫu Đóng Gói (HQ Style)</Button>
                    <Button block onClick={() => handlePrint('TV')}>Mẫu Đặt Hàng (Mẫu 03 - TV)</Button>
                </Space>
            </Modal>



            {/* MỚI: Modal Xuất Kho NPL Gia Công */}
            <OutsourcingMaterialIssueModal
                open={isIssueModalOpen && canViewInventory && canCreateInventory}
                onClose={() => setIsIssueModalOpen(false)}
                currentPO={issueModalPO}
                onRefresh={fetchData}
            />

            {/* PO-GC-PARTIAL-RECEIPT: Tạo Phiếu Kho cho PO gia công (chọn SL giao, nhiều đợt) */}
            <PoGcReceiptModal
                open={isGcReceiptOpen && currentPO?.type === 'OUTSOURCING'}
                po={currentPO}
                items={(canCreateInventory && editingItems?.length > 0 ? editingItems : currentPO?.items) || []}
                receipts={poReceipts}
                onClose={() => setIsGcReceiptOpen(false)}
                onSubmit={handleSubmitGcReceipt}
            />

            <CreatePurchaseReturnModal
                open={isCreateReturnOpen}
                returnType="VENDOR_RETURN"
                poId={currentPO?.id || null}
                goodsReceiptId={returnReceiptId}
                onClose={() => {
                    setIsCreateReturnOpen(false);
                    setReturnReceiptId(null);
                }}
                onSuccess={() => {
                    setPoReturnRefresh((x) => x + 1);
                    if (currentPO?.id) loadPoReturnable(currentPO.id);
                    fetchData();
                }}
            />

            {aiDraftData && (
                <DraftPurchaseOrderModal
                    open={isAiDraftModalOpen}
                    onClose={() => setIsAiDraftModalOpen(false)}
                    draftId={aiDraftData.id}
                    initialPayload={aiDraftData.payload}
                    suppliers={suppliers}
                    onSuccess={() => {
                        setIsAiDraftModalOpen(false);
                        fetchData();
                    }}
                />
            )}

            {aiScanData && (
                <ScanReviewPurchaseOrderModal
                    open={isAiScanModalOpen && canCreate}
                    onClose={() => setIsAiScanModalOpen(false)}
                    scan={aiScanData}
                    suppliers={suppliers}
                    onSuccess={() => {
                        setIsAiScanModalOpen(false);
                        fetchData();
                    }}
                />
            )}
        </div>
    );
};

export default PurchasingPage;
