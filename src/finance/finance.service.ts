import { BadRequestException, Injectable, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In, Not, EntityManager } from 'typeorm';
import { Supplier } from '../suppliers/supplier.entity';
import { Transaction } from './transaction.entity';
import { TransactionCategory } from './transaction-category.entity';
import { PurchasingService } from '../purchasing/purchasing.service';
import { SuppliersService } from '../suppliers/suppliers.service';
import { SalesOrder, SalesOrderStatus, PaymentStatus } from '../sales/sales-order.entity';
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { ProductsService } from '../products/products.service';
import { SalesReturnService } from '../sales/sales-return.service';

type TransactionApproval = { paymentMethod?: string; date?: string; note?: string; accountingInvoiceCode?: string };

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
        @Optional() @Inject(forwardRef(() => SalesReturnService)) private salesReturnService?: SalesReturnService,
    ) { }

    // ... (Giữ nguyên các hàm Category) ...
    async getCategories() { return this.catRepo.find({ order: { type: 'ASC', name: 'ASC' } }); }
    async createCategory(data: any) { return this.catRepo.save(this.catRepo.create(data)); }
    async updateCategory(id: number, data: any) { await this.catRepo.update(id, data); return this.catRepo.findOne({ where: { id } }); }
    async deleteCategory(id: number) { return this.catRepo.delete(id); }

    async getAllTransactions(month?: string, type?: string, status?: string) {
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
        return this.transRepo.find({ where, relations: ['category'], order: { date: 'DESC', id: 'DESC' } });
    }

    // --- MỚI: LẤY LỊCH SỬ GIAO DỊCH THEO MÃ THAM CHIẾU (PO/SO) ---
    async getTransactionsByRef(refCode: string) {
        return this.transRepo.find({
            where: { reference_code: refCode },
            order: { date: 'DESC', created_at: 'DESC' }
        });
    }

    async getTransactionsByRefCodes(refCodes: string[], manager?: EntityManager) {
        if (!refCodes || refCodes.length === 0) return [];
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        return repo.find({
            where: { reference_code: In(refCodes) },
            order: { date: 'DESC', created_at: 'DESC' },
        });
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
            const order = applyCredit
                ? await this.purchasingService.lockPaymentOrder({ id: data.po_id! }, manager)
                : null;
            const suppliers = manager.getRepository(Supplier);
            const supplier = await suppliers.findOne({ where: { id: supplierId }, lock: { mode: 'pessimistic_write' } });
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
                if (!order || order.supplier_id !== supplierId || order.type === 'POOLED' ||
                    ['CANCELLED', 'DRAFT'].includes(order.status) || amount > creditBefore) {
                    throw new BadRequestException('PO hoặc số dư tín dụng không hợp lệ');
                }
                const balance = await this.purchasingService.getPurchaseReversalBalance(order.id, manager);
                const payable = Math.min(Number(order.total_amount || 0), balance.received_payable_amount ?? 0) -
                    Number(order.paid_amount || 0) - balance.returned_payable_amount;
                if (amount > Number(payable.toFixed(2))) throw new BadRequestException('Tín dụng vượt số tiền còn phải trả của PO');
                await this.purchasingService.updatePaymentById(order.id, amount, manager);
                supplier.credit_balance = Number((creditBefore - amount).toFixed(2));
            }
            supplier.debt = debtAfter;
            await suppliers.save(supplier);
            return this.createTransaction({
                date: new Date().toISOString().slice(0, 10),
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

    async createTransaction(data: any, manager?: EntityManager) {
        if (!manager && ['SUPPLIER_DEBT_ADJUSTMENT', 'SUPPLIER_CREDIT_APPLIED'].includes(data?.reference_type)) {
            throw new BadRequestException('Hãy sử dụng chức năng điều chỉnh hoặc phân bổ tín dụng NCC');
        }
        if (!manager && this.transRepo.manager && (data?.reference_type === 'SALES' || this.isPurchasePayment(data))) {
            return this.transRepo.manager.transaction(async tx => {
                const repo = tx.getRepository(Transaction);
                const transaction = repo.create(data as Partial<Transaction>);
                await this.assertTransactionWritable(transaction, undefined, { isApproval: true, manager: tx });
                const saved = await repo.save(transaction);
                await this.applyPurchasePaymentChange(tx, null, saved);
                if (saved.reference_type === 'SALES' && saved.reference_code) {
                    await this.syncSOPaymentStatus(saved.reference_code, tx);
                }
                return saved;
            });
        }
        const repo = manager ? manager.getRepository(Transaction) : this.transRepo;
        return repo.save(repo.create(data as Partial<Transaction>));
    }

    // Payment Sales (Thu tiền)
    async createPayment(data: any) {
        const post = async (manager?: EntityManager) => {
            const repo = manager?.getRepository(Transaction) || this.transRepo;
            if (manager && data.refCode) await this.lockSalesPaymentOrder(data.refCode, manager);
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
            });
            const savedTrans = await repo.save(trans);
        
            // Sync SO Payment Status
            if (data.refCode) {
                await this.syncSOPaymentStatus(data.refCode, manager);
            }

            return savedTrans;
        };
        return this.transRepo.manager ? this.transRepo.manager.transaction(post) : post();
    }

    private async lockSalesPaymentOrder(orderCode: string, manager: EntityManager) {
        const order = await manager.getRepository(SalesOrder).findOne({
            where: { order_code: orderCode },
            lock: { mode: 'pessimistic_write' },
        });
        if (order?.status === SalesOrderStatus.CANCELLED) throw new BadRequestException('Đơn bán đã hủy');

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
        });
    }

    async createBulkPoPayment(data: any) {
        // data: { po_ids: any[], reference_code?: string, amount: number, note: string, date: Date, vatCode, vatUrl, attachments?: string[], partnerName, supplier_id, allocations: any[] }
        let resolvedSupplierId = data.supplier_id || null;
        let resolvedPartnerName = data.partnerName || null;
        if (!resolvedSupplierId && this.purchasingService) {
            const firstAlloc = Array.isArray(data.allocations) ? data.allocations[0] : null;
            const firstPoRef = Array.isArray(data.po_ids) ? data.po_ids[0] : null;
            let matchedPo: any = null;
            if (firstAlloc?.po_id && typeof this.purchasingService.getPOById === 'function') {
                matchedPo = await this.purchasingService.getPOById(Number(firstAlloc.po_id));
            } else if (firstAlloc?.poCode && typeof this.purchasingService.getPOByCode === 'function') {
                matchedPo = await this.purchasingService.getPOByCode(String(firstAlloc.poCode));
            } else if (firstPoRef !== undefined && firstPoRef !== null) {
                if ((typeof firstPoRef === 'number' || /^\d+$/.test(String(firstPoRef))) && typeof this.purchasingService.getPOById === 'function') {
                    matchedPo = await this.purchasingService.getPOById(Number(firstPoRef));
                } else if (typeof this.purchasingService.getPOByCode === 'function') {
                    matchedPo = await this.purchasingService.getPOByCode(String(firstPoRef));
                }
            }
            if (matchedPo) {
                resolvedSupplierId = matchedPo.supplier_id || matchedPo.supplier?.id || null;
                if (!resolvedPartnerName && matchedPo.supplier?.name) {
                    resolvedPartnerName = matchedPo.supplier.name;
                }
            }
        }

        const singleRef = data.po_ids?.length === 1 ? data.po_ids[0] : null;
        const allocations = data.allocations ?? (singleRef == null ? null : [{
            ...(/^\d+$/.test(String(singleRef)) ? { po_id: Number(singleRef) } : { poCode: String(singleRef) }),
            amount: Number(data.amount),
        }]);

        // 1. Create Transaction
        const trans = this.transRepo.create({
            date: data.date ? new Date(data.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            type: 'EXPENSE',
            status: data.status || 'COMPLETED',
            amount: Number(data.amount),
            reference_code: data.reference_code || `BULK-PO-${Date.now()}`,
            reference_type: 'PURCHASE',
            description: data.note || `Thanh toán công nợ NCC`,
            partner_name: resolvedPartnerName,
            supplier_id: resolvedSupplierId,
            vat_invoice_code: data.vatCode,
            vat_invoice_url: data.vatUrl,
            attachments: data.attachments || null,
            allocations,
        });
        return this.transRepo.manager.transaction(async manager => {
            await this.assertTransactionWritable(trans, undefined, { isApproval: true, manager });
            const saved = await manager.getRepository(Transaction).save(trans);
            await this.applyPurchasePaymentChange(manager, null, saved);
            return saved;
        });
    }

    private isPurchasePayment(trans: Transaction | null) {
        return trans?.type === 'EXPENSE' && ['PURCHASE', 'BULK_PURCHASE'].includes(trans.reference_type);
    }

    private async applyPurchasePaymentChange(
        manager: EntityManager,
        previous: Transaction | null,
        next: Transaction | null,
    ) {
        const poDeltas = new Map<string, number>();
        const supplierDeltas = new Map<number, number>();
        for (const [trans, sign] of [[previous, -1], [next, 1]] as const) {
            if (!trans || !this.isPurchasePayment(trans) || trans.status !== 'COMPLETED') continue;
            const allocations = Array.isArray(trans.allocations) && trans.allocations.length
                ? trans.allocations
                : [{ poCode: trans.reference_code, amount: trans.amount }];
            for (const allocation of allocations) {
                const key = allocation.po_id ? '#' + allocation.po_id : allocation.poCode;
                if (key) poDeltas.set(key, (poDeltas.get(key) ?? 0) + sign * Number(allocation.amount));
            }
            if (trans.supplier_id) {
                supplierDeltas.set(trans.supplier_id, (supplierDeltas.get(trans.supplier_id) ?? 0) - sign * Number(trans.amount));
            }
        }
        for (const [key, delta] of [...poDeltas].sort(([a], [b]) => a.localeCompare(b))) {
            if (!delta) continue;
            if (key.startsWith('#')) {
                await this.purchasingService.updatePaymentById(Number(key.slice(1)), delta, manager);
            } else {
                await this.purchasingService.updatePayment(key, delta, manager);
            }
        }
        for (const [supplierId, delta] of [...supplierDeltas].sort(([a], [b]) => a - b)) {
            if (delta) await this.suppliersService.adjustDebt(supplierId, delta, manager);
        }
    }

    private async assertTransactionWritable(
        trans: Transaction,
        changes?: Partial<Transaction>,
        options?: { isApproval?: boolean; manager?: EntityManager },
    ) {
        if ([trans.reference_type, changes?.reference_type].some(type =>
            type === 'SUPPLIER_DEBT_ADJUSTMENT' || type === 'SUPPLIER_CREDIT_APPLIED')) {
            throw new BadRequestException('Bút toán NCC đã ghi sổ là bất biến');
        }
        const metadataOnly = changes && Object.keys(changes).every(
            key => key === 'description' || key === 'attachments' || key === 'accounting_note',
        );
        const codes = new Set<string>();
        const poIds = new Set<number>();
        for (const snapshot of changes ? [trans, { ...trans, ...changes }] : [trans]) {
            const references = [snapshot.reference_code];
            for (const allocation of Array.isArray(snapshot.allocations) ? snapshot.allocations : []) {
                if (!allocation) continue;
                references.push(allocation.refCode, allocation.poCode);
                if (allocation.po_id) poIds.add(Number(allocation.po_id));
            }
            for (const reference of references) {
                for (const code of String(reference ?? '').split(',').map(value => value.trim()).filter(Boolean)) {
                    codes.add(code);
                }
            }
        }

        const manager = options?.manager;
        if (manager) {
            const next = changes ? { ...trans, ...changes } : trans;
            if (trans.reference_type === 'SALES' || next.reference_type === 'SALES') {
                for (const code of [...codes].sort()) await this.lockSalesPaymentOrder(code, manager);
            }
            if (typeof this.purchasingService.lockPaymentOrder === 'function' &&
                (this.isPurchasePayment(trans) || this.isPurchasePayment(next) ||
                    trans.reference_type === 'PURCHASE_RETURN_REFUND')) {
                const poReferences = [
                    ...[...poIds].sort((a, b) => a - b).map(id => ({ id })),
                    ...[...codes].sort().map(po_code => ({ po_code })),
                ];
                for (const reference of poReferences) {
                    const order = await this.purchasingService.lockPaymentOrder(reference, manager);
                    if (order?.status === 'CANCELLED' || order?.parent_po?.status === 'CANCELLED') {
                        throw new BadRequestException('PO đã hủy');
                    }
                }
            }
        }
        const parents = await Promise.all([
            ...Array.from(codes, code => this.orderRepo.findOne({ where: { order_code: code }, select: ['status'] })),
            ...Array.from(codes, code => this.purchasingService.getPOByCode(code)),
            ...Array.from(poIds, id => this.purchasingService.getPOById(id)),
        ]);
        if (parents.some(parent => parent?.status === 'CANCELLED')) {
            throw new BadRequestException('Không thể thay đổi giao dịch của chứng từ đã hủy');
        }
        const isApprovingDraftPurchaseRefund =
            Boolean(options?.isApproval) &&
            trans.reference_type === 'PURCHASE_RETURN_REFUND' &&
            trans.status === 'DRAFT';
        const isPostingPurchasePayment = options?.isApproval && this.isPurchasePayment(trans);
        if (!metadataOnly && !isApprovingDraftPurchaseRefund && !isPostingPurchasePayment && parents.some(parent => parent?.status === 'COMPLETED')) {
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
        return metadataOnly;
    }

    async deleteTransaction(id: number) {
        const trans = await this.transRepo.findOne({ where: { id } });
        if (this.isPurchasePayment(trans) || (trans?.reference_type === 'SALES' && this.transRepo.manager)) {
            return this.transRepo.manager.transaction(async manager => {
                const repo = manager.getRepository(Transaction);
                const locked = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (locked) {
                    await this.assertTransactionWritable(locked, undefined, { manager });
                    await this.applyPurchasePaymentChange(manager, locked, null);
                    await repo.delete(id);
                    if (locked.reference_type === 'SALES' && locked.reference_code) {
                        await this.syncSOPaymentStatus(locked.reference_code, manager);
                    }
                }
                return { deleted: true };
            });
        }
        if (trans) {
            await this.assertTransactionWritable(trans);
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
            await this.transRepo.delete(id);

            // Rollback SO payment_status nếu là Thu của SO
            if (trans.type === 'INCOME' && trans.reference_code) {
                await this.syncSOPaymentStatus(trans.reference_code);
            }
        }
        return { deleted: true };
    }

    // --- Helper Đồng bộ Payment Status cho SO ---
    async syncSOPaymentStatus(orderCode: string, manager?: EntityManager) {
        const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        const transRepo = manager ? manager.getRepository(Transaction) : this.transRepo;
        const order = await orderRepo.findOne({ where: { order_code: orderCode } });
        if (!order) return;

        const allTxs = await transRepo.find({
            where: { reference_code: orderCode, status: 'COMPLETED' }
        });
        const grossPaid = allTxs
            .filter(p => p.type === 'INCOME' && p.reference_type !== 'SALES_RETURN_COGS_REVERSAL')
            .reduce((sum, p) => sum + Number(p.amount || 0), 0);
        const directRefunds = allTxs
            .filter(p => p.type === 'EXPENSE' && (p.reference_type === 'SALES_RETURN_REFUND' || p.reference_type === 'SALES_REFUND'))
            .reduce((sum, p) => sum + Number(p.amount || 0), 0);

        let returnedAmount = 0;
        let creditedAmount = 0;
        let settledRefundAmount = 0;
        if (this.salesReturnService && typeof this.salesReturnService.getOrderReturnFinancialSummary === 'function') {
            const summary = await this.salesReturnService.getOrderReturnFinancialSummary(order.id, manager);
            returnedAmount = Number(summary.returned_amount || 0);
            creditedAmount = Number(summary.credited_amount || 0);
            settledRefundAmount = Number(summary.refunded_amount || 0);
        }

        const totalRefundedOrCredited = Math.max(directRefunds, settledRefundAmount) + creditedAmount;
        const netPaid = Math.max(0, grossPaid - totalRefundedOrCredited);
        const netOrderTotal = Math.max(0, Number(order.total_amount || 0) - returnedAmount);

        let payment_status = PaymentStatus.UNPAID;
        if (netOrderTotal > 0) {
            if (netPaid >= netOrderTotal) {
                payment_status = PaymentStatus.PAID;
            } else if (netPaid > 0) {
                payment_status = PaymentStatus.PARTIAL_PAID;
            }
        } else if (grossPaid > 0) {
            payment_status = PaymentStatus.PAID;
        }

        if (order.payment_status !== payment_status) {
            order.payment_status = payment_status;
            await orderRepo.save(order);
        }
    }

    async updateTransaction(id: number, data: any) {
        const trans = await this.transRepo.findOne({ where: { id } });
        if (!trans) return trans;
        if (this.isPurchasePayment(trans) || this.isPurchasePayment({ ...trans, ...data }) ||
            (this.transRepo.manager && [trans.reference_type, data?.reference_type].includes('SALES'))) {
            return this.transRepo.manager.transaction(async manager => {
                const repo = manager.getRepository(Transaction);
                const locked = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!locked) return locked;
                const metadataOnly = await this.assertTransactionWritable(locked, data, { manager });
                const next = { ...locked, ...data } as Transaction;
                if (!metadataOnly) {
                    if (data.amount !== undefined && data.allocations === undefined && locked.allocations?.length === 1) {
                        next.allocations = [{ ...locked.allocations[0], amount: Number(next.amount) }];
                        data = { ...data, allocations: next.allocations };
                    }
                    await this.applyPurchasePaymentChange(manager, locked, next);
                }
                await repo.update(id, data);
                if (!metadataOnly) {
                    const salesCodes = new Set([locked, next]
                        .filter(entry => entry.reference_type === 'SALES' && entry.reference_code)
                        .map(entry => entry.reference_code));
                    for (const code of salesCodes) await this.syncSOPaymentStatus(code, manager);
                }
                return repo.findOne({ where: { id } });
            });
        }
        const metadataOnly = await this.assertTransactionWritable(trans, data);
        await this.transRepo.update(id, data);
        const updated = await this.transRepo.findOne({ where: { id } });
        // Sync SO Payment Status if status was updated
        if (!metadataOnly && updated && updated.type === 'INCOME' && updated.reference_code && updated.reference_type === 'SALES') {
            await this.syncSOPaymentStatus(updated.reference_code);
        }
        return updated;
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
        const all = (await this.transRepo.find()).filter(tx =>
            !['SUPPLIER_DEBT_ADJUSTMENT', 'SUPPLIER_CREDIT_APPLIED'].includes(tx.reference_type));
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
        const returnFinancialMap =
            this.salesReturnService && typeof this.salesReturnService.getOrderReturnFinancialSummaryMap === 'function'
                ? await this.salesReturnService.getOrderReturnFinancialSummaryMap(sos.map(s => s.id))
                : new Map();

        const results = sos.map(so => {
            let grossIncome = 0;
            let grossExpense = 0;
            let reversedCogsFromTx = 0;
            let reversedNplFromTx = 0;
            let refundedFromTx = 0;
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
                    const isCogsReversal = t.reference_type === 'SALES_RETURN_COGS_REVERSAL';
                    const isGoodsReturnNpl = t.reference_type === 'GOODS_RETURN_NPL';
                    const isReturnRefund = t.reference_type === 'SALES_RETURN_REFUND' || t.reference_type === 'SALES_REFUND';

                    if (isCogsReversal) {
                        reversedCogsFromTx += allocatedAmount;
                    } else if (isGoodsReturnNpl) {
                        reversedNplFromTx += allocatedAmount;
                    } else if (isReturnRefund) {
                        refundedFromTx += allocatedAmount;
                    } else if (t.type === 'INCOME') {
                        grossIncome += allocatedAmount;
                    } else if (t.type === 'EXPENSE') {
                        grossExpense += allocatedAmount;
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
                    relatedTransactions.push({
                        id: t.id,
                        date: t.date,
                        type: (isCogsReversal || isGoodsReturnNpl) ? 'EXPENSE' : isReturnRefund ? 'INCOME' : t.type,
                        amount: Number(t.amount),
                        allocated_amount: (isCogsReversal || isGoodsReturnNpl || isReturnRefund) ? -allocatedAmount : allocatedAmount,
                        description: t.description || '',
                        partner_name: t.partner_name || '',
                        reference_code: t.reference_code || '',
                        reference_type: t.reference_type || '',
                        category_name: t.category?.name || '',
                        category_color: t.category?.color || '',
                        vat_invoice_code: t.vat_invoice_code || '',
                        vat_invoice_url: t.vat_invoice_url || '',
                        is_accounting: t.is_accounting || false,
                        accounting_note: t.accounting_note || '',
                        created_at: t.created_at,
                        expense_group: expenseGroup, // NPL, ROUTING, LOGISTIC, COGS_REVERSAL, OTHER
                        is_reversal: isCogsReversal || isGoodsReturnNpl,
                        is_refund: isReturnRefund,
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

            const retSummary = returnFinancialMap.get(so.id);
            const returnedAmount = Number(retSummary?.returned_amount || 0);
            const creditedAmount = Number(retSummary?.credited_amount || 0);
            const reversedCogs = Math.max(reversedCogsFromTx, Number(retSummary?.reversed_cogs || 0));

            const totalIncome = Math.max(0, grossIncome - refundedFromTx - creditedAmount);
            const totalExpense = Math.max(0, grossExpense - reversedCogsFromTx - reversedNplFromTx);
            const netOrderAmount = Math.max(0, Number(so.total_amount) - returnedAmount);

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
                refunded_amount: refundedFromTx,
                credited_amount: creditedAmount,
                reversed_cogs: reversedCogs,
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
    async createOrUpdateDeliveryShippingExpense(deliveryId: number, options?: { note?: string; isManual?: boolean }) {
        const delivery = await this.deliveryRepo.findOne({
            where: { id: deliveryId },
            relations: ['sales_order', 'sales_order.customer']
        });
        if (!delivery) {
            return { success: false, message: `Không tìm thấy phiếu xuất kho #${deliveryId}` };
        }

        const shippingCost = Number(delivery.shipping_cost) || 0;
        if (shippingCost <= 0) {
            return { success: false, message: `Phiếu xuất kho ${delivery.code} chưa có chi phí vận chuyển (cước = 0đ)` };
        }

        const so = delivery.sales_order;
        const carrierName = delivery.shipping_carrier || delivery.shipping_provider || 'Đơn vị vận chuyển';
        const trackingCode = delivery.tracking_code || '';
        const shippingCat = await this.ensureShippingCategory();

        // Kiểm tra xem đã tồn tại Transaction cho PXK này chưa
        let trans = await this.transRepo.findOne({
            where: [
                { reference_code: delivery.code, type: 'EXPENSE' },
                { reference_code: `SHIPPING-${delivery.code}`, type: 'EXPENSE' }
            ]
        });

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
            // Nếu đã tồn tại và đang ở trạng thái DRAFT: Cho phép cập nhật lại số tiền cước mới nhất
            if (trans.status === 'DRAFT') {
                trans.amount = shippingCost;
                trans.partner_name = carrierName;
                trans.description = description;
                trans.allocations = allocations;
                if (!trans.category_id) trans.category_id = shippingCat.id;
                await this.transRepo.save(trans);
                return {
                    success: true,
                    message: `Đã cập nhật Phiếu chi nháp #${trans.id} theo cước mới (${shippingCost.toLocaleString()}đ)`,
                    transaction: trans
                };
            } else {
                return {
                    success: true,
                    message: `Phiếu chi #${trans.id} cho PXK này đã được xử lý (${trans.status})`,
                    transaction: trans
                };
            }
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
            is_accounting: false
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
    async approveTransaction(id: number, data: TransactionApproval) {
        const trans = await this.transRepo.findOne({ where: { id }, relations: ['category'] });
        if (trans?.reference_type === 'PURCHASE_RETURN_REFUND' || this.isPurchasePayment(trans) ||
            (trans?.reference_type === 'SALES' && this.transRepo.manager)) {
            return this.transRepo.manager.transaction(async manager => {
                const repo = manager.getRepository(Transaction);
                const locked = await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (locked?.status === 'COMPLETED') {
                    return { success: true, message: `Phiếu #${id} đã hoàn tất`, transaction: locked };
                }
                return this.completeTransaction(id, data, locked, repo, manager);
            });
        }
        return this.completeTransaction(id, data, trans, this.transRepo);
    }

    private async completeTransaction(
        id: number,
        data: TransactionApproval,
        trans: Transaction | null,
        repo: Repository<Transaction>,
        manager?: EntityManager,
    ) {
        if (!trans) {
            return { success: false, message: `Không tìm thấy phiếu giao dịch #${id}` };
        }

        const prevStatus = trans.status;
        await this.assertTransactionWritable(trans, { status: 'COMPLETED' }, { isApproval: true, manager });
        trans.status = 'COMPLETED';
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
        if (manager && prevStatus === 'DRAFT') {
            await this.applyPurchasePaymentChange(manager, null, saved);
            if (saved.reference_type === 'SALES' && saved.reference_code) await this.syncSOPaymentStatus(saved.reference_code, manager);
        }

        if (
            prevStatus === 'DRAFT' &&
            saved.reference_type === 'PURCHASE_RETURN_REFUND' &&
            saved.status === 'COMPLETED' &&
            this.purchasingService
        ) {
            if (Array.isArray(saved.allocations) && saved.allocations.length > 0) {
                for (const alloc of saved.allocations) {
                    const refundAmt = Number(alloc?.amount || 0);
                    if (refundAmt <= 0) continue;
                    if (alloc.po_id && typeof this.purchasingService.updatePaymentById === 'function') {
                        await this.purchasingService.updatePaymentById(Number(alloc.po_id), -refundAmt, manager);
                    } else if (alloc.poCode && typeof this.purchasingService.updatePayment === 'function') {
                        await this.purchasingService.updatePayment(String(alloc.poCode), -refundAmt, manager);
                    }
                }
            } else if (saved.reference_code && typeof this.purchasingService.updatePayment === 'function') {
                await this.purchasingService.updatePayment(String(saved.reference_code), -Number(saved.amount || 0), manager);
            }
        }

        return {
            success: true,
            message: `Đã duyệt thành công Phiếu ${saved.type === 'INCOME' ? 'thu' : 'chi'} #${saved.id} (Trạng thái: Hoàn tất)`,
            transaction: saved
        };
    }

    /**
     * Gom nhiều vận đơn để lập 1 Phiếu chi đối soát cước theo lô
     */
    async createBatchDeliveryExpense(deliveryIds: number[], options?: { partnerName?: string; note?: string; date?: string }) {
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
            is_accounting: false
        });

        const saved = await this.transRepo.save(newTrans);
        return {
            success: true,
            message: `Đã tạo Phiếu chi nháp đối soát #${saved.id} cho ${deliveries.length} vận đơn (Tổng cước: ${totalAmount.toLocaleString()}đ)`,
            transaction: saved
        };
    }
}
