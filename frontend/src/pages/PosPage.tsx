import usePendingActions from '../hooks/usePendingActions';
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Layout, Row, Col, Card, Input, Button, List, Avatar, Badge, message, Select, Typography, Statistic, Divider, Empty, Tag, Drawer, Modal, FloatButton, InputNumber, Space, Alert, Tooltip, QRCode } from 'antd';
import { SearchOutlined, ShoppingCartOutlined, UserOutlined, DeleteOutlined, PlusOutlined, MinusOutlined, CheckCircleOutlined, WalletOutlined, HomeOutlined, BarcodeOutlined, RollbackOutlined, PrinterOutlined, ClockCircleOutlined, ShopOutlined, SwapOutlined, HistoryOutlined, LockOutlined, GiftOutlined } from '@ant-design/icons';
import api from '../utils/api';
import { useNavigate } from 'react-router-dom';
import dayjs from 'dayjs';
import useMobile from '../hooks/useMobile'; // <--- Import Hook
import usePermission from '../hooks/usePermission';
import { calculateOrderTotals } from '../utils/salesCalculation';
import { manualDiscountForCart } from '../utils/posManualDiscount';
import { getCompanyBankInfo, generateVietQRUrl, VIETQR_UNSUPPORTED_NOTE } from '../utils/companyBankHelper';
import PosReturnModal from '../components/sales/PosReturnModal';
import { posReceiptQr, posReturnDraftKey, prunePosReturnDrafts, readPosReturnDraft, writePosReturnDraft } from '../utils/posReturn';
import CashAccountSelect from '../components/finance/CashAccountSelect';
import { CashAccountOption, pickDefaultCashAccountId } from '../utils/cashAccountHelpers';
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

