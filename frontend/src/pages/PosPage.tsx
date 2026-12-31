import { formatVnDateTime } from '../utils/dateUtils';
import { matchOption } from '../utils/optionSearch';
import usePendingActions from '../hooks/usePendingActions';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Layout, Row, Col, Card, Input, Button, Badge, message, Select, Typography, Divider, Empty, Tag, Drawer, Modal, InputNumber, Space, Alert, Tooltip } from 'antd';
import { SearchOutlined, ShoppingCartOutlined, UserOutlined, DeleteOutlined, PlusOutlined, MinusOutlined, WalletOutlined, BarcodeOutlined, RollbackOutlined, PrinterOutlined, ClockCircleOutlined, ShopOutlined, SwapOutlined, HistoryOutlined, LockOutlined, GiftOutlined, ExclamationCircleFilled } from '@ant-design/icons';
import api from '../utils/api';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import {
    POS_CHECKOUT_BUTTON_MIN_PX,
    getPosCartPanelWidth,
    getPosLayoutMode,
    getPosTouchButtonMinHeight,
} from '../utils/posResponsive';
import usePermission from '../hooks/usePermission';
import { calculateOrderTotals } from '../utils/salesCalculation';
import { manualDiscountForCart } from '../utils/posManualDiscount';
import { API_URL } from '../config';
import { renderPrintHtml, papers } from '../utils/print/renderPrintHtml';
import { fallbackId, SYSTEM_TEMPLATES, type PrintOption } from '../utils/print/system-templates';
import PosReturnModal from '../components/sales/PosReturnModal';
import { posReturnDraftKey, prunePosReturnDrafts, readPosReturnDraft, writePosReturnDraft } from '../utils/posReturn';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import EmptyOptionsHint from '../components/common/EmptyOptionsHint';
import CashAccountSelect, { CashAccountHint, useCashAccounts } from '../components/finance/CashAccountSelect';
import { isSelectableCashAccount, pickDefaultCashAccountId } from '../utils/cashAccountHelpers';
import OpenPosShiftModal from '../components/sales/OpenPosShiftModal';
import PosShiftCashMovementModal from '../components/sales/PosShiftCashMovementModal';
import ClosePosShiftModal from '../components/sales/ClosePosShiftModal';
import PosShiftHistoryDrawer from '../components/sales/PosShiftHistoryDrawer';
import { formatCurrencyVND } from '../utils/alertsHelper';
import {
    PosPaymentDraftLine,
    PosPaymentMethod,
    PosPromotionOption,
    computePosPaymentBreakdown,
    posCheckoutMessage,
    evaluatePosPromotion,
    parsePosTotalChangedError,
    refreshCartPrices,
    isCashPaymentMethod,
    resolveEffectivePosPaymentLines,
} from '../utils/posPayments';
import {
    CurrentPosShiftResponse,
    PosShiftRecord,
    getPosCheckoutShiftBlockReason,
    isPosShiftCheckoutError,
    isShiftFromPreviousDay,
} from '../utils/posShiftHelpers';

const { Content } = Layout;
const { Title, Text } = Typography;
const { Option } = Select;
const receiptFallback = SYSTEM_TEMPLATES.find(t => t.id === fallbackId('POS_RECEIPT'))!;

interface Product {
    id: number;
    sku: string;
    name: string;
    base_price: number;
    quantity_in_stock: number;
    image_url?: string;
    category?: string;
    unit?: string;
}

interface CartItem extends Product {
    qty: number;
}

