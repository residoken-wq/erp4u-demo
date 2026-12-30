import { Injectable, BadRequestException, ConflictException, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { todayVN } from '../common/business-date';
import { matchesOwner, OwnerPredicate, SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, In, Like } from 'typeorm';
import { Customer, CustomerType } from './customer.entity';
import { CustomerContact } from './customer-contact.entity';
import { CustomerComment } from './customer-comment.entity';
import { CustomerCredit, CreditTransactionType } from './customer-credit.entity';

import { Transaction } from '../finance/transaction.entity';
import { SalesComment } from '../sales/sales-comment.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { ProductionFulfillmentOrder } from '../planning/pfo.entity';
import { PortalSession } from '../public/entities/portal-session.entity';
import { sanitizeHtmlContent } from '../common/security/html-sanitizer';
import { SystemService } from '../system/system.service';
import { loadOrderReceivables, resolveOrderReturnSummaryLoader, resolveSalesReturnService } from '../finance/order-receivable';
import { loadCustomerOpeningOutstanding } from './customer-opening-balance.util';
import { pickCustomerContacts, pickCustomerProfileFields } from './customer-profile.dto';
import { customerPhoneHash, normalizeCustomerPhone } from './customer-phone-hash';
import { findCustomerIdsByEmail, revokePortalAuth } from './customer-email-lookup';
import * as crypto from 'crypto';
import {
    CatalogActor,
    removeCatalogRecord,
    setCatalogActive,
} from '../common/utils/catalog-delete.util';

export { normalizeCustomerPhone } from './customer-phone-hash';

export function normalizeCustomerEmail(email?: string | null): string | null {
    if (!email) return null;
    const cleaned = String(email).trim().toLowerCase();
    return cleaned || null;
}

function collectCustomerEmails(
    email?: string | null,
    contactList?: Array<{ email?: string | null }> | null,
): Set<string> {
    const emails = new Set<string>();
    const primary = normalizeCustomerEmail(email);
    if (primary) emails.add(primary);
    if (Array.isArray(contactList)) {
        for (const contact of contactList) {
            const contactEmail = normalizeCustomerEmail(contact?.email);
            if (contactEmail) emails.add(contactEmail);
        }
    }
    return emails;
}

type CustomerListFilter = { type?: CustomerType; limit?: number; compact?: boolean; includeInactive?: boolean; lite?: boolean };

// Share the allowlists between SQL and the response (including compact + lite).
const liteCustomerFields = [
    'id', 'code', 'name', 'type', 'phone', 'email', 'address', 'delivery_addresses',
    'legal_name', 'legal_address', 'legal_representative', 'tax_code', 'einvoice_email',
    'lead_status', 'lead_source', 'potential_value', 'assigned_to_id', 'history',
    'created_at', 'updated_at', 'is_active',
] as const satisfies readonly (keyof Customer)[];
const liteContactFields = ['id', 'full_name', 'phone', 'job_title'] as const satisfies readonly (keyof CustomerContact)[];
const liteOwnerFields = ['id', 'full_name', 'username'] as const satisfies readonly (keyof Customer['assigned_to'])[];
const liteSelect = [
    ...liteCustomerFields.map(field => 'customer.' + field),
    ...liteContactFields.map(field => 'contact.' + field),
    ...liteOwnerFields.map(field => 'owner.' + field),
];

function pickFields<T, K extends keyof T>(row: T, fields: readonly K[]): Pick<T, K> {
    const result = {} as Pick<T, K>;
    for (const field of fields) result[field] = row[field];
    return result;
}

@Injectable()
export class CustomersService {
    constructor(
        @InjectRepository(Customer)
        private customerRepo: Repository<Customer>,
        @InjectRepository(CustomerContact)
        private contactRepo: Repository<CustomerContact>,
        @InjectRepository(CustomerComment)
        private commentRepo: Repository<CustomerComment>,
        @InjectRepository(CustomerCredit)
        private creditRepo: Repository<CustomerCredit>,
        @InjectRepository(Transaction)
        private transRepo: Repository<Transaction>,
        @InjectRepository(PortalSession)
        private sessionRepo: Repository<PortalSession>,
        @Optional()
        private systemService?: SystemService,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
        // Lấy SalesReturnService lười qua ModuleRef để tránh vòng phụ thuộc
        // (SalesReturnService cũng inject CustomersService để ghi có).
        @Optional() private readonly moduleRef?: ModuleRef,
    ) { }

    getOrderReturnSummaryLoader() {
        return resolveOrderReturnSummaryLoader(resolveSalesReturnService(this.moduleRef));
    }

    async create(data: any, actor?: ScopeActor | null) {
        const profile = pickCustomerProfileFields(data, { allowCode: true });
        const safeContacts = pickCustomerContacts(data?.contacts);

        const scope = await this.customerScope(actor);
        if (actor !== undefined && this.ownerScope) {
            profile.assigned_to_id = await this.ownerScope.initialOwner(actor, profile.assigned_to_id);
        }

        // Auto-generate customer code if not provided
        const autoCode = !profile.code;
        if (!profile.code) {
            profile.code = await this.generateCustomerCode();
        }

        const existing = await this.customerRepo.findOne({ where: { code: profile.code } });
        if (existing) throw new BadRequestException('Mã khách hàng đã tồn tại: ' + profile.code);

        const phoneHash = customerPhoneHash(profile.phone);
        const normalizedEmail = normalizeCustomerEmail(profile.email);
        if (profile.phone !== undefined) profile.phone = normalizeCustomerPhone(profile.phone);
        if (profile.email) profile.email = normalizedEmail;

        const policy = await this.getDuplicatePolicy();

        let existingPhone: Customer | null = null;
        if (phoneHash) {
            existingPhone = await this.customerRepo.findOne({ where: { phone_hash: phoneHash } });
            if (existingPhone && policy === 'block') {
                throw new BadRequestException(`Số điện thoại đã tồn tại ở khách hàng khác${matchesOwner(scope, existingPhone) ? `: ${existingPhone.code}` : ''}`);
            }
        }
        let existingEmail: Customer | null = null;
        if (normalizedEmail) {
            existingEmail = await this.emailDuplicate(this.customerRepo.manager, this.customerRepo, normalizedEmail);
            if (existingEmail && policy === 'block') {
                throw new BadRequestException(`Email đã tồn tại ở khách hàng khác${matchesOwner(scope, existingEmail) ? `: ${existingEmail.code}` : ''}`);
            }
        }

        let parent = null;
        if (data?.parent_id) {
            parent = await this.customerRepo.findOne({ where: { id: data.parent_id } });
            if (scope && (!parent || !matchesOwner(scope, parent))) throw new NotFoundException();
        }

        const customer = this.customerRepo.create({
            ...profile,
            phone_hash: phoneHash,
            type: profile.type || CustomerType.LEAD,
            credit_limit: Number(profile.credit_limit) || 0,
            current_debt: 0,
            credit_balance: 0,
            parent: parent,
            contacts: safeContacts?.map((c) => this.contactRepo.create(c) as unknown as CustomerContact) || []
        });
        let saved: Customer;
        for (let attempt = 1; ; attempt++) {
            try {
                saved = await this.customerRepo.save(customer);
                break;
            } catch (error: any) {
                // Hai người tạo khách cùng lúc nhận cùng mã tự sinh: lấy mã kế tiếp rồi lưu lại.
                const db = error?.driverError ?? error;
                if (!autoCode || attempt >= 5 || db?.code !== '23505' || !/\(code\)/.test(String(db?.detail))) throw error;
                customer.code = await this.generateCustomerCode();
            }
        }
        delete saved.phone_hash;

        const warnings: string[] = [];
        if (existingPhone) {
            warnings.push(`Số điện thoại đã tồn tại ở khách hàng${matchesOwner(scope, existingPhone) ? `: ${existingPhone.code}` : ''}`);
        }
        if (existingEmail) {
            warnings.push(`Email đã tồn tại ở khách hàng${matchesOwner(scope, existingEmail) ? `: ${existingEmail.code}` : ''}`);
        }
        if (warnings.length > 0) {
            (saved as any).warning = warnings.join('; ');
            (saved as any).duplicate_codes = [existingPhone, existingEmail].filter(c => c && matchesOwner(scope, c)).map(c => c!.code);
        }

        return saved;
    }

    private async emailDuplicate(manager: EntityManager, customers: Repository<Customer>, email: string, excludeId?: number) {
        const [id] = await findCustomerIdsByEmail(manager, email, excludeId);
        if (id == null) return null;
        return customers.findOne({ select: { id: true, code: true, assigned_to_id: true }, where: { id } });
    }

    private async getDuplicatePolicy(): Promise<string> {
        try {
            const val = await this.systemService?.getValue('CUSTOMER_DUPLICATE_POLICY');
            return (val || 'warn').toLowerCase().trim();
        } catch {
            return 'warn';
        }
    }

    // --- AUTO-GENERATE CUSTOMER CODE ---
    private async generateCustomerCode(): Promise<string> {
        const yymm = todayVN().slice(2, 7).replace('-', '');
        const prefix = `KH-${yymm}-`;

        // Quét các mã cùng tiền tố để lấy max theo giá trị số (đúng khi > 9999 và bỏ qua mã gõ tay không phải số)
        const existing = await this.customerRepo.find({
            where: { code: Like(`${prefix}%`) },
            select: ['code'],
        });

        let maxSeq = 0n;
        for (const row of existing || []) {
            const suffix = String(row?.code || '').slice(prefix.length);
            if (!/^\d+$/.test(suffix)) continue;
            const n = BigInt(suffix);
            if (n > maxSeq) {
                maxSeq = n;
            }
        }

        return `${prefix}${(maxSeq + 1n).toString().padStart(4, '0')}`;
    }

    private async customerScope(actor?: ScopeActor | null): Promise<OwnerPredicate> {
        return actor === undefined ? null : (await this.ownerScope?.predicate(actor, 'customer')) ?? null;
    }

    private filterRelatedCustomers(customer: Customer, scope: OwnerPredicate) {
        if (customer.parent && !matchesOwner(scope, customer.parent)) {
            delete (customer as Partial<Customer>).parent;
            delete (customer as Partial<Customer>).parent_id;
        }
        if (customer.children) customer.children = customer.children.filter(child => matchesOwner(scope, child));
        return customer;
    }

    /**
     * Bản nhẹ cho ô chọn/tra cứu: bỏ số liệu tài chính cấp khách và chỉ giữ id, họ tên,
     * tên đăng nhập của nhân viên phụ trách (không trả email, IP, thiết bị…).
     */
    toLiteCustomer(customer: Customer) {
        if (!customer) return null;
        return {
            ...pickFields(customer, liteCustomerFields),
            contacts: customer.contacts?.map(contact => pickFields(contact, liteContactFields)),
            assigned_to: customer.assigned_to && pickFields(customer.assigned_to, liteOwnerFields),
        };
    }

    findAll(filter?: CustomerListFilter & { lite?: false }, actor?: ScopeActor | null): Promise<Customer[]>;
    findAll(filter?: CustomerListFilter, actor?: ScopeActor | null): Promise<Customer[] | ReturnType<CustomersService['toLiteCustomer']>[]>;
    async findAll(filter?: CustomerListFilter, actor?: ScopeActor | null) {
        const where: any = {};
        if (filter?.type) {
            where.type = filter.type;
        }
        // DEL-SOFT: mặc định ẩn khách hàng đã ngừng sử dụng
        if (!filter?.includeInactive) {
            where.is_active = true;
        }

        const isCompact = Boolean(filter?.compact);
        const isLite = !isCompact && Boolean(filter?.lite);

        const scope = await this.customerScope(actor);
        if (isLite) {
            const qb = this.customerRepo.createQueryBuilder('customer')
                .leftJoin('customer.contacts', 'contact')
                .leftJoin('customer.assigned_to', 'owner')
                .select(liteSelect)
                .setFindOptions({ where, order: { id: 'DESC' }, take: filter?.limit });
            if (scope) qb.andWhere(scope.sql, scope.parameters);
            // Entity hydration applies the encryption transformers on both phone columns.
            const customers = await qb.getMany();
            return customers.map(customer => this.toLiteCustomer(customer));
        }

        if (scope) {
            const qb = this.customerRepo.createQueryBuilder('customer').setFindOptions({
                where,
                order: { id: 'DESC' },
                take: isCompact ? filter?.limit || 10 : filter?.limit,
                relations: isCompact ? ['contacts'] : ['parent', 'contacts', 'assigned_to'],
            }).andWhere(scope.sql, scope.parameters);
            if (!isCompact) {
                const orderScope = await this.ownerScope!.predicate(actor, 'orders');
                qb.leftJoinAndSelect('customer.orders', 'orders', orderScope?.sql, orderScope?.parameters);
            }
            const customers = await qb.getMany();
            if (isCompact) return customers;
            return this.summarizeCustomers(customers.map(customer => this.filterRelatedCustomers(customer, scope)));
        }

        // Fast path for compact preview (Dashboard, dropdowns, etc.)
        if (isCompact) {
            return this.customerRepo.find({
                where,
                order: { id: 'DESC' },
                take: filter?.limit || 10,
                relations: ['contacts']
            });
        }

        const findOptions: any = {
            order: { id: 'DESC' },
            relations: ['parent', 'contacts', 'assigned_to', 'orders']
        };
        findOptions.where = where;
        if (filter?.limit) {
            findOptions.take = filter.limit;
        }

        return this.summarizeCustomers(await this.customerRepo.find(findOptions));
    }

    /** Escape `\`, `%`, `_` để dùng trong LIKE ... ESCAPE '\'. */
    static escapeLike(value: string): string {
        return value.replace(/[\\%_]/g, ch => `\\${ch}`);
    }

    /**
     * Danh sách phân trang: {items,total}. Công nợ chỉ tính cho đúng các id của trang.
     * Scope người phụ trách áp cho cả total và items.
     */
    async findPage(
        filter: { page: number; pageSize: number; q?: string; sort?: 'id:asc' | 'id:desc'; type?: CustomerType; includeInactive?: boolean },
        actor: ScopeActor | null,
    ) {
        const scope = await this.customerScope(actor);
        const base = this.customerRepo.createQueryBuilder('customer');
        if (filter.type) base.andWhere('customer.type = :ctype', { ctype: filter.type });
        if (!filter.includeInactive) base.andWhere('customer.is_active = :cactive', { cactive: true });
        if (scope) base.andWhere(scope.sql, scope.parameters);
        // Không trim: khoảng trắng đầu/cuối là một phần của chuỗi tìm tên/mã; q chỉ toàn khoảng trắng = không lọc.
        const q = filter.q ?? '';
        if (q.trim()) {
            const like = `%${CustomersService.escapeLike(q)}%`;
            const conds = [
                "LOWER(customer.name) LIKE LOWER(:pq) ESCAPE '\\'",
                "LOWER(customer.code) LIKE LOWER(:pq) ESCAPE '\\'",
            ];
            const params: Record<string, any> = { pq: like };
            // SĐT chuẩn hoá riêng (bỏ khoảng trắng/dấu), không ảnh hưởng chuỗi LIKE ở trên.
            const phoneInput = q.trim();
            const normalizedPhone = normalizeCustomerPhone(phoneInput);
            if (normalizedPhone && /^\+?\d+$/.test(normalizedPhone)) {
                conds.push('customer.phone_hash = :pph');
                params.pph = customerPhoneHash(phoneInput);
            }
            base.andWhere(`(${conds.join(' OR ')})`, params);
        }
        const total = await base.clone().getCount();
        const dir = filter.sort === 'id:asc' ? 'ASC' : 'DESC';
        const idRows = await base.clone().select('customer.id', 'id')
            .orderBy('customer.id', dir)
            .offset((filter.page - 1) * filter.pageSize).limit(filter.pageSize)
            .getRawMany<{ id: number | string }>();
        const ids = idRows.map(r => Number(r.id));
        if (!ids.length) return { items: [], total };

        const qb = this.customerRepo.createQueryBuilder('customer')
            .leftJoinAndSelect('customer.parent', 'parent')
            .leftJoinAndSelect('customer.contacts', 'contacts')
            .leftJoinAndSelect('customer.assigned_to', 'assigned_to');
        const orderScope = scope ? await this.ownerScope!.predicate(actor, 'orders') : null;
        qb.leftJoinAndSelect('customer.orders', 'orders', orderScope?.sql, orderScope?.parameters)
            .where('customer.id IN (:...pids)', { pids: ids });
        // Áp lại scope ở bước nạp chi tiết: người phụ trách có thể đổi giữa hai bước.
        if (scope) qb.andWhere(scope.sql, scope.parameters);
        qb.orderBy('customer.id', dir);
        const rows = await qb.getMany();
        const prepared = scope ? rows.map(c => this.filterRelatedCustomers(c, scope)) : rows;
        return { items: await this.summarizeCustomers(prepared), total };
    }

    private async summarizeCustomers(customers: Customer[]) {
        const orders = customers.flatMap(customer => (customer.orders ?? [])
            .filter(order => order.status !== 'CANCELLED' && order.status !== 'QUOTATION'));
        const [balances, openingMap] = await Promise.all([
            this.loadReceivables(orders),
            loadCustomerOpeningOutstanding(this.customerRepo.manager, customers.map(customer => customer.id)),
        ]);

        return customers.map(customer => {
            const validOrders = (customer.orders ?? []).filter(order => balances.has(order));
            const openingRemaining = openingMap.get(customer.id)?.remaining_amount ?? 0;
            const currentDebt = validOrders.reduce((sum, order) =>
                sum + (balances.get(order)?.remaining ?? 0), openingRemaining);
            return {
                ...customer,
                total_revenue: validOrders.reduce((sum, order) => sum + Number(order.total_amount || 0), 0),
                opening_debt: openingRemaining,
                current_debt: Math.round(currentDebt * 100) / 100,
            };
        });
    }

    private loadReceivables(orders: SalesOrder[]) {
        return loadOrderReceivables(
            orders,
            this.transRepo,
            this.getOrderReturnSummaryLoader(),
        );
    }

    // --- ADVANCED SEARCH FOR AI (VỚI THUẬT TOÁN TÍNH ĐIỂM RELEVANCE SCORE) ---
    async searchCustomersAdvanced(searchQuery: string) {
        if (!searchQuery || searchQuery.trim() === '') {
            return this.customerRepo.find({ order: { id: 'DESC' }, take: 10 });
        }

        const cleanQuery = searchQuery.trim();
        // Loại bỏ các cụm từ lệnh phổ biến của AI trước khi tìm kiếm
        const strippedQuery = cleanQuery
            .replace(/^(tổng hợp thông tin|phân tích thông tin|phân tích hồ sơ|phân tích|hồ sơ|thông tin về|thông tin|tìm kiếm|tra cứu)\s+/i, '')
            .trim();

        const stopWords = ['trường', 'mầm', 'non', 'công', 'ty', 'tnhh', 'cp', 'khách', 'hàng', 'anh', 'chị', 'tổng', 'hợp', 'thông', 'tin', 'cho', 'về'];
        const tokens = strippedQuery.toLowerCase().split(/\s+/).filter(w => w.length >= 2 && !stopWords.includes(w));

        // 1. Tìm kiếm tập hợp khách hàng ứng viên
        const query = this.customerRepo.createQueryBuilder('customer');
        query.where('(LOWER(customer.name) LIKE LOWER(:q) OR LOWER(customer.code) LIKE LOWER(:q))', { q: `%${strippedQuery}%` });
        const normalizedPhone = normalizeCustomerPhone(strippedQuery);
        if (normalizedPhone && /^\+?\d+$/.test(normalizedPhone)) {
            query.orWhere('customer.phone_hash = :ph', { ph: customerPhoneHash(strippedQuery) });
        }

        if (tokens.length > 0) {
            tokens.forEach((token, idx) => {
                query.orWhere(`LOWER(customer.name) LIKE LOWER(:t_${idx})`, { [`t_${idx}`]: `%${token}%` });
                query.orWhere(`LOWER(customer.code) LIKE LOWER(:t_${idx})`, { [`t_${idx}`]: `%${token}%` });
            });
        }

        const candidates = await query.take(30).getMany();

        // 2. Chấm điểm độ trùng khớp (Relevance Scoring)
        const searchLower = strippedQuery.toLowerCase();
        const scored = candidates.map(c => {
            const nameLower = (c.name || '').toLowerCase();
            const codeLower = (c.code || '').toLowerCase();
            let score = 0;

            // Khớp chính xác tên hoặc mã
            if (nameLower === searchLower || codeLower === searchLower) score += 1000;
            // Tên chứa toàn bộ cụm tìm kiếm
            if (nameLower.includes(searchLower)) score += 500;

            // Đếm số từ khóa (tokens) khớp
            let matchedTokenCount = 0;
            tokens.forEach(t => {
                if (nameLower.includes(t) || codeLower.includes(t)) {
                    score += 50;
                    matchedTokenCount++;
                }
            });

            // Thưởng lớn nếu khớp TẤT CẢ các từ khóa
            if (tokens.length > 0 && matchedTokenCount === tokens.length) {
                score += 200;
            }

            return { customer: c, score };
        });

        // Sắp xếp điểm cao nhất lên đầu
        scored.sort((a, b) => b.score - a.score || b.customer.id - a.customer.id);
        return scored.map(s => s.customer).slice(0, 10);
    }

    async findOne(id: number, actor?: ScopeActor | null) {
        const scope = await this.customerScope(actor);
        const options = { where: { id }, relations: ['parent', 'children', 'contacts'] };
        if (!scope) return this.customerRepo.findOne(options);
        const customer = await this.customerRepo.createQueryBuilder('customer').setFindOptions(options)
            .andWhere(scope.sql, scope.parameters).getOne();
        if (!customer) throw new NotFoundException();
        return this.filterRelatedCustomers(customer, scope);
    }

    // --- LẤY LỊCH SỬ MUA HÀNG VỚI ĐẦY ĐỦ ITEMS & THANH TOÁN ---
    async getOrders(id: number, actor?: ScopeActor | null) {
        const customer = await this.customerRepo.findOne({
            where: { id },
            relations: ['orders', 'orders.items', 'orders.items.product']
        });
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');

        const scope = await this.customerScope(actor);
        if (!matchesOwner(scope, customer)) throw new NotFoundException();
        const orderList = (customer.orders || []).filter(order => matchesOwner(scope, order));
        let balances = new Map();
        try {
            balances = await this.loadReceivables(orderList);
        } catch (e) {
            balances = new Map();
        }

        const ordersWithPayment = orderList.map((order: any) => {
            const totalAmount = Number(order.total_amount || 0);
            const balance = balances.get(order);
            const paidAmount = balance?.paidAmount ?? 0;
            const netOrderAmount = balance ? balance.netAmount : totalAmount;
            const returnedAmount = Math.max(0, Math.round((totalAmount - netOrderAmount) * 100) / 100);
            const remainingAmount = balance
                ? balance.remaining
                : Math.max(0, Math.round((netOrderAmount - paidAmount) * 100) / 100);
            return {
                ...order,
                total_amount: totalAmount,
                net_order_amount: netOrderAmount,
                returned_amount: returnedAmount,
                paid_amount: paidAmount,
                remaining_amount: remainingAmount,
            };
        });

        // Sắp xếp đơn mới nhất lên đầu
        return ordersWithPayment.sort((a: any, b: any) =>
            new Date(b.created_at || b.order_date).getTime() - new Date(a.created_at || a.order_date).getTime()
        );
    }
    // --------------------------------------

    async update(id: number, data: any, actor?: ScopeActor | null) {
        const scope = await this.customerScope(actor);
        return this.customerRepo.manager.transaction(async manager => {
            const customers = manager.getRepository(Customer);
            const contacts = manager.getRepository(CustomerContact);
            if (scope) {
                const visible = await customers.createQueryBuilder('customer')
                    .where('customer.id = :id', { id })
                    .andWhere(scope.sql, scope.parameters)
                    .setLock('pessimistic_write').getOne();
                if (!visible) throw new NotFoundException();
            } else {
                const locked = await customers.findOne({
                    select: { id: true }, where: { id }, lock: { mode: 'pessimistic_write' },
                });
                if (!locked) throw new NotFoundException();
            }
            return this.updateCustomer(id, data, scope, customers, contacts, manager);
        });
    }

    private async updateCustomer(
        id: number,
        data: any,
        scope: OwnerPredicate,
        customers: Repository<Customer>,
        contacts: Repository<CustomerContact>,
        manager: EntityManager,
    ) {
        const customer = await customers.findOne({ where: { id }, relations: ['parent', 'children', 'contacts'] });
        if (!customer) throw new NotFoundException();
        const previousEmails = collectCustomerEmails(customer.email, customer.contacts);

        const parent_id = data?.parent_id;
        const safeContacts = pickCustomerContacts(data?.contacts);
        const info = pickCustomerProfileFields(data);
        if (scope) delete info.assigned_to_id;

        if (parent_id) {
            if (parent_id === id) throw new BadRequestException('Khong the chon chinh minh lam cha');
            customer.parent = await customers.findOne({ where: { id: parent_id } });
            if (scope && (!customer.parent || !matchesOwner(scope, customer.parent))) throw new NotFoundException();
        } else {
            customer.parent = null;
        }

        if (safeContacts) {
            await contacts.delete({ customer: { id } });
            customer.contacts = safeContacts.map((c) => contacts.create(c) as unknown as CustomerContact);
        }

        // --- VALIDATION: potential_value > 0 khi chuyển sang QUALIFIED ---
        if (info.lead_status === 'QUALIFIED') {
            const potentialValue = Number(info.potential_value ?? customer.potential_value);
            if (!potentialValue || potentialValue <= 0) {
                throw new BadRequestException('Cần nhập Giá trị dự kiến (potential_value > 0) trước khi chuyển sang Tiềm năng (QUALIFIED).');
            }
        }

        if (info.phone !== undefined) {
            const phoneHash = customerPhoneHash(info.phone);
            info.phone = normalizeCustomerPhone(info.phone);
            customer.phone_hash = phoneHash;
            if (phoneHash) {
                const dupPhone = await customers.createQueryBuilder('c')
                    .where('c.phone_hash = :phoneHash AND c.id != :id', { phoneHash, id })
                    .getOne();
                if (dupPhone) {
                    const policy = await this.getDuplicatePolicy();
                    if (policy === 'block') {
                        throw new BadRequestException(`Số điện thoại đã tồn tại ở khách hàng khác${matchesOwner(scope, dupPhone) ? `: ${dupPhone.code}` : ''}`);
                    }
                }
            }
        }

        if (info.email !== undefined) {
            info.email = normalizeCustomerEmail(info.email);
            if (info.email && info.email !== normalizeCustomerEmail(customer.email)) {
                const dupEmail = await this.emailDuplicate(manager, customers, info.email, id);
                if (dupEmail) {
                    const policy = await this.getDuplicatePolicy();
                    if (policy === 'block') {
                        throw new BadRequestException(`Email đã tồn tại ở khách hàng khác${matchesOwner(scope, dupEmail) ? `: ${dupEmail.code}` : ''}`);
                    }
                }
            }
        }

        Object.assign(customer, info);
        const saved = await customers.save(customer);
        const nextEmails = collectCustomerEmails(saved.email, saved.contacts ?? customer.contacts);
        if (Array.from(previousEmails).some((email) => !nextEmails.has(email))) {
            await revokePortalAuth(manager, id);
        }
        delete saved.phone_hash;
        return scope ? this.filterRelatedCustomers(saved, scope) : saved;
    }

    async remove(id: number, actor?: CatalogActor | null, reason?: string | null) {
        return removeCatalogRecord<Customer>({
            repo: this.customerRepo,
            id: Number(id),
            module: 'SALES',
            notFoundMessage: 'Khách hàng không tồn tại',
            subject: (c) => `Khách hàng ${c.code || `#${c.id}`}`,
            guard: async (customer, manager) => {
                const opening = await manager
                    .getRepository('CustomerOpeningBalance')
                    .findOne({ where: { customer_id: customer.id }, select: ['id', 'code'] });
                if (opening) {
                    throw new ConflictException(
                        `Không thể xoá khách hàng vì đã có công nợ đầu kỳ ${opening.code}. Hãy ngừng sử dụng hồ sơ khách thay vì xoá.`,
                    );
                }
            },
            references: (c) => [
                { entity: 'SalesOrder', where: { customer_id: c.id }, label: 'đơn bán/báo giá' },
                { entity: 'SalesReturn', where: { customer_id: c.id }, label: 'phiếu trả hàng' },
                { entity: 'CustomerCredit', where: { customer_id: c.id }, label: 'công nợ/credit' },
                { entity: 'ProductSample', where: { customer_id: c.id }, label: 'phiếu mẫu' },
                { entity: 'SampleTransaction', where: { customer_id: c.id }, label: 'phiếu mượn mẫu' },
                { entity: 'DesignOrder', where: { customer_id: c.id }, label: 'đơn thiết kế' },
                { entity: 'PrintDesign', where: { customer_id: c.id }, label: 'bản in thiết kế' },
                { entity: 'CustomerLogo', where: { customer_id: c.id }, label: 'logo khách hàng' },
                { entity: 'ChatbotConversation', where: { customer_id: c.id }, label: 'hội thoại chatbot' },
                { entity: 'ChatbotRequest', where: { customer_id: c.id }, label: 'yêu cầu chatbot' },
                { entity: 'PortalSession', where: { customer_id: c.id }, label: 'phiên cổng khách hàng' },
                { entity: 'Customer', where: { parent: { id: c.id } }, label: 'chi nhánh/khách hàng con' },
            ],
            snapshot: (c) => ({ code: c.code, type: c.type }),
            actor,
            reason,
        });
    }

    async setActive(id: number, active: boolean, actor?: CatalogActor | null, reason?: string | null) {
        return setCatalogActive<Customer>({
            repo: this.customerRepo,
            id: Number(id),
            active,
            module: 'SALES',
            notFoundMessage: 'Khách hàng không tồn tại',
            subject: (c) => `khách hàng ${c.code || `#${c.id}`}`,
            afterChange: async (row, nextActive, manager) => {
                if (!nextActive) await revokePortalAuth(manager, row.id);
            },
            actor,
            reason,
        });
    }

    async addHistory(id: number, note: string) {
        const customer = await this.findOne(id);
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');
        const newLog = { date: new Date(), note: note, user: 'Admin' };
        if (!customer.history) customer.history = [];
        customer.history.unshift(newLog);
        return this.customerRepo.save(customer);
    }

    async checkDuplicate(params: { phone?: string; email?: string; excludeId?: number }, actor?: ScopeActor | null): Promise<{
        hasDuplicate: boolean;
        duplicateType?: "phone" | "email";
        customer?: { id: number; code: string };
    }> {
        const scope = await this.customerScope(actor);
        if (scope && params.excludeId) await this.findOne(params.excludeId, actor);
        const phoneHash = customerPhoneHash(params.phone);
        const email = normalizeCustomerEmail(params.email);

        if (phoneHash) {
            const query = this.customerRepo.createQueryBuilder('c').where('c.phone_hash = :phoneHash', { phoneHash });
            if (params.excludeId) query.andWhere('c.id != :id', { id: params.excludeId });
            const existing = await query.getOne();
            if (existing) {
                return { hasDuplicate: true, duplicateType: 'phone' as const, ...(matchesOwner(scope, existing) ? { customer: { id: existing.id, code: existing.code } } : {}) };
            }
        }
        if (email) {
            const existing = await this.emailDuplicate(this.customerRepo.manager, this.customerRepo, email, params.excludeId);
            if (existing) {
                return { hasDuplicate: true, duplicateType: 'email' as const, ...(matchesOwner(scope, existing) ? { customer: { id: existing.id, code: existing.code } } : {}) };
            }
        }
        return { hasDuplicate: false };
    }

    async convertToCustomer(id: number, manager?: EntityManager) {
        const customers = manager?.getRepository(Customer) ?? this.customerRepo;
        const customer = await customers.findOne({
            where: { id }, ...(manager ? { lock: { mode: 'pessimistic_write' } } : {}),
        });
        if (!customer) throw new NotFoundException('Customer not found');
        customer.type = CustomerType.CUSTOMER;
        return customers.save(customer);
    }

    async updateBodFollowUp(id: number, bodData: any) {
        const customer = await this.findOne(id);
        if (!customer) throw new NotFoundException('Customer not found');
        customer.bod_follow_up = bodData;
        return this.customerRepo.save(customer);
    }

    // --- LEAD CARE: GET ALL COMMENTS ---
    async getComments(customerId: number, actor?: ScopeActor | null) {
        const customer = await this.customerRepo.findOne({
            where: { id: customerId },
            relations: ['orders']
        });
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');
        if (!matchesOwner(await this.customerScope(actor ?? null), customer)) throw new NotFoundException();

        // 1. Get direct comments to customer
        const directComments = await this.commentRepo.find({
            where: { customer_id: customerId },
            order: { created_at: 'DESC' }
        });

        // 2. Get ALL comments from all SOs (both STAFF and CUSTOMER types)
        const soComments: (SalesComment & { source: string; order_code: string })[] = [];
        if (customer.orders && customer.orders.length > 0) {
            const query = this.commentRepo.manager.getRepository(SalesComment)
                .createQueryBuilder('comment')
                .innerJoin('comment.order', 'sales_order')
                .where('sales_order.customer_id = :customerId', { customerId })
                .andWhere('comment.deleted_at IS NULL')
                .orderBy('comment.created_at', 'DESC');
            const scope = await this.ownerScope?.predicate(actor, 'sales_order');
            if (scope) query.andWhere(scope.sql, scope.parameters);
            const comments = await query.getMany();

            const commentsByOrder = new Map<number, SalesComment[]>();
            for (const comment of comments) {
                const orderComments = commentsByOrder.get(comment.order_id);
                if (orderComments) orderComments.push(comment);
                else commentsByOrder.set(comment.order_id, [comment]);
            }
            // Preserve the original order traversal for equal timestamps.
            for (const order of customer.orders) {
                for (const comment of commentsByOrder.get(order.id) ?? []) {
                    soComments.push({ ...comment, source: 'SO', order_code: order.order_code });
                }
            }
        }

        // 3. Merge and sort
        const merged = [
            ...directComments.map(c => ({ ...c, source: 'DIRECT', order_code: null })),
            ...soComments
        ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

        return merged;
    }

    // --- LEAD CARE: ADD DIRECT COMMENT ---
    async addComment(customerId: number, content: string, senderType: 'STAFF' | 'CUSTOMER', senderName: string, commentType?: string, mentionedUserIds?: string) {
        const customer = await this.customerRepo.findOne({ where: { id: customerId } });
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');

        const cleanContent = sanitizeHtmlContent(content).trim();
        if (!cleanContent) {
            throw new BadRequestException('Nội dung không được để trống');
        }

        const comment = this.commentRepo.create({
            customer: customer,
            content: cleanContent,
            sender_type: senderType,
            sender_name: senderName,
            comment_type: (commentType as any) || 'CUSTOMER',
            mentioned_user_ids: mentionedUserIds || undefined
        });
        return this.commentRepo.save(comment);
    }

    // --- IMPERSONATE ---
    private generateSlug(name: string, id: number): string {
        const slug = name
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'd')
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .trim();
        return `${slug}-${id}`;
    }

    async impersonate(id: number) {
        return this.customerRepo.manager.transaction(async manager => {
            const customer = await manager.getRepository(Customer).findOne({
                where: { id }, lock: { mode: 'pessimistic_write' },
            });
            if (!customer) throw new NotFoundException('Khách hàng không tồn tại');

            if (customer.is_active === false) {
                throw new BadRequestException('Khách hàng đã ngừng dùng, không mở được cổng khách');
            }
            const sessions = manager.getRepository(PortalSession);
            const token = crypto.randomUUID() + '-' + crypto.randomBytes(16).toString('hex');
            const slug = this.generateSlug(customer.name, customer.id);
            const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour for impersonation

            const session = sessions.create({
                customer_id: customer.id,
                token,
                slug,
                expires_at: expiresAt,
            });
            await sessions.save(session);

            return { token, slug };
        });
    }

    // --- CUSTOMER CREDIT LOGIC ---
    async addCredit(
        customerId: number,
        amount: number,
        type: CreditTransactionType,
        note?: string,
        refCode?: string,
        input?: EntityManager | {
            salesOrderId?: number | null;
            transactionId?: number | null;
            reversedCreditId?: number | null;
            idempotencyKey?: string | null;
            createdBy?: string | null;
            manager?: EntityManager;
        },
    ) {
        const isManager = (value: typeof input): value is EntityManager =>
            typeof (value as EntityManager | undefined)?.getRepository === 'function';
        const options = isManager(input) ? { manager: input } : input;
        const roundCurrency = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
        const numericAmount = roundCurrency(Number(amount));
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
            throw new BadRequestException('Số tiền Credit phải lớn hơn 0');
        }

        const run = async (manager?: EntityManager) => {
            const customerRepo = manager ? manager.getRepository(Customer) : this.customerRepo;
            const creditRepo = manager ? manager.getRepository(CustomerCredit) : this.creditRepo;

            const customer = await customerRepo.findOne({
                where: { id: Number(customerId) },
                ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
            });
            if (!customer) throw new NotFoundException('Customer not found');

            const idempotencyKey = options?.idempotencyKey ? String(options.idempotencyKey).trim() : null;
            if (idempotencyKey) {
                const existing = await creditRepo.findOne({
                    where: { customer_id: customer.id, idempotency_key: idempotencyKey },
                });
                if (existing) return existing;
            }

            const currentBalance = Number(customer.credit_balance || 0);
            if (
                (type === CreditTransactionType.USE || type === CreditTransactionType.REFUND) &&
                currentBalance < numericAmount - 0.001
            ) {
                throw new BadRequestException(
                    `Số dư Credit hiện tại (${currentBalance.toLocaleString()}đ) không đủ để thực hiện giao dịch ${numericAmount.toLocaleString()}đ`,
                );
            }

            const credit = creditRepo.create({
                customer_id: customer.id,
                type,
                amount: numericAmount,
                note,
                reference_code: refCode,
                sales_order_id: options?.salesOrderId ?? null,
                transaction_id: options?.transactionId ?? null,
                reversed_credit_id: options?.reversedCreditId ?? null,
                idempotency_key: idempotencyKey,
                created_by: options?.createdBy ?? null,
            });

            const savedCredit = await creditRepo.save(credit);

            if (type === CreditTransactionType.ADD) {
                customer.credit_balance = roundCurrency(currentBalance + numericAmount);
            } else if (type === CreditTransactionType.USE || type === CreditTransactionType.REFUND) {
                customer.credit_balance = roundCurrency(Math.max(0, currentBalance - numericAmount));
            }

            await customerRepo.save(customer);
            return savedCredit;
        };

        if (options?.manager) {
            return run(options.manager);
        }
        if (typeof this.customerRepo?.manager?.transaction === 'function') {
            return this.customerRepo.manager.transaction((manager) => run(manager));
        }
        return run(undefined);
    }

    async getCreditHistory(customerId: number, actor?: ScopeActor | null) {
        const scope = await this.ownerScope?.predicate(actor, 'sales_order');
        if (scope) {
            return this.creditRepo.createQueryBuilder('credit')
                .leftJoin('sales_orders', 'sales_order',
                    `sales_order.id = credit.sales_order_id OR (
                        credit.sales_order_id IS NULL AND sales_order.customer_id = credit.customer_id
                        AND sales_order.order_code = credit.reference_code
                    )`)
                .where('credit.customer_id = :customerId', { customerId })
                .andWhere(`((credit.sales_order_id IS NULL AND sales_order.id IS NULL) OR (${scope.sql}))`,
                    scope.parameters)
                .orderBy('credit.created_at', 'DESC')
                .addOrderBy('credit.id', 'DESC')
                .getMany();
        }
        return this.creditRepo.find({ 
            where: { customer_id: customerId },
            order: { created_at: 'DESC', id: 'DESC' }
        });
    }

    // --- CUSTOMER 360 PORTRAIT: GET ALL DATA (BG, SO, PFO, CRM) ---
    async getPortrait360Data(customerId: number, actor?: ScopeActor | null) {
        const customer = await this.customerRepo.findOne({
            where: { id: customerId },
            relations: ['parent', 'children', 'contacts', 'assigned_to', 'orders', 'orders.items', 'orders.items.product']
        });
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');

        const scope = await this.customerScope(actor);
        if (!matchesOwner(scope, customer)) throw new NotFoundException();
        const allOrders = (customer.orders || []).filter(order => matchesOwner(scope, order));

        // 1. Split into BG (Quotations) and SO (Sales Orders)
        const quotations: any[] = [];
        const salesOrders: any[] = [];

        const orderIds = allOrders.map(order => order.id);
        const balances = await this.loadReceivables(allOrders
            .filter(order => order.status !== 'CANCELLED' && order.status !== 'QUOTATION'));

        // Tally products purchased
        const productStatsMap = new Map<string, { product_id: number; name: string; sku: string; quantity: number; subtotal: number }>();

        allOrders.forEach(o => {
            const totalAmount = Number(o.total_amount || 0);
            const balance = balances.get(o);
            const paidAmount = balance?.paidAmount ?? 0;
            const remainingDebt = balance?.remaining ?? 0;

            const enrichedOrder = {
                id: o.id,
                order_code: o.order_code,
                order_date: o.order_date || o.created_at,
                status: o.status,
                total_amount: totalAmount,
                paid_amount: paidAmount,
                remaining_debt: remainingDebt,
                delivery_date: o.delivery_date,
                shipping_address: o.shipping_address,
                notes: o.notes,
                items: (o.items || []).map((item: any) => {
                    const prodName = item.product_name_real || item.product?.name || item.sku || 'Sản phẩm';
                    const sku = item.sku || item.product?.code || '';
                    const qty = Number(item.quantity || 0);
                    const subtotal = Number(item.subtotal || (item.unit_price * qty) || 0);

                    // Track if in actual SO
                    if (o.status !== 'QUOTATION' && o.status !== 'CANCELLED') {
                        const key = sku || prodName;
                        const existing = productStatsMap.get(key) || { product_id: item.product_id, name: prodName, sku, quantity: 0, subtotal: 0 };
                        existing.quantity += qty;
                        existing.subtotal += subtotal;
                        productStatsMap.set(key, existing);
                    }

                    return {
                        id: item.id,
                        product_id: item.product_id,
                        product_name: prodName,
                        sku: sku,
                        quantity: qty,
                        unit_price: Number(item.unit_price || 0),
                        subtotal: subtotal
                    };
                })
            };

            if (o.status === 'QUOTATION' || (o.status === 'CANCELLED' && o.order_code?.startsWith('BG-'))) {
                quotations.push(enrichedOrder);
            } else {
                salesOrders.push(enrichedOrder);
            }
        });

        // 2. Fetch PFOs
        let pfos: any[] = [];
        if (orderIds.length > 0) {
            try {
                pfos = await this.customerRepo.manager.getRepository(ProductionFulfillmentOrder)
                    .createQueryBuilder('pfo')
                    .where('pfo.sales_order_id IN (:...orderIds)', { orderIds })
                    .orderBy('pfo.id', 'DESC')
                    .getMany();
            } catch (e) {
                pfos = [];
            }
        }

        // 3. Fetch Direct Comments
        let directComments: any[] = [];
        try {
            directComments = await this.commentRepo.find({
                where: { customer_id: customerId },
                order: { created_at: 'DESC' },
                take: 15
            });
        } catch (e) {
            directComments = [];
        }

        // Top products sorted by revenue
        const topProducts = Array.from(productStatsMap.values()).sort((a, b) => b.subtotal - a.subtotal);

        // Calculate summary metrics
        const totalQuotationCount = quotations.length;
        const totalQuotationValue = quotations.reduce((sum, q) => sum + q.total_amount, 0);

        const totalOrdersCount = salesOrders.filter(s => s.status !== 'CANCELLED').length;
        const totalRevenue = salesOrders.filter(s => s.status !== 'CANCELLED').reduce((sum, s) => sum + s.total_amount, 0);
        const totalPaid = salesOrders.filter(s => s.status !== 'CANCELLED').reduce((sum, s) => sum + s.paid_amount, 0);
        const openingBalance = (await loadCustomerOpeningOutstanding(this.customerRepo.manager, [customer.id])).get(customer.id) ?? null;
        const openingRemaining = openingBalance?.remaining_amount || 0;
        const totalDebt = Math.round((salesOrders.reduce((sum, order) => sum + order.remaining_debt, openingRemaining)) * 100) / 100;

        const winRate = (totalQuotationCount + totalOrdersCount) > 0 
            ? Math.round((totalOrdersCount / (totalQuotationCount + totalOrdersCount)) * 100) 
            : 0;
        const avgOrderValue = totalOrdersCount > 0 ? Math.round(totalRevenue / totalOrdersCount) : 0;

        const pfoSummary = {
            total: pfos.length,
            in_production: pfos.filter(p => ['IN_PRODUCTION', 'MATERIAL_PREP', 'QC'].includes(p.status)).length,
            completed: pfos.filter(p => ['READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION', 'CLOSED'].includes(p.status)).length,
            risk_count: pfos.filter(p => p.risk_status === 'AMBER' || p.risk_status === 'RED').length
        };

        return {
            customer: {
                id: customer.id,
                code: customer.code,
                name: customer.name,
                type: customer.type,
                lead_status: customer.lead_status,
                lead_source: customer.lead_source,
                potential_value: customer.potential_value,
                phone: customer.phone,
                email: customer.email,
                address: customer.address,
                province: customer.province,
                tax_code: customer.tax_code,
                credit_limit: customer.credit_limit,
                credit_balance: customer.credit_balance,
                portrait_notes: customer.portrait_notes || '',
                assigned_to: customer.assigned_to ? {
                    id: customer.assigned_to.id,
                    name: customer.assigned_to.full_name || customer.assigned_to.username
                } : null,
                contacts: (customer.contacts || []).map(c => ({
                    id: c.id,
                    full_name: c.full_name,
                    job_title: c.job_title,
                    phone: c.phone
                }))
            },
            summary: {
                total_quotations: totalQuotationCount,
                total_quotations_amount: totalQuotationValue,
                total_orders: totalOrdersCount,
                total_revenue: totalRevenue,
                total_paid: totalPaid,
                total_debt: totalDebt,
                opening_debt: openingRemaining,
                opening_balance: openingBalance ? {
                    code: openingBalance.code,
                    amount: openingBalance.amount,
                    paid_amount: openingBalance.paid_amount,
                    remaining_amount: openingBalance.remaining_amount,
                    as_of_date: openingBalance.as_of_date,
                } : null,
                win_rate: winRate,
                avg_order_value: avgOrderValue,
                pfo_summary: pfoSummary,
                top_products: topProducts.slice(0, 5)
            },
            quotations: quotations.slice(0, 20),
            sales_orders: salesOrders.slice(0, 20),
            pfos: pfos.slice(0, 20),
            comments: directComments
        };
    }

    async updatePortraitNotes(customerId: number, notes: string) {
        const customer = await this.customerRepo.findOne({ where: { id: customerId } });
        if (!customer) throw new NotFoundException('Khách hàng không tồn tại');
        customer.portrait_notes = notes;
        await this.customerRepo.save(customer);
        return { success: true, message: 'Đã lưu ghi chú chân dung 360', portrait_notes: customer.portrait_notes };
    }
}
