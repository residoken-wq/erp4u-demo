import { BadRequestException, Injectable, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In, Not, EntityManager, Raw } from 'typeorm';
import { Transaction } from './transaction.entity';
import { TransactionCategory } from './transaction-category.entity';
import { PurchasingService } from '../purchasing/purchasing.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../sales/sales-order.entity';
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { ProductsService } from '../products/products.service';
import { CashAccountsService } from './cash-accounts.service';
import {
    isCashFlowReferenceType,
    isCashFlowTransaction,
    normalizeReferenceType,
    toSafeCashAccountDto,
} from './cash-account.utils';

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

    async getAllTransactions(month?: string, type?: string, status?: string, accountId?: string) {
        let where: any = {};
        if (month) {
            const [y, m] = month.split('-');
            const start = new Date(Number(y), Number(m) - 1, 1);
            const end = new Date(Number(y), Number(m), 0);
            where.date = Between(start.toISOString().split('T')[0], end.toISOString().split('T')[0]);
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
        const rows = await this.transRepo.find({
            where,
            relations: ['category', 'cash_account'],
            order: { date: 'DESC', id: 'DESC' },
        });
        return rows.map(row => this.sanitizeTransaction(row));
    }

    // --- MỚI: LẤY LỊCH SỬ GIAO DỊCH THEO MÃ THAM CHIẾU (PO/SO) ---
    async getTransactionsByRef(refCode: string) {
        const rows = await this.transRepo.find({
            where: { reference_code: refCode },
            relations: ['cash_account'],
            order: { date: 'DESC', created_at: 'DESC' }
        });
        return rows.map(row => this.sanitizeTransaction(row));
    }
    // -------------------------------------------------------------

    async resolvePosAccountId(rawAccountId?: number | string | null, paymentMethod?: string, manager?: EntityManager): Promise<number | undefined> {
        if (!this.cashAccountsService) return rawAccountId ? Number(rawAccountId) : undefined;
        const m = String(paymentMethod || '').toUpperCase();
        const channel: 'CASH' | 'BANK' | 'AUTO' =
            m.includes('TRANSFER') || m.includes('BANK') || m.includes('QR') || m.includes('CHUYEN')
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

    async createTransaction(data: any, manager?: EntityManager) {
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        if (data.type === 'INCOME' || data.reference_type === 'SALES') {
            if (!manager) return this.transRepo.manager.transaction(tx => this.createTransaction(data, tx));
            await this.assertSalesReceiptParent(data, manager);
        }

        const isCashFlow = isCashFlowTransaction(data);
        const { account_id: _accAlias, _autoAccount: _autoFlag, ...restData } = data;
        let payload: any;
        if (!isCashFlow) {
            // Bút toán không dùng tiền (giá vốn, đảo giá vốn, cấn trừ công nợ...): giữ cash_account_id = null
            payload = { ...restData, cash_account_id: null };
        } else {
            const isAutoPath =
                Boolean(data._autoAccount) ||
                normalizeReferenceType(data.reference_type) === 'SHIPPING';
            const rawAccountId = data.cash_account_id ?? data.account_id;
            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService) {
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

        const saved = await repo.save(repo.create(payload as Partial<Transaction>));
        if (manager && saved.type === 'INCOME' && saved.status === 'COMPLETED') {
            await this.syncReceiptOrders(saved, manager);
        }
        return saved;
    }

    // Payment Sales (Thu tiền)
    async createPayment(data: any) {
        return this.transRepo.manager.transaction(async manager => {
            const repo = manager.getRepository(Transaction);
            const rawAccountId = data.cash_account_id ?? data.account_id;
            let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
            if (this.cashAccountsService) {
                resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                    allowAutoDefault: false,
                    manager,
                });
            }
            const trans = repo.create({
                date: data.date ? new Date(data.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
                type: data.type || 'INCOME',
                amount: Number(data.amount),
                reference_code: data.refCode,
                reference_type: 'SALES',
                description: data.note,
                partner_name: data.customerName || data.partnerName, // Support both keys
                attachments: data.attachments || [], // <--- Save Attachments
                allocations: data.allocations || null, // Lưu JSON phân bổ
                status: data.status || 'COMPLETED',
                ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
            });
            await this.assertSalesReceiptParent(trans, manager);
            const savedTrans = await repo.save(trans);

            // Sync SO Payment Status
            if (savedTrans.type === 'INCOME' && savedTrans.status === 'COMPLETED') {
                await this.syncReceiptOrders(savedTrans, manager);
            }

            return savedTrans;
        });
    }

    private referenceCodes(trans: Partial<Transaction>) {
        const references = [trans.reference_code];
        for (const allocation of Array.isArray(trans.allocations) ? trans.allocations : []) {
            if (allocation) references.push(allocation.refCode, allocation.poCode);
        }
        return references.flatMap(reference => String(reference ?? '').split(',').map(code => code.trim()).filter(Boolean));
    }

    private async assertSalesReceiptParent(trans: Partial<Transaction>, manager: EntityManager) {
        const orders = manager.getRepository(SalesOrder);
        for (const code of [...new Set(this.referenceCodes(trans))].sort()) {
            const order = await orders.findOne({ where: { order_code: code }, lock: { mode: 'pessimistic_write' } });
            if (order?.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Không thể tạo phiếu thu cho đơn hàng đã hủy');
            }
        }
    }

    private async syncReceiptOrders(receipt: Transaction, manager?: EntityManager) {
        for (const code of [...new Set(this.referenceCodes(receipt))].sort()) {
            await this.syncSOPaymentStatus(code, manager);
        }
    }

    // --- CẬP NHẬT: THANH TOÁN PO (CHI TIỀN) ---
    async createPOPayment(data: any) {
        // Hỗ trợ truyền mảng poCode hoặc string
        const poCodes = Array.isArray(data.poCode) ? data.poCode : [data.poCode].filter(Boolean);
        
        let supplierId = data.supplier_id || null;
        let partnerName = data.partnerName || null;
        if (poCodes.length > 0) {
            const po = await this.purchasingService.getPOByCode(String(poCodes[0]));
            if (po) {
                if (!supplierId) supplierId = po.supplier_id;
                if (!partnerName && po.supplier) partnerName = po.supplier.name;
            }
        }

        const isSingle = poCodes.length === 1;
        const refCode = isSingle ? String(poCodes[0]) : (data.reference_code || `BULK-PO-${Date.now()}`);
        const allocations = data.allocations || (isSingle ? [{ poCode: String(poCodes[0]), amount: Number(data.amount) }] : null);

        return this.createBulkPoPayment({
            supplier_id: supplierId,
            po_ids: poCodes,
            reference_code: refCode,
            amount: data.amount,
            note: data.note,
            date: data.date,
            vatCode: data.vatCode,
            vatUrl: data.vatUrl,
            attachments: data.attachments || [],
            partnerName: partnerName,
            allocations: allocations,
            cash_account_id: data.cash_account_id ?? data.account_id,
        });
    }

    async createBulkPoPayment(data: any) {
        // data: { po_ids: any[], reference_code?: string, amount: number, note: string, date: Date, vatCode, vatUrl, attachments?: string[], partnerName, supplier_id, allocations: any[], cash_account_id }
        const rawAccountId = data.cash_account_id ?? data.account_id;
        let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
        if (this.cashAccountsService) {
            resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                allowAutoDefault: false,
            });
        }

        // 1. Create Transaction
        const trans = this.transRepo.create({
            date: data.date ? new Date(data.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            type: 'EXPENSE',
            amount: Number(data.amount),
            reference_code: data.reference_code || `BULK-PO-${Date.now()}`,
            reference_type: 'PURCHASE',
            description: data.note || `Thanh toán công nợ NCC`,
            partner_name: data.partnerName,
            supplier_id: data.supplier_id,
            vat_invoice_code: data.vatCode,
            vat_invoice_url: data.vatUrl,
            attachments: data.attachments || null,
            allocations: data.allocations || null,
            ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
        });
        const savedTrans = await this.transRepo.save(trans);

        // 2. Cập nhật paid_amount cho từng PO
        if (data.allocations && Array.isArray(data.allocations)) {
            for (const alloc of data.allocations) {
                // alloc có thể chứa po_id hoặc po_code
                if (alloc.po_id) {
                    await this.purchasingService.updatePaymentById(alloc.po_id, Number(alloc.amount));
                } else if (alloc.poCode) {
                    await this.purchasingService.updatePayment(alloc.poCode, Number(alloc.amount));
                }
            }
        } else if (data.po_ids && Array.isArray(data.po_ids) && data.po_ids.length === 1) {
            const singleRef = data.po_ids[0];
            if (typeof singleRef === 'number' || /^\d+$/.test(singleRef)) {
                await this.purchasingService.updatePaymentById(Number(singleRef), Number(data.amount));
            } else {
                await this.purchasingService.updatePayment(String(singleRef), Number(data.amount));
            }
        }

        return savedTrans;
    }
    // ------------------------------------------

    private async assertTransactionWritable(
        trans: Transaction,
        changes?: Partial<Transaction>,
        manager?: EntityManager,
        approving = false,
    ) {
        const metadataOnly = changes && Object.keys(changes).every(
            key => key === 'description' || key === 'attachments' || key === 'accounting_note',
        );
        const codes = new Set<string>();
        const poIds = new Set<number>();
        for (const snapshot of changes ? [trans, { ...trans, ...changes }] : [trans]) {
            for (const code of this.referenceCodes(snapshot)) codes.add(code);
            for (const allocation of Array.isArray(snapshot.allocations) ? snapshot.allocations : []) {
                if (!allocation) continue;
                if (allocation.po_id) poIds.add(Number(allocation.po_id));
            }
        }

        const salesOrders: SalesOrder[] = [];
        const orderRepo = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        for (const code of [...codes].sort()) {
            const order = await orderRepo.findOne({
                where: { order_code: code }, select: ['status'],
                ...(manager && { lock: { mode: 'pessimistic_write' as const } }),
            });
            if (order) salesOrders.push(order);
        }
        const purchaseOrders = await Promise.all([
            ...Array.from(codes, code => this.purchasingService.getPOByCode(code)),
            ...Array.from(poIds, id => this.purchasingService.getPOById(id)),
        ]);
        if ([...salesOrders, ...purchaseOrders].some(parent => parent?.status === 'CANCELLED')) {
            throw new BadRequestException('Không thể thay đổi giao dịch của chứng từ đã hủy');
        }
        const salesReceipt = trans.type === 'INCOME' && (trans.reference_type === 'SALES' || salesOrders.length > 0);
        const approvingSalesDraft = approving && salesReceipt && trans.status === 'DRAFT';
        if (!metadataOnly && (purchaseOrders.some(parent => parent?.status === 'COMPLETED')
            || (!approvingSalesDraft && salesOrders.some(order => order.status === SalesOrderStatus.COMPLETED)))) {
            throw new BadRequestException('Chứng từ đã hoàn thành — lập bút toán điều chỉnh');
        }
        if (trans.is_accounting && !metadataOnly) {
            throw new BadRequestException('Giao dịch đã hạch toán — lập bút toán điều chỉnh');
        }
        if (salesReceipt && trans.status === 'COMPLETED') {
            throw new BadRequestException('Phiếu thu đã duyệt — lập bút toán điều chỉnh');
        }
        return metadataOnly;
    }

    async deleteTransaction(id: number) {
        return this.transRepo.manager.transaction(manager => this.removeTransaction(id, manager));
    }

    private async removeTransaction(id: number, manager: EntityManager) {
        const transactions = manager.getRepository(Transaction);
        const trans = await transactions.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (trans) {
            await this.assertTransactionWritable(trans, undefined, manager);
            // Rollback PO paid_amount
            if (trans.type === 'EXPENSE' && trans.allocations && Array.isArray(trans.allocations)) {
                for (const alloc of trans.allocations) {
                    if (alloc.po_id) {
                        await this.purchasingService.updatePaymentById(alloc.po_id, -Number(alloc.amount));
                    } else if (alloc.poCode) {
                        await this.purchasingService.updatePayment(alloc.poCode, -Number(alloc.amount));
                    }
                }
            }
            
            // Delete
            await transactions.delete(id);

            // Rollback SO payment_status nếu là Thu của SO
            if (trans.type === 'INCOME') {
                await this.syncReceiptOrders(trans, manager);
            }
        }
        return { deleted: true };
    }

    // --- Helper Đồng bộ Payment Status cho SO ---
    async syncSOPaymentStatus(orderCode: string, manager?: EntityManager) {
        const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        const transactions = manager?.getRepository(Transaction) ?? this.transRepo;
        const order = await orders.findOne({ where: { order_code: orderCode } });
        if (!order) return;

        const payments = await transactions.find({
            where: [
                { reference_code: orderCode, type: 'INCOME', status: 'COMPLETED' },
                {
                    allocations: Raw(column => `${column} @> CAST(:allocation AS jsonb)`, {
                        allocation: JSON.stringify([{ refCode: orderCode }]),
                    }),
                    type: 'INCOME', status: 'COMPLETED',
                },
            ],
        });
        const paid_amount = payments.reduce((sum, payment) => {
            const splits = Array.isArray(payment.allocations) ? payment.allocations.filter(split => split?.refCode === orderCode) : [];
            const amount = splits.length
                ? splits.reduce((total, split) => total + Number(split.amount || 0), 0)
                : payment.reference_code === orderCode ? Number(payment.amount || 0) : 0;
            return sum + amount;
        }, 0);
        
        let payment_status = PaymentStatus.UNPAID;
        if (paid_amount >= Number(order.total_amount) && Number(order.total_amount) > 0) {
            payment_status = PaymentStatus.PAID;
        } else if (paid_amount > 0) {
            payment_status = PaymentStatus.PARTIAL_PAID;
        }

        if (order.payment_status !== payment_status) {
            order.payment_status = payment_status;
            await orders.save(order);
        }
    }

    async updateTransaction(id: number, data: any) {
        return this.transRepo.manager.transaction(manager => this.updateTransactionFields(id, data, manager));
    }

    private async updateTransactionFields(id: number, data: any, manager: EntityManager) {
        const transactions = manager.getRepository(Transaction);
        const trans = await transactions.findOne({
            where: { id }, lock: { mode: 'pessimistic_write' },
        });
        if (!trans) return trans;
        // The generic update endpoint still uses the edit rules, even when it posts a draft payment.
        const metadataOnly = await this.assertTransactionWritable(trans, data, manager);

        const nextReferenceType = data.reference_type !== undefined ? data.reference_type : trans.reference_type;
        const isCashFlow = isCashFlowReferenceType(nextReferenceType);
        const rawAccountId = data.cash_account_id !== undefined ? data.cash_account_id : data.account_id;
        const updatePayload: any = { ...data };
        delete updatePayload.account_id;
        if (!isCashFlow) {
            updatePayload.cash_account_id = null;
        } else if (rawAccountId !== undefined && this.cashAccountsService) {
            updatePayload.cash_account_id = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                allowAutoDefault: false,
                manager,
            });
        }

        await transactions.update(id, updatePayload);
        const updated = await transactions.findOne({ where: { id }, relations: ['cash_account'] });
        // Sync SO Payment Status if status was updated
        if (!metadataOnly && updated?.type === 'INCOME') {
            await this.syncReceiptOrders(updated, manager);
        }
        return this.sanitizeTransaction(updated);
    }

    async getFinancialReport(month?: string, year?: string) {
        let where: any = { is_accounting: true };

        if (month) {
            const [y, m] = month.split('-');
            const start = new Date(Number(y), Number(m) - 1, 1);
            const end = new Date(Number(y), Number(m), 0);
            where.date = Between(start.toISOString().split('T')[0], end.toISOString().split('T')[0]);
        } else if (year) {
            const start = new Date(Number(year), 0, 1);
            const end = new Date(Number(year), 11, 31);
            where.date = Between(start.toISOString().split('T')[0], end.toISOString().split('T')[0]);
        }

        const transactions = await this.transRepo.find({ where, order: { date: 'ASC' } });

        const income = transactions.filter(t => t.type === 'INCOME').reduce((s, t) => s + Number(t.amount), 0);
        const expense = transactions.filter(t => t.type === 'EXPENSE').reduce((s, t) => s + Number(t.amount), 0);

        return {
            transactions,
            summary: { income, expense, profit: income - expense }
        };
    }

    async getSummary() {
        const all = await this.transRepo.find();
        const income = all.filter(t => t.type === 'INCOME').reduce((s, t) => s + Number(t.amount), 0);
        const expense = all.filter(t => t.type === 'EXPENSE').reduce((s, t) => s + Number(t.amount), 0);
        return { income, expense, balance: income - expense };
    }

    // --- PHÂN TÍCH LỢI NHUẬN SO (NÂNG CẤP: trả thêm chi tiết transactions) ---
    async getSOProfitList(month?: string) {
        let whereCondition: any = { status: Not(In([SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED])) };
        if (month) {
            const [y, m] = month.split('-');
            const start = new Date(Number(y), Number(m) - 1, 1);
            const end = new Date(Number(y), Number(m), 0);
            whereCondition.order_date = Between(start.toISOString().split('T')[0], end.toISOString().split('T')[0]);
        }

        // Lấy danh sách SO (bỏ QUOTATION, CANCELLED) - load relation customer để fallback tên
        const sos = await this.orderRepo.find({
            where: whereCondition,
            relations: ['customer', 'items', 'items.product'],
            order: { order_date: 'DESC' }
        });

        // Lấy tất cả transaction kèm category
        const transactions = await this.transRepo.find({ relations: ['category'] });

        // Lấy Cost Breakdowns cho tất cả productIds
        const productIds = new Set<number>();
        sos.forEach(so => {
            so.items?.forEach((item: any) => {
                if (item.product?.id) productIds.add(item.product.id);
            });
        });
        const costBreakdowns = await this.productsService.getCostBreakdowns(Array.from(productIds));

        const results = sos.map(so => {
            let totalIncome = 0;
            let totalExpense = 0;
            const relatedTransactions: any[] = [];

            for (const t of transactions) {
                // Tính thu/chi cho SO này
                let allocatedAmount = 0;

                // 1. Kiểm tra allocations
                if (t.allocations && Array.isArray(t.allocations)) {
                    const alloc = t.allocations.find((a: any) => a.refCode === so.order_code);
                    if (alloc) {
                        allocatedAmount = Number(alloc.amount);
                    }
                } 
                // 2. Kiểm tra reference_code nếu chứa mã SO
                else if (t.reference_code && t.reference_code.includes(so.order_code)) {
                    const refs = t.reference_code.split(',').map(r => r.trim());
                    if (refs.includes(so.order_code)) {
                        allocatedAmount = Number(t.amount) / refs.length;
                    }
                }

                if (allocatedAmount > 0) {
                    if (t.type === 'INCOME') totalIncome += allocatedAmount;
                    if (t.type === 'EXPENSE') totalExpense += allocatedAmount;

                    // Phân loại expense group
                    const catName = (t.category?.name || '').toLowerCase();
                    let expenseGroup = 'OTHER';
                    if (catName.includes('npl') || catName.includes('nguyên') || catName.includes('vật liệu')) expenseGroup = 'NPL';
                    else if (catName.includes('gia công')) expenseGroup = 'ROUTING';
                    else if (catName.includes('vận chuyển') || catName.includes('logistic')) expenseGroup = 'LOGISTIC';

                    // Collect chi tiết transaction
                    relatedTransactions.push({
                        id: t.id,
                        date: t.date,
                        type: t.type,
                        amount: Number(t.amount),
                        allocated_amount: allocatedAmount,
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
                        expense_group: expenseGroup, // NPL, ROUTING, LOGISTIC, OTHER
                    });
                }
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

            const totalExpectedCost = expected_bom_cost + expected_routing_cost + expected_logistic_cost + expected_stock_cost;
            const expectedProfit = Number(so.total_amount) - totalExpectedCost;

            // Fix customer_name: fallback sang customer relation nếu customer_name null
            const customerName = so.customer_name || (so.customer ? so.customer.name : '') || '';

            const profit = totalIncome - totalExpense;

            return {
                id: so.id,
                order_code: so.order_code,
                customer_name: customerName,
                status: so.status,
                total_amount: Number(so.total_amount),
                real_income: totalIncome,
                real_expense: totalExpense,
                expected_bom_cost,
                expected_routing_cost,
                expected_logistic_cost,
                expected_stock_cost,
                expected_profit: expectedProfit,
                profit,
                // Margin = Lợi nhuận / Thực thu × 100 (đổi theo yêu cầu)
                margin: totalIncome > 0 ? (profit / totalIncome) * 100 : 0,
                // Chi tiết transactions phân loại Thu/Chi
                income_transactions: relatedTransactions.filter(t => t.type === 'INCOME'),
                expense_transactions: relatedTransactions.filter(t => t.type === 'EXPENSE'),
            };
        });

        return results;
    }
    // ------------------------------------

    // --- MỚI: HÀM MAPPING TRANSACTION CŨ VÀO SUPPLIER ---
    async mapOldTransactions() {
        // 1. Tìm các Transaction Purchase mà chưa có Supplier ID
        const transactions = await this.transRepo.find({
            where: [
                { reference_type: 'PURCHASE', supplier_id: null as any },
                { reference_type: 'BULK_PURCHASE', supplier_id: null as any },
                { type: 'EXPENSE', supplier_id: null as any } // Also check generic Expense if name matches
            ]
        });

        const updates = [];
        let allSuppliers = [];

        for (const t of transactions) {
            // Case 1: Ref Code is PO Code
            if (t.reference_code && t.reference_code.startsWith('PO-')) {
                const po = await this.purchasingService.getPOByCode(t.reference_code);
                if (po && po.supplier_id) {
                    t.supplier_id = po.supplier_id;
                    updates.push(this.transRepo.save(t));
                    continue; // Done
                }
            }

            // Case 2: Fuzzy match partner_name
            if (t.partner_name && !t.supplier_id) {
                if (allSuppliers.length === 0) {
                    allSuppliers = await this.suppliersService.findAll();
                }

                const normalize = (s: string) => s ? s.toLowerCase().trim() : '';
                const pName = normalize(t.partner_name);

                const match = allSuppliers.find(s => normalize(s.name) === pName || (s.legal_name && normalize(s.legal_name) === pName));

                if (match) {
                    t.supplier_id = match.id;
                    updates.push(this.transRepo.save(t));
                }
            }
        }

        await Promise.all(updates);
        return { total: transactions.length, mapped: updates.length };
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
    async createOrUpdateDeliveryShippingExpense(deliveryId: number, options?: { note?: string; isManual?: boolean; cash_account_id?: number; account_id?: number }) {
        const delivery = await this.deliveryRepo.findOne({
            where: { id: deliveryId },
            relations: ['sales_order', 'sales_order.customer']
        });
        if (!delivery) {
            return { success: false, message: `Không tìm thấy phiếu xuất kho #${deliveryId}` };
        }

        if (delivery.sales_order?.status === SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Đơn bán đã hủy, không thể lập phiếu chi cước.');
        }

        const shippingCost = Number(delivery.shipping_cost) || 0;
        if (shippingCost <= 0) {
            return { success: false, message: `Phiếu xuất kho ${delivery.code} chưa có chi phí vận chuyển (cước = 0đ)` };
        }

        const so = delivery.sales_order;
        const carrierName = delivery.shipping_carrier || delivery.shipping_provider || 'Đơn vị vận chuyển';
        const trackingCode = delivery.tracking_code || '';
        // Kiểm tra xem đã tồn tại Transaction cho PXK này chưa
        const trans = await this.transRepo.findOne({
            where: [
                { reference_code: delivery.code, type: 'EXPENSE' },
                { reference_code: `SHIPPING-${delivery.code}`, type: 'EXPENSE' }
            ]
        });

        if (trans && (trans.status !== 'DRAFT' || trans.is_accounting)) {
            throw new BadRequestException(`Phiếu chi #${trans.id} đã được xử lý (${trans.status}).`);
        }
        const shippingCat = await this.ensureShippingCategory();

        const deliveryDateStr = delivery.delivery_date 
            ? new Date(delivery.delivery_date).toISOString().split('T')[0]
            : new Date().toISOString().split('T')[0];

        const description = options?.note || `Cước vận chuyển ${carrierName} - PXK: ${delivery.code} (ĐH: ${so?.order_code || ''})${trackingCode ? ` - Mã VĐ: ${trackingCode}` : ''}`;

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
                nextAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, { allowAutoDefault: true, channel: 'AUTO' });
            } else if (!nextAccountId && this.cashAccountsService) {
                nextAccountId = await this.cashAccountsService.resolveAccountForWrite(undefined, { allowAutoDefault: true, channel: 'AUTO' });
            }
            const changes = {
                amount: shippingCost,
                partner_name: carrierName,
                description,
                allocations,
                category_id: trans.category_id || shippingCat.id,
                ...(nextAccountId !== undefined ? { cash_account_id: nextAccountId } : {}),
            };
            const result = await this.transRepo.update({ id: trans.id, status: 'DRAFT', is_accounting: false }, changes);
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
            });
        }

        // Tạo mới Phiếu chi với trạng thái mặc định: DRAFT (Nháp)
        const newTrans = this.transRepo.create({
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

        const saved = await this.transRepo.save(newTrans);
        return {
            success: true,
            message: `Đã lập Phiếu chi nháp #${saved.id} cho cước vận chuyển PXK ${delivery.code} (${shippingCost.toLocaleString()}đ)`,
            transaction: saved
        };
    }

    /**
     * Duyệt phiếu chi (Chuyển trạng thái từ DRAFT sang COMPLETED)
     */
    async approveTransaction(id: number, data: { paymentMethod?: string; date?: string; note?: string; accountingInvoiceCode?: string; cash_account_id?: number; account_id?: number }) {
        return this.transRepo.manager.transaction(async manager => {
            const repo = manager.getRepository(Transaction);
            const trans = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!trans) {
                return { success: false, message: `Không tìm thấy phiếu giao dịch #${id}` };
            }

            await this.assertTransactionWritable(trans, undefined, manager, true);
            if (trans.status !== 'DRAFT') throw new BadRequestException('Chỉ được duyệt phiếu giao dịch nháp');
            trans.status = 'COMPLETED';
            if (!isCashFlowTransaction(trans)) {
                trans.cash_account_id = null;
            } else {
                const rawAccountId = data.cash_account_id ?? data.account_id;
                if (rawAccountId !== undefined && this.cashAccountsService) {
                    trans.cash_account_id = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                        allowAutoDefault: false,
                        manager,
                    });
                }
            }
            if (data.date) {
                trans.date = new Date(data.date).toISOString().split('T')[0];
            }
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

            const saved = await repo.save(trans);
            if (saved.type === 'INCOME') {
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
    async createBatchDeliveryExpense(deliveryIds: number[], options?: { partnerName?: string; note?: string; date?: string; cash_account_id?: number; account_id?: number }) {
        if (!deliveryIds || deliveryIds.length === 0) {
            return { success: false, message: 'Vui lòng chọn ít nhất 1 vận đơn' };
        }

        const deliveries = await this.deliveryRepo.find({
            where: { id: In(deliveryIds) },
            relations: ['sales_order']
        });

        if (deliveries.length === 0) {
            return { success: false, message: 'Không tìm thấy thông tin các vận đơn đã chọn' };
        }

        if (deliveries.some(delivery => delivery.sales_order?.status === SalesOrderStatus.CANCELLED)) {
            throw new BadRequestException('Không thể lập phiếu chi cước cho đơn bán đã hủy.');
        }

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
        const transDate = options?.date ? new Date(options.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0];

        const rawAccountId = options?.cash_account_id ?? options?.account_id;
        let resolvedAccountId = rawAccountId != null ? Number(rawAccountId) : undefined;
        if (this.cashAccountsService) {
            resolvedAccountId = await this.cashAccountsService.resolveAccountForWrite(rawAccountId, {
                allowAutoDefault: true,
                channel: 'AUTO',
            });
        }

        const newTrans = this.transRepo.create({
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

        const saved = await this.transRepo.save(newTrans);
        return {
            success: true,
            message: `Đã tạo Phiếu chi nháp đối soát #${saved.id} cho ${deliveries.length} vận đơn (Tổng cước: ${totalAmount.toLocaleString()}đ)`,
            transaction: saved
        };
    }
}
