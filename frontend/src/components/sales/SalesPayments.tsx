import ReceiptActions from '../finance/ReceiptActions';
import { buildSalesPaymentDraftChanges, isMissingRequiredBankAccount, isPosTransferReceipt, isMultiOrderReceipt, isPendingReceipt, isSalesDraft, MISSING_BANK_ACCOUNT_MESSAGE, resolveApprovalAccountState } from '../../utils/orderPayment';
import ExternalOrderVouchers from '../ExternalOrderVouchers';
import usePendingActions from '../../hooks/usePendingActions';
import { paymentVoucherNumber } from '../../utils/paymentVoucherNumber';
import usePermission from '../../hooks/usePermission';
import { useEntitlements } from '../../hooks/useEntitlements';
import { PackageKey } from '../../config/packages';
import React, { useCallback, useEffect, useState, useMemo, useRef } from 'react';
import { Table, Button, Statistic, Row, Col, Divider, Modal, Form, InputNumber, Radio, Input, message, DatePicker, Tag, Space, Tooltip, Popconfirm, Dropdown, Alert, Spin } from 'antd';
import { DollarOutlined, QrcodeOutlined, CheckCircleOutlined, EditOutlined, DeleteOutlined, FilePdfOutlined, PrinterOutlined, SwapOutlined, RollbackOutlined, WarningOutlined } from '@ant-design/icons';
import api from '../../utils/api';
import dayjs from 'dayjs';
import AttachmentUpload from '../common/AttachmentUpload';
import useMobile from '../../hooks/useMobile';
import { buildVietQRImageSrc, getCompanyBankInfo, roundVietQRAmount, VIETQR_UNSUPPORTED_NOTE } from '../../utils/companyBankHelper';
import { handlePrintPaymentRequest } from '../../utils/printPaymentRequest';
import CashAccountSelect from '../finance/CashAccountSelect';
import { CashAccountOption, pickDefaultCashAccountId, isCashFlowReferenceType } from '../../utils/cashAccountHelpers';
import { isOrderRefundItem, summarizeOrderPaymentHistory } from '../../utils/orderPayment.ts';
import { createPaymentRequestId, resolveStableRequestId } from '../../utils/paymentRequestId.ts';
import { formatCurrencyVND } from '../../utils/alertsHelper';
import { parseOverpaymentNote, buildOverpaymentNote } from '../../utils/overpaymentNote';
import { formatInvoiceDate, vnCalendarDay, formatVnDateTime } from '../../utils/dateUtils';
import {
    computePaymentTransactionPreview,
    sanitizePermissionMessage,
    summarizeOrderPayments,
    type OrderPaymentSummaryApi,
} from '../../utils/salesPayStockHelpers';
import { fetchOrderPaymentSummaryGuarded } from '../../utils/paymentSummaryGuard';
import {
    createEmptyScopedCreditSummary,
    EMPTY_CREDIT_SUMMARY,
    fetchCreditSummaryGuarded,
    isActiveAttachmentRequest,
    revertTransactionAttachments,
    selectActiveCreditSummary,
    type CreditScope,
    type ScopedCreditSummary,
} from '../../utils/paymentCreditGuard';

import type { useOrderPaymentHistory } from '../../hooks/useOrderPaymentHistory';

interface Props {
    orderId: number;
    orderCode: string;
    totalAmount: number;
    paidAmount: number;
    customerName?: string;
    customerId?: number;
    orderStatus?: string; // NEW: order status to control delete/upload
    order?: any;
    payments: ReturnType<typeof useOrderPaymentHistory>;
    autoOpenCreditOffset?: boolean;
    onAutoOpenCreditOffsetHandled?: () => void;
    onSuccess: () => void;
}

