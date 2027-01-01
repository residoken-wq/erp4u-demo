import ReceiptActions from '../components/finance/ReceiptActions';
import { isPendingReceipt, isSalesDraft } from '../utils/orderPayment';
import { exportFinanceReport } from '../utils/exportFinanceReport';
import { vnCalendarDay } from '../utils/dateUtils';
import EmptyOptionsHint, { type OptionsState } from '../components/common/EmptyOptionsHint';
import { resolveVoucherAttempt, type VoucherAttempt } from '../utils/paymentRequestId';
import { defaultExternalOrder, orderKind } from '../utils/orderVoucher';
import { salesOrderStatus } from '../utils/salesOrderStatus';
import usePendingActions from '../hooks/usePendingActions';
import { paymentVoucherNumber } from '../utils/paymentVoucherNumber';
import React, { useEffect, useState, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { selectFinanceTab } from '../utils/financeTab';
import useMobile from '../hooks/useMobile';
import usePermission from '../hooks/usePermission';
import { useFormOrders, useOrderSearch, useReferencedOrders } from '../hooks/useOrderSearch';
import { orderOptions, referenceCodes } from '../utils/orderLookup';
import { Alert,
    Card, Row, Col, Statistic, Table, Button, Tabs, Modal, Form,
    Input, Select, DatePicker, Tag, message, Popconfirm, Pagination,
    Radio, InputNumber, Space, Segmented, Divider, Tooltip, Typography, Descriptions, Badge, Collapse
} from 'antd';
import { Pie, Column } from '@ant-design/plots';
import {
    WalletOutlined, ArrowUpOutlined, ArrowDownOutlined,
    PlusOutlined, DeleteOutlined, BankOutlined,
    FileTextOutlined, PieChartOutlined, ReloadOutlined, EditOutlined, CloseOutlined, SearchOutlined,
    LineChartOutlined, EyeOutlined, DollarOutlined, SwapOutlined,
    CheckCircleOutlined, InfoCircleOutlined, TruckOutlined, ClockCircleOutlined, PrinterOutlined, RollbackOutlined, LockOutlined, AccountBookOutlined
} from '@ant-design/icons';
import dayjs from 'dayjs';
import api, { isRequestTimeoutError } from '../utils/api';
import { openFileUrl } from '../utils/privateFile';
import { classifyListError } from '../utils/fetchFallback';
import { parseCountResponse } from './inventory/inventoryTabState';
import { brandChartPalette } from '../theme/brand';
import CashFlowDashboard from '../components/finance/CashFlowDashboard';
import PaymentVoucherPrintModal from '../components/finance/PaymentVoucherPrintModal';
import { useEntitlements } from '../hooks/useEntitlements';
import { PackageKey } from '../config/packages';
import PayrollPaymentsTab from '../components/finance/PayrollPaymentsTab';
import FinanceSalesReturnsTab from '../components/finance/FinanceSalesReturnsTab';
import PurchaseReturnListPanel from '../components/purchasing/PurchaseReturnListPanel';
import CashLedgerTab from '../components/finance/CashLedgerTab';
import CustomerOpeningBalancesTab from '../components/finance/CustomerOpeningBalancesTab';
import CashAccountsAndAllocationTab from '../components/finance/CashAccountsAndAllocationTab';
import AccountingPeriodsTab from '../components/finance/AccountingPeriodsTab';
import CashAccountSelect from '../components/finance/CashAccountSelect';
import { isCashFlowReferenceType, pickDefaultCashAccountId } from '../utils/cashAccountHelpers';
import DocumentScanButton from '../components/documents/DocumentScanButton';
import ScanReviewExpenseModal from '../components/documents/ScanReviewExpenseModal';
import OriginalDocumentLink from '../components/documents/OriginalDocumentLink';
import useAiScan from '../hooks/useAiScan';
import { hasPermission } from '../utils/permissions';
import { dropZeroAllocations, getExistingReceiptAllocations, planReceiptAllocations, receiptAllocationError, receiptAllocationRows } from '../utils/allocateAmount';
import { summarizeSoProfitRows } from '../utils/moneyDisplayHelpers';

const { Option } = Select;

// Helper function to check permissions
const hasPerm = (moduleCode: string) => {
    const userStr = localStorage.getItem('user');
    const user = userStr ? JSON.parse(userStr) : null;
    return hasPermission(user, moduleCode, 'view');
};

const FinancePage: React.FC = () => {
    const { pending, start, finish } = usePendingActions<number>();
    const [loading, setLoading] = useState(false);
    const isMobile = useMobile();
    const sales = usePermission('SALES');
    const canLinkReceipt = sales.canCreate || sales.canUpdate;
    const [pendingOnly, setPendingOnly] = useState(false);
    const { canCreate, canUpdate, canDelete } = usePermission('FINANCE');
    const { isEnabled, loading: entitlementsLoading } = useEntitlements();
    const isProjectsEnabled = !entitlementsLoading && isEnabled(PackageKey.PROJECTS);
    const [transactions, setTransactions] = useState<any[]>([]);
    const [categories, setCategories] = useState<any[]>([]);
    const [customerState, setCustomerState] = useState<OptionsState>({ loading: true });
    const [customers, setCustomers] = useState<any[]>([]); // <--- New State
    const [supplierState, setSupplierState] = useState<OptionsState>({ loading: true });
    const [suppliers, setSuppliers] = useState<any[]>([]); // <--- New State
    const [projects, setProjects] = useState<any[]>([]); 
    const [cashAccounts, setCashAccounts] = useState<any[]>([]);
    const [accountsFailed, setAccountsFailed] = useState(false);
    const [unclassifiedCount, setUnclassifiedCount] = useState<number>();
    const [unclassifiedUnavailableMessage, setUnclassifiedUnavailableMessage] = useState<string | null>(null);
    const [ledgerRefreshKey, setLedgerRefreshKey] = useState<number>(0);
    const [summary, setSummary] = useState<{ income: number; expense: number; balance: number | null }>({ income: 0, expense: 0, balance: 0 });

    const [isAiScanModalOpen, setIsAiScanModalOpen] = useState(false);
    const [aiScanData, setAiScanData] = useState<any>(null);

    useAiScan({
        expectedKind: 'expense_invoice',
        onScanLoaded: (scanDetail) => {
            setAiScanData(scanDetail);
            setIsAiScanModalOpen(true);
        }
    });

    // UI State
    const [isTransModalOpen, setIsTransModalOpen] = useState(false);
    const voucherAttempt = useRef<VoucherAttempt | null>(null);
    const savingTrans = useRef(false);
    const [isSavingTrans, setIsSavingTrans] = useState(false);
    useEffect(() => {
        if (isTransModalOpen) voucherAttempt.current = null;
    }, [isTransModalOpen]);
    const changedTransactionFields = useRef(new Set<string>());
    const [allocationPlanNotice, setAllocationPlanNotice] = useState<{
        zeroAmountCodes: string[];
        excessAmount: number;
        excessTargetCode: string | null;
        missingDebtInfo: boolean;
        missingDebtCodes: string[];
    } | null>(null);
    // isCatModalOpen không còn dùng vì Form nằm trên trang, ta dùng editingCategory để control
    const [editingCategory, setEditingCategory] = useState<any>(null); // <--- MỚI: Lưu danh mục đang sửa
    const [editingTransaction, setEditingTransaction] = useState<any>(null); // <--- State for editing transaction

    const [params, setParams] = useSearchParams();
    const canViewFinance = hasPerm('FINANCE');
    const canViewLedger = canViewFinance && summary.balance !== null;
    const canViewPayroll = canCreate && !entitlementsLoading && isEnabled(PackageKey.HR);
    const activeTab = selectFinanceTab(params.get('tab'), [
        'INCOME', 'EXPENSE', 'REPORT', 'CATEGORIES', 'SO_PROFIT',
        ...(canViewPayroll ? ['PAYROLL'] : []),
        ...(canViewFinance ? ['SALES_RETURNS', 'PURCHASE_RETURNS'] : []),
        ...(canViewLedger ? ['LEDGER', 'CASH_ACCOUNTS', 'PERIODS'] : []),
        ...(canViewFinance ? ['CASHFLOW', 'CUSTOMER_OPENING'] : []),
    ]);
    const setActiveTab = (tab: string) => {
        const next = new URLSearchParams(params);
        next.set('tab', tab);
        setParams(next, { replace: true });
    };
    const [pendingReturnCount, setPendingReturnCount] = useState<number>();
    const [pendingPurchaseReturnCount, setPendingPurchaseReturnCount] = useState<number>();
    const badgeRequest = useRef(0);
    const [purchaseReturnsUnavailableMessage, setPurchaseReturnsUnavailableMessage] = useState<string | null>(null);
    const [filterMonth, setFilterMonth] = useState(vnCalendarDay());
    const [pageSize, setPageSize] = useState<number>(10); // <--- State for Page Size

    const [formTrans] = Form.useForm();
    const [formCat] = Form.useForm();

    const currentTransType = Form.useWatch('type', formTrans);
    const codes = Form.useWatch('reference_code', formTrans);
    const canSuggest = sales.canView && (currentTransType !== 'INCOME' || canLinkReceipt);
    const suggestions = useOrderSearch(isTransModalOpen && canSuggest, 20);
    const selected = useFormOrders(codes || [], isTransModalOpen && sales.canView, suggestions.items);
    const salesOrders = selected.items;
    const linkedKind = orderKind(codes, salesOrders);
    const externalOrder = Form.useWatch('is_external_order', formTrans);
    const applyReceiptAllocations = (targetCodes: string[], rawAmount: unknown, targetType: string, isExternal: boolean) => {
        if (isExternal) {
            setAllocationPlanNotice(null);
            return [];
        }
        const plan = planReceiptAllocations(targetCodes || [], rawAmount, salesOrders, {
            type: targetType,
            existingAllocations: getExistingReceiptAllocations(editingTransaction),
        });
        if (
            targetType === 'INCOME' &&
            (plan.zeroAmountCodes.length > 0 || plan.excessAmount > 0 || plan.missingDebtInfo)
        ) {
            setAllocationPlanNotice({
                zeroAmountCodes: plan.zeroAmountCodes,
                excessAmount: plan.excessAmount,
                excessTargetCode: plan.excessTargetCode,
                missingDebtInfo: plan.missingDebtInfo,
                missingDebtCodes: plan.missingDebtCodes,
            });
        } else {
            setAllocationPlanNotice(null);
        }
        return receiptAllocationRows(plan);
    };
    const resetOrderMode = (codes: string[], type: string) => {
        const kind = orderKind(codes, salesOrders);
        const external = editingTransaction ? !!editingTransaction.is_external_order : defaultExternalOrder(type, kind);
        formTrans.setFieldsValue({
            is_external_order: external,
            allocations: applyReceiptAllocations(codes || [], formTrans.getFieldValue('amount'), type, external),
        });
    };
    const resetOnLookup = useRef(false);
    useEffect(() => {
        if (!isTransModalOpen) {
            resetOnLookup.current = false;
            setAllocationPlanNotice(null);
            suggestions.search('');
        } else if (resetOnLookup.current && !selected.pending && !selected.failed) {
            resetOnLookup.current = false;
            resetOrderMode(codes, currentTransType);
        }
    }, [isTransModalOpen, codes, currentTransType, selected.pending, selected.failed]);
    const isRetail = Form.useWatch('is_retail', formTrans); // <--- Watch checkbox Income
    const isOtherExpense = Form.useWatch('is_other_expense', formTrans); // <--- Watch checkbox Expense
    const selectedProjectId = Form.useWatch('project_id', formTrans);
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
        if (selectedProjectId && isProjectsEnabled) {
            loadProjectTasks(selectedProjectId);
        } else {
            setProjectTasks([]);
        }
    }, [selectedProjectId, isProjectsEnabled]);

    // --- REPORT STATE ---
    const [reportData, setReportData] = useState<any>({ transactions: [], summary: { income: 0, expense: 0, profit: 0 } });
    const [reportType, setReportType] = useState<'MONTH' | 'YEAR'>('MONTH');
    const [reportFilter, setReportFilter] = useState(vnCalendarDay());
    const [isAccountingModalOpen, setIsAccountingModalOpen] = useState(false);
    const [accountingTrans, setAccountingTrans] = useState<any>(null);
    const [formAccounting] = Form.useForm();
    const [soProfitData, setSoProfitData] = useState<any[]>([]);
    const [selectedTransaction, setSelectedTransaction] = useState<any>(null);
    const [loadedMonth, setLoadedMonth] = useState<string>();
    const transactionId = params.get('transaction');
    const monthParam = params.get('month');
    const closeTransaction = () => setSelectedTransaction(null);

    useEffect(() => {
        if (monthParam && /^\d{4}-\d{2}$/.test(monthParam) && filterMonth.format('YYYY-MM') !== monthParam) {
            setFilterMonth(dayjs(`${monthParam}-01`));
        }
    }, [monthParam]);

    // Xử lý ?transaction= đúng một lần rồi xoá khỏi URL, để lần tải lại sau không mở lại phiếu.
    useEffect(() => {
        const expectedMonth = monthParam && /^\d{4}-\d{2}$/.test(monthParam)
            ? monthParam
            : filterMonth.format('YYYY-MM');
        if (transactionId === null || loadedMonth !== expectedMonth) return;
        const match = transactions.find(row => String(row.id) === transactionId);
        if (match) setSelectedTransaction(match);
        else message.info('Không tìm thấy phiếu trong tháng đang xem.');
        const next = new URLSearchParams(params);
        next.delete('transaction');
        next.delete('month');
        setParams(next, { replace: true });
    }, [transactionId, monthParam, transactions, loadedMonth, filterMonth]);

    // --- EXPENSE APPROVE & PRINT STATE ---
    const [expenseStatusFilter, setExpenseStatusFilter] = useState<'ALL' | 'DRAFT' | 'COMPLETED' | 'ACCOUNTING' | 'LOGISTICS'>('ALL');
    const [isApproveModalOpen, setIsApproveModalOpen] = useState(false);
    const [approvingTrans, setApprovingTrans] = useState<any>(null);
    const [formApprove] = Form.useForm();
    const [printingTransaction, setPrintingTransaction] = useState<any>(null);
    const [isPrintModalOpen, setIsPrintModalOpen] = useState(false);
    const summaryMonthLabel = loadedMonth ? ` ${loadedMonth.slice(5, 7)}/${loadedMonth.slice(0, 4)}` : '';
    const monthCodes = useMemo(() => referenceCodes(transactions), [transactions]);
    const monthly = useReferencedOrders(monthCodes, sales.canView, transactions);
    const detail = useReferencedOrders(referenceCodes([selectedTransaction, approvingTrans]), sales.canView);
    const linkedOrders = useMemo(() => {
        const byCode = new Map<string, any>();
        for (const order of orderOptions(monthly.items, [...detail.items, ...salesOrders])) {
            const code = order.order_code?.trim().toLowerCase();
            if (code && !byCode.has(code)) byCode.set(code, order);
        }
        return byCode;
    }, [monthly.items, detail.items, salesOrders]);

    const fetchData = async () => {
        const request = ++badgeRequest.current;
        setCustomerState({ loading: true });
        setSupplierState({ loading: true });
        setLoading(true);
        try {
            const monthStr = filterMonth.format('YYYY-MM');
            const [resTrans, resCat, resSum, resCust, resSup, resRet, resPurRet, resAccounts, resUnclass] = await Promise.all([
                api.get(`/finance/transactions?month=${monthStr}&view=list`),
                api.get(`/finance/categories`),
                api.get(`/finance/summary?month=${monthStr}`),
                api.get(`/lookups/customers`).catch(() => ({ data: null })),
                api.get(`/lookups/suppliers`).catch(() => ({ data: null })),
                api.get('/finance/sales-returns?status=RECEIVED&count_only=1').catch(() => null),
                api.get(`/inventory/purchase-returns?status=STOCK_CONFIRMED&count_only=1`)
                    .then(({ data }) => ({ data, unavailableMessage: null }))
                    .catch(error => ({ data: null, unavailableMessage: classifyListError(error).unavailableMessage })),
                api.get(`/finance/cash-accounts?includeInactive=true&includeSystem=true`).catch(() => ({ data: null })),
                api.get(`/finance/cash-accounts/unclassified?count_only=1`)
                    .then(({ data }) => ({ data, unavailableMessage: null }))
                    .catch(error => ({ data: null, unavailableMessage: classifyListError(error).unavailableMessage })),
            ]);
            if (request !== badgeRequest.current) return;
            setTransactions(Array.isArray(resTrans.data) ? resTrans.data : []);
            setLoadedMonth(monthStr);
            setCategories(Array.isArray(resCat.data) ? resCat.data : []);
            setSummary(resSum.data || { income: 0, expense: 0, balance: 0 });
            setCustomerState({ error: !Array.isArray(resCust.data) });
            setSupplierState({ error: !Array.isArray(resSup.data) });
            setCustomers(Array.isArray(resCust.data) ? resCust.data : []);
            setSuppliers(Array.isArray(resSup.data) ? resSup.data : []);
            if (request === badgeRequest.current) {
                const sales = parseCountResponse(resRet?.data);
                const purchases = parseCountResponse(resPurRet.data);
                const unclassified = parseCountResponse({ count: resUnclass.data?.total });
                if (sales !== null) setPendingReturnCount(sales);
                if (purchases !== null) setPendingPurchaseReturnCount(purchases);
                if (unclassified !== null) setUnclassifiedCount(unclassified);
                setPurchaseReturnsUnavailableMessage(resPurRet.unavailableMessage);
                setUnclassifiedUnavailableMessage(resUnclass.unavailableMessage);
            }
            setCashAccounts(Array.isArray(resAccounts.data) ? resAccounts.data : []);
            setAccountsFailed(!Array.isArray(resAccounts.data));
            setLedgerRefreshKey(k => k + 1);
        } catch (e) {
            if (request === badgeRequest.current) {
                setCustomerState({ error: true });
                setSupplierState({ error: true });
                setAccountsFailed(true);
            }
            if (!isRequestTimeoutError(e)) message.error('Lỗi tải dữ liệu');
        }
        setLoading(false);
    };

    const accountState = { loading, error: accountsFailed, onReload: fetchData };

    const reportSeqRef = useRef(0);
    const fetchReport = async () => {
        const seq = ++reportSeqRef.current;
        try {
            let query = '';
            if (reportType === 'MONTH') query = `month=${reportFilter.format('YYYY-MM')}`;
            if (reportType === 'YEAR') query = `year=${reportFilter.format('YYYY')}`;

            const res = await api.get(`/finance/report?${query}`);
            if (seq !== reportSeqRef.current) return;
            setReportData({
                ...(res.data || { transactions: [], summary: { income: 0, expense: 0, profit: 0 } }),
                period: reportFilter.format(reportType === 'MONTH' ? 'MM/YYYY' : 'YYYY'),
            });
        } catch (e) { if (seq === reportSeqRef.current && !isRequestTimeoutError(e)) message.error('Lỗi tải báo cáo'); }
    }

    const fetchSOProfit = async () => {
        setLoading(true);
        try {
            const monthStr = filterMonth ? filterMonth.format('YYYY-MM') : '';
            const res = await api.get(`/finance/so-profit?month=${monthStr}`);
            setSoProfitData(Array.isArray(res.data) ? res.data : []);
        } catch(e) { if (!isRequestTimeoutError(e)) message.error('Lỗi tải lợi nhuận SO'); }
        setLoading(false);
    }

    useEffect(() => { fetchData(); }, [filterMonth]);
    useEffect(() => {
        if (!isProjectsEnabled) {
            setProjects([]);
            setProjectTasks([]);
            return;
        }
        api.get(`/lookups/projects`).then((res) => {
            setProjects(Array.isArray(res.data) ? res.data : []);
        }).catch(() => {});
    }, [isProjectsEnabled]);
    useEffect(() => { if (activeTab === 'REPORT') fetchReport(); }, [activeTab, reportType, reportFilter]);
    useEffect(() => { if (activeTab === 'SO_PROFIT') fetchSOProfit(); }, [activeTab, filterMonth]);

    // --- ACTIONS ---
    const handleSaveTrans = async (values: any) => {
        if (savingTrans.current || selected.pending || selected.failed) return;
        savingTrans.current = true;
        setIsSavingTrans(true);
        try {
            // Logic xử lý tên đối tác
            let finalPartnerName = values.partner_name;

            // Nếu là Thu + Chọn khách hàng (không phải khách lẻ)
            if (values.type === 'INCOME' && !values.is_retail && values.customer_id) {
                const cust = customers.find(c => c.id === values.customer_id);
                if (cust) finalPartnerName = cust.name;
            }

            // Nếu là Chi + Chọn NCC (không phải chi khác)
            if (values.type === 'EXPENSE' && !values.is_other_expense && values.supplier_id) {
                const sup = suppliers.find(s => s.id === values.supplier_id);
                if (sup) finalPartnerName = sup.name;
            }

            if (values.type === 'INCOME' && Array.isArray(values.allocations)) {
                values = { ...values, allocations: dropZeroAllocations(values.allocations) };
            }

            // Clean Payload: Remove UI-only fields and customer_id (not in entity)
            const { is_retail, is_other_expense, customer_id, ...restValues } = values;

            const normalizedRefCodes = Array.isArray(values.reference_code)
                ? values.reference_code.map((s: any) => String(s || '').trim()).filter(Boolean)
                : [];
            const resolvedRefCode = Array.isArray(values.reference_code)
                ? (values.type === 'INCOME' && normalizedRefCodes.length > 1
                    ? null
                    : normalizedRefCodes.length === 1
                        ? normalizedRefCodes[0]
                        : normalizedRefCodes.join(', ') || null)
                : values.reference_code;

            const hasSalesRef = linkedKind === 'SALES' ||
                normalizedRefCodes.some((code: string) => /^SO[-_]/i.test(code) || salesOrders.some(so => so.order_code === code));
            const isCodReceipt = Boolean(editingTransaction?.cod_tracking_code || editingTransaction?.is_cod_receipt);
            if (values.type === 'INCOME' && !canLinkReceipt && hasSalesRef && !isCodReceipt) {
                message.warning('Kinh doanh tạo khoản thu cho đơn bán');
                return;
            }
            const external = !!linkedKind && values.is_external_order === true;
            const allocationError = !external && receiptAllocationError(values.type, normalizedRefCodes, values.allocations);
            if (allocationError) {
                message.error(allocationError);
                return;
            }

            const payload = {
                ...restValues,
                reference_code: resolvedRefCode,
                ...(!editingTransaction && linkedKind ? {
                    reference_type: !external && linkedKind === 'SALES' && values.type === 'EXPENSE' ? 'SALES_REFUND' : linkedKind,
                    is_external_order: external,
                } : {}),
                ...(external ? { allocations: null } : !editingTransaction && linkedKind === 'PURCHASE'
                    ? { allocations: [{ poCode: resolvedRefCode, amount: values.amount }] } : {}),
                ...(values.type === 'INCOME' && normalizedRefCodes.length > 1 ? { order_codes: normalizedRefCodes } : {}),
                date: values.date.format('YYYY-MM-DD'),
                type: values.type,
                partner_name: finalPartnerName, // Override partner_name
                // customer_id removed
            };

            if (editingTransaction) {
                const changes = changedTransactionFields.current;
                const descriptionOnly = changes.size === 1 && changes.has('description');
                await api.put(
                    `/finance/transactions/${editingTransaction.id}`,
                    descriptionOnly ? { description: payload.description } : payload,
                );
                message.success('Cập nhật thành công');
            } else {
                voucherAttempt.current = resolveVoucherAttempt(voucherAttempt.current, payload);
                await api.post('/finance/transactions', { ...payload, client_request_id: voucherAttempt.current.id });
                message.success('Đã lưu giao dịch');
            }

            setIsTransModalOpen(false);
            setEditingTransaction(null);
            formTrans.resetFields();
            fetchData();
        } catch (e: any) {
            const reason = e?.response?.data?.message || 'Lỗi lưu';
            message.error(linkedKind === 'PURCHASE' && !externalOrder && String(reason).includes('vượt quá công nợ')
                ? reason + ' Nếu là khoản phát sinh, chọn “Thu/chi ngoài gắn đơn”.'
                : reason);
        } finally {
            savingTrans.current = false;
            setIsSavingTrans(false);
        }
    };

    const handleEditTransaction = (record: any) => {
        changedTransactionFields.current.clear();
        setAllocationPlanNotice(null);
        setEditingTransaction(record);

        // Try to find customer by name if no ID (Entity lacks customer_id)
        let custId = record.customer_id || record.customer?.id;
        if (!custId && record.type === 'INCOME' && record.partner_name) {
            const found = customers.find(c => c.name === record.partner_name);
            if (found) custId = found.id;
        }

        const supId = record.supplier_id || record.supplier?.id;
        const catId = record.category_id || record.category?.id;
        const isCashFlow = isCashFlowReferenceType(record.reference_type);
        const isUnclassifiedAcc =
            !record.cash_account_id ||
            record.cash_account?.type === 'UNCLASSIFIED' ||
            record.cash_account?.is_system;
        const accId = !isCashFlow
            ? undefined
            : isUnclassifiedAcc
                ? pickDefaultCashAccountId(cashAccounts)
                : (record.cash_account_id || record.cash_account?.id);

        let refCodes: string[] = [];
        if (record.reference_code) {
            if (Array.isArray(record.reference_code)) {
                refCodes = record.reference_code;
            } else if (typeof record.reference_code === 'string') {
                refCodes = record.reference_code.split(',').map((s: string) => s.trim()).filter(Boolean);
            }
        } else if (Array.isArray(record.allocations) && record.allocations.length > 0) {
            refCodes = record.allocations.map((a: any) => a?.refCode).filter(Boolean);
        }

        formTrans.setFieldsValue({
            ...record,
            reference_code: refCodes,
            date: dayjs(record.date),
            category_id: catId,
            cash_account_id: accId,
            customer_id: custId,
            supplier_id: supId,
            is_retail: !custId && record.type === 'INCOME',
            is_other_expense: !supId && record.type === 'EXPENSE'
        });
        if (record.project_id) {
            loadProjectTasks(record.project_id);
        } else {
            setProjectTasks([]);
        }
        setIsTransModalOpen(true);
    };

    // --- MỚI: LOGIC LƯU DANH MỤC (TẠO MỚI HOẶC CẬP NHẬT) ---
    const handleSaveCat = async (values: any) => {
        try {
            if (editingCategory) {
                // Update
                await api.put(`/finance/categories/${editingCategory.id}`, values);
                message.success('Cập nhật danh mục thành công');
                setEditingCategory(null); // Reset mode
            } else {
                // Create
                await api.post(`/finance/categories`, values);
                message.success('Đã thêm danh mục mới');
            }
            formCat.resetFields();
            fetchData();
        } catch (e) { message.error('Lỗi lưu danh mục'); }
    };

    const handleEditCat = (record: any) => {
        setEditingCategory(record);
        formCat.setFieldsValue(record); // Điền dữ liệu vào form bên phải
    };

    const handleCancelEdit = () => {
        setEditingCategory(null);
        formCat.resetFields();
    };

    const handleOpenAccounting = (record: any) => {
        setAccountingTrans(record);
        formAccounting.setFieldsValue({
            accounting_invoice_code: record.accounting_invoice_code,
            accounting_note: record.accounting_note
        });
        setIsAccountingModalOpen(true);
    };

    const handleSaveAccounting = async (values: any) => {
        try {
            await api.post(`/finance/transactions/${accountingTrans.id}/account`, values);
            message.success('Đã hạch toán');
            setIsAccountingModalOpen(false);
            fetchData(); // Refresh list
        } catch (e: any) { message.error(e?.response?.data?.message || 'Lỗi hạch toán'); }
    };
    // -------------------------------------------------------

    const handleOpenApprove = (record: any) => {
        setApprovingTrans(record);
        const isUnclassifiedAcc =
            !record.cash_account_id ||
            record.cash_account?.type === 'UNCLASSIFIED' ||
            record.cash_account?.is_system;
        formApprove.setFieldsValue({
            date: vnCalendarDay(),
            paymentMethod: 'TIỀN MẶT',
            cash_account_id: isUnclassifiedAcc
                ? pickDefaultCashAccountId(cashAccounts)
                : record.cash_account_id,
            note: '',
            accountingInvoiceCode: record.accounting_invoice_code || '',
        });
        setIsApproveModalOpen(true);
    };

    const handleConfirmApprove = async (values: any) => {
        if (!approvingTrans || !start(approvingTrans.id, 'approve')) return;
        try {
            const res = await api.put(`/finance/transactions/${approvingTrans.id}/approve`, {
                date: values.date?.format('YYYY-MM-DD'),
                paymentMethod: values.paymentMethod,
                cash_account_id: values.cash_account_id,
                note: values.note,
                accountingInvoiceCode: values.accountingInvoiceCode,
            });
            if (res.data?.success !== false) {
                message.success(res.data?.message || 'Đã duyệt phiếu chi thành công');
                setIsApproveModalOpen(false);
                setApprovingTrans(null);
                formApprove.resetFields();
                fetchData();
            } else {
                message.error(res.data?.message || 'Không thể duyệt phiếu chi');
            }
        } catch (e: any) {
            message.error(e.response?.data?.message || 'Lỗi khi duyệt phiếu chi');
        } finally {
            finish(approvingTrans.id);
        }
    };

    const handlePrintVoucher = (record: any) => {
        setPrintingTransaction(record);
        setIsPrintModalOpen(true);
    };

    const handleDelete = async (endpoint: string, id: number) => {
        if (endpoint === 'transactions' && !start(id, 'delete')) return;
        try { await api.delete(`/finance/${endpoint}/${id}`); message.success('Đã xóa'); await fetchData(); }
        catch (e: any) { message.error(e?.response?.data?.message || 'Không thể xóa (có thể đang có dữ liệu liên quan)'); }
        finally { if (endpoint === 'transactions') finish(id); }
    };

    // --- CUSTOMER & REFERENCE HELPERS ---
    const getOrderCustomerName = (so: any) => {
        if (!so) return '';
        if (so.customer?.name) return so.customer.name;
        if (so.customer_name) return so.customer_name;
        if (so.customer_id) {
            const found = customers.find((c: any) => c.id === so.customer_id);
            if (found) return found.name;
        }
        return '';
    };

    const getCustomerNameByOrderCode = (codesStr: any) => {
        if (!codesStr) return '';
        const rawStr = Array.isArray(codesStr) ? codesStr.join(', ') : String(codesStr);
        const codes = rawStr.split(',').map((s: string) => s.trim().toLowerCase()).filter(Boolean);
        for (const code of codes) {
            const found = linkedOrders.get(code);
            if (found) {
                const name = getOrderCustomerName(found);
                if (name) return name;
            }
        }
        return '';
    };

    const renderReferenceCell = (refCode: any, record?: any) => {
        let codes: string[] = [];
        if (refCode && typeof refCode === 'string') {
            codes = refCode.split(',').map((s: string) => s.trim()).filter(Boolean);
        } else if (Array.isArray(refCode)) {
            codes = refCode.map((s: any) => String(s).trim()).filter(Boolean);
        } else if (record?.allocations && Array.isArray(record.allocations) && record.allocations.length > 0) {
            codes = record.allocations.map((a: any) => a.refCode).filter(Boolean);
        }

        if (codes.length === 0) return <span style={{ color: '#bbb' }}>—</span>;

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {codes.map((code, idx) => {
                    const cleanCode = code.trim();
                    const so = linkedOrders.get(cleanCode.toLowerCase());
                    let custName = getOrderCustomerName(so);
                    if (!custName && record?.type === 'INCOME' && record?.partner_name && (cleanCode.startsWith('SO-') || cleanCode.startsWith('BG-'))) {
                        custName = record.partner_name;
                    }

                    let tagEl: React.ReactNode;
                    if (cleanCode.startsWith('PXK-')) {
                        tagEl = <a href="/inventory/deliveries" title="Xem phiếu xuất kho"><Tag color="cyan" style={{ margin: 0 }}>{cleanCode}</Tag></a>;
                    } else if (so?.id) {
                        tagEl = <a href={`/orders?order=${so.id}`} title="Xem chi tiết đơn hàng"><Tag color="blue" style={{ cursor: 'pointer', margin: 0 }}>{cleanCode}</Tag></a>;
                    } else if (cleanCode.startsWith('SO-') || cleanCode.startsWith('BG-') || cleanCode.startsWith('PO-')) {
                        tagEl = <Tag color="blue" style={{ margin: 0 }}>{cleanCode}</Tag>;
                    } else {
                        tagEl = <Tag style={{ margin: 0 }}>{cleanCode}</Tag>;
                    }

                    return (
                        <div key={idx} style={{ lineHeight: 1.25 }}>
                            {custName && (
                                <div
                                    style={{
                                        fontSize: 12,
                                        fontWeight: 600,
                                        color: '#1d39c4',
                                        marginBottom: 2,
                                        maxWidth: 165,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                    }}
                                    title={custName}
                                >
                                    {custName}
                                </div>
                            )}
                            <div>{tagEl}</div>
                        </div>
                    );
                })}
            </div>
        );
    };

    // --- COMPONENTS ---
    const columnsTrans = (type: 'INCOME' | 'EXPENSE') => [
        { 
            title: 'Mã phiếu', width: 105,
            render: (_: any, r: any) => (
                <span style={{ fontFamily: 'monospace', fontWeight: 600, color: r.type === 'INCOME' ? '#389e0d' : '#cf1322' }}>
                    #{r.type === 'INCOME' ? 'PT' : 'PC'}-{String(r.id).padStart(4, '0')}
                </span>
            )
        },
        { title: 'Ngày', dataIndex: 'date', width: 120, render: (t: any) => dayjs(t).format('DD/MM/YYYY') },
        {
            title: 'Trạng thái', width: 105, align: 'center' as const,
            render: (_: any, r: any) => {
                if (isSalesDraft(r)) return <Tag color="warning" style={{ whiteSpace: 'normal' }}>{r.payment_return_reason ? 'Đã trả lại: ' + r.payment_return_reason : 'Chờ kế toán xác nhận'}</Tag>;
                if (r.status === 'DRAFT') return <Tag color="warning" icon={<ClockCircleOutlined />}>Nháp</Tag>;
                if (r.status === 'CANCELLED') return <Tag color="error" icon={<CloseOutlined />}>Đã hủy</Tag>;
                return <Tag color="success" icon={<CheckCircleOutlined />}>{r.type === 'INCOME' ? 'Đã thu' : 'Đã chi'}</Tag>;
            }
        },
        {
            title: 'Danh mục', dataIndex: 'category', width: 160,
            render: (c: any, r: any) => {
                const isLogistic = r.reference_type === 'SHIPPING' || (c?.name || '').toLowerCase().includes('vận chuyển');
                return (
                    <Tag color={c?.color || (isLogistic ? '#eb6100' : 'default')}>
                        {isLogistic && <TruckOutlined style={{ marginRight: 4 }} />}
                        {c ? c.name : (isLogistic ? 'Chi phí Vận chuyển' : 'Khác')}
                    </Tag>
                );
            }
        },
        {
            title: 'Quỹ / Tài khoản', dataIndex: 'cash_account', width: 170,
            render: (acc: any, r: any) => {
                if (!isCashFlowReferenceType(r?.reference_type)) {
                    return (
                        <Tooltip title="Bút toán hạch toán không phát sinh dòng tiền (không vào sổ quỹ)">
                            <Tag color="default">Không dùng tiền</Tag>
                        </Tooltip>
                    );
                }
                if (!acc || acc.type === 'UNCLASSIFIED' || acc.is_system) {
                    return <Tag color="orange">Chưa phân loại</Tag>;
                }
                return (
                    <div>
                        <Tag color={acc.type === 'BANK' ? 'blue' : 'green'} style={{ margin: 0 }}>
                            {acc.name}
                        </Tag>
                        {acc.account_number_masked && (
                            <div style={{ fontSize: 11, color: '#888' }}>{acc.account_number_masked}</div>
                        )}
                    </div>
                );
            }
        },
        { 
            title: 'Diễn giải', dataIndex: 'description', ellipsis: true,
            render: (t: any) => <Tooltip title={t}><span>{t || '-'}</span></Tooltip>
        },
        { 
            title: type === 'INCOME' ? 'Khách hàng' : 'Đối tác / ĐVVC', 
            dataIndex: 'partner_name', width: 170, ellipsis: true,
            render: (t: any) => t ? <b>{t}</b> : '-' 
        },
        { 
            title: 'Mã tham chiếu', dataIndex: 'reference_code', width: 170,
            render: (t: any, r: any) => renderReferenceCell(t, r)
        },
        {
            title: 'Số tiền', dataIndex: 'amount', align: 'right' as const, width: 130,
            render: (v: any, r: any) => v == null ? '—' : (
                <b style={{ color: r.type === 'INCOME' ? '#389e0d' : '#cf1322', fontSize: 14 }}>
                    {r.type === 'INCOME' ? '+' : '-'}{Number(v).toLocaleString()} đ
                </b>
            ),
        },
        {
            title: 'Hạch Toán', align: 'center' as const, width: 135,
            render: (_: any, r: any) => r.is_accounting
                ? <Tag color="purple" icon={<FileTextOutlined />}>Đã HT</Tag>
                : <Button size="small" disabled={r.status !== 'COMPLETED'} icon={<FileTextOutlined />} onClick={() => handleOpenAccounting(r)}>Hạch toán</Button>
        },
        {
            title: 'Thao tác', key: 'act', width: type === 'INCOME' ? 175 : 125, align: 'center' as const, fixed: isMobile ? undefined : 'right' as const,
            render: (_: any, r: any) => (
                <Space size={4} wrap style={{ justifyContent: 'center' }}>
                    {/* Nút Duyệt chi nhanh nếu là DRAFT */}
                    {isPendingReceipt(r) && canUpdate && <ReceiptActions row={r} accounts={cashAccounts} accountState={accountState} onSuccess={fetchData} />}
                    {!isSalesDraft(r) && r.status === 'DRAFT' && canUpdate && (
                        <Tooltip title="Duyệt phiếu chi">
                            <Button 
                                size="small" 
                                type="primary" 
                                style={{ background: '#52c41a', borderColor: '#52c41a' }} 
                                icon={<CheckCircleOutlined />} 
                                loading={pending.get(r.id) === 'approve'}
                                disabled={pending.has(r.id)}
                                onClick={() => handleOpenApprove(r)} 
                            />
                        </Tooltip>
                    )}
                    {/* Nút In phiếu thu / chi */}
                    {r.amount != null && (
                        <Tooltip title="In phiếu chứng từ A5">
                            <Button
                                size="small"
                                icon={<PrinterOutlined style={{ color: '#eb6100' }} />}
                                onClick={() => handlePrintVoucher(r)}
                            />
                        </Tooltip>
                    )}
                    {canUpdate && !isSalesDraft(r) && <Button size="small" icon={<EditOutlined style={{ color: '#fa8c16' }} />} onClick={() => handleEditTransaction(r)} />}
                    {canDelete && !isSalesDraft(r) && (
                        <Popconfirm
                            title={r.amount == null
                                ? `Xóa phiếu ${paymentVoucherNumber(r.id, type)}?`
                                : `Xóa phiếu ${paymentVoucherNumber(r.id, type)} với số tiền ${Number(r.amount).toLocaleString('vi-VN')} ₫?`}
                            disabled={pending.has(r.id)}
                            onConfirm={() => handleDelete('transactions', r.id)}
                        >
                            <Button
                                size="small" danger type="text" icon={<DeleteOutlined />}
                                loading={pending.get(r.id) === 'delete'}
                                disabled={pending.has(r.id)}
                            />
                        </Popconfirm>
                    )}
                </Space>
            )
        }
    ];

    const columnsReport = [
        { title: 'Ngày', dataIndex: 'date', render: (t: any) => dayjs(t).format('DD/MM/YYYY') },
        { title: 'Loại', dataIndex: 'type', render: (t: string) => t === 'INCOME' ? <Tag color="green">Thu</Tag> : <Tag color="red">Chi</Tag> },
        { title: 'Số Hóa Đơn', dataIndex: 'accounting_invoice_code', render: (t: any) => t ? <b>{t}</b> : '-' },
        { title: 'Diễn giải', dataIndex: 'description' },
        { title: 'Ghi chú', dataIndex: 'accounting_note' },
        { title: 'Số tiền', dataIndex: 'amount', align: 'right' as const, render: (v: any) => v == null ? '—' : <b>{Number(v).toLocaleString()}</b> },
    ];

    const soColors: Record<string, string> = {
        SO_PENDING: 'blue',
        SO_CONFIRMED: 'blue',
        SAMPLE_APPROVED: 'cyan',
        DEPOSITED: 'gold',
        IN_PRODUCTION: 'orange',
        PLANNED: 'purple',
        PARTIAL_DELIVERY: 'geekblue',
        DELIVERED: 'lime',
        COMPLETED: 'green',
    };

    const columnsSOProfit = [
        { title: 'Mã SO', dataIndex: 'order_code', width: 130,
            render: (t: any, r: any) => <a href={`/orders?order=${r.id}`} style={{ fontWeight: 700 }}>{t}</a>
        },
        { title: 'Khách hàng', dataIndex: 'customer_name', width: 220, ellipsis: true,
            render: (t: any) => t ? <span style={{ fontWeight: 500 }}>{t}</span> : <span style={{ color: '#bbb', fontStyle: 'italic' }}>Chưa có</span>
        },
        { title: 'Trạng thái', dataIndex: 'status', width: 120,
            render: (t: any) => { const s = salesOrderStatus(t); return <Tag color={soColors[t] ?? s.color}>{s.label}</Tag>; }
        },
        { title: 'Giá trị ĐH', dataIndex: 'total_amount', align: 'right' as const, width: 140,
            render: (v: any, r: any) => (
                <div>
                    <span style={{ fontWeight: 600 }}>{Number(v).toLocaleString()}</span>
                    {Number(r.returned_amount || 0) > 0 && (
                        <div style={{ fontSize: 11, color: '#d46b08' }}>
                            Trả hàng: -{Number(r.returned_amount).toLocaleString()}
                        </div>
                    )}
                </div>
            )
        },
        { title: <span style={{ color: '#389e0d' }}>Thực thu</span>, dataIndex: 'real_income', align: 'right' as const, width: 135,
            render: (v: any, r: any) => (
                <div>
                    <b style={{ color: '#389e0d' }}>{Number(v).toLocaleString()}</b>
                    {(Number(r.refunded_amount || 0) + Number(r.credited_amount || 0)) > 0 && (
                        <div style={{ fontSize: 11, color: '#cf1322' }}>
                            Hoàn/Credit: -{(Number(r.refunded_amount || 0) + Number(r.credited_amount || 0)).toLocaleString()}
                        </div>
                    )}
                </div>
            )
        },
        { title: 'Dự toán gốc', dataIndex: 'confirmed_estimate', align: 'right' as const, width: 155,
            render: (v: any) => v ? <span>{v.total?.toLocaleString('vi-VN') ?? '—'} · {v.label}</span> : '—'
        },
        { title: <span style={{ color: '#fa8c16' }}>Tổng Chi Dự Kiến</span>, dataIndex: 'expected_cost', align: 'right' as const, width: 140,
            render: (_: any, r: any) => {
                if (r.expected_bom_cost == null && r.expected_stock_cost == null && r.expected_routing_cost == null && r.expected_logistic_cost == null) {
                    return '—';
                }
                const total = Number(r.expected_bom_cost||0) + Number(r.expected_stock_cost||0) + Number(r.expected_routing_cost||0) + Number(r.expected_logistic_cost||0);
                return (
                    <Tooltip color="#fff" title={
                        <div style={{ color: '#333', fontSize: 13, minWidth: 150 }}>
                            <div style={{ fontWeight: 'bold', marginBottom: 4 }}>Chi tiết dự kiến:</div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#888' }}>- NPL:</span> <b style={{ color: '#fa8c16' }}>{r.expected_bom_cost != null ? Number(r.expected_bom_cost).toLocaleString() : '—'}</b></div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#888' }}>- Hàng có sẵn:</span> <b style={{ color: '#fa8c16' }}>{r.expected_stock_cost != null ? Number(r.expected_stock_cost).toLocaleString() : '—'}</b></div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#888' }}>- Gia công:</span> <b style={{ color: '#fa8c16' }}>{r.expected_routing_cost != null ? Number(r.expected_routing_cost).toLocaleString() : '—'}</b></div>
                            <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#888' }}>- Logistics:</span> <b style={{ color: '#fa8c16' }}>{r.expected_logistic_cost != null ? Number(r.expected_logistic_cost).toLocaleString() : '—'}</b></div>
                        </div>
                    }>
                        <b style={{ color: '#fa8c16', cursor: 'help' }}>{total.toLocaleString()} · ước tính lại</b>
                    </Tooltip>
                );
            }
        },
        { title: <span style={{ color: '#cf1322' }}>Thực chi</span>, dataIndex: 'real_expense', align: 'right' as const, width: 135,
            render: (v: any, r: any) => v != null ? (
                <div>
                    <b style={{ color: '#cf1322' }}>{Number(v).toLocaleString()}</b>
                    {Number(r.reversed_cogs || 0) > 0 && (
                        <div style={{ fontSize: 11, color: '#389e0d' }}>
                            Đảo GV: -{Number(r.reversed_cogs).toLocaleString()}
                        </div>
                    )}
                </div>
            ) : '—'
        },
        { title: 'LN dự kiến (ước tính lại)', dataIndex: 'expected_profit', align: 'right' as const, width: 120,
            render: (v: any) => v != null ? <b style={{ color: Number(v) >= 0 ? '#389e0d' : '#cf1322', fontSize: 14 }}>{Number(v).toLocaleString()}</b> : '—'
        },
        { title: 'LN Thực tế', dataIndex: 'profit', align: 'right' as const, width: 120,
            render: (v: any) => v != null ? <b style={{ color: Number(v) >= 0 ? '#389e0d' : '#cf1322', fontSize: 14 }}>{Number(v).toLocaleString()}</b> : '—'
        },
        { title: <Tooltip title="Biên LN = Lợi nhuận / Thực thu × 100">Biên LN (%)</Tooltip>, dataIndex: 'margin', align: 'right' as const, width: 100,
            render: (v: any, r: any) => {
                const val = Number(v);
                if (v == null || r.profit == null || Number(r.real_income) === 0) return <span style={{ color: '#bbb' }}>—</span>;
                return <b style={{ color: val >= 20 ? '#389e0d' : val >= 0 ? '#d48806' : '#cf1322' }}>{val.toFixed(1)}%</b>;
            }
        },
    ];

    // Columns cho bảng chi tiết Thu/Chi trong expandable row
    const columnsTransDetail = [
        { title: 'Ngày', dataIndex: 'date', width: 100, render: (t: any) => dayjs(t).format('DD/MM/YYYY') },
        { title: 'Mã GD', dataIndex: 'id', width: 70, render: (v: any) => <span style={{ color: '#888' }}>#{v}</span> },
        { title: 'Diễn giải', dataIndex: 'description', ellipsis: true, render: (t: any) => t || <span style={{ color: '#bbb' }}>—</span> },
        { title: 'Danh mục', dataIndex: 'category_name', width: 120,
            render: (t: any, r: any) => t ? <Tag color={r.category_color || 'default'}>{t}</Tag> : <span style={{ color: '#bbb' }}>—</span>
        },
        { title: 'Đối tác', dataIndex: 'partner_name', width: 140, ellipsis: true },
        { title: 'Tổng phiếu', dataIndex: 'amount', align: 'right' as const, width: 120,
            render: (v: any) => <span style={{ color: '#888' }}>{Number(v).toLocaleString()}</span>
        },
        { title: 'Phân bổ SO', dataIndex: 'allocated_amount', align: 'right' as const, width: 120,
            render: (v: any, r: any) => <b style={{ color: r.type === 'INCOME' ? '#389e0d' : '#cf1322' }}>{Number(v).toLocaleString()}</b>
        },
        { title: '', key: 'action', width: 50, align: 'center' as const,
            render: (_: any, r: any) => (
                <Tooltip title="Xem chi tiết phiếu">
                    <Button type="link" size="small" icon={<EyeOutlined />} onClick={() => setSelectedTransaction(r)} />
                </Tooltip>
            )
        },
    ];

    const columnsCat = [
        { title: 'Tên danh mục', dataIndex: 'name', render: (t: any, r: any) => <Tag color={r.color}>{t}</Tag> },
        { title: 'Loại', dataIndex: 'type', render: (t: string) => t === 'INCOME' ? <Tag color="green">Khoản Thu</Tag> : <Tag color="red">Khoản Chi</Tag> },
        { title: 'Mô tả', dataIndex: 'description' },
        {
            title: '', key: 'act', align: 'right' as const,
            render: (_: any, r: any) => (
                <Space>
                    {/* Nút Edit */}
                    {canUpdate && <Button size="small" icon={<EditOutlined />} onClick={() => handleEditCat(r)} />}
                    {/* Nút Delete */}
                    {canDelete && <Popconfirm title={`Xóa danh mục thu chi ${r.name}? Thao tác không thể hoàn tác.`} onConfirm={() => handleDelete('categories', r.id)}>
                        <Button size="small" danger icon={<DeleteOutlined />} />
                    </Popconfirm>}
                </Space>
            )
        }
    ];

    // --- EXPENSE & LOGISTICS COMPUTATIONS ---
    const draftExpenses = useMemo(() => transactions.filter(t => t.type === 'EXPENSE' && t.status === 'DRAFT'), [transactions]);
    const draftExpenseTotal = useMemo(() => draftExpenses.reduce((sum, t) => sum + Number(t.amount || 0), 0), [draftExpenses]);

    const logisticsExpenses = useMemo(() => transactions.filter(t => 
        t.type === 'EXPENSE' && 
        (t.reference_type === 'SHIPPING' || (t.category?.name || '').toLowerCase().includes('vận chuyển') || (t.category?.name || '').toLowerCase().includes('logistic'))
    ), [transactions]);
    const logisticsExpenseTotal = useMemo(() => logisticsExpenses.reduce((sum, t) => sum + Number(t.amount || 0), 0), [logisticsExpenses]);

    const completedExpenses = useMemo(() => transactions.filter(t => t.type === 'EXPENSE' && t.status !== 'DRAFT' && t.status !== 'CANCELLED'), [transactions]);

    // --- FILTER ---
    const [searchText, setSearchText] = useState('');

    const filteredTransactions = transactions.filter(t => {
        if (!searchText) return true;
        const s = searchText.toLowerCase();
        const refCustName = getCustomerNameByOrderCode(t.reference_code);
        return (
            t.description?.toLowerCase().includes(s) ||
            t.partner_name?.toLowerCase().includes(s) ||
            t.reference_code?.toLowerCase().includes(s) ||
            (refCustName && refCustName.toLowerCase().includes(s)) ||
            t.category?.name?.toLowerCase().includes(s)
        );
    });

    const filteredExpenseTransactions = useMemo(() => {
        return transactions.filter(t => {
            if (t.type !== 'EXPENSE') return false;
            
            if (searchText) {
                const s = searchText.toLowerCase();
                const refCustName = getCustomerNameByOrderCode(t.reference_code);
                const matches = (
                    t.description?.toLowerCase().includes(s) ||
                    t.partner_name?.toLowerCase().includes(s) ||
                    t.reference_code?.toLowerCase().includes(s) ||
                    (refCustName && refCustName.toLowerCase().includes(s)) ||
                    t.category?.name?.toLowerCase().includes(s)
                );
                if (!matches) return false;
            }

            if (expenseStatusFilter === 'DRAFT') return t.status === 'DRAFT';
            if (expenseStatusFilter === 'COMPLETED') return t.status === 'COMPLETED' || (!t.status && t.status !== 'DRAFT');
            if (expenseStatusFilter === 'LOGISTICS') {
                return t.reference_type === 'SHIPPING' || (t.category?.name || '').toLowerCase().includes('vận chuyển') || (t.category?.name || '').toLowerCase().includes('logistic');
            }
            if (expenseStatusFilter === 'ACCOUNTING') return !!t.is_accounting;

            return true;
        });
    }, [transactions, searchText, expenseStatusFilter, linkedOrders, customers]);

    const filteredSOProfitData = soProfitData.filter(so => {
        if (!searchText) return true;
        const s = searchText.toLowerCase();
        return (
            so.order_code?.toLowerCase().includes(s) ||
            so.customer_name?.toLowerCase().includes(s)
        );
    });

    return (
        <div style={{ paddingBottom: 20 }}>
            {/* INLINE STYLE FOR DRAFT ROWS */}
            <style>{`
                .draft-expense-row { background-color: #fffdf5 !important; }
                .draft-expense-row:hover > td { background-color: #fff7e6 !important; }
            `}</style>

            {/* TOP CARDS - 5 SLEEK METRICS */}
            <div style={{ overflowX: isMobile ? 'auto' : 'visible', marginBottom: 16 }}>
                <Row gutter={[isMobile ? 8 : 12, 8]} wrap={!isMobile} style={{ flexWrap: isMobile ? 'nowrap' : 'wrap', minWidth: isMobile ? 760 : 'auto' }}>
                    <Col flex={isMobile ? '160px' : 1}>
                        <Card bordered={false} bodyStyle={{ padding: isMobile ? '10px 12px' : '14px 18px' }} style={{ background: 'linear-gradient(135deg, #237804 0%, #52c41a 100%)', borderRadius: 8, boxShadow: '0 2px 8px rgba(35,120,4,0.15)' }}>
                            <Statistic 
                                title={<span style={{ color: 'rgba(255,255,255,0.85)', fontSize: isMobile ? 12 : 13 }}>{`Tổng Thu${summaryMonthLabel}`}</span>} 
                                value={summary.income} 
                                precision={0} 
                                valueStyle={{ color: '#fff', fontWeight: 'bold', fontSize: isMobile ? 16 : 22 }} 
                                prefix={<ArrowUpOutlined />} 
                            />
                        </Card>
                    </Col>
                    <Col flex={isMobile ? '160px' : 1}>
                        <Card bordered={false} bodyStyle={{ padding: isMobile ? '10px 12px' : '14px 18px' }} style={{ background: 'linear-gradient(135deg, #a8071a 0%, #f5222d 100%)', borderRadius: 8, boxShadow: '0 2px 8px rgba(168,7,26,0.15)' }}>
                            <Statistic 
                                title={<span style={{ color: 'rgba(255,255,255,0.85)', fontSize: isMobile ? 12 : 13 }}>{`Tổng Chi${summaryMonthLabel}`}</span>} 
                                value={summary.expense} 
                                precision={0} 
                                valueStyle={{ color: '#fff', fontWeight: 'bold', fontSize: isMobile ? 16 : 22 }} 
                                prefix={<ArrowDownOutlined />} 
                            />
                        </Card>
                    </Col>
                    <Col flex={isMobile ? '180px' : 1}>
                        <Card 
                            bordered={false} 
                            bodyStyle={{ padding: isMobile ? '10px 12px' : '14px 18px', cursor: 'pointer' }} 
                            style={{ 
                                background: 'linear-gradient(135deg, #d46b08 0%, #fa8c16 100%)', 
                                borderRadius: 8, 
                                boxShadow: '0 2px 8px rgba(212,107,8,0.2)',
                                border: expenseStatusFilter === 'DRAFT' && activeTab === 'EXPENSE' ? '2px solid #fff' : undefined
                            }}
                            onClick={() => {
                                setActiveTab('EXPENSE');
                                setExpenseStatusFilter('DRAFT');
                            }}
                        >
                            <Statistic 
                                title={<span style={{ color: 'rgba(255,255,255,0.95)', fontSize: isMobile ? 12 : 13, fontWeight: 500 }}>Chờ Duyệt Chi ({draftExpenses.length} nháp)</span>} 
                                value={draftExpenseTotal} 
                                precision={0} 
                                valueStyle={{ color: '#fff', fontWeight: 'bold', fontSize: isMobile ? 16 : 22 }} 
                                prefix={<ClockCircleOutlined />} 
                            />
                        </Card>
                    </Col>
                    <Col flex={isMobile ? '180px' : 1}>
                        <Card 
                            bordered={false} 
                            bodyStyle={{ padding: isMobile ? '10px 12px' : '14px 18px', cursor: 'pointer' }} 
                            style={{ 
                                background: 'linear-gradient(135deg, #0958d9 0%, #272F72 100%)', 
                                borderRadius: 8, 
                                boxShadow: '0 2px 8px rgba(9,88,217,0.2)',
                                border: expenseStatusFilter === 'LOGISTICS' && activeTab === 'EXPENSE' ? '2px solid #fff' : undefined
                            }}
                            onClick={() => {
                                setActiveTab('EXPENSE');
                                setExpenseStatusFilter('LOGISTICS');
                            }}
                        >
                            <Statistic 
                                title={<span style={{ color: 'rgba(255,255,255,0.95)', fontSize: isMobile ? 12 : 13, fontWeight: 500 }}>Cước Vận Chuyển ({logisticsExpenses.length})</span>} 
                                value={logisticsExpenseTotal} 
                                precision={0} 
                                valueStyle={{ color: '#fff', fontWeight: 'bold', fontSize: isMobile ? 16 : 22 }} 
                                prefix={<TruckOutlined />} 
                            />
                        </Card>
                    </Col>
                    {summary.balance !== null && <Col flex={isMobile ? '160px' : 1}>
                        <Card bordered={false} bodyStyle={{ padding: isMobile ? '10px 12px' : '14px 18px' }} style={{ background: 'linear-gradient(135deg, #08979c 0%, #13c2c2 100%)', borderRadius: 8, boxShadow: '0 2px 8px rgba(8,151,156,0.15)' }}>
                            <Statistic 
                                title={<span style={{ color: 'rgba(255,255,255,0.85)', fontSize: isMobile ? 12 : 13 }}>Số Dư Quỹ TM</span>} 
                                value={summary.balance} 
                                precision={0} 
                                valueStyle={{ color: '#fff', fontWeight: 'bold', fontSize: isMobile ? 16 : 22 }} 
                                prefix={<BankOutlined />} 
                            />
                        </Card>
                    </Col>}
                </Row>
            </div>

            <Card
                bodyStyle={{ padding: isMobile ? '8px 12px' : undefined }}
                title={<span style={{ fontSize: isMobile ? 14 : 16 }}><WalletOutlined /> Tài Chính</span>}
                extra={
                    isMobile ? (
                        <Space size={4}>
                            <DatePicker picker="month" value={filterMonth} onChange={v => v && setFilterMonth(v)} allowClear={false} style={{ width: 100 }} />
                            <Button icon={<ReloadOutlined />} onClick={fetchData} />
                        </Space>
                    ) : (
                        <div style={{ display: 'flex', gap: 10 }}>
                            {activeTab !== 'REPORT' && (
                                <>
                                    <Input prefix={<SearchOutlined />} placeholder="Tìm kiếm..." value={searchText} onChange={e => setSearchText(e.target.value)} style={{ width: 200 }} allowClear />
                                    <DatePicker picker="month" value={filterMonth} onChange={v => v && setFilterMonth(v)} allowClear={false} />
                                </>
                            )}
                            <Select
                                value={pageSize}
                                style={{ width: 110 }}
                                onChange={(v) => setPageSize(v)}
                                options={[
                                    { value: 10, label: '10 dòng' },
                                    { value: 20, label: '20 dòng' },
                                    { value: 50, label: '50 dòng' },
                                    { value: 100, label: '100 dòng' },
                                    { value: 999999, label: 'Tất cả' },
                                ]}
                            />
                            <Button icon={<ReloadOutlined />} onClick={fetchData} />
                        </div>
                    )
                }
            >
                <Tabs activeKey={activeTab} onChange={setActiveTab} type="card" items={[
                    {
                        key: 'INCOME',
                        label: <span><ArrowUpOutlined /> Thu</span>,
                        children: (
                            <>
                                <div style={{ marginBottom: 16, textAlign: 'right' }}>
                                    <Button type={pendingOnly ? 'primary' : 'default'} aria-pressed={pendingOnly} style={{ marginRight: 8 }}
                                        onClick={() => setPendingOnly(value => !value)}>Chờ xác nhận ({transactions.filter(isPendingReceipt).length})</Button>
                                    {canCreate && <Button type="primary" icon={<PlusOutlined />} onClick={() => { formTrans.resetFields(); formTrans.setFieldsValue({ type: 'INCOME', cash_account_id: pickDefaultCashAccountId(cashAccounts) }); setIsTransModalOpen(true) }}>Tạo Phiếu Thu</Button>}
                                </div>
                                <Table
                                    dataSource={filteredTransactions.filter(t => t.type === 'INCOME' && (!pendingOnly || isPendingReceipt(t)))}
                                    columns={columnsTrans('INCOME')}
                                    scroll={{ x: 1530 }}
                                    rowKey="id" loading={loading}
                                    pagination={pageSize >= 999999 ? false : { pageSize: pageSize, showSizeChanger: false }}
                                />
                            </>
                        )
                    },
                    {
                        key: 'EXPENSE',
                        label: (
                            <span>
                                <ArrowDownOutlined /> Chi
                                {draftExpenses.length > 0 && (
                                    <Badge 
                                        count={draftExpenses.length} 
                                        style={{ marginLeft: 6, backgroundColor: '#fa8c16' }} 
                                        title={`${draftExpenses.length} phiếu chi nháp chờ duyệt`}
                                    />
                                )}
                            </span>
                        ),
                        children: (
                            <>
                                <div style={{ 
                                    marginBottom: 16, 
                                    display: 'flex', 
                                    justifyContent: 'space-between', 
                                    alignItems: 'center', 
                                    flexWrap: 'wrap', 
                                    gap: 12,
                                    background: '#fafafa',
                                    padding: '10px 14px',
                                    borderRadius: 8,
                                    border: '1px solid #f0f0f0'
                                }}>
                                    <Space wrap size="middle">
                                        <span style={{ fontWeight: 600, color: '#595959', fontSize: 13 }}>Lọc trạng thái:</span>
                                        <Segmented
                                            value={expenseStatusFilter}
                                            onChange={(val: any) => setExpenseStatusFilter(val)}
                                            options={[
                                                { label: `Tất cả (${transactions.filter(t => t.type === 'EXPENSE').length})`, value: 'ALL' },
                                                { 
                                                    label: (
                                                        <Space size={4}>
                                                            <ClockCircleOutlined style={{ color: '#fa8c16' }} />
                                                            <span>Chờ duyệt (Nháp)</span>
                                                            {draftExpenses.length > 0 && <Badge count={draftExpenses.length} style={{ backgroundColor: '#fa8c16' }} />}
                                                        </Space>
                                                    ), 
                                                    value: 'DRAFT' 
                                                },
                                                { 
                                                    label: (
                                                        <Space size={4}>
                                                            <CheckCircleOutlined style={{ color: '#52c41a' }} />
                                                            <span>Đã chi ({completedExpenses.length})</span>
                                                        </Space>
                                                    ), 
                                                    value: 'COMPLETED' 
                                                },
                                                { 
                                                    label: (
                                                        <Space size={4}>
                                                            <TruckOutlined style={{ color: '#272F72' }} />
                                                            <span>Vận chuyển ({logisticsExpenses.length})</span>
                                                        </Space>
                                                    ), 
                                                    value: 'LOGISTICS' 
                                                },
                                                { 
                                                    label: (
                                                        <Space size={4}>
                                                            <FileTextOutlined style={{ color: '#722ed1' }} />
                                                            <span>Đã hạch toán</span>
                                                        </Space>
                                                    ), 
                                                    value: 'ACCOUNTING' 
                                                },
                                            ]}
                                        />
                                    </Space>
                                    {canCreate && (
                                        <Space>
                                            <DocumentScanButton
                                                kind="expense_invoice"
                                                moduleCode="FINANCE"
                                                buttonText="Quét Hoá Đơn Chi Phí"
                                                onSuccess={(scanRes) => {
                                                    setAiScanData(scanRes);
                                                    setIsAiScanModalOpen(true);
                                                }}
                                            />
                                            <Button 
                                                type="primary" 
                                                danger 
                                                icon={<PlusOutlined />} 
                                                onClick={() => { formTrans.resetFields(); formTrans.setFieldsValue({ type: 'EXPENSE', cash_account_id: pickDefaultCashAccountId(cashAccounts) }); setIsTransModalOpen(true) }}
                                            >
                                                Tạo Phiếu Chi
                                            </Button>
                                        </Space>
                                    )}
                                </div>
                                <Table
                                    dataSource={filteredExpenseTransactions}
                                    columns={columnsTrans('EXPENSE')}
                                    scroll={{ x: 1480 }}
                                    rowKey="id" 
                                    loading={loading}
                                    pagination={pageSize >= 999999 ? false : { pageSize: pageSize, showSizeChanger: false }}
                                    rowClassName={(record) => record.status === 'DRAFT' ? 'draft-expense-row' : ''}
                                />
                            </>
                        )
                    },
                    {
                        key: 'REPORT',
                        label: <span><PieChartOutlined /> Báo Cáo & Thống Kê</span>,
                        children: (
                            <div style={{ padding: 10 }}>
                                {/* TOOLBAR */}
                                <div style={{ marginBottom: 20, display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center', background: '#fff', padding: '12px 20px', borderRadius: 12, boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
                                    <Space size={isMobile ? "small" : "large"} wrap>
                                        <div>
                                            <span style={{ marginRight: 8, fontWeight: 500 }}>Xem theo:</span>
                                            <Segmented options={[{ label: 'Tháng', value: 'MONTH' }, { label: 'Năm', value: 'YEAR' }]} value={reportType} onChange={(v: any) => setReportType(v)} />
                                        </div>
                                        <DatePicker
                                            picker={reportType === 'MONTH' ? 'month' : 'year'}
                                            value={reportFilter}
                                            onChange={v => v && setReportFilter(v)}
                                            allowClear={false}
                                            style={{ minWidth: 120 }}
                                        />
                                        <Button type="primary" onClick={fetchReport} icon={<ReloadOutlined />}>Tải dữ liệu</Button>
                                    </Space>
                                    <Tooltip title={!reportData.transactions.length ? 'Chưa có giao dịch để xuất' : undefined}>
                                        <Button disabled={!reportData.transactions.length} onClick={() =>
                                            exportFinanceReport(reportData).catch(() => message.error('Lỗi xuất báo cáo Excel'))
                                        }>Xuất Excel</Button>
                                    </Tooltip>
                                </div>

                                {/* SUMMARY CARDS */}
                                <Row gutter={[24, 12]} style={{ marginBottom: 24 }}>
                                    <Col xs={24} md={8}>
                                        <Card bordered={false} style={{ borderRadius: 12, boxShadow: '0 4px 12px rgba(63, 134, 0, 0.1)' }}>
                                            <Statistic
                                                title={<span style={{ fontWeight: 600, color: '#555' }}>Tổng Thu (Hạch toán)</span>}
                                                value={reportData.summary.income}
                                                precision={0}
                                                valueStyle={{ color: '#3f8600', fontWeight: 'bold', fontSize: 24 }}
                                                prefix={<ArrowUpOutlined />}
                                            />
                                        </Card>
                                    </Col>
                                    <Col xs={24} md={8}>
                                        <Card bordered={false} style={{ borderRadius: 12, boxShadow: '0 4px 12px rgba(207, 19, 34, 0.1)' }}>
                                            <Statistic
                                                title={<span style={{ fontWeight: 600, color: '#555' }}>Tổng Chi (Hạch toán)</span>}
                                                value={reportData.summary.expense}
                                                precision={0}
                                                valueStyle={{ color: '#cf1322', fontWeight: 'bold', fontSize: 24 }}
                                                prefix={<ArrowDownOutlined />}
                                            />
                                        </Card>
                                    </Col>
                                    <Col xs={24} md={8}>
                                        <Card bordered={false} style={{ borderRadius: 12, boxShadow: '0 4px 12px rgba(24, 144, 255, 0.1)' }}>
                                            <Statistic
                                                title={<span style={{ fontWeight: 600, color: '#555' }}>Lợi Nhuận Thuần</span>}
                                                value={reportData.summary.profit}
                                                precision={0}
                                                valueStyle={{ color: reportData.summary.profit >= 0 ? '#3f8600' : '#cf1322', fontWeight: 'bold', fontSize: 24 }}
                                                prefix={<WalletOutlined />}
                                            />
                                        </Card>
                                    </Col>
                                </Row>

                                {/* CHARTS SECTION */}
                                <Row gutter={[24, 12]} style={{ marginBottom: 24 }}>
                                    {reportType === 'MONTH' ? (
                                        <>
                                            <Col xs={24} md={12}>
                                                <Card title="Cơ cấu Khoản Thu (Theo Danh mục)" bordered={false} style={{ borderRadius: 12 }}>
                                                    <Pie
                                                        data={reportData.transactions.filter((t: any) => t.type === 'INCOME').reduce((acc: any[], t: any) => {
                                                            const cat = t.category?.name || 'Khác';
                                                            const existing = acc.find(i => i.type === cat);
                                                            if (existing) existing.value += Number(t.amount);
                                                            else acc.push({ type: cat, value: Number(t.amount) });
                                                            return acc;
                                                        }, [])}
                                                        angleField="value"
                                                        colorField="type"
                                                        scale={{ color: { range: brandChartPalette } }}
                                                        radius={0.8}
                                                        innerRadius={0.6}
                                                        label={{ text: 'value', style: { fontWeight: 'bold' } }}
                                                        legend={{ color: { position: 'bottom' } }}
                                                        height={300}
                                                    />
                                                </Card>
                                            </Col>
                                            <Col xs={24} md={12}>
                                                <Card title="Cơ cấu Khoản Chi (Theo Danh mục)" bordered={false} style={{ borderRadius: 12 }}>
                                                    <Pie
                                                        data={reportData.transactions.filter((t: any) => t.type === 'EXPENSE').reduce((acc: any[], t: any) => {
                                                            const cat = t.category?.name || 'Khác';
                                                            const existing = acc.find(i => i.type === cat);
                                                            if (existing) existing.value += Number(t.amount);
                                                            else acc.push({ type: cat, value: Number(t.amount) });
                                                            return acc;
                                                        }, [])}
                                                        angleField="value"
                                                        colorField="type"
                                                        scale={{ color: { range: brandChartPalette } }}
                                                        radius={0.8}
                                                        innerRadius={0.6}
                                                        label={{ text: 'value', style: { fontWeight: 'bold' } }}
                                                        legend={{ color: { position: 'bottom' } }}
                                                        height={300}
                                                    />
                                                </Card>
                                            </Col>
                                        </>
                                    ) : (
                                        <Col span={24}>
                                            <Card title="Biểu đồ Thu / Chi theo Tháng" bordered={false} style={{ borderRadius: 12 }}>
                                                <Column
                                                    data={reportData.transactions.reduce((acc: any[], t: any) => {
                                                        const month = vnCalendarDay(t.date).format('MM/YYYY');
                                                        const type = t.type === 'INCOME' ? 'Thu' : 'Chi';

                                                        // Chart expects array of objects
                                                        // We need robust aggregations here.
                                                        // But wait, reportData.transactions contains ALL transactions for the selected YEAR.

                                                        const existing = acc.find(i => i.month === month && i.type === type);
                                                        if (existing) existing.value += Number(t.amount);
                                                        else acc.push({ month, type, value: Number(t.amount) });
                                                        return acc;
                                                    }, []).sort((a: any, b: any) => {
                                                        // Sort by month
                                                        const [m1] = a.month.split('/');
                                                        const [m2] = b.month.split('/');
                                                        return Number(m1) - Number(m2);
                                                    })}
                                                    xField="month"
                                                    yField="value"
                                                    colorField="type"
                                                    group={true}
                                                    columnWidthRatio={0.6}
                                                    scale={{ color: { domain: ['Thu', 'Chi'], range: ['#52c41a', '#f5222d'] } }}
                                                    axis={{
                                                        y: {
                                                            labelFormatter: (v: number) => `${(Number(v) / 1000000).toFixed(0)}M`,
                                                        },
                                                    }}
                                                    tooltip={{
                                                        items: [
                                                            (d: any) => ({
                                                                name: d.type,
                                                                value: `${Number(d.value).toLocaleString('vi-VN')} ₫`,
                                                            }),
                                                        ],
                                                    }}
                                                    legend={{ color: { position: 'top' } }}
                                                    height={350}
                                                />
                                            </Card>
                                        </Col>
                                    )}
                                </Row>

                                <Divider orientation="left">Chi tiết Giao dịch</Divider>

                                <Table
                                    dataSource={reportData.transactions}
                                    columns={columnsReport}
                                    rowKey="id"
                                    pagination={pageSize >= 999999 ? false : { pageSize: pageSize, showSizeChanger: false }}
                                    summary={() => (
                                        <Table.Summary fixed>
                                            <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 'bold' }}>
                                                <Table.Summary.Cell index={0} colSpan={5}>Tổng Cộng (Lợi nhuận HT)</Table.Summary.Cell>
                                                <Table.Summary.Cell index={1} align="right">
                                                    <span style={{ color: reportData.summary.profit >= 0 ? 'green' : 'red', fontSize: 16 }}>
                                                        {Number(reportData.summary.profit).toLocaleString()}
                                                    </span>
                                                </Table.Summary.Cell>
                                            </Table.Summary.Row>
                                        </Table.Summary>
                                    )}
                                />
                            </div>
                        )
                    },
                    {
                        key: 'CATEGORIES',
                        label: <span><FileTextOutlined /> Danh Mục</span>,
                        children: (
                            <Row gutter={[24, 12]}>
                                <Col xs={24} md={16}>
                                    <Table dataSource={categories} columns={columnsCat} rowKey="id" pagination={false} size="small" />
                                </Col>
                                <Col xs={24} md={8}>
                                    <Card
                                        title={editingCategory ? "Cập nhật Danh mục" : "Thêm Danh mục mới"}
                                        size="small"
                                        style={{ background: editingCategory ? '#fffbe6' : '#f9f9f9', borderColor: editingCategory ? '#ffe58f' : '#f0f0f0' }}
                                        extra={editingCategory && <Button size="small" type="text" danger icon={<CloseOutlined />} onClick={handleCancelEdit}>Hủy</Button>}
                                    >
                                        <Form form={formCat} layout="vertical" onFinish={handleSaveCat}>
                                            <Form.Item name="name" label="Tên danh mục" rules={[{ required: true }]}><Input placeholder="Vd: Tiền điện, Tiếp khách..." /></Form.Item>
                                            <Form.Item name="type" label="Loại" initialValue="EXPENSE"><Radio.Group options={[{ label: 'Thu', value: 'INCOME' }, { label: 'Chi', value: 'EXPENSE' }]} optionType="button" buttonStyle="solid" /></Form.Item>
                                            <Form.Item name="color" label="Màu nhãn"><Input type="color" style={{ width: 50, padding: 0, border: 'none' }} /></Form.Item>
                                            <Form.Item name="description" label="Mô tả"><Input.TextArea rows={2} /></Form.Item>
                                            <Button type="primary" htmlType="submit" block icon={editingCategory ? <EditOutlined /> : <PlusOutlined />}>
                                                {editingCategory ? "Lưu thay đổi" : "Thêm Danh mục"}
                                            </Button>
                                        </Form>
                                    </Card>
                                </Col>
                            </Row>
                        )
                    },
                    {
                        key: 'SO_PROFIT',
                        label: <span><LineChartOutlined /> Lợi Nhuận SO</span>,
                        children: (
                            <div style={{ padding: 10 }}>
                                {/* Summary Cards */}
                                <Row gutter={[16, 12]} style={{ marginBottom: 16 }}>
                                    <Col xs={12} md={6}>
                                        <Card size="small" bordered={false} style={{ background: 'linear-gradient(135deg, #f6ffed 0%, #d9f7be 100%)', borderRadius: 10 }}>
                                            <Statistic title={<span style={{ color: '#389e0d', fontWeight: 600, fontSize: 12 }}>Tổng Thực Thu</span>}
                                                value={filteredSOProfitData.reduce((s, r) => s + Number(r.real_income || 0), 0)}
                                                precision={0} valueStyle={{ color: '#389e0d', fontWeight: 'bold', fontSize: 20 }}
                                                prefix={<ArrowUpOutlined />} />
                                        </Card>
                                    </Col>
                                    <Col xs={12} md={6}>
                                        <Card size="small" bordered={false} style={{ background: 'linear-gradient(135deg, #fff1f0 0%, #ffa39e 100%)', borderRadius: 10 }}>
                                            <Statistic title={<span style={{ color: '#cf1322', fontWeight: 600, fontSize: 12 }}>Tổng Thực Chi</span>}
                                                value={filteredSOProfitData.some(r => r.real_expense != null)
                                                    ? filteredSOProfitData.reduce((s, r) => s + Number(r.real_expense || 0), 0)
                                                    : '—'}
                                                precision={0} valueStyle={{ color: '#cf1322', fontWeight: 'bold', fontSize: 20 }}
                                                prefix={<ArrowDownOutlined />} />
                                        </Card>
                                    </Col>
                                    <Col xs={12} md={6}>
                                        {(() => { 
                                            const hasAnyProfit = filteredSOProfitData.some(r => r.profit != null);
                                            const totalProfit = filteredSOProfitData.reduce((s, r) => s + Number(r.profit || 0), 0); 
                                            return (
                                                <Card size="small" bordered={false} style={{ background: totalProfit >= 0 ? 'linear-gradient(135deg, #e6f7ff 0%, #91d5ff 100%)' : 'linear-gradient(135deg, #fff2e8 0%, #ffbb96 100%)', borderRadius: 10 }}>
                                                    <Statistic title={<span style={{ color: '#272F72', fontWeight: 600, fontSize: 12 }}>Tổng Lợi Nhuận</span>}
                                                        value={hasAnyProfit ? totalProfit : '—'}
                                                        precision={hasAnyProfit ? 0 : undefined} valueStyle={{ color: totalProfit >= 0 ? '#272F72' : '#cf1322', fontWeight: 'bold', fontSize: 20 }}
                                                        prefix={hasAnyProfit ? <WalletOutlined /> : undefined} />
                                                </Card>
                                            ); 
                                        })()}
                                    </Col>
                                    <Col xs={12} md={6}>
                                        <Card size="small" bordered={false} style={{ background: 'linear-gradient(135deg, #f9f0ff 0%, #d3adf7 100%)', borderRadius: 10 }}>
                                            <Statistic title={<span style={{ color: '#722ed1', fontWeight: 600, fontSize: 12 }}>Số đơn hàng</span>}
                                                value={filteredSOProfitData.length}
                                                valueStyle={{ color: '#722ed1', fontWeight: 'bold', fontSize: 20 }}
                                                suffix={<span style={{ fontSize: 14 }}>đơn</span>} />
                                        </Card>
                                    </Col>
                                </Row>

                                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'flex-end' }}>
                                    <Button type="primary" onClick={fetchSOProfit} icon={<ReloadOutlined />} loading={loading}>Tải lại dữ liệu</Button>
                                </div>

                                <Table 
                                    dataSource={filteredSOProfitData} 
                                    columns={columnsSOProfit} 
                                    rowKey="id" 
                                    loading={loading}
                                    pagination={pageSize >= 999999 ? false : { pageSize: pageSize, showSizeChanger: false }}
                                    rowClassName={(r: any) => Number(r.profit) < 0 ? 'so-profit-loss-row' : ''}
                                    expandable={{
                                        expandedRowRender: (record: any) => {
                                            const incomes = record.income_transactions || [];
                                            const expenses = record.expense_transactions || [];
                                            return (
                                                <div style={{ padding: '8px 0' }}>
                                                    {/* KHOẢN THU */}
                                                    <div style={{ marginBottom: 16 }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                                            <Badge status="success" />
                                                            <span style={{ fontWeight: 700, color: '#389e0d', fontSize: 14 }}>KHOẢN THU</span>
                                                            <Tag color="green">{incomes.length} phiếu</Tag>
                                                            <span style={{ marginLeft: 'auto', fontWeight: 700, color: '#389e0d', fontSize: 15 }}>
                                                                ∑ {Number(record.real_income).toLocaleString()} ₫
                                                            </span>
                                                        </div>
                                                        {incomes.length > 0 ? (
                                                            <Table
                                                                dataSource={incomes}
                                                                columns={columnsTransDetail}
                                                                rowKey="id"
                                                                size="small"
                                                                pagination={false}
                                                                style={{ background: '#f6ffed', borderRadius: 8 }}
                                                            />
                                                        ) : (
                                                            <div style={{ padding: '12px 16px', background: '#fafafa', borderRadius: 8, color: '#bbb', fontStyle: 'italic' }}>Chưa có khoản thu nào</div>
                                                        )}
                                                    </div>

                                                    {/* KHOẢN CHI (PHÂN TÍCH CHI PHÍ) */}
                                                    <div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                                                            <Badge status="error" />
                                                            <span style={{ fontWeight: 700, color: '#cf1322', fontSize: 14 }}>PHÂN TÍCH CHI PHÍ</span>
                                                            <Tag color="red">{expenses.length} phiếu</Tag>
                                                            <span style={{ marginLeft: 'auto', fontWeight: 700, color: '#cf1322', fontSize: 15 }}>
                                                                Thực chi: {record.real_expense != null ? Number(record.real_expense).toLocaleString() + ' ₫' : '—'}
                                                            </span>
                                                        </div>

                                                        <Collapse defaultActiveKey={['1', '2', '3', '4', '5']} bordered={false} style={{ background: '#fff1f0', borderRadius: 8 }}>
                                                            <Collapse.Panel header={
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', paddingRight: 16 }}>
                                                                    <b style={{ color: '#cf1322' }}>1. CP Mua Nguyên Vật Liệu (NPL)</b>
                                                                    <span style={{ color: '#cf1322', fontSize: 13 }}>Dự kiến: <b style={{ color: '#fa8c16' }}>{Number(record.expected_bom_cost).toLocaleString()}</b></span>
                                                                </div>
                                                            } key="1" style={{ borderBottom: '1px solid rgba(0,0,0,0.05)' }}>
                                                                {expenses.filter((e:any) => e.expense_group === 'NPL').length > 0 ? (
                                                                    <Table dataSource={expenses.filter((e:any) => e.expense_group === 'NPL')} columns={columnsTransDetail} rowKey="id" size="small" pagination={false} />
                                                                ) : <div style={{ color: '#bbb', fontStyle: 'italic', paddingLeft: 16 }}>Chưa có phiếu chi NPL</div>}
                                                            </Collapse.Panel>

                                                            <Collapse.Panel header={
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', paddingRight: 16 }}>
                                                                    <b style={{ color: '#cf1322' }}>2. CP Hàng Có Sẵn</b>
                                                                    <span style={{ color: '#cf1322', fontSize: 13 }}>Dự kiến: <b style={{ color: '#fa8c16' }}>{Number(record.expected_stock_cost).toLocaleString()}</b></span>
                                                                </div>
                                                            } key="2" style={{ borderBottom: '1px solid rgba(0,0,0,0.05)' }}>
                                                                <div style={{ color: '#888', fontStyle: 'italic', padding: '0 16px' }}>Chi phí này tính từ hàng có sẵn trong kho, không phát sinh phiếu chi mới.</div>
                                                            </Collapse.Panel>

                                                            <Collapse.Panel header={
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', paddingRight: 16 }}>
                                                                    <b style={{ color: '#cf1322' }}>3. CP Gia Công</b>
                                                                    <span style={{ color: '#cf1322', fontSize: 13 }}>Dự kiến: <b style={{ color: '#fa8c16' }}>{Number(record.expected_routing_cost).toLocaleString()}</b></span>
                                                                </div>
                                                            } key="3" style={{ borderBottom: '1px solid rgba(0,0,0,0.05)' }}>
                                                                {expenses.filter((e:any) => e.expense_group === 'ROUTING').length > 0 ? (
                                                                    <Table dataSource={expenses.filter((e:any) => e.expense_group === 'ROUTING')} columns={columnsTransDetail} rowKey="id" size="small" pagination={false} />
                                                                ) : <div style={{ color: '#bbb', fontStyle: 'italic', paddingLeft: 16 }}>Chưa có phiếu chi Gia công</div>}
                                                            </Collapse.Panel>

                                                            <Collapse.Panel header={
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', paddingRight: 16 }}>
                                                                    <b style={{ color: '#cf1322' }}>4. CP Logistics</b>
                                                                    <span style={{ color: '#cf1322', fontSize: 13 }}>Dự kiến: <b style={{ color: '#fa8c16' }}>{Number(record.expected_logistic_cost).toLocaleString()}</b></span>
                                                                </div>
                                                            } key="4" style={{ borderBottom: '1px solid rgba(0,0,0,0.05)' }}>
                                                                {expenses.filter((e:any) => e.expense_group === 'LOGISTIC').length > 0 ? (
                                                                    <Table dataSource={expenses.filter((e:any) => e.expense_group === 'LOGISTIC')} columns={columnsTransDetail} rowKey="id" size="small" pagination={false} />
                                                                ) : <div style={{ color: '#bbb', fontStyle: 'italic', paddingLeft: 16 }}>Chưa có phiếu chi Vận chuyển</div>}
                                                            </Collapse.Panel>

                                                            <Collapse.Panel header={<b style={{ color: '#cf1322' }}>5. CP Khác</b>} key="5">
                                                                {expenses.filter((e:any) => e.expense_group === 'OTHER').length > 0 ? (
                                                                    <Table dataSource={expenses.filter((e:any) => e.expense_group === 'OTHER')} columns={columnsTransDetail} rowKey="id" size="small" pagination={false} />
                                                                ) : <div style={{ color: '#bbb', fontStyle: 'italic', paddingLeft: 16 }}>Chưa có phiếu chi Khác</div>}
                                                            </Collapse.Panel>

                                                            {expenses.filter((e:any) => e.expense_group === 'COGS_REVERSAL').length > 0 && (
                                                                <Collapse.Panel header={<b style={{ color: '#389e0d' }}>6. Đảo giá vốn hàng trả lại</b>} key="6">
                                                                    <Table dataSource={expenses.filter((e:any) => e.expense_group === 'COGS_REVERSAL')} columns={columnsTransDetail} rowKey="id" size="small" pagination={false} />
                                                                </Collapse.Panel>
                                                            )}
                                                        </Collapse>
                                                    </div>
                                                </div>
                                            );
                                        },
                                        rowExpandable: (record: any) => {
                                            const inc = record.income_transactions?.length || 0;
                                            const exp = record.expense_transactions?.length || 0;
                                            return (inc + exp) > 0;
                                        },
                                    }}
                                    summary={() => {
                                        const {
                                            totalOrderValue,
                                            totalConfirmedEstimate,
                                            hasConfirmedEstimate,
                                            totalIncome,
                                            totalExpense,
                                            totalBomCost,
                                            totalStockCost,
                                            totalRoutingCost,
                                            totalLogisticCost,
                                            totalExpected,
                                            totalExpectedProfit,
                                            totalProfit,
                                            totalMargin,
                                        } = summarizeSoProfitRows(filteredSOProfitData);
                                        const hasExpense = filteredSOProfitData.some(r => r.real_expense != null);
                                        const hasProfit = filteredSOProfitData.some(r => r.profit != null);
                                        return (
                                            <Table.Summary fixed>
                                                <Table.Summary.Row style={{ background: '#fafafa', fontWeight: 'bold' }}>
                                                    <Table.Summary.Cell index={0} colSpan={4}>
                                                        <span style={{ fontSize: 14, fontWeight: 700 }}>TỔNG CỘNG ({filteredSOProfitData.length} đơn)</span>
                                                    </Table.Summary.Cell>
                                                    {/* Mỗi ô tổng phải khớp đúng một cột: Giá trị ĐH, Thực thu, Dự toán gốc, Tổng chi dự kiến, Thực chi, LN dự kiến, LN thực tế, Biên LN */}
                                                    <Table.Summary.Cell index={4} align="right">
                                                        <b style={{ fontSize: 14 }}>{totalOrderValue.toLocaleString()}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={5} align="right">
                                                        <b style={{ color: '#389e0d', fontSize: 14 }}>{totalIncome.toLocaleString()}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={6} align="right">
                                                        <b style={{ fontSize: 14 }}>{hasConfirmedEstimate ? totalConfirmedEstimate.toLocaleString() : '—'}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={7} align="right">
                                                        <Tooltip color="#fff" title={
                                                            <div style={{ color: '#333', fontSize: 12 }}>
                                                                <div style={{ color: '#888' }}>- NPL: <b style={{ color: '#fa8c16' }}>{totalBomCost.toLocaleString()}</b></div>
                                                                <div style={{ color: '#888' }}>- Hàng có sẵn: <b style={{ color: '#fa8c16' }}>{totalStockCost.toLocaleString()}</b></div>
                                                                <div style={{ color: '#888' }}>- Gia công: <b style={{ color: '#fa8c16' }}>{totalRoutingCost.toLocaleString()}</b></div>
                                                                <div style={{ color: '#888' }}>- Vận chuyển: <b style={{ color: '#fa8c16' }}>{totalLogisticCost.toLocaleString()}</b></div>
                                                            </div>
                                                        }>
                                                            <b style={{ color: '#fa8c16', fontSize: 14 }}>{totalExpected.toLocaleString()}</b>
                                                        </Tooltip>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={8} align="right">
                                                        <b style={{ color: '#cf1322', fontSize: 14 }}>{hasExpense ? totalExpense.toLocaleString() : '—'}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={9} align="right">
                                                        <b style={{ color: totalExpectedProfit >= 0 ? '#389e0d' : '#cf1322', fontSize: 14 }}>{totalExpectedProfit.toLocaleString()}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={10} align="right">
                                                        <b style={{ color: totalProfit >= 0 ? '#389e0d' : '#cf1322', fontSize: 15 }}>{hasProfit ? totalProfit.toLocaleString() : '—'}</b>
                                                    </Table.Summary.Cell>
                                                    <Table.Summary.Cell index={11} align="right">
                                                        <b style={{ color: totalMargin >= 20 ? '#389e0d' : totalMargin >= 0 ? '#d48806' : '#cf1322' }}>{hasProfit ? totalMargin.toFixed(1) + '%' : '—'}</b>
                                                    </Table.Summary.Cell>
                                                </Table.Summary.Row>
                                            </Table.Summary>
                                        );
                                    }}
                                />

                                {/* STYLE cho dòng lỗ */}
                                <style>{`
                                    .so-profit-loss-row { background: #fff2f0 !important; }
                                    .so-profit-loss-row:hover > td { background: #ffedeb !important; }
                                `}</style>
                            </div>
                        )
                    },
                    ...(canViewPayroll ? [{
                        key: 'PAYROLL',
                        label: 'Chi lương',
                        children: <PayrollPaymentsTab onPaid={fetchData} />,
                    }] : []),
                    // --- TAB HÀNG KHÁCH TRẢ (Kế toán hoàn tiền / ghi có / VAT) ---
                    ...(canViewFinance ? [{
                        key: 'SALES_RETURNS',
                        label: <span><RollbackOutlined /> Hàng Khách Trả <Badge count={pendingReturnCount} offset={[5, 0]} /></span>,
                        children: <FinanceSalesReturnsTab onPendingCountChange={setPendingReturnCount} onSettled={fetchData} />
                    }] : []),
                    // --- TAB TRẢ HÀNG NCC / HOÀN NPL ---
                    ...(canViewFinance ? [{
                        key: 'PURCHASE_RETURNS',
                        label: (
                            <span>
                                <RollbackOutlined /> Trả hàng NCC {pendingPurchaseReturnCount === undefined && purchaseReturnsUnavailableMessage
                                    ? <Tooltip title={purchaseReturnsUnavailableMessage}><span>—</span></Tooltip>
                                    : <Badge count={pendingPurchaseReturnCount} offset={[5, 0]} />}
                            </span>
                        ),
                        children: <PurchaseReturnListPanel mode="FINANCE" onPendingCountChange={setPendingPurchaseReturnCount} onChanged={fetchData} />
                    }] : []),
                    // --- TAB DÒNG TIỀN (quyền FINANCE:view, khớp @Perm ở cash-flow.controller.ts) ---
                    ...(canViewLedger ? [
                        {
                            key: 'LEDGER',
                            label: <span><BankOutlined /> Sổ quỹ</span>,
                            children: <CashLedgerTab accounts={cashAccounts} refreshKey={ledgerRefreshKey} />
                        },
                        {
                            key: 'CASH_ACCOUNTS',
                            label: (
                                <span>
                                    <WalletOutlined /> Quỹ & Phân bổ
                                    {unclassifiedCount === undefined && unclassifiedUnavailableMessage ? (
                                        <Tooltip title={`Giao dịch chưa phân loại: ${unclassifiedUnavailableMessage}`}>
                                            <span style={{ marginLeft: 6 }}>—</span>
                                        </Tooltip>
                                    ) : unclassifiedCount !== undefined && unclassifiedCount > 0 && (
                                        <Badge count={unclassifiedCount} style={{ marginLeft: 6, backgroundColor: '#fa8c16' }} />
                                    )}
                                </span>
                            ),
                            children: (
                                <CashAccountsAndAllocationTab
                                    canCreate={canCreate}
                                    canUpdate={canUpdate}
                                    canDelete={canDelete}
                                    onChanged={fetchData}
                                />
                            )
                        },
                        {
                            key: 'PERIODS',
                            label: <span><LockOutlined /> Đối chiếu & Khóa kỳ</span>,
                            children: (
                                <AccountingPeriodsTab
                                    canUpdate={canUpdate}
                                    canDelete={canDelete}
                                    refreshKey={ledgerRefreshKey}
                                    onChanged={fetchData}
                                />
                            )
                        }
                    ] : []),
                    ...(canViewFinance ? [
                        {
                            key: 'CASHFLOW',
                            label: <span><LineChartOutlined /> Dòng tiền</span>,
                            children: <CashFlowDashboard />
                        },
                        {
                            key: 'CUSTOMER_OPENING',
                            label: <span><AccountBookOutlined /> Công nợ đầu kỳ KH</span>,
                            children: (
                                <CustomerOpeningBalancesTab
                                    customers={customers}
                                    customerState={customerState}
                                    cashAccounts={cashAccounts}
                                    canCreate={canCreate}
                                    canUpdate={canUpdate}
                                    canDelete={canDelete}
                                    onChanged={fetchData}
                                />
                            )
                        }
                    ] : [])
                ]} />
            </Card>

            <Modal title="Hạch Toán Giao Dịch" open={isAccountingModalOpen} onCancel={() => setIsAccountingModalOpen(false)} footer={null}>
                <Form form={formAccounting} layout="vertical" onFinish={handleSaveAccounting}>
                    <Form.Item name="accounting_invoice_code" label="Số Hóa Đơn VAT / Chứng Từ" rules={[{ required: true, message: 'Nhập số hóa đơn' }]}><Input placeholder="VD: 0012345" /></Form.Item>
                    <Form.Item name="accounting_note" label="Ghi chú hạch toán"><Input.TextArea rows={3} /></Form.Item>
                    <Button type="primary" htmlType="submit" block size="large">Lưu Hạch Toán</Button>
                </Form>
            </Modal>

            {/* ... (Keep existing Modal) ... */}
            <Modal title={editingTransaction ? "Cập nhật Giao Dịch" : "Lập Phiếu Thu / Chi"} open={isTransModalOpen} onCancel={() => { if (savingTrans.current) return; setIsTransModalOpen(false); setEditingTransaction(null); formTrans.resetFields(); }} footer={null}>
                <Form
                    form={formTrans}
                    disabled={selected.pending}
                    layout="vertical"
                    onValuesChange={changes => {
                        Object.keys(changes).forEach(key => changedTransactionFields.current.add(key));
                        // Đã sửa tay từng dòng thì cảnh báo của lần tự chia không còn đúng.
                        if ('allocations' in changes) setAllocationPlanNotice(null);
                    }}
                    onFinish={handleSaveTrans} initialValues={{ date: vnCalendarDay(), type: activeTab === 'EXPENSE' ? 'EXPENSE' : 'INCOME' }}>

                    <Form.Item name="type" label="Loại phiếu" rules={[{ required: true }]}>
                        <Radio.Group
                            buttonStyle="solid"
                            onChange={event => {
                                formTrans.setFieldsValue({ category_id: undefined });
                                resetOrderMode(formTrans.getFieldValue('reference_code'), event.target.value);
                            }}
                        >
                            <Radio.Button value="INCOME" style={{ color: 'green' }}>PHIẾU THU (+)</Radio.Button>
                            <Radio.Button value="EXPENSE" style={{ color: 'red' }}>PHIẾU CHI (-)</Radio.Button>
                        </Radio.Group>
                    </Form.Item>

                    {/* SELECT CUSTOMER/SUPPLIER Logic */}
                    <div style={{ background: '#f0f2f5', padding: 12, borderRadius: 6, marginBottom: 16 }}>
                        {currentTransType === 'INCOME' && (
                            <>
                                <Form.Item name="is_retail" valuePropName="checked" style={{ marginBottom: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <input type="checkbox" id="retail" style={{ width: 16, height: 16 }} onChange={e => formTrans.setFieldValue('is_retail', e.target.checked)} />
                                        <label htmlFor="retail" style={{ fontWeight: 500 }}>Khách lẻ / Vãng lai</label>
                                    </div>
                                </Form.Item>
                                {isRetail ? (
                                    <Form.Item name="partner_name" label="Tên khách hàng" rules={[{ required: true, message: 'Nhập tên khách' }]}>
                                        <Input placeholder="Nhập tên khách..." />
                                    </Form.Item>
                                ) : (
                                    <Form.Item name="customer_id" label="Chọn khách hàng từ hệ thống" rules={[{ required: true, message: 'Chọn khách hàng' }]}>
                                        <Select notFoundContent={<EmptyOptionsHint {...customerState} hasOptions={customers.length > 0} label="khách hàng" to="/customers" />} placeholder="Tìm kiếm khách hàng" showSearch optionFilterProp="children">
                                            {customers.map(c => (
                                                <Option key={c.id} value={c.id}>{c.name} ({c.phone})</Option>
                                            ))}
                                        </Select>
                                    </Form.Item>
                                )}
                            </>
                        )}

                        {currentTransType === 'EXPENSE' && (
                            <>
                                <Form.Item name="is_other_expense" valuePropName="checked" style={{ marginBottom: 8 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                        <input type="checkbox" id="other_exp" style={{ width: 16, height: 16 }} onChange={e => formTrans.setFieldValue('is_other_expense', e.target.checked)} />
                                        <label htmlFor="other_exp" style={{ fontWeight: 500 }}>Chi khác / Nội bộ (Không có NCC)</label>
                                    </div>
                                </Form.Item>
                                {isOtherExpense ? (
                                    <Form.Item name="partner_name" label="Tên đơn vị / Người nhận" rules={[{ required: true, message: 'Nhập tên người nhận' }]}>
                                        <Input placeholder="Vd: Điện lực, Tiền nước, Lương..." />
                                    </Form.Item>
                                ) : (
                                    <Form.Item name="supplier_id" label="Chọn Nhà Cung Cấp / NGC" rules={[{ required: true, message: 'Chọn nhà cung cấp' }]}>
                                        <Select notFoundContent={<EmptyOptionsHint {...supplierState} hasOptions={suppliers.length > 0} label="nhà cung cấp" to="/suppliers" />} placeholder="Tìm kiếm NCC" showSearch optionFilterProp="children">
                                            {suppliers.map(s => (
                                                <Option key={s.id} value={s.id}>
                                                    {s.name} - <Tag>{s.type}</Tag>
                                                </Option>
                                            ))}
                                        </Select>
                                    </Form.Item>
                                )}
                            </>
                        )}
                    </div>

                    <Row gutter={16}>
                        <Col span={12}><Form.Item name="date" label="Ngày giao dịch" rules={[{ required: true }]}><DatePicker style={{ width: '100%' }} format="DD/MM/YYYY" /></Form.Item></Col>
                        <Col span={12}>
                            <Form.Item name="amount" label="Số tiền" rules={[{ required: true }]}>
                                <InputNumber
                                    style={{ width: '100%' }}
                                    formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                    addonAfter="₫"
                                    onChange={(v: any) => {
                                        // Nhập số tiền sau khi đã chọn đơn: chia lại phân bổ cho các đơn đã chọn
                                        const codes = formTrans.getFieldValue('reference_code');
                                        const type = formTrans.getFieldValue('type');
                                        const isExternal = !!formTrans.getFieldValue('is_external_order');
                                        if (!isExternal && Array.isArray(codes) && codes.length > 0) {
                                            formTrans.setFieldsValue({ allocations: applyReceiptAllocations(codes, v, type, false) });
                                        } else {
                                            setAllocationPlanNotice(null);
                                        }
                                    }}
                                />
                            </Form.Item>
                        </Col>
                    </Row>

                    {(!editingTransaction || isCashFlowReferenceType(editingTransaction.reference_type)) ? (
                        <Form.Item
                            name="cash_account_id"
                            label="Quỹ / Tài khoản"
                            rules={[{ required: true, message: 'Vui lòng chọn quỹ/tài khoản' }]}
                        >
                            <CashAccountSelect
                                accounts={cashAccounts}
                                accountState={accountState}
                                autoSelectDefault={!editingTransaction}
                                disabled={Boolean(editingTransaction?.is_accounting)}
                            />
                        </Form.Item>
                    ) : (
                        <Form.Item label="Quỹ / Tài khoản">
                            <Tag color="default">Bút toán không dùng tiền — không gán tài khoản quỹ</Tag>
                        </Form.Item>
                    )}

                    {/* --- PROJECT & TASK LINKING --- */}
                    {isProjectsEnabled && (
                    <div style={{ background: '#e6f7ff', padding: 12, borderRadius: 6, marginBottom: 16 }}>
                        <div style={{ fontWeight: 600, marginBottom: 8, color: '#272F72' }}>Gán chi phí / doanh thu (Tùy chọn)</div>
                        <Row gutter={16}>
                            <Col span={12}>
                                <Form.Item name="project_id" label="Thuộc Dự án">
                                    <Select allowClear placeholder="Chọn dự án..." showSearch optionFilterProp="children" onChange={() => formTrans.setFieldsValue({ task_id: undefined })}>
                                        {projects.map(p => <Option key={p.id} value={p.id}>{p.title || p.name}</Option>)}
                                    </Select>
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="task_id" label="Công việc (Task)">
                                    <Select allowClear placeholder="Chọn công việc..." disabled={!selectedProjectId}>
                                        {projectTasks.map((t: any) =>
                                            <Option key={t.id} value={t.id}>{t.title}</Option>
                                        )}
                                    </Select>
                                </Form.Item>
                            </Col>
                        </Row>
                    </div>
                    )}

                    <Form.Item
                        name="category_id"
                        label="Chọn Danh mục (Lọc theo Loại phiếu)"
                        rules={[{ required: true, message: 'Vui lòng chọn danh mục' }]}
                    >
                        <Select
                            placeholder="Chọn danh mục..."
                            notFoundContent={
                                <div style={{ padding: 8, textAlign: 'center' }}>
                                    <div>Chưa có danh mục {currentTransType === 'INCOME' ? 'thu' : 'chi'} nào.</div>
                                    <Button type="link" onClick={() => { setIsTransModalOpen(false); setEditingTransaction(null); setActiveTab('CATEGORIES'); }}>
                                        Mở tab Danh Mục để thêm
                                    </Button>
                                </div>
                            }
                        >
                            {categories
                                .filter(c => c.type === currentTransType)
                                .map(c => (
                                    <Option key={c.id} value={c.id}>
                                        <Tag color={c.color || (c.type === 'INCOME' ? 'green' : 'red')}>{c.name}</Tag>
                                    </Option>
                                ))
                            }
                        </Select>
                    </Form.Item>

                    <Form.Item name="description" label="Diễn giải / Lý do"><Input.TextArea rows={3} /></Form.Item>
                    
                    <div style={{ background: '#f5f5f5', padding: 12, borderRadius: 6, marginBottom: 16 }}>
                        {currentTransType === 'INCOME' && !canLinkReceipt && <div style={{ fontSize: 12, color: '#8c8c8c', marginBottom: 8 }}>Kinh doanh tạo thanh toán cho đơn bán. Kế toán xác nhận trong mục Chờ xác nhận.</div>}
                        <Form.Item name="reference_code" label="Mã tham chiếu (SO, PO, Hợp đồng...)">
                            <Select
                                mode="tags"
                                disabled={!!editingTransaction?.is_external_order}
                                style={{ width: '100%' }}
                                placeholder="Chọn đơn hàng SO hoặc nhập mã (PO, Hợp đồng...)"
                                showSearch
                                filterOption={false}
                                loading={suggestions.loading && canSuggest}
                                onSearch={suggestions.search}
                                popupRender={menu => <>{menu}{canSuggest && suggestions.total > suggestions.pageSize &&
                                    <div onMouseDown={e => e.preventDefault()}>
                                        <Pagination simple current={suggestions.page} pageSize={suggestions.pageSize}
                                            total={suggestions.total} onChange={suggestions.setPage} />
                                    </div>}</>}
                                options={orderOptions(salesOrders, canSuggest ? suggestions.items : []).map(so => {
                                    const custName = getOrderCustomerName(so);
                                    const custPart = custName ? ` - ${custName}` : '';
                                    const amountPart = so.total_amount != null ? ` (${Number(so.total_amount).toLocaleString()} đ)` : '';
                                    return {
                                        value: so.order_code,
                                        label: `${so.order_code}${custPart}${amountPart}` + (so.remaining_amount == null
                                            ? '' : ` - Còn lại: ${Number(so.remaining_amount).toLocaleString()} đ`)
                                    };
                                })}
                                onChange={() => { resetOnLookup.current = true; suggestions.search(''); }}
                            />
                        </Form.Item>
                        {linkedKind && (
                            <Form.Item name="is_external_order" label="Liên kết đơn hàng">
                                <Radio.Group disabled={!!editingTransaction} onChange={event => {
                                    formTrans.setFieldsValue({
                                        allocations: applyReceiptAllocations(
                                            formTrans.getFieldValue('reference_code') || [],
                                            formTrans.getFieldValue('amount'),
                                            formTrans.getFieldValue('type'),
                                            !!event.target.value,
                                        ),
                                    });
                                }}>
                                    <Space direction="vertical">
                                        <Radio value={false} disabled={linkedKind === 'PURCHASE' && currentTransType === 'INCOME'}>
                                            Thanh toán cho đơn (tính vào công nợ)
                                        </Radio>
                                        <Radio value={true}>Thu/chi ngoài gắn đơn (không tính công nợ)</Radio>
                                    </Space>
                                </Radio.Group>
                            </Form.Item>
                        )}
                        {!externalOrder && <Form.List name="allocations">
                            {(fields, { add, remove }) => (
                                <>
                                    {fields.length > 0 && (
                                        <div style={{ marginBottom: 16 }}>
                                            <div style={{ fontWeight: 500, marginBottom: 8 }}>Phân bổ số tiền (Nhập tay nếu cần chỉnh sửa)</div>
                                            {fields.map(({ key, name, ...restField }) => {
                                                const allocItem = formTrans.getFieldValue('allocations')?.[name];
                                                const curRefCode = allocItem?.refCode;
                                                const cust = getCustomerNameByOrderCode(curRefCode);
                                                return (
                                                    <Space key={key} style={{ display: 'flex', marginBottom: 8 }} align="baseline">
                                                        <Form.Item
                                                            {...restField}
                                                            name={[name, 'refCode']}
                                                            rules={[{ required: true, message: 'Thiếu mã' }]}
                                                        >
                                                            <Input placeholder="Mã SO" readOnly />
                                                        </Form.Item>
                                                        {cust && (
                                                            <span style={{ fontSize: 12, color: '#1d39c4', fontWeight: 500, maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={cust}>
                                                                ({cust})
                                                            </span>
                                                        )}
                                                        <Form.Item
                                                            {...restField}
                                                            name={[name, 'amount']}
                                                            rules={[{ required: true, message: 'Thiếu số tiền' }]}
                                                        >
                                                            <InputNumber
                                                                placeholder="Số tiền"
                                                                formatter={(v: any) => `${v}`.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}
                                                                style={{ width: 150 }}
                                                            />
                                                        </Form.Item>
                                                    </Space>
                                                );
                                            })}
                                            {currentTransType === 'INCOME' && (
                                                <div style={{ fontSize: 12, color: '#595959', marginTop: 4 }}>
                                                    Tự chia: trả hết nợ đơn cũ trước. Có thể sửa từng dòng.
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </>
                            )}
                        </Form.List>}
                        {!externalOrder && allocationPlanNotice?.missingDebtInfo && (
                            <Alert
                                type="warning"
                                showIcon
                                style={{ marginTop: 8 }}
                                message={`Thiếu số còn nợ (${allocationPlanNotice.missingDebtCodes.join(', ')}); đang chia theo giá trị đơn. Vui lòng kiểm tra tay.`}
                            />
                        )}
                        {!externalOrder && allocationPlanNotice && allocationPlanNotice.zeroAmountCodes.length > 0 && (
                            <Alert
                                type="info"
                                showIcon
                                style={{ marginTop: 8 }}
                                message={`Đơn chưa được chia tiền (0 đ): ${allocationPlanNotice.zeroAmountCodes.join(', ')}.`}
                            />
                        )}
                        {!externalOrder && allocationPlanNotice && allocationPlanNotice.excessAmount > 0 && allocationPlanNotice.excessTargetCode && (
                            <Alert
                                type="warning"
                                showIcon
                                style={{ marginTop: 8 }}
                                message={`Số tiền thu vượt tổng công nợ ${allocationPlanNotice.excessAmount.toLocaleString()} đ, đang để ở đơn ${allocationPlanNotice.excessTargetCode}. Giảm số tiền trước khi lưu, hoặc mở thanh toán trên đơn để ghi Credit.`}
                            />
                        )}
                    </div>

                    {selected.failed && (
                        <Alert type="warning" showIcon style={{ marginBottom: 12 }}
                            message="Chưa tra được đơn liên kết nên chưa lưu được phiếu."
                            action={<Button size="small" onClick={selected.retry}>Thử lại</Button>} />
                    )}
                    <Button type="primary" htmlType="submit" block size="large" disabled={selected.failed} loading={isSavingTrans}>Lưu Phiếu</Button>
                </Form>
            </Modal>

            {/* MODAL CHI TIẾT TRANSACTION (DEEPLINK) */}
            <Modal
                title={<span><FileTextOutlined style={{ marginRight: 8 }} />Chi tiết Phiếu {selectedTransaction?.type === 'INCOME' ? 'Thu' : 'Chi'} #{selectedTransaction?.id}</span>}
                open={!!selectedTransaction}
                onCancel={closeTransaction}
                footer={[
                    <Button key="close" onClick={closeTransaction}>Đóng</Button>,
                ]}
                width={640}
            >
                {selectedTransaction && (
                    <div>
                        <div style={{ textAlign: 'center', marginBottom: 16, padding: '16px 0', background: selectedTransaction.type === 'INCOME' ? '#f6ffed' : '#fff1f0', borderRadius: 8 }}>
                            <Tag color={selectedTransaction.type === 'INCOME' ? 'green' : 'red'} style={{ fontSize: 14, padding: '4px 16px' }}>
                                {selectedTransaction.type === 'INCOME' ? <><ArrowDownOutlined /> PHIẾU THU</> : <><ArrowUpOutlined /> PHIẾU CHI</>}
                            </Tag>
                            <div style={{ fontSize: 28, fontWeight: 800, color: selectedTransaction.type === 'INCOME' ? '#389e0d' : '#cf1322', marginTop: 8 }}>
                                {Number(selectedTransaction.amount).toLocaleString()} ₫
                            </div>
                            {selectedTransaction.amount !== selectedTransaction.allocated_amount && (
                                <div style={{ color: '#888', fontSize: 13, marginTop: 4 }}>
                                    Phân bổ cho SO này: <b style={{ color: selectedTransaction.type === 'INCOME' ? '#389e0d' : '#cf1322' }}>{Number(selectedTransaction.allocated_amount).toLocaleString()} ₫</b>
                                </div>
                            )}
                        </div>
                        <Descriptions bordered size="small" column={2} labelStyle={{ fontWeight: 600, background: '#fafafa', width: 140 }}>
                            <Descriptions.Item label="Mã giao dịch" span={1}>#{selectedTransaction.id}</Descriptions.Item>
                            <Descriptions.Item label="Ngày" span={1}>{dayjs(selectedTransaction.date).format('DD/MM/YYYY')}</Descriptions.Item>
                            <Descriptions.Item label="Đối tác" span={2}>{selectedTransaction.partner_name || <span style={{ color: '#bbb' }}>—</span>}</Descriptions.Item>
                            <Descriptions.Item label="Diễn giải" span={2}>{selectedTransaction.description || <span style={{ color: '#bbb' }}>—</span>}</Descriptions.Item>
                            <Descriptions.Item label="Danh mục" span={1}>
                                {selectedTransaction.category_name ? <Tag color={selectedTransaction.category_color || 'default'}>{selectedTransaction.category_name}</Tag> : '—'}
                            </Descriptions.Item>
                            <Descriptions.Item label="Mã tham chiếu" span={1}>
                                {renderReferenceCell(selectedTransaction.reference_code, selectedTransaction)}
                            </Descriptions.Item>
                            <Descriptions.Item label="Mã HĐ VAT" span={1}>
                                {selectedTransaction.vat_invoice_code ? <b>{selectedTransaction.vat_invoice_code}</b> : <span style={{ color: '#bbb' }}>Chưa có</span>}
                            </Descriptions.Item>
                            <Descriptions.Item label="Hạch toán" span={1}>
                                {selectedTransaction.is_accounting
                                    ? <Tag icon={<CheckCircleOutlined />} color="success">Đã hạch toán</Tag>
                                    : <Tag icon={<InfoCircleOutlined />} color="default">Chưa HT</Tag>}
                            </Descriptions.Item>
                            {selectedTransaction.accounting_note && (
                                <Descriptions.Item label="Ghi chú HT" span={2}>{selectedTransaction.accounting_note}</Descriptions.Item>
                            )}
                            {selectedTransaction.vat_invoice_url && (
                                <Descriptions.Item label="File HĐ VAT" span={2}>
                                    <Button
                                        type="link"
                                        style={{ padding: 0, height: 'auto' }}
                                        onClick={() => void openFileUrl(selectedTransaction.vat_invoice_url)}
                                    >
                                        Xem file đính kèm
                                    </Button>
                                </Descriptions.Item>
                            )}
                            <Descriptions.Item label="Chứng từ gốc" span={2}>
                                <OriginalDocumentLink resultType="transaction" resultId={selectedTransaction.id} />
                            </Descriptions.Item>
                        </Descriptions>
                    </div>
                )}
            </Modal>

            {/* MODAL DUYỆT PHIẾU CHI NHANH (1-CLICK DRAFT -> COMPLETED) */}
            <Modal
                title={<span><CheckCircleOutlined style={{ color: '#52c41a', marginRight: 8 }} />Duyệt Phiếu Chi {approvingTrans && paymentVoucherNumber(approvingTrans.id, 'EXPENSE')}</span>}
                open={isApproveModalOpen}
                onCancel={() => { if (!pending.has(approvingTrans?.id)) { setIsApproveModalOpen(false); setApprovingTrans(null); } }}
                onOk={() => formApprove.submit()}
                confirmLoading={pending.has(approvingTrans?.id)}
                okText="Xác nhận chi & Hoàn tất"
                okButtonProps={{ style: { background: '#52c41a', borderColor: '#52c41a' } }}
                width={560}
            >
                {approvingTrans && (
                    <Form form={formApprove} layout="vertical" onFinish={handleConfirmApprove}>
                        <div style={{ background: '#fffbe6', border: '1px solid #ffe58f', borderRadius: 8, padding: 12, marginBottom: 16 }}>
                            <Row gutter={12}>
                                <Col span={12}>
                                    <div style={{ color: '#8c8c8c', fontSize: 12 }}>Số tiền chi:</div>
                                    <div style={{ fontSize: 18, fontWeight: 700, color: '#cf1322' }}>
                                        {Number(approvingTrans.amount || 0).toLocaleString()} đ
                                    </div>
                                </Col>
                                <Col span={12}>
                                    <div style={{ color: '#8c8c8c', fontSize: 12 }}>Đơn vị nhận / ĐVVC:</div>
                                    <div style={{ fontWeight: 600 }}>{approvingTrans.partner_name || '-'}</div>
                                </Col>
                            </Row>
                            <div style={{ marginTop: 8, fontSize: 12, color: '#595959' }}>
                                <b>Mục đích / Diễn giải:</b> {approvingTrans.description}
                            </div>
                            {approvingTrans.reference_code && (
                                <div style={{ marginTop: 6, fontSize: 12, color: '#595959' }}>
                                    <b>Mã tham chiếu:</b>
                                    <div style={{ marginTop: 4 }}>
                                        {renderReferenceCell(approvingTrans.reference_code, approvingTrans)}
                                    </div>
                                </div>
                            )}
                        </div>

                        <Row gutter={12}>
                            <Col span={12}>
                                <Form.Item name="date" label="Ngày chi thực tế" rules={[{ required: true, message: 'Chọn ngày chi' }]}>
                                    <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} />
                                </Form.Item>
                            </Col>
                            <Col span={12}>
                                <Form.Item name="paymentMethod" label="Phương thức thanh toán" rules={[{ required: true }]}>
                                    <Select>
                                        <Option value="TIỀN MẶT">Tiền mặt</Option>
                                        <Option value="CHUYỂN KHOẢN">Chuyển khoản</Option>
                                        <Option value="VÍ ĐIỆN TỬ">Ví điện tử</Option>
                                    </Select>
                                </Form.Item>
                            </Col>
                        </Row>

                        <Form.Item
                            name="cash_account_id"
                            label="Quỹ / Tài khoản chi"
                            rules={[{ required: true, message: 'Vui lòng chọn quỹ/tài khoản chi' }]}
                        >
                            <CashAccountSelect accounts={cashAccounts} accountState={accountState} autoSelectDefault />
                        </Form.Item>

                        <Form.Item name="accountingInvoiceCode" label="Số hóa đơn / Phiếu đối soát liên quan">
                            <Input placeholder="VD: HĐ-00129 / DSK-GHTK-T09" />
                        </Form.Item>

                        <Form.Item name="note" label="Ghi chú kế toán khi duyệt">
                            <Input.TextArea rows={2} placeholder="Nhập ghi chú hoặc chứng từ thanh toán..." />
                        </Form.Item>
                    </Form>
                )}
            </Modal>

            {/* MODAL IN PHIẾU THU / CHI A5 CHUẨN KẾ TOÁN */}
            <PaymentVoucherPrintModal
                open={isPrintModalOpen}
                onClose={() => { setIsPrintModalOpen(false); setPrintingTransaction(null); }}
                transaction={printingTransaction}
            />

            {aiScanData && (
                <ScanReviewExpenseModal
                    open={isAiScanModalOpen}
                    onClose={() => setIsAiScanModalOpen(false)}
                    scan={aiScanData}
                    suppliers={suppliers}
                    categories={categories.filter((c: any) => c.type === 'EXPENSE')}
                    onSuccess={() => {
                        setIsAiScanModalOpen(false);
                        fetchData();
                    }}
                />
            )}
        </div>
    );
};

export default FinancePage;
