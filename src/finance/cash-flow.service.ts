import { calculatePurchasePayable } from '../purchasing/purchase-payable.query';
import { SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { Injectable, Inject, Optional, forwardRef } from '@nestjs/common';
import { loadCustomerOpeningOutstanding } from '../customers/customer-opening-balance.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, Not, In } from 'typeorm';
import { Transaction } from './transaction.entity';
import { SalesOrder, PaymentStatus, SalesOrderStatus } from '../sales/sales-order.entity';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { SystemService } from '../system/system.service';
import { CashAccountsService } from './cash-accounts.service';
import { shiftBusinessDate, toBusinessDate, todayVN } from '../common/business-date';
import { loadOrderReceivables, resolveOrderReturnSummaryLoader } from './order-receivable';
import { SalesReturnService } from '../sales/sales-return.service';
import {
    buildCashFlowSqlCondition,
    getActiveCashAccountsInitialBalance,
    isCashFlowTransaction,
} from './cash-account.utils';

export interface CashFlowSummary {
    currentBalance: number | null;
    todayIncome: number | null;
    todayExpense: number | null;
    forecast7Days: number | null;
    receivablesTotal: number;
    payablesTotal: number;
}

export interface CashFlowChartPoint {
    date: string;
    income: number;
    expense: number;
    balance: number;
}

export interface Receivable {
    customer_id: number;
    customer_name: string;
    total_amount: number;
    paid_amount: number;
    remaining: number;
    overdue_count: number;
    orders: { order_code: string; amount: number; remaining: number; delivery_date: Date | string; is_opening_balance?: true }[];
}

export interface Payable {
    supplier_id: number;
    supplier_name: string;
    total_amount: number;
    paid_amount: number;
    remaining: number;
    upcoming_count: number; // POs due within 7 days
    orders: { po_code: string; amount: number; remaining: number }[];
}

export interface CashFlowAlert {
    id: string;
    type: 'LOW_BALANCE' | 'OVERDUE_RECEIVABLE' | 'UPCOMING_PAYABLE' | 'NEGATIVE_FORECAST';
    severity: 'warning' | 'error' | 'info';
    title: string;
    description: string;
    link?: string;
}

export interface CashFlowAlertsWithSources {
    alerts: CashFlowAlert[];
    summary: CashFlowSummary;
    receivables: Receivable[];
    payables: Payable[];
}

@Injectable()
export class CashFlowService {
    constructor(
        @InjectRepository(Transaction) private transRepo: Repository<Transaction>,
        @InjectRepository(SalesOrder) private salesRepo: Repository<SalesOrder>,
        @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturns: Pick<PurchaseReturnsService, 'getSupplierPurchaseBalances'> & Partial<Pick<PurchaseReturnsService, 'getPurchaseReversalBalance'>>,
        @Inject(forwardRef(() => SystemService)) private systemService: SystemService,
        @Optional() private readonly cashAccountsService?: CashAccountsService,
        @Optional() @Inject(forwardRef(() => SalesReturnService)) private readonly salesReturnService?: SalesReturnService,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
    ) { }

    private async forecastPurchases(range: { start: string; end: string }) {
        const balances = await this.purchaseReturns.getSupplierPurchaseBalances(range);
        // The standard forecast covers CONFIRMED, ORDERED and DELIVERED only.
        const manager = this.transRepo.manager;
        if (!manager) return balances;
        const extra = await manager.createQueryBuilder('PurchaseOrder', 'po')
            .leftJoin('po.parent_po', 'pool')
            .select(['po.id', 'po.po_code', 'po.status', 'po.total_amount', 'po.paid_amount'])
            .where('po.type <> :pooled', { pooled: 'POOLED' })
            .andWhere('(po.status = :partial OR (po.status = :draft AND pool.status IN (:...placed)))', {
                partial: 'PARTIAL_DELIVERED', draft: 'DRAFT', placed: ['CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED', 'DELIVERED'],
            })
            .andWhere('COALESCE(po.expected_delivery_date, pool.expected_delivery_date) BETWEEN :start AND :end', range)
            .getMany();
        const counted = new Set(balances.map(order => order.po_code));
        const forecast: Array<{ remaining: number }> = [...balances];
        for (const order of extra) {
            if (counted.has(order.po_code)) continue;
            const amount = Number(order.total_amount);
            const adjustments = order.status === 'PARTIAL_DELIVERED' && amount > Number(order.paid_amount)
                ? await this.purchaseReturns.getPurchaseReversalBalance!(order.id, undefined, true)
                : undefined;
            forecast.push({ remaining: calculatePurchasePayable(
                amount, order.paid_amount, amount, adjustments?.returned_payable_amount ?? 0,
                adjustments?.debt_allocated_payable_amount ?? 0,
            ) });
        }
        return forecast;
    }

    // --- Lấy ngưỡng cảnh báo từ Settings ---
    private async getThreshold(): Promise<number> {
        try {
            const value = await this.systemService.getValue('CASH_FLOW_THRESHOLD');
            return value ? Number(value) : 50000000; // Default 50M
        } catch (e) {
            return 50000000;
        }
    }

    // --- SUMMARY: Quick Stats ---
    async getCashFlowSummary(
        actor?: ScopeActor | null,
        precomputed?: { receivables?: Receivable[]; payables?: Payable[] },
    ): Promise<CashFlowSummary> {
        if (await this.ownerScope?.predicate(actor, 'so')) {
            const [receivables, payables] = await Promise.all([
                precomputed?.receivables ?? this.getReceivables(actor),
                precomputed?.payables ?? this.getPayables(),
            ]);
            return {
                currentBalance: null,
                todayIncome: null,
                todayExpense: null,
                forecast7Days: null,
                receivablesTotal: receivables.reduce((sum, row) => sum + row.remaining, 0),
                payablesTotal: payables.reduce((sum, row) => sum + row.remaining, 0),
            };
        }
        const today = todayVN();

        // 1. Tổng Thu/Chi tất cả thời gian (chỉ giao dịch dòng tiền COMPLETED)
        const totalRaw = await this.transRepo.createQueryBuilder('t')
            .select("SUM(CASE WHEN t.type = 'INCOME' THEN t.amount ELSE 0 END)", 'totalIncome')
            .addSelect("SUM(CASE WHEN t.type = 'EXPENSE' THEN t.amount ELSE 0 END)", 'totalExpense')
            .where('t.status = :status', { status: 'COMPLETED' })
            .andWhere(buildCashFlowSqlCondition('t.reference_type'))
            .getRawOne();
        const totalIncome = Number(totalRaw?.totalIncome || 0);
        const totalExpense = Number(totalRaw?.totalExpense || 0);
        const initialBalance = await getActiveCashAccountsInitialBalance(this.cashAccountsService);
        const currentBalance = initialBalance + totalIncome - totalExpense;

        // 2. Thu/Chi hôm nay (chỉ giao dịch dòng tiền COMPLETED)
        const todayRaw = await this.transRepo.createQueryBuilder('t')
            .select("SUM(CASE WHEN t.type = 'INCOME' THEN t.amount ELSE 0 END)", 'todayIncome')
            .addSelect("SUM(CASE WHEN t.type = 'EXPENSE' THEN t.amount ELSE 0 END)", 'todayExpense')
            .where('t.date = :today', { today })
            .andWhere('t.status = :status', { status: 'COMPLETED' })
            .andWhere(buildCashFlowSqlCondition('t.reference_type'))
            .getRawOne();
        const todayIncome = Number(todayRaw?.todayIncome || 0);
        const todayExpense = Number(todayRaw?.todayExpense || 0);

        // 3. Dự báo 7 ngày (SO sắp đến hạn - PO sắp đến hạn)
        const next7Str = shiftBusinessDate(today, 7);
        const [receivables, committedOrders] = await Promise.all([
            precomputed?.receivables ?? this.getReceivables(actor),
            this.forecastPurchases({ start: today, end: next7Str }),
        ]);
        const expectedIncome = receivables.flatMap(customer => customer.orders)
            .filter(order => {
                if (order.is_opening_balance || !order.delivery_date) return false;
                const date = toBusinessDate(order.delivery_date);
                return date >= today && date <= next7Str;
            })
            .reduce((sum, order) => sum + Math.round(order.remaining * 100), 0) / 100;
        const expectedExpense = committedOrders.reduce((sum, order) => sum + Math.round(order.remaining * 100), 0) / 100;
        const forecast7Days = expectedIncome - expectedExpense;
        const receivablesTotal = receivables.reduce((sum, row) => sum + Math.round(row.remaining * 100), 0) / 100;

        const payablesTotal = precomputed?.payables
            ? precomputed.payables.reduce((sum, row) => sum + Math.round(row.remaining * 100), 0) / 100
            : (await this.purchaseReturns.getSupplierPurchaseBalances())
                .reduce((sum, order) => sum + Math.round(order.remaining * 100), 0) / 100;

        return {
            currentBalance,
            todayIncome,
            todayExpense,
            forecast7Days,
            receivablesTotal,
            payablesTotal
        };
    }

    // --- CHART: Dữ liệu 30 ngày gần nhất ---
    async getCashFlowChart(days: number = 30, actor?: ScopeActor | null): Promise<CashFlowChartPoint[]> {
        if (await this.ownerScope?.predicate(actor, 'so')) return [];
        const endStr = todayVN();
        const startStr = shiftBusinessDate(endStr, -days);

        const transactions = await this.transRepo.find({
            where: { date: Between(startStr, endStr), status: 'COMPLETED' },
            order: { date: 'ASC' }
        });

        // Group by date
        const dataMap = new Map<string, { income: number; expense: number }>();

        // Initialize all dates
        for (let day = 0; day <= days; day++) {
            dataMap.set(shiftBusinessDate(startStr, day), { income: 0, expense: 0 });
        }

        // Aggregate cash-flow transactions only
        transactions.filter(t => isCashFlowTransaction(t)).forEach(t => {
            const dateKey = t.date;
            const existing = dataMap.get(dateKey) || { income: 0, expense: 0 };
            if (t.type === 'INCOME') existing.income += Number(t.amount);
            else existing.expense += Number(t.amount);
            dataMap.set(dateKey, existing);
        });

        // Calculate running balance
        let runningBalance = 0;
        const result: CashFlowChartPoint[] = [];

        // Get initial balance (active accounts initial_balance + cash-flow transactions before start date)
        const [initialBalance, beforeTransRaw] = await Promise.all([
            getActiveCashAccountsInitialBalance(this.cashAccountsService),
            this.transRepo.createQueryBuilder('t')
                .select("SUM(CASE WHEN t.type = 'INCOME' THEN t.amount ELSE -t.amount END)", 'balance')
                .where('t.date < :startDate', { startDate: startStr })
                .andWhere('t.status = :status', { status: 'COMPLETED' })
                .andWhere(buildCashFlowSqlCondition('t.reference_type'))
                .getRawOne(),
        ]);
        runningBalance = initialBalance + Number(beforeTransRaw?.balance || 0);

        // Build chart data
        dataMap.forEach((value, date) => {
            runningBalance += value.income - value.expense;
            result.push({
                date,
                income: value.income,
                expense: value.expense,
                balance: runningBalance
            });
        });

        return result;
    }

    // --- RECEIVABLES: Công nợ phải thu ---
    async getReceivables(actor?: ScopeActor | null): Promise<Receivable[]> {
        const scope = await this.ownerScope?.predicate(actor, 'so');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) return [];
        const today = todayVN();

        const orders = await this.salesRepo.find({
            where: {
                ...(actorId ? { assigned_to_id: actorId } : {}),
                status: Not(In([SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION]))
            },
            relations: ['customer'],
            // Chỉ các cột mà getReceivables / loadOrderReceivables / loader hoàn trả thật sự đọc
            select: {
                id: true,
                order_code: true,
                total_amount: true,
                paid_amount: true,
                payment_status: true,
                delivery_date: true,
                customer_id: true,
                customer_name: true,
                customer: { id: true, name: true },
            },
        });

        const balances = await loadOrderReceivables(
            orders,
            this.transRepo,
            resolveOrderReturnSummaryLoader(this.salesReturnService),
        );

        // Group by customer
        const customerMap = new Map<number, Receivable>();

        orders.forEach(o => {
            const custId = o.customer_id || 0;
            const custName = o.customer?.name || o.customer_name || 'Khách lẻ';
            const { netAmount, paidAmount, remaining } = balances.get(o)!;
            if (o.payment_status === PaymentStatus.PAID && remaining === 0) return;
            const isOverdue = remaining > 0 && o.delivery_date && toBusinessDate(o.delivery_date) < today;

            if (!customerMap.has(custId)) {
                customerMap.set(custId, {
                    customer_id: custId,
                    customer_name: custName,
                    total_amount: 0,
                    paid_amount: 0,
                    remaining: 0,
                    overdue_count: 0,
                    orders: []
                });
            }

            const cust = customerMap.get(custId)!;
            cust.total_amount += netAmount;
            cust.paid_amount += paidAmount;
            cust.remaining += remaining;
            if (isOverdue) cust.overdue_count++;
            cust.orders.push({
                order_code: o.order_code,
                amount: netAmount,
                remaining,
                delivery_date: o.delivery_date
            });
        });

        // Công nợ đầu kỳ chuyển đổi: thêm như một dòng nợ của khách (không tính quá hạn vì không có hạn thanh toán)
        const manager = this.salesRepo.manager;
        const customerIds = actorId
            ? (await manager?.getRepository('Customer').find({
                where: { assigned_to_id: actorId }, select: ['id'],
            }) ?? []).map(customer => Number(customer.id))
            : undefined;
        const openingOutstanding = await loadCustomerOpeningOutstanding(manager, customerIds);
        for (const ob of openingOutstanding.values()) {
            if (!(ob.remaining_amount > 0)) continue;
            if (!customerMap.has(ob.customer_id)) {
                customerMap.set(ob.customer_id, {
                    customer_id: ob.customer_id,
                    customer_name: ob.customer_name || 'Khách hàng',
                    total_amount: 0,
                    paid_amount: 0,
                    remaining: 0,
                    overdue_count: 0,
                    orders: []
                });
            }
            const cust = customerMap.get(ob.customer_id)!;
            cust.total_amount += ob.amount;
            cust.paid_amount += ob.paid_amount;
            cust.remaining += ob.remaining_amount;
            cust.orders.push({
                order_code: ob.code,
                amount: ob.amount,
                remaining: ob.remaining_amount,
                delivery_date: ob.as_of_date,
                is_opening_balance: true
            });
        }

        return Array.from(customerMap.values())
            .map(customer => ({ ...customer, remaining: Math.round(customer.remaining * 100) / 100 }))
            .sort((a, b) => b.remaining - a.remaining);
    }

    // --- PAYABLES: Công nợ phải trả ---
    async getPayables(): Promise<Payable[]> {
        const today = new Date();
        const pos = (await this.purchaseReturns.getSupplierPurchaseBalances())
            .filter(order => order.remaining > 0);

        // Group by supplier
        const supplierMap = new Map<number, Payable>();

        pos.forEach(p => {
            const suppId = Number(p.supplier_id || 0);
            const suppName = p.supplier_name || 'NCC không xác định';
            const remaining = Number(p.remaining);
            const paid = Number(p.paid_amount || 0);
            const netAmount = Math.round((paid + remaining) * 100) / 100;

            if (!supplierMap.has(suppId)) {
                supplierMap.set(suppId, {
                    supplier_id: suppId,
                    supplier_name: suppName,
                    total_amount: 0,
                    paid_amount: 0,
                    remaining: 0,
                    upcoming_count: 0,
                    orders: []
                });
            }

            const supp = supplierMap.get(suppId)!;
            supp.total_amount = (Math.round(supp.total_amount * 100) + Math.round(netAmount * 100)) / 100;
            supp.paid_amount = (Math.round(supp.paid_amount * 100) + Math.round(paid * 100)) / 100;
            supp.remaining = (Math.round(supp.remaining * 100) + Math.round(remaining * 100)) / 100;
            // Check if created recently (within 7 days - as proxy for due date)
            if (p.created_at && new Date(p.created_at) >= new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000)) {
                supp.upcoming_count++;
            }
            supp.orders.push({
                po_code: p.po_code,
                amount: netAmount,
                remaining
            });
        });

        return Array.from(supplierMap.values()).sort((a, b) => b.remaining - a.remaining);
    }

    // --- ALERTS: Cảnh báo thông minh ---
    buildAlerts(
        summary: CashFlowSummary,
        receivables: Receivable[],
        payables: Payable[],
        threshold = 50000000,
    ): CashFlowAlert[] {
        const alerts: CashFlowAlert[] = [];

        // 1. Quỹ dưới ngưỡng
        if (summary.currentBalance !== null && summary.currentBalance < threshold) {
            alerts.push({
                id: 'low-balance',
                type: 'LOW_BALANCE',
                severity: summary.currentBalance < threshold / 2 ? 'error' : 'warning',
                title: 'Quỹ tiền mặt thấp',
                description: `Số dư hiện tại: ${summary.currentBalance.toLocaleString()}đ (dưới ngưỡng ${threshold.toLocaleString()}đ)`,
                link: '/finance'
            });
        }

        // 2. Dự báo âm trong 7 ngày
        if (summary.currentBalance !== null && summary.forecast7Days !== null && summary.currentBalance + summary.forecast7Days < 0) {
            alerts.push({
                id: 'negative-forecast',
                type: 'NEGATIVE_FORECAST',
                severity: 'error',
                title: 'Dự báo âm quỹ',
                description: `Quỹ có thể âm trong 7 ngày tới. Cần thu hồi công nợ khẩn cấp.`,
                link: '/finance'
            });
        }

        // 3. Công nợ khách hàng quá hạn
        const overdueCustomers = receivables.filter(r => r.overdue_count > 0);
        if (overdueCustomers.length > 0) {
            const totalOverdue = overdueCustomers.reduce((s, r) => s + r.remaining, 0);
            alerts.push({
                id: 'overdue-receivable',
                type: 'OVERDUE_RECEIVABLE',
                severity: 'warning',
                title: `${overdueCustomers.length} khách hàng nợ quá hạn`,
                description: `Tổng nợ quá hạn: ${totalOverdue.toLocaleString()}đ`,
                link: '/finance?tab=CASHFLOW'
            });
        }

        // 4. PO sắp đến hạn thanh toán (NCC có công nợ lớn)
        const urgentPayables = payables.filter(p => p.upcoming_count > 0 && p.remaining > 10000000);
        if (urgentPayables.length > 0) {
            alerts.push({
                id: 'upcoming-payable',
                type: 'UPCOMING_PAYABLE',
                severity: 'info',
                title: `${urgentPayables.length} NCC cần thanh toán`,
                description: `Có PO gần đây cần thanh toán để đảm bảo tiến độ.`,
                link: '/finance?tab=CASHFLOW'
            });
        }

        return alerts;
    }

    async getAlertsWithSources(actor?: ScopeActor | null): Promise<CashFlowAlertsWithSources> {
        const [threshold, receivables, payables] = await Promise.all([
            this.getThreshold(),
            this.getReceivables(actor),
            this.getPayables(),
        ]);
        const summary = await this.getCashFlowSummary(actor, { receivables, payables });
        const alerts = this.buildAlerts(summary, receivables, payables, threshold);
        return { alerts, summary, receivables, payables };
    }

    /** Như getAlertsWithSources nhưng bỏ chi tiết từng đơn (orders: []) sau khi đã tính đầy đủ. */
    async getAlertsWithTotals(actor?: ScopeActor | null): Promise<CashFlowAlertsWithSources> {
        const full = await this.getAlertsWithSources(actor);
        return {
            ...full,
            receivables: full.receivables.map(row => ({ ...row, orders: [] })),
            payables: full.payables.map(row => ({ ...row, orders: [] })),
        };
    }

    async getAlerts(actor?: ScopeActor | null): Promise<CashFlowAlert[]> {
        const { alerts } = await this.getAlertsWithSources(actor);
        return alerts;
    }
}