const SalesPayments: React.FC<Props> = ({ orderId, orderCode, totalAmount, paidAmount, customerName, customerId, orderStatus, order, payments, autoOpenCreditOffset, onAutoOpenCreditOffsetHandled, onSuccess }) => {
    const rawFinancePermissions = usePermission('FINANCE');
    const { isEnabled: isPackageEnabled, loading: entitlementsLoading } = useEntitlements();
    const financeLocked = !entitlementsLoading && !isPackageEnabled(PackageKey.FINANCE);
    const financePermissions = useMemo(() => (financeLocked
        ? { ...rawFinancePermissions, canView: false, canCreate: false, canUpdate: false, canDelete: false }
        : rawFinancePermissions), [financeLocked, rawFinancePermissions]);
    const canCreateCredit = financePermissions.canCreate;
    const isCancelled = orderStatus === 'CANCELLED';
    const sales = usePermission('SALES');
    const canCreate = !financeLocked && (sales.canCreate || sales.canUpdate) && !isCancelled;
    const canUpdate = financePermissions.canUpdate && !isCancelled;
    const canEdit = !financeLocked && sales.canUpdate && !isCancelled;
    const canDelete = canEdit;
    const { history, refundHistory, setHistory, fetchHistory, loaded: historyLoaded } = payments;
    const [paymentSummary, setPaymentSummary] = useState<OrderPaymentSummaryApi | null>(null);
    const [companyConfig, setCompanyConfig] = useState<any>(null);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingPayment, setEditingPayment] = useState<any>(null);
    const [amount, setAmount] = useState<number>(0);
    const [type, setType] = useState('DEPOSIT');
    const [note, setNote] = useState('');
    const [date, setDate] = useState(vnCalendarDay());
    const [attachments, setAttachments] = useState<string[]>([]);
    const [overpaymentAction, setOverpaymentAction] = useState<'REFUND' | 'CREDIT'>('CREDIT');
    const [cashAccounts, setCashAccounts] = useState<CashAccountOption[]>([]);
    const [cashAccountId, setCashAccountId] = useState<number | undefined>(undefined);
    const [paymentRequestId, setPaymentRequestId] = useState('');
    const [qrModalData, setQrModalData] = useState<any>(null);
    const [creditSummaryState, setCreditSummaryState] = useState<ScopedCreditSummary>(() => createEmptyScopedCreditSummary());
    const creditSummary = useMemo(
        () => (financePermissions.canView ? selectActiveCreditSummary(creditSummaryState, customerId, orderCode) : EMPTY_CREDIT_SUMMARY),
        [creditSummaryState, customerId, orderCode, financePermissions.canView],
    );
    const [isCreditModalOpen, setIsCreditModalOpen] = useState(false);
    const [creditAmount, setCreditAmount] = useState<number>(0);
    const [creditDate, setCreditDate] = useState(vnCalendarDay());
    const [creditNote, setCreditNote] = useState('');
    const [creditRequestKey, setCreditRequestKey] = useState('');
    const [submittingCredit, setSubmittingCredit] = useState(false);
    const { pending, start, finish } = usePendingActions<number | 'new'>();
    const paymentKey = editingPayment?.id ?? 'new';
    const paymentAction = pending.get(paymentKey);
    const paymentSubmitLockRef = useRef(false);

    const paymentSummaryRequestRef = useRef(0);
    const activePaymentSummaryCodeRef = useRef<string | undefined>(undefined);
    const creditSummaryRequestRef = useRef(0);
    const activeCreditScopeRef = useRef<CreditScope | undefined>(undefined);
    const activeAttachmentOrderRef = useRef<string | undefined>(undefined);
    const attachmentSessionRef = useRef(0);
    const attachmentTxSeqRef = useRef<Map<number, number>>(new Map());
    const [reversingTx, setReversingTx] = useState<any>(null);
    const [reverseDate, setReverseDate] = useState(vnCalendarDay());
    const [reverseReason, setReverseReason] = useState('');
    const [reverseRequestKey, setReverseRequestKey] = useState('');
    const [submittingReverse, setSubmittingReverse] = useState(false);
    const isMobile = useMobile();

    const fetchCreditSummary = useCallback(async () => {
        await fetchCreditSummaryGuarded({
            customerId,
            orderCode,
            canView: financePermissions.canView,
            requestRef: creditSummaryRequestRef,
            activeScopeRef: activeCreditScopeRef,
            fetcher: (cid, code) => api.get(`/finance/credit-offsets/customer/${cid}?orderCode=${encodeURIComponent(code)}`),
            onUpdate: setCreditSummaryState,
        });
    }, [customerId, orderCode, financePermissions.canView]);

    const fetchPaymentSummary = useCallback(async () => {
        await fetchOrderPaymentSummaryGuarded({
            orderCode,
            requestRef: paymentSummaryRequestRef,
            activeCodeRef: activePaymentSummaryCodeRef,
            fetcher: () => api.get(`/sales/${orderCode}/payment-summary`),
            onUpdate: setPaymentSummary,
        });
    }, [orderCode]);

    const fetchCompanyConfig = async () => {
        try {
            const res = await api.get('/system/company/internal');
            setCompanyConfig(res.data);
            return res.data;
        } catch (e) {
            console.error(e);
            return null;
        }
    };

    useEffect(() => {
        let active = true;
        fetchCompanyConfig();
        if (!financePermissions.canView && !canUpdate) {
            setCashAccounts([]);
            return;
        }
        api.get('/lookups/cash-accounts')
            .then((res) => {
                if (active) setCashAccounts(Array.isArray(res.data) ? res.data : []);
            })
            .catch(() => {
                if (active) setCashAccounts([]);
            });
        return () => {
            active = false;
        };
    }, [financePermissions.canView, canUpdate]);

    useEffect(() => {
        setCreditSummaryState(createEmptyScopedCreditSummary(customerId, orderCode));
        activeCreditScopeRef.current = customerId && orderCode && financePermissions.canView
            ? { customerId, orderCode }
            : undefined;
        void fetchCreditSummary();
        return () => {
            activeCreditScopeRef.current = undefined;
            creditSummaryRequestRef.current += 1;
        };
    }, [fetchCreditSummary, customerId, orderCode, financePermissions.canView]);

    useEffect(() => {
        activeAttachmentOrderRef.current = orderCode;
        attachmentSessionRef.current += 1;
        attachmentTxSeqRef.current.clear();
        return () => {
            activeAttachmentOrderRef.current = undefined;
            attachmentSessionRef.current += 1;
            attachmentTxSeqRef.current.clear();
        };
    }, [orderCode]);

    useEffect(() => {
        setPaymentSummary(null);
        setPendingRefund(null);
        activePaymentSummaryCodeRef.current = orderCode;
        void fetchPaymentSummary();
        return () => {
            activePaymentSummaryCodeRef.current = undefined;
            paymentSummaryRequestRef.current += 1;
        };
    }, [fetchPaymentSummary, orderCode]);

    const grossPaidAmount = financePermissions.canView
        ? summarizeOrderPaymentHistory(history.filter(item => item.type === 'INCOME'))
        : Math.round(Number(order?.gross_paid_amount ?? paidAmount) || 0);

    const refundedTxTotal = useMemo(() => {
        return Math.round(refundHistory.reduce((sum, item) => sum + (item.status === 'COMPLETED' ? (Number(item.allocated_amount ?? item.amount) || 0) : 0), 0));
    }, [refundHistory]);

    const returnedOrderAmount = Math.round(Number(paymentSummary?.returned_amount ?? order?.returned_amount ?? 0));
    const creditedOrderAmount = Math.round(Number(paymentSummary?.credited_amount ?? order?.credited_amount ?? 0));
    const returnRefundAmount = Math.max(refundedTxTotal, Math.round(Number(paymentSummary?.refunded_amount ?? order?.refunded_amount ?? 0)));
    const directRefundAmount = Math.round(history.reduce((sum, item) => sum + (
        item.status === 'COMPLETED' && isOrderRefundItem(item) ? Number(item.allocated_amount ?? item.amount) || 0 : 0
    ), 0));
    const totalRefundedAndCredited = directRefundAmount + returnRefundAmount + creditedOrderAmount;

    const paymentDisplay = useMemo(() => summarizeOrderPayments({
        orderStatus,
        totalAmount,
        paymentSummary,
        history,
        historyLoaded,
        financeCanView: financePermissions.canView || sales.canView,
        returnedOrderAmount,
        returnRefundAmount,
        creditedOrderAmount,
    }), [orderStatus, totalAmount, paymentSummary, history, historyLoaded, financePermissions.canView, sales.canView, returnedOrderAmount, returnRefundAmount, creditedOrderAmount]);

    const realTimePaidAmount = paymentDisplay.paidCompletedAmount ?? 0;
    const remainingAmount = paymentDisplay.remainingAmount ?? 0;

    const paymentPreview = useMemo(() => computePaymentTransactionPreview({
        paidCompletedAmount: paymentDisplay.paidCompletedAmount,
        remainingAmount: paymentDisplay.remainingAmount,
        txAmount: amount,
    }), [paymentDisplay.paidCompletedAmount, paymentDisplay.remainingAmount, amount]);

    const isMultiOrderEdit = isMultiOrderReceipt(editingPayment);
    const editingApprovalAccountState = useMemo(
        () => (editingPayment ? resolveApprovalAccountState(editingPayment, cashAccounts) : null),
        [editingPayment, cashAccounts],
    );
    const modalAccounts = editingApprovalAccountState?.requiresBankAccount
        ? editingApprovalAccountState.accounts
        : cashAccounts;
    const modalAutoSelectDefault = !(editingApprovalAccountState?.requiresBankAccount);
    const missingBankAccount = isMissingRequiredBankAccount(editingApprovalAccountState);
    type PendingRefundState = {
        baseRequestId: string;
        excess: number;
        cashAccountId: number;
        date: string;
    };
    const [pendingRefund, setPendingRefund] = useState<PendingRefundState | null>(null);

    const closePaymentModal = async () => {
        if (paymentAction || paymentSubmitLockRef.current) return;
        const hadPendingRefund = Boolean(pendingRefund);
        setPendingRefund(null);
        setIsModalOpen(false);
        setEditingPayment(null);
        if (hadPendingRefund) {
            if (!editingPayment) {
                setPaymentRequestId(createPaymentRequestId(`so-pay-${orderId}`));
            }
            message.warning('Khoản hoàn tiền chưa ghi. Vào Tài chính để lập phiếu chi hoàn tiền.');
            await fetchHistory();
            await fetchPaymentSummary();
            await fetchCreditSummary();
            onSuccess();
        }
    };

    const handlePayment = async (targetStatus: 'DRAFT' | 'COMPLETED') => {
        if (!(editingPayment ? canEdit : canCreate) || paymentAction || paymentSubmitLockRef.current) return;
        if (pendingRefund && targetStatus !== 'COMPLETED') return;

        if (!pendingRefund) {
            if (!isMultiOrderEdit && amount <= 0) return message.warning('Nhập số tiền hợp lệ');
            if (targetStatus === 'COMPLETED' && missingBankAccount) {
                return message.warning(MISSING_BANK_ACCOUNT_MESSAGE);
            }
            if (targetStatus === 'COMPLETED' && !cashAccountId) return message.warning('Vui lòng chọn quỹ / tài khoản nhận tiền');
        }

        const overpayment = amount - remainingAmount;
        const isOverpaying = overpayment > 0;
        if (!pendingRefund && isOverpaying && targetStatus === 'COMPLETED' && overpaymentAction === 'CREDIT' && !customerId) {
            return message.warning('Đơn chưa gắn khách hàng nên không tạo được Credit. Chọn "Hoàn tiền mặt" hoặc gắn khách hàng cho đơn.');
        }

        if (!pendingRefund && isOverpaying && targetStatus === 'COMPLETED' && !canCreateCredit) {
            return message.warning('Số tiền vượt phần còn phải thu. Cần quyền tạo phiếu Tài chính để tạo Credit hoặc hoàn tiền dư.');
        }

        const dateStr = date ? date.format('YYYY-MM-DD') : vnCalendarDay().format('YYYY-MM-DD');
        const prefix = type === 'DEPOSIT' ? '[ĐẶT CỌC]' : type === 'FINAL' ? '[TẤT TOÁN]' : '[THANH TOÁN]';
        const finalNote = targetStatus === 'COMPLETED' && canUpdate
            ? buildOverpaymentNote(`${prefix} ${note}`, overpayment, overpaymentAction)
            : `${prefix} ${note}`;

        // Phần khách trả dư khi hoàn tiền: tạo phiếu chi hoàn. Mã cố định theo lần thu nên gửi lại không tạo đôi.
        const recordRefundStep = async (refundState: PendingRefundState) => {
            setPendingRefund(refundState);
            await api.post(`/finance/transactions`, {
                type: 'EXPENSE',
                amount: refundState.excess,
                reference_code: orderCode,
                reference_type: 'SALES_REFUND',
                client_request_id: `${refundState.baseRequestId.slice(-57)}-refund`,
                description: `[HOÀN TIỀN] Số dư từ đơn ${orderCode} - Khách hàng: ${customerName}`,
                partner_name: customerName,
                date: refundState.date,
                cash_account_id: refundState.cashAccountId,
            });
            message.success(`Đã ghi nhận hoàn tiền ${formatCurrencyVND(refundState.excess)}!`);
            setPendingRefund(null);
        };

        if (!start(paymentKey, targetStatus)) return;
        paymentSubmitLockRef.current = true;
        const requestId = editingPayment ? '' : resolveStableRequestId(paymentRequestId, `so-pay-${orderId}`);
        if (!editingPayment && !pendingRefund && requestId !== paymentRequestId) {
            setPaymentRequestId(requestId);
        }
        try {
            if (pendingRefund) {
                await recordRefundStep(pendingRefund);
                if (!editingPayment) {
                    setPaymentRequestId(createPaymentRequestId(`so-pay-${orderId}`));
                }
            } else if (editingPayment) {
                const draftChanges = buildSalesPaymentDraftChanges({
                    editingPayment,
                    amount,
                    date: dateStr,
                    description: finalNote,
                    attachments,
                    canUpdate,
                    cashAccountId,
                });
                if (targetStatus === 'COMPLETED') {
                    if (isOverpaying && overpaymentAction === 'CREDIT') {
                        await api.put(`/finance/transactions/${editingPayment.id}/approve`, {
                            draftChanges,
                            overpayment_to_credit: true,
                        });
                    } else {
                        await api.put(`/finance/transactions/${editingPayment.id}/approve`, {
                            draftChanges,
                            ...(isOverpaying ? { allow_overpayment: true } : {}),
                        });
                        if (isOverpaying && overpaymentAction === 'REFUND') {
                            await recordRefundStep({
                                baseRequestId: `so-approve-${editingPayment.id}`,
                                excess: overpayment,
                                cashAccountId: cashAccountId!,
                                date: dateStr,
                            });
                        }
                    }
                } else {
                    await api.put(`/finance/transactions/${editingPayment.id}`, {
                        ...draftChanges,
                        ...(isOverpaying && canUpdate ? { allow_overpayment: true } : {}),
                    });
                }
                message.success(targetStatus === 'DRAFT' ? 'Đã gửi lại cho kế toán xác nhận' : 'Đã xác nhận đã thu tiền thành công!');
            } else {
                const isSingleStepCredit = isOverpaying && targetStatus === 'COMPLETED' && overpaymentAction === 'CREDIT';
                // 1. Tạo thanh toán mới
                await api.post(`/finance/payment`, {
                    type: 'INCOME',
                    amount,
                    refCode: orderCode,
                    note: finalNote,
                    customerName: customerName,
                    date: dateStr,
                    attachments: attachments,
                    status: targetStatus,
                    cash_account_id: cashAccountId,
                    client_request_id: requestId,
                    ...(isSingleStepCredit
                        ? { overpayment_to_credit: true }
                        : isOverpaying
                            ? { allow_overpayment: true }
                            : {}),
                });

                if (isOverpaying && targetStatus === 'COMPLETED' && overpaymentAction === 'REFUND') {
                    await recordRefundStep({
                        baseRequestId: requestId,
                        excess: overpayment,
                        cashAccountId: cashAccountId!,
                        date: dateStr,
                    });
                }

                message.success(targetStatus === 'DRAFT' ? 'Đã gửi kế toán xác nhận' : 'Đã xác nhận đã thu tiền!');
                setPaymentRequestId(createPaymentRequestId(`so-pay-${orderId}`));
            }

            setIsModalOpen(false);
            setEditingPayment(null);
            setAmount(0);
            setNote('');
            setDate(vnCalendarDay());
            setAttachments([]);

            await fetchHistory(); // Load lại history -> Tự động update realTimePaidAmount
            await fetchPaymentSummary();
            await fetchCreditSummary();
            onSuccess(); // Báo cho parent reload nếu cần
        } catch (e: any) {
            message.error(sanitizePermissionMessage(e?.response?.data?.message, 'Lỗi lưu thanh toán'));
        } finally {
            paymentSubmitLockRef.current = false;
            finish(paymentKey);
        }
    };

    const openCreditOffsetModal = () => {
        const maxAllow = Math.max(0, Math.min(creditSummary.credit_balance, remainingAmount));
        setCreditAmount(maxAllow);
        setCreditDate(vnCalendarDay());
        setCreditNote('');
        setCreditRequestKey(`offset-${orderId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
        setIsCreditModalOpen(true);
    };

    const autoOpenCreditConsumedRef = useRef(false);
    useEffect(() => {
        if (!autoOpenCreditOffset) {
            autoOpenCreditConsumedRef.current = false;
            return;
        }
        if (autoOpenCreditConsumedRef.current) return;
        if (!canCreateCredit || isCancelled || !customerId) return;
        if (creditSummary.credit_balance > 0 && remainingAmount > 0) {
            autoOpenCreditConsumedRef.current = true;
            openCreditOffsetModal();
            onAutoOpenCreditOffsetHandled?.();
        }
    }, [autoOpenCreditOffset, canCreateCredit, isCancelled, customerId, creditSummary.credit_balance, remainingAmount]);

    const handleApplyCreditOffset = async () => {
        if (!canCreateCredit) return;
        if (!creditAmount || creditAmount <= 0) return message.warning('Nhập số tiền cấn trừ hợp lệ');
        setSubmittingCredit(true);
        try {
            await api.post('/finance/credit-offsets', {
                orderId,
                orderCode,
                customerId,
                amount: Number(creditAmount),
                date: creditDate ? creditDate.format('YYYY-MM-DD') : vnCalendarDay().format('YYYY-MM-DD'),
                note: creditNote,
                idempotencyKey: creditRequestKey,
            });
            message.success(`Đã cấn trừ ${formatCurrencyVND(Number(creditAmount))} từ số dư Credit khách hàng!`);
            setIsCreditModalOpen(false);
            await fetchHistory();
            await fetchPaymentSummary();
            await fetchCreditSummary();
            onSuccess();
        } catch (e: any) {
            message.error(sanitizePermissionMessage(e?.response?.data?.message, 'Không thể thực hiện cấn trừ Credit'));
        } finally {
            setSubmittingCredit(false);
        }
    };

    const openReverseModal = (tx: any) => {
        setReversingTx(tx);
        setReverseDate(vnCalendarDay());
        setReverseReason('');
        setReverseRequestKey(`reverse-${tx.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    };

    const handleReverseCreditOffset = async () => {
        if (!canUpdate || !reversingTx) return;
        if (!reverseReason.trim()) return message.warning('Vui lòng nhập lý do đảo bút toán cấn trừ');
        setSubmittingReverse(true);
        try {
            await api.post(`/finance/credit-offsets/by-transaction/${reversingTx.id}/reverse`, {
                date: reverseDate ? reverseDate.format('YYYY-MM-DD') : vnCalendarDay().format('YYYY-MM-DD'),
                reason: reverseReason.trim(),
                idempotencyKey: reverseRequestKey,
            });
            message.success('Đã lập bút toán bù đảo cấn trừ Credit thành công!');
            setReversingTx(null);
            await fetchHistory();
            await fetchPaymentSummary();
            await fetchCreditSummary();
            onSuccess();
        } catch (e: any) {
            message.error(sanitizePermissionMessage(e?.response?.data?.message, 'Không thể đảo bút toán cấn trừ Credit'));
        } finally {
            setSubmittingReverse(false);
        }
    };


    const deleteNote = (item: any) => isPosTransferReceipt(item)
        ? 'Đây là khoản chuyển khoản tại quầy. Nếu chỉ sai thông tin, hãy sửa rồi gửi lại; xóa thì khoản này không còn tính vào doanh thu ca.'
        : undefined;

    const handleDeleteDraft = async (id: number) => {
        if (!canDelete || !start(id, 'delete')) return;
        try {
            await api.delete(`/finance/transactions/${id}`);
            message.success('Đã xóa đợt thanh toán nháp thành công!');
            if (editingPayment?.id === id) {
                setIsModalOpen(false);
                setEditingPayment(null);
            }
            await fetchHistory();
            await fetchPaymentSummary();
            onSuccess();
        } catch (e: any) {
            message.error(sanitizePermissionMessage(e?.response?.data?.message, 'Lỗi khi xóa đợt thanh toán'));
        } finally {
            finish(id);
        }
    };

    const handleOpenEdit = (item: any) => {
        setPendingRefund(null);
        setEditingPayment(item);
        setAmount(Number(item.allocated_amount ?? item.amount) || 0);
        setDate(item.date ? dayjs(item.date) : (item.created_at ? vnCalendarDay(item.created_at) : vnCalendarDay()));
        setAttachments(item.attachments || []);

        const desc = item.description || '';
        let parsedType = 'DEPOSIT';
        let parsedNote = desc;
        const match = desc.match(/^\[(.*?)\]/);
        if (match) {
            if (match[1].includes('ĐẶT CỌC')) parsedType = 'DEPOSIT';
            else if (match[1].includes('TẤT TOÁN')) parsedType = 'FINAL';
            else if (match[1].includes('THANH TOÁN')) parsedType = 'PAYMENT';
            parsedNote = desc.replace(match[0], '').trim();
        }
        const parsed = parseOverpaymentNote(parsedNote);
        setOverpaymentAction(parsed.action);
        setType(parsedType);
        setNote(parsed.note);
        const approvalState = resolveApprovalAccountState(item, cashAccounts);
        if (approvalState.requiresBankAccount) {
            setCashAccountId(approvalState.initialAccountId);
        } else {
            const isUnclassified = !item.cash_account_id || item.cash_account?.type === 'UNCLASSIFIED' || item.cash_account?.is_system;
            setCashAccountId(isUnclassified ? pickDefaultCashAccountId(cashAccounts) : item.cash_account_id);
        }
        setIsModalOpen(true);
    };

    const openModal = () => {
        setPendingRefund(null);
        setEditingPayment(null);
        setOverpaymentAction('CREDIT');
        // Gợi ý số tiền còn lại khi mở modal
        const remain = remainingAmount;
        setAmount(remain > 0 ? remain : 0);
        setNote('');
        setType('DEPOSIT');
        setDate(vnCalendarDay());
        setAttachments([]);
        setCashAccountId(pickDefaultCashAccountId(cashAccounts));
        setPaymentRequestId(createPaymentRequestId(`so-pay-${orderId}`));
        setIsModalOpen(true);
    };

    const handleUpdateAttachments = async (transactionId: number, newAttachments: string[]) => {
        if (!canEdit || !orderCode) return;
        const targetOrderCode = orderCode;
        const sessionId = attachmentSessionRef.current;
        const txSeq = (attachmentTxSeqRef.current.get(transactionId) ?? 0) + 1;
        attachmentTxSeqRef.current.set(transactionId, txSeq);
        const currentItem = history.find(item => item.id === transactionId);
        const previousAttachments = Array.isArray(currentItem?.attachments)
            ? [...currentItem.attachments]
            : currentItem?.attachments;

        // 1. Optimistic Update (only targeted transaction)
        setHistory(prev => prev.map(item =>
            item.id === transactionId ? { ...item, attachments: newAttachments } : item
        ));

        try {
            // 2. Call API
            await api.put(`/finance/transactions/${transactionId}`, {
                attachments: newAttachments
            });
            if (isActiveAttachmentRequest({
                orderCode: targetOrderCode,
                sessionId,
                txSeq,
                transactionId,
                activeOrderRef: activeAttachmentOrderRef,
                sessionRef: attachmentSessionRef,
                txSeqMapRef: attachmentTxSeqRef,
            })) {
                message.success('Đã cập nhật chứng từ');
            }
        } catch (e) {
            console.error(e);
            message.error('Lỗi lưu chứng từ');
            // Revert only this transaction if still on the same order session & latest edit
            if (isActiveAttachmentRequest({
                orderCode: targetOrderCode,
                sessionId,
                txSeq,
                transactionId,
                activeOrderRef: activeAttachmentOrderRef,
                sessionRef: attachmentSessionRef,
                txSeqMapRef: attachmentTxSeqRef,
            })) {
                setHistory(prev => revertTransactionAttachments(prev, transactionId, previousAttachments));
            }
        }
    };



    const showQR = async (item: any) => {
        let config = companyConfig;
        if (!config) {
            config = await fetchCompanyConfig();
        }

        const bankInfo = getCompanyBankInfo(config);
        if (!bankInfo.hasBankInfo || !bankInfo.bankAccount) {
            return message.warning(bankInfo.reminderMessage + ' (Cài đặt > Doanh nghiệp & Ngân hàng).');
        }

        setQrModalData({
            amount: item.amount,
            bankCode: bankInfo.bankCode || '',
            bankName: bankInfo.bankName || '',
            bankAccount: bankInfo.bankAccount,
            bankHolder: bankInfo.bankHolder || '',
            description: orderCode
        });
    };

    const handlePrintDNTT = async (item: any, printMode: 'pdf' | 'print') => {
        let config = companyConfig;
        if (!config) {
            config = await fetchCompanyConfig();
        }
        handlePrintPaymentRequest({
            order,
            orderCode,
            customerName,
            requesterName: order?.assigned_to?.full_name || order?.assigned_to?.name || order?.created_by?.full_name || order?.created_by?.name,
            paymentAmount: Number(item?.amount) || 0,
            paymentDate: item?.date || item?.created_at || new Date(),
            paymentNote: item?.description || item?.note || '',
            companyConfig: config,
            mode: printMode
        });
    };

    const handlePrintFromModal = (printMode: 'pdf' | 'print') => {
        if (!amount || amount <= 0) {
            message.warning('Vui lòng nhập số tiền lớn hơn 0 để in Đề nghị thanh toán');
            return;
        }
        const prefix = type === 'DEPOSIT' ? '[ĐẶT CỌC]' : type === 'FINAL' ? '[TẤT TOÁN]' : '[THANH TOÁN]';
        const finalNote = `${prefix} ${note}`.trim();
        handlePrintDNTT({
            amount,
            date: date ? date.toDate() : new Date(),
            description: finalNote
        }, printMode);
    };

    if (payments.failed) {
        return <Alert type="error" showIcon message="Không tải được lịch sử thanh toán."
            action={<Button onClick={() => void fetchHistory()}>Thử lại</Button>} />;
    }
    if (!historyLoaded) return <Spin />;

    return (
        <div>
            {/* STATS - HORIZONTAL SCROLL ON MOBILE */}
            <div style={{ overflowX: isMobile ? 'auto' : 'visible' }}>
                <Row gutter={[isMobile ? 8 : 16, 8]} wrap={!isMobile} style={{ flexWrap: isMobile ? 'nowrap' : 'wrap', minWidth: isMobile ? 520 : 'auto' }}>
                    <Col flex={isMobile ? '130px' : 1}>
                        <Statistic
                            title={<span style={{ fontSize: isMobile ? 11 : 13 }}>Tổng đơn</span>}
                            value={paymentDisplay.totalOrderAmount !== null ? formatCurrencyVND(paymentDisplay.totalOrderAmount) : '—'}
                            valueStyle={{ fontSize: isMobile ? 15 : 20, fontVariantNumeric: 'tabular-nums' }}
                        />
                    </Col>
                    <Col flex={isMobile ? '130px' : 1}>
                        <Statistic
                            title={<span style={{ fontSize: isMobile ? 11 : 13 }}>Đã thu (đã ghi sổ)</span>}
                            value={paymentDisplay.paidCompletedAmount !== null ? formatCurrencyVND(paymentDisplay.paidCompletedAmount) : '—'}
                            valueStyle={{
                                color: paymentDisplay.paidCompletedAmount !== null ? 'green' : '#8c8c8c',
                                fontSize: isMobile ? 15 : 20,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        />
                    </Col>
                    <Col flex={isMobile ? '130px' : 1}>
                        <Statistic
                            title={
                                <span style={{ fontSize: isMobile ? 11 : 13 }}>
                                    Đang chờ xác nhận
                                    {paymentDisplay.draftCount > 0 ? ` (${paymentDisplay.draftCount})` : ''}
                                </span>
                            }
                            value={paymentDisplay.draftPendingAmount !== null ? formatCurrencyVND(paymentDisplay.draftPendingAmount) : '—'}
                            valueStyle={{
                                color: paymentDisplay.draftPendingAmount && paymentDisplay.draftPendingAmount > 0 ? '#d48806' : '#8c8c8c',
                                fontSize: isMobile ? 15 : 20,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        />
                    </Col>
                    <Col flex={isMobile ? '130px' : 1}>
                        <Statistic
                            title={<span style={{ fontSize: isMobile ? 11 : 13 }}>Còn phải thu</span>}
                            value={paymentDisplay.remainingAmount !== null ? formatCurrencyVND(paymentDisplay.remainingAmount) : '—'}
                            valueStyle={{
                                color: paymentDisplay.remainingAmount === null ? '#8c8c8c' : paymentDisplay.remainingAmount > 0 ? '#cf1322' : '#595959',
                                fontSize: isMobile ? 15 : 20,
                                fontVariantNumeric: 'tabular-nums',
                            }}
                        />
                        {paymentDisplay.remainingHint && (
                            <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>
                                {paymentDisplay.remainingHint}
                            </div>
                        )}
                    </Col>
                </Row>
                {(returnedOrderAmount > 0 || totalRefundedAndCredited > 0) && (
                    <div style={{ marginTop: 8, padding: '6px 12px', background: '#fff7e6', border: '1px solid #ffd591', borderRadius: 6, fontSize: 12, color: '#d46b08' }}>
                        <span>Giá trị hàng trả: <b>{formatCurrencyVND(returnedOrderAmount)}</b></span>
                        {' | '}
                        <span>Đã hoàn tiền/ghi có: <b>{formatCurrencyVND(totalRefundedAndCredited)}</b></span>
                        {' | '}
                        <span>Đã thu gộp: <b>{formatCurrencyVND(grossPaidAmount)}</b></span>
                    </div>
                )}
            </div>

            <Divider />

            {customerId && (creditSummary.credit_balance > 0 || creditSummary.order_offsets.length > 0) && (
                <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message={
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                            <span>
                                Số dư Credit của khách hàng: <b>{formatCurrencyVND(creditSummary.credit_balance)}</b>
                                <span style={{ color: '#666', fontSize: 12, marginLeft: 8 }}>
                                    (Cấn trừ chỉ giảm công nợ đơn hàng, không ghi vào Sổ quỹ)
                                </span>
                            </span>
                            {canCreateCredit && !isCancelled && remainingAmount > 0 && creditSummary.credit_balance > 0 && (
                                <Button
                                    size="small"
                                    type="primary"
                                    icon={<SwapOutlined />}
                                    onClick={openCreditOffsetModal}
                                >
                                    Cấn trừ Credit vào đơn này
                                </Button>
                            )}
                        </div>
                    }
                />
            )}

            {financeLocked && (
                <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Gói hiện tại chưa gồm phân hệ Tài chính nên chưa ghi nhận thanh toán tại đây." />
            )}
            <ExternalOrderVouchers rows={payments.externalVouchers} />
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                <b>Lịch sử thanh toán & cấn trừ công nợ:</b>
                <Space>
                    {canCreateCredit && !isCancelled && customerId && remainingAmount > 0 && creditSummary.credit_balance > 0 && (
                        <Button
                            icon={<SwapOutlined />}
                            onClick={openCreditOffsetModal}
                            size={isMobile ? 'small' : 'middle'}
                        >
                            Cấn trừ Credit
                        </Button>
                    )}
                    {canCreate && <Button
                        type="primary"
                        icon={<DollarOutlined />}
                        onClick={openModal}
                        size={isMobile ? 'small' : 'middle'}
                    >
                        Tạo thanh toán
                    </Button>}
                </Space>
            </div>

            <Table
                dataSource={history}
                rowKey="id"
                pagination={false}
                size="small"
                bordered
                columns={[
                    { title: 'Ngày tạo', dataIndex: 'created_at', render: (t: any) => t ? formatVnDateTime(t) : '-', width: 145 },
                    { title: 'Ngày TT', dataIndex: 'date', render: (t: any) => t ? formatInvoiceDate(t) : '-', width: 105 },
                    { 
                        title: 'Số tiền', 
                        dataIndex: 'amount', 
                        align: 'right' as const, 
                        render: (v: any, r: any) => {
                            const isRefund = isOrderRefundItem(r);
                            const displayAmt = Number(r.allocated_amount ?? v ?? 0);
                            const isSplit = r.allocated_amount != null && Number(r.allocated_amount) !== Number(v);
                            const isNegative = isRefund || displayAmt < 0;
                            return (
                                <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    <b style={{ color: isNegative ? '#cf1322' : r.status === 'COMPLETED' ? 'green' : '#d48806' }}>
                                        {isRefund && displayAmt > 0 ? `-${formatCurrencyVND(displayAmt)}` : formatCurrencyVND(displayAmt)}
                                    </b>
                                    {isSplit && (
                                        <div style={{ fontSize: 11, color: '#888' }}>
                                            (Tổng phiếu: {formatCurrencyVND(Number(v))})
                                        </div>
                                    )}
                                </div>
                            );
                        },
                        width: 135
                    },
                    { title: 'Nội dung', dataIndex: 'description' },
                    {
                        title: 'Quỹ / Tài khoản',
                        dataIndex: 'cash_account',
                        width: 165,
                        render: (acc: any, r: any) => {
                            if (!isCashFlowReferenceType(r.reference_type)) {
                                return <Tag color="default">Không dùng tiền (Công nợ)</Tag>;
                            }
                            return !acc || acc.type === 'UNCLASSIFIED' || acc.is_system
                                ? <Tag color="orange">Chưa phân loại</Tag>
                                : <Tag color={acc.type === 'BANK' ? 'blue' : 'green'}>{acc.name}</Tag>;
                        }
                    },
                    {
                        title: 'Trạng thái & In ĐNTT',
                        dataIndex: 'status',
                        width: 250,
                        render: (status: string, r: any) => {
                            const refType = String(r.reference_type || '').toUpperCase();
                            const isCreditOffset = refType === 'CUSTOMER_CREDIT_OFFSET';
                            const isCreditReversal = refType === 'CUSTOMER_CREDIT_OFFSET_REVERSAL';
                            const offsetEntry = isCreditOffset
                                ? creditSummary.order_offsets.find((o: any) => Number(o.transaction_id) === Number(r.id))
                                : null;
                            const isAlreadyReversed = Boolean(offsetEntry?.is_reversed);
                            return (
                            <Space direction="vertical" size="small" style={{ width: '100%' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                                    {isCreditOffset ? (
                                        <Tag color={isAlreadyReversed ? 'default' : 'purple'}>
                                            {isAlreadyReversed ? 'Cấn trừ Credit (Đã đảo)' : 'Cấn trừ Credit'}
                                        </Tag>
                                    ) : isCreditReversal ? (
                                        <Tag color="volcano">Đảo bù Credit</Tag>
                                    ) : isOrderRefundItem(r) ? (
                                        <Tag color="red">Hoàn tiền</Tag>
                                    ) : status === 'DRAFT' ? (
                                        <Tag color="warning">{isSalesDraft(r) ? (r.payment_return_reason ? 'Đã trả lại: ' + r.payment_return_reason : 'Chờ kế toán xác nhận') : 'Nháp — chưa ghi sổ'}</Tag>
                                    ) : (
                                        <Tag color="success">Đã ghi sổ</Tag>
                                    )}
                                    <Dropdown
                                        menu={{
                                            items: [
                                                {
                                                    key: 'dntt_pdf',
                                                    label: 'Mẫu 1: DNTT PDF (Có mộc & Chữ ký GĐ)',
                                                    icon: <FilePdfOutlined style={{ color: '#cf1322' }} />,
                                                    onClick: () => handlePrintDNTT(r, 'pdf')
                                                },
                                                {
                                                    key: 'dntt_print',
                                                    label: 'Mẫu 2: In DNTT (Ký sống, không mộc)',
                                                    icon: <PrinterOutlined style={{ color: '#272F72' }} />,
                                                    onClick: () => handlePrintDNTT(r, 'print')
                                                }
                                            ]
                                        }}
                                        placement="bottomRight"
                                    >
                                        <Button size="small" icon={<PrinterOutlined style={{ color: '#272F72' }} />}>
                                            In ĐNTT
                                        </Button>
                                    </Dropdown>
                                </div>
                                <Space size={4} wrap>
                                    {isCreditOffset && !isAlreadyReversed && canUpdate && !isCancelled && (
                                        <Button
                                            size="small"
                                            danger
                                            icon={<RollbackOutlined />}
                                            onClick={() => openReverseModal(r)}
                                        >
                                            Đảo bù
                                        </Button>
                                    )}
                                    {status === 'DRAFT' && (
                                        <>
                                            <Tooltip title="Xem QR VietQR">
                                                <Button size="small" icon={<QrcodeOutlined />} onClick={() => showQR(r)} />
                                            </Tooltip>
                                            {canEdit && isSalesDraft(r) && <Tooltip title="Sửa và gửi lại">
                                                <Button size="small" icon={<EditOutlined />} disabled={pending.has(r.id)} onClick={() => handleOpenEdit(r)} />
                                            </Tooltip>}
                                            {canUpdate && isPendingReceipt(r) && <ReceiptActions row={r} accounts={cashAccounts}
                                                onSuccess={() => { void fetchHistory(); void fetchPaymentSummary(); void fetchCreditSummary(); onSuccess(); }} />}
                                            {canDelete && isSalesDraft(r) && <Tooltip title="Xóa nháp">
                                                <Popconfirm
                                                    title={`Xóa phiếu thu nháp ${paymentVoucherNumber(r.id, 'INCOME')} với số tiền ${formatCurrencyVND(Number(r.amount))}?`}
                                                    description={deleteNote(r)}
                                                    disabled={pending.has(r.id)}
                                                    onConfirm={() => handleDeleteDraft(r.id)}
                                                    okText="Xóa"
                                                    cancelText="Hủy"
                                                    okButtonProps={{ danger: true }}
                                                >
                                                    <Button size="small" danger icon={<DeleteOutlined />} loading={pending.get(r.id) === 'delete'} disabled={pending.has(r.id)} />
                                                </Popconfirm>
                                            </Tooltip>}
                                        </>
                                    )}
                                    <Tooltip title="Mẫu 1: DNTT PDF (Có mộc & Chữ ký GĐ)">
                                        <Button
                                            size="small"
                                            icon={<FilePdfOutlined style={{ color: '#cf1322' }} />}
                                            onClick={() => handlePrintDNTT(r, 'pdf')}
                                            style={{ color: '#cf1322', borderColor: '#ffa39e' }}
                                        >
                                            DNTT PDF
                                        </Button>
                                    </Tooltip>
                                </Space>
                            </Space>
                            );
                        }
                    },
                    {
                        title: 'Chứng từ', render: (r: any) => {
                            const canEditAttachments = canEdit && isPendingReceipt(r);
                            return (
                                <AttachmentUpload module="SALES"
                                    value={r.attachments || []}
                                    allowDelete={canEditAttachments}
                                    allowUpload={canEditAttachments}
                                    maxFiles={5}
                                    onChange={(newFiles) => handleUpdateAttachments(r.id, newFiles)}
                                />
                            );
                        }
                    }
                ]}
            />

            <Modal 
                title={editingPayment ? `Chỉnh Sửa Đợt Thanh Toán Nháp (#${editingPayment.id})` : "Thêm Đợt Thanh Toán"} 
                open={isModalOpen && (editingPayment ? canEdit : canCreate)}
                onCancel={closePaymentModal}
                footer={[
                    canDelete && editingPayment && !pendingRefund && (
                        <Popconfirm
                            key="delete"
                            title={`Xóa phiếu thu nháp ${paymentVoucherNumber(editingPayment.id, 'INCOME')} với số tiền ${formatCurrencyVND(Number(editingPayment.amount))}?`}
                            description={deleteNote(editingPayment)}
                            disabled={!!paymentAction || paymentSubmitLockRef.current}
                            onConfirm={() => handleDeleteDraft(editingPayment.id)}
                            okText="Xóa"
                            cancelText="Hủy"
                            okButtonProps={{ danger: true }}
                        >
                            <Button danger type="text" icon={<DeleteOutlined />} loading={paymentAction === 'delete'} disabled={!!paymentAction || paymentSubmitLockRef.current} style={{ float: 'left' }}>
                                Xóa Nháp
                            </Button>
                        </Popconfirm>
                    ),
                    <Dropdown
                        key="print_dntt"
                        menu={{
                            items: [
                                {
                                    key: 'pdf',
                                    label: 'Mẫu 1: DNTT PDF (Có mộc & Chữ ký GĐ)',
                                    icon: <FilePdfOutlined style={{ color: '#cf1322' }} />,
                                    onClick: () => handlePrintFromModal('pdf')
                                },
                                {
                                    key: 'print',
                                    label: 'Mẫu 2: In DNTT (Ký sống, không mộc)',
                                    icon: <PrinterOutlined style={{ color: '#272F72' }} />,
                                    onClick: () => handlePrintFromModal('print')
                                }
                            ]
                        }}
                    >
                        <Button icon={<PrinterOutlined style={{ color: '#272F72' }} />} style={{ float: 'left' }}>
                            In Mẫu ĐNTT
                        </Button>
                    </Dropdown>,
                    <Button key="cancel" disabled={!!paymentAction || paymentSubmitLockRef.current} onClick={closePaymentModal}>
                        Hủy
                    </Button>,
                    !pendingRefund && <Tooltip key="draft" title="Chưa ghi sổ hoặc trừ công nợ">
                        <Button type={canUpdate ? 'default' : 'primary'} loading={paymentAction === 'DRAFT'} disabled={!!paymentAction || paymentSubmitLockRef.current} onClick={() => handlePayment('DRAFT')}>
                            Gửi kế toán xác nhận
                        </Button>
                    </Tooltip>,
                    canUpdate && !editingPayment?.payment_return_reason && <Button key="submit" type="primary" icon={<CheckCircleOutlined />} loading={paymentAction === 'COMPLETED'} disabled={!!paymentAction || paymentSubmitLockRef.current || (!pendingRefund && missingBankAccount) || (!pendingRefund && !editingPayment && amount > remainingAmount && overpaymentAction === 'CREDIT' && !canCreateCredit)} onClick={() => handlePayment('COMPLETED')}>
                        {pendingRefund ? 'Ghi nhận hoàn tiền' : 'Đã nhận tiền, ghi nhận luôn'}
                    </Button>
                ]}
            >
                {pendingRefund && (
                    <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Khoản thu đã ghi nhận. Còn bước hoàn tiền ${formatCurrencyVND(pendingRefund.excess)} cho khách. Bấm lại để làm nốt.`}
                    />
                )}
                {editingPayment?.payment_return_reason && (
                    <Alert
                        type="warning"
                        showIcon
                        style={{ marginBottom: 12 }}
                        message={`Kế toán đã trả lại: ${editingPayment.payment_return_reason}`}
                    />
                )}
                <div style={{ marginBottom: 14, padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 6, fontSize: 13, fontVariantNumeric: 'tabular-nums' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                        <div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>Tổng đơn</div>
                            <b>{paymentDisplay.totalOrderAmount !== null ? formatCurrencyVND(paymentDisplay.totalOrderAmount) : '—'}</b>
                        </div>
                        <div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>Đã thu</div>
                            <b style={{ color: 'green' }}>{paymentDisplay.paidCompletedAmount !== null ? formatCurrencyVND(paymentDisplay.paidCompletedAmount) : '—'}</b>
                        </div>
                        <div>
                            <div style={{ fontSize: 11, color: '#64748b' }}>Còn lại</div>
                            <b style={{ color: remainingAmount > 0 ? '#cf1322' : '#595959' }}>{paymentDisplay.remainingAmount !== null ? formatCurrencyVND(paymentDisplay.remainingAmount) : '—'}</b>
                        </div>
                    </div>
                    <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px dashed #cbd5e1', fontSize: 12 }}>
                        {paymentPreview.afterPaid !== null && paymentPreview.afterRemaining !== null ? (
                            <span>
                                <b>Chênh lệch sau giao dịch (nếu xác nhận đã thu):</b> Sau khi ghi: đã thu{' '}
                                <b style={{ color: 'green' }}>{formatCurrencyVND(paymentPreview.afterPaid)}</b>, còn{' '}
                                <b style={{ color: paymentPreview.afterRemaining > 0 ? '#cf1322' : 'green' }}>
                                    {formatCurrencyVND(paymentPreview.afterRemaining)}
                                </b>
                                {paymentPreview.overpayment > 0 && (
                                    <span style={{ color: '#d46b08' }}> (vượt mức {formatCurrencyVND(paymentPreview.overpayment)})</span>
                                )}
                            </span>
                        ) : (
                            <span style={{ color: '#64748b' }}>Chưa đủ dữ liệu tổng đơn/đã thu để tính chênh lệch sau giao dịch.</span>
                        )}
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                    Gửi kế toán xác nhận chưa làm thay đổi số đã thu hoặc công nợ.
                        </div>
                    </div>
                </div>
                <Form layout="vertical">
                    <Form.Item label="Ngày thanh toán">
                        <DatePicker
                            showTime
                            format="DD/MM/YYYY HH:mm"
                            value={date}
                            onChange={(d) => setDate(d || vnCalendarDay())}
                            disabled={!!pendingRefund}
                            style={{ width: '100%' }}
                        />
                    </Form.Item>
                    <Form.Item label="Số tiền">
                        <InputNumber
                            style={{ width: '100%' }}
                            value={amount}
                            onChange={(v: any) => setAmount(v)}
                            formatter={v => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                            addonAfter="₫"
                            min={0}
                            disabled={isMultiOrderEdit || !!pendingRefund}
                        />
                        {isMultiOrderEdit && (
                            <div style={{ marginTop: 6, fontSize: 12, color: '#64748b' }}>
                                <div>Tổng phiếu: <b>{formatCurrencyVND(Number(editingPayment?.amount) || 0)}</b></div>
                                <div style={{ color: '#d46b08' }}>Phiếu thu nhiều đơn: muốn đổi số tiền, xoá phiếu này và tạo lại</div>
                            </div>
                        )}
                        {(pendingRefund || (amount > remainingAmount && remainingAmount >= 0)) && (
                            <div style={{ marginTop: 8, padding: 10, background: '#fff7e6', borderRadius: 6, border: '1px solid #ffd591' }}>
                                <div style={{ color: '#d46b08', marginBottom: canUpdate ? 8 : 0 }}>
                                    <b>
                                        <WarningOutlined />{' '}
                                        {canUpdate
                                            ? `Số tiền dư: ${formatCurrencyVND(pendingRefund ? pendingRefund.excess : amount - remainingAmount)}`
                                            : `Số tiền vượt ${formatCurrencyVND(amount - remainingAmount)}, Kế toán sẽ xử lý phần dư khi xác nhận`}
                                    </b>
                                </div>
                                {canUpdate && (
                                    <Radio.Group value={overpaymentAction} onChange={e => setOverpaymentAction(e.target.value)} size="small" disabled={!!pendingRefund}>
                                        <Radio value="CREDIT" disabled={!canCreateCredit || !!pendingRefund}>Tạo Credit (cấn trừ đơn khác)</Radio>
                                        <Radio value="REFUND" disabled={!!pendingRefund}>Hoàn tiền mặt</Radio>
                                    </Radio.Group>
                                )}
                            </div>
                        )}
                    </Form.Item>
                    {canUpdate && <Form.Item label="Quỹ / Tài khoản nhận (khi ghi nhận ngay)">
                        {missingBankAccount && (
                            <Alert
                                type="warning"
                                showIcon
                                style={{ marginBottom: 8 }}
                                message={MISSING_BANK_ACCOUNT_MESSAGE}
                            />
                        )}
                        <CashAccountSelect
                            accounts={modalAccounts}
                            value={cashAccountId}
                            onChange={setCashAccountId}
                            autoSelectDefault={modalAutoSelectDefault}
                            disabled={!!pendingRefund || missingBankAccount}
                        />
                    </Form.Item>}
                    <Form.Item label="Loại">
                        <Radio.Group value={type} onChange={e => setType(e.target.value)} buttonStyle="solid">
                            <Radio.Button value="DEPOSIT">Đặt Cọc</Radio.Button>
                            <Radio.Button value="PAYMENT">Thanh Toán</Radio.Button>
                            <Radio.Button value="FINAL">Tất Toán</Radio.Button>
                        </Radio.Group>
                        <div style={{ fontSize: 12, color: '#64748b', marginTop: 6 }}>
                            {type === 'DEPOSIT'
                                ? 'Khoản tiền khách ứng trước để xác nhận đơn hoặc giữ hàng.'
                                : type === 'FINAL'
                                    ? 'Khoản thu cuối cùng để tất toán phần công nợ còn lại của đơn.'
                                    : 'Thanh toán một phần theo tiến độ hoặc đợt giao hàng.'}
                        </div>
                    </Form.Item>
                    <Form.Item label="Ghi chú">
                        <Input.TextArea rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Nhập ghi chú..." />
                    </Form.Item>
                    <Form.Item label="Chứng từ kèm theo">
                        <AttachmentUpload module="SALES" value={attachments} onChange={setAttachments} />
                    </Form.Item>
                </Form>
            </Modal>

            {qrModalData && (() => {
                const roundedQrAmount = roundVietQRAmount(qrModalData.amount);
                const qrImageSrc = buildVietQRImageSrc(qrModalData.bankCode, qrModalData.bankAccount, { amount: roundedQrAmount, addInfo: qrModalData.description });
                return (
                <Modal
                    title="Mã VietQR — Yêu cầu chuyển khoản"
                    open={!!qrModalData}
                    onCancel={() => setQrModalData(null)}
                    footer={null}
                    width={420}
                    centered
                >
                    <div style={{ textAlign: 'center' }}>
                        <Alert
                            type="warning"
                            showIcon
                            style={{ marginBottom: 14, textAlign: 'left' }}
                            message="Mã QR chỉ để khách chuyển khoản — chưa ghi nhận tiền"
                        />
                        {qrImageSrc ? (
                            <img
                                src={qrImageSrc}
                                alt="VietQR"
                                style={{ width: '100%', maxWidth: 280, borderRadius: 8, marginBottom: 16, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}
                            />
                        ) : (
                            <Alert type="warning" showIcon style={{ marginBottom: 16, textAlign: 'left' }} message={VIETQR_UNSUPPORTED_NOTE} />
                        )}
                        <div style={{ fontSize: 13, textAlign: 'left', background: '#fafafa', padding: 14, borderRadius: 8, border: '1px solid #f0f0f0', lineHeight: 1.8 }}>
                            <div><b>Ngân hàng:</b> {qrModalData.bankName}{qrModalData.bankCode && <b> ({qrModalData.bankCode})</b>}</div>
                            <div><b>Số tài khoản:</b> <span style={{ color: '#272F72', fontWeight: 700, fontSize: 15 }}>{qrModalData.bankAccount}</span></div>
                            <div><b>Chủ tài khoản:</b> {qrModalData.bankHolder}</div>
                            <div><b>Số tiền:</b> <span style={{ color: '#cf1322', fontWeight: 700, fontSize: 15 }}>{formatCurrencyVND(roundedQrAmount)}</span></div>
                            <div><b>Nội dung CK:</b> <span style={{ fontWeight: 600, background: '#fff1f0', padding: '2px 6px', borderRadius: 4, color: '#cf1322' }}>{qrModalData.description}</span></div>
                        </div>
                    </div>
                </Modal>
                );
            })()}

            <Modal
                title={`Cấn trừ số dư Credit vào đơn ${orderCode}`}
                open={isCreditModalOpen}
                onCancel={() => setIsCreditModalOpen(false)}
                onOk={handleApplyCreditOffset}
                confirmLoading={submittingCredit}
                okText="Xác nhận cấn trừ"
            >
                <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Bút toán cấn trừ chỉ giảm công nợ khách hàng trên đơn hàng này, không phát sinh dòng tiền vào Sổ quỹ."
                />
                <Form layout="vertical">
                    <div style={{ marginBottom: 12, padding: 10, background: '#fafafa', borderRadius: 6, border: '1px solid #f0f0f0' }}>
                        <div><b>Khách hàng:</b> {customerName || '—'}</div>
                        <div><b>Số dư Credit khả dụng:</b> <span style={{ color: '#722ed1', fontWeight: 700 }}>{formatCurrencyVND(creditSummary.credit_balance)}</span></div>
                        <div><b>Công nợ còn lại của đơn:</b> <span style={{ color: '#cf1322', fontWeight: 700 }}>{formatCurrencyVND(remainingAmount)}</span></div>
                    </div>
                    <Form.Item label="Ngày cấn trừ" required>
                        <DatePicker
                            format="DD/MM/YYYY"
                            value={creditDate}
                            onChange={(d) => d && setCreditDate(d)}
                            style={{ width: '100%' }}
                            allowClear={false}
                        />
                    </Form.Item>
                    <Form.Item label="Số tiền cấn trừ" required>
                        <InputNumber
                            style={{ width: '100%' }}
                            min={1}
                            max={Math.max(1, Math.min(creditSummary.credit_balance, remainingAmount))}
                            value={creditAmount}
                            onChange={(v) => setCreditAmount(Number(v || 0))}
                            formatter={(v) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                            addonAfter="₫"
                        />
                    </Form.Item>
                    <Form.Item label="Ghi chú">
                        <Input.TextArea rows={2} value={creditNote} onChange={(e) => setCreditNote(e.target.value)} placeholder="VD: Cấn trừ tiền dư từ đơn trước..." />
                    </Form.Item>
                </Form>
            </Modal>

            <Modal
                title={`Đảo bù cấn trừ Credit (Đơn ${orderCode})`}
                open={!!reversingTx}
                onCancel={() => setReversingTx(null)}
                onOk={handleReverseCreditOffset}
                confirmLoading={submittingReverse}
                okText="Xác nhận đảo bù"
                okButtonProps={{ danger: true }}
            >
                <Alert
                    type="warning"
                    showIcon
                    style={{ marginBottom: 12 }}
                    message="Hệ thống sẽ lập bút toán bù không dùng tiền ở kỳ đang mở để hoàn trả lại số dư Credit cho khách hàng và khôi phục công nợ đơn hàng."
                />
                {reversingTx && (
                    <Form layout="vertical">
                        <div style={{ marginBottom: 12, padding: 10, background: '#fafafa', borderRadius: 6, border: '1px solid #f0f0f0' }}>
                            <div><b>Giao dịch gốc:</b> #{reversingTx.id} (Ngày {formatInvoiceDate(reversingTx.date)})</div>
                            <div><b>Số tiền đảo bù:</b> <span style={{ color: '#cf1322', fontWeight: 700 }}>{formatCurrencyVND(Number(reversingTx.amount || 0))}</span></div>
                        </div>
                        <Form.Item label="Ngày ghi nhận bút toán bù (phải thuộc kỳ mở)" required>
                            <DatePicker
                                format="DD/MM/YYYY"
                                value={reverseDate}
                                onChange={(d) => d && setReverseDate(d)}
                                style={{ width: '100%' }}
                                allowClear={false}
                            />
                        </Form.Item>
                        <Form.Item label="Lý do đảo bù" required>
                            <Input.TextArea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="Nhập rõ lý do đảo cấn trừ..." />
                        </Form.Item>
                    </Form>
                )}
            </Modal>
        </div>
    );
};
export default SalesPayments;