const { Header, Content } = Layout;
const { Title, Text } = Typography;
const { Option } = Select;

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
    const [loading, setLoading] = useState(false);
    const [searchText, setSearchText] = useState('');
    const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
    const [selectedCustomer, setSelectedCustomer] = useState<any>(null);
    const isMobile = useMobile(); // <--- Detect Mobile
    const [mobileCartVisible, setMobileCartVisible] = useState(false); // <--- Drawer State

    const [vatRate, setVatRate] = useState<number>(0);
    const [printModalVisible, setPrintModalVisible] = useState<boolean>(false);
    const [printedOrder, setPrintedOrder] = useState<any>(null);
    const [shippingFee, setShippingFee] = useState<number>(0);
    const [companyConfig, setCompanyConfig] = useState<any>(null);
    const [allowNegativeStock, setAllowNegativeStock] = useState<boolean>(false);
    const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([]);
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

    // Initial Data Fetch
    useEffect(() => {
        const fetchData = async () => {
            setLoading(true);
            try {
                const [resProd, resCust, resCompany, resAllowNegative, resShiftReq, resAccounts, resPromotions] = await Promise.allSettled([
                    api.get('/products'),
                    api.get('/customers'),
                    api.get('/system/company'),
                    api.get('/system/config/ALLOW_NEGATIVE_STOCK_POS'),
                    api.get('/system/config/POS_SHIFT_REQUIRED'),
                    api.get('/lookups/cash-accounts'),
                    api.get('/sales/promotions/active'),
                ]);
                if (resProd.status === 'fulfilled') setProducts(resProd.value.data || []);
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
                if (resAccounts.status === 'fulfilled') {
                    const list = Array.isArray(resAccounts.value.data) ? resAccounts.value.data : [];
                    setCashAccounts(list);
                    setPaymentLines((prev) =>
                        prev.map((line) => ({
                            ...line,
                            cashAccountId:
                                line.cashAccountId ??
                                pickDefaultCashAccountId(
                                    list,
                                    undefined,
                                    isCashPaymentMethod(line.method) ? 'CASH' : 'BANK',
                                ),
                        })),
                    );
                }
                if (resPromotions.status === 'fulfilled') {
                    setPromotions(Array.isArray(resPromotions.value.data) ? resPromotions.value.data : []);
                }
            } catch (error) {
                message.error('Lỗi tải dữ liệu');
            } finally {
                setLoading(false);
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
            message.warning('Sản phẩm này đã hết hàng kho');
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
            message.success('Thanh toán POS thành công!');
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
                setPrintedOrder(res.data);
                setPrintModalVisible(true);
            }
        } catch (error: any) {
            const status = error?.response?.status;
            const totalChanged = parsePosTotalChangedError(status, error?.response?.data);
            if (totalChanged) {
                checkoutAttempt.current = null;
                try {
                    const resProd = await api.get('/products');
                    const freshProducts = Array.isArray(resProd.data) ? resProd.data : [];
                    setProducts(freshProducts);
                    setCart((prev) => refreshCartPrices(prev, freshProducts));
                } catch {
                    // Keep the current cart; the cashier can reload the page if prices cannot be refreshed.
                }
                await fetchActivePromotions();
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
        <div style={{ marginBottom: isMobile ? 8 : 12 }}>
            {!canViewShift ? (
                <Alert
                    type="info"
                    showIcon
                    message="Bạn chưa có quyền xem thông tin ca thu ngân (POS_SHIFT:view)."
                />
            ) : currentShift ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div
                        style={{
                            background: '#fff',
                            border: '1px solid #d9d9d9',
                            borderRadius: 8,
                            padding: isMobile ? '8px 10px' : '10px 14px',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: 8,
                        }}
                    >
                        <Space wrap size={isMobile ? 6 : 12}>
                            <Tag color="green" icon={<ClockCircleOutlined />} style={{ marginRight: 0 }}>
                                Đang mở ca
                            </Tag>
                            <Text strong>{currentShift.shift_code}</Text>
                            <Text type="secondary">
                                <ShopOutlined style={{ marginRight: 4 }} />
                                Quầy: <Text strong>{currentShift.register_code}</Text>
                            </Text>
                            <Text type="secondary">
                                Mở lúc: <Text strong>{dayjs(currentShift.opened_at).format('DD/MM HH:mm')}</Text>
                            </Text>
                            <Text type="secondary">
                                Tiền đầu ca: <Text strong>{formatCurrencyVND(currentShift.opening_cash)}</Text>
                            </Text>
                        </Space>
                        <Space wrap size={8}>
                            {canCreateShift && (
                                <Button
                                    size="small"
                                    icon={<SwapOutlined />}
                                    onClick={() => setCashMovementModalVisible(true)}
                                >
                                    Nộp/Rút tiền
                                </Button>
                            )}
                            {canUpdateShift && (
                                <Button
                                    size="small"
                                    danger
                                    icon={<LockOutlined />}
                                    onClick={() => openShiftReportModal(currentShift)}
                                >
                                    Đóng ca
                                </Button>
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
                    {previousDayShift && (
                        <Alert
                            type="warning"
                            showIcon
                            message={`Ca ${currentShift.shift_code} được mở từ ngày ${dayjs(currentShift.business_date).format('DD/MM/YYYY')}. Vui lòng đóng ca cũ trước khi mở ca ngày hôm nay.`}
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
            ) : (
                <Alert
                    type="warning"
                    showIcon
                    message={
                        shiftLoading
                            ? 'Đang tải trạng thái ca thu ngân...'
                            : 'Chưa có ca thu ngân đang mở. Vui lòng mở ca làm việc để thanh toán POS.'
                    }
                    action={
                        <Space wrap>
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
                    }
                />
            )}
        </div>
    );

    // --- RENDER HELPERS ---
    const renderProductGrid = () => (
        <Content style={{ padding: '16px', overflowY: 'auto', background: '#f0f2f5', height: '100%', scrollbarWidth: 'thin' }}>
            {renderShiftStatusBar()}
            <div style={{ marginBottom: 16, display: 'flex', gap: 10 }}>
                <Input
                    prefix={<SearchOutlined style={{ color: '#ccc' }} />}
                    placeholder="Tìm sản phẩm (Tên, SKU, Barcode)..."
                    size="large"
                    value={searchText}
                    onChange={e => setSearchText(e.target.value)}
                    style={{ flex: 1, borderRadius: 8 }}
                />
                <Select
                    value={selectedCategory}
                    onChange={setSelectedCategory}
                    size="large"
                    style={{ width: isMobile ? 110 : 150 }} // Slightly smaller on mobile
                    dropdownMatchSelectWidth={false}
                >
                    <Option value="ALL">Tất cả</Option>
                    {categories.map(c => <Option key={c} value={c}>{c}</Option>)}
                </Select>
            </div>

            <Row gutter={[16, 16]}>
                {filteredProducts.map(product => {
                    const isOutOfStock = product.quantity_in_stock <= 0;
                    return (
                        <Col xs={12} sm={12} md={8} lg={6} xl={4} key={product.id}>
                            {/* xs={12} allows 2 items per row on mobile */}
                            <Card
                                hoverable={!isOutOfStock}
                                style={{
                                    borderRadius: 8,
                                    overflow: 'hidden',
                                    opacity: isOutOfStock ? 0.6 : 1,
                                    cursor: isOutOfStock ? 'not-allowed' : 'pointer',
                                    height: '100%',
                                    display: 'flex', flexDirection: 'column'
                                }}
                                bodyStyle={{ padding: 8, flex: 1, display: 'flex', flexDirection: 'column' }} // Reduce padding on mobile
                                onClick={() => !isOutOfStock && addToCart(product)}
                                cover={
                                    <div style={{ height: isMobile ? 120 : 140, background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', borderBottom: '1px solid #f0f0f0' }}>
                                        {product.image_url ? (
                                            <img alt={product.name} src={product.image_url} style={{ maxHeight: '100%', maxWidth: '100%', objectFit: 'contain' }} />
                                        ) : (
                                            <div style={{ fontSize: 32, color: '#eee' }}><BarcodeOutlined /></div>
                                        )}
                                    </div>
                                }
                            >
                                <div style={{ flex: 1 }}>
                                    <Text strong style={{ fontSize: 13, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', minHeight: 40 }}>
                                        {product.name}
                                    </Text>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 8 }}>
                                        <div>
                                            <Text strong style={{ color: '#272F72', fontSize: 15 }}>{Number(product.base_price).toLocaleString('vi-VN')}đ</Text>
                                        </div>
                                    </div>
                                    {!isMobile && <Tag color={isOutOfStock ? 'red' : 'green'} style={{ marginTop: 5 }}>{isOutOfStock ? 'Hết' : 'Kho: ' + product.quantity_in_stock}</Tag>}
                                </div>
                                {!isMobile && !isOutOfStock && <Button type="primary" block size="small" style={{ marginTop: 8 }} icon={<PlusOutlined />}>Thêm</Button>}
                            </Card>
                        </Col>
                    )
                })}
                {filteredProducts.length === 0 && <Empty description="Không tìm thấy sản phẩm" style={{ width: '100%', marginTop: 50 }} />}
            </Row>
        </Content>
    );

    const renderCartContent = () => (
        <div style={{ display: 'flex', flexDirection: 'column', height: '100%', background: '#fff' }}>
            {/* CART HEADER (Hidden on mobile fast checkout to save space or keep? Let's hide if mobile) */}
            {!isMobile && (
                <div style={{ padding: '16px 24px', borderBottom: '1px solid #f0f0f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Title level={4} style={{ margin: 0 }}><ShoppingCartOutlined /> Giỏ Hàng <Badge count={totalQty} style={{ backgroundColor: '#52c41a' }} /></Title>
                    <Space>
                        {canReturn && (
                            <Button size="small" icon={<RollbackOutlined />} onClick={() => setPosReturnOpen(true)} style={{ color: '#cf1322', borderColor: '#ffa39e' }}>
                                Khách trả hàng
                            </Button>
                        )}
                        <Button type="text" icon={<DeleteOutlined />} danger disabled={checkingOut} onClick={() => setCart([])}>Xóa</Button>
                    </Space>
                </div>
            )}
            {/* Mobile simplified header for Cart section */}
            {isMobile && (
                <div style={{ padding: '8px 12px', background: '#f5f5f5', color: '#666', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700 }}>GIỎ HÀNG ({cart.length}) items</span>
                    <Space size={8}>
                        {canReturn && <span style={{ color: '#cf1322', cursor: 'pointer', fontWeight: 600 }} onClick={() => setPosReturnOpen(true)}>Khách trả hàng</span>}
                        {cart.length > 0 && <span style={{ color: 'red', cursor: 'pointer' }} onClick={() => { if (!checkingOut) setCart([]); }}>Xóa hết</span>}
                    </Space>
                </div>
            )}

            <div style={{ padding: isMobile ? '8px 12px' : '12px 24px', background: isMobile ? '#fff' : '#fafafa', borderBottom: '1px solid #f0f0f0' }}>
                <Select
                    showSearch
                    disabled={checkingOut}
                    placeholder={isMobile ? "Khách hàng" : "Khách lẻ (Mặc định)"}
                    style={{ width: '100%' }}
                    allowClear
                    optionFilterProp="children"
                    onChange={(val) => {
                        const cust = customers.find(c => c.id === val);
                        setSelectedCustomer(cust);
                    }}
                    filterOption={(input, option: any) =>
                        (option?.children as unknown as string).toLowerCase().includes(input.toLowerCase())
                    }
                >
                    {customers.map(c => <Option key={c.id} value={c.id}>{c.name} - {c.phone}</Option>)}
                </Select>
                {selectedCustomer && <div style={{ marginTop: 5, fontSize: 12, color: '#272F72' }}><UserOutlined /> {selectedCustomer.phone}</div>}
            </div>

            {/* CART ITEMS */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '0 12px' }}>
                <List
                    itemLayout="horizontal"
                    dataSource={cart}
                    renderItem={item => (
                        <List.Item actions={[
                            <Button size="small" shape="circle" icon={<MinusOutlined />} onClick={() => item.qty > 1 ? updateQty(item.id, -1) : removeFromCart(item.id)} />,
                            <span style={{ fontWeight: 600, width: 20, textAlign: 'center' }}>{item.qty}</span>,
                            <Button size="small" shape="circle" icon={<PlusOutlined />} onClick={() => updateQty(item.id, 1)} />
                        ]}>
                            <List.Item.Meta
                                title={<span style={{ fontSize: 13 }}>{item.name}</span>}
                                description={
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ fontSize: 12, color: '#999' }}>{Number(item.base_price).toLocaleString('vi-VN')} x {item.qty}</span>
                                        <span style={{ fontWeight: 600, color: '#333' }}>{Number(item.base_price * item.qty).toLocaleString('vi-VN')}đ</span>
                                    </div>
                                }
                            />
                        </List.Item>
                    )}
                />
                {cart.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Chưa có sản phẩm" style={{ marginTop: 30 }} />}
            </div>

            {/* FOOTER TOTALS */}
            <div style={{ padding: isMobile ? 12 : 20, background: '#fafafa', borderTop: '1px solid #e8e8e8', maxHeight: '62vh', overflowY: 'auto' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                    <Text>Tạm tính:</Text>
                    <Text strong>{Number(subtotalAmount).toLocaleString('vi-VN')}đ</Text>
                </div>
                <div style={{ marginBottom: 10 }}>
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
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, alignItems: 'center' }}>
                    <Text>VAT (%):</Text>
                    <Select disabled={checkingOut} value={vatRate} onChange={(val) => setVatRate(val)} style={{ width: 80, marginLeft: 10 }} size="small">
                        <Option value={0}>0%</Option>
                        <Option value={8}>8%</Option>
                        <Option value={10}>10%</Option>
                    </Select>
                </div>
                {vatRate > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                        <Text>Tiền VAT:</Text>
                        <Text strong>{Number(vatAmount).toLocaleString('vi-VN')}đ</Text>
                    </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, alignItems: 'center' }}>
                    <Text>Phí vận chuyển:</Text>
                    <InputNumber
                        disabled={checkingOut}
                        value={shippingFee}
                        min={0}
                        precision={0}
                        onChange={(val) => setShippingFee(val === null ? 0 : Number(val))}
                        formatter={(value) => `${value}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                        parser={(value) => value!.replace(/\$\s?|(,*)/g, '') as any}
                        style={{ width: 120, marginLeft: 10 }}
                        size="small"
                        addonAfter="đ"
                    />
                </div>
                <Divider style={{ margin: '10px 0' }} />
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10, alignItems: 'center' }}>
                    <Title level={4} style={{ margin: 0 }}>Tổng:</Title>
                    <Title level={3} type="danger" style={{ margin: 0 }}>{Number(totalAmount).toLocaleString('vi-VN')}đ</Title>
                </div>

                <div style={{ marginBottom: 12 }}>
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
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                                            style={{ width: 120 }}
                                            options={[
                                                { value: 'CASH', label: 'Tiền mặt' },
                                                { value: 'TRANSFER', label: 'Chuyển khoản' },
                                                { value: 'CARD', label: 'Quẹt thẻ' },
                                            ]}
                                        />
                                        <div style={{ flex: 1 }}>
                                            <CashAccountSelect
                                                accounts={cashAccounts}
                                                disabled={checkingOut}
                                                value={line.cashAccountId}
                                                onChange={(accId) => handleUpdatePaymentLine(line.id, { cashAccountId: accId })}
                                                channel={lineIsCash ? 'CASH' : 'BANK'}
                                                size="small"
                                                autoSelectDefault
                                            />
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
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                        <Text type="secondary" style={{ fontSize: 12 }}>
                                            {lineIsCash ? 'Tiền khách đưa:' : 'Số tiền:'}
                                        </Text>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                            {paymentLines.length > 1 && (
                                                <Button
                                                    type="link"
                                                    size="small"
                                                    disabled={checkingOut}
                                                    onClick={() => handleFillRemainingForLine(line.id)}
                                                    style={{ padding: '0 4px', fontSize: 11, height: 'auto' }}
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
                                                style={{ width: 145 }}
                                                addonAfter="đ"
                                            />
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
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

                <Row gutter={10}>
                    <Col span={12}>
                        <Button block type="dashed" size="large" onClick={() => navigate('/orders')}>Thoát</Button>
                    </Col>
                    <Col span={12}>
                        <Tooltip title={checkoutPermissionBlockReason || checkoutShiftBlockReason || paymentBreakdown.errorMessage || ''}>
                            <span style={{ display: 'block' }}>
                                <Button
                                    block
                                    type="primary"
                                    size="large"
                                    icon={<WalletOutlined />}
                                    onClick={handleCheckout}
                                    loading={checkingOut}
                                    disabled={
                                        !canCheckout ||
                                        checkingOut ||
                                        cart.length === 0 ||
                                        Boolean(checkoutShiftBlockReason) ||
                                        !paymentBreakdown.isSufficient ||
                                        (Boolean(selectedPromotionId) && !promotionEval.eligible)
                                    }
                                >
                                    Thanh Toán
                                </Button>
                            </span>
                        </Tooltip>
                    </Col>
                </Row>
                {checkoutShiftBlockReason && (
                    <Text type="danger" style={{ display: 'block', fontSize: 12, marginTop: 8 }}>
                        {checkoutShiftBlockReason}
                    </Text>
                )}
            </div>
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

    // --- MOBILE FAST CHECKOUT LAYOUT ---
    if (isMobile) {
        const topProducts = products.slice(0, 10); // Simulating Top 10

        return (
            <div style={{ height: 'calc(100vh - 64px)', display: 'flex', flexDirection: 'column', background: '#fff', overflow: 'hidden' }}>
                <div style={{ padding: '8px 12px 0 12px' }}>
                    {renderShiftStatusBar()}
                </div>
                {/* 1. SEARCH & QUICK ADD */}
                <div style={{ padding: '12px 12px 0 12px' }}>
                    <Select
                        showSearch
                        placeholder="Tìm & Thêm nhanh (Tên/SKU)..."
                        style={{ width: '100%' }}
                        size="large"
                        filterOption={(input, option: any) =>
                            (option?.children as unknown as string).toLowerCase().includes(input.toLowerCase())
                        }
                        onChange={(val) => handleMobileSearch(val)}
                        value={null} // Keep clean
                        dropdownMatchSelectWidth={false}
                    >
                        {products.map(p => (
                            <Option key={p.id} value={p.id} disabled={p.quantity_in_stock < 0}>
                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                    <span>{p.name}</span>
                                    {p.quantity_in_stock < 0 && <span style={{ color: 'red' }}>Hết</span>}
                                </div>
                            </Option>
                        ))}
                    </Select>
                </div>

                {/* 2. HORIZONTAL TOP 10 */}
                <div style={{ padding: 12 }}>
                    <div style={{ fontSize: 11, color: '#999', fontWeight: 700, textTransform: 'uppercase', marginBottom: 6 }}>Phổ biến (Top 10)</div>
                    <div style={{ display: 'flex', overflowX: 'auto', gap: 10, paddingBottom: 4 }}>
                        {topProducts.map(p => {
                            const isOOS = p.quantity_in_stock < 0;
                            return (
                                <div
                                    key={p.id}
                                    onClick={() => !isOOS && addToCart(p)}
                                    style={{
                                        minWidth: 90, maxWidth: 90,
                                        background: '#fafafa',
                                        borderRadius: 8,
                                        border: '1px solid #eee',
                                        padding: 6,
                                        opacity: isOOS ? 0.6 : 1,
                                        position: 'relative',
                                        flexShrink: 0
                                    }}
                                >
                                    <div style={{ height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 4, background: '#fff', borderRadius: 4 }}>
                                        {p.image_url ? (
                                            <img src={p.image_url} alt="" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
                                        ) : <BarcodeOutlined style={{ fontSize: 18, color: '#ddd' }} />}
                                    </div>
                                    <div style={{ fontSize: 10, fontWeight: 500, lineHeight: 1.1, height: 22, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', color: '#333' }}>
                                        {p.name}
                                    </div>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: '#272F72', marginTop: 2 }}>{Number(p.base_price).toLocaleString('vi-VN')}</div>
                                    {isOOS && <div style={{ position: 'absolute', inset: 0, background: 'rgba(255,255,255,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 'bold', color: 'red' }}>HẾT</div>}
                                </div>
                            )
                        })}
                    </div>
                    <Divider style={{ margin: '12px 0 0 0' }} />
                </div>

                <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
                    {renderCartContent()}
                </div>
                {renderReturnModals()}
            </div>
        );
    }


    // THIẾT KẾ MODAL IN HÓA ĐƠN
    const renderPrintModal = () => {
        if (!printedOrder) return null;

        const orderItems = printedOrder.items || [];
        const printCalc = calculateOrderTotals({
            items: orderItems.map((item: any) => ({
                quantity: Number(item.quantity || 0),
                unit_price: Number(item.unit_price || 0),
            })),
            discount_rate: Number(printedOrder.discount_rate) || 0,
            discount_amount: Number(printedOrder.discount_amount) || 0,
            vat_rate: Number(printedOrder.vat_rate) || 0,
            shipping_fee: Number(printedOrder.shipping_fee) || 0,
        });

        const subtotal = printCalc.itemsSubtotal;
        const vatVal = printCalc.vatAmount;
        const totalVal = Number(printedOrder.total_amount) || printCalc.totalAmount;

        const bankInfo = getCompanyBankInfo(companyConfig);
        // QR chỉ cho phần còn phải thu; đã thu đủ thì không in QR (tránh khách quét trả lần hai).
        const posPaid = Math.round(Number(printedOrder.paid_amount) || 0);
        const posRemaining = Math.max(0, Math.round(totalVal) - posPaid);
        const posFullyPaid = posPaid > 0 && posRemaining <= 0;
        const qrcodeUrl = posFullyPaid ? null : generateVietQRUrl(bankInfo, {
            amount: posPaid > 0 ? posRemaining : totalVal,
            orderCode: printedOrder.order_code,
        });

        return (
            <Modal
                title="In Hóa Đơn Bán Lẻ"
                open={printModalVisible}
                onCancel={() => setPrintModalVisible(false)}
                footer={[
                    <Button key="close" onClick={() => setPrintModalVisible(false)}>Đóng</Button>,
                    <Button key="print" type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
                        In Hóa Đơn
                    </Button>
                ]}
                width={400}
                centered
            >
                <style>{`
                    @media print {
                        body * { visibility: hidden; }
                        #pos-receipt, #pos-receipt * { visibility: visible; }
                        #pos-receipt { position: absolute; left: 0; top: 0; width: 300px; margin: 0; padding: 0; }
                        .ant-modal-wrap { background: transparent !important; }
                        .ant-modal-content { box-shadow: none !important; margin: 0; padding: 0; }
                        .ant-modal-close, .ant-modal-header, .ant-modal-footer { display: none !important; }
                        .ant-modal-mask { display: none !important; }
                        html, body { background: #fff; height: auto; }
                    }
                `}</style>
                <div id="pos-receipt" style={{ width: 300, margin: '0 auto', fontFamily: 'monospace', color: '#000', fontSize: 13, padding: 10, background: '#fff' }}>
                    <div style={{ textAlign: 'center', marginBottom: 10 }}>
                        <h2 style={{ margin: 0, fontSize: 18 }}>ERP4U</h2>
                        <div>Hóa Đơn Bán Lẻ POS</div>
                        <div>================================</div>
                    </div>
                    <div style={{ marginBottom: 10 }}>
                        <div><strong>Mã đơn:</strong> {printedOrder.order_code}</div>
                        <div><strong>Ngày:</strong> {dayjs(printedOrder.created_at || new Date()).format('DD/MM/YYYY HH:mm')}</div>
                    </div>
                    {printedOrder.order_code && (
                        <div style={{ display: 'grid', justifyItems: 'center', marginBottom: 10 }}>
                            <QRCode value={posReceiptQr(printedOrder.order_code)} type="svg" size={112} bgColor="#fff" />
                            <div>Quét mã để tra biên nhận</div>
                        </div>
                    )}
                    <div>================================</div>
                    <table style={{ width: '100%', marginBottom: 10, borderCollapse: 'collapse' }}>
                        <thead>
                            <tr style={{ borderBottom: '1px dashed #000' }}>
                                <th style={{ textAlign: 'left', paddingBottom: 5 }}>SP</th>
                                <th style={{ textAlign: 'center', paddingBottom: 5 }}>SL</th>
                                <th style={{ textAlign: 'right', paddingBottom: 5 }}>Thành tiền</th>
                            </tr>
                        </thead>
                        <tbody>
                            {orderItems.map((item: any, idx: number) => {
                                const productName = products.find(p => p.sku === item.sku)?.name || item.product?.name || item.sku;
                                return (
                                    <tr key={idx}>
                                        <td style={{ padding: '5px 0', verticalAlign: 'top' }}>
                                            <div style={{ maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{productName}</div>
                                            <span style={{ fontSize: 11 }}>{Number(item.unit_price).toLocaleString('vi-VN')}</span>
                                        </td>
                                        <td style={{ textAlign: 'center', verticalAlign: 'top', paddingTop: 5 }}>{item.quantity}</td>
                                        <td style={{ textAlign: 'right', verticalAlign: 'top', paddingTop: 5 }}>{Number(item.subtotal || (item.quantity * item.unit_price)).toLocaleString('vi-VN')}</td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                    <div>================================</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                        <span>Cộng tiền hàng:</span>
                        <span>{Number(subtotal).toLocaleString('vi-VN')}đ</span>
                    </div>
                    {Number(printedOrder.discount_amount) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                            <span>Giảm giá:</span>
                            <span>-{Number(printedOrder.discount_amount).toLocaleString('vi-VN')}đ</span>
                        </div>
                    )}
                    {printedOrder.vat_rate > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                            <span>VAT ({printedOrder.vat_rate}%):</span>
                            <span>{Number(vatVal).toLocaleString('vi-VN')}đ</span>
                        </div>
                    )}
                    {printedOrder.shipping_fee > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 5 }}>
                            <span>Phí vận chuyển:</span>
                            <span>{Number(printedOrder.shipping_fee).toLocaleString('vi-VN')}đ</span>
                        </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 'bold', fontSize: 15, marginTop: 5 }}>
                        <span>TỔNG CỘNG:</span>
                        <span>{Number(totalVal).toLocaleString('vi-VN')}đ</span>
                    </div>
                    {Number(printedOrder.tendered_amount) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 5 }}>
                            <span>Tiền khách đưa:</span>
                            <span>{Number(printedOrder.tendered_amount).toLocaleString('vi-VN')}đ</span>
                        </div>
                    )}
                    {Number(printedOrder.change_amount) > 0 && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 3 }}>
                            <span>Tiền thừa:</span>
                            <span>{Number(printedOrder.change_amount).toLocaleString('vi-VN')}đ</span>
                        </div>
                    )}
                    {bankInfo.hasBankInfo ? (
                        <div style={{ textAlign: 'center', marginTop: 20 }}>
                            {qrcodeUrl ? (
                                <>
                                    <div style={{ marginBottom: 5, fontSize: 12 }}>Quét mã để thanh toán / Chuyển khoản</div>
                                    <img src={qrcodeUrl} alt="VietQR" style={{ width: 180, height: 180 }} />
                                </>
                            ) : posFullyPaid ? (
                                <div style={{ marginBottom: 5, fontSize: 12, color: '#389e0d' }}>Đã thanh toán đủ</div>
                            ) : (
                                <div style={{ marginBottom: 5, fontSize: 11, color: '#d48806' }}>{VIETQR_UNSUPPORTED_NOTE}</div>
                            )}
                            {bankInfo.bankName && <div style={{ fontSize: 11, color: '#555' }}>{bankInfo.bankName}</div>}
                            <div style={{ fontSize: 11, color: '#333' }}>STK: {bankInfo.bankAccount}</div>
                            {bankInfo.bankHolder && <div style={{ fontSize: 11, color: '#333' }}>Chủ TK: {bankInfo.bankHolder}</div>}
                        </div>
                    ) : (
                        <div style={{ textAlign: 'center', marginTop: 15, padding: '6px 10px', background: '#fffbe6', border: '1px dashed #ffe58f', borderRadius: 4, color: '#d48806', fontSize: 11 }}>
                            {bankInfo.reminderMessage}
                        </div>
                    )}
                    <div style={{ textAlign: 'center', marginTop: 15, fontSize: 12, borderTop: '1px dashed #000', paddingTop: 10 }}>
                        Trân trọng cảm ơn quý khách!
                    </div>
                </div>
            </Modal>
        );
    };

    // DESKTOP LAYOUT (Preserved Logic)
    return (
        <Layout style={{ height: 'calc(100vh - 64px)', overflow: 'hidden', flexDirection: 'row' }}>
            {/* LEFT SIDE: PRODUCTS GRID */}
            {renderProductGrid()}

            {/* RIGHT SIDE: CART */}
            <div style={{ width: 420, minWidth: 420, background: '#fff', borderLeft: '1px solid #e8e8e8', height: '100%' }}>
                {renderCartContent()}
            </div>

            {/* PRINT OVERLAY MODAL */}
            {renderPrintModal()}

            {renderReturnModals()}
        </Layout>
    );
};

export default PosPage;