const PosPage: React.FC = () => {
    const { pending, start, finish } = usePendingActions<'checkout'>();
    const checkingOut = pending.has('checkout');
    const checkoutAttempt = useRef<{ signature: string; id: string } | null>(null);
    const navigate = useNavigate();
    const [products, setProducts] = useState<Product[]>([]);
    const [customers, setCustomers] = useState<any[]>([]);
    const [cart, setCart] = useState<CartItem[]>([]);
    const [productsLoading, setProductsLoading] = useState(true);
    const [productsError, setProductsError] = useState(false);
    const productAccess = usePermission('PRODUCT');
    const inventoryAccess = usePermission('INVENTORY');
    const [searchText, setSearchText] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
    const [selectedCustomer, setSelectedCustomer] = useState<any>(null);
    const [viewportWidth, setViewportWidth] = useState<number>(() =>
        typeof window !== 'undefined' ? window.innerWidth : 1280,
    );
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const onResize = () => setViewportWidth(window.innerWidth);
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    const layoutMode = getPosLayoutMode(viewportWidth);
    const isMobile = layoutMode === 'mobile';
    const isTabletPortrait = layoutMode === 'tablet-portrait';
    const isTabletLandscape = layoutMode === 'tablet-landscape';
    const isTouchLayout = layoutMode !== 'desktop';
    const touchBtnMinHeight = getPosTouchButtonMinHeight(layoutMode);
    const [mobileCartVisible, setMobileCartVisible] = useState(false); // <--- Drawer State

    const [vatRate, setVatRate] = useState<number>(0);
    const [receiptTemplate, setReceiptTemplate] = useState<PrintOption>();
    const printFrame = useRef<HTMLIFrameElement>(null);
    const [loadedReceipt, setLoadedReceipt] = useState('');
    const [printedOrder, setPrintedOrder] = useState<any>(null);
    const [shippingFee, setShippingFee] = useState<number>(0);
    const [companyConfig, setCompanyConfig] = useState<any>(null);
    const [allowNegativeStock, setAllowNegativeStock] = useState<boolean>(false);
    const { accounts: cashAccounts, state: accountState } = useCashAccounts();
    const noAccount = !cashAccounts.some(isSelectableCashAccount);
    const packages = useEntitlements();
    const [promotions, setPromotions] = useState<PosPromotionOption[]>([]);
    const [manualDiscountMode, setManualDiscountMode] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
    const [manualDiscountInput, setManualDiscountInput] = useState<number | null>(null);
    const [selectedPromotionId, setSelectedPromotionId] = useState<number | undefined>(undefined);
    const [paymentLines, setPaymentLines] = useState<PosPaymentDraftLine[]>([
        { id: 'pay-1', method: 'CASH', amount: 0 },
    ]);
    const nextPaymentLineSeq = useRef(2);
    const { canView: canViewSales, canCreate: canCheckout } = usePermission('SALES');
    const checkoutPermissionBlockReason = canCheckout ? '' : 'Bạn không có quyền thanh toán POS (SALES:create).';
    const { canCreate: canCreatePosReturn } = usePermission('POS_RETURN');
    const canReturn = canViewSales && canCreatePosReturn;
    const {
        canView: canViewShift,
        canCreate: canCreateShift,
        canUpdate: canUpdateShift,
        canDelete: canDeleteShift,
    } = usePermission('POS_SHIFT');
    const [posShiftRequired, setPosShiftRequired] = useState<boolean>(true);
    const [currentShift, setCurrentShift] = useState<PosShiftRecord | null>(null);
    const [shiftLoading, setShiftLoading] = useState<boolean>(false);
    const [openShiftModalVisible, setOpenShiftModalVisible] = useState<boolean>(false);
    const [cashMovementModalVisible, setCashMovementModalVisible] = useState<boolean>(false);
    const [reportShiftModalOpen, setReportShiftModalOpen] = useState<boolean>(false);
    const [reportShiftTarget, setReportShiftTarget] = useState<PosShiftRecord | null>(null);
    const [historyDrawerVisible, setHistoryDrawerVisible] = useState<boolean>(false);
    const [historyRefreshKey, setHistoryRefreshKey] = useState<number>(0);
    const [posReturnOpen, setPosReturnOpen] = useState(false);

    const currentUserId = useMemo(() => {
        try {
            const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('user') : null;
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return Number(parsed?.id ?? parsed?.userId) || null;
        } catch {
            return null;
        }
    }, []);

    const returnShiftId = currentShift?.status === 'OPEN' && !isShiftFromPreviousDay(currentShift)
        ? currentShift.id
        : undefined;
    const returnDraftKey = posReturnDraftKey(currentUserId, returnShiftId);

    useEffect(() => {
        prunePosReturnDrafts(localStorage);
        if (canReturn && returnDraftKey && readPosReturnDraft(localStorage, returnDraftKey)) {
            setPosReturnOpen(true);
        }
    }, [canReturn, returnDraftKey]);

    const previousReturnDraftKey = useRef(returnDraftKey);
    useEffect(() => {
        const previous = previousReturnDraftKey.current;
        previousReturnDraftKey.current = returnDraftKey;
        if (previous && previous !== returnDraftKey) {
            const draft = readPosReturnDraft(localStorage, previous);
            writePosReturnDraft(localStorage, previous, undefined, Date.now(), draft?.request_key);
        }
    }, [returnDraftKey]);

    const fetchCurrentShift = useCallback(async () => {
        if (!canViewShift) {
            setCurrentShift(null);
            return;
        }
        setShiftLoading(true);
        try {
            const res = await api.get<CurrentPosShiftResponse>('/sales/pos/shifts/current');
            setCurrentShift(res.data?.shift ?? null);
        } catch {
            setCurrentShift(null);
        } finally {
            setShiftLoading(false);
        }
    }, [canViewShift]);

    const fetchActivePromotions = useCallback(async () => {
        try {
            const res = await api.get('/sales/promotions/active');
            setPromotions(Array.isArray(res.data) ? res.data : []);
        } catch {
            setPromotions([]);
        }
    }, []);

    useEffect(() => {
        if (!cashAccounts.length) return;
        setPaymentLines(prev => prev.map(line => ({
            ...line,
            cashAccountId: line.cashAccountId ?? pickDefaultCashAccountId(
                cashAccounts, undefined, isCashPaymentMethod(line.method) ? 'CASH' : 'BANK',
            ),
        })));
    }, [cashAccounts]);

    const reloadProducts = async () => {
        setProductsLoading(true);
        setProductsError(false);
        try {
            const { data } = await api.get('/products');
            if (!Array.isArray(data)) throw new Error('Invalid products');
            setProducts(data);
            setCart(prev => refreshCartPrices(prev, data));
            return true;
        } catch {
            setProductsError(true);
            return false;
        } finally {
            setProductsLoading(false);
        }
    };

    // Initial Data Fetch
    useEffect(() => {
        const fetchData = async () => {
            void reloadProducts();
            try {
                const [resCust, resCompany, resAllowNegative, resShiftReq, resPromotions] = await Promise.allSettled([
                    api.get('/customers?lite=1'),
                    api.get('/system/company/internal'),
                    api.get('/system/config/ALLOW_NEGATIVE_STOCK_POS'),
                    api.get('/system/config/POS_SHIFT_REQUIRED'),
                    api.get('/sales/promotions/active'),
                ]);
                if (resCust.status === 'fulfilled') setCustomers(resCust.value.data || []);
                if (resCompany.status === 'fulfilled') setCompanyConfig(resCompany.value.data || null);
                if (resAllowNegative.status === 'fulfilled') {
                    setAllowNegativeStock(resAllowNegative.value.data?.value === 'true');
                }
                if (resShiftReq.status === 'fulfilled') {
                    const rawVal = String(resShiftReq.value.data?.value ?? '').trim().toLowerCase();
                    if (rawVal === 'false' || rawVal === '0' || rawVal === 'no' || rawVal === 'off') {
                        setPosShiftRequired(false);
                    }
                }
                if (resPromotions.status === 'fulfilled') {
                    setPromotions(Array.isArray(resPromotions.value.data) ? resPromotions.value.data : []);
                }
            } catch (error) {
                message.error('Lỗi tải dữ liệu');
            }
        };
        fetchData();
    }, []);

    useEffect(() => {
        fetchCurrentShift();
    }, [fetchCurrentShift]);

    // Helper: Add to Cart
    const addToCart = (product: Product) => {
        if (checkingOut) return;
        if (!allowNegativeStock && product.quantity_in_stock <= 0) {
            message.warning(stockMessage);
            return;
        }

        const currentInCart = cart.find(item => item.id === product.id)?.qty || 0;
        if (!allowNegativeStock && currentInCart + 1 > product.quantity_in_stock) {
            message.warning(`Không thể thêm quá số lượng tồn kho (${product.quantity_in_stock})`);
            return;
        }

        setCart(prev => {
            const existing = prev.find(item => item.id === product.id);
            if (existing) {
                return prev.map(item => item.id === product.id ? { ...item, qty: item.qty + 1 } : item);
            }
            return [...prev, { ...product, qty: 1 }];
        });
        message.success({ content: `Đã thêm ${product.name}`, key: 'cart_msg', duration: 1 });
    };

    // Helper: Update Qty
    const updateQty = (id: number, delta: number) => {
        if (checkingOut) return;
        const product = products.find(p => p.id === id);
        setCart(prev => prev.map(item => {
            if (item.id === id) {
                const maxStock = product?.quantity_in_stock ?? Infinity;
                if (!allowNegativeStock && delta > 0 && item.qty + delta > maxStock) {
                    message.warning(`Số lượng vượt quá tồn kho khả dụng (${maxStock})`);
                    return item;
                }
                const newQty = Math.max(1, item.qty + delta);
                return { ...item, qty: newQty };
            }
            return item;
        }));
    };

    // Helper: Remove Item
    const removeFromCart = (id: number) => {
        if (checkingOut) return;
        setCart(prev => prev.filter(item => item.id !== id));
    };

    // Helper: Mobile Search Add
    const handleMobileSearch = (val: any) => {
        const p = products.find(x => x.id === val);
        if (p) {
            addToCart(p);
            // We use a key to force re-render of Select to plain state if needed, or just let it stay selected? 
            // Better to clear it so user can search again. 
            // Since we use the same state 'searchText' or a separate one?
            // Let's use a ref or just ignore value controlled.
        }
    };

    // Filtering
    const filteredProducts = useMemo(() => {
        return products.filter(p => {
            const matchSearch = p.name.toLowerCase().includes(searchText.toLowerCase()) || p.sku.toLowerCase().includes(searchText.toLowerCase());
            const matchCat = selectedCategory === 'ALL' || p.category === selectedCategory; // Assuming category field exists or logic needs adjustment
            return matchSearch && matchCat;
        });
    }, [products, searchText, selectedCategory]);

    const categories = useMemo(() => [...new Set(products.map(p => p.category || 'Khác'))], [products]);
    const rawSubtotal = useMemo(
        () => Math.round(cart.reduce((sum, item) => sum + Number(item.qty || 0) * Number(item.base_price || 0), 0)),
        [cart],
    );
    const selectedPromotion = useMemo(
        () => promotions.find((p) => p.id === selectedPromotionId) ?? null,
        [promotions, selectedPromotionId],
    );
    const promotionEval = useMemo(
        () =>
            evaluatePosPromotion(
                selectedPromotion,
                cart.map((item) => ({ id: item.id, quantity: item.qty, unit_price: item.base_price })),
                selectedCustomer?.id ?? null,
                rawSubtotal,
            ),
        [selectedPromotion, cart, selectedCustomer, rawSubtotal],
    );
    // 37-07: chiết khấu tay (% hoặc số tiền); server tính lại và kiểm hạn mức POS_MAX_DISCOUNT_RATE
    // Giỏ chuyển sang rỗng (Xóa, Xóa hết, xóa dòng cuối, thanh toán xong): đặt lại chiết khấu tay.
    useEffect(() => {
        if (cart.length > 0) return;
        const next = manualDiscountForCart(0, { mode: manualDiscountMode, input: manualDiscountInput });
        if (next.mode !== manualDiscountMode) setManualDiscountMode(next.mode);
        if (next.input !== manualDiscountInput) setManualDiscountInput(next.input);
    }, [cart.length, manualDiscountMode, manualDiscountInput]);

    const manualDiscountValue = Math.max(0, Number(manualDiscountInput) || 0);
    const manualDiscountAmount = useMemo(() => {
        if (manualDiscountValue <= 0) return 0;
        return calculateOrderTotals({
            items: cart.map(item => ({ quantity: item.qty, unit_price: item.base_price })),
            discount_rate: manualDiscountMode === 'PERCENT' ? manualDiscountValue : 0,
            discount_amount: manualDiscountMode === 'AMOUNT' ? manualDiscountValue : 0,
            vat_rate: 0,
            shipping_fee: 0,
        }).discountAmount;
    }, [cart, manualDiscountMode, manualDiscountValue]);
    const cartTotals = useMemo(() => {
        return calculateOrderTotals({
            items: cart.map(item => ({ quantity: item.qty, unit_price: item.base_price })),
            discount_rate: 0,
            discount_amount: manualDiscountAmount + (promotionEval.eligible ? promotionEval.discountAmount : 0),
            vat_rate: vatRate,
            shipping_fee: shippingFee,
        });
    }, [cart, promotionEval, manualDiscountAmount, vatRate, shippingFee]);
    const subtotalAmount = cartTotals.itemsSubtotal;
    const discountAmount = cartTotals.discountAmount;
    const vatAmount = cartTotals.vatAmount;
    const totalAmount = cartTotals.totalAmount;

    const effectivePaymentLines = useMemo(
        () => resolveEffectivePosPaymentLines(totalAmount, paymentLines),
        [totalAmount, paymentLines],
    );
    const paymentBreakdown = useMemo(
        () => computePosPaymentBreakdown(totalAmount, effectivePaymentLines),
        [totalAmount, effectivePaymentLines],
    );

    const handleAddPaymentLine = () => {
        if (checkingOut) return;
        const id = `pay-${nextPaymentLineSeq.current++}`;
        const hasCashLine = paymentLines.some((l) => isCashPaymentMethod(l.method));
        const defaultMethod: PosPaymentMethod = hasCashLine ? 'TRANSFER' : 'CASH';
        const defaultAcc = pickDefaultCashAccountId(
            cashAccounts,
            undefined,
            isCashPaymentMethod(defaultMethod) ? 'CASH' : 'BANK',
        );

        setPaymentLines((prev) => {
            const materialized = prev.map((line) => {
                if (
                    prev.length === 1 &&
                    isCashPaymentMethod(line.method) &&
                    line.tenderedAmount === undefined
                ) {
                    return { ...line, amount: totalAmount, tenderedAmount: totalAmount };
                }
                return line;
            });
            const currentSum = materialized.reduce(
                (sum, l) =>
                    sum +
                    (isCashPaymentMethod(l.method)
                        ? Number(l.tenderedAmount ?? l.amount ?? 0)
                        : Number(l.amount ?? 0)),
                0,
            );
            const remaining = Math.max(0, totalAmount - currentSum);
            return [
                ...materialized,
                {
                    id,
                    method: defaultMethod,
                    amount: remaining,
                    ...(isCashPaymentMethod(defaultMethod) ? { tenderedAmount: remaining } : {}),
                    cashAccountId: defaultAcc,
                },
            ];
        });
    };

    const handleRemovePaymentLine = (id: string) => {
        if (checkingOut) return;
        setPaymentLines((prev) => (prev.length > 1 ? prev.filter((l) => l.id !== id) : prev));
    };

    const handleUpdatePaymentLine = (id: string, patch: Partial<PosPaymentDraftLine>) => {
        if (checkingOut) return;
        setPaymentLines((prev) =>
            prev.map((line) => {
                if (line.id !== id) return line;
                const updated: PosPaymentDraftLine = { ...line, ...patch };
                if (patch.method !== undefined && patch.method !== line.method) {
                    const nextIsCash = isCashPaymentMethod(patch.method);
                    updated.cashAccountId = pickDefaultCashAccountId(
                        cashAccounts,
                        undefined,
                        nextIsCash ? 'CASH' : 'BANK',
                    );
                    if (nextIsCash) {
                        const baseAmt = line.tenderedAmount ?? line.amount ?? 0;
                        updated.tenderedAmount = prev.length === 1 && baseAmt === 0 ? undefined : baseAmt;
                        updated.amount = baseAmt;
                    } else {
                        updated.amount = line.tenderedAmount ?? (prev.length === 1 ? totalAmount : line.amount) ?? 0;
                        updated.tenderedAmount = undefined;
                    }
                }
                return updated;
            }),
        );
    };

    const handleFillRemainingForLine = (id: string) => {
        if (checkingOut) return;
        setPaymentLines((prev) => {
            const othersSum = prev
                .filter((l) => l.id !== id)
                .reduce(
                    (sum, l) =>
                        sum +
                        (isCashPaymentMethod(l.method)
                            ? Number(l.tenderedAmount ?? l.amount ?? 0)
                            : Number(l.amount ?? 0)),
                    0,
                );
            const remaining = Math.max(0, totalAmount - othersSum);
            return prev.map((line) => {
                if (line.id !== id) return line;
                if (isCashPaymentMethod(line.method)) {
                    return { ...line, amount: remaining, tenderedAmount: remaining };
                }
                return { ...line, amount: remaining };
            });
        });
    };

    const checkoutPayload = {
        customer_id: selectedCustomer ? selectedCustomer.id : null,
        customer_name: selectedCustomer ? selectedCustomer.name : 'Khách lẻ',
        items: cart.map(item => ({
            sku: item.sku,
            product_id: item.id,
            quantity: item.qty,
            unit_price: item.base_price,
        })),
        vat_rate: vatRate,
        shipping_fee: shippingFee,
        ...(selectedPromotionId && promotionEval.eligible ? { promotion_id: selectedPromotionId } : {}),
        ...(manualDiscountValue > 0
            ? (manualDiscountMode === 'PERCENT' ? { discount_rate: manualDiscountValue } : { discount_amount: manualDiscountValue })
            : {}),
        payments: paymentBreakdown.normalizedPayments,
        // Final total shown to the cashier; server rejects with 409 POS_TOTAL_CHANGED if it computes another total.
        expected_total_amount: totalAmount,
        billing_address: 'Tại quầy',
        notes: 'Đơn bán lẻ POS',
        ...(currentShift?.id ? { pos_shift_id: currentShift.id } : {}),
    };
    const checkoutSignature = JSON.stringify(checkoutPayload);
    useEffect(() => {
        if (checkoutAttempt.current?.signature !== checkoutSignature) checkoutAttempt.current = null;
    }, [checkoutSignature]);

    // Helper: Checkout
    const handleCheckout = async () => {
        if (noAccount || productsError || productsLoading) return;
        if (checkoutPermissionBlockReason) return message.warning(checkoutPermissionBlockReason);
        if (cart.length === 0) return message.warning('Giỏ hàng trống');
        if (selectedPromotionId && !promotionEval.eligible) {
            return message.warning(promotionEval.reason || 'Khuyến mãi chưa đủ điều kiện áp dụng');
        }
        if (!paymentBreakdown.isSufficient) {
            return message.warning(paymentBreakdown.errorMessage || 'Thông tin thanh toán chưa hợp lệ');
        }
        if (cashAccounts.length > 0 && paymentBreakdown.normalizedPayments.some((p) => !p.cash_account_id)) {
            return message.warning('Vui lòng chọn quỹ / tài khoản nhận tiền cho từng dòng thanh toán');
        }

        if (!start('checkout')) return;
        try {
            if (checkoutAttempt.current?.signature !== checkoutSignature) {
                checkoutAttempt.current = {
                    signature: checkoutSignature,
                    id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                        ? crypto.randomUUID()
                        : `pos-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`,
                };
            }
            const clientRequestId = checkoutAttempt.current.id;
            const payload = { ...checkoutPayload, client_request_id: clientRequestId };

            const res = await api.post('/sales/pos/checkout', payload, {
                headers: { 'x-client-request-id': clientRequestId },
            });
            message.success(posCheckoutMessage(res.data.pending_transfer_amount));
            checkoutAttempt.current = null;
            setCart([]);
            setSelectedCustomer(null);
            setSelectedPromotionId(undefined);
            setManualDiscountInput(null);
            setVatRate(0);
            setShippingFee(0);
            setPaymentLines([
                {
                    id: `pay-${nextPaymentLineSeq.current++}`,
                    method: 'CASH',
                    amount: 0,
                    cashAccountId: pickDefaultCashAccountId(cashAccounts, undefined, 'CASH'),
                },
            ]);
            fetchActivePromotions();

            if (res.data) {
                setPrintedOrder({ ...res.data, created_at: res.data.created_at || new Date() });
            }
        } catch (error: any) {
            const status = error?.response?.status;
            const totalChanged = parsePosTotalChangedError(status, error?.response?.data);
            if (totalChanged) {
                checkoutAttempt.current = null;
                const refreshed = await reloadProducts();
                await fetchActivePromotions();
                if (!refreshed) {
                    message.warning({
                        content: 'Giá hoặc khuyến mãi vừa thay đổi nhưng chưa tải được giá mới. Bấm "Thử lại" ở danh sách sản phẩm rồi thanh toán lại.',
                        duration: 6,
                    });
                    return;
                }
                const totalText = totalChanged.serverTotal !== null
                    ? ` Tổng mới theo hệ thống: ${totalChanged.serverTotal.toLocaleString('vi-VN')}đ.`
                    : '';
                message.warning({
                    content: `Giá hoặc khuyến mãi vừa thay đổi, đã cập nhật lại giỏ hàng.${totalText} Vui lòng kiểm tra tổng tiền và tiền thối trước khi thanh toán lại.`,
                    duration: 6,
                });
                return;
            }
            const rawMsg = error?.response?.data?.message || error?.message || 'Lỗi thanh toán';
            const errMsg = Array.isArray(rawMsg) ? rawMsg.join(', ') : String(rawMsg);
            message.error(`Thanh toán thất bại: ${errMsg}`);
            if (isPosShiftCheckoutError(status, errMsg)) {
                fetchCurrentShift();
            }
        } finally {
            finish('checkout');
        }
    };
    const totalQty = cart.reduce((acc, item) => acc + item.qty, 0);

    const checkoutShiftBlockReason = getPosCheckoutShiftBlockReason({
        currentShift,
        shiftLoading,
        canViewShift,
        shiftRequired: posShiftRequired,
    });
    const previousDayShift = isShiftFromPreviousDay(currentShift);

    const openShiftReportModal = (shift: PosShiftRecord) => {
        setReportShiftTarget(shift);
        setReportShiftModalOpen(true);
    };

    const renderShiftStatusBar = () => (
        <div style={{ marginBottom: isMobile ? 6 : 10, flexShrink: 0 }}>
            {!canViewShift ? (
                isMobile ? (
                    <div
                        style={{
                            background: '#e6f4ff',
                            border: '1px solid #91caff',
                            borderRadius: 8,
                            padding: '6px 10px',
                            minHeight: 40,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                        }}
                    >
                        <ExclamationCircleFilled style={{ color: '#1677ff', fontSize: 14, flexShrink: 0 }} />
                        <Text style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            Chưa có quyền xem ca (POS_SHIFT:view).
                        </Text>
                    </div>
                ) : (
                    <Alert
                        type="info"
                        showIcon
                        message="Bạn chưa có quyền xem thông tin ca thu ngân (POS_SHIFT:view)."
                    />
                )
            ) : currentShift ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div
                        style={{
                            background: '#fff',
                            border: '1px solid #d9d9d9',
                            borderRadius: 8,
                            padding: isMobile ? '6px 10px' : '8px 12px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: isMobile ? 'nowrap' : 'wrap',
                            gap: isMobile ? 6 : 8,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', flexWrap: isMobile ? 'nowrap' : 'wrap', gap: isMobile ? 6 : 10, minWidth: 0, flex: 1 }}>
                            <Tag color="green" icon={<ClockCircleOutlined />} style={{ marginRight: 0, flexShrink: 0 }}>
                                {isMobile ? 'Mở ca' : 'Đang mở ca'}
                            </Tag>
                            <Text strong style={{ fontSize: isMobile ? 12 : 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {currentShift.shift_code}
                            </Text>
                            {!isMobile && (
                                <>
                                    <Text type="secondary">
                                        <ShopOutlined style={{ marginRight: 4 }} />
                                        Quầy: <Text strong>{currentShift.register_code}</Text>
                                    </Text>
                                    <Text type="secondary">
                                        Mở lúc: <Text strong>{formatVnDateTime(currentShift.opened_at, '-', 'DD/MM HH:mm')}</Text>
                                    </Text>
                                    <Text type="secondary">
                                        Tiền đầu ca: <Text strong>{formatCurrencyVND(currentShift.opening_cash)}</Text>
                                    </Text>
                                </>
                            )}
                        </div>
                        <Space size={6} style={{ flexShrink: 0 }}>
                            {canCreateShift && (
                                <Button
                                    size="small"
                                    icon={<SwapOutlined />}
                                    onClick={() => setCashMovementModalVisible(true)}
                                    style={isMobile ? { height: 32, paddingInline: 8 } : undefined}
                                >
                                    {isMobile ? 'Thu/Chi' : 'Nộp/Rút tiền'}
                                </Button>
                            )}
                            {canUpdateShift && (
                                <Button
                                    size="small"
                                    danger
                                    icon={<LockOutlined />}
                                    onClick={() => openShiftReportModal(currentShift)}
                                    style={isMobile ? { height: 32, paddingInline: 8 } : undefined}
                                >
                                    Đóng ca
                                </Button>
                            )}
                            {canViewShift && (
                                <Button
                                    size="small"
                                    icon={<HistoryOutlined />}
                                    aria-label="Lịch sử ca"
                                    onClick={() => setHistoryDrawerVisible(true)}
                                    style={isMobile ? { height: 32, width: 32, padding: 0 } : undefined}
                                >
                                    {!isMobile && 'Lịch sử ca'}
                                </Button>
                            )}
                        </Space>
                    </div>
                    {previousDayShift && (
                        <Alert
                            type="warning"
                            showIcon
                            message={
                                isMobile
                                    ? `Ca ${currentShift.shift_code} mở từ ngày cũ. Hãy đóng ca trước.`
                                    : `Ca ${currentShift.shift_code} được mở từ ngày ${dayjs(currentShift.business_date).format('DD/MM/YYYY')}. Vui lòng đóng ca cũ trước khi mở ca ngày hôm nay.`
                            }
                            action={
                                canUpdateShift ? (
                                    <Button
                                        size="small"
                                        type="primary"
                                        danger
                                        onClick={() => openShiftReportModal(currentShift)}
                                    >
                                        Đóng ca
                                    </Button>
                                ) : undefined
                            }
                        />
                    )}
                </div>
            ) : isMobile ? (
                <div
                    style={{
                        background: '#fffbe6',
                        border: '1px solid #ffe58f',
                        borderRadius: 8,
                        padding: '6px 10px',
                        minHeight: 44,
                        maxHeight: 60,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flex: 1 }}>
                        <ExclamationCircleFilled style={{ color: '#faad14', fontSize: 15, flexShrink: 0 }} />
                        <Text
                            strong
                            style={{
                                fontSize: 12,
                                color: '#614700',
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                            }}
                        >
                            {shiftLoading ? 'Đang tải ca...' : 'Chưa mở ca thu ngân'}
                        </Text>
                    </div>
                    <Space size={6} style={{ flexShrink: 0 }}>
                        {canCreateShift ? (
                            <Button
                                size="small"
                                type="primary"
                                icon={<ShopOutlined />}
                                disabled={shiftLoading}
                                onClick={() => setOpenShiftModalVisible(true)}
                                style={{ height: 32, paddingInline: 10 }}
                            >
                                Mở ca
                            </Button>
                        ) : (
                            <Tag style={{ margin: 0, fontSize: 11 }}>Thiếu quyền</Tag>
                        )}
                        {canViewShift && (
                            <Button
                                size="small"
                                icon={<HistoryOutlined />}
                                aria-label="Lịch sử ca"
                                onClick={() => setHistoryDrawerVisible(true)}
                                style={{ height: 32, width: 32, padding: 0 }}
                            />
                        )}
                    </Space>
                </div>
            ) : (
                <div
                    style={{
                        background: '#fffbe6',
                        border: '1px solid #ffe58f',
                        borderRadius: 8,
                        padding: isTabletPortrait || isTabletLandscape ? '8px 12px' : '10px 14px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: 8,
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 240px', minWidth: 0 }}>
                        <ExclamationCircleFilled style={{ color: '#faad14', fontSize: 16, flexShrink: 0 }} />
                        <Text style={{ fontSize: 13 }}>
                            {shiftLoading
                                ? 'Đang tải trạng thái ca thu ngân...'
                                : 'Chưa có ca thu ngân đang mở. Vui lòng mở ca làm việc để thanh toán POS.'}
                        </Text>
                    </div>
                    <Space wrap size={8} style={{ flexShrink: 0 }}>
                        {canCreateShift ? (
                            <Button
                                size="small"
                                type="primary"
                                icon={<ShopOutlined />}
                                disabled={shiftLoading}
                                onClick={() => setOpenShiftModalVisible(true)}
                            >
                                Mở ca
                            </Button>
                        ) : (
                            <Tag>Thiếu quyền mở ca (POS_SHIFT:create)</Tag>
                        )}
                        {canViewShift && (
                            <Button
                                size="small"
                                icon={<HistoryOutlined />}
                                onClick={() => setHistoryDrawerVisible(true)}
                            >
                                Lịch sử ca
                            </Button>
                        )}
                    </Space>
                </div>
            )}
        </div>
    );

    // --- RENDER HELPERS ---
    const accountHint = noAccount && <CashAccountHint state={accountState} />;
    const productHint = (productsLoading || productsError || !products.length) && (
        <EmptyOptionsHint loading={productsLoading} error={productsError} hasOptions={false}
            label="sản phẩm" linkText="Tạo sản phẩm" onReload={reloadProducts}
            to={productAccess.canView && productAccess.canCreate ? '/products' : undefined} />
    );
    const stockMessage = 'Hết tồn ở Kho Thành Phẩm';
    const canOpenStock = !packages.loading && packages.isEnabled(PackageKey.INVENTORY)
        && inventoryAccess.canView && inventoryAccess.canCreate;

    const renderProductCard = (product: Product) => {
        const isOutOfStock = !allowNegativeStock && product.quantity_in_stock <= 0;
        const coverHeight = isMobile ? 68 : isTouchLayout ? 74 : 110;
        return (
            <Card
                hoverable={!isOutOfStock}
                style={{
                    borderRadius: 8,
                    overflow: 'hidden',
                    opacity: isOutOfStock ? 0.6 : 1,
                    cursor: isOutOfStock ? 'not-allowed' : 'pointer',
                    height: '100%',
                    display: 'flex',
                    flexDirection: 'column',
                }}
                bodyStyle={{ padding: 8, flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}
                onClick={() => !isOutOfStock && addToCart(product)}
                cover={
                    <div
                        style={{
                            height: coverHeight,
                            background: '#fff',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderBottom: '1px solid #f0f0f0',
                        }}
                    >
                        {product.image_url ? (
                            <img alt={product.name} src={product.image_url} style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                        ) : (
                            <div style={{ fontSize: isTouchLayout ? 24 : 28, color: '#e5e7eb' }}><BarcodeOutlined /></div>
                        )}
                    </div>
                }
            >
                <div>
                    <Text
                        strong
                        style={{
                            fontSize: 13,
                            lineHeight: '18px',
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                            minHeight: 36,
                        }}
                    >
                        {product.name}
                    </Text>
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 4,
                            marginTop: 6,
                        }}
                    >
                        <Text strong style={{ color: '#272F72', fontSize: 14 }}>
                            {Number(product.base_price).toLocaleString('vi-VN')}đ
                        </Text>
                        <Tag color={isOutOfStock ? 'red' : 'green'} style={{ margin: 0, fontSize: 11, whiteSpace: 'normal' }}>
                            {isOutOfStock ? stockMessage : `Kho: ${product.quantity_in_stock}`}
                        </Tag>
                    </div>
                </div>
                {isOutOfStock && canOpenStock && (
                    <a href="/inventory/opening-stock" target="_blank" rel="noopener">Tồn đầu kỳ</a>
                )}
                {!isOutOfStock && (
                    <Button
                        type="primary"
                        block
                        size={isTouchLayout ? 'middle' : 'small'}
                        style={{ marginTop: 8, minHeight: touchBtnMinHeight, height: touchBtnMinHeight }}
                        icon={<PlusOutlined />}
                        onClick={(e) => {
                            e?.stopPropagation();
                            addToCart(product);
                        }}
                    >
                        Thêm
                    </Button>
                )}
            </Card>
        );
    };

    const renderProductGrid = () => (
        <Content
            style={{
                flex: 1,
                minHeight: 0,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                background: '#f0f2f5',
            }}
        >
            <div style={{ flexShrink: 0, padding: isTabletPortrait ? '10px 12px 8px' : '12px 16px 8px' }}>
                {renderShiftStatusBar()}
                <div style={{ display: 'flex', gap: 8 }}>
                    <Input
                        prefix={<SearchOutlined style={{ color: '#ccc' }} />}
                        placeholder="Tìm sản phẩm (Tên, SKU, Barcode)..."
                        size="large"
                        value={searchText}
                        onChange={e => setSearchText(e.target.value)}
                        style={{ flex: 1, minWidth: 0, borderRadius: 8 }}
                    />
                    <Select
                        value={selectedCategory}
                        onChange={setSelectedCategory}
                        size="large"
                        style={{ width: isMobile ? 110 : 150, flexShrink: 0 }}
                        dropdownMatchSelectWidth={false}
                    >
                        <Option value="ALL">Tất cả</Option>
                        {categories.map(c => <Option key={c} value={c}>{c}</Option>)}
                    </Select>
                </div>
            </div>

            <div
                style={{
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    overflowX: 'hidden',
                    padding: isTabletPortrait ? '4px 12px 12px' : '4px 16px 16px',
                    scrollbarWidth: 'thin',
                }}
            >
                {productHint}
                <Row gutter={isTabletPortrait ? [10, 10] : [12, 12]}>
                    {filteredProducts.map(product => (
                        <Col xs={12} sm={12} md={8} lg={6} xl={6} xxl={4} key={product.id}>
                            {renderProductCard(product)}
                        </Col>
                    ))}
                    {!productHint && filteredProducts.length === 0 && <Empty description="Không tìm thấy sản phẩm" style={{ width: '100%', marginTop: 40 }} />}
                </Row>
            </div>
        </Content>
    );

    const renderCartHeader = (compact = false) => (
        <div
            style={{
                padding: compact ? '10px 14px' : isTabletPortrait || isTabletLandscape ? '10px 16px' : '12px 20px',
                borderBottom: '1px solid #f0f0f0',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexShrink: 0,
                background: '#fff',
            }}
        >
            <Title level={5} style={{ margin: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                <ShoppingCartOutlined />
                <span>Giỏ Hàng</span>
                <Badge count={totalQty} showZero style={{ backgroundColor: totalQty > 0 ? '#52c41a' : '#bfbfbf' }} />
            </Title>
            <Space size={6}>
                {canReturn && (
                    <Button
                        size="small"
                        icon={<RollbackOutlined />}
                        onClick={() => setPosReturnOpen(true)}
                        style={{ color: '#cf1322', borderColor: '#ffa39e', minHeight: isTouchLayout ? 34 : undefined }}
                    >
                        Khách trả hàng
                    </Button>
                )}
                <Button
                    type="text"
                    size="small"
                    icon={<DeleteOutlined />}
                    danger
                    disabled={checkingOut || cart.length === 0}
                    onClick={() => setCart([])}
                >
                    {compact ? 'Xóa hết' : 'Xóa'}
                </Button>
            </Space>
        </div>
    );

    const renderCustomerSelect = () => (
        <div style={{ padding: isTouchLayout ? '8px 12px' : '10px 16px', background: '#fafafa', borderBottom: '1px solid #f0f0f0', flexShrink: 0 }}>
            <Select
                showSearch
                disabled={checkingOut}
                placeholder={isMobile ? 'Khách hàng' : 'Khách lẻ (Mặc định)'}
                style={{ width: '100%' }}
                allowClear
                optionFilterProp="children"
                value={selectedCustomer?.id ?? undefined}
                onChange={(val) => {
                    const cust = customers.find(c => c.id === val);
                    setSelectedCustomer(cust);
                }}
                filterOption={matchOption}
            >
                {customers.map(c => <Option key={c.id} value={c.id}>{c.name} - {c.phone}</Option>)}
            </Select>
            {selectedCustomer && <div style={{ marginTop: 4, fontSize: 12, color: '#272F72' }}><UserOutlined /> {selectedCustomer.phone}</div>}
        </div>
    );

    const renderCartItemsList = () => (
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '0 12px' }}>
            {cart.length === 0 ? (
                <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có sản phẩm" style={{ marginTop: 24 }} />
            ) : (
                cart.map(item => (
                    <div
                        key={item.id}
                        style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '10px 0',
                            borderBottom: '1px solid #f0f0f0',
                        }}
                    >
                        <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 500, color: '#1f2937', wordBreak: 'break-word' }}>
                                {item.name}
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 2 }}>
                                <span style={{ fontSize: 12, color: '#8c8c8c' }}>
                                    {Number(item.base_price).toLocaleString('vi-VN')} x {item.qty}
                                </span>
                                <span style={{ fontSize: 13, fontWeight: 600, color: '#262626' }}>
                                    {Number(item.base_price * item.qty).toLocaleString('vi-VN')}đ
                                </span>
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                            <Button
                                size={isTouchLayout ? 'middle' : 'small'}
                                shape="circle"
                                aria-label={`Giảm số lượng ${item.name}`}
                                icon={<MinusOutlined />}
                                style={{
                                    width: touchBtnMinHeight,
                                    height: touchBtnMinHeight,
                                    minWidth: touchBtnMinHeight,
                                    minHeight: touchBtnMinHeight,
                                }}
                                onClick={() => (item.qty > 1 ? updateQty(item.id, -1) : removeFromCart(item.id))}
                            />
                            <span style={{ fontWeight: 600, minWidth: 22, textAlign: 'center' }}>{item.qty}</span>
                            <Button
                                size={isTouchLayout ? 'middle' : 'small'}
                                shape="circle"
                                aria-label={`Tăng số lượng ${item.name}`}
                                icon={<PlusOutlined />}
                                style={{
                                    width: touchBtnMinHeight,
                                    height: touchBtnMinHeight,
                                    minWidth: touchBtnMinHeight,
                                    minHeight: touchBtnMinHeight,
                                }}
                                onClick={() => updateQty(item.id, 1)}
                            />
                        </div>
                    </div>
                ))
            )}
        </div>
    );

    const renderCartAdjustmentsAndPayments = () => (
        <>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <Text>Tạm tính:</Text>
                <Text strong>{Number(subtotalAmount).toLocaleString('vi-VN')}đ</Text>
            </div>
            <div style={{ marginBottom: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                    <Text><GiftOutlined style={{ color: '#fa8c16', marginRight: 4 }} />Khuyến mãi:</Text>
                    {discountAmount > 0 && (
                        <Text type="success" strong>-{Number(discountAmount).toLocaleString('vi-VN')}đ</Text>
                    )}
                </div>
                <Select
                    allowClear
                    showSearch
                    size="small"
                    disabled={checkingOut}
                    placeholder={promotions.length > 0 ? 'Chọn khuyến mãi đang hiệu lực...' : 'Không có khuyến mãi hiệu lực'}
                    value={selectedPromotionId}
                    onChange={(val) => setSelectedPromotionId(val)}
                    style={{ width: '100%' }}
                    optionFilterProp="label"
                    options={promotions.map((p) => {
                        const discountText = p.discount_type === 'PERCENTAGE'
                            ? `${p.discount_value}%`
                            : `${Number(p.discount_value).toLocaleString('vi-VN')}đ`;
                        return {
                            value: p.id,
                            label: `${p.name} (-${discountText})`,
                        };
                    })}
                />
                <Space.Compact size="small" style={{ width: '100%', marginTop: 6 }}>
                    <Select
                        value={manualDiscountMode}
                        disabled={checkingOut}
                        onChange={(v) => { setManualDiscountMode(v); setManualDiscountInput(null); }}
                        options={[{ value: 'PERCENT', label: 'CK %' }, { value: 'AMOUNT', label: 'CK đ' }]}
                        style={{ width: 80 }}
                    />
                    <InputNumber
                        min={0}
                        max={manualDiscountMode === 'PERCENT' ? 100 : undefined}
                        disabled={checkingOut}
                        value={manualDiscountInput}
                        onChange={(v) => setManualDiscountInput(v === null ? null : Number(v))}
                        placeholder="Chiết khấu thêm (tuỳ chọn)"
                        style={{ width: '100%' }}
                    />
                </Space.Compact>
                {selectedPromotion && !promotionEval.eligible && promotionEval.reason && (
                    <Text type="warning" style={{ fontSize: 12, display: 'block', marginTop: 4 }}>
                        {promotionEval.reason}
                    </Text>
                )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8, flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Text style={{ fontSize: 13 }}>VAT (%):</Text>
                    <Select disabled={checkingOut} value={vatRate} onChange={(val) => setVatRate(val)} style={{ width: 72 }} size="small">
                        <Option value={0}>0%</Option>
                        <Option value={8}>8%</Option>
                        <Option value={10}>10%</Option>
                    </Select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Text style={{ fontSize: 13 }}>Phí ship:</Text>
                    <InputNumber
                        disabled={checkingOut}
                        value={shippingFee}
                        min={0}
                        precision={0}
                        onChange={(val) => setShippingFee(val === null ? 0 : Number(val))}
                        formatter={(value) => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                        parser={(value) => value!.replace(/\$\s?|(,*)/g, '') as any}
                        style={{ width: 112 }}
                        size="small"
                        addonAfter="đ"
                    />
                </div>
            </div>
            {vatRate > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                    <Text>Tiền VAT:</Text>
                    <Text strong>{Number(vatAmount).toLocaleString('vi-VN')}đ</Text>
                </div>
            )}

            <div style={{ marginTop: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                    <Text strong style={{ fontSize: 13 }}>Phương thức thanh toán</Text>
                    <Button
                        type="link"
                        size="small"
                        icon={<PlusOutlined />}
                        disabled={checkingOut}
                        onClick={handleAddPaymentLine}
                        style={{ padding: 0, height: 'auto' }}
                    >
                        Thêm phương thức
                    </Button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {paymentLines.map((line) => {
                        const lineIsCash = isCashPaymentMethod(line.method);
                        const isSingleAutoCash =
                            paymentLines.length === 1 && lineIsCash && line.tenderedAmount === undefined;
                        return (
                            <div
                                key={line.id}
                                style={{
                                    background: '#fff',
                                    border: '1px solid #e8e8e8',
                                    borderRadius: 6,
                                    padding: 8,
                                }}
                            >
                                <div style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
                                    <Select
                                        disabled={checkingOut}
                                        value={line.method}
                                        onChange={(m: PosPaymentMethod) => handleUpdatePaymentLine(line.id, { method: m })}
                                        size="small"
                                        style={{ width: 112, flexShrink: 0 }}
                                        options={[
                                            { value: 'CASH', label: 'Tiền mặt' },
                                            { value: 'TRANSFER', label: 'Chuyển khoản' },
                                            { value: 'CARD', label: 'Quẹt thẻ' },
                                        ]}
                                    />
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        {!noAccount && <CashAccountSelect
                                            accounts={cashAccounts}
                                            disabled={checkingOut}
                                            value={line.cashAccountId}
                                            onChange={(accId) => handleUpdatePaymentLine(line.id, { cashAccountId: accId })}
                                            channel={lineIsCash ? 'CASH' : 'BANK'}
                                            size="small"
                                            autoSelectDefault
                                        />}
                                    </div>
                                    {paymentLines.length > 1 && (
                                        <Button
                                            type="text"
                                            danger
                                            size="small"
                                            icon={<DeleteOutlined />}
                                            disabled={checkingOut}
                                            onClick={() => handleRemovePaymentLine(line.id)}
                                        />
                                    )}
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: isMobile ? 'wrap' : undefined }}>
                                    <Text type="secondary" style={{ fontSize: 12 }}>
                                        {lineIsCash ? 'Tiền khách đưa:' : 'Số tiền:'}
                                    </Text>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: isMobile ? 'wrap' : undefined }}>
                                        {paymentLines.length > 1 && (
                                            <Button
                                                type="link"
                                                size="small"
                                                disabled={checkingOut}
                                                onClick={() => handleFillRemainingForLine(line.id)}
                                                style={{ padding: '0 4px', fontSize: 11, height: 'auto', minHeight: isMobile ? 36 : undefined, marginRight: isMobile ? 4 : undefined }}
                                            >
                                                Vừa đủ
                                            </Button>
                                        )}
                                        <InputNumber
                                            disabled={checkingOut}
                                            size="small"
                                            min={0}
                                            precision={0}
                                            value={lineIsCash ? line.tenderedAmount : line.amount}
                                            placeholder={isSingleAutoCash ? Number(totalAmount).toLocaleString('vi-VN') : '0'}
                                            onChange={(val) => {
                                                const num = val === null ? undefined : Math.max(0, Number(val));
                                                if (lineIsCash) {
                                                    handleUpdatePaymentLine(line.id, {
                                                        tenderedAmount: num,
                                                        amount: num ?? 0,
                                                    });
                                                } else {
                                                    handleUpdatePaymentLine(line.id, { amount: num ?? 0 });
                                                }
                                            }}
                                            formatter={(value) => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                            parser={(value) => value!.replace(/\$\s?|(,*)/g, '') as any}
                                            style={{ width: 136 }}
                                            addonAfter="đ"
                                        />
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
                    <Text type="secondary">Tiền thừa trả khách:</Text>
                    <Text strong style={{ color: paymentBreakdown.changeAmount > 0 ? '#389e0d' : '#595959', fontSize: 14 }}>
                        {Number(paymentBreakdown.changeAmount).toLocaleString('vi-VN')}đ
                    </Text>
                </div>
                {paymentBreakdown.errorMessage && cart.length > 0 && (
                    <Text type="danger" style={{ display: 'block', fontSize: 12, marginTop: 4 }}>
                        {paymentBreakdown.errorMessage}
                    </Text>
                )}
            </div>
        </>
    );

    const isCheckoutDisabled =
        noAccount || productsError || productsLoading ||
        !canCheckout ||
        checkingOut ||
        cart.length === 0 ||
        Boolean(checkoutShiftBlockReason) ||
        !paymentBreakdown.isSufficient ||
        (Boolean(selectedPromotionId) && !promotionEval.eligible);

    const renderCartFixedFooter = (options?: { onExit?: () => void; exitLabel?: string }) => (
        <div
            style={{
                flexShrink: 0,
                padding: isTouchLayout ? '10px 12px' : '12px 16px',
                background: '#fff',
                borderTop: '1px solid #e8e8e8',
                boxShadow: '0 -2px 8px rgba(0,0,0,0.04)',
            }}
        >
            {accountHint}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 }}>
                <Title level={4} style={{ margin: 0 }}>Tổng:</Title>
                <Title level={3} type="danger" style={{ margin: 0 }}>{Number(totalAmount).toLocaleString('vi-VN')}đ</Title>
            </div>
            <Row gutter={10}>
                <Col span={10}>
                    <Button
                        block
                        type="dashed"
                        size="large"
                        style={{ minHeight: POS_CHECKOUT_BUTTON_MIN_PX, height: POS_CHECKOUT_BUTTON_MIN_PX }}
                        onClick={options?.onExit ?? (() => navigate('/orders'))}
                    >
                        {options?.exitLabel ?? 'Thoát'}
                    </Button>
                </Col>
                <Col span={14}>
                    <Tooltip title={checkoutPermissionBlockReason || checkoutShiftBlockReason || paymentBreakdown.errorMessage || ''}>
                        <span style={{ display: 'block' }}>
                            <Button
                                block
                                type="primary"
                                size="large"
                                icon={<WalletOutlined />}
                                onClick={handleCheckout}
                                loading={checkingOut}
                                disabled={isCheckoutDisabled}
                                style={{
                                    minHeight: POS_CHECKOUT_BUTTON_MIN_PX,
                                    height: POS_CHECKOUT_BUTTON_MIN_PX,
                                    fontWeight: 600,
                                }}
                            >
                                Thanh Toán
                            </Button>
                        </span>
                    </Tooltip>
                </Col>
            </Row>
            {checkoutShiftBlockReason && (
                <Text type="danger" style={{ display: 'block', fontSize: 12, marginTop: 6 }}>
                    {checkoutShiftBlockReason}
                </Text>
            )}
        </div>
    );

    const renderSideCartPanel = () => (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, background: '#fff', overflow: 'hidden' }}>
            {renderCartHeader()}
            {renderCustomerSelect()}
            {renderCartItemsList()}
            <div
                style={{
                    flexShrink: 0,
                    maxHeight: '48%',
                    overflowY: 'auto',
                    padding: isTouchLayout ? '10px 12px' : '12px 16px',
                    background: '#fafafa',
                    borderTop: '1px solid #e8e8e8',
                }}
            >
                {renderCartAdjustmentsAndPayments()}
            </div>
            {renderCartFixedFooter()}
        </div>
    );

    const renderReturnModals = () => (
        <>
            {posReturnOpen && (
                <PosReturnModal
                    key={returnDraftKey ?? returnShiftId}
                    draftKey={returnDraftKey}
                    shiftId={shiftLoading ? undefined : returnShiftId}
                    onClose={() => setPosReturnOpen(false)}
                    onRefreshShift={async () => {
                        await fetchCurrentShift();
                        setHistoryRefreshKey((key) => key + 1);
                    }}
                />
            )}

            <OpenPosShiftModal
                open={openShiftModalVisible}
                cashAccounts={cashAccounts}
                canCreate={canCreateShift}
                onClose={() => setOpenShiftModalVisible(false)}
                onSuccess={(summary) => {
                    setCurrentShift(summary.shift);
                    setHistoryRefreshKey((k) => k + 1);
                }}
            />

            <PosShiftCashMovementModal
                open={cashMovementModalVisible}
                shift={currentShift}
                canCreate={canCreateShift}
                onClose={() => setCashMovementModalVisible(false)}
                onSuccess={(summary) => {
                    setCurrentShift(summary.shift);
                    setHistoryRefreshKey((k) => k + 1);
                }}
            />

            <ClosePosShiftModal
                open={reportShiftModalOpen}
                shiftId={reportShiftTarget?.id ?? null}
                canClose={
                    reportShiftTarget
                        ? reportShiftTarget.cashier_id === currentUserId
                            ? canUpdateShift
                            : canDeleteShift
                        : canUpdateShift
                }
                onClose={() => setReportShiftModalOpen(false)}
                onClosed={(result) => {
                    const key = posReturnDraftKey(currentUserId, result.shift.id);
                    if (key) {
                        const draft = readPosReturnDraft(localStorage, key);
                        writePosReturnDraft(localStorage, key, undefined, Date.now(), draft?.request_key);
                    }
                    if (currentShift?.id === result.shift.id) {
                        setCurrentShift(null);
                    }
                    setHistoryRefreshKey((k) => k + 1);
                }}
            />

            <PosShiftHistoryDrawer
                open={historyDrawerVisible}
                canView={canViewShift}
                refreshKey={historyRefreshKey}
                onClose={() => setHistoryDrawerVisible(false)}
                onSelectShift={(shift) => {
                    openShiftReportModal(shift);
                }}
            />
        </>
    );

    // Cache the default only for this POS session.
    useEffect(() => {
        if (!printedOrder || receiptTemplate) return;
        let active = true;
        api.get<PrintOption>('/print-templates/default', { params: { doc_type: 'POS_RECEIPT' }, timeout: 8000 })
            .then(({ data }) => {
                if (active) setReceiptTemplate(data?.schema ? data : receiptFallback);
            })
            .catch(() => {
                if (active) setReceiptTemplate(receiptFallback);
            });
        return () => { active = false; };
    }, [printedOrder, receiptTemplate]);

    const receiptHtml = useMemo(() => {
        if (!printedOrder || !receiptTemplate) return '';
        const created = dayjs(printedOrder.created_at);
        return renderPrintHtml(receiptTemplate.schema, {
            ...printedOrder,
            doc_type: 'POS_RECEIPT',
            order_date: printedOrder.order_date || created.format('YYYY-MM-DD'),
            items: (printedOrder.items || []).map((item: any) => ({
                ...item,
                product_name_real: products.find(p => p.sku === item.sku)?.name || item.product?.name || item.product_name_real || item.sku,
            })),
        }, {
            company_info: companyConfig || {}, apiUrl: API_URL, origin: window.location.origin,
        }, { posCounter: { timestamp: created.format('DD/MM/YYYY HH:mm') } });
    }, [printedOrder, receiptTemplate, products, companyConfig]);

    const closeReceipt = () => {
        // Only the local fallback expires with this bill, even if the server also chose K80.
        if (receiptTemplate === receiptFallback) setReceiptTemplate(undefined);
        setPrintedOrder(null);
        setLoadedReceipt('');
    };
    const receiptModal = printedOrder && (
        <Modal title="In Hóa Đơn Bán Lẻ" open centered onCancel={closeReceipt}
            width={receiptTemplate && papers[receiptTemplate.schema.paper][1] <= 80 ? 400 : 960}
            cancelText="Đóng" okText="In Hóa Đơn"
            okButtonProps={{ icon: <PrinterOutlined />, disabled: !receiptHtml || loadedReceipt !== receiptHtml }}
            onOk={() => printFrame.current?.contentWindow?.print()}>
            {receiptHtml ? <>
                <iframe title="Xem trước bill POS" srcDoc={receiptHtml}
                    style={{ width: '100%', height: '63vh', border: 0 }} />
                <iframe title="In bill POS" aria-hidden tabIndex={-1} ref={printFrame}
                    srcDoc={receiptHtml} onLoad={() => setLoadedReceipt(receiptHtml)}
                    style={{ position: 'absolute', width: 0, height: 0, border: 0 }} />
            </> : 'Đang tải mẫu in…'}
        </Modal>
    );

    // --- MOBILE FAST CHECKOUT LAYOUT ---
    if (isMobile) {
        const topProducts = products.slice(0, 10);

        return (
            <div style={{ flex: 1, height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', background: '#f5f7fa', overflow: 'hidden' }}>
                <div style={{ flexShrink: 0, padding: '8px 10px 6px', background: '#fff', borderBottom: '1px solid #f0f0f0' }}>
                    {renderShiftStatusBar()}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <Select
                            showSearch
                            notFoundContent={productHint || undefined}
                            placeholder="Tìm & Thêm nhanh (Tên/SKU)..."
                            style={{ width: '100%' }}
                            size="large"
                            filterOption={matchOption}
                            onChange={(val) => handleMobileSearch(val)}
                            value={null}
                            dropdownMatchSelectWidth={false}
                        >
                            {products.map(p => (
                                <Option key={p.id} value={p.id} searchText={`${p.name ?? ''} ${p.sku ?? ''}`} disabled={p.quantity_in_stock <= 0 && !allowNegativeStock}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                        <span>{p.name}</span>
                                        {p.quantity_in_stock <= 0 && !allowNegativeStock && <span style={{ color: 'red' }}>{stockMessage}</span>}
                                    </div>
                                </Option>
                            ))}
                        </Select>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <Input
                                prefix={<SearchOutlined style={{ color: '#ccc' }} />}
                                placeholder="Lọc sản phẩm..."
                                value={searchText}
                                onChange={e => setSearchText(e.target.value)}
                                allowClear
                                style={{ flex: 1, minWidth: 0, height: touchBtnMinHeight }}
                            />
                            <Select
                                value={selectedCategory}
                                onChange={setSelectedCategory}
                                style={{ width: 108, flexShrink: 0, height: touchBtnMinHeight }}
                                dropdownMatchSelectWidth={false}
                            >
                                <Option value="ALL">Tất cả</Option>
                                {categories.map(c => <Option key={c} value={c}>{c}</Option>)}
                            </Select>
                            {canReturn && (
                                <Button
                                    icon={<RollbackOutlined />}
                                    onClick={() => setPosReturnOpen(true)}
                                    style={{
                                        height: touchBtnMinHeight,
                                        minHeight: touchBtnMinHeight,
                                        color: '#cf1322',
                                        borderColor: '#ffa39e',
                                        flexShrink: 0,
                                        paddingInline: 10,
                                    }}
                                >
                                    Trả hàng
                                </Button>
                            )}
                        </div>
                    </div>
                </div>

                {/* SCROLLABLE PRODUCT AREA */}
                <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', overflowX: 'hidden', padding: '8px 10px 80px' }}>
                    {accountHint}
                    {productHint}
                    {!searchText && selectedCategory === 'ALL' && topProducts.length > 0 && (
                        <div style={{ marginBottom: 10 }}>
                            <div style={{ fontSize: 11, color: '#6b7280', fontWeight: 700, textTransform: 'uppercase', marginBottom: 6 }}>
                                Phổ biến (Top 10)
                            </div>
                            <div style={{ display: 'flex', overflowX: 'auto', gap: 8, paddingBottom: 4 }}>
                                {topProducts.map(p => {
                                    const isOOS = p.quantity_in_stock <= 0 && !allowNegativeStock;
                                    return (
                                        <div
                                            key={p.id}
                                            onClick={() => !isOOS && addToCart(p)}
                                            style={{
                                                minWidth: 96,
                                                maxWidth: 96,
                                                background: '#fff',
                                                borderRadius: 8,
                                                border: '1px solid #e5e7eb',
                                                padding: 6,
                                                opacity: isOOS ? 0.6 : 1,
                                                position: 'relative',
                                                flexShrink: 0,
                                                cursor: isOOS ? 'not-allowed' : 'pointer',
                                            }}
                                        >
                                            <div style={{ height: 42, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 4, background: '#fafafa', borderRadius: 4 }}>
                                                {p.image_url ? (
                                                    <img src={p.image_url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                                                ) : <BarcodeOutlined style={{ fontSize: 18, color: '#d1d5db' }} />}
                                            </div>
                                            <div style={{ fontSize: 11, fontWeight: 500, lineHeight: 1.2, height: 26, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', color: '#333' }}>
                                                {p.name}
                                            </div>
                                            <div style={{ fontSize: 12, fontWeight: 700, color: '#272F72', marginTop: 2 }}>
                                                {Number(p.base_price).toLocaleString('vi-VN')}đ
                                            </div>
                                            {isOOS && (
                                                <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 'bold', color: 'red' }}>
                                                    {stockMessage}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                    )}

                    <Row gutter={[8, 8]}>
                        {filteredProducts.map(product => (
                            <Col span={12} key={product.id}>
                                {renderProductCard(product)}
                            </Col>
                        ))}
                        {!productHint && filteredProducts.length === 0 && <Empty description="Không tìm thấy sản phẩm" style={{ width: '100%', marginTop: 32 }} />}
                    </Row>
                </div>

                {/* FIXED BOTTOM CHECKOUT BAR */}
                <div
                    style={{
                        position: 'fixed',
                        left: 0,
                        right: 0,
                        bottom: 0,
                        zIndex: 1000,
                        background: '#fff',
                        borderTop: '1px solid #e5e7eb',
                        boxShadow: '0 -4px 12px rgba(0,0,0,0.08)',
                        padding: '8px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 10,
                    }}
                >
                    <Button
                        type="default"
                        onClick={() => setMobileCartVisible(true)}
                        style={{
                            height: POS_CHECKOUT_BUTTON_MIN_PX,
                            minHeight: POS_CHECKOUT_BUTTON_MIN_PX,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            paddingInline: 12,
                            flexShrink: 0,
                        }}
                    >
                        <Badge count={totalQty} showZero style={{ backgroundColor: totalQty > 0 ? '#52c41a' : '#bfbfbf' }}>
                            <ShoppingCartOutlined style={{ fontSize: 18 }} />
                        </Badge>
                        <span style={{ fontSize: 13, fontWeight: 600 }}>Giỏ</span>
                    </Button>

                    <div
                        onClick={() => setMobileCartVisible(true)}
                        style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
                    >
                        <div style={{ fontSize: 11, color: '#6b7280', lineHeight: 1.1 }}>Tổng:</div>
                        <div style={{ fontSize: 17, fontWeight: 700, color: '#cf1322', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {Number(totalAmount).toLocaleString('vi-VN')}đ
                        </div>
                    </div>

                    <Button
                        type="primary"
                        size="large"
                        icon={<WalletOutlined />}
                        loading={checkingOut}
                        disabled={isCheckoutDisabled}
                        onClick={handleCheckout}
                        style={{
                            height: POS_CHECKOUT_BUTTON_MIN_PX,
                            minHeight: POS_CHECKOUT_BUTTON_MIN_PX,
                            paddingInline: 16,
                            fontWeight: 600,
                            flexShrink: 0,
                        }}
                    >
                        Thanh Toán
                    </Button>
                </div>

                {/* MOBILE CART DRAWER */}
                <Drawer
                    open={mobileCartVisible}
                    onClose={() => setMobileCartVisible(false)}
                    placement="bottom"
                    height="88vh"
                    closable={false}
                    bodyStyle={{ padding: 0, display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}
                >
                    {renderCartHeader(true)}
                    {renderCustomerSelect()}
                    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', display: 'flex', flexDirection: 'column' }}>
                        {renderCartItemsList()}
                        <div style={{ padding: '10px 12px', background: '#fafafa', borderTop: '1px solid #e8e8e8', flexShrink: 0 }}>
                            {renderCartAdjustmentsAndPayments()}
                        </div>
                    </div>
                    {renderCartFixedFooter({ onExit: () => setMobileCartVisible(false), exitLabel: 'Đóng' })}
                </Drawer>

                {renderReturnModals()}
                {receiptModal}
            </div>
        );
    }

    // --- TABLET PORTRAIT LAYOUT (768px .. 1023px): Products top, Cart two-column bottom ---
    if (isTabletPortrait) {
        return (
            <div style={{ flex: 1, height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: '#f0f2f5' }}>
                <div
                    style={{
                        flex: '0 0 47%',
                        minHeight: 300,
                        maxHeight: '52%',
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden',
                        borderBottom: '2px solid #e5e7eb',
                    }}
                >
                    {renderProductGrid()}
                </div>

                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' }}>
                    {renderCartHeader()}
                    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'row', overflow: 'hidden' }}>
                        <div style={{ width: '50%', minWidth: 0, display: 'flex', flexDirection: 'column', borderRight: '1px solid #f0f0f0', overflow: 'hidden' }}>
                            {renderCustomerSelect()}
                            {renderCartItemsList()}
                        </div>
                        <div style={{ width: '50%', minWidth: 0, display: 'flex', flexDirection: 'column', background: '#fafafa', overflow: 'hidden' }}>
                            <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '10px 12px' }}>
                                {renderCartAdjustmentsAndPayments()}
                            </div>
                            {renderCartFixedFooter()}
                        </div>
                    </div>
                </div>

                {receiptModal}
                {renderReturnModals()}
            </div>
        );
    }

    // --- TABLET LANDSCAPE (1024px .. 1279px) & DESKTOP (>= 1280px) ---
    return (
        <Layout style={{ flex: 1, height: '100%', minHeight: 0, overflow: 'hidden', flexDirection: 'row' }}>
            {/* LEFT SIDE: PRODUCTS GRID */}
            {renderProductGrid()}

            {/* RIGHT SIDE: FLUID CART WITH FIXED FOOTER */}
            <div
                style={{
                    width: getPosCartPanelWidth(layoutMode),
                    minWidth: 320,
                    flexShrink: 0,
                    background: '#fff',
                    borderLeft: '1px solid #e8e8e8',
                    height: '100%',
                    minHeight: 0,
                    overflow: 'hidden',
                }}
            >
                {renderSideCartPanel()}
            </div>

            {/* PRINT OVERLAY MODAL */}
            {receiptModal}

            {renderReturnModals()}
        </Layout>
    );
};

export default PosPage;
