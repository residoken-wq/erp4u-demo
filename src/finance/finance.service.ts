import { ForbiddenException } from '@nestjs/common';
import { PaymentAccess, prepareReceipt } from './payment-access';
import { CashAccount } from './entities/cash-account.entity';
import { isPosTransfer } from './pos-payment-method';
import { computeOrderReceivableFromPayments, resolveOrderReturnSummaryLoader } from './order-receivable';
import { isInternalProductionOrder } from '../sales/internal-production-order';
import { matchesOwner, OwnerPredicate, SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { createHash } from 'node:crypto';
import { lockFinanceRow, lockFinanceRows } from './finance-locks';
import { BadRequestException, ConflictException, Injectable, Inject, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { PAYMENT_IDEMPOTENCY_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { acquireClientRequestLock, canonicalClientRequestFingerprint, clientRequestFingerprint, normalizeClientRequestId } from '../common/utils/client-request-id.util';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In, Raw, Not, EntityManager, IsNull, FindOptionsWhere, FindOptionsSelect } from 'typeorm';
import { COD_NOTE_PREFIX, matchesLegacyCodReceipt, NON_SALES_INCOME_REFERENCE_TYPES, allocationCents, findOrderPayments, getOrderAllocatedAmount, isNonSalesIncome, isOrderReceipt as isOrderReceiptRow, isOrderRefundTransaction, matchOrderAllocation, summarizeOrderPayments, paymentStatus, toSafePortalPaymentDto } from './order-payment';
import { Supplier } from '../suppliers/supplier.entity';
import { Transaction } from './transaction.entity';
import { TransactionCategory } from './transaction-category.entity';
import { isPayablePurchaseOrder } from '../purchasing/purchase-payable.query';
import { PurchasingService, pooledChildPaymentDeltas } from '../purchasing/purchasing.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { ProductsService } from '../products/products.service';
import { SalesReturnService } from '../sales/sales-return.service';
import { CashAccountsService } from './cash-accounts.service';
import { AccountingPeriodService, normalizeDateOnly } from './accounting-periods.service';
import { CustomerOpeningBalance } from '../customers/customer-opening-balance.entity';
import { Customer } from '../customers/customer.entity';
import { CustomerCredit, CreditTransactionType } from '../customers/customer-credit.entity';
import { CustomersService } from '../customers/customers.service';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { monthBoundsVN, todayVN, yearBoundsVN } from '../common/business-date';
import {
    buildCashFlowSqlCondition,
    getActiveCashAccountsInitialBalance,
    isCashFlowReferenceType,
    isCashFlowTransaction,
    isStocktakeReferenceType,
    normalizeReferenceType,
    STOCKTAKE_SURPLUS_REFERENCE_TYPE,
    toSafeCashAccountDto,
} from './cash-account.utils';

type ProfitTransaction = {
    tx: Transaction;
    amount: number;
    subtotal: number;
    partial: boolean;
};

export type CreatePaymentDto = Record<string, any> & {
    overpayment_to_credit?: boolean;
};

type TransactionApproval = {
    paymentMethod?: string;
    date?: string;
    note?: string;
    accountingInvoiceCode?: string;
    cash_account_id?: number;
    account_id?: number;
    allow_overpayment?: boolean;
    overpayment_to_credit?: boolean;
    draftChanges?: Partial<Pick<Transaction, 'amount' | 'date' | 'description' | 'attachments' | 'cash_account_id'>>;
};

const COD_TRACKING_UNIQUE_INDEX = 'IDX_transactions_cod_tracking_code';

/** Lỗi trùng khoá unique (23505) trên cột cod_tracking_code của transactions. */
export function isCodTrackingUniqueViolation(err: any): boolean {
    const code = err?.code ?? err?.driverError?.code;
    if (String(code) !== '23505') return false;
    const constraint = err?.constraint ?? err?.driverError?.constraint;
    if (constraint) return constraint === COD_TRACKING_UNIQUE_INDEX;
    const detail = String(err?.detail ?? err?.driverError?.detail ?? err?.message ?? '');
    return detail.includes('cod_tracking_code') || detail.includes(COD_TRACKING_UNIQUE_INDEX);
}

const transactionListSelect: FindOptionsSelect<Transaction> = {
    id: true, date: true, created_at: true, type: true, status: true, amount: true,
    description: true, partner_name: true, supplier_id: true, category_id: true,
    category: { id: true, name: true, color: true },
    cash_account_id: true,
    cash_account: { id: true, name: true, type: true, is_system: true, account_number: true },
    reference_code: true, reference_type: true, allocations: true, is_external_order: true,
    project_id: true, task_id: true, vat_invoice_code: true, vat_invoice_url: true,
    is_accounting: true, accounting_invoice_code: true, accounting_note: true,
    payment_method: true, pos_shift_id: true, cod_tracking_code: true,
    customer_opening_balance_id: true, payment_return_reason: true,
};

@Injectable()
export class FinanceService {
    constructor(
        @InjectRepository(Transaction) private transRepo: Repository<Transaction>,
        @InjectRepository(TransactionCategory) private catRepo: Repository<TransactionCategory>,
        @InjectRepository(SalesOrder) private orderRepo: Repository<SalesOrder>,
        @InjectRepository(SalesDelivery) private deliveryRepo: Repository<SalesDelivery>,
        @Inject(forwardRef(() => PurchasingService)) private purchasingService: PurchasingService,
        @Inject(forwardRef(() => SuppliersService)) private suppliersService: SuppliersService,
        @Inject(forwardRef(() => ProductsService)) private productsService: ProductsService,
        @Optional() private readonly cashAccountsService?: CashAccountsService,
        @Optional() private readonly accountingPeriodService?: AccountingPeriodService,
        @Optional() @InjectRepository(Customer) private readonly customerRepo?: Repository<Customer>,
        @Optional() @InjectRepository(CustomerCredit) private readonly creditRepo?: Repository<CustomerCredit>,
        @Optional() @InjectRepository(ActivityLog) private readonly activityLogRepo?: Repository<ActivityLog>,
        @Optional() @Inject(forwardRef(() => SalesReturnService)) private salesReturnService?: SalesReturnService,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
        @Optional() @Inject(forwardRef(() => CustomersService)) private readonly customersService?: CustomersService,
    ) { }

    // ... (Giữ nguyên các hàm Category) ...
    async getCategories() { return this.catRepo.find({ order: { type: 'ASC', name: 'ASC' } }); }
    async createCategory(data: any) { return this.catRepo.save(this.catRepo.create(data)); }
    async updateCategory(id: number, data: any) { await this.catRepo.update(id, data); return this.catRepo.findOne({ where: { id } }); }
    async deleteCategory(id: number) { return this.catRepo.delete(id); }

    private sanitizeTransaction(t: Transaction | null) {
        if (!t) return t;
        if (t.cash_account) {
            return { ...t, cash_account: toSafeCashAccountDto(t.cash_account) as any };
        }
        return t;
    }

    private async classifyTransactions(rows: Partial<Transaction>[], actorId: number, manager?: EntityManager) {
        const shippingDeliveryCode = (row: Partial<Transaction>) => {
            if (normalizeReferenceType(row.reference_type) !== 'SHIPPING') return undefined;
            const code = row.reference_code?.trim();
            return code && !code.startsWith('BATCH-SHIP-') ? code.replace(/^SHIPPING-/, '') : undefined;
        };
        const deliveryCodes = [...new Set(rows.map(shippingDeliveryCode).filter(Boolean))];
        const parents = new Map<string, string>();
        for (let i = 0; i < deliveryCodes.length; i += 1000) {
            const deliveries = await (manager?.getRepository(SalesDelivery) ?? this.deliveryRepo).find({
                where: { code: In(deliveryCodes.slice(i, i + 1000)) },
                relations: ['sales_order'],
            });
            for (const delivery of deliveries) {
                if (delivery.sales_order) parents.set(delivery.code, delivery.sales_order.order_code);
            }
        }
        const refsByRow = rows.map(row => normalizeReferenceType(row.reference_type) === 'SHIPPING'
            ? this.referenceCodes({ ...row, reference_code: parents.get(shippingDeliveryCode(row)) })
            : this.referenceCodes(row));
        const allCodes = [...new Set(refsByRow.flat())];
        const existing = new Map<string, number | null>();
        // Keep each IN query within the database parameter limit.
        for (let i = 0; i < allCodes.length; i += 1000) {
            const orders = await (manager?.getRepository(SalesOrder) ?? this.orderRepo).find({
                where: { order_code: In(allCodes.slice(i, i + 1000)) },
                select: ['order_code', 'assigned_to_id'],
            });
            for (const order of orders) existing.set(order.order_code, order.assigned_to_id);
        }

        const openingIds = [...new Set(rows.map(row => row.customer_opening_balance_id).filter(id => id != null))];
        const openings = new Map<number, CustomerOpeningBalance>();
        for (let i = 0; i < openingIds.length; i += 1000) {
            const balances = await (manager ?? this.transRepo.manager).getRepository(CustomerOpeningBalance).find({
                where: { id: In(openingIds.slice(i, i + 1000)) },
                relations: ['customer'],
            });
            for (const balance of balances) openings.set(balance.id, balance);
        }

        return rows.map((row, i) => {
            const codes = refsByRow[i];
            const type = normalizeReferenceType(row.reference_type);
            if (type === 'SHIPPING' && !row.reference_code?.trim().startsWith('BATCH-SHIP-') &&
                !parents.has(shippingDeliveryCode(row))) return 'hidden';
            const sales = type === 'SHIPPING' || /^(SALES(?:_|$)|CUSTOMER_CREDIT_OFFSET|GOODS_RETURN_NPL)/.test(type ?? '')
                || codes.some(code => /^SO[-_]/i.test(code) || existing.has(code));
            const opening = openings.get(row.customer_opening_balance_id);
            const allocations = row.allocations;
            const validAllocations = allocations == null || (
                Array.isArray(allocations) &&
                allocations.every(split => typeof (split?.refCode ?? split?.poCode) === 'string'
                    && (split.refCode ?? split.poCode).trim())
            );
            if (row.customer_opening_balance_id != null) {
                return opening?.customer?.assigned_to_id === actorId && type === 'SALES' &&
                    codes.length === 1 && codes[0] === opening.code && validAllocations && !allocations?.length
                    ? 'full' : 'hidden';
            }
            if (!sales) return 'full';
            if (!validAllocations || !codes.length || codes.some(code => !existing.has(code))) return 'hidden';
            if (codes.every(code => existing.get(code) === actorId)) return 'full';
            return codes.some(code => existing.get(code) === actorId) ? 'partial' : 'hidden';
        });
    }

    private async visibleTransactions(rows: Transaction[], actorId: number) {
        const visibility = await this.classifyTransactions(rows, actorId);
        return rows.filter((_, i) => visibility[i] === 'full');
    }

    async projectOrderTransactions(rows: Transaction[], orderCode: string, actorId: number, orderOnly = false) {
        const visibility = await this.classifyTransactions(rows, actorId);
        return rows.flatMap((row, i): Array<Record<string, unknown>> => {
            const allocatedAmount = getOrderAllocatedAmount(row, orderCode);
            if (visibility[i] === 'hidden') return [];
            const splits = Array.isArray(row.allocations) ? row.allocations : [];
            if (orderOnly && (splits.length
                ? !splits.some(split => split?.refCode === orderCode)
                : row.reference_code !== orderCode)) return [];
            if (visibility[i] === 'partial' || (orderOnly && (
                row.reference_code !== orderCode || splits.some(split => split?.refCode !== orderCode) ||
                (splits.length > 0 && Number(row.amount) !== allocatedAmount)
            ))) {
                return [{
                    ...toSafePortalPaymentDto({ ...row, description: undefined, amount: allocatedAmount }),
                    reference_code: orderCode,
                    reference_type: row.reference_type,
                    allocated_amount: allocatedAmount,
                }];
            }
            return [{ ...this.sanitizeTransaction(row), allocated_amount: allocatedAmount }];
        });
    }

    private async assertTransactionVisible(row: Partial<Transaction> | null, actor?: ScopeActor | null, manager?: EntityManager) {
        if (actor === undefined) return;
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        if (!scope) return;
        const actorId = scope.parameters.salesOwnerScopeActorId;
        if (!row || !actorId || (await this.classifyTransactions([row], actorId, manager))[0] !== 'full') {
            throw new NotFoundException();
        }
    }

    async getAllTransactions(month?: string, type?: string, status?: string, accountId?: string, actor?: ScopeActor | null, view?: string) {
        let where: any = {};
        if (month) {
            const [y, m] = month.split('-');
            const { startDate, endDate } = monthBoundsVN(Number(y), Number(m));
            where.date = Between(startDate, endDate);
        }
        if (type && type !== 'ALL') {
            where.type = type;
        }
        if (status && status !== 'ALL') {
            where.status = status;
        }
        if (accountId && accountId !== 'ALL') {
            where.cash_account_id = Number(accountId);
        }
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) return [];
        const rows = await this.transRepo.find({
            where,
            select: view === 'list' ? transactionListSelect : undefined,
            relations: ['category', 'cash_account'],
            order: { date: 'DESC', id: 'DESC' },
        });
        return (actorId ? await this.visibleTransactions(rows, actorId) : rows)
            .map(row => {
                const safe = this.sanitizeTransaction(row);
                if (view === 'list' && safe.cash_account) {
                    const { id, name, type, is_system, account_number_masked } = safe.cash_account;
                    safe.cash_account = { id, name, type, is_system, account_number_masked };
                }
                return safe;
            });
    }

    // --- MỚI: LẤY LỊCH SỬ GIAO DỊCH THEO MÃ THAM CHIẾU (PO/SO) ---
    async getTransactionsByRef(refCode: string, actor?: ScopeActor | null) {
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) throw new NotFoundException();
        const order = actorId ? await this.orderRepo.findOne({ where: { order_code: refCode } }) : null;
        if (order && !matchesOwner(scope, order)) throw new NotFoundException();
        if (actorId && !order && !(await this.purchasingService?.getPOByCode(refCode))) {
            throw new NotFoundException();
        }
        const rows = await this.transRepo.find({
            where: order
                ? [{ reference_code: refCode }, { allocations: matchOrderAllocation([refCode]) }]
                : { reference_code: refCode },
            relations: ['cash_account'],
            order: { date: 'DESC', created_at: 'DESC' }
        });
        if (order) return this.projectOrderTransactions(rows, refCode, actorId, true);
        const visible = actorId ? await this.visibleTransactions(rows, actorId) : rows;
        return visible.map(row => this.sanitizeTransaction(row));
    }

    async findActiveTransactionByReference(
        referenceType: string,
        referenceCode: string,
        manager?: EntityManager,
    ): Promise<Transaction | null> {
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        return repo.findOne({
            where: {
                reference_type: referenceType,
                reference_code: referenceCode,
                status: Not('CANCELLED'),
            },
        });
    }

    async getTransactionsByRefCodes(
        refCodes: string[],
        manager?: EntityManager,
        options?: { includeOrderAllocations?: boolean; forPosRefund?: boolean },
    ) {
        if (!refCodes || refCodes.length === 0) return [];
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        // includeOrderAllocations: cũng lấy phiếu gộp có allocations[].refCode trùng mã đơn
        // (chỉ dùng cho luồng theo đơn bán; người gọi phải tính theo phần phân bổ).
        const where = options?.includeOrderAllocations
            ? [
                { reference_code: In(refCodes) },
                { allocations: matchOrderAllocation(refCodes) },
            ]
            : { reference_code: In(refCodes) };
        if (options?.forPosRefund && manager) {
            return repo.createQueryBuilder('tx')
                .setFindOptions({ where, relations: { cash_account: true } })
                .orderBy('tx.id', 'ASC')
                .setLock('pessimistic_read', undefined, ['tx'])
                .getMany().then(rows => rows.filter(row => !row.is_external_order));
        }
        return repo.find({
            where,
            ...(options?.forPosRefund ? { relations: { cash_account: true } } : {}),
            order: { date: 'DESC', created_at: 'DESC' },
        }).then(rows => rows.filter(row => !row.is_external_order));
    }

    async getTransactionsForPoReferences(
        poIds: number[],
        poCodes: string[],
        manager?: EntityManager,
    ): Promise<Transaction[]> {
        const cleanIds = Array.from(new Set((poIds || []).filter((id) => Number.isInteger(id) && id > 0)));
        const cleanCodes = Array.from(new Set((poCodes || []).map((c) => String(c || '').trim()).filter(Boolean)));
        if (cleanIds.length === 0 && cleanCodes.length === 0) return [];

        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        const matchesPo = (tx: Transaction) => {
            if (tx.is_external_order) return false;
            if (tx.reference_code && cleanCodes.includes(String(tx.reference_code).trim())) {
                return true;
            }
            if (Array.isArray(tx.allocations)) {
                return tx.allocations.some(
                    (a: any) =>
                        (a?.po_id && cleanIds.includes(Number(a.po_id))) ||
                        (a?.poCode && cleanCodes.includes(String(a.poCode).trim())),
                );
            }
            return false;
        };

        if (typeof repo.createQueryBuilder === 'function') {
            const qb = repo.createQueryBuilder('t');
            const conditions: string[] = [];
            const params: Record<string, any> = {};
            if (cleanCodes.length > 0) {
                conditions.push('t.reference_code IN (:...poCodes)');
                params.poCodes = cleanCodes;
                cleanCodes.forEach((code, idx) => {
                    const key = `poCodeLike_${idx}`;
                    conditions.push(`t.allocations::text LIKE :${key}`);
                    params[key] = `%"${code}"%`;
                });
            }
            cleanIds.forEach((id, idx) => {
                const key = `poIdLike_${idx}`;
                conditions.push(`t.allocations::text LIKE :${key}`);
                params[key] = `%"po_id":${id}%`;
            });
            if (conditions.length > 0) {
                qb.where(`(${conditions.join(' OR ')})`, params);
            }
            const rows = await qb.orderBy('t.date', 'DESC').addOrderBy('t.id', 'DESC').getMany();
            return rows.filter(matchesPo);
        }

        const all = await repo.find({ order: { date: 'DESC', id: 'DESC' } });
        return all.filter(matchesPo);
    }
    // -------------------------------------------------------------

    async postSupplierBalanceEntry(
        supplierId: number,
        data: { amount: number; document: string; request_key: string; po_id?: number },
        actor: { id?: number; userId?: number; username?: string },
        applyCredit = false,
    ) {
        const amount = data?.amount;
        const document = typeof data?.document === 'string' ? data.document.trim() : '';
        const key = typeof data?.request_key === 'string' ? data.request_key.trim() : '';
        if (!Number.isFinite(amount) || Math.abs(amount) >= 1e13 || !amount ||
            Number(amount.toFixed(2)) !== amount || !document || document.length > 250 ||
            !key || key.length > 100 || (applyCredit && (amount <= 0 || !Number.isInteger(data.po_id)))) {
            throw new BadRequestException('Số tiền, chứng từ hoặc mã yêu cầu không hợp lệ');
        }

        return this.transRepo.manager.transaction(async manager => {
            // Thứ tự khóa chung: NCC trước, sau đó PO (theo id tăng dần)
            const suppliers = manager.getRepository(Supplier);
            const supplier = await suppliers.findOne({ where: { id: supplierId }, lock: { mode: 'pessimistic_write' } });
            const order = applyCredit
                ? await this.purchasingService.lockPaymentOrder({ id: data.po_id! }, manager)
                : null;
            if (applyCredit && order && order.supplier_id !== supplierId) {
                throw new BadRequestException('PO hoặc số dư tín dụng không hợp lệ');
            }
            if (!supplier) throw new BadRequestException('Nhà cung cấp không tồn tại');
            const referenceType = applyCredit ? 'SUPPLIER_CREDIT_APPLIED' : 'SUPPLIER_DEBT_ADJUSTMENT';
            const referenceCode = 'SUP-' + supplierId + '-' + key;
            const transactions = manager.getRepository(Transaction);
            const prior = await transactions.findOne({ where: { reference_code: referenceCode, reference_type: referenceType } });
            if (prior) {
                const entry = prior.allocations?.[0];
                if (entry?.delta !== (applyCredit ? -amount : amount) ||
                    entry?.document !== document || entry?.po_id !== order?.id) {
                    throw new BadRequestException('Mã yêu cầu đã được dùng cho bút toán khác');
                }
                return prior;
            }

            const debtBefore = Number(supplier.debt || 0);
            const creditBefore = Number(supplier.credit_balance || 0);
            const delta = applyCredit ? -amount : amount;
            const debtAfter = Number((debtBefore + delta).toFixed(2));
            if (debtAfter < 0 || debtAfter >= 1e13) throw new BadRequestException('Số dư công nợ không hợp lệ');
            if (applyCredit) {
                if (!order || !isPayablePurchaseOrder(order) || amount > creditBefore) {
                    throw new BadRequestException('PO hoặc số dư tín dụng không hợp lệ');
                }
                const payable = await this.purchasingService.getPoNetPayable(order, manager);
                if (amount > payable) throw new BadRequestException('Tín dụng vượt số tiền còn phải trả của PO');
                await this.purchasingService.updatePaymentById(order.id, amount, manager);
                supplier.credit_balance = Number((creditBefore - amount).toFixed(2));
            }
            supplier.debt = debtAfter;
            await suppliers.save(supplier);
            return this.createTransaction({
                date: todayVN(),
                type: delta < 0 ? 'EXPENSE' : 'INCOME',
                amount: Math.abs(amount),
                status: 'COMPLETED',
                supplier_id: supplierId,
                partner_name: supplier.name,
                reference_type: referenceType,
                reference_code: referenceCode,
                description: document,
                allocations: [{
                    po_id: order?.id,
                    poCode: order?.po_code,
                    amount: Math.abs(amount),
                    delta,
                    document,
                    debtBefore,
                    debtAfter,
                    creditBefore,
                    creditAfter: Number(supplier.credit_balance || 0),
                    actor: { id: actor?.id ?? actor?.userId, username: actor?.username },
                    nonCash: true,
                }],
            }, manager);
        });
    }

    async resolvePosAccountId(rawAccountId?: number | string | null, paymentMethod?: string, manager?: EntityManager): Promise<number | undefined> {
        if (!this.cashAccountsService) return rawAccountId ? Number(rawAccountId) : undefined;
        const m = String(paymentMethod || '').toUpperCase();
        const channel: 'CASH' | 'BANK' | 'AUTO' =
            isPosTransfer(m)
                ? 'BANK'
                : m === 'CASH' || m.includes('TIEN')
                    ? 'CASH'
                    : 'AUTO';
        return this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
            allowAutoDefault: true,
            channel,
            manager,
        });
    }

    private async runInTransaction<T>(fn: (manager?: EntityManager) => Promise<T>): Promise<T> {
        if (typeof this.transRepo?.manager?.transaction === 'function') {
            return this.transRepo.manager.transaction((manager) => fn(manager));
        }
        return fn(undefined);
    }

    async assertPeriodOpenForDate(
        dateInput?: string | Date | null,
        manager?: EntityManager,
        options?: { contextLabel?: string },
    ): Promise<string> {
        if (!this.accountingPeriodService) {
            return normalizeDateOnly(dateInput);
        }
        return this.accountingPeriodService.assertPeriodOpenForDate(dateInput, manager, options);
    }

    async resolveAccountingDate(date: string, manager: EntityManager) {
        return this.accountingPeriodService?.resolveOpenAccountingDate(date, manager, { allowAutoAdjust: true });
    }

    async createTransaction(data: any, manager?: EntityManager, actor?: ScopeActor | null, requestIdHeader?: string, rights?: PaymentAccess) {
        this.assertNoStocktakeFields(data);
        this.assertNoOpeningReference(data);
        if (rights && this.isOrderReceipt(data)) data = prepareReceipt(data, rights);
        if (data.overpayment_to_credit === true && this.isOrderReceipt(data) &&
            (data.status ?? 'COMPLETED') === 'COMPLETED' && !rights?.financeUpdate) throw new ForbiddenException();
        const allowDraftOverpayment = Boolean(rights?.salesWrite) && data?.status === 'DRAFT' && this.isOrderReceipt(data);
        if (data.id != null) throw new BadRequestException('Mã giao dịch được hệ thống cấp');
        if (!manager && ['SUPPLIER_DEBT_ADJUSTMENT', 'SUPPLIER_CREDIT_APPLIED'].includes(data?.reference_type)) {
            throw new BadRequestException('Hãy sử dụng chức năng điều chỉnh hoặc phân bổ tín dụng NCC');
        }
        if (!manager) {
            const { client_request_id, clientRequestId, client_request_fingerprint, ...payload } = data;
            const requestId = this.resolveClientRequestId(data, requestIdHeader);
            if (requestId) {
                const fingerprint = canonicalClientRequestFingerprint({ operation: 'manual-transaction', payload });
                return this.runInTransaction(async tx => {
                    const repo = tx?.getRepository(Transaction) ?? this.transRepo;
                    const replay = await this.findIdempotentPayment(repo, requestId, fingerprint, () => false, tx, actor);
                    if (replay) return replay;
                    return this.saveNewTransaction({
                        ...payload, client_request_id: requestId, client_request_fingerprint: fingerprint,
                    }, tx, actor, allowDraftOverpayment);
                });
            }
            data = payload;
        }
        if (!manager && (data.is_external_order || data.type === 'INCOME' || data.reference_type === 'SALES' || isOrderRefundTransaction(data) || this.isPurchasePayment(data) || this.accountingPeriodService)) {
            return this.runInTransaction(tx => this.saveNewTransaction(data, tx, actor, allowDraftOverpayment));
        }
        return this.saveNewTransaction(data, manager, actor, allowDraftOverpayment);
    }

    async createStocktakeTransaction(data: Pick<Transaction,
        'stocktake_voucher_id' | 'reference_type' | 'reference_code' | 'date' | 'amount' | 'description' | 'allocations'
    >, manager: EntityManager) {
        if (!manager || !Number.isInteger(data.stocktake_voucher_id) || data.stocktake_voucher_id <= 0 ||
            !isStocktakeReferenceType(data.reference_type)) {
            throw new BadRequestException('Bút toán chênh lệch phải liên kết với phiếu kiểm kê');
        }
        const referenceType = normalizeReferenceType(data.reference_type);
        return this.saveNewTransaction({
            ...data,
            reference_type: referenceType,
            type: referenceType === STOCKTAKE_SURPLUS_REFERENCE_TYPE ? 'INCOME' : 'EXPENSE',
            status: 'COMPLETED',
            is_accounting: false,
        }, manager);
    }

    private assertNoStocktakeFields(data: Partial<Transaction>) {
        if (isStocktakeReferenceType(data.reference_type) || data.stocktake_voucher_id !== undefined) {
            throw new BadRequestException('Bút toán chênh lệch chỉ được tạo khi chốt phiếu kiểm kê');
        }
    }

    private static readonly NON_SALES_INCOME_RETURN_REF_TYPES = NON_SALES_INCOME_REFERENCE_TYPES;

    private isOrderReceipt(row: Partial<Transaction>) {
        return isOrderReceiptRow(row);
    }

    private isSalesReceiptPayload(data: Partial<Transaction>): boolean {
        if (data.is_external_order) return false;
        const refTypeNorm = normalizeReferenceType(data.reference_type);
        if (refTypeNorm === 'SALES') return true;
        return data.type === 'INCOME' && !FinanceService.NON_SALES_INCOME_RETURN_REF_TYPES.has(String(refTypeNorm));
    }

    private async saveNewTransaction(data: any, manager?: EntityManager, actor?: ScopeActor | null, allowDraftOverpayment = false) {
        if (data.is_external_order !== undefined && typeof data.is_external_order !== 'boolean') {
            throw new BadRequestException('Chế độ liên kết đơn không hợp lệ');
        }
        if (data.is_external_order) {
            const code = String(data.reference_code ?? '').trim();
            const kind = normalizeReferenceType(data.reference_type) || (/^PO[-_]/i.test(code) ? 'PURCHASE' : 'SALES');
            if (!code || code.includes(',') || !['SALES', 'PURCHASE'].includes(kind) ||
                !['INCOME', 'EXPENSE'].includes(data.type) || data.order_codes?.length > 1) {
                throw new BadRequestException('Phiếu ngoài cần tham chiếu một đơn SO hoặc PO');
            }
            const order = kind === 'SALES'
                ? await (manager?.getRepository(SalesOrder) ?? this.orderRepo).findOne({ where: { order_code: code } })
                : await this.purchasingService.getPOByCode(code);
            if (!order || order.status === 'CANCELLED') throw new BadRequestException('Không tìm thấy đơn hoặc đơn đã hủy');
            data = { ...data, reference_type: kind, reference_code: code, allocations: null };
        }
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        const {
            account_id: _accAlias,
            _autoAccount: _autoFlag,
            _autoAdjustClosedPeriod: autoAdjustFlag,
            _resolvedPeriod: preResolvedPeriod,
            allow_overpayment: _allowOverpayment,
            overpayment_to_credit: toCredit,
            order_codes: _orderCodes,
            ...restData
        } = data;
        let effectiveDate = restData.date !== undefined ? normalizeDateOnly(restData.date) : normalizeDateOnly();
        let adjustedNoteSuffix = '';
        const resolvedPeriod = preResolvedPeriod !== undefined
            ? preResolvedPeriod
            : (this.accountingPeriodService
                ? await this.accountingPeriodService.resolveOpenAccountingDate(
                    effectiveDate,
                    manager,
                    {
                        allowAutoAdjust: Boolean(autoAdjustFlag),
                        contextLabel: 'tạo giao dịch',
                    },
                )
                : undefined);
        if (resolvedPeriod) {
            effectiveDate = resolvedPeriod.date;
            if (resolvedPeriod.adjustedFromDate) {
                adjustedNoteSuffix = ` [Điều chỉnh từ kỳ đã khóa ${resolvedPeriod.adjustedFromPeriod} (${resolvedPeriod.adjustedFromDate}) sang kỳ mở ${resolvedPeriod.date}]`;
            }
        }
        if (restData.date !== undefined || this.accountingPeriodService || resolvedPeriod) {
            restData.date = effectiveDate;
        }
        if (adjustedNoteSuffix) {
            restData.description = restData.description
                ? `${restData.description}${adjustedNoteSuffix}`
                : adjustedNoteSuffix.trim();
            restData.accounting_note = restData.accounting_note
                ? `${restData.accounting_note}${adjustedNoteSuffix}`
                : adjustedNoteSuffix.trim();
        }

        const refTypeNorm = normalizeReferenceType(data.reference_type);
        const isSalesReceipt = this.isSalesReceiptPayload(data);
        let lockedPurchase: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>> | undefined;
        let purchaseSplits: any[] = [];
        let excess: { order: SalesOrder; amount: number } | undefined;
        if (isSalesReceipt) {
            this.assertReceiptAllocationTotal(data);
            const credit = toCredit === true && this.isOrderReceipt(data) && (data.status ?? 'COMPLETED') === 'COMPLETED';
            const parents = await this.assertSalesReceiptParent(data, manager ?? this.transRepo.manager, {
                allowOverpayment: credit || _allowOverpayment === true || allowDraftOverpayment,
            });
            if (credit) excess = await this.resolveReceiptExcess(data, parents, manager, true);
        } else if (isOrderRefundTransaction(data)) {
            this.assertReceiptAllocationTotal(data);
            await this.assertSalesRefundWithinNetPaid(data, manager);
        } else if (this.isPurchasePayment(data)) {
            const splits = Array.isArray(data.allocations) ? data.allocations : [];
            const refs = splits.length ? this.purchasePaymentRefs(splits) : this.referenceCodes(data).map(code => ({ code }));
            const supplierId = Number(data.supplier_id) || null;
            lockedPurchase = await this.purchasingService.lockPaymentOrders(refs, manager, { supplierId });
            purchaseSplits = splits.length ? splits : this.purchaseReferenceSplit(data, lockedPurchase);
            const supplier = this.resolvePurchasePaymentSupplier(purchaseSplits, lockedPurchase, supplierId);
            restData.supplier_id = supplier.id;
            restData.reference_type = refTypeNorm;
            data = { ...data, supplier_id: supplier.id };
        }

        await this.assertTransactionVisible(data, actor, manager);
        const isCashFlow = isCashFlowTransaction(data);
        let payload: any;
        if (!isCashFlow) {
            // Bút toán không dùng tiền (giá vốn, đảo giá vốn, cấn trừ công nợ...): giữ cash_account_id = null
            payload = { ...restData, cash_account_id: null };
        } else {
            const isAutoPath =
                Boolean(data._autoAccount) ||
                refTypeNorm === 'SHIPPING';
            const rawAccountId = data.cash_account_id ?? data.account_id;
            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService && !(data.status === 'DRAFT' && this.isOrderReceipt(data) && rawAccountId == null)) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: isAutoPath,
                    channel: 'AUTO',
                    manager,
                });
            }
            payload = resolvedAccountId !== undefined
                ? { ...restData, cash_account_id: resolvedAccountId }
                : restData;
        }

        let saved = await repo.save(repo.create(payload as Partial<Transaction>));
        if (excess) await this.recordReceiptOverpaymentCredit(excess.order, saved, excess.amount, actor, manager);
        if (manager && saved.status === 'COMPLETED') {
            if (this.isPurchasePayment(saved)) {
                const applied = await this.applyPurchasePaymentSplits(purchaseSplits, manager, lockedPurchase);
                if (applied.some(split => split.child_allocations?.length)) {
                    saved.allocations = applied;
                    saved = await repo.save(saved);
                }
                if (saved.supplier_id && typeof this.suppliersService?.adjustDebt === 'function') {
                    await this.suppliersService.adjustDebt(saved.supplier_id, -Number(saved.amount || 0), manager);
                }
            }
            if (isSalesReceipt || isOrderRefundTransaction(saved)) {
                await this.syncReceiptOrders(saved, manager);
            }
        }
        return saved;
    }

    private resolveClientRequestId(data: any, headerKey?: string): string | null {
        return normalizeClientRequestId(headerKey ?? data?.client_request_id ?? data?.clientRequestId);
    }

    private paymentRequestFingerprint(payload: unknown): string {
        return clientRequestFingerprint(payload);
    }

    private async acquirePaymentIdempotencyLock(clientRequestId: string, manager?: EntityManager) {
        const dbType = manager?.connection?.options?.type || this.transRepo?.manager?.connection?.options?.type;
        await acquireClientRequestLock(manager, PAYMENT_IDEMPOTENCY_LOCK_NAMESPACE, clientRequestId, dbType);
    }

    private async findIdempotentPayment(
        repo: Repository<Transaction>,
        clientRequestId: string,
        fingerprint: string | ((existing: Transaction) => boolean),
        isFallbackMatch: (existing: Transaction) => boolean,
        manager?: EntityManager,
        actor?: ScopeActor | null,
    ): Promise<Transaction | null> {
        await this.acquirePaymentIdempotencyLock(clientRequestId, manager);
        const existing = await repo.findOne({ where: { client_request_id: clientRequestId } });
        if (!existing) return null;
        await this.assertTransactionVisible(existing, actor, manager);
        const matches = existing.client_request_fingerprint != null
            ? typeof fingerprint === 'string'
                ? existing.client_request_fingerprint === fingerprint
                : fingerprint(existing)
            : isFallbackMatch(existing);
        if (!matches) {
            throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu thanh toán khác');
        }
        return this.sanitizeTransaction(existing);
    }

    // Payment Sales (Thu tiền)
    private async assertTransferAccount(trans: Partial<Transaction>, accountId: number | null, manager: EntityManager) {
        if (trans.type !== 'INCOME' || trans.reference_type !== 'SALES' || !isPosTransfer(trans.payment_method)) return;
        const account = accountId && await manager.getRepository(CashAccount).findOne({ where: { id: accountId } });
        if (!account || account.type !== 'BANK') {
            throw new BadRequestException({
                statusCode: 400,
                code: 'TRANSFER_NEEDS_BANK_ACCOUNT',
                message: 'Khoản chuyển khoản phải ghi vào tài khoản ngân hàng. Vui lòng chọn lại tài khoản nhận tiền.',
            });
        }
    }

    async createPayment(data: CreatePaymentDto, clientRequestIdHeader?: string, actor?: ScopeActor | null, rights?: PaymentAccess) {
        const clientRequestId = this.resolveClientRequestId(data, clientRequestIdHeader);
        const amountNum = Number(data?.amount);
        if (
            data?.amount === null ||
            data?.amount === '' ||
            typeof data?.amount === 'boolean' ||
            !Number.isFinite(amountNum) ||
            amountNum <= 0
        ) {
            throw new BadRequestException('Số tiền thanh toán phải là số hữu hạn lớn hơn 0');
        }
        const amountCents = Math.round(amountNum * 100);
        const type = data?.type || 'INCOME';
        if (type !== 'INCOME' && type !== 'EXPENSE') {
            throw new BadRequestException('Loại giao dịch không hợp lệ');
        }
        const status = data?.status || 'COMPLETED';
        const credit = type === 'INCOME' && status === 'COMPLETED' && data.overpayment_to_credit === true;
        if (credit && !rights?.financeUpdate) throw new ForbiddenException();
        const rawAccountId = data?.cash_account_id ?? data?.account_id;
        const refCode = data?.refCode != null ? String(data.refCode).trim() : null;
        const fingerprint = clientRequestId
            ? this.paymentRequestFingerprint({
                scope: 'SO_PAYMENT',
                ...(credit ? { overpayment_to_credit: true } : {}),
                type,
                status,
                amountCents,
                refCode,
                date: data?.date != null ? normalizeDateOnly(data.date) : null,
                note: data?.note ?? null,
                partner: (data?.customerName ?? data?.partnerName) ?? null,
                cash_account_id: rawAccountId != null ? Number(rawAccountId) : null,
                allocations: data?.allocations ?? null,
                attachments: Array.isArray(data?.attachments) ? data.attachments : [],
            })
            : null;

        return this.runInTransaction(async manager => {
            const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
            if (clientRequestId && fingerprint) {
                const replay = await this.findIdempotentPayment(
                    repo,
                    clientRequestId,
                    fingerprint,
                    (existing) =>
                        !credit && existing.reference_type === 'SALES' &&
                        existing.type === type &&
                        existing.status === status &&
                        Math.round(Number(existing.amount) * 100) === amountCents &&
                        (existing.reference_code ?? null) === refCode,
                    manager,
                    actor,
                );
                if (replay) return replay;
            }

            const txDate = normalizeDateOnly(data.date);
            await this.assertPeriodOpenForDate(txDate, manager, {
                contextLabel: 'tạo phiếu thu đơn bán',
            });

            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService && !(type === 'INCOME' && status === 'DRAFT' && rawAccountId == null)) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: false,
                    manager,
                });
            }
            const trans = repo.create({
                date: txDate,
                type,
                amount: amountNum,
                reference_code: refCode,
                reference_type: 'SALES',
                description: data.note,
                partner_name: data.customerName || data.partnerName, // Support both keys
                attachments: data.attachments || [], // <--- Save Attachments
                allocations: data.allocations || null, // Lưu JSON phân bổ
                status,
                ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
                ...(clientRequestId ? { client_request_id: clientRequestId, client_request_fingerprint: fingerprint } : {}),
            });
            this.assertReceiptAllocationTotal({ ...trans, order_codes: data.order_codes });
            const parents = await this.assertSalesReceiptParent(trans, manager, {
                allowOverpayment: credit || data.allow_overpayment === true,
            });
            await this.assertTransactionVisible(trans, actor, manager);
            const excess = credit ? await this.resolveReceiptExcess(trans, parents, manager, true) : undefined;
            const savedTrans = await repo.save(trans);
            if (excess) await this.recordReceiptOverpaymentCredit(excess.order, savedTrans, excess.amount, actor, manager);

            // Sync SO Payment Status
            if (savedTrans.type === 'INCOME' && savedTrans.status === 'COMPLETED') {
                await this.syncReceiptOrders(savedTrans, manager);
            }

            return this.sanitizeTransaction(savedTrans);
        });
    }

    private assertSingleSalesReferenceCode(trans: Partial<Transaction>) {
        if (trans.reference_code == null) return;
        const raw = String(trans.reference_code).trim();
        if (!raw) return;
        if (raw.includes(',')) {
            throw new BadRequestException(
                'Phiếu thu đơn bán chỉ được gắn một mã tham chiếu chính; khi thu nhiều đơn hãy dùng danh sách phân bổ (allocations).',
            );
        }
    }

    private assertReceiptAllocationTotal(
        { type, reference_type, amount, allocations, order_codes }: Partial<Transaction> & { order_codes?: unknown },
    ) {
        const isSalesRefund = isOrderRefundTransaction({ type, reference_type });
        if (!Array.isArray(allocations) || allocations.length === 0) {
            // FE gửi kèm danh sách đơn đã chọn (order_codes). Thu nhiều đơn mà không có phân bổ
            // thì phiếu sẽ không gắn đơn nào (reference_code = null) — chặn.
            const selectedCodes = Array.isArray(order_codes)
                ? new Set(order_codes.map(code => String(code ?? '').trim()).filter(Boolean))
                : new Set<string>();
            if (selectedCodes.size >= 2 && this.isSalesReceiptPayload({ type, reference_type })) {
                throw new BadRequestException(
                    'Phiếu thu chọn từ 2 đơn hàng trở lên phải có danh sách phân bổ số tiền cho từng đơn.',
                );
            }
            return;
        }
        if (!this.isSalesReceiptPayload({ type, reference_type }) && !isSalesRefund) return;

        let totalCents = 0;
        for (const allocation of allocations) {
            const refCode = typeof allocation?.refCode === 'string' ? allocation.refCode.trim() : '';
            const cents = allocationCents(allocation?.amount);
            if (!refCode || refCode.includes(',') || !Number.isSafeInteger(cents) || cents <= 0) {
                throw new BadRequestException(
                    isSalesRefund
                        ? 'Mỗi dòng phân bổ phiếu hoàn tiền phải có một mã đơn hàng hợp lệ và số tiền dương.'
                        : 'Mỗi dòng phân bổ phiếu thu phải có một mã đơn hàng hợp lệ và số tiền dương.',
                );
            }
            // Store the same code used for the locked receivable check and payment lookup.
            allocation.refCode = refCode;
            allocation.amount = cents / 100;
            totalCents += cents;
        }
        const receiptCents = allocationCents(amount);
        if (!Number.isSafeInteger(totalCents) || totalCents !== receiptCents) {
            const label = isSalesRefund ? 'phiếu hoàn tiền' : 'phiếu thu';
            throw new BadRequestException(
                `Tổng số tiền phân bổ (${(totalCents / 100).toFixed(2)} đ) phải bằng số tiền ${label} (${(receiptCents / 100).toFixed(2)} đ).`,
            );
        }
    }

    private referenceCodes(trans: Partial<Transaction>) {
        const references = [trans.reference_code];
        for (const allocation of Array.isArray(trans.allocations) ? trans.allocations : []) {
            if (allocation) references.push(allocation.refCode, allocation.poCode);
        }
        return references.flatMap(reference => String(reference ?? '').split(',').map(code => code.trim()).filter(Boolean));
    }

    private assertNoOpeningReference(trans: Partial<Transaction>) {
        if (trans.customer_opening_balance_id != null || trans.customer_opening_balance != null ||
            this.referenceCodes(trans).some(code => /^DKKH-/i.test(code))) {
            throw new BadRequestException('Hãy dùng nghiệp vụ thu công nợ đầu kỳ');
        }
    }

    async recordOpeningReceipt(openingId: number, data: any, clientRequestIdHeader?: string, actor?: ScopeActor | null) {
        const clientRequestId = this.resolveClientRequestId(data, clientRequestIdHeader);
        if (!clientRequestId) throw new BadRequestException('Cần client_request_id để lập phiếu thu');
        const date = normalizeDateOnly(data.date ?? todayVN());
        const amount = Number(data.amount);
        const cashAccountId = data.cash_account_id ?? data.account_id;
        const fingerprint = this.paymentRequestFingerprint({
            scope: 'CUSTOMER_OPENING_RECEIPT', openingId, amount,
            date: data.date == null ? null : date,
            cashAccountId: cashAccountId == null ? null : Number(cashAccountId),
            description: data.description ?? null,
        });

        return this.transRepo.manager.transaction(async manager => {
            const repo = manager.getRepository(Transaction);
            const replay = await this.findIdempotentPayment(repo, clientRequestId, fingerprint, () => false, manager, actor);
            if (replay) return replay;
            await this.assertPeriodsOpen([date], manager);
            const opening = await this.lockOpeningBalance(openingId, manager);
            const receipt = repo.create({
                type: 'INCOME',
                status: 'COMPLETED',
                reference_type: 'SALES',
                reference_code: opening.code,
                customer_opening_balance_id: opening.id,
                amount,
                date,
                description: data.description,
                client_request_id: clientRequestId,
                client_request_fingerprint: fingerprint,
            });
            await this.assertTransactionVisible(receipt, actor, manager);
            await this.assertOpeningReceiptAmount(receipt, opening, manager);
            if (this.cashAccountsService) {
                receipt.cash_account_id = await this.cashAccountsService.resolveAccountForWrite(cashAccountId, {
                    allowAutoDefault: false, manager,
                });
            }
            const customer = await manager.getRepository(Customer).findOne({ where: { id: opening.customer_id } });
            receipt.partner_name = customer?.name ?? null;
            return this.sanitizeTransaction(await repo.save(receipt));
        });
    }

    private async lockOpeningBalance(id: number, manager: EntityManager) {
        const opening = await lockFinanceRow(manager.getRepository(CustomerOpeningBalance), { id });
        if (!opening) throw new NotFoundException('Không tìm thấy khoản đầu kỳ');
        return opening;
    }

    private async assertOpeningReceiptAmount(
        receipt: Partial<Transaction>, opening: CustomerOpeningBalance, manager: EntityManager,
    ) {
        const scaled = Number(receipt.amount) * 100;
        const cents = Math.round(scaled);
        if (!Number.isSafeInteger(cents) || cents <= 0 || Number(receipt.amount) !== cents / 100) {
            throw new BadRequestException('Số tiền thu phải dương và có tối đa hai chữ số thập phân');
        }
        const date = normalizeDateOnly(receipt.date);
        if (date < opening.as_of_date || date > todayVN()) {
            throw new BadRequestException('Ngày thu phải từ ngày chuyển đổi đến ngày hiện tại');
        }
        const payments = await findOrderPayments(manager.getRepository(Transaction), [opening.code]);
        const otherPayments = payments.filter(payment => payment.id !== receipt.id);
        const paid = summarizeOrderPayments(otherPayments, opening.code).paid_amount;
        if (cents > Math.round(Number(opening.amount) * 100) - Math.round(paid * 100)) {
            throw new BadRequestException('Số tiền thu vượt số dư công nợ đầu kỳ');
        }
    }

    private async assertSalesReceiptParent(
        trans: Partial<Transaction>,
        manager: EntityManager,
        options?: { lockedParents?: SalesOrder[]; excludeTransactionId?: number; allowOverpayment?: boolean },
    ) {
        if (this.isSalesReceiptPayload(trans)) {
            this.assertSingleSalesReferenceCode(trans);
        }
        this.assertNoOpeningReference(trans);
        const parents = options?.lockedParents ?? await lockFinanceRows(
            manager.getRepository(SalesOrder),
            [...new Set(this.referenceCodes(trans))].map(order_code => ({ order_code })),
        );
        if (parents.some(order => order.status === SalesOrderStatus.CANCELLED)) {
            throw new BadRequestException('Không thể tạo phiếu thu cho đơn hàng đã hủy');
        }
        await this.assertSalesReceiptWithinReceivable(trans, parents, manager, options);
        return parents;
    }

    private async assertSalesReceiptWithinReceivable(
        trans: Partial<Transaction>,
        parents: SalesOrder[],
        manager: EntityManager,
        options?: { excludeTransactionId?: number; allowOverpayment?: boolean },
    ) {
        if (!this.isSalesReceiptPayload(trans) || trans.type !== 'INCOME' || trans.status === 'CANCELLED') return;
        const parentByCode = new Map(parents.map(order => [order.order_code, order]));
        const allocations = Array.isArray(trans.allocations) ? trans.allocations : [];
        if (allocations.length > 0) {
            const allocatedCentsByCode = new Map<string, number>();
            for (const alloc of allocations) {
                const code = String(alloc?.refCode || '').trim();
                if (!code) continue;
                allocatedCentsByCode.set(
                    code,
                    (allocatedCentsByCode.get(code) ?? 0) + allocationCents(alloc?.amount || 0),
                );
            }
            // Phiếu thu đơn bán (SALES/cấn trừ, hoặc phiếu thu tự do có ít nhất một dòng trỏ tới đơn thật):
            // mã đơn không tồn tại sẽ né được kiểm tra vượt công nợ — chặn và nêu mã.
            const refTypeNorm = normalizeReferenceType(trans.reference_type);
            const orderLinked = refTypeNorm === 'SALES' || refTypeNorm === 'CUSTOMER_CREDIT_OFFSET' ||
                [...allocatedCentsByCode.keys()].some(code => parentByCode.has(code));
            for (const [code, allocatedCents] of allocatedCentsByCode) {
                const order = parentByCode.get(code);
                if (!order && orderLinked) {
                    throw new BadRequestException(`Không tìm thấy đơn hàng ${code} trong phân bổ phiếu thu.`);
                }
                if (!order || order.total_amount == null || options?.allowOverpayment) continue;
                const remaining = await this.getOrderRemainingReceivable(order, manager, options?.excludeTransactionId);
                if (allocatedCents > Math.round(remaining * 100)) {
                    throw new BadRequestException(
                        `Số tiền phân bổ cho đơn ${code} (${(allocatedCents / 100).toLocaleString()}đ) vượt quá số còn phải thu của đơn (${remaining.toLocaleString()}đ). Nếu là khoản phát sinh, chọn “Thu/chi ngoài gắn đơn”.`,
                    );
                }
            }
            return;
        }

        if (!trans.reference_code || options?.allowOverpayment) return;
        const code = String(trans.reference_code).trim();
        const order = parentByCode.get(code);
        if (!order || order.total_amount == null) return;
        const remaining = await this.getOrderRemainingReceivable(order, manager, options?.excludeTransactionId);
        const receiptAmount = Number(trans.amount || 0);
        if (Math.round(receiptAmount * 100) > Math.round(remaining * 100)) {
            throw new BadRequestException(
                `Số tiền thu cho đơn ${code} (${receiptAmount.toLocaleString()}đ) vượt quá số còn phải thu của đơn (${remaining.toLocaleString()}đ). Nếu là khoản phát sinh, chọn “Thu/chi ngoài gắn đơn”.`,
            );
        }
    }

    private async resolveReceiptExcess(
        trans: Partial<Transaction>,
        parents: SalesOrder[],
        manager: EntityManager,
        toCredit: boolean,
    ) {
        const parentByCode = new Map(parents.map(order => [order.order_code, order]));
        const allocations = Array.isArray(trans.allocations) ? trans.allocations : [];
        const allocatedCentsByCode = new Map<string, number>();
        for (const alloc of allocations) {
            const code = String(alloc?.refCode || '').trim();
            if (!code) continue;
            allocatedCentsByCode.set(code, (allocatedCentsByCode.get(code) ?? 0) + allocationCents(alloc?.amount || 0));
        }
        if (allocatedCentsByCode.size > 1) {
            const refTypeNorm = normalizeReferenceType(trans.reference_type);
            const orderLinked = refTypeNorm === 'SALES' || refTypeNorm === 'CUSTOMER_CREDIT_OFFSET' ||
                [...allocatedCentsByCode.keys()].some(c => parentByCode.has(c));
            for (const [code, allocatedCents] of allocatedCentsByCode) {
                const order = parentByCode.get(code);
                if (!order) {
                    if (orderLinked) {
                        throw new BadRequestException(`Không tìm thấy đơn hàng ${code} trong phân bổ phiếu thu.`);
                    }
                    continue;
                }
                if (order.total_amount == null) continue;
                const remaining = await this.getOrderRemainingReceivable(order, manager);
                if (allocatedCents > Math.round(remaining * 100)) {
                    throw new BadRequestException(
                        `Phiếu thu phân bổ nhiều đơn vượt số còn phải thu của đơn ${code}; hãy trả lại để sửa số tiền.`,
                    );
                }
            }
            return;
        }
        const code = allocatedCentsByCode.size === 1
            ? [...allocatedCentsByCode.keys()][0]
            : String(trans.reference_code || '').trim();
        if (!code) return;
        const order = parentByCode.get(code);
        if (!order) {
            if (allocatedCentsByCode.size === 1) {
                throw new BadRequestException(`Không tìm thấy đơn hàng ${code} trong phân bổ phiếu thu.`);
            }
            return;
        }
        if (order.total_amount == null) return;
        const remaining = await this.getOrderRemainingReceivable(order, manager);
        const receiptCents = allocatedCentsByCode.size === 1
            ? allocatedCentsByCode.get(code)!
            : Math.round(Number(trans.amount || 0) * 100);
        const excessCents = receiptCents - Math.round(remaining * 100);
        if (excessCents <= 0) return;
        const excess = excessCents / 100;
        if (!toCredit) {
            throw new BadRequestException({
                statusCode: 400,
                message: `Số tiền thu cho đơn ${code} vượt quá số còn phải thu ${excess.toLocaleString('vi-VN')} đ`,
                code: 'RECEIPT_OVERPAID',
                excess,
                remaining,
            });
        }
        if (!order.customer_id) {
            throw new BadRequestException('Đơn hàng chưa gắn khách hàng nên không thể ghi phần dư thành Credit');
        }
        return { order, amount: excess };
    }

    private async recordReceiptOverpaymentCredit(
        order: SalesOrder,
        trans: Transaction,
        excess: number,
        actor: ScopeActor | null | undefined,
        manager: EntityManager,
    ) {
        const idempotencyKey = `receipt-overpay-${trans.id}`;
        const note = `Phần dư từ phiếu thu #${trans.id} của đơn ${order.order_code}`;
        const createdBy = (actor as any)?.username ?? null;
        if (this.customersService?.addCredit) {
            await this.customersService.addCredit(
                order.customer_id!,
                excess,
                CreditTransactionType.ADD,
                note,
                order.order_code,
                {
                    salesOrderId: order.id,
                    transactionId: trans.id,
                    idempotencyKey,
                    createdBy,
                    manager,
                },
            );
            return;
        }
        if (!this.customerRepo || !this.creditRepo) {
            throw new BadRequestException('Chưa cấu hình dịch vụ Credit khách hàng');
        }
        const customerRepo = manager.getRepository(Customer);
        const creditRepo = manager.getRepository(CustomerCredit);
        const customer = await customerRepo.findOne({
            where: { id: Number(order.customer_id) },
            lock: { mode: 'pessimistic_write' },
        });
        if (!customer) throw new NotFoundException('Không tìm thấy khách hàng của đơn hàng');
        const existing = await creditRepo.findOne({
            where: { customer_id: customer.id, idempotency_key: idempotencyKey },
        });
        if (existing) return;
        const credit = creditRepo.create({
            customer_id: customer.id,
            type: CreditTransactionType.ADD,
            amount: excess,
            note,
            reference_code: order.order_code,
            sales_order_id: order.id,
            transaction_id: trans.id,
            idempotency_key: idempotencyKey,
            created_by: createdBy,
        });
        await creditRepo.save(credit);
        customer.credit_balance = Math.round((Number(customer.credit_balance || 0) + excess) * 100) / 100;
        await customerRepo.save(customer);
    }

    async getOrderOverpaymentCreditedBreakdown(
        order: { id?: number | null; order_code: string; customer_id?: number | null },
        manager?: EntityManager,
        options?: { receiptTxIds?: number[]; excludeCreditIds?: number[] },
    ): Promise<{ total: number; byTransactionId: Map<number, number> }> {
        let creditRepo: Repository<CustomerCredit> | undefined = this.creditRepo;
        if (manager && typeof manager.getRepository === 'function') {
            try {
                creditRepo = manager.getRepository(CustomerCredit) ?? this.creditRepo;
            } catch {
                creditRepo = this.creditRepo;
            }
        }
        if (!creditRepo || typeof creditRepo.find !== 'function') {
            return { total: 0, byTransactionId: new Map() };
        }
        let receiptTxIds: Set<number>;
        if (options?.receiptTxIds) {
            receiptTxIds = new Set(options.receiptTxIds.map(Number).filter(Boolean));
        } else {
            let transRepo: Repository<Transaction> | undefined = this.transRepo;
            if (manager && typeof manager.getRepository === 'function') {
                try {
                    transRepo = manager.getRepository(Transaction) ?? this.transRepo;
                } catch {
                    transRepo = this.transRepo;
                }
            }
            const receipts = transRepo && typeof transRepo.find === 'function'
                ? await findOrderPayments(transRepo, [order.order_code], false)
                : [];
            receiptTxIds = new Set(
                receipts
                    .filter(r => {
                        if (isNonSalesIncome(r)) return false;
                        const kind = normalizeReferenceType(r.reference_type);
                        return kind !== 'CUSTOMER_CREDIT_OFFSET' && kind !== 'CUSTOMER_CREDIT_OFFSET_REVERSAL';
                    })
                    .map(r => Number(r.id))
                    .filter(Boolean),
            );
        }

        const where: FindOptionsWhere<CustomerCredit> | FindOptionsWhere<CustomerCredit>[] =
            order.customer_id != null
                ? { customer_id: Number(order.customer_id) }
                : [
                    ...(order.id != null ? [{ sales_order_id: Number(order.id) }] : []),
                    ...(order.order_code ? [{ reference_code: order.order_code }] : []),
                    ...(receiptTxIds.size > 0 ? [{ transaction_id: In([...receiptTxIds]) }] : []),
                ];
        if (Array.isArray(where) && where.length === 0) {
            return { total: 0, byTransactionId: new Map() };
        }
        const credits = (await creditRepo.find({ where })) ?? [];
        const reversedTargetIds = new Set(
            credits
                .map(c => c.reversed_credit_id)
                .filter(id => id != null)
                .map(Number),
        );
        const excludedIds = new Set((options?.excludeCreditIds ?? []).map(Number).filter(Boolean));

        let totalCents = 0;
        const byTxCents = new Map<number, number>();
        for (const c of credits) {
            if (c.type !== CreditTransactionType.ADD) continue;
            if (c.reversed_credit_id != null) continue;
            if (reversedTargetIds.has(Number(c.id))) continue;
            if (excludedIds.has(Number(c.id))) continue;
            const txId = c.transaction_id != null ? Number(c.transaction_id) : null;
            const sameOrderId = c.sales_order_id != null && order.id != null && Number(c.sales_order_id) === Number(order.id);
            const matchesReceiptTx =
                txId != null && receiptTxIds.has(txId) && (c.sales_order_id == null || sameOrderId);
            const matchesLegacyOverpay =
                txId == null && (sameOrderId || (c.sales_order_id == null && c.reference_code === order.order_code));
            if (!matchesReceiptTx && !matchesLegacyOverpay) continue;
            const cents = allocationCents(c.amount || 0);
            if (cents <= 0) continue;
            totalCents += cents;
            if (txId != null) {
                byTxCents.set(txId, (byTxCents.get(txId) ?? 0) + cents);
            }
        }
        return {
            total: totalCents / 100,
            byTransactionId: new Map([...byTxCents.entries()].map(([id, cents]) => [id, cents / 100])),
        };
    }

    async getOrderOverpaymentCreditedAmount(
        order: { id?: number | null; order_code: string; customer_id?: number | null },
        manager?: EntityManager,
        options?: { receiptTxIds?: number[]; excludeCreditIds?: number[] },
    ): Promise<number> {
        const breakdown = await this.getOrderOverpaymentCreditedBreakdown(order, manager, options);
        return breakdown.total;
    }

    private async assertSalesRefundWithinNetPaid(
        trans: Partial<Transaction>,
        manager?: EntityManager,
        excludeTransactionId?: number,
    ) {
        this.assertNoOpeningReference(trans);
        const allocations = Array.isArray(trans.allocations) ? trans.allocations : [];
        if (allocations.some((a: any) => !String(a?.refCode || '').trim())) {
            throw new BadRequestException('Phân bổ phiếu hoàn tiền phải có mã đơn hàng hợp lệ (refCode)');
        }
        const codes = allocations.length > 0
            ? [...new Set(allocations.map((a: any) => String(a.refCode).trim()))]
            : [...new Set(this.referenceCodes(trans))];
        if (codes.length === 0) {
            throw new BadRequestException('Phiếu hoàn tiền đơn bán phải tham chiếu mã đơn hàng hợp lệ');
        }
        if (allocations.length === 0 && codes.length > 1) {
            throw new BadRequestException('Phiếu hoàn tiền nhiều đơn hàng phải sử dụng phân bổ (allocations)');
        }

        const ordersRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        const keys = codes.map(order_code => ({ order_code }));
        const parents = await lockFinanceRows(ordersRepo, keys, Boolean(manager));
        const parentByCode = new Map(parents.map(order => [order.order_code, order]));
        for (const order of parents) {
            if (order.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Không thể tạo phiếu hoàn tiền cho đơn hàng đã hủy');
            }
        }
        if (trans.status === 'CANCELLED') {
            return;
        }
        for (const code of codes) {
            const order = parentByCode.get(code);
            if (!order) continue;
            const refundAmount = getOrderAllocatedAmount(trans, code);
            const refundCents = Math.round(refundAmount * 100);
            if (!Number.isFinite(refundAmount) || refundCents <= 0) {
                throw new BadRequestException(`Số tiền hoàn cho đơn ${code} phải lớn hơn 0`);
            }
            const { paid_amount: netPaid, creditedIds } = await this.computeNetOrderPayment(
                order,
                code,
                manager,
                excludeTransactionId,
            );
            const overpaymentCredited = await this.getOrderOverpaymentCreditedAmount(order, manager, {
                excludeCreditIds: creditedIds,
            });
            const netPaidCents = Math.round(netPaid * 100);
            const overpaymentCreditedCents = Math.round(overpaymentCredited * 100);
            const refundableCents = Math.max(0, netPaidCents - overpaymentCreditedCents);
            if (refundCents > refundableCents) {
                if (overpaymentCreditedCents > 0) {
                    throw new BadRequestException(
                        `Số tiền hoàn (${refundAmount.toLocaleString()}đ) cho đơn ${code} vượt quá số tiền có thể hoàn (${(refundableCents / 100).toLocaleString()}đ, trong đó ${overpaymentCredited.toLocaleString()} đ đã ghi Credit cho khách)`,
                    );
                }
                throw new BadRequestException(
                    `Số tiền hoàn (${refundAmount.toLocaleString()}đ) cho đơn ${code} vượt quá số tiền đã thu ròng (${netPaid.toLocaleString()}đ)`,
                );
            }
        }
    }

    private async syncReceiptOrders(receipt: Transaction, manager?: EntityManager) {
        if (receipt.is_external_order) return;
        for (const code of [...new Set(this.referenceCodes(receipt))].sort()) {
            await this.syncSOPaymentStatus(code, manager);
        }
    }

    // --- CẬP NHẬT: THANH TOÁN PO (CHI TIỀN) ---
    async createPOPayment(data: any, clientRequestIdHeader?: string) {
        const clientRequestId = this.resolveClientRequestId(data, clientRequestIdHeader);
        if (!clientRequestId) throw new BadRequestException('Cần client_request_id để thanh toán đơn mua');
        // Hỗ trợ truyền mảng poCode hoặc string
        const poCodes = Array.isArray(data.poCode) ? data.poCode : [data.poCode].filter(Boolean);

        const isSingle = poCodes.length === 1;
        const refCode = isSingle ? String(poCodes[0]) : data.reference_code;
        const allocations = data.allocations || (isSingle ? [{ poCode: String(poCodes[0]), amount: Number(data.amount) }] : null);

        return this.createBulkPoPayment({
            supplier_id: data.supplier_id,
            po_ids: poCodes,
            reference_code: refCode,
            amount: data.amount,
            note: data.note,
            date: data.date,
            vatCode: data.vatCode,
            vatUrl: data.vatUrl,
            attachments: data.attachments || [],
            partnerName: data.partnerName,
            allocations: allocations,
            cash_account_id: data.cash_account_id ?? data.account_id,
            status: data.status,
        }, clientRequestId, true);
    }

    async createBulkPoPayment(data: any, clientRequestIdHeader?: string, fromSingleEndpoint = false) {
        const clientRequestId = this.resolveClientRequestId(data, clientRequestIdHeader);
        if (!clientRequestId) throw new BadRequestException('Cần client_request_id để thanh toán đơn mua');
        const totalAmount = Number(data?.amount);
        const rawAccountId = data?.cash_account_id ?? data?.account_id;
        const status = data?.status || 'COMPLETED';
        const allocations = Array.isArray(data?.allocations) ? data.allocations : [];
        const single = data?.po_ids?.length === 1 ? data.po_ids[0] : null;
        const splits = allocations.length || single == null ? allocations : [
            /^\d+$/.test(String(single)) ? { po_id: Number(single), amount: totalAmount }
                : { poCode: String(single), amount: totalAmount },
        ];
        const requestContent = {
            scope: 'PO_PAYMENT',
            status,
            amountCents: Number.isFinite(totalAmount) ? Math.round(totalAmount * 100) : null,
            date: data?.date != null ? normalizeDateOnly(data.date) : null,
            reference_code: data?.reference_code != null ? String(data.reference_code).trim() : null,
            note: data?.note ?? null,
            vatCode: data?.vatCode ?? null,
            vatUrl: data?.vatUrl ?? null,
            attachments: Array.isArray(data?.attachments) ? data.attachments : [],
            supplier_id: data?.supplier_id != null ? Number(data.supplier_id) : null,
            partnerName: data?.partnerName ?? null,
            cash_account_id: rawAccountId != null ? Number(rawAccountId) : null,
            splits: splits.map((s: any) => ({
                po_id: s?.po_id != null ? Number(s.po_id) : null,
                poCode: s?.poCode != null ? String(s.poCode).trim() : null,
                amountCents: Number.isFinite(Number(s?.amount)) ? Math.round(Number(s.amount) * 100) : null,
            })),
        };
        const fingerprint = this.paymentRequestFingerprint({ ...requestContent, scope: 'PO_PAYMENT_V2' });
        const legacyFingerprint = this.paymentRequestFingerprint(requestContent);

        // data: { po_ids: any[], reference_code?: string, amount: number, note: string, date: Date, vatCode, vatUrl, attachments?: string[], partnerName, supplier_id, allocations: any[], cash_account_id }
        return this.runInTransaction(async (manager) => {
            const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
            const matches = (existing: Transaction) => {
                const stored = existing.client_request_fingerprint;
                if (stored === fingerprint || stored === legacyFingerprint) return true;
                // Các phiếu chi lẻ cũ lưu dấu vân tay sau khi bổ sung thông tin NCC từ PO.
                return fromSingleEndpoint && stored === this.paymentRequestFingerprint({
                    ...requestContent,
                    supplier_id: requestContent.supplier_id ?? existing.supplier_id ?? null,
                    partnerName: requestContent.partnerName ?? existing.partner_name ?? null,
                });
            };
            const replay = await this.findIdempotentPayment(repo, clientRequestId, matches, () => false, manager);
            if (replay) return replay;

            const txDate = normalizeDateOnly(data.date);
            await this.assertPeriodOpenForDate(txDate, manager, {
                contextLabel: 'tạo phiếu chi mua hàng',
            });

            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: false,
                    manager,
                });
            }

            if (!Number.isFinite(totalAmount) || totalAmount <= 0) {
                throw new BadRequestException('Số tiền phiếu chi đơn mua phải lớn hơn 0');
            }

            if (splits.length === 0) {
                throw new BadRequestException('Phiếu chi đơn mua phải có danh sách phân bổ hợp lệ cho từng đơn mua (PO)');
            }
            for (const split of splits) {
                const hasPoId = split?.po_id != null && Number.isInteger(Number(split.po_id)) && Number(split.po_id) > 0;
                const hasPoCode = typeof split?.poCode === 'string' && split.poCode.trim().length > 0;
                const splitAmount = Number(split?.amount);
                if ((!hasPoId && !hasPoCode) || !Number.isFinite(splitAmount) || splitAmount <= 0) {
                    throw new BadRequestException('Mỗi dòng phân bổ PO phải có mã hoặc ID đơn mua hợp lệ và số tiền dương');
                }
            }
            const totalCents = Math.round(totalAmount * 100);
            const allocatedCents = splits.reduce((sum: number, s: any) => sum + Math.round(Number(s.amount) * 100), 0);
            if (totalCents !== allocatedCents) {
                throw new BadRequestException('Tổng tiền phân bổ các đơn mua phải bằng tổng số tiền phiếu chi');
            }

            const supplierId = Number(data.supplier_id) || null;
            const locked = await this.purchasingService.lockPaymentOrders(this.purchasePaymentRefs(splits), manager, { supplierId });
            const supplier = this.resolvePurchasePaymentSupplier(splits, locked, supplierId);
            const savedSplits = status === 'COMPLETED' ? await this.applyPurchasePaymentSplits(splits, manager, locked) : splits;

            if (status === 'COMPLETED' && typeof this.suppliersService?.adjustDebt === 'function') {
                await this.suppliersService.adjustDebt(supplier.id, -totalAmount, manager);
            }

            // 1. Create Transaction
            const trans = repo.create({
                date: txDate,
                type: 'EXPENSE',
                status,
                amount: totalAmount,
                reference_code: data.reference_code || `BULK-PO-${Date.now()}`,
                reference_type: 'PURCHASE',
                description: data.note || `Thanh toán công nợ NCC`,
                partner_name: data.partnerName || supplier.name,
                supplier_id: supplier.id,
                vat_invoice_code: data.vatCode,
                vat_invoice_url: data.vatUrl,
                attachments: data.attachments || null,
                allocations: savedSplits.length ? savedSplits : null,
                ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
                client_request_id: clientRequestId,
                client_request_fingerprint: fingerprint,
            });
            const savedTrans = await repo.save(trans);

            return this.sanitizeTransaction(savedTrans);
        });
    }

    private isPurchasePayment(trans: Transaction | null) {
        return !trans?.is_external_order && trans?.type === 'EXPENSE' && ['PURCHASE', 'BULK_PURCHASE'].includes(normalizeReferenceType(trans.reference_type));
    }

    private purchasePaymentRefs(splits: any[]) {
        return splits.map(split => ({
            id: split?.po_id ? Number(split.po_id) : undefined,
            code: typeof split?.poCode === 'string' ? split.poCode.trim() : undefined,
        }));
    }

    private purchaseReferenceSplit(
        data: Partial<Transaction>,
        orders: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
    ) {
        const codes = this.referenceCodes(data).filter(code => orders.byRef.has(`code:${code}`));
        if (new Set(codes).size > 1) {
            throw new BadRequestException('Phiếu chi tham chiếu nhiều đơn mua phải có phân bổ cho từng đơn mua');
        }
        return codes.length ? [{ poCode: codes[0], amount: data.amount }] : [];
    }

    private resolvePurchasePaymentSupplier(
        splits: any[],
        orders: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
        supplierId: number | null,
    ): { id: number; name: string | null } {
        let resolvedId = supplierId;
        let name: string | null = null;
        for (const { id, code } of this.purchasePaymentRefs(splits)) {
            if (!id && !code) throw new BadRequestException('Phân bổ phải có mã hoặc ID đơn mua');
            const matched = orders.byRef.get(id ? `id:${id}` : `code:${code}`);
            const order = matched && orders.locked.get(matched.id);
            if (!order) throw new BadRequestException(`Không tìm thấy đơn mua ${code || id}`);
            if (id && code && code !== order.po_code) {
                throw new BadRequestException('Mã và ID đơn mua trên cùng dòng phân bổ không khớp');
            }
            const hasOtherChildSupplier = order.type === 'POOLED' &&
                matched.child_pos?.some(child => orders.locked.get(child.id)?.supplier_id !== order.supplier_id);
            if (!order.supplier_id || (resolvedId && resolvedId !== order.supplier_id) || hasOtherChildSupplier) {
                throw new BadRequestException('Đơn mua được phân bổ phải thuộc nhà cung cấp của phiếu chi');
            }
            resolvedId = order.supplier_id;
            if (matched.supplier?.id === resolvedId) name ??= matched.supplier.name;
        }
        if (!resolvedId) throw new BadRequestException('Phiếu chi mua hàng phải có đơn mua hoặc nhà cung cấp');
        return { id: resolvedId, name };
    }

    private async applyPurchasePaymentSplits(
        splits: any[],
        manager: EntityManager,
        locked?: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
    ) {
        const paymentResult = await this.updatePurchasePayments(
            splits.map(split => ({ po_id: split.po_id, poCode: split.poCode, amount: split.amount })),
            1, manager, locked,
        );
        return splits.map((split: any) => {
            const refKey = split?.po_id ? `id:${Number(split.po_id)}` : `code:${split?.poCode?.trim()}`;
            const childAllocations = paymentResult?.childAllocationsByRef?.get(refKey);
            return childAllocations?.length
                ? { ...split, child_allocations: childAllocations }
                : split;
        });
    }

    private async updatePurchasePayments(
        splits: any[], direction: number, manager?: EntityManager,
        locked?: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
    ) {
        const allocations = splits.filter(split => split?.po_id || split?.poCode).map(split => ({
            id: split.po_id ? Number(split.po_id) : undefined,
            code: typeof split.poCode === 'string' ? split.poCode.trim() : undefined,
            amount: direction * Number(split.amount),
            ...(Array.isArray(split.child_allocations) && split.child_allocations.length > 0
                ? {
                    childAllocations: split.child_allocations.map((c: any) => ({
                        id: c.po_id ? Number(c.po_id) : undefined,
                        code: c.poCode,
                        amount: direction * Number(c.amount),
                    })),
                }
                : {}),
        }));
        if (allocations.length) return this.purchasingService.updatePayments(allocations, manager, locked);
        return undefined;
    }

    private isMetadataOnly(changes?: Partial<Transaction>) {
        return changes && Object.keys(changes).every(
            key => key === 'description' || key === 'attachments' || key === 'accounting_note',
        );
    }

    private async lockWritableTransaction(
        id: number,
        manager: EntityManager,
        changes?: Partial<Transaction>,
        approvalDate?: string | null,
        accounting = false,
        deleting = false,
    ) {
        const repo = manager.getRepository(Transaction);
        const before = await repo.findOne({ where: { id } });
        if (!before) return null;
        await this.assertPeriodsOpen([before.date, changes?.date, approvalDate], manager);
        const approving = approvalDate !== undefined;
        const opening = before.customer_opening_balance_id == null
            ? null
            : await this.lockOpeningBalance(before.customer_opening_balance_id, manager);
        if (!opening) {
            this.assertNoOpeningReference({ ...before, customer_opening_balance_id: undefined });
            if (changes) this.assertNoOpeningReference(changes);
        } else if (before.status === 'COMPLETED' || before.is_accounting) {
            throw new BadRequestException('Phiếu thu đầu kỳ đã ghi sổ');
        }
        const writable = opening ? undefined : await this.assertTransactionWritable(before, changes, manager, approving, accounting, deleting);
        const purchase = writable?.purchase;
        const salesOrders = writable?.salesOrders;
        const current = await lockFinanceRow(repo, { id });
        if (!current) return null;
        if (this.writeDependencies(before) !== this.writeDependencies(current)) {
            throw new BadRequestException('Giao dịch vừa thay đổi. Vui lòng thử lại.');
        }
        if (opening && (approving || changes)) {
            const next = { ...current, ...changes };
            if (next.customer_opening_balance_id !== opening.id || next.reference_code !== opening.code ||
                next.reference_type !== 'SALES' || next.type !== 'INCOME' ||
                (next.allocations != null && (!Array.isArray(next.allocations) || next.allocations.length > 0)) ||
                (next.status !== 'DRAFT' && next.status !== 'COMPLETED') ||
                (changes && ['id', 'customer_opening_balance', 'client_request_id', 'client_request_fingerprint']
                    .some(key => Object.prototype.hasOwnProperty.call(changes, key)))) {
                throw new BadRequestException('Thông tin liên kết phiếu thu đầu kỳ không hợp lệ');
            }
            await this.assertOpeningReceiptAmount({ ...next, date: approvalDate ?? next.date }, opening, manager);
        }
        return { row: current, purchase, salesOrders };
    }

    private writeDependencies(row: Transaction) {
        return JSON.stringify([row.date, row.type, row.status, row.amount, row.payment_return_reason, row.is_accounting, row.reference_type, row.reference_code, row.allocations, row.customer_opening_balance_id]);
    }

    async lockTransactionPeriod(date: string, manager?: EntityManager) {
        await this.accountingPeriodService?.lockPeriodForDate(date, manager);
    }

    private async assertPeriodsOpen(dates: (string | Date | null | undefined)[], manager?: EntityManager) {
        await this.accountingPeriodService?.assertPeriodsOpen(dates, manager);
    }

    /** Thứ tự khóa chung: NCC trước, sau đó PO theo id tăng dần (xem SuppliersService.lockSuppliers). */
    private async lockSuppliersBeforeOrders(supplierIds: Array<number | null | undefined>, manager?: EntityManager) {
        if (!manager || typeof this.suppliersService?.lockSuppliers !== 'function') return;
        await this.suppliersService.lockSuppliers(supplierIds, manager);
    }

    private async assertTransactionWritable(
        trans: Transaction,
        changes?: Partial<Transaction>,
        manager?: EntityManager,
        approving = false,
        accounting = false,
        deleting = false,
    ) {
        if ([trans.reference_type, changes?.reference_type].some(type =>
            ['SUPPLIER_DEBT_ADJUSTMENT', 'SUPPLIER_CREDIT_APPLIED'].includes(normalizeReferenceType(type) ?? ''))) {
            throw new BadRequestException('Bút toán NCC đã ghi sổ là bất biến');
        }
        // The dedicated account action only sets is_accounting / accounting_invoice_code /
        // accounting_note on an approved transaction, so it is treated as a metadata change.
        const metadataOnly = accounting || this.isMetadataOnly(changes);
        if (!metadataOnly && isStocktakeReferenceType(trans.reference_type)) {
            throw new BadRequestException('Bút toán chênh lệch kiểm kê bất biến — lập bút toán điều chỉnh');
        }
        const codes = new Set<string>();
        const poIds = new Set<number>();
        for (const snapshot of changes ? [trans, { ...trans, ...changes }] : [trans]) {
            for (const code of this.referenceCodes(snapshot)) codes.add(code);
            for (const allocation of Array.isArray(snapshot.allocations) ? snapshot.allocations : []) {
                if (!allocation) continue;
                if (allocation.po_id) poIds.add(Number(allocation.po_id));
            }
        }

        const orderRepo = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        const salesOrders = await lockFinanceRows(orderRepo, [...codes].map(order_code => ({ order_code })), !!manager);
        const refs = [...Array.from(codes, code => ({ code })), ...Array.from(poIds, id => ({ id }))];
        if (manager && refs.length) {
            await this.lockSuppliersBeforeOrders([trans.supplier_id, changes?.supplier_id], manager);
        }
        const purchase = this.purchasingService.lockPaymentOrders
            ? await this.purchasingService.lockPaymentOrders(refs, manager) : undefined;
        const purchaseOrders = purchase
            ? [...purchase.byRef.values()].map(order => purchase.locked.get(order.id))
            : await Promise.all([
                ...Array.from(codes, code => this.purchasingService.getPOByCode(code)),
                ...Array.from(poIds, id => this.purchasingService.getPOById(id)),
            ]);
        const hasCancelledParent = [...salesOrders, ...purchaseOrders].some(parent => parent?.status === 'CANCELLED');
        const allowDeleteCancelledSalesDraft =
            deleting && this.isOrderReceipt(trans) && trans.status === 'DRAFT' && !purchaseOrders.some(Boolean);
        if (hasCancelledParent && !allowDeleteCancelledSalesDraft) {
            throw new BadRequestException('Không thể thay đổi giao dịch của chứng từ đã hủy');
        }
        const salesReceipt = !trans.is_external_order && trans.type === 'INCOME' && (trans.reference_type === 'SALES' || salesOrders.length > 0);
        const approvingSalesDraft = (this.isOrderReceipt(trans) || (approving && (salesReceipt || isOrderRefundTransaction(trans)))) && trans.status === 'DRAFT';
        const isApprovingDraftPurchaseRefund =
            approving &&
            trans.reference_type === 'PURCHASE_RETURN_REFUND' &&
            trans.status === 'DRAFT';
        if (!trans.is_external_order && !metadataOnly && ((!isApprovingDraftPurchaseRefund && purchaseOrders.some(parent => parent?.status === 'COMPLETED'))
            || (!approvingSalesDraft && salesOrders.some(order => order.status === SalesOrderStatus.COMPLETED)))) {
            throw new BadRequestException('Chứng từ đã hoàn thành — lập bút toán điều chỉnh');
        }
        if (!metadataOnly && (trans.reference_type === 'SALES_RETURN_REFUND' || trans.reference_type === 'SALES_RETURN_COGS_REVERSAL')) {
            throw new BadRequestException('Chứng từ hoàn tiền / đảo giá vốn trả hàng bất biến — lập bút toán điều chỉnh');
        }
        const isImmutablePurchaseReturnTx =
            trans.reference_type === 'GOODS_RETURN_NPL' ||
            trans.reference_type === 'PURCHASE_RETURN_DEBT_OFFSET' ||
            (trans.reference_type === 'PURCHASE_RETURN_REFUND' && !isApprovingDraftPurchaseRefund);
        if (!metadataOnly && isImmutablePurchaseReturnTx) {
            throw new BadRequestException('Chứng từ trả hàng NCC / hoàn NPL bất biến — lập bút toán điều chỉnh');
        }
        if (trans.is_accounting && !metadataOnly) {
            throw new BadRequestException('Giao dịch đã hạch toán — lập bút toán điều chỉnh');
        }
        const refTypeNorm = normalizeReferenceType(trans.reference_type);
        if (!metadataOnly && (refTypeNorm === 'CUSTOMER_CREDIT_OFFSET' || refTypeNorm === 'CUSTOMER_CREDIT_OFFSET_REVERSAL')) {
            throw new BadRequestException('Bút toán cấn trừ / đảo bù Credit không được sửa hoặc xóa trực tiếp — hãy dùng chức năng Đảo bù Credit');
        }
        if (!metadataOnly && salesReceipt && trans.status === 'COMPLETED') {
            throw new BadRequestException('Phiếu thu đã duyệt — lập bút toán điều chỉnh');
        }
        return { purchase, salesOrders };
    }

    async deleteTransaction(id: number, actor?: ScopeActor | null, rights?: PaymentAccess) {
        return this.transRepo.manager.transaction(manager => this.removeTransaction(id, manager, actor, rights));
    }

    private async removeTransaction(id: number, manager: EntityManager, actor?: ScopeActor | null, rights?: PaymentAccess) {
        const transactions = manager.getRepository(Transaction);
        const locked = await this.lockWritableTransaction(id, manager, undefined, undefined, false, true);
        await this.assertTransactionVisible(locked?.row ?? null, actor, manager);
        if (locked) {
            const trans = locked.row;
            const hasCancelledOrder = Boolean(locked.salesOrders?.some(order => order?.status === SalesOrderStatus.CANCELLED));
            if (rights && (this.isOrderReceipt(trans) && trans.status === 'DRAFT'
                ? !(rights.salesUpdate || (hasCancelledOrder && rights.financeDelete))
                : !rights.financeDelete)) {
                throw new ForbiddenException('Không có quyền hủy phiếu này');
            }
            const payslip = await this.lockPayslipForVoucher(trans, manager);
            if (!trans.is_external_order && trans.type === 'EXPENSE' && trans.status !== 'DRAFT') {
                const rawSplits = Array.isArray(trans.allocations) ? trans.allocations : [];
                const splits = rawSplits.length
                    ? rawSplits
                    : (this.isPurchasePayment(trans) && trans.reference_code ? [{ poCode: trans.reference_code, amount: trans.amount }] : []);
                await this.assertPurchasePaymentReversible(splits, manager, locked.purchase);
                await this.updatePurchasePayments(splits, -1, manager, locked.purchase);
                if (this.isPurchasePayment(trans) && trans.supplier_id && typeof this.suppliersService?.adjustDebt === 'function') {
                    await this.suppliersService.adjustDebt(trans.supplier_id, Number(trans.amount || 0), manager);
                }
            }

            await transactions.delete(id);

            if (payslip?.is_paid && !await this.findActiveTransactionByReference('PAYSLIP', trans.reference_code, manager)) {
                await manager.getRepository<{ id: number; is_paid: boolean; paid_date: Date | null }>('Payslip').update(payslip.id, { is_paid: false, paid_date: null });
            }

            // Rollback SO payment_status nếu là Thu hoặc Hoàn tiền của SO
            if (trans.type === 'INCOME' || isOrderRefundTransaction(trans)) {
                await this.syncReceiptOrders(trans, manager);
            }
        }
        return { deleted: true };
    }

    /**
     * 32-08B: không cho xoá phiếu chi PO khi phần tiền đó đã được dùng cho hoàn tiền / cấn trừ trả hàng NCC.
     * Số được phép đảo = paid_amount hiện tại của PO (đã trừ hoàn tiền đã duyệt và phần dư chuyển cấn trừ)
     * trừ các phiếu thu hoàn tiền trả hàng còn DRAFT. Vượt mức này thì paid_amount bị kẹp ở 0 và công nợ NCC lệch.
     */
    private async assertPurchasePaymentReversible(
        splits: any[],
        manager: EntityManager,
        locked?: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
    ) {
        const byOrder = new Map<number, { order: any; ids: Set<number>; codes: Set<string>; amount: number }>();
        // GOLIVE-COST-REVIEW-FIX: phần giảm paid_amount của từng PO con (PO gộp) đúng như updatePayments sẽ áp dụng.
        const byChild = new Map<number, { child: any; parent: any; amount: number }>();
        for (const split of splits) {
            if (!split?.po_id && !split?.poCode) continue;
            const id = split.po_id ? Number(split.po_id) : undefined;
            const code = typeof split.poCode === 'string' ? split.poCode.trim() : undefined;
            const matched = locked?.byRef.get(id ? `id:${id}` : `code:${code}`);
            const order = matched
                ? locked!.locked.get(matched.id) ?? matched
                : await (id ? this.purchasingService.getPOById(id) : this.purchasingService.getPOByCode(code!));
            if (!order?.id) continue;
            const entry = byOrder.get(order.id) ?? {
                order,
                ids: new Set<number>([Number(order.id)]),
                codes: new Set<string>(order.po_code ? [order.po_code] : []),
                amount: 0,
            };
            for (const child of matched?.child_pos ?? []) {
                entry.ids.add(Number(child.id));
                if (child.po_code) entry.codes.add(child.po_code);
            }
            const splitCents = Math.round(Number(split.amount || 0) * 100);
            entry.amount += splitCents;
            byOrder.set(order.id, entry);

            const childRows = (matched?.child_pos ?? order.child_pos ?? [])
                .map((child: any) => (locked ? locked.locked.get(Number(child.id)) : child))
                .filter((row: any) => row?.id)
                .sort((a: any, b: any) => Number(a.id) - Number(b.id));
            if (String(order.type) === 'POOLED' && childRows.length > 0) {
                const childAllocations = Array.isArray(split.child_allocations) && split.child_allocations.length > 0
                    ? split.child_allocations.map((c: any) => ({
                        id: c.po_id ? Number(c.po_id) : undefined,
                        code: c.poCode,
                        amount: -Number(c.amount),
                    }))
                    : undefined;
                const deltas = pooledChildPaymentDeltas(
                    -splitCents, childRows, Number(order.total_amount || 0), childAllocations,
                ) ?? [];
                for (const delta of deltas) {
                    if (delta.cents >= 0) continue;
                    const child = childRows.find((row: any) => Number(row.id) === Number(delta.po_id));
                    if (!child) continue;
                    const childEntry = byChild.get(child.id) ?? { child, parent: order, amount: 0 };
                    childEntry.amount += -delta.cents;
                    byChild.set(child.id, childEntry);
                }
            }
        }
        if (!byOrder.size) return;
        const transactions = manager.getRepository(Transaction);
        const pendingRefundCents = async (supplierId: number | null | undefined, ids: Set<number>, codes: Set<string>) => {
            const pendingRefunds = await transactions.find({
                where: {
                    reference_type: 'PURCHASE_RETURN_REFUND',
                    status: 'DRAFT',
                    ...(supplierId ? { supplier_id: supplierId } : {}),
                },
            });
            let pendingCents = 0;
            for (const refund of pendingRefunds ?? []) {
                const allocations = Array.isArray(refund.allocations) ? refund.allocations : [];
                const matching = allocations.filter((a: any) =>
                    (a?.po_id && ids.has(Number(a.po_id))) || (a?.poCode && codes.has(String(a.poCode))));
                if (matching.length) {
                    pendingCents += matching.reduce((sum: number, a: any) => sum + Math.round(Number(a.amount || 0) * 100), 0);
                } else if (!allocations.length && codes.has(String(refund.reference_code ?? ''))) {
                    pendingCents += Math.round(Number(refund.amount || 0) * 100);
                }
            }
            return pendingCents;
        };
        const blocked = (po: any) => new BadRequestException(
            `Phiếu chi đơn mua ${po.po_code || po.id} đã được dùng cho hoàn tiền / cấn trừ trả hàng NCC — không thể xoá; hãy lập bút toán điều chỉnh công nợ NCC`,
        );
        for (const { order, ids, codes, amount } of byOrder.values()) {
            const pendingCents = await pendingRefundCents(order.supplier_id, ids, codes);
            const reversibleCents = Math.round(Number(order.paid_amount || 0) * 100) - pendingCents;
            if (amount > reversibleCents) throw blocked(order);
        }
        for (const { child, parent, amount } of byChild.values()) {
            // Hoàn tiền nháp phân bổ cho chính PO con hoặc cho PO gộp cha đều có thể kéo PO con xuống.
            const ids = new Set<number>([Number(child.id), Number(parent.id)]);
            const codes = new Set<string>([child.po_code, parent.po_code].filter(Boolean));
            const pendingCents = await pendingRefundCents(child.supplier_id ?? parent.supplier_id, ids, codes);
            const reversibleCents = Math.round(Number(child.paid_amount || 0) * 100) - pendingCents;
            if (amount > reversibleCents) throw blocked(child);
        }
    }

    private async lockPayslipForVoucher(trans: Transaction, manager: EntityManager) {
        if (trans.type !== 'EXPENSE' || normalizeReferenceType(trans.reference_type) !== 'PAYSLIP') {
            return null;
        }
        const match = /^PAYSLIP-([1-9]\d*)$/.exec(trans.reference_code);
        const id = Number(match?.[1]);
        if (!Number.isInteger(id) || id > 2147483647) return null;
        return lockFinanceRow(manager.getRepository<{ id: number; is_paid: boolean; paid_date: Date | null }>('Payslip'), { id });
    }

    // --- Helper Đồng bộ Payment Status cho SO ---
    async syncSOPaymentStatus(orderCode: string, manager?: EntityManager) {
        const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        const order = await orders.findOne({ where: { order_code: orderCode } });
        if (!order) return;

        const { paid_amount, netOrderTotal, basePaidAmount } = await this.computeNetOrderPayment(order, orderCode, manager);
        const payment_status = paymentStatus(paid_amount, netOrderTotal, basePaidAmount);

        if (order.payment_status !== payment_status || Number(order.paid_amount || 0) !== paid_amount) {
            order.payment_status = payment_status;
            order.paid_amount = paid_amount;
            await orders.save(order);
        }
        return order;
    }

    private async computeNetOrderPayment(
        order: SalesOrder,
        orderCode: string,
        manager?: EntityManager,
        excludeTransactionId?: number,
    ) {
        const transactions = manager?.getRepository(Transaction) ?? this.transRepo;
        const orderPayments = (await findOrderPayments(transactions, [orderCode], true)).filter(
            t => excludeTransactionId == null || Number(t.id) !== Number(excludeTransactionId),
        );

        let summary: {
            returned_amount: number;
            refunded_amount: number;
            credited_amount: number;
            refund_transaction_ids?: number[];
            credited_ids?: number[];
        } | undefined;
        if (this.salesReturnService && typeof (this.salesReturnService as any).getOrderReturnFinancialSummaryWithLinks === 'function') {
            summary = await (this.salesReturnService as any).getOrderReturnFinancialSummaryWithLinks(order.id, manager);
        } else if (this.salesReturnService && typeof this.salesReturnService.getOrderReturnFinancialSummary === 'function') {
            summary = await this.salesReturnService.getOrderReturnFinancialSummary(order.id, manager);
        } else if (!this.salesReturnService) {
            summary = { returned_amount: 0, refunded_amount: 0, credited_amount: 0, refund_transaction_ids: [], credited_ids: [] };
        }

        const rec = computeOrderReceivableFromPayments(
            {
                id: order.id ?? 0,
                order_code: orderCode,
                total_amount: Number(order.total_amount || 0),
            },
            orderPayments,
            summary,
            { fallbackToRecordedPaid: false },
        );

        return {
            paid_amount: rec.paidAmount,
            netOrderTotal: rec.netAmount,
            basePaidAmount: rec.basePaidAmount,
            remaining: rec.remaining,
            creditedIds: summary?.credited_ids,
        };
    }

    async getOrderRemainingReceivable(
        order: SalesOrder,
        manager?: EntityManager,
        excludeTransactionId?: number,
    ): Promise<number> {
        const { remaining } = await this.computeNetOrderPayment(order, order.order_code, manager, excludeTransactionId);
        return remaining;
    }

    async createCodReconciliationDraftReceipt(
        params: {
            orderId: number;
            trackingCode: string;
            pickMoney: number;
            date?: string;
        },
        manager?: EntityManager,
    ): Promise<Transaction | null> {
        if (!manager && typeof this.transRepo?.manager?.transaction === 'function') {
            return this.transRepo.manager.transaction(txManager =>
                this.createCodReconciliationDraftReceipt(params, txManager),
            );
        }

        const trackingCode = String(params.trackingCode || '').trim();
        const pickMoney = Number(params.pickMoney || 0);
        if (!params.orderId || !trackingCode || !(pickMoney > 0)) {
            return null;
        }

        let desiredDate: string | undefined;
        let resolvedPeriod: Awaited<ReturnType<FinanceService['resolveAccountingDate']>>;
        let periodError: BadRequestException | undefined;
        try {
            desiredDate = normalizeDateOnly(params.date);
            resolvedPeriod = await this.resolveAccountingDate(desiredDate, manager as EntityManager);
        } catch (error) {
            if (!(error instanceof BadRequestException)) throw error;
            periodError = error;
        }

        const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        const order = await lockFinanceRow(orderRepo, { id: params.orderId }, Boolean(manager));
        if (!order || !order.order_code || order.status === SalesOrderStatus.CANCELLED) {
            return null;
        }

        const txRepo = manager ? manager.getRepository(Transaction) : this.transRepo;
        const codNote = COD_NOTE_PREFIX + trackingCode;

        // 1. Chống trùng chính: cột cod_tracking_code (unique index một phần)
        const existingByTracking = await txRepo.findOne({ where: { cod_tracking_code: trackingCode } });
        if (existingByTracking) {
            return existingByTracking.status === 'CANCELLED' ? null : existingByTracking;
        }

        // 2. Dự phòng cho dữ liệu cũ (trước khi có cột): so khớp nội dung mô tả
        const existingReceipts = await txRepo.find({
            where: { reference_code: order.order_code, type: 'INCOME' },
        });
        const legacyReceipt = existingReceipts.find(tx =>
            matchesLegacyCodReceipt(tx, order.order_code, trackingCode));
        if (legacyReceipt) {
            // Phiếu cũ đã huỷ: không tạo lại (quyết định chủ — giống nhánh cod_tracking_code)
            return legacyReceipt.status === 'CANCELLED' ? null : legacyReceipt;
        }

        const remainingReceivable = await this.getOrderRemainingReceivable(order, manager);
        const receiptAmount = Math.max(0, Number(Math.min(pickMoney, remainingReceivable).toFixed(2)));
        if (!(receiptAmount > 0)) {
            return null;
        }

        if (periodError) throw periodError;
        const receiptData = {
            date: resolvedPeriod?.date ?? desiredDate,
            type: 'INCOME',
            status: 'DRAFT',
            amount: receiptAmount,
            reference_code: order.order_code,
            reference_type: 'SALES',
            partner_name: order.customer_name || order.customer?.name || null,
            description: codNote,
            cod_tracking_code: trackingCode,
            is_accounting: false,
            _autoAccount: true,
            _autoAdjustClosedPeriod: true,
            ...(resolvedPeriod ? { _resolvedPeriod: resolvedPeriod } : {}),
        };

        // 3. Hai webhook đồng thời cùng mã vận đơn: bản ghi sau vi phạm unique index.
        // Dùng SAVEPOINT để lỗi không làm hỏng transaction bao ngoài, rồi trả lại phiếu đã có.
        const canSavepoint = typeof manager?.query === 'function';
        const savepoint = 'cod_reconciliation_receipt';
        if (canSavepoint) await manager!.query(`SAVEPOINT ${savepoint}`);
        try {
            const created = await this.createTransaction(receiptData, manager);
            if (canSavepoint) await manager!.query(`RELEASE SAVEPOINT ${savepoint}`);
            return created;
        } catch (err) {
            if (!isCodTrackingUniqueViolation(err)) {
                throw err;
            }
            if (canSavepoint) await manager!.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            const existing = await txRepo.findOne({ where: { cod_tracking_code: trackingCode } });
            return existing && existing.status !== 'CANCELLED' ? existing : null;
        }
    }

    async updateTransaction(id: number, data: any, actor?: ScopeActor | null, rights?: PaymentAccess) {
        this.assertNoStocktakeFields(data);
        return this.transRepo.manager.transaction(manager => this.updateTransactionFields(id, data, manager, actor, undefined, rights));
    }

    async accountTransaction(id: number, data: Pick<Transaction, 'accounting_invoice_code' | 'accounting_note'>, actor?: ScopeActor | null) {
        return this.transRepo.manager.transaction(manager => this.updateTransactionFields(id, {
            is_accounting: true,
            accounting_invoice_code: data.accounting_invoice_code,
            accounting_note: data.accounting_note,
        }, manager, actor, 'account'));
    }

    private async updateTransactionFields(id: number, data: any, manager: EntityManager, actor?: ScopeActor | null, action?: 'account' | 'approve', rights?: PaymentAccess) {
        const account = action === 'account';
        const transactions = manager.getRepository(Transaction);
        const locked = await this.lockWritableTransaction(id, manager, data, undefined, account);
        const trans = locked?.row;
        await this.assertTransactionVisible(trans ?? null, actor, manager);
        if (!trans) return trans;
        const metadataOnly = account || this.isMetadataOnly(data);
        if (rights && !account) {
            const receipt = this.isOrderReceipt(trans);
            const next = { ...trans, ...data };
            if (action === 'approve') {
                if (!rights.financeUpdate) throw new ForbiddenException();
                if (receipt && !rights.salesWrite && data.amount !== undefined && Number(data.amount) !== Number(trans.amount)) {
                    throw new BadRequestException('Số tiền do kinh doanh nhập; hãy trả lại để sửa');
                }
            } else if (receipt && trans.status === 'DRAFT') {
                if (!rights.salesUpdate) throw new ForbiddenException('Chỉ kinh doanh được sửa khoản thu đang chờ');
                const allowed = ['amount', 'date', 'description', 'attachments'];
                if (rights.financeUpdate) allowed.push('cash_account_id', 'allow_overpayment');
                if (Object.keys(data).some(key => !allowed.includes(key))) throw new BadRequestException('Không được đổi liên kết khoản thu');
                if (data.amount !== undefined && !(Number(data.amount) > 0)) throw new BadRequestException('Số tiền phải dương');
                data = { ...data, payment_return_reason: null };
            } else {
                if (!rights.financeUpdate) throw new ForbiddenException();
                if (this.isOrderReceipt(next) && !(metadataOnly && trans.status === 'COMPLETED')) {
                    prepareReceipt(next, rights);
                    if (!receipt && trans.status !== 'DRAFT') throw new BadRequestException('Không thể chuyển phiếu đã ghi sổ thành thu đơn bán');
                }
            }
        }
        await this.assertTransactionVisible({ ...trans, ...data }, actor, manager);
        if (action === 'approve' && trans.status !== 'DRAFT') {
            throw new BadRequestException('Chỉ được sửa và duyệt phiếu giao dịch nháp.');
        }
        if (data.status !== undefined && data.status !== trans.status) {
            throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái phiếu thu chi.');
        }
        if (!account && data.is_accounting !== undefined && data.is_accounting !== trans.is_accounting) {
            throw new BadRequestException('Vui lòng dùng thao tác hạch toán riêng.');
        }
        if (account && (trans.status !== 'COMPLETED' || trans.is_accounting)) {
            throw new BadRequestException('Chỉ được hạch toán phiếu đã duyệt và chưa hạch toán.');
        }

        if (data.is_external_order !== undefined && data.is_external_order !== Boolean(trans.is_external_order)) {
            throw new BadRequestException('Không thể đổi chế độ liên kết của phiếu đã lưu');
        }
        if (trans.is_external_order && ((data.reference_code !== undefined && data.reference_code !== trans.reference_code) ||
            (data.reference_type !== undefined && data.reference_type !== trans.reference_type) ||
            (data.allocations != null && (!Array.isArray(data.allocations) || data.allocations.length)))) {
            throw new BadRequestException('Không thể đổi đơn hoặc phân bổ công nợ cho phiếu ngoài');
        }
        const isPurchaseExpense = !trans.is_external_order &&
            trans.type === 'EXPENSE' &&
            (normalizeReferenceType(trans.reference_type) === 'PURCHASE' ||
                normalizeReferenceType(trans.reference_type) === 'BULK_PURCHASE' ||
                (Array.isArray(trans.allocations) && trans.allocations.some((a: any) => a?.po_id || a?.poCode)));
        if (isPurchaseExpense && !metadataOnly) {
            const amountChanged = data.amount !== undefined && Number(data.amount) !== Number(trans.amount);
            const allocationsChanged =
                data.allocations !== undefined &&
                JSON.stringify(data.allocations ?? null) !== JSON.stringify(trans.allocations ?? null);
            const typeChanged = data.type !== undefined && data.type !== trans.type;
            const refTypeChanged =
                data.reference_type !== undefined &&
                normalizeReferenceType(data.reference_type) !== normalizeReferenceType(trans.reference_type);
            const refCodeChanged =
                data.reference_code !== undefined &&
                String(data.reference_code ?? '') !== String(trans.reference_code ?? '');
            if (amountChanged || allocationsChanged || typeChanged || refTypeChanged || refCodeChanged) {
                throw new BadRequestException(
                    'Phiếu chi đơn mua đã ghi nhận công nợ PO — không thể sửa số tiền, trạng thái hoặc phân bổ; hãy xóa và lập phiếu chi mới',
                );
            }
        }

        const nextReferenceType = data.reference_type !== undefined ? data.reference_type : trans.reference_type;
        const nextType = data.type !== undefined ? data.type : trans.type;
        const nextMerged = { ...trans, ...data, type: nextType, reference_type: nextReferenceType };
        const isCashFlow = isCashFlowReferenceType(nextReferenceType);
        if (!metadataOnly && isCashFlow && !trans.is_external_order) {
            this.assertReceiptAllocationTotal(nextMerged);
            if (this.isSalesReceiptPayload(nextMerged)) {
                const allowDraftOverpayment = Boolean(rights?.salesUpdate) && action !== 'approve'
                    && trans.status === 'DRAFT' && this.isOrderReceipt(trans);
                await this.assertSalesReceiptParent(nextMerged, manager, {
                    allowOverpayment: data.allow_overpayment === true || allowDraftOverpayment,
                    lockedParents: locked?.salesOrders,
                    excludeTransactionId: trans.status === 'COMPLETED' ? trans.id : undefined,
                });
            }
        }
        if (!metadataOnly && isOrderRefundTransaction(nextMerged) && nextMerged.status !== 'CANCELLED') {
            this.assertReceiptAllocationTotal(nextMerged);
            await this.assertSalesRefundWithinNetPaid(
                nextMerged,
                manager,
                trans.status === 'COMPLETED' ? trans.id : undefined,
            );
        }
        const rawAccountId = data.cash_account_id !== undefined ? data.cash_account_id : data.account_id;
        const updatePayload: any = { ...data };
        if (!metadataOnly && nextMerged.allocations?.length &&
            (this.isSalesReceiptPayload(nextMerged) || isOrderRefundTransaction(nextMerged))) {
            updatePayload.allocations = nextMerged.allocations;
        }
        delete updatePayload.status;
        delete updatePayload.allow_overpayment;
        if (!account) delete updatePayload.is_accounting;
        delete updatePayload.account_id;
        if (updatePayload.date !== undefined && updatePayload.date !== null) {
            updatePayload.date = normalizeDateOnly(updatePayload.date);
        }
        if (!isCashFlow) {
            updatePayload.cash_account_id = null;
        } else if (rawAccountId !== undefined && this.cashAccountsService) {
            updatePayload.cash_account_id = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                allowAutoDefault: false,
                manager,
            });
        }

        if (Object.values(updatePayload).some(value => value !== undefined)) {
            await transactions.update(id, updatePayload);
        }
        const updated = await transactions.findOne({ where: { id }, relations: ['cash_account'] });
        // Sync SO Payment Status if status was updated
        if (!metadataOnly && (trans.type === 'INCOME' || updated?.type === 'INCOME' || isOrderRefundTransaction(trans) || (updated && isOrderRefundTransaction(updated)))) {
            await this.syncReceiptOrders({ ...trans, allocations: [
                ...this.referenceCodes(trans).map(refCode => ({ refCode })),
                ...this.referenceCodes(updated ?? {}).map(refCode => ({ refCode })),
            ] }, manager);
        }
        return this.sanitizeTransaction(updated);
    }

    // Keep detail rows while emitting each SQL subtotal once. Scoped rows may share a
    // subtotal only when all inputs to classifyTransactions are identical.
    private reportSubtotalSql(amount: string, partition: string, actorId?: number) {
        const scope = actorId ? ', t.reference_code, t.allocations, t.customer_opening_balance_id' : '';
        const group = 'PARTITION BY t.type, t.reference_type' + scope + partition;
        return `CASE WHEN ROW_NUMBER() OVER (${group} ORDER BY t.id) = 1
            THEN SUM(${amount}) OVER (${group}) ELSE 0 END`;
    }

    async getFinancialReport(month?: string, year?: string, actor?: ScopeActor | null) {
        const where: FindOptionsWhere<Transaction> = { is_accounting: true, status: 'COMPLETED' };

        if (month) {
            const [y, m] = month.split('-');
            const { startDate, endDate } = monthBoundsVN(Number(y), Number(m));
            where.date = Between(startDate, endDate);
        } else if (year) {
            const { startDate, endDate } = yearBoundsVN(Number(year));
            where.date = Between(startDate, endDate);
        }

        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) return { transactions: [], summary: { income: 0, expense: 0, profit: 0 } };
        const { entities, raw } = await this.transRepo.createQueryBuilder('t')
            .leftJoinAndSelect('t.category', 'category')
            .addSelect(this.reportSubtotalSql('t.amount', '', actorId), 'subtotal')
            .where(where)
            .orderBy('t.date', 'ASC')
            .getRawAndEntities();
        const visibility = actorId ? await this.classifyTransactions(entities, actorId) : [];
        let income = 0, expense = 0;
        // The only join is many-to-one, so every entity corresponds to one raw row.
        const transactions = entities.filter((t, i) => {
            if (actorId && visibility[i] !== 'full') return false;
            if (t.type === 'INCOME') income += Number(raw[i].subtotal);
            if (t.type === 'EXPENSE') expense += Number(raw[i].subtotal);
            return true;
        });
        return { transactions, summary: { income, expense, profit: income - expense } };
    }

    async getSummary(actor?: ScopeActor | null, month?: string) {
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) {
            return { income: 0, expense: 0, balance: null };
        }
        const bounds = month ? monthBoundsVN(month) : null;
        const buildCashFlow = (withMonth: boolean) => {
            const qb = this.transRepo.createQueryBuilder('t')
                .select('t.type', 'type')
                .addSelect('COALESCE(SUM(t.amount), 0)', 'total')
                .where('t.status = :status', { status: 'COMPLETED' })
                .andWhere(buildCashFlowSqlCondition('t.reference_type'))
                .groupBy('t.type');
            if (withMonth && bounds) {
                qb.andWhere('t.date BETWEEN :monthStart AND :monthEnd',
                    { monthStart: bounds.startDate, monthEnd: bounds.endDate });
            }
            return qb;
        };
        const cashFlow = buildCashFlow(true);
        if (!actorId) {
            const [rows, allRows, initialBalance] = await Promise.all([
                cashFlow.getRawMany(),
                bounds ? buildCashFlow(false).getRawMany() : Promise.resolve(null),
                getActiveCashAccountsInitialBalance(this.cashAccountsService),
            ]);
            const sum = (list: any[], type: string) => Number(list.find(r => r.type === type)?.total || 0);
            const income = sum(rows, 'INCOME');
            const expense = sum(rows, 'EXPENSE');
            const all = allRows ?? rows;
            return { income, expense, balance: initialBalance + sum(all, 'INCOME') - sum(all, 'EXPENSE') };
        }

        // Group only identical visibility inputs. Bound each page even when every allocation differs.
        const pageSize = 1000;
        const page = cashFlow.subQuery().select('p.id', 'id').from('transactions', 'p')
            .where('p.status = :status AND p.id > :cursor')
            .andWhere(buildCashFlowSqlCondition('p.reference_type'));
        if (bounds) page.andWhere('p.date BETWEEN :monthStart AND :monthEnd');
        page.orderBy('p.id', 'ASC').limit(pageSize);
        cashFlow.andWhere('t.id IN ' + page.getQuery())
            .addSelect('MAX(t.id)', 'last_id').addSelect('COUNT(*)', 'count');
        for (const field of ['reference_type', 'reference_code', 'allocations', 'customer_opening_balance_id']) {
            cashFlow.addSelect('t.' + field, field).addGroupBy('t.' + field);
        }
        let income = 0, expense = 0, cursor = 0;
        while (true) {
            const rows = await cashFlow.setParameter('cursor', cursor).getRawMany();
            const visibility = await this.classifyTransactions(rows, actorId);
            let count = 0;
            for (const [i, row] of rows.entries()) {
                cursor = Math.max(cursor, Number(row.last_id));
                count += Number(row.count);
                if (visibility[i] !== 'full') continue;
                if (row.type === 'INCOME') income += Math.round(Number(row.total) * 100);
                if (row.type === 'EXPENSE') expense += Math.round(Number(row.total) * 100);
            }
            if (count < pageSize) break;
        }
        return { income: income / 100, expense: expense / 100, balance: null };
    }

    private async loadProfitTransactions(codes: string[], actorId?: number) {
        const byOrder = new Map<string, ProfitTransaction[]>();
        // Preserve each voucher for the drill-down and settlement IDs. A split replaces the
        // primary reference, and repeated lines for one order form a single voucher amount.
        const lines = `CASE WHEN jsonb_typeof(v.allocations) = 'array' AND v.allocations <> '[]'::jsonb
            THEN v.allocations ELSE jsonb_build_array(jsonb_build_object('refCode', v.reference_code, 'amount', v.amount)) END`;
        const code = "parts.line ->> 'refCode'";
        const cents = "SUM(FLOOR(COALESCE(NULLIF(parts.line ->> 'amount', ''), '0')::numeric * 100 + 0.5))";
        const rows = await this.transRepo.createQueryBuilder('t')
            .innerJoin(q => q.select('v.id', 'voucher_id')
                .addSelect('jsonb_array_elements(' + lines + ')', 'line')
                .from('transactions', 'v')
                .where('v.status = :status AND v.is_external_order = false')
                .andWhere(`(v.reference_code = ANY(:codes) OR
                    jsonb_path_query_array(v.allocations, '$[*].refCode') ?| CAST(:codes AS text[]))`),
                'parts', 'parts.voucher_id = t.id')
            .leftJoin('transaction_categories', 'cat', 'cat.id = t.category_id')
            .select(['t.id', 't.date', 't.type', 't.status', 't.amount', 't.reference_type', 't.reference_code',
                't.allocations', 't.customer_opening_balance_id', 't.description', 't.partner_name',
                't.vat_invoice_code', 't.vat_invoice_url', 't.is_accounting', 't.accounting_note', 't.created_at']
                .map(field => field + ' AS ' + field.slice(2)))
            .addSelect('cat.name', 'category_name').addSelect('cat.color', 'category_color')
            .addSelect(code, 'order_code').addSelect(cents, 'allocated_cents')
            .addSelect(this.reportSubtotalSql(cents, ', ' + code, actorId), 'subtotal_cents')
            .where(code + ' = ANY(:codes)', { codes, status: 'COMPLETED' })
            .groupBy('t.id').addGroupBy('cat.id').addGroupBy(code)
            .having(cents + ' <> 0')
            .getRawMany();
        const visibility = actorId ? await this.classifyTransactions(rows, actorId) : [];
        for (const [i, row] of rows.entries()) {
            if (visibility[i] === 'hidden' || !Number(row.allocated_cents)) continue;
            const list = byOrder.get(row.order_code) ?? [];
            row.category = { name: row.category_name, color: row.category_color };
            list.push({
                tx: row, amount: Number(row.allocated_cents) / 100,
                subtotal: Number(row.subtotal_cents) / 100, partial: visibility[i] === 'partial',
            });
            byOrder.set(row.order_code, list);
        }
        return byOrder;
    }

    // --- PHÂN TÍCH LỢI NHUẬN SO (NÂNG CẤP: trả thêm chi tiết transactions) ---
    async getSOProfitList(month?: string, actor?: ScopeActor | null) {
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !actorId) return [];
        let whereCondition: any = { status: Not(In([SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED])) };
        if (month) {
            const [y, m] = month.split('-');
            const { start, end } = monthBoundsVN(Number(y), Number(m));
            whereCondition.order_date = Between(start, end);
        }

        // Lấy danh sách SO (bỏ QUOTATION, CANCELLED) - load relation customer để fallback tên
        // Đơn "Sản xuất nội bộ" chỉ đặt hàng vào tồn kho (không khách, không doanh thu) → không thuộc báo cáo lợi nhuận SO.
        const sos = (await this.orderRepo.find({
            where: { ...whereCondition, ...(actorId ? { assigned_to_id: actorId } : {}) },
            relations: ['customer', 'items', 'items.product'],
            order: { order_date: 'DESC' }
        })).filter(so => !isInternalProductionOrder(so));
        if (sos.length === 0) return [];

        // Lấy Cost Breakdowns cho tất cả productIds
        const productIds = new Set<number>();
        sos.forEach(so => {
            so.items?.forEach((item: any) => {
                if (item.product?.id) productIds.add(item.product.id);
            });
        });
        const costBreakdowns = await this.productsService.getCostBreakdowns(Array.from(productIds));
        const loadReturns = resolveOrderReturnSummaryLoader(this.salesReturnService);
        const returnFinancialMap = loadReturns
            ? await loadReturns(sos.map(s => s.id))
            : new Map();

        const results: ReturnType<typeof profitForOrder>[] = [];
        for (let offset = 0; offset < sos.length; offset += 250) {
            const batch = sos.slice(offset, offset + 250);
            const transactions = await this.loadProfitTransactions(batch.map(so => so.order_code), actorId);
            results.push(...batch.map(so => profitForOrder(so, transactions.get(so.order_code) ?? [])));
        }
        return results;

        function profitForOrder(so: SalesOrder, transactions: ProfitTransaction[]) {
            let grossExpense = 0;
            let reversedCogsFromTx = 0;
            let reversedNplFromTx = 0;
            let salesRefundFromTx = 0;
            let grossIncome = 0;
            const matchedReceipts: Transaction[] = [];
            const returnRefundTxs: Transaction[] = [];
            const relatedTransactions: any[] = [];

            for (const { tx: t, amount: allocatedAmount, subtotal, partial } of transactions) {
                const isCogsReversal = t.reference_type === 'SALES_RETURN_COGS_REVERSAL';
                const isGoodsReturnNpl = t.reference_type === 'GOODS_RETURN_NPL';
                const isSalesRefund = isOrderRefundTransaction(t);
                const isSalesReturnRefund = t.reference_type === 'SALES_RETURN_REFUND';
                const isReturnRefund = isSalesRefund || isSalesReturnRefund;
                const reportType = isCogsReversal || isGoodsReturnNpl ? 'EXPENSE' : t.type;

                if (isCogsReversal) {
                    reversedCogsFromTx += subtotal;
                } else if (isGoodsReturnNpl) {
                    reversedNplFromTx += subtotal;
                } else if (isSalesReturnRefund) {
                    returnRefundTxs.push(t);
                } else if (isSalesRefund) {
                    salesRefundFromTx += subtotal;
                    matchedReceipts.push(t);
                } else if (t.type === 'INCOME') {
                    grossIncome += subtotal;
                    matchedReceipts.push(t);
                } else if (t.type === 'EXPENSE') {
                    grossExpense += subtotal;
                }

                // Phân loại expense group
                const catName = (t.category?.name || '').toLowerCase();
                let expenseGroup = 'OTHER';
                if (isCogsReversal) expenseGroup = 'COGS_REVERSAL';
                else if (isGoodsReturnNpl) expenseGroup = 'NPL';
                else if (catName.includes('npl') || catName.includes('nguyên') || catName.includes('vật liệu')) expenseGroup = 'NPL';
                else if (catName.includes('gia công')) expenseGroup = 'ROUTING';
                else if (catName.includes('vận chuyển') || catName.includes('logistic')) expenseGroup = 'LOGISTIC';

                // Collect chi tiết transaction
                if (partial) {
                    relatedTransactions.push({
                        ...toSafePortalPaymentDto({ ...t, description: undefined, amount: allocatedAmount }),
                        type: reportType,
                        reference_code: so.order_code,
                        allocated_amount: isReturnRefund ? -allocatedAmount : allocatedAmount,
                        is_refund: isReturnRefund,
                        expense_group: 'OTHER',
                    });
                    continue;
                }

                relatedTransactions.push({
                    id: t.id,
                    date: t.date,
                    type: reportType,
                    reference_type: t.reference_type || '',
                    is_refund: isReturnRefund,
                    amount: Number(t.amount),
                    allocated_amount: (isCogsReversal || isGoodsReturnNpl || isReturnRefund) ? -allocatedAmount : allocatedAmount,
                    description: t.description || '',
                    partner_name: t.partner_name || '',
                    reference_code: t.reference_code || '',
                    category_name: t.category?.name || '',
                    category_color: t.category?.color || '',
                    vat_invoice_code: t.vat_invoice_code || '',
                    vat_invoice_url: t.vat_invoice_url || '',
                    is_accounting: t.is_accounting || false,
                    accounting_note: t.accounting_note || '',
                    created_at: t.created_at,
                    expense_group: expenseGroup, // NPL, ROUTING, LOGISTIC, COGS_REVERSAL, OTHER
                    is_reversal: isCogsReversal || isGoodsReturnNpl,
                });
            }

            // Tính chi phí dự kiến từ BOM, Routing, Logistics và hàng có sẵn
            let expected_bom_cost = 0; // NPL
            let expected_routing_cost = 0; // Gia công
            let expected_logistic_cost = 0; // Vận chuyển
            let expected_stock_cost = 0; // Hàng có sẵn

            if (so.items && so.items.length > 0) {
                so.items.forEach((item: any) => {
                    const productId = item.product?.id;
                    const productCost = productId ? Number(item.product.cost_price || 0) : 0;
                    const bookedQty = Number(item.booked_quantity || 0);
                    const totalQty = Number(item.quantity || 0);
                    const productionQty = Math.max(0, totalQty - bookedQty);

                    expected_stock_cost += bookedQty * productCost;

                    if (productId && costBreakdowns[productId]) {
                        const bd = costBreakdowns[productId];
                        expected_bom_cost += productionQty * (bd.boms + bd.components);
                        expected_routing_cost += productionQty * bd.routings;
                        expected_logistic_cost += productionQty * bd.logistics;
                    } else {
                        expected_bom_cost += productionQty * productCost;
                    }
                });
            }

            const retSummary = returnFinancialMap.get(so.id);
            const rec = computeOrderReceivableFromPayments(
                { id: so.id, order_code: so.order_code, total_amount: Number(so.total_amount || 0) },
                [...matchedReceipts, ...returnRefundTxs],
                retSummary,
                { fallbackToRecordedPaid: false },
            );
            const returnedAmount = rec.returnedAmount;
            const creditedAmount = rec.creditedAmount;
            const reversedCogs = Math.max(reversedCogsFromTx, Number(retSummary?.reversed_cogs || 0));
            const settledReturnRefund = rec.refundedAmount;

            const totalIncome = rec.paidAmount;
            const totalExpense = Math.max(0, grossExpense - reversedCogsFromTx - reversedNplFromTx);
            const netOrderAmount = rec.netAmount;

            const totalExpectedCost = expected_bom_cost + expected_routing_cost + expected_logistic_cost + expected_stock_cost;
            const netExpectedCost = Math.max(0, totalExpectedCost - reversedCogs);
            const expectedProfit = netOrderAmount - netExpectedCost;

            // Fix customer_name: fallback sang customer relation nếu customer_name null
            const customerName = so.customer_name || (so.customer ? so.customer.name : '') || '';

            const profit = totalIncome - totalExpense;

            return {
                id: so.id,
                order_code: so.order_code,
                customer_name: customerName,
                status: so.status,
                total_amount: Number(so.total_amount),
                net_order_amount: netOrderAmount,
                returned_amount: returnedAmount,
                gross_income: grossIncome,
                refunded_amount: salesRefundFromTx + settledReturnRefund,
                credited_amount: creditedAmount,
                reversed_cogs: reversedCogs,
                real_income: totalIncome,
                real_expense: totalExpense,
                expected_bom_cost,
                expected_routing_cost,
                expected_logistic_cost,
                expected_stock_cost,
                confirmed_estimate: so.confirmed_estimate ?? { total: null, label: 'chưa chốt' },
                expected_profit: expectedProfit,
                profit,
                // Margin = Lợi nhuận / Thực thu × 100 (đổi theo yêu cầu)
                margin: totalIncome > 0 ? (profit / totalIncome) * 100 : 0,
                // Chi tiết transactions phân loại Thu/Chi
                income_transactions: relatedTransactions.filter(t => t.type === 'INCOME' || t.is_refund),
                expense_transactions: relatedTransactions.filter(t => t.type === 'EXPENSE' && !t.is_refund),
            };
        }
    }
    // ------------------------------------

    // --- MỚI: HÀM MAPPING TRANSACTION CŨ VÀO SUPPLIER ---
    async mapOldTransactions() {
        // 1. Tìm các Transaction Purchase mà chưa có Supplier ID
        const transactions = await this.transRepo.find({
            where: [
                { reference_type: 'PURCHASE', supplier_id: IsNull() },
                { reference_type: 'BULK_PURCHASE', supplier_id: IsNull() },
                { type: 'EXPENSE', supplier_id: IsNull() } // Also check generic Expense if name matches
            ]
        });

        let mapped = 0;
        let skippedLocked = 0;
        let suppliers: Awaited<ReturnType<SuppliersService['findAll']>> | undefined;
        const normalize = (value?: string) => value?.toLowerCase().trim() ?? '';
        for (const candidate of transactions) {
            const result = await this.runInTransaction(async manager => {
                const repo = manager?.getRepository(Transaction) ?? this.transRepo;
                try {
                    await this.assertPeriodsOpen([candidate.date], manager);
                } catch (error) {
                    if (error instanceof BadRequestException) return 'locked';
                    throw error;
                }
                const row = await lockFinanceRow(repo, { id: candidate.id }, !!manager);
                if (!row || row.supplier_id != null || row.date !== candidate.date) return;
                if (row.type !== 'EXPENSE' && !['PURCHASE', 'BULK_PURCHASE'].includes(row.reference_type)) return;

                const po = row.reference_code?.startsWith('PO-')
                    ? await this.purchasingService.getPOByCode(row.reference_code) : null;
                let supplierId = po?.supplier_id;
                if (!supplierId && row.partner_name) {
                    suppliers ??= await this.suppliersService.findAll({ includeInactive: true });
                    const name = normalize(row.partner_name);
                    supplierId = suppliers.find(s => normalize(s.name) === name || normalize(s.legal_name) === name)?.id;
                }
                if (!supplierId) return;
                await repo.update({ id: row.id, supplier_id: IsNull() }, { supplier_id: supplierId });
                return 'mapped';
            });
            if (result === 'mapped') mapped++;
            if (result === 'locked') skippedLocked++;
        }
        return { total: transactions.length, mapped, skippedLocked };
    }

    /**
     * Tự động khởi tạo hoặc lấy danh mục "Chi phí Vận chuyển & Logistics"
     */
    async ensureShippingCategory(): Promise<TransactionCategory> {
        let cat = await this.catRepo.findOne({
            where: [
                { type: 'EXPENSE', name: 'Chi phí Vận chuyển & Logistics' },
                { type: 'EXPENSE', name: 'Chi phí vận chuyển' },
                { type: 'EXPENSE', name: 'Vận chuyển' }
            ]
        });
        if (!cat) {
            cat = this.catRepo.create({
                name: 'Chi phí Vận chuyển & Logistics',
                type: 'EXPENSE',
                color: '#eb6100',
                description: 'Chi phí giao nhận, cước vận chuyển bưu tá GHTK, xe tải Lalamove, chành xe'
            });
            cat = await this.catRepo.save(cat);
        }
        return cat;
    }

    /**
     * Tự động tạo hoặc cập nhật Phiếu chi Nháp (DRAFT) cho chi phí vận chuyển của Phiếu xuất kho
     */
    async createOrUpdateDeliveryShippingExpense(deliveryId: number, options?: { note?: string; isManual?: boolean; cash_account_id?: number; account_id?: number; date?: string }, actor?: ScopeActor | null): Promise<{ success: boolean; message: string; transaction?: Transaction }> {
        const scope = actor === undefined ? null : await this.ownerScope?.predicate(actor, 'owner');
        const criteria = {
            where: { id: deliveryId },
            relations: ['sales_order', 'sales_order.customer']
        };
        return this.runInTransaction(async manager => {
            let delivery = await (manager?.getRepository(SalesDelivery) ?? this.deliveryRepo).findOne(criteria);
            if (scope) {
                const selected = delivery ? [delivery] : [];
                if (selected.length !== 1 ||
                    selected.some(row => !row.sales_order || !matchesOwner(scope, row.sales_order))) {
                    throw new NotFoundException();
                }
            }

            if (!delivery) {
                return { success: false, message: `Không tìm thấy phiếu xuất kho #${deliveryId}` };
            }

            if (delivery.sales_order?.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Đơn bán đã hủy, không thể lập phiếu chi cước.');
            }

            const repo = manager?.getRepository(Transaction) ?? this.transRepo;
            // Phiếu chi cước đã có của PXK này. Bút toán giá vốn khi xuất kho cũng mang mã PXK nên phải loại theo reference_type.
            const active = { type: 'EXPENSE' as const, status: In(['DRAFT', 'COMPLETED'] as const) };
            const activeReferences = [
                { ...active, reference_code: delivery.code, reference_type: 'SHIPPING' },
                { ...active, reference_code: delivery.code, reference_type: IsNull() },
                { ...active, reference_code: `SHIPPING-${delivery.code}` },
            ];
            const candidate = await repo.findOne({ where: activeReferences });

            const rawDeliveryDateStr = options?.date
                ? normalizeDateOnly(options.date)
                : delivery.delivery_date
                    ? normalizeDateOnly(delivery.delivery_date)
                    : normalizeDateOnly();

            let deliveryDateStr = rawDeliveryDateStr;
            let autoAdjustNote = '';
            if (candidate) {
                await this.assertPeriodsOpen([candidate.date, options?.date], manager);
            } else if (this.accountingPeriodService) {
                const resolved = await this.accountingPeriodService.resolveOpenAccountingDate(
                    rawDeliveryDateStr,
                    manager,
                    {
                        allowAutoAdjust: !options?.date,
                        contextLabel: 'lập phiếu chi cước vận chuyển',
                    },
                );
                deliveryDateStr = resolved.date;
                if (resolved.adjustedFromDate) {
                    autoAdjustNote = ` [Điều chỉnh từ kỳ đã khóa ${resolved.adjustedFromPeriod} (${resolved.adjustedFromDate}) sang kỳ mở ${resolved.date}]`;
                }
            }

            const [current] = await this.assertShippingParents([delivery], scope, manager);
            if (current.code !== delivery.code || (!options?.date && String(current.delivery_date) !== String(delivery.delivery_date))) {
                throw new BadRequestException('Phiếu xuất vừa thay đổi. Vui lòng thử lại.');
            }
            delivery = current;
            const latest = await repo.findOne({ where: activeReferences });
            await this.assertNoShippingOverlap(repo, [delivery], latest?.status === 'DRAFT' ? latest.id : undefined);
            const shippingCost = Number(delivery.shipping_cost) || 0;
            if (shippingCost <= 0) {
                return { success: false, message: `Phiếu xuất kho ${delivery.code} chưa có chi phí vận chuyển (cước = 0đ)` };
            }

            const so = delivery.sales_order;
            const carrierName = delivery.shipping_carrier || delivery.shipping_provider || 'Đơn vị vận chuyển';
            const trackingCode = delivery.tracking_code || '';

            if (latest?.id !== candidate?.id || latest?.date !== candidate?.date) {
                throw new BadRequestException('Phiếu chi cước vừa thay đổi. Vui lòng thử lại.');
            }
            const trans = latest ? await lockFinanceRow(repo, { id: latest.id }, !!manager) : null;
            if (latest && (!trans || trans.date !== candidate?.date || trans.status !== 'DRAFT' || trans.is_accounting)) {
                throw new BadRequestException('Phiếu chi đã được xử lý.');
            }

            const shippingCat = await this.ensureShippingCategory();
            const baseDescription = options?.note || `Cước vận chuyển ${carrierName} - PXK: ${delivery.code} (ĐH: ${so?.order_code || ''})${trackingCode ? ` - Mã VĐ: ${trackingCode}` : ''}`;
            const description = `${baseDescription}${autoAdjustNote}`;

            const allocations = [
                {
                    deliveryId: delivery.id,
                    deliveryCode: delivery.code,
                    refCode: so?.order_code || '',
                    trackingCode: trackingCode,
                    carrier: carrierName,
                    amount: shippingCost
                }
            ];

            if (trans) {
                const rawAccountId = options?.cash_account_id ?? options?.account_id;
                let nextAccountId = trans.cash_account_id;
                if (rawAccountId !== undefined && this.cashAccountsService) {
                    nextAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, { allowAutoDefault: true, channel: 'AUTO', manager });
                } else if (!nextAccountId && this.cashAccountsService) {
                    nextAccountId = await this.cashAccountsService.resolveAccountForWrite(undefined, { allowAutoDefault: true, channel: 'AUTO', manager });
                }
                const changes = {
                    amount: shippingCost,
                    partner_name: carrierName,
                    description,
                    allocations,
                    category_id: trans.category_id || shippingCat.id,
                    ...(nextAccountId !== undefined ? { cash_account_id: nextAccountId } : {}),
                };
                const result = await repo.update({ id: trans.id, status: 'DRAFT', is_accounting: false }, changes);
                if (!result.affected) throw new BadRequestException('Phiếu chi đã được xử lý.');
                Object.assign(trans, changes);
                return {
                    success: true,
                    message: `Đã cập nhật Phiếu chi nháp #${trans.id} theo cước mới (${shippingCost.toLocaleString()}đ)`,
                    transaction: trans
                };
            }

            const rawAccountId = options?.cash_account_id ?? options?.account_id;
            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: true,
                    channel: 'AUTO',
                    manager,
                });
            }

            // Tạo mới Phiếu chi với trạng thái mặc định: DRAFT (Nháp)
            const newTrans = repo.create({
                date: deliveryDateStr,
                type: 'EXPENSE',
                status: 'DRAFT',
                amount: shippingCost,
                category_id: shippingCat.id,
                partner_name: carrierName,
                reference_code: delivery.code,
                reference_type: 'SHIPPING',
                description,
                allocations,
                is_accounting: false,
                ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
            });

            const saved = await repo.save(newTrans);
            return {
                success: true,
                message: `Đã lập Phiếu chi nháp #${saved.id} cho cước vận chuyển PXK ${delivery.code} (${shippingCost.toLocaleString()}đ)`,
                transaction: saved
            };
        });
    }

    /**
     * Duyệt phiếu chi (Chuyển trạng thái từ DRAFT sang COMPLETED)
     */
    async returnPayment(id: number, reason: unknown, actor: ScopeActor | null) {
        if (typeof reason !== 'string' || !reason.trim()) throw new BadRequestException('Cần nhập lý do trả lại');
        return this.transRepo.manager.transaction(async manager => {
            const row = (await this.lockWritableTransaction(id, manager, undefined, null))?.row;
            await this.assertTransactionVisible(row ?? null, actor, manager);
            if (!row || !this.isOrderReceipt(row) || row.status !== 'DRAFT' || row.payment_return_reason) {
                throw new BadRequestException('Khoản thu không còn chờ xác nhận');
            }
            await manager.getRepository(Transaction).update(id, { payment_return_reason: reason.trim() });
            return { success: true };
        });
    }

    async approveTransaction(id: number, data: TransactionApproval, actor?: ScopeActor | null, rights?: PaymentAccess) {
        if (rights && !rights.financeUpdate) throw new ForbiddenException();
        return this.transRepo.manager.transaction(async manager => {
            const repo = manager.getRepository(Transaction);
            const precheck = await repo.findOne({ where: { id } });
            if (data.draftChanges) {
                await this.assertTransactionVisible(precheck, actor, manager);
                if (precheck?.status !== 'DRAFT') {
                    throw new BadRequestException('Chỉ được sửa và duyệt phiếu giao dịch nháp.');
                }
                const { amount, date, description, attachments, cash_account_id } = data.draftChanges;
                await this.updateTransactionFields(id, {
                    ...(data.allow_overpayment === true || data.overpayment_to_credit === true ? { allow_overpayment: true } : {}),
                    ...Object.fromEntries(
                        Object.entries({ amount, date, description, attachments, cash_account_id })
                            .filter(([, value]) => value !== undefined),
                    ),
                }, manager, actor, 'approve', rights);
            }
            if (
                precheck &&
                precheck.status === 'COMPLETED' &&
                !precheck.is_accounting &&
                (precheck.reference_type === 'PURCHASE_RETURN_REFUND' || this.isPurchasePayment(precheck))
            ) {
                const lockedCompleted = await lockFinanceRow(repo, { id });
                if (lockedCompleted?.status === 'COMPLETED' && !lockedCompleted.is_accounting) {
                    await this.assertTransactionVisible(lockedCompleted, actor, manager);
                    const reloaded = await repo.findOne({ where: { id }, relations: ['category', 'cash_account'] });
                    return {
                        success: true,
                        message: `Phiếu #${id} đã hoàn tất`,
                        transaction: this.sanitizeTransaction(reloaded || lockedCompleted),
                    };
                }
            }

            const locked = await this.lockWritableTransaction(id, manager, undefined, data.date ?? null);
            const trans = locked?.row;
            await this.assertTransactionVisible(trans ?? null, actor, manager);
            if (!trans) {
                return { success: false, message: `Không tìm thấy phiếu giao dịch #${id}` };
            }

            if (trans.payment_return_reason) throw new BadRequestException('Khoản thu đã trả lại, chờ kinh doanh gửi lại');
            if (trans.status !== 'DRAFT') throw new BadRequestException('Chỉ được duyệt phiếu giao dịch nháp');

            const effectiveDate = data.date ? normalizeDateOnly(data.date) : normalizeDateOnly(trans.date);
            let nextCashAccountId: number | null = trans.cash_account_id;
            if (!isCashFlowTransaction(trans)) {
                nextCashAccountId = null;
            } else {
                const rawAccountId = data.cash_account_id ?? data.account_id;
                if (this.isOrderReceipt(trans) && !trans.cash_account_id && rawAccountId == null && this.cashAccountsService) {
                    throw new BadRequestException('Vui lòng chọn quỹ / tài khoản nhận tiền');
                }
                if (rawAccountId !== undefined && this.cashAccountsService) {
                    nextCashAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                        allowAutoDefault: false,
                        manager,
                    });
                }
            }
            await this.assertTransferAccount(trans, nextCashAccountId, manager);
            if (this.isSalesReceiptPayload(trans) && trans.amount != null) {
                this.assertSingleSalesReferenceCode(trans);
                this.assertReceiptAllocationTotal(trans);
                if (this.isOrderReceipt(trans) && !(data.allow_overpayment === true && !data.overpayment_to_credit)) {
                    const excess = await this.resolveReceiptExcess(trans, locked?.salesOrders ?? [], manager, data.overpayment_to_credit === true);
                    if (excess) await this.recordReceiptOverpaymentCredit(excess.order, trans, excess.amount, actor, manager);
                } else {
                    await this.assertSalesReceiptWithinReceivable(trans, locked?.salesOrders ?? [], manager, {
                        allowOverpayment: data.allow_overpayment === true,
                    });
                }
            }

            trans.status = 'COMPLETED';
            trans.date = effectiveDate;
            trans.cash_account_id = nextCashAccountId;
            if (data.paymentMethod) {
                const methodNote = `[Hình thức: ${data.paymentMethod}]`;
                trans.description = trans.description ? `${trans.description} ${methodNote}` : methodNote;
            }
            if (data.note) {
                trans.description = trans.description ? `${trans.description} | ${data.note}` : data.note;
            }
            if (data.accountingInvoiceCode) {
                trans.accounting_invoice_code = data.accountingInvoiceCode;
                trans.is_accounting = true;
            }

            if (this.isPurchasePayment(trans)) {
                const orders = locked?.purchase;
                const splits = Array.isArray(trans.allocations) && trans.allocations.length
                    ? trans.allocations
                    : (orders ? this.purchaseReferenceSplit(trans, orders) : []);
                if (orders) {
                    trans.supplier_id = this.resolvePurchasePaymentSupplier(splits, orders, trans.supplier_id).id;
                }
                if (splits.length) {
                    trans.allocations = await this.applyPurchasePaymentSplits(splits, manager, orders);
                }
                if (trans.supplier_id && typeof this.suppliersService?.adjustDebt === 'function') {
                    await this.suppliersService.adjustDebt(trans.supplier_id, -Number(trans.amount || 0), manager);
                }
            }
            if (isOrderRefundTransaction(trans)) {
                this.assertReceiptAllocationTotal(trans);
                await this.assertSalesRefundWithinNetPaid(trans, manager, trans.id);
            }
            const saved = await repo.save(trans);
            if (saved.reference_type === 'PURCHASE_RETURN_REFUND' && this.purchasingService) {
                const splits = Array.isArray(saved.allocations) && saved.allocations.length
                    ? saved.allocations
                    : (saved.reference_code ? [{ poCode: saved.reference_code, amount: saved.amount }] : []);
                if (typeof this.purchasingService.updatePayments === 'function') {
                    await this.updatePurchasePayments(splits, -1, manager);
                } else {
                    for (const alloc of splits) {
                        const refundAmt = Number(alloc?.amount || 0);
                        if (refundAmt <= 0) continue;
                        if (alloc.po_id && typeof this.purchasingService.updatePaymentById === 'function') {
                            await this.purchasingService.updatePaymentById(Number(alloc.po_id), -refundAmt, manager);
                        } else if (alloc.poCode && typeof this.purchasingService.updatePayment === 'function') {
                            await this.purchasingService.updatePayment(String(alloc.poCode), -refundAmt, manager);
                        }
                    }
                }
            }
            if ((saved.type === 'INCOME' && !['PURCHASE_RETURN_REFUND', 'PURCHASE_RETURN_DEBT_OFFSET', 'SUPPLIER_DEBT_ADJUSTMENT', 'SUPPLIER_CREDIT_APPLIED', 'SALES_RETURN_COGS_REVERSAL', 'STOCKTAKE_SURPLUS'].includes(normalizeReferenceType(saved.reference_type) ?? '')) || isOrderRefundTransaction(saved)) {
                await this.syncReceiptOrders(saved, manager);
            }
            const reloaded = await repo.findOne({ where: { id }, relations: ['category', 'cash_account'] });
            return {
                success: true,
                message: `Đã duyệt thành công phiếu giao dịch #${saved.id} (Trạng thái: Hoàn tất)`,
                transaction: this.sanitizeTransaction(reloaded || saved),
            };
        });
    }

    /**
     * Gom nhiều vận đơn để lập 1 Phiếu chi đối soát cước theo lô
     */
    async createBatchDeliveryExpense(deliveryIds: number[], options?: { partnerName?: string; note?: string; date?: string; cash_account_id?: number; account_id?: number }, actor?: ScopeActor | null): Promise<{ success: boolean; message: string; transaction?: Transaction }> {
        if (!deliveryIds || deliveryIds.length === 0) {
            return { success: false, message: 'Vui lòng chọn ít nhất 1 vận đơn' };
        }

        const scope = actor === undefined ? null : await this.ownerScope?.predicate(actor, 'owner');
        const criteria = {
            where: { id: In([...new Set(deliveryIds)]) },
            relations: ['sales_order']
        };
        return this.runInTransaction(async manager => {
            let deliveries = await (manager?.getRepository(SalesDelivery) ?? this.deliveryRepo).find(criteria);
            if (scope) {
                const selected = deliveries;
                if (selected.length !== new Set(deliveryIds).size ||
                    selected.some(row => !row.sales_order || !matchesOwner(scope, row.sales_order))) {
                    throw new NotFoundException();
                }
            }


            if (deliveries.length === 0) {
                return { success: false, message: 'Không tìm thấy thông tin các vận đơn đã chọn' };
            }

            if (deliveries.some(delivery => delivery.sales_order?.status === SalesOrderStatus.CANCELLED)) {
                throw new BadRequestException('Không thể lập phiếu chi cước cho đơn bán đã hủy.');
            }

            const repo = manager?.getRepository(Transaction) ?? this.transRepo;
            const transDate = normalizeDateOnly(options?.date);
            await this.assertPeriodOpenForDate(transDate, manager, {
                contextLabel: 'lập phiếu chi cước theo lô',
            });

            deliveries = await this.assertShippingParents(deliveries, scope, manager);
            await this.assertNoShippingOverlap(repo, deliveries);

            let totalAmount = 0;
            const allocations: any[] = [];
            const carriers = new Set<string>();

            for (const d of deliveries) {
                const cost = Number(d.shipping_cost) || 0;
                totalAmount += cost;
                if (d.shipping_carrier) carriers.add(d.shipping_carrier);
                allocations.push({
                    deliveryId: d.id,
                    deliveryCode: d.code,
                    refCode: d.sales_order?.order_code || '',
                    trackingCode: d.tracking_code || '',
                    carrier: d.shipping_carrier || '',
                    amount: cost
                });
            }

            if (totalAmount <= 0) {
                return { success: false, message: 'Tổng cước phí các vận đơn được chọn bằng 0đ' };
            }

            const shippingCat = await this.ensureShippingCategory();
            const carrierList = Array.from(carriers).join(', ') || 'Đơn vị vận chuyển';
            const batchCode = `BATCH-SHIP-${Date.now().toString().slice(-6)}`;

            const rawAccountId = options?.cash_account_id ?? options?.account_id;
            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: true,
                    channel: 'AUTO',
                    manager,
                });
            }

            const newTrans = repo.create({
                date: transDate,
                type: 'EXPENSE',
                status: 'DRAFT',
                amount: totalAmount,
                category_id: shippingCat.id,
                partner_name: options?.partnerName || carrierList,
                reference_code: batchCode,
                reference_type: 'SHIPPING',
                description: options?.note || `Đối soát cước vận chuyển theo lô (${deliveries.length} vận đơn) - ĐVVC: ${carrierList}`,
                allocations,
                is_accounting: false,
                ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
            });

            const saved = await repo.save(newTrans);
            return {
                success: true,
                message: `Đã tạo Phiếu chi nháp đối soát #${saved.id} cho ${deliveries.length} vận đơn (Tổng cước: ${totalAmount.toLocaleString()}đ)`,
                transaction: saved
            };
        });
    }

    // =========================================================================
    // FIN-010: CẤN TRỪ SỐ DƯ CREDIT KHÁCH HÀNG VÀO SO & ĐẢO BẰNG BÚT TOÁN BÙ
    // =========================================================================

    private async assertShippingParents(deliveries: SalesDelivery[], scope: OwnerPredicate, manager?: EntityManager) {
        if (!manager && !scope) return deliveries;
        const orderIds = [...new Set(deliveries.map(delivery => delivery.order_id))];
        const orders = await lockFinanceRows(manager?.getRepository(SalesOrder) ?? this.orderRepo,
            orderIds.map(id => ({ id })), !!manager);
        if (orders.length !== orderIds.length || orders.some(order => !matchesOwner(scope, order))) {
            throw new NotFoundException();
        }
        if (orders.some(order => order.status === SalesOrderStatus.CANCELLED)) {
            throw new BadRequestException('Không thể lập phiếu chi cước cho đơn bán đã hủy.');
        }
        const locked = await lockFinanceRows(manager?.getRepository(SalesDelivery) ?? this.deliveryRepo,
            deliveries.map(({ id, order_id }) => ({ id, order_id })), !!manager);
        if (locked.length !== deliveries.length) throw new NotFoundException();
        const byId = new Map(orders.map(order => [order.id, order]));
        for (const row of locked) row.sales_order = byId.get(row.order_id)!;
        return locked;
    }

    private async assertNoShippingOverlap(repo: Repository<Transaction>, deliveries: SalesDelivery[], draftId?: number) {
        const codes = new Map(deliveries.map(row => [Number(row.id), row.code]));
        const expenses = await repo.find({
            select: ['id', 'status', 'allocations'],
            where: {
                reference_type: 'SHIPPING',
                type: 'EXPENSE',
                status: In(['DRAFT', 'COMPLETED']),
                allocations: Raw(column => `EXISTS (
                    SELECT 1 FROM jsonb_array_elements(
                        CASE WHEN jsonb_typeof(${column}) = 'array' THEN ${column} ELSE '[]'::jsonb END
                    ) AS item WHERE item->>'deliveryId' IN (:...shippingIds)
                )`, { shippingIds: [...codes.keys()].map(String) }),
            },
            order: { id: 'ASC' },
        });
        for (const expense of expenses) {
            if (expense.id === draftId && expense.status === 'DRAFT') continue;
            const match = expense.allocations?.find(item => codes.has(Number(item?.deliveryId)));
            if (!match) continue;
            const label = expense.status === 'DRAFT' ? 'Nháp' : 'Hoàn thành';
            throw new BadRequestException(
                `Phiếu xuất ${codes.get(Number(match.deliveryId))} đã có phiếu chi cước #${expense.id} (${label}). Xoá hoặc huỷ phiếu đó trước khi lập phiếu mới.`,
            );
        }
    }

    async getCustomerCreditSummary(customerId: number, orderCode?: string, actor?: ScopeActor | null) {
        if (!this.customerRepo || !this.creditRepo) {
            throw new BadRequestException('Chưa cấu hình kho dữ liệu Credit khách hàng');
        }
        const customer = await this.customerRepo.findOne({ where: { id: Number(customerId) } });
        if (!customer) {
            throw new NotFoundException(`Không tìm thấy khách hàng #${customerId}`);
        }
        const scope = await this.ownerScope?.predicate(actor, 'owner');
        const rows = await this.creditRepo.find({
            where: { customer_id: customer.id },
            order: { created_at: 'DESC', id: 'DESC' },
        });
        let credits = rows;
        if (scope) {
            const owned = await this.orderRepo.find({
                where: { customer_id: customer.id, assigned_to_id: scope.parameters.salesOwnerScopeActorId ?? -1 },
                select: ['id', 'order_code'],
            });
            const ids = new Set(owned.map(order => order.id));
            const codes = new Set(owned.map(order => order.order_code));
            if (orderCode && !codes.has(orderCode)) throw new NotFoundException();
            credits = rows.filter(credit =>
                (credit.sales_order_id == null || ids.has(credit.sales_order_id)) &&
                (credit.sales_order_id != null || !credit.reference_code || codes.has(credit.reference_code)),
            );
        }
        const reversedByMap = new Map<number, CustomerCredit>();
        for (const c of credits) {
            if (c.reversed_credit_id) {
                reversedByMap.set(Number(c.reversed_credit_id), c);
            }
        }
        const enriched = credits.map(c => {
            const rev = reversedByMap.get(c.id);
            return {
                ...c,
                amount: Number(c.amount || 0),
                is_reversed: Boolean(rev),
                reversed_by_credit_id: rev?.id ?? null,
                reversed_by_transaction_id: rev?.transaction_id ?? null,
            };
        });
        const orderOffsets = orderCode
            ? enriched.filter(c => c.reference_code === orderCode && (c.type === CreditTransactionType.USE || c.reversed_credit_id != null))
            : [];

        return {
            customer_id: customer.id,
            customer_name: customer.name,
            credit_balance: Number(customer.credit_balance || 0),
            credits: enriched,
            order_offsets: orderOffsets,
        };
    }
    private creditRequestFingerprint(payload: (string | number | null)[]) {
        return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
    }

    private assertCreditOffsetScope(scope: OwnerPredicate, customer: Customer, order: SalesOrder | null) {
        if (scope && (!order || order.customer_id !== customer.id ||
            !matchesOwner(scope, customer) || !matchesOwner(scope, order))) {
            throw new NotFoundException();
        }
    }

    async applyCreditOffset(
        data: {
            orderId?: number;
            orderCode?: string;
            customerId?: number;
            amount: number;
            date?: string | Date;
            note?: string;
            idempotencyKey?: string;
        },
        actor?: ScopeActor & { username?: string },
    ) {
        if (!this.customerRepo || !this.creditRepo) {
            throw new BadRequestException('Chưa cấu hình kho dữ liệu Credit khách hàng');
        }
        const amount = Number(data?.amount);
        const cents = Math.round(amount * 100);
        if (!Number.isSafeInteger(cents) || cents > 999999999999999 || cents <= 0 || cents / 100 !== amount) {
            throw new BadRequestException('Số tiền cấn trừ Credit phải lớn hơn 0 và có tối đa hai chữ số thập phân');
        }
        if (!data?.orderId && !data?.orderCode) {
            throw new BadRequestException('Thiếu thông tin đơn hàng (orderId hoặc orderCode) để cấn trừ Credit');
        }

        const txDate = normalizeDateOnly(data.date);
        const idempotencyKey = String(data.idempotencyKey ?? '').trim() || null;

        return this.runInTransaction(async (manager) => {
            const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
            const customerRepo = manager ? manager.getRepository(Customer) : this.customerRepo!;
            const creditRepo = manager ? manager.getRepository(CustomerCredit) : this.creditRepo!;
            const transRepo = manager ? manager.getRepository(Transaction) : this.transRepo;
            const auditRepo = manager ? manager.getRepository(ActivityLog) : this.activityLogRepo;
            const scope = await this.ownerScope?.predicate(actor, 'owner');

            const orderWhere = data.orderId
                ? { id: Number(data.orderId) }
                : { order_code: String(data.orderCode).trim() };
            const candidate = await orderRepo.findOne({ where: orderWhere });
            if (!candidate?.customer_id) {
                if (!candidate) throw new NotFoundException('Không tìm thấy đơn hàng để cấn trừ Credit');
                throw new BadRequestException('Đơn hàng chưa gắn khách hàng để thực hiện cấn trừ Credit');
            }
            const retryWhere = idempotencyKey ? { customer_id: candidate.customer_id, idempotency_key: idempotencyKey } : null;
            const replay = retryWhere ? await creditRepo.findOne({ where: retryWhere }) : null;
            const assertOpen = replay ? undefined : await this.accountingPeriodService?.lockPeriodForDate(txDate, manager);
            const order = await lockFinanceRow(orderRepo, orderWhere, !!manager);
            if (!order) {
                throw new NotFoundException('Không tìm thấy đơn hàng để cấn trừ Credit');
            }
            if (order.customer_id !== candidate.customer_id) {
                throw new BadRequestException('Khách hàng của đơn vừa thay đổi. Vui lòng thử lại.');
            }
            if (data.customerId != null && Number(data.customerId) !== Number(order.customer_id)) {
                throw new BadRequestException('Số dư Credit không thuộc cùng khách hàng của đơn hàng này');
            }
            const customer = await lockFinanceRow(customerRepo, { id: order.customer_id }, !!manager);

            if (!customer) {
                throw new NotFoundException(`Không tìm thấy khách hàng #${order.customer_id}`);
            }

            this.assertCreditOffsetScope(scope, customer, order);

            if (data.orderCode && data.orderCode.trim() !== order.order_code) {
                throw new BadRequestException('Mã đơn bán không khớp với chứng từ yêu cầu');
            }
            const cleanNote = data.note ? String(data.note).trim() : '';
            const fingerprint = this.creditRequestFingerprint(
                ['offset', order.id, cents, data.date == null ? null : txDate, cleanNote],
            );
            if (retryWhere) {
                const existingCredit = replay ?? await creditRepo.findOne({ where: retryWhere });
                if (existingCredit) {
                    const existingTx = existingCredit.transaction_id
                        ? await transRepo.findOne({ where: { id: existingCredit.transaction_id } })
                        : null;
                    const expectedNote = cleanNote ? `Cấn trừ vào ${order.order_code}: ${cleanNote}`
                        : `Cấn trừ số dư Credit vào đơn ${order.order_code} (GD #${existingCredit.transaction_id})`;
                    const mismatchedPayload = existingCredit.idempotency_fingerprint != null
                        ? existingCredit.idempotency_fingerprint !== fingerprint
                        : existingCredit.note !== expectedNote || (data.date != null && existingTx?.date !== txDate);
                    if (existingCredit.type !== CreditTransactionType.USE ||
                        existingCredit.sales_order_id !== order.id || Number(existingCredit.amount) !== amount ||
                        mismatchedPayload) {
                        throw new BadRequestException('Khóa idempotency đã được dùng cho yêu cầu khác');
                    }
                    return {
                        idempotent: true,
                        credit: existingCredit,
                        transaction: existingTx,
                        customer_credit_balance: Number(customer.credit_balance || 0),
                        order: {
                            id: order.id,
                            order_code: order.order_code,
                            payment_status: order.payment_status,
                            paid_amount: Number(order.paid_amount || 0),
                        },
                    };
                }
            }

            assertOpen?.({ contextLabel: 'cấn trừ Credit khách hàng' });
            if ([SalesOrderStatus.CANCELLED, SalesOrderStatus.QUOTATION].includes(order.status)) {
                throw new BadRequestException('Không thể cấn trừ Credit cho đơn đã hủy hoặc báo giá');
            }
            const availableCredit = Number(customer.credit_balance || 0);
            const availableCents = Math.round(availableCredit * 100);
            if (availableCents < cents) {
                throw new BadRequestException(
                    `Số dư Credit của khách (${availableCredit.toLocaleString()}đ) không đủ để cấn trừ ${amount.toLocaleString()}đ`,
                );
            }

            const { paid_amount, netOrderTotal } = await this.computeNetOrderPayment(order, order.order_code, manager);
            const remainingCents = Math.round(netOrderTotal * 100) - Math.round(paid_amount * 100);
            const remainingDebt = remainingCents / 100;
            if (remainingDebt <= 0) {
                throw new BadRequestException('Đơn hàng đã thanh toán đủ, không còn công nợ để cấn trừ Credit');
            }
            if (cents > remainingCents) {
                throw new BadRequestException(
                    `Số tiền cấn trừ (${amount.toLocaleString()}đ) vượt quá công nợ còn lại của đơn (${remainingDebt.toLocaleString()}đ)`,
                );
            }

            const tx = transRepo.create({
                date: txDate,
                type: 'INCOME',
                status: 'COMPLETED',
                amount,
                cash_account_id: null as any,
                reference_code: order.order_code,
                reference_type: 'CUSTOMER_CREDIT_OFFSET',
                partner_name: customer.name,
                description: `[CẤN TRỪ CREDIT] Cấn trừ số dư Credit khách hàng vào đơn ${order.order_code}${cleanNote ? ` — ${cleanNote}` : ''}`,
                is_accounting: false,
            });
            const savedTx = await transRepo.save(tx);

            const creditEntry = creditRepo.create({
                customer_id: customer.id,
                type: CreditTransactionType.USE,
                amount,
                reference_code: order.order_code,
                sales_order_id: order.id,
                transaction_id: savedTx.id,
                idempotency_key: idempotencyKey,
                idempotency_fingerprint: idempotencyKey ? fingerprint : null,
                created_by: actor?.username || null,
                note: cleanNote
                    ? `Cấn trừ vào ${order.order_code}: ${cleanNote}`
                    : `Cấn trừ số dư Credit vào đơn ${order.order_code} (GD #${savedTx.id})`,
            });
            const savedCredit = await creditRepo.save(creditEntry);

            customer.credit_balance = (availableCents - cents) / 100;
            await customerRepo.save(customer);

            const updatedOrder = await this.syncSOPaymentStatus(order.order_code, manager) ?? order;

            if (auditRepo) {
                await auditRepo.save(
                    auditRepo.create({
                        module: 'FINANCE',
                        action: 'CUSTOMER_CREDIT_OFFSET',
                        description: `Cấn trừ Credit ${amount.toLocaleString()}đ của khách "${customer.name}" vào đơn ${order.order_code}`,
                        user_id: actor?.id ?? undefined,
                        username: actor?.username || 'system',
                        full_name: actor?.username || 'system',
                        entity_id: String(savedCredit.id),
                        details: {
                            customer_id: customer.id,
                            sales_order_id: order.id,
                            order_code: order.order_code,
                            amount,
                            transaction_id: savedTx.id,
                            credit_id: savedCredit.id,
                            date: txDate,
                            note: cleanNote || null,
                        },
                    }),
                );
            }

            return {
                idempotent: false,
                credit: savedCredit,
                transaction: savedTx,
                customer_credit_balance: Number(customer.credit_balance || 0),
                order: {
                    id: order.id,
                    order_code: order.order_code,
                    payment_status: updatedOrder.payment_status,
                    paid_amount: Number(updatedOrder.paid_amount || 0),
                },
            };
        });
    }

    async reverseCreditOffsetByTransaction(
        transactionId: number,
        data: { date?: string | Date; reason?: string; idempotencyKey?: string },
        actor?: ScopeActor & { username?: string },
    ) {
        if (!this.creditRepo) {
            throw new BadRequestException('Chưa cấu hình kho dữ liệu Credit khách hàng');
        }
        const credit = await this.creditRepo.findOne({
            where: { transaction_id: Number(transactionId), type: CreditTransactionType.USE },
        });
        if (!credit) {
            throw new NotFoundException(`Không tìm thấy bút toán cấn trừ Credit gắn giao dịch #${transactionId}`);
        }
        return this.reverseCreditOffset(credit.id, data, actor);
    }

    async reverseCreditOffset(
        creditId: number,
        data: { date?: string | Date; reason?: string; idempotencyKey?: string },
        actor?: ScopeActor & { username?: string },
    ) {
        if (!this.customerRepo || !this.creditRepo) {
            throw new BadRequestException('Chưa cấu hình kho dữ liệu Credit khách hàng');
        }
        const reason = data?.reason ? String(data.reason).trim() : '';
        if (!reason) {
            throw new BadRequestException('Vui lòng nhập lý do đảo bút toán cấn trừ Credit');
        }
        const reversalDate = normalizeDateOnly(data?.date);
        const idempotencyKey = String(data?.idempotencyKey ?? '').trim() || null;

        return this.runInTransaction(async (manager) => {
            const creditRepo = manager ? manager.getRepository(CustomerCredit) : this.creditRepo!;
            const customerRepo = manager ? manager.getRepository(Customer) : this.customerRepo!;
            const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
            const transRepo = manager ? manager.getRepository(Transaction) : this.transRepo;
            const auditRepo = manager ? manager.getRepository(ActivityLog) : this.activityLogRepo;
            const scope = await this.ownerScope?.predicate(actor, 'owner');

            const originalCredit = await creditRepo.findOne({ where: { id: Number(creditId) } });
            if (!originalCredit) {
                throw new NotFoundException(`Không tìm thấy bút toán Credit #${creditId}`);
            }
            if (originalCredit.type !== CreditTransactionType.USE) {
                throw new BadRequestException('Chỉ được đảo bút toán sử dụng Credit (USE)');
            }

            const retryWhere = idempotencyKey ? { customer_id: originalCredit.customer_id, idempotency_key: idempotencyKey } : null;
            const replay = retryWhere ? await creditRepo.findOne({ where: retryWhere }) : null;
            const assertOpen = replay ? undefined : await this.accountingPeriodService?.lockPeriodForDate(reversalDate, manager);
            const order = originalCredit.sales_order_id || originalCredit.reference_code
                ? await lockFinanceRow(
                    orderRepo,
                    originalCredit.sales_order_id
                        ? { id: originalCredit.sales_order_id }
                        : { order_code: originalCredit.reference_code },
                    !!manager,
                )
                : null;
            const customer = await lockFinanceRow(customerRepo, { id: originalCredit.customer_id }, !!manager);
            if (!customer) throw new NotFoundException(`Không tìm thấy khách hàng #${originalCredit.customer_id}`);
            this.assertCreditOffsetScope(scope, customer, order);
            const fingerprint = this.creditRequestFingerprint(
                ['reverse', originalCredit.id, data.date == null ? null : reversalDate, reason],
            );

            if (retryWhere) {
                const existingReversal = replay ?? await creditRepo.findOne({ where: retryWhere });
                if (existingReversal) {
                    const existingTx = existingReversal.transaction_id
                        ? await transRepo.findOne({ where: { id: existingReversal.transaction_id } })
                        : null;
                    const mismatchedPayload = existingReversal.idempotency_fingerprint != null
                        ? existingReversal.idempotency_fingerprint !== fingerprint
                        : existingReversal.note !== `Đảo bù cấn trừ Credit #${originalCredit.id}: ${reason}` ||
                          (data.date != null && existingTx?.date !== reversalDate);
                    if (existingReversal.type !== CreditTransactionType.ADD ||
                        existingReversal.reversed_credit_id !== originalCredit.id || mismatchedPayload) {
                        throw new BadRequestException('Khóa idempotency đã được dùng cho yêu cầu khác');
                    }
                    return {
                        idempotent: true,
                        reversal_credit: existingReversal,
                        reversal_transaction: existingTx,
                        original_credit_id: originalCredit.id,
                        customer_credit_balance: Number(customer.credit_balance || 0),
                    };
                }
            }

            const alreadyReversed = await creditRepo.findOne({
                where: { reversed_credit_id: originalCredit.id },
            });
            if (alreadyReversed) {
                throw new BadRequestException(
                    `Bút toán cấn trừ Credit #${originalCredit.id} đã được đảo bù trước đó (Credit #${alreadyReversed.id})`,
                );
            }

            assertOpen?.({ contextLabel: 'lập bút toán bù đảo cấn trừ Credit' });

            if (order?.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Không thể đảo cấn trừ Credit cho đơn hàng đã hủy');
            }

            const reverseAmount = Number(originalCredit.amount || 0);
            const targetOrderCode = order?.order_code || originalCredit.reference_code;

            const reversalTx = transRepo.create({
                date: reversalDate,
                type: 'INCOME',
                status: 'COMPLETED',
                amount: -reverseAmount,
                cash_account_id: null as any,
                reference_code: targetOrderCode,
                reference_type: 'CUSTOMER_CREDIT_OFFSET_REVERSAL',
                partner_name: customer.name,
                description: `[ĐẢO BÙ CREDIT] Đảo cấn trừ Credit #${originalCredit.id} (GD gốc #${originalCredit.transaction_id || '-'}) — ${reason}`,
                accounting_note: `Bút toán bù tham chiếu chứng từ gốc: Credit #${originalCredit.id}${originalCredit.transaction_id ? `, GD #${originalCredit.transaction_id}` : ''}`,
                is_accounting: false,
            });
            const savedReversalTx = await transRepo.save(reversalTx);

            const reversalCredit = creditRepo.create({
                customer_id: customer.id,
                type: CreditTransactionType.ADD,
                amount: reverseAmount,
                reference_code: targetOrderCode,
                sales_order_id: order?.id ?? originalCredit.sales_order_id ?? null,
                transaction_id: savedReversalTx.id,
                reversed_credit_id: originalCredit.id,
                idempotency_key: idempotencyKey,
                idempotency_fingerprint: idempotencyKey ? fingerprint : null,
                created_by: actor?.username || null,
                note: `Đảo bù cấn trừ Credit #${originalCredit.id}: ${reason}`,
            });
            const savedReversalCredit = await creditRepo.save(reversalCredit);

            customer.credit_balance = (Math.round(Number(customer.credit_balance || 0) * 100) + Math.round(reverseAmount * 100)) / 100;
            await customerRepo.save(customer);

            if (targetOrderCode) {
                await this.syncSOPaymentStatus(targetOrderCode, manager);
            }

            if (auditRepo) {
                await auditRepo.save(
                    auditRepo.create({
                        module: 'FINANCE',
                        action: 'CUSTOMER_CREDIT_OFFSET_REVERSAL',
                        description: `Đảo bù cấn trừ Credit #${originalCredit.id} (${reverseAmount.toLocaleString()}đ) cho đơn ${targetOrderCode || '-'} — ${reason}`,
                        user_id: actor?.id ?? undefined,
                        username: actor?.username || 'system',
                        full_name: actor?.username || 'system',
                        entity_id: String(savedReversalCredit.id),
                        details: {
                            original_credit_id: originalCredit.id,
                            original_transaction_id: originalCredit.transaction_id,
                            reversal_credit_id: savedReversalCredit.id,
                            reversal_transaction_id: savedReversalTx.id,
                            customer_id: customer.id,
                            order_code: targetOrderCode,
                            amount: reverseAmount,
                            date: reversalDate,
                            reason,
                        },
                    }),
                );
            }

            return {
                idempotent: false,
                reversal_credit: savedReversalCredit,
                reversal_transaction: savedReversalTx,
                original_credit_id: originalCredit.id,
                customer_credit_balance: Number(customer.credit_balance || 0),
                order: order
                    ? {
                        id: order.id,
                        order_code: order.order_code,
                        payment_status: order.payment_status,
                        paid_amount: Number(order.paid_amount || 0),
                    }
                    : null,
            };
        });
    }
}
