import { SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { Injectable, Inject, Optional, forwardRef } from '@nestjs/common';
import { loadCustomerOpeningOutstanding } from '../customers/customer-opening-balance.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, LessThan, MoreThan, Not, In } from 'typeorm';
import { Transaction } from './transaction.entity';
import { SalesOrder, PaymentStatus, SalesOrderStatus } from '../sales/sales-order.entity';
import { PurchaseOrder, POStatus } from '../purchasing/entities/purchase-order.entity';
import { SystemService } from '../system/system.service';
import { CashAccountsService } from './cash-accounts.service';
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
    orders: { order_code: string; amount: number; remaining: number; delivery_date: Date }[];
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

@Injectable()
export class CashFlowService {
    constructor(
        @InjectRepository(Transaction) private transRepo: Repository<Transaction>,
        @InjectRepository(SalesOrder) private salesRepo: Repository<SalesOrder>,
        @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
        @Inject(forwardRef(() => SystemService)) private systemService: SystemService,
        @Optional() private readonly cashAccountsService?: CashAccountsService,
        @Optional() @Inject(forwardRef(() => SalesReturnService)) private readonly salesReturnService?: SalesReturnService,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
    ) { }

    private buildSoReceivableRemainingSql(alias = 'so'): string {
        const returnedSql =
            `COALESCE((SELECT SUM(sr.total_received_amount) FROM sales_returns sr WHERE sr.sales_order_id = ${alias}.id AND sr.status IN ('RECEIVED', 'COMPLETED')), 0)`;
        return `GREATEST(0, GREATEST(0, ${alias}.total_amount - ${returnedSql}) - COALESCE(${alias}.paid_amount, 0))`;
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
    async getCashFlowSummary(actor?: ScopeActor | null): Promise<CashFlowSummary> {
        if (await this.ownerScope?.predicate(actor, 'so')) {
            const [receivables, payables] = await Promise.all([this.getReceivables(actor), this.getPayables()]);
            return {
                currentBalance: null,
                todayIncome: null,
                todayExpense: null,
                forecast7Days: null,
                receivablesTotal: receivables.reduce((sum, row) => sum + row.remaining, 0),
                payablesTotal: payables.reduce((sum, row) => sum + row.remaining, 0),
            };
        }
        const today = new Date().toISOString().split('T')[0];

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
        const next7Days = new Date();
        next7Days.setDate(next7Days.getDate() + 7);
        const next7Str = next7Days.toISOString().split('T')[0];

        const soRemainingSql = this.buildSoReceivableRemainingSql('so');
        const expectedIncomeRaw = await this.salesRepo.createQueryBuilder('so')
            .select(`SUM(${soRemainingSql})`, 'expectedIncome')
            .where('so.payment_status IN (:...statuses)', { statuses: [PaymentStatus.UNPAID, PaymentStatus.PARTIAL_PAID] })
            .andWhere('so.status NOT IN (:...cancelled)', { cancelled: [SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION] })
            .andWhere('so.delivery_date BETWEEN :start AND :end', { start: today, end: next7Str })
            .getRawOne();
        const expectedIncome = Number(expectedIncomeRaw?.expectedIncome || 0);

        const expectedExpenseRaw = await this.poRepo.createQueryBuilder('po')
            .select('SUM(po.total_amount - COALESCE(po.paid_amount, 0))', 'expectedExpense')
            .where('po.status IN (:...statuses)', { statuses: [POStatus.CONFIRMED, POStatus.ORDERED, POStatus.DELIVERED] })
            .andWhere('po.expected_delivery_date BETWEEN :start AND :end', { start: today, end: next7Str })
            .getRawOne();
        const expectedExpense = Number(expectedExpenseRaw?.expectedExpense || 0);

        const forecast7Days = expectedIncome - expectedExpense;

        // 4. Tổng công nợ phải thu/trả
        const receivablesRaw = await this.salesRepo.createQueryBuilder('so')
            .select(`SUM(${soRemainingSql})`, 'receivablesTotal')
            .where('so.payment_status IN (:...statuses)', { statuses: [PaymentStatus.UNPAID, PaymentStatus.PARTIAL_PAID] })
            .andWhere('so.status NOT IN (:...cancelled)', { cancelled: [SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION] })
            .getRawOne();
        // Cộng công nợ đầu kỳ chuyển đổi còn phải thu của khách
        const openingOutstanding = await loadCustomerOpeningOutstanding(this.salesRepo?.manager);
        const openingReceivable = Array.from(openingOutstanding.values())
            .reduce((sum, ob) => sum + ob.remaining_amount, 0);
        const receivablesTotal = Number(receivablesRaw?.receivablesTotal || 0) + openingReceivable;

        const payablesRaw = await this.poRepo.createQueryBuilder('po')
            .select('SUM(po.total_amount - COALESCE(po.paid_amount, 0))', 'payablesTotal')
            .where('po.status NOT IN (:...cancelled)', { cancelled: [POStatus.CANCELLED, POStatus.DRAFT] })
            .getRawOne();
        const payablesTotal = Number(payablesRaw?.payablesTotal || 0);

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
        const endDate = new Date();
        const startDate = new Date();
        startDate.setDate(startDate.getDate() - days);

        const startStr = startDate.toISOString().split('T')[0];
        const endStr = endDate.toISOString().split('T')[0];

        const transactions = await this.transRepo.find({
            where: { date: Between(startStr, endStr), status: 'COMPLETED' },
            order: { date: 'ASC' }
        });

        // Group by date
        const dataMap = new Map<string, { income: number; expense: number }>();

        // Initialize all dates
        for (let d = new Date(startDate); d <= endDate; d.setDate(d.getDate() + 1)) {
            dataMap.set(d.toISOString().split('T')[0], { income: 0, expense: 0 });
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
        const today = new Date().toISOString().split('T')[0];

        const orders = await this.salesRepo.find({
            where: {
                ...(actorId ? { assigned_to_id: actorId } : {}),
                payment_status: In([PaymentStatus.UNPAID, PaymentStatus.PARTIAL_PAID]),
                status: Not(In([SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION]))
            },
            relations: ['customer']
        });

        const returnFinancialMap =
            this.salesReturnService && typeof this.salesReturnService.getOrderReturnFinancialSummaryMap === 'function'
                ? await this.salesReturnService.getOrderReturnFinancialSummaryMap(orders.map(o => o.id))
                : new Map();

        // Group by customer
        const customerMap = new Map<number, Receivable>();

        orders.forEach(o => {
            const custId = o.customer_id || 0;
            const custName = o.customer?.name || o.customer_name || 'Khách lẻ';
            const retSummary = returnFinancialMap.get(o.id);
            const returnedAmount = Number(retSummary?.returned_amount ?? (o as any).returned_amount ?? 0);
            const netOrderAmount = Math.max(0, Number(o.total_amount || 0) - returnedAmount);
            const remaining = Math.max(0, netOrderAmount - Number(o.paid_amount || 0));
            const isOverdue = o.delivery_date && new Date(o.delivery_date) < new Date(today);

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
            cust.total_amount += netOrderAmount;
            cust.paid_amount += Number(o.paid_amount || 0);
            cust.remaining += remaining;
            if (isOverdue) cust.overdue_count++;
            cust.orders.push({
                order_code: o.order_code,
                amount: netOrderAmount,
                remaining,
                delivery_date: o.delivery_date
            });
        });

        // Công nợ đầu kỳ chuyển đổi: thêm như một dòng nợ của khách (không tính quá hạn vì không có hạn thanh toán)
        const openingOutstanding = await loadCustomerOpeningOutstanding(this.salesRepo?.manager);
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
                delivery_date: ob.as_of_date as any
            });
        }

        return Array.from(customerMap.values()).sort((a, b) => b.remaining - a.remaining);
    }

    // --- PAYABLES: Công nợ phải trả ---
    async getPayables(): Promise<Payable[]> {
        const today = new Date();
        const next7Days = new Date();
        next7Days.setDate(next7Days.getDate() + 7);

        const pos = await this.poRepo.find({
            where: { status: Not(In([POStatus.CANCELLED, POStatus.DRAFT, POStatus.COMPLETED])) },
            relations: ['supplier']
        });

        // Group by supplier
        const supplierMap = new Map<number, Payable>();

        pos.forEach(p => {
            const suppId = p.supplier_id || 0;
            const suppName = p.supplier?.name || 'NCC không xác định';
            const remaining = Number(p.total_amount) - Number(p.paid_amount);

            if (remaining <= 0) return; // Skip fully paid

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
            supp.total_amount += Number(p.total_amount);
            supp.paid_amount += Number(p.paid_amount);
            supp.remaining += remaining;
            // Check if created recently (within 7 days - as proxy for due date)
            if (p.created_at && new Date(p.created_at) >= new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000)) {
                supp.upcoming_count++;
            }
            supp.orders.push({
                po_code: p.po_code,
                amount: Number(p.total_amount),
                remaining
            });
        });

        return Array.from(supplierMap.values()).sort((a, b) => b.remaining - a.remaining);
    }

    // --- ALERTS: Cảnh báo thông minh ---
    async getAlerts(actor?: ScopeActor | null): Promise<CashFlowAlert[]> {
        const alerts: CashFlowAlert[] = [];
        const threshold = await this.getThreshold();
        const summary = await this.getCashFlowSummary(actor);
        const today = new Date().toISOString().split('T')[0];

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
        const receivables = await this.getReceivables(actor);
        const overdueCustomers = receivables.filter(r => r.overdue_count > 0);
        if (overdueCustomers.length > 0) {
            const totalOverdue = overdueCustomers.reduce((s, r) => s + r.remaining, 0);
            alerts.push({
                id: 'overdue-receivable',
                type: 'OVERDUE_RECEIVABLE',
                severity: 'warning',
                title: `${overdueCustomers.length} khách hàng nợ quá hạn`,
                description: `Tổng nợ quá hạn: ${totalOverdue.toLocaleString()}đ`,
                link: '/finance?tab=receivables'
            });
        }

        // 4. PO sắp đến hạn thanh toán (NCC có công nợ lớn)
        const payables = await this.getPayables();
        const urgentPayables = payables.filter(p => p.upcoming_count > 0 && p.remaining > 10000000);
        if (urgentPayables.length > 0) {
            alerts.push({
                id: 'upcoming-payable',
                type: 'UPCOMING_PAYABLE',
                severity: 'info',
                title: `${urgentPayables.length} NCC cần thanh toán`,
                description: `Có PO gần đây cần thanh toán để đảm bảo tiến độ.`,
                link: '/finance?tab=payables'
            });
        }

        return alerts;
    }
}
