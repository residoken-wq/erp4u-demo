import { runPortalWrite } from '../public/portal-write-request';
import { assertPortalActive, orderExpiry, supplierExpiry, qcRemaining, QC_LIMIT } from '../common/portal-links';
import { toBusinessDate } from '../common/business-date';
import { lockFinanceRow } from '../finance/finance-locks';
import { SupplierAction } from './supplier-action.dto';
import {
    toSupplierPortalPo,
    toSupplierPortalDashboard,
    toSupplierPortalOutsourcingMaterial,
} from './supplier-portal.dto';
import { FilesService } from '../files/files.service';
import { Injectable, BadRequestException, ConflictException, NotFoundException, Inject, Logger, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, Raw, EntityManager, Not } from 'typeorm';
import { PurchaseOrder, POType, POStatus } from './entities/purchase-order.entity';
import { PurchaseOrderItem } from './entities/purchase-order-item.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../inventory/entities/goods-receipt.entity';
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from '../inventory/entities/goods-issue.entity';
import { GoodsIssueItem } from '../inventory/entities/goods-issue-item.entity';
import { InventoryService, validatePoReceiptItems } from '../inventory/inventory.service';
import type { PurchaseReceiptDraftInput } from '../inventory/inventory.service';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { ProductsService } from '../products/products.service';
import { Supplier } from '../suppliers/supplier.entity';
import { SuppliersService } from '../suppliers/suppliers.service';
import { PlanningService } from '../planning/planning.service'; // --- MỚI ---
import { SystemService } from '../system/system.service';
import { v4 as uuidv4 } from 'uuid';
import { ProductionFulfillmentOrder, PfoStatus } from '../planning/pfo.entity';
import { Transaction } from '../finance/transaction.entity';
import { toSafeCashAccountDto } from '../finance/cash-account.utils';
import { calculatePurchasePayable } from './purchase-payable.query';
import { recomputePooledParentTotal } from './pooled-po-total.util';
import { lockPurchaseOrderScope } from '../inventory/inventory-lock.helper';
import { assertCatalogIdsActiveForNewDocument } from '../common/utils/catalog-delete.util';
import { assertInspectionQuantities, getInspectionCode } from '../qc/qc-inspection.util';
import { PO_RECEIPT_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { acquireClientRequestLock, canonicalClientRequestFingerprint, normalizeClientRequestId } from '../common/utils/client-request-id.util';
import {
    PurchaseVatBasis,
    calculatePurchaseAmountByVatBasis,
    calculatePurchaseItemsSubtotal,
    calculatePurchaseLineSubtotal,
    calculatePurchaseOrderTotals,
    getPurchaseVatBasis,
    inferPurchaseVatBasis,
    pickPurchaseVatBasis,
} from './purchase-vat-basis.util';
import { dayBoundsVN, shiftBusinessDate } from '../common/business-date';
import type { PurchasingPageParams } from './purchasing-page.util';

function legacyDistributePooledPayment(
    amountCents: number,
    children: PurchaseOrder[],
    parentTotal: number,
) {
    // Mirrors the split used before child_allocations were stored: whole đồng when the amount is whole
    // (otherwise cents), ratio by child totals (fallback parent total), rounded, last child takes the remainder.
    const amount = Math.abs(amountCents) / 100;
    const scale = Number.isInteger(amount) ? 1 : 100;
    const totalUnits = Math.round(amount * scale);
    const sumChildTotals = children.reduce((sum, child) => sum + Math.max(0, Number(child.total_amount || 0)), 0);
    const baseTotal = sumChildTotals > 0 ? sumChildTotals : parentTotal;
    let remainingUnits = totalUnits;
    return children.map((child, index) => {
        let shareUnits: number;
        if (index === children.length - 1) {
            shareUnits = remainingUnits;
        } else {
            const ratio = baseTotal > 0 ? Math.max(0, Number(child.total_amount || 0)) / baseTotal : 1 / children.length;
            shareUnits = Math.min(remainingUnits, Math.round(totalUnits * ratio));
            remainingUnits -= shareUnits;
        }
        return { po_id: child.id, cents: -Math.round(shareUnits * (100 / scale)) };
    });
}

/**
 * Phần thay đổi paid_amount của từng PO con khi ghi/đảo một khoản trên PO gộp, đúng như updatePayments áp dụng:
 * có child_allocations thì theo đúng từng dòng; không có thì chỉ xác định được cho chiều âm (đảo) theo
 * cách chia cũ. Chiều dương không có child_allocations cần công nợ từng PO con (async) nên trả null.
 * childRows phải là các PO con đã khoá, sắp theo id tăng dần.
 */
export function pooledChildPaymentDeltas(
    amountCents: number,
    childRows: PurchaseOrder[],
    parentTotal: number,
    childAllocations?: { id?: number; code?: string; amount: number }[],
): { po_id: number; poCode: string; cents: number }[] | null {
    if (Array.isArray(childAllocations) && childAllocations.length > 0) {
        const deltas: { po_id: number; poCode: string; cents: number }[] = [];
        for (const row of childRows) {
            const match = childAllocations.find(
                c => (c.id !== undefined && Number(c.id) === Number(row.id)) || (c.code && c.code === row.po_code),
            );
            if (!match) continue;
            deltas.push({ po_id: row.id, poCode: row.po_code, cents: Math.round(Number(match.amount || 0) * 100) });
        }
        return deltas;
    }
    if (amountCents < 0) {
        return legacyDistributePooledPayment(amountCents, childRows, parentTotal).map(share => ({
            ...share,
            poCode: childRows.find(row => row.id === share.po_id)?.po_code ?? '',
        }));
    }
    return null;
}

export function distributePooledPaymentCents(
    amountCents: number,
    childRows: { id: number; po_code?: string; total_amount?: number }[],
    fallbackTotalAmount = 0,
): { po_id: number; poCode: string; cents: number }[] {
    if (!childRows.length) return [];
    const sortedChildren = [...childRows].sort((a, b) => Number(a.id) - Number(b.id));
    const totalUnits = Math.abs(Math.round(amountCents));
    const sign = amountCents < 0 ? -1 : 1;

    if (totalUnits === 0) {
        return sortedChildren.map(row => ({
            po_id: row.id,
            poCode: row.po_code || '',
            cents: 0,
        }));
    }

    const weights = sortedChildren.map(row => Math.max(0, Math.round(Number(row.total_amount || 0) * 100)));
    const sumWeights = weights.reduce((s, w) => s + w, 0);
    const baseWeight = sumWeights > 0 ? sumWeights : Math.max(0, Math.round(Number(fallbackTotalAmount || 0) * 100));

    const totalBig = BigInt(totalUnits);
    const rawShares = sortedChildren.map((_, idx) => {
        if (baseWeight > 0) {
            const wBig = BigInt(weights[idx]);
            const baseBig = BigInt(baseWeight);
            const floorVal = Number((totalBig * wBig) / baseBig);
            const rem = (totalBig * wBig) % baseBig;
            return { idx, floorVal, rem };
        }
        const countBig = BigInt(sortedChildren.length);
        const floorVal = Number(totalBig / countBig);
        const rem = totalBig % countBig;
        return { idx, floorVal, rem };
    });

    const remaining = totalUnits - rawShares.reduce((s, x) => s + x.floorVal, 0);
    const byRemainder = [...rawShares].sort((a, b) => {
        if (b.rem > a.rem) return 1;
        if (b.rem < a.rem) return -1;
        return a.idx - b.idx;
    });
    const finalUnits = rawShares.map(x => x.floorVal);
    for (let i = 0; i < remaining; i += 1) {
        finalUnits[byRemainder[i % byRemainder.length].idx] += 1;
    }

    return sortedChildren.map((row, idx) => ({
        po_id: row.id,
        poCode: row.po_code || '',
        cents: sign * finalUnits[idx],
    }));
}

export const PO_CANCEL_REQUIRE_REVERSAL_KEY = 'PO_CANCEL_REQUIRE_REVERSAL';

type POListOptions = {
    lite?: boolean;
    btp?: boolean;
    projection?: 'qc' | 'design' | 'dashboard';
    status?: string[];
    supplier_id?: number;
};
type QcOrderSummary = Pick<PurchaseOrder, 'id' | 'po_code' | 'type' | 'status' | 'created_at' | 'supplier_id'>
    & { supplier: Pick<PurchaseOrder['supplier'], 'id' | 'name'>; total_quantity: number };

const PO_DRAFT_NOT_SENT_MESSAGE = 'Đơn hàng chưa được gửi chính thức. Vui lòng liên hệ người phụ trách mua hàng.';

@Injectable()
export class PurchasingService {
    private readonly logger = new Logger(PurchasingService.name);
    constructor(
        @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
        @InjectRepository(PurchaseOrderItem) private poItemRepo: Repository<PurchaseOrderItem>,
        @InjectRepository(GoodsReceipt) private grRepo: Repository<GoodsReceipt>,
        @Inject(forwardRef(() => InventoryService)) private inventoryService: InventoryService,
        private productsService: ProductsService,
        @Inject(forwardRef(() => SuppliersService)) private suppliersService: SuppliersService,
        private planningService: PlanningService,
        @InjectRepository(ProductionFulfillmentOrder) private planRepo: Repository<ProductionFulfillmentOrder>,
        @Optional() private systemService?: SystemService,
        @Optional() @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturnsService?: PurchaseReturnsService,
        @Optional() private readonly filesService?: FilesService,
    ) { }

    async getPurchaseVatBasis(): Promise<PurchaseVatBasis> {
        return getPurchaseVatBasis(this.systemService);
    }

    private normalizeStaffNote(value: unknown): string | null {
        if (value == null) return null;
        if (typeof value !== 'string') throw new BadRequestException('Ghi chú nội bộ phải là văn bản.');
        const note = value.trim();
        if (note.length > 1000) throw new BadRequestException('Ghi chú nội bộ tối đa 1000 ký tự.');
        return note || null;
    }

    async createPO(data: any) {
        if (!String(data?.po_code ?? '').trim()) throw new BadRequestException('Vui lòng nhập mã đơn mua hàng');
        await this.assertPoCatalogActive(data?.supplier_id, Array.isArray(data?.items) ? data.items : []);
        const vatRate =
            data.vat_rate !== undefined && data.vat_rate !== null
                ? Number(data.vat_rate)
                : 0;
        const po = this.poRepo.create({
            po_code: data.po_code,
            uuid: uuidv4(),
            supplier_id: data.supplier_id,
            note: data.note,
            vat_rate: vatRate,
            status: 'DRAFT' as any,
            total_amount: 0,
            paid_amount: 0
        });

        po.items = [];
        if (data.items) {
            for (const i of data.items) {
                const item = new PurchaseOrderItem();
                item.pfo_id = i.pfo_id; // --- FIX: Lưu pfo_id ---
                item.material_id = i.material_id;
                item.product_id = i.product_id;
                item.description = i.description || '';
                item.staff_note = this.normalizeStaffNote(i.staff_note);
                item.note = i.note || ''; // --- FIX: Save note ---
                item.front_color = i.front_color || ''; // --- MỚI: Màu NPL ---
                item.back_color = i.back_color || ''; // --- MỚI: Màu NPL ---
                item.quantity = Number(i.quantity);
                item.unit_price = Number(i.unit_price);
                item.subtotal = calculatePurchaseLineSubtotal(item.quantity, item.unit_price);
                po.items.push(item);
            }
        }
        // Chốt cơ sở VAT tại lúc tạo PO; đổi cài đặt sau này không tính lại PO này
        const vatBasis = await this.getPurchaseVatBasis();
        po.vat_basis = vatBasis;
        po.total_amount = calculatePurchaseOrderTotals({
            items: po.items,
            vatRate: po.vat_rate,
            shippingFee: Number(data.shipping_fee || 0),
            vatBasis,
        }).totalAmount;
        return this.poRepo.save(po);
    }

    /** DEL-SOFT: chặn tạo PO mới với NCC / NPL / sản phẩm đã ngừng sử dụng. */
    private async assertPoCatalogActive(supplierId: unknown, items: any[]) {
        const manager = this.poRepo?.manager;
        await assertCatalogIdsActiveForNewDocument(manager, 'Supplier', [supplierId as any], (s) => `Nhà cung cấp ${s.code || s.name || `#${s.id}`}`);
        await assertCatalogIdsActiveForNewDocument(manager, 'Material', items.map((i) => i?.material_id), (m) => `Nguyên phụ liệu ${m.code || m.name || `#${m.id}`}`);
        await assertCatalogIdsActiveForNewDocument(manager, 'Product', items.map((i) => i?.product_id), (p) => `Sản phẩm ${p.sku || p.name || `#${p.id}`}`);
    }

    /**
     * Danh sách PO. Không tham số = hành vi cũ (tải đủ items).
     * lite: bỏ join items; status/supplier_id lọc trong SQL. Sai status => 400.
     */
    getAllPOs(opts?: POListOptions & { projection?: 'design' | 'dashboard' }): Promise<PurchaseOrder[]>;
    getAllPOs(opts: POListOptions): Promise<PurchaseOrder[] | QcOrderSummary[]>;
    async getAllPOs(opts: POListOptions = {}) {
        const where: any = {};
        if (opts.status && opts.status.length) {
            const valid = Object.values(POStatus) as string[];
            const bad = opts.status.filter((st) => !valid.includes(st));
            if (bad.length) throw new BadRequestException(`Trạng thái PO không hợp lệ: ${bad.join(', ')}`);
            where.status = In(opts.status);
        }
        if (opts.supplier_id !== undefined) {
            if (!Number.isInteger(opts.supplier_id)) throw new BadRequestException('supplier_id không hợp lệ');
            where.supplier_id = opts.supplier_id;
        }
        if (opts.lite && opts.btp) {
            return this.poRepo.find({
                where: { ...where, type: POType.OUTSOURCING },
                relations: ['supplier', 'pfo', 'pfo.sales_order', 'pfo.sales_order.customer', 'items'],
                select: {
                    id: true, po_code: true, type: true, note: true, supplier_id: true,
                    supplier: { id: true, name: true },
                    pfo: { id: true, sales_order: { id: true, customer_name: true, customer: { id: true, name: true } } },
                    items: { id: true, description: true },
                },
                order: { created_at: 'DESC' },
            });
        }
        if (opts.lite && opts.projection === 'qc') {
            const orders = await this.poRepo.find({
                where: { ...where, type: In([POType.MATERIAL, POType.OUTSOURCING]) },
                relations: ['supplier', 'items'],
                select: {
                    id: true, po_code: true, type: true, status: true, created_at: true, supplier_id: true,
                    supplier: { id: true, name: true }, items: { id: true, quantity: true },
                },
                order: { created_at: 'DESC' },
            });
            return orders.map(({ items, ...po }) => ({
                ...po, total_quantity: (items || []).reduce((sum, i) => sum + (Number(i.quantity) || 0), 0),
            }));
        }
        // Tổng quan sản xuất tự đếm và cộng tiền, chỉ cần các cột này.
        if (opts.lite && opts.projection === 'dashboard') {
            return this.poRepo.find({
                where,
                select: {
                    id: true, po_code: true, type: true, status: true, total_amount: true,
                    paid_amount: true, expected_delivery_date: true, created_at: true, parent_po_id: true,
                },
                order: { created_at: 'DESC' },
            });
        }
        if (opts.lite && opts.projection === 'design') {
            return this.poRepo.find({
                where: { ...where, type: POType.OUTSOURCING },
                relations: ['supplier', 'items', 'items.material', 'items.product', 'items.print_design',
                    'pfo', 'pfo.sales_order', 'pfo.sales_order.customer'],
                select: {
                    id: true, po_code: true, type: true, status: true,
                    supplier: { id: true, name: true },
                    pfo: { id: true, sales_order: { id: true, customer_name: true, customer: { id: true, name: true } } },
                    items: {
                        id: true, description: true, quantity: true, product_id: true,
                        product: { id: true, name: true, sku: true, category: true },
                        material: { id: true, name: true, code: true }, print_design: { id: true },
                    },
                },
                order: { created_at: 'DESC' },
            });
        }
        const relations = opts.lite
            ? ['supplier', 'pfo', 'pfo.sales_order', 'pfo.sales_order.customer']
            : ['supplier', 'items', 'items.material', 'items.product', 'items.print_design', 'pfo', 'pfo.sales_order', 'pfo.sales_order.customer'];
        return this.poRepo.find({ ...(Object.keys(where).length ? { where } : {}), relations, order: { created_at: 'DESC' } });
    }

    /** Escape `\`, `%`, `_` để dùng trong LIKE ... ESCAPE '\'. */
    static escapeLike(value: string): string {
        return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
    }

    /**
     * Danh sách PO phân trang: { items, total, supplier_groups? }.
     * Chỉ nạp quan hệ đầy đủ cho các id thuộc trang hiện tại; thứ tự ổn định (phá hoà theo po.id).
     */
    async findPage(filter: PurchasingPageParams): Promise<{
        items: PurchaseOrder[];
        total: number;
        supplier_groups?: { supplier_id: number | null; name: string; count: number }[];
    }> {
        const base = this.poRepo.createQueryBuilder('po');

        if (filter.statuses && filter.statuses.length > 0) {
            const valid = Object.values(POStatus) as string[];
            const bad = filter.statuses.filter((st) => !valid.includes(st));
            if (bad.length) throw new BadRequestException(`Trạng thái PO không hợp lệ: ${bad.join(', ')}`);
            base.andWhere('po.status IN (:...statuses)', { statuses: filter.statuses });
        }
        if (filter.type) {
            base.andWhere('po.type = :poType', { poType: filter.type });
        }
        if (filter.hideDelivered) {
            base.andWhere('po.status != :excludedStatus', { excludedStatus: POStatus.DELIVERED });
        }
        if (filter.dateFrom) {
            base.andWhere('po.created_at >= :dateFrom', {
                dateFrom: dayBoundsVN(filter.dateFrom).start,
            });
        }
        if (filter.dateTo) {
            base.andWhere('po.created_at < :dateToExclusive', {
                dateToExclusive: filter.dateTo === '9999-12-31'
                    ? new Date(dayBoundsVN(filter.dateTo).end.getTime() + 1)
                    : dayBoundsVN(shiftBusinessDate(filter.dateTo, 1)).start,
            });
        }

        const q = filter.q ?? '';
        if (q.trim()) {
            base
                .leftJoin('po.supplier', 'supplier')
                .leftJoin('po.pfo', 'pfo')
                .leftJoin('pfo.sales_order', 'sales_order')
                .leftJoin('sales_order.customer', 'customer');
            const like = `%${PurchasingService.escapeLike(q)}%`;
            const childCustomerSubquery = base
                .subQuery()
                .select('1')
                .from(PurchaseOrder, 'child_po')
                .leftJoin('child_po.pfo', 'child_pfo')
                .leftJoin('child_pfo.sales_order', 'child_so')
                .leftJoin('child_so.customer', 'child_cust')
                .where('child_po.parent_po_id = po.id')
                .andWhere(
                    `LOWER(COALESCE(NULLIF(child_cust.name, ''), child_so.customer_name, '')) LIKE LOWER(:pq) ESCAPE '\\'`,
                )
                .getQuery();
            base.andWhere(
                `(LOWER(COALESCE(po.po_code, '')) LIKE LOWER(:pq) ESCAPE '\\'` +
                ` OR LOWER(COALESCE(NULLIF(supplier.name, ''), CASE WHEN POSITION('NCC: ' IN COALESCE(po.note, '')) > 0 THEN SPLIT_PART(po.note, 'NCC: ', 2) ELSE '' END)) LIKE LOWER(:pq) ESCAPE '\\'` +
                ` OR LOWER(COALESCE(NULLIF(customer.name, ''), sales_order.customer_name, '')) LIKE LOWER(:pq) ESCAPE '\\'` +
                ` OR EXISTS ${childCustomerSubquery})`,
                { pq: like },
            );
        }

        let supplierGroups: { supplier_id: number | null; name: string; count: number }[] | undefined;
        if (filter.withSupplierGroups) {
            const sgQb = base.clone();
            if (!q.trim()) {
                sgQb.leftJoin('po.supplier', 'supplier');
            }
            const rawGroups = await sgQb
                .select('po.supplier_id', 'supplier_id')
                .addSelect('supplier.name', 'name')
                .addSelect('COUNT(po.id)', 'count')
                .groupBy('po.supplier_id')
                .addGroupBy('supplier.name')
                .getRawMany<{ supplier_id: number | string | null; name: string | null; count: number | string }>();
            supplierGroups = rawGroups
                .map((row) => ({
                    supplier_id: row.supplier_id === null || row.supplier_id === undefined ? null : Number(row.supplier_id),
                    name: row.supplier_id == null ? 'Chưa chỉ định NCC' : (row.name || `NCC #${row.supplier_id}`),
                    count: Number(row.count || 0),
                }))
                .sort((a, b) => {
                    if (a.supplier_id === null && b.supplier_id !== null) return 1;
                    if (a.supplier_id !== null && b.supplier_id === null) return -1;
                    return a.name.localeCompare(b.name);
                });
        }

        if (filter.supplierId === null) {
            base.andWhere('po.supplier_id IS NULL');
        } else if (filter.supplierId !== undefined) {
            if (!Number.isInteger(filter.supplierId)) throw new BadRequestException('supplier_id không hợp lệ');
            base.andWhere('po.supplier_id = :supplierId', { supplierId: filter.supplierId });
        }

        const applyOrder = (qb: ReturnType<Repository<PurchaseOrder>['createQueryBuilder']>) => {
            const [sortField, sortDirRaw] = (filter.sort ?? 'created_at:desc').split(':');
            const dir: 'ASC' | 'DESC' = sortDirRaw === 'asc' ? 'ASC' : 'DESC';
            if (sortField === 'id') {
                qb.orderBy('po.id', dir);
                return;
            }
            const colMap: Record<string, string> = {
                created_at: 'po.created_at',
                po_code: 'po.po_code',
                total_amount: 'po.total_amount',
            };
            const col = colMap[sortField] ?? 'po.created_at';
            qb.orderBy(col, dir).addOrderBy('po.id', dir);
        };

        const total = await base.clone().getCount();
        const idQb = base.clone().select('po.id', 'id');
        applyOrder(idQb);
        const idRows = await idQb
            .offset((filter.page - 1) * filter.pageSize)
            .limit(filter.pageSize)
            .getRawMany<{ id: number | string }>();
        const ids = idRows.map((r) => Number(r.id));
        if (!ids.length) {
            return { items: [], total, ...(supplierGroups ? { supplier_groups: supplierGroups } : {}) };
        }

        const qb = this.poRepo
            .createQueryBuilder('po')
            .leftJoinAndSelect('po.supplier', 'supplier')
            .leftJoinAndSelect('po.items', 'items')
            .leftJoinAndSelect('items.material', 'material')
            .leftJoinAndSelect('items.product', 'product')
            .leftJoinAndSelect('items.print_design', 'print_design')
            .leftJoinAndSelect('po.pfo', 'pfo')
            .leftJoinAndSelect('pfo.sales_order', 'sales_order')
            .leftJoinAndSelect('sales_order.customer', 'customer')
            .leftJoinAndSelect('po.child_pos', 'child_pos')
            .leftJoinAndSelect('child_pos.pfo', 'child_pfo')
            .leftJoinAndSelect('child_pfo.sales_order', 'child_sales_order')
            .leftJoinAndSelect('child_sales_order.customer', 'child_customer')
            .where('po.id IN (:...pids)', { pids: ids });
        applyOrder(qb);
        const items = await qb.getMany();
        return { items, total, ...(supplierGroups ? { supplier_groups: supplierGroups } : {}) };
    }

    async getPOByCode(code: string) {
        return this.poRepo.findOne({ where: { po_code: code }, relations: ['supplier'] });
    }

    async getPOById(id: number) {
        return this.poRepo.findOne({ where: { id } });
    }

    createGoodsReceiptDraft(id: number, body: PurchaseReceiptDraftInput) {
        return this.inventoryService.createPurchaseReceiptDraft(id, body);
    }

    async getPODetail(id: number) {
        const po = await this.poRepo.findOne({ 
            where: { id }, 
            // Dòng con dùng để tách tiền hàng, thuế và phí trên PO gộp.
            relations: ['supplier', 'parent_po', 'child_pos', 'child_pos.items', 'child_pos.pfo', 'child_pos.pfo.sales_order', 'child_pos.pfo.sales_order.customer', 'pfo', 'pfo.sales_order', 'pfo.sales_order.customer', 'items', 'items.material', 'items.product', 'items.product.routings', 'items.product.routings.process', 'items.print_design'] 
        });
        if (!po) return null;
        if (!po.items) return { ...po, portal_expires_at: orderExpiry(po), remaining_amount: Math.max(0, await this.getPoNetPayable(po)) };
        // Hai dòng cùng mã chỉ khác giá: thứ tự phải ổn định để người nhận hàng không nhầm dòng.
        po.items.sort((a, b) => a.id - b.id);

        // --- MỚI: Recover Missing Product (Legacy Data Fix) ---
        // Some Outsourcing POs created before 02/01/2026 might miss product_id
        // HOẶC product_id có nhưng ko load được relation (trường hợp hiếm)
        const missingProductItems = po.items.filter(i => (!i.product || !i.product.processing_description) && !i.material_id && i.description);

        if (missingProductItems.length > 0) {
            const skuMap = new Map<string, any>();

            // Helper to extract SKU: Taken from the last (...) group
            const extractSku = (desc: string) => {
                const matches = desc.match(/\(([^)]+)\)/g);
                if (matches && matches.length > 0) {
                    // Take the last match, remove parens
                    const last = matches[matches.length - 1];
                    return last.replace(/^\(/, '').replace(/\)$/, '').trim();
                }
                return null;
            };

            for (const item of missingProductItems) {
                const sku = extractSku(item.description);
                if (sku) skuMap.set(sku, null);
            }

            if (skuMap.size > 0) {
                for (const sku of Array.from(skuMap.keys())) {
                    const p = await this.productsService.findOneBySku(sku);
                    if (p) {
                        skuMap.set(sku, p);
                    }
                }
                for (const item of missingProductItems) {
                    const sku = extractSku(item.description);
                    if (sku) {
                        const p = skuMap.get(sku);
                        if (p) {
                            item.product = p;
                            item.product_id = p.id;
                        }
                    }
                }
            }
        }
        // -----------------------------------------------------


        // --- MỚI: Enrich Item Data from Plan if missing ---
        const pfoIds = new Set(po.items.map(i => i.pfo_id).filter(Boolean));
        if (pfoIds.size > 0) {
            const plans = await this.planRepo.find({ where: { id: In(Array.from(pfoIds)) } });
            const planMap = new Map(plans.map(p => [p.id, p]));

            for (const item of po.items) {
                // Chỉ điền nếu dữ liệu đang bằng 0
                if (item.pfo_id && planMap.has(item.pfo_id)) {
                    const plan = planMap.get(item.pfo_id);

                    // A. Material Logic
                    if (item.material_id) {
                        let mrpResult = [];
                        if (typeof plan.mrp_data === 'string') { try { mrpResult = JSON.parse(plan.mrp_data); } catch (e) { } }
                        else { mrpResult = plan.mrp_data || []; }

                        // Match by Material ID (Make sure to compare as numbers)
                        const match = mrpResult.find((m: any) => Number(m.material_id) === Number(item.material_id));

                        if (match) {
                            // Always enrich if data exists in Plan (Overwrite DB 0 values)
                            item.raw_quantity = match.gross_raw || 0;
                            item.wastage_rate = match.wastage_percent || 0;
                            item.total_quantity = match.gross_requirement || 0;
                        }
                    }
                    // B. Outsourcing Logic
                    else {
                        let outResult = [];
                        if (typeof plan.outsourcing_data === 'string') { try { outResult = JSON.parse(plan.outsourcing_data); } catch (e) { } }
                        else { outResult = plan.outsourcing_data || []; }

                        // Match by Description approx
                        const match = outResult.find((m: any) => item.description?.includes(m.product_sku));
                        if (match) {
                            item.raw_quantity = match.quantity || 0; // Gross
                            item.total_quantity = match.quantity || 0;
                        }
                    }
                }
            }
        }
        // ------------------------------------------------
        const completedReceipts = typeof this.grRepo?.find === 'function'
            ? await this.grRepo.find({
                where: {
                    po_id: po.type === POType.POOLED
                        ? In([po.id, ...(po.child_pos || []).filter(c => c.status !== POStatus.CANCELLED).map(c => c.id)])
                        : po.id,
                    status: GoodsReceiptStatus.COMPLETED,
                },
            })
            : [];
        const receiptShippingFee = Math.round(
            (completedReceipts || []).reduce(
                (sum, r) => sum + Number(r.shipping_fee || 0),
                0,
            ),
        );
        const itemsPreVat = calculatePurchaseItemsSubtotal(po.items);
        const vatBasis = pickPurchaseVatBasis(
            [po.vat_basis],
            inferPurchaseVatBasis(
                Number(po.total_amount || 0),
                Math.round(itemsPreVat),
                Number(po.vat_rate || 0),
            ),
        );
        const pooled = po.type === POType.POOLED ? this.pooledAmounts(po.child_pos || []) : null;
        const breakdown = pooled ?? calculatePurchaseOrderTotals({
                items: po.items,
                vatRate: po.vat_rate,
                vatBasis,
            });
        return {
            ...po,
            portal_expires_at: orderExpiry(po),
            vat_basis: po.vat_basis ?? vatBasis,
            items_subtotal: breakdown.preVatAmount,
            vat_amount: breakdown.vatAmount,
            ...(pooled && { shipping_fee: pooled.shippingFee, vat_breakdown: pooled.rates }),
            receipt_shipping_fee: receiptShippingFee,
            remaining_amount: Math.max(0, await this.getPoNetPayable(po)),
        };
    }

    private pooledAmounts(children: PurchaseOrder[]) {
        let preVatAmount = 0, vatAmount = 0, shippingFee = 0;
        const taxes = new Map<number, number>();
        for (const child of children) {
            if (child.status === POStatus.CANCELLED) continue;
            const rate = Number(child.vat_rate || 0);
            const total = Number(child.total_amount || 0);
            const goods = Math.round(calculatePurchaseItemsSubtotal(child.items));
            const amounts = calculatePurchaseAmountByVatBasis({
                preVatGoodsAmount: goods, vatRate: rate,
                vatBasis: pickPurchaseVatBasis([child.vat_basis], inferPurchaseVatBasis(total, goods, rate)),
            });
            preVatAmount += goods;
            vatAmount += amounts.vatAmount;
            // PO không lưu cột phí riêng. Phần còn lại đã nằm trong tổng đã chốt của con.
            shippingFee += total - amounts.totalAmount;
            taxes.set(rate, (taxes.get(rate) ?? 0) + amounts.vatAmount);
        }
        const rates = [...taxes].sort(([a], [b]) => a - b).map(([rate, amount]) => ({ rate, amount }));
        return { preVatAmount, vatAmount, shippingFee: Math.round(shippingFee), rates };
    }

    async getPOPaymentHistory(poId: number) {
        const po = await this.poRepo.findOne({
            where: { id: poId },
            relations: ['parent_po', 'child_pos']
        });
        if (!po) throw new NotFoundException('Không tìm thấy đơn hàng (PO)');

        // 1. Giao dịch trực tiếp liên quan đến PO này
        const directTrans = await this.poRepo.manager.createQueryBuilder(Transaction, 't')
            .leftJoinAndSelect('t.cash_account', 'ca')
            .where('t.reference_code = :poCode', { poCode: po.po_code })
            .orWhere(`t.allocations::text LIKE :poCodeLike`, { poCodeLike: `%"${po.po_code}"%` })
            .orWhere(`t.allocations::text LIKE :poIdLike`, { poIdLike: `%"po_id":${po.id}%` })
            .orderBy('t.date', 'DESC')
            .addOrderBy('t.id', 'DESC')
            .getMany();

        const mapPaymentHistoryItem = (t: any, baseAmount: number, extra: Record<string, any>) => {
            const isReturnRefund = t.reference_type === 'PURCHASE_RETURN_REFUND';
            const isDebtOffset = t.reference_type === 'PURCHASE_RETURN_DEBT_OFFSET';
            let effectiveAllocated = baseAmount;
            if (isReturnRefund) {
                effectiveAllocated = t.status === 'COMPLETED' ? -Math.abs(baseAmount) : 0;
            } else if (isDebtOffset) {
                effectiveAllocated = 0;
            }
            return {
                ...t,
                cash_account: toSafeCashAccountDto(t.cash_account),
                ...extra,
                allocated_amount: effectiveAllocated,
                raw_allocated_amount: baseAmount,
                pending_refund_amount: isReturnRefund && t.status === 'DRAFT' ? baseAmount : 0,
                debt_offset_amount: isDebtOffset ? baseAmount : 0,
            };
        };

        const results: any[] = directTrans.filter(t => !t.is_external_order).map(t => {
            let allocAmount = Number(t.amount || 0);
            if (t.allocations && Array.isArray(t.allocations)) {
                const matchAlloc = t.allocations.find((a: any) => a.poCode === po.po_code || a.po_id === po.id);
                if (matchAlloc) allocAmount = Number(matchAlloc.amount || 0);
            }
            return mapPaymentHistoryItem(t, allocAmount, {
                source: 'DIRECT',
                source_label: 'Trực tiếp',
            });
        });

        // 2. Nếu PO này là con của PO Gộp (POOLED PO)
        if (po.parent_po_id || po.parent_po) {
            const parentPo = (po.parent_po?.child_pos?.length ? po.parent_po : null)
                || await this.poRepo.findOne({
                    where: { id: po.parent_po_id || po.parent_po?.id },
                    relations: ['child_pos'],
                });
            if (parentPo) {
                const parentTrans = await this.poRepo.manager.createQueryBuilder(Transaction, 't')
                    .leftJoinAndSelect('t.cash_account', 'ca')
                    .where('t.reference_code = :parentCode', { parentCode: parentPo.po_code })
                    .orWhere(`t.allocations::text LIKE :parentCodeLike`, { parentCodeLike: `%"${parentPo.po_code}"%` })
                    .orderBy('t.date', 'DESC')
                    .addOrderBy('t.id', 'DESC')
                    .getMany();

                const parentTotal = Number(parentPo.total_amount || 0);
                const poTotal = Number(po.total_amount || 0);
                const siblingChildren = parentPo.child_pos?.length ? parentPo.child_pos : [po];

                for (const pt of parentTrans) {
                    if (pt.is_external_order) continue;
                    if (!results.some(r => r.id === pt.id)) {
                        let allocatedForThis: number | null = null;
                        if (pt.allocations && Array.isArray(pt.allocations)) {
                            const matchChild = pt.allocations.find((a: any) => a.poCode === po.po_code || a.po_id === po.id);
                            if (matchChild) {
                                allocatedForThis = Number(matchChild.amount || 0);
                            } else {
                                const matchParent = pt.allocations.find(
                                    (a: any) => a.poCode === parentPo.po_code || a.po_id === parentPo.id,
                                );
                                if (matchParent && Array.isArray(matchParent.child_allocations)) {
                                    const stored = matchParent.child_allocations.find(
                                        (c: any) => c.poCode === po.po_code || c.po_id === po.id,
                                    );
                                    allocatedForThis = stored ? Number(stored.amount || 0) : 0;
                                } else {
                                    const baseCents = Math.round(Number(matchParent ? matchParent.amount : pt.amount || 0) * 100);
                                    const shares = distributePooledPaymentCents(baseCents, siblingChildren, parentTotal);
                                    const share = shares.find(s => s.po_id === po.id);
                                    allocatedForThis = share ? share.cents / 100 : 0;
                                }
                            }
                        } else {
                            const baseCents = Math.round(Number(pt.amount || 0) * 100);
                            const shares = distributePooledPaymentCents(baseCents, siblingChildren, parentTotal);
                            const share = shares.find(s => s.po_id === po.id);
                            allocatedForThis = share ? share.cents / 100 : 0;
                        }
                        results.push(mapPaymentHistoryItem(pt, allocatedForThis, {
                            source: 'POOLED',
                            source_label: `Từ PO Gộp [${parentPo.po_code}]`,
                            parent_po_code: parentPo.po_code,
                            parent_total_amount: parentTotal,
                            child_total_amount: poTotal,
                        }));
                    }
                }
            }
        }

        // 3. Nếu PO này LÀ một PO Gộp
        if (po.type === POType.POOLED && po.child_pos && po.child_pos.length > 0) {
            for (const child of po.child_pos) {
                const childTrans = await this.poRepo.manager.createQueryBuilder(Transaction, 't')
                    .leftJoinAndSelect('t.cash_account', 'ca')
                    .where('t.reference_code = :childCode', { childCode: child.po_code })
                    .orderBy('t.date', 'DESC')
                    .getMany();

                for (const ct of childTrans) {
                    if (ct.is_external_order) continue;
                    if (!results.some(r => r.id === ct.id)) {
                        results.push(mapPaymentHistoryItem(ct, Number(ct.amount || 0), {
                            source: 'CHILD_PO',
                            source_label: `Từ PO con [${child.po_code}]`,
                            child_po_code: child.po_code,
                        }));
                    }
                }
            }
        }

        // Sắp xếp lại theo ngày
        results.sort((a, b) => new Date(b.date || b.created_at).getTime() - new Date(a.date || a.created_at).getTime());

        return {
            po_id: po.id,
            po_code: po.po_code,
            type: po.type,
            total_amount: Number(po.total_amount || 0),
            paid_amount: Number(po.paid_amount || 0),
            parent_po: po.parent_po ? { id: po.parent_po.id, po_code: po.parent_po.po_code, total_amount: Number(po.parent_po.total_amount || 0), paid_amount: Number(po.parent_po.paid_amount || 0) } : null,
            child_pos: po.child_pos?.map((c: any) => ({ id: c.id, po_code: c.po_code, total_amount: Number(c.total_amount || 0), paid_amount: Number(c.paid_amount || 0) })) || [],
            remaining_amount: Math.max(0, await this.getPoNetPayable(po)),
            external_vouchers: directTrans.filter(t => t.is_external_order).map(t => ({ ...t, cash_account: toSafeCashAccountDto(t.cash_account) })),
            history: results
        };
    }

    async isCancelReversalGuardEnabled(): Promise<boolean> {
        try {
            const raw = await this.systemService?.getValue(PO_CANCEL_REQUIRE_REVERSAL_KEY);
            return !['false', '0', 'off'].includes(String(raw).trim().toLowerCase());
        } catch {
            return true;
        }
    }

    async getPurchaseReversalBalance(poId: number, manager?: EntityManager, includePooledReceipts = true) {
        if (
            !this.purchaseReturnsService ||
            typeof this.purchaseReturnsService.getPurchaseReversalBalance !== 'function'
        ) {
            throw new BadRequestException(
                'PurchaseReturnsService chưa sẵn sàng để kiểm tra số dư đảo',
            );
        }
        return this.purchaseReturnsService.getPurchaseReversalBalance(poId, manager, includePooledReceipts);
    }

    private async assertCanCancelOrRemovePo(poId: number, poCode?: string, manager?: EntityManager) {
        if (!(await this.isCancelReversalGuardEnabled())) return;
        const balance = await this.getPurchaseReversalBalance(poId, manager);
        if (!balance.can_cancel_after_reversal) {
            throw new BadRequestException({
                code: 'PO_CANCEL_REVERSAL_REQUIRED',
                message: `Không thể huỷ/xoá đơn ${poCode || balance.po_code || `#${poId}`} khi chưa đảo hết chứng từ: ${balance.blocking_reasons.join('; ')}`,
                blocking_reasons: balance.blocking_reasons,
            });
        }
    }

    async getPOPaymentSummary(poId: number) {
        const po = await this.poRepo.findOne({ where: { id: poId } });
        if (!po) throw new NotFoundException('Không tìm thấy đơn hàng (PO)');
        const totalAmount = Number(po.total_amount || 0);
        const paidAmount = Number(po.paid_amount || 0);
        return {
            po_id: po.id,
            po_code: po.po_code,
            status: po.status,
            total_amount: totalAmount,
            paid_amount: paidAmount,
            remaining_amount: Math.max(0, await this.getPoNetPayable(po)),
        };
    }

    private static readonly ALLOWED_RECEIPT_PO_STATUSES = [
        POStatus.CONFIRMED,
        POStatus.ORDERED,
        POStatus.PARTIAL_DELIVERED,
    ];

    private async cleanupCancelledPODrafts(po: PurchaseOrder, manager: EntityManager) {
        const receiptRepo = manager.getRepository(GoodsReceipt);
        const giRepo = manager.getRepository(GoodsIssue);
        const giItemRepo = manager.getRepository(GoodsIssueItem);

        // Hủy phiếu nhập nháp và xóa phiếu xuất NPL nháp gắn PO
        if (typeof receiptRepo?.update === 'function') {
            await receiptRepo.update(
                { po_id: po.id, status: GoodsReceiptStatus.DRAFT },
                { status: GoodsReceiptStatus.CANCELLED },
            );
        }

        const draftGIs = typeof giRepo?.find === 'function'
            ? await giRepo.find({ where: { po_id: po.id, status: GoodsIssueStatus.DRAFT } })
            : [];
        if (draftGIs.length > 0) {
            const draftGiIds = draftGIs.map(g => g.id);
            if (typeof giItemRepo?.delete === 'function') {
                await giItemRepo.delete({ issue_id: In(draftGiIds) });
            }
            if (typeof giRepo?.delete === 'function') {
                await giRepo.delete({ id: In(draftGiIds) });
            }
        }
    }

    async updatePO(id: number, data: any) {
        const updatesSupplier = Boolean(data.supplier_id);
        return this.poRepo.manager.transaction(async manager => {
            const poRepo = manager.getRepository(PurchaseOrder);
            const poItemRepo = manager.getRepository(PurchaseOrderItem);
            let group: PurchaseOrder[] | undefined;
            if (updatesSupplier) {
                const ref = await poRepo.findOne({ where: { id }, select: ['id', 'pfo_id', 'type', 'supplier_id'] });
                if (ref?.type === POType.POOLED && Number(data.supplier_id) !== Number(ref.supplier_id)) {
                    const { locked } = await this.lockPaymentOrders([{ id }], manager, { supplierId: Number(data.supplier_id) });
                    group = [...locked.values()];
                }
                if (ref?.pfo_id) {
                    await manager.getRepository('ProductionFulfillmentOrder').findOne({
                        where: { id: ref.pfo_id },
                        lock: { mode: 'pessimistic_write' },
                    });
                }
            }
            const locked = await poRepo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!locked) throw new NotFoundException();
            const po = await poRepo.findOne({ where: { id }, relations: ['items'] });
            if (!po) throw new NotFoundException();

            if (data.status !== undefined && data.status !== po.status) {
                throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái đơn mua.');
            }

            const supplierChanged = updatesSupplier && Number(data.supplier_id) !== Number(po.supplier_id);
            if (supplierChanged) {
                if (po.parent_po_id) throw new BadRequestException('Vui lòng đổi nhà cung cấp trên PO gộp.');
                const outsourcing = (group ?? [po]).filter(order => order.type === POType.OUTSOURCING && order.status !== POStatus.CANCELLED);
                if (outsourcing.length) {
                    const status = In([GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED]);
                    const issues = await manager.getRepository(GoodsIssue).find({
                        where: [
                            { po_id: In([po.id, ...outsourcing.map(order => order.id)]), status },
                            ...outsourcing.filter(order => order.pfo_id != null && order.supplier_id != null).map(order => ({
                                pfo_id: order.pfo_id,
                                po_id: IsNull(),
                                supplier_id: order.supplier_id,
                                status,
                            })),
                        ],
                        relations: ['items'],
                    });
                    if (issues.some(issue => issue.items?.some(item => item.material_id != null && Number(item.quantity) > 0))) {
                        throw new BadRequestException('Không thể đổi nhà cung cấp gia công khi NPL đã được xuất. Vui lòng xử lý lượng NPL đã xuất trước khi đổi.');
                    }
                }
                if (po.type === POType.POOLED) {
                    if (!group) throw new BadRequestException('Nhà cung cấp vừa thay đổi, vui lòng tải lại PO.');
                    const receipts = await manager.getRepository(GoodsReceipt).count({
                        where: { po_id: In(group.map(row => row.id)), status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]) },
                    });
                    if (receipts || await this.hasPurchasePayments(manager, group)) {
                        throw new BadRequestException('Không thể đổi nhà cung cấp khi PO gộp hoặc PO con đã có phiếu nhập kho hoặc phiếu chi, kể cả phiếu nháp.');
                    }
                    for (const child of group) {
                        if (child.parent_po_id === id && Number(child.supplier_id) !== Number(data.supplier_id)) {
                            await this.renewPortalLink(child.id, poRepo);
                        }
                    }
                    po.supplier_id = Number(data.supplier_id);
                    await poRepo.update({ parent_po_id: id }, { supplier_id: po.supplier_id });
                }
            }

            const saved = await this.applyAndSavePoUpdate(po, data, poRepo, poItemRepo);
            if (supplierChanged) await this.renewPortalLink(id, poRepo, saved);
            return saved;
        });
    }

    async transitionPO(id: number, status: POStatus) {
        const saved = await this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            let po: PurchaseOrder | null;
            if (status === POStatus.CANCELLED) {
                // Huỷ PO con hoặc PO gộp: tìm tập id trước, khoá mọi PO theo id tăng dần trong hàm dùng chung,
                // đọc lại quan hệ sau khoá để tránh deadlock với tạo nháp/xác nhận nhập/trả hàng.
                const { lockedById } = await lockPurchaseOrderScope(orders, [id], { lock: true });
                po = lockedById.get(Number(id)) ?? null;
                if (!po) throw new NotFoundException();
            } else {
                po = await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!po) throw new NotFoundException();
            }

            const sources: Partial<Record<POStatus, POStatus[]>> = {
                [POStatus.SENT]: [POStatus.DRAFT],
                [POStatus.CONFIRMED]: [POStatus.DRAFT, POStatus.SENT],
                [POStatus.ORDERED]: [POStatus.CONFIRMED],
                [POStatus.DELIVERED]: [POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED],
                [POStatus.COMPLETED]: [POStatus.DELIVERED],
                [POStatus.CANCELLED]: [POStatus.DRAFT, POStatus.SENT, POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED],
            };
            const allowedSources = typeof status === 'string' && Object.prototype.hasOwnProperty.call(sources, status)
                ? sources[status]
                : undefined;
            if (allowedSources && po.status === status) return po;
            if (!allowedSources?.includes(po.status)) {
                throw new BadRequestException('Trạng thái hiện tại không cho phép chuyển đơn mua sang trạng thái yêu cầu.');
            }
            if (po.status === POStatus.DRAFT && !po.supplier_id && (status === POStatus.SENT || status === POStatus.CONFIRMED)) {
                throw new BadRequestException('Đơn mua chưa có nhà cung cấp. Chọn nhà cung cấp và bấm “Lưu Thay Đổi” trước khi chuyển trạng thái.');
            }
            if (status === POStatus.DELIVERED && po.type !== POType.OUTSOURCING) {
                throw new BadRequestException('Đơn mua được cập nhật trạng thái giao hàng khi xác nhận phiếu nhập kho.');
            }
            if (status === POStatus.COMPLETED && (await this.getPoNetPayable(po, manager)) > 0) {
                throw new BadRequestException('Chỉ được hoàn tất đơn mua khi đã thanh toán đủ giá trị hàng thực nhận.');
            }
            if (status === POStatus.CANCELLED) {
                await this.assertCanCancelOrRemovePo(po.id, po.po_code, manager);
                await this.cleanupCancelledPODrafts(po, manager);
            }
            po.status = status;
            const result = await orders.save(po);
            if (status === POStatus.CANCELLED && po.parent_po_id) {
                await recomputePooledParentTotal(orders, po.parent_po_id, [po]);
            }
            return result;
        });

        await this.syncStatusPfo(saved, status === POStatus.ORDERED);
        return saved;
    }

    private async syncStatusPfo(po: PurchaseOrder, syncPrices = false) {
        if (!po.pfo_id) return;
        try {
            if (syncPrices) await this.planningService.syncPoPrices(po.pfo_id);
            await this.planningService.checkAndUpdatePfoStatus(po.pfo_id);
        } catch (error) {
            this.logger.error(`Lỗi đồng bộ lệnh sản xuất #${po.pfo_id} sau khi cập nhật đơn mua #${po.id}`, error);
        }
    }

    /**
     * Net payable of a PO: value actually received (capped at the PO total)
     * minus completed purchase returns/debt offsets minus amount paid.
     * Mirrors the payable formula used when applying supplier credit.
     */
    async getPoNetPayable(po: PurchaseOrder, manager?: EntityManager): Promise<number> {
        if (po.status === POStatus.CANCELLED) return 0;
        if (po.type === POType.POOLED) {
            const repo = manager?.getRepository(PurchaseOrder) ?? this.poRepo;
            const pooled = await repo.findOne({ where: { id: po.id }, relations: ['child_pos'] });
            const balances = await Promise.all((pooled?.child_pos ?? []).map(
                child => this.getPoNetPayable(child, manager),
            ));
            return Math.round(balances.reduce((sum, balance) => sum + Math.max(0, balance), 0) * 100) / 100;
        }
        if (po.status === POStatus.DRAFT) return 0;
        const balance = await this.getPurchaseReversalBalance(po.id, manager, Boolean(po.parent_po_id));
        return this.calculatePurchasePayable(po, balance);
    }

    private calculatePurchasePayable(po: PurchaseOrder, balance: {
        received_payable_amount?: number | null;
        has_replacement_receipt?: boolean;
        returned_payable_amount?: number;
        debt_allocated_payable_amount?: number;
    }) {
        const received = balance.received_payable_amount ?? po.delivery_info?.short_close?.received_payable_amount ?? null;
        return calculatePurchasePayable(
            po.total_amount,
            po.paid_amount,
            balance.has_replacement_receipt || received == null ? received : Math.min(Number(po.total_amount), received),
            Number(balance.returned_payable_amount || 0),
            Number(balance.debt_allocated_payable_amount || 0),
        );
    }

    private actorOf(actor?: any) {
        return {
            id: actor?.id ?? actor?.userId ?? null,
            username: actor?.username ?? null,
            full_name: actor?.full_name ?? actor?.fullName ?? null,
        };
    }

    private async logPoStatusAction(
        manager: EntityManager,
        po: PurchaseOrder,
        action: string,
        description: string,
        actor: any,
        details: any,
    ) {
        if (!this.systemService || typeof this.systemService.logAction !== 'function') return;
        const who = this.actorOf(actor);
        await this.systemService.logAction(
            'PURCHASE', action, description,
            who.id ?? undefined, who.username ?? undefined, String(po.id),
            details, undefined, who.full_name ?? undefined, manager,
        );
    }

    /** Close a partially received PO: no more receipts expected, payable = value received. */
    async closeShortPO(id: number, reason: string, actor?: any) {
        const text = typeof reason === 'string' ? reason.trim() : '';
        const saved = await this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            const { locked } = await this.lockPaymentOrders([{ id }], manager, { includeSiblings: true });
            const po = locked.get(id);
            if (!po) throw new NotFoundException();
            if (po.status === POStatus.COMPLETED && po.delivery_info?.short_close) {
                return { ...po, remaining_amount: Math.max(0, await this.getPoNetPayable(po, manager)) };
            }
            if (!text) throw new BadRequestException('Vui lòng nhập lý do đóng đơn mua giao thiếu.');
            if (po.parent_po_id) {
                throw new BadRequestException('Không thể đóng giao thiếu PO con riêng. Vui lòng thực hiện ở PO gộp khi được hỗ trợ.');
            }
            if (po.type === POType.POOLED) {
                throw new BadRequestException('Không áp dụng đóng giao thiếu cho đơn mua gộp.');
            }
            if (![POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED].includes(po.status)) {
                throw new BadRequestException('Chỉ được đóng giao thiếu đơn mua đang chờ nhận hàng và chưa giao đủ.');
            }
            const confirmedReceipts = await manager.getRepository<any>('GoodsReceipt').count({
                where: { po_id: po.id, status: GoodsReceiptStatus.COMPLETED },
            });
            if (!confirmedReceipts) {
                throw new BadRequestException('Đơn mua chưa có phiếu nhập kho đã xác nhận; hãy huỷ đơn thay vì đóng giao thiếu.');
            }
            const draftReceipts = await manager.getRepository<any>('GoodsReceipt').count({
                where: { po_id: po.id, status: GoodsReceiptStatus.DRAFT },
            });
            if (draftReceipts) {
                throw new BadRequestException('Còn phiếu nhập kho nháp của đơn mua; vui lòng xác nhận hoặc xoá trước khi đóng.');
            }
            const balance = await this.getPurchaseReversalBalance(po.id, manager);
            const remainingAmount = this.calculatePurchasePayable(po, balance);
            const receivedValue = this.calculatePurchasePayable({ ...po, paid_amount: 0 }, {
                received_payable_amount: balance.received_payable_amount,
            });
            const closedAt = new Date().toISOString();
            const who = this.actorOf(actor);
            po.delivery_info = {
                ...(po.delivery_info && typeof po.delivery_info === 'object' ? po.delivery_info : {}),
                short_close: {
                    reason: text,
                    closed_at: closedAt,
                    closed_by: who,
                    previous_status: po.status,
                    received_payable_amount: receivedValue,
                },
            };
            const previous = po.status;
            po.status = POStatus.COMPLETED;
            const result = await orders.save(po);
            await this.logPoStatusAction(manager, po, 'CLOSE_SHORT',
                `Đóng đơn mua giao thiếu ${po.po_code}: ${text}`, actor,
                { from: previous, to: POStatus.COMPLETED, reason: text, received_payable_amount: receivedValue });
            return { ...result, remaining_amount: remainingAmount };
        });
        await this.syncStatusPfo(saved);
        return saved;
    }

    /** Move a PO back to DRAFT; only when it has no receipts, issues or payments. */
    async revertPOToDraft(id: number, reason: string, actor?: any) {
        const text = typeof reason === 'string' ? reason.trim() : '';
        const saved = await this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            const { locked } = await this.lockPaymentOrders([{ id }], manager, { lockReceiptPlan: true });
            const po = locked.get(id);
            if (!po) throw new NotFoundException();
            if (po.status === POStatus.DRAFT) return po;
            if (!text) throw new BadRequestException('Vui lòng nhập lý do chuyển đơn mua về nháp.');
            if (![POStatus.SENT, POStatus.CONFIRMED, POStatus.ORDERED].includes(po.status)) {
                throw new BadRequestException('Chỉ được chuyển về nháp đơn mua đã gửi, đã xác nhận hoặc đã đặt hàng.');
            }
            const related = [...locked.values()];
            const receipts = await manager.getRepository(GoodsReceipt).count({
                where: { po_id: In(related.map(order => order.id)), status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]) },
            });
            if (receipts) {
                throw new BadRequestException('Không thể chuyển về nháp khi đơn mua đã có phiếu nhập kho.');
            }
            const issues = await manager.getRepository(GoodsIssue).count({
                where: related.flatMap(order => [
                    { po_id: order.id },
                    ...(order.type === POType.OUTSOURCING && order.pfo_id != null && order.supplier_id != null ? [{
                        po_id: IsNull(),
                        type: GoodsIssueType.OUTSOURCING,
                        pfo_id: order.pfo_id,
                        supplier_id: order.supplier_id,
                    }] : []),
                ]),
            });
            if (issues) {
                throw new BadRequestException('Không thể chuyển về nháp khi đơn mua đã có phiếu xuất kho, kể cả phiếu xuất gia công theo lệnh sản xuất và nhà cung cấp.');
            }
            if (await this.hasPurchasePayments(manager, related)) {
                throw new BadRequestException('Không thể chuyển về nháp khi có giao dịch thanh toán liên quan đến đơn mua, kể cả phiếu nháp.');
            }
            const previous = po.status;
            po.status = POStatus.DRAFT;
            const result = await orders.save(po);
            await this.logPoStatusAction(manager, po, 'REVERT_STATUS',
                `Chuyển đơn mua ${po.po_code} từ ${previous} về DRAFT: ${text}`, actor,
                { from: previous, to: POStatus.DRAFT, reason: text });
            return result;
        });
        await this.syncStatusPfo(saved);
        return saved;
    }

    private async hasPurchasePayments(manager: EntityManager, related: PurchaseOrder[]) {
        const activeStatus = In<Transaction['status']>(['DRAFT', 'COMPLETED']);
        const purchaseLinks = related.flatMap(order =>
            [{ po_id: order.id }, { po_id: String(order.id) }, { poCode: order.po_code }, { refCode: order.po_code }]
                .flatMap(link => [JSON.stringify([link]), JSON.stringify([{ child_allocations: [link] }])]),
        );
        const payments = await manager.getRepository(Transaction).count({
            where: [
                { status: activeStatus, reference_code: In(related.map(order => order.po_code)) },
                {
                    status: activeStatus,
                    allocations: Raw(column => `${column} @> ANY(CAST(:purchaseLinks AS jsonb[]))`, { purchaseLinks }),
                },
            ],
        });
        return payments > 0 || related.some(order => Number(order.paid_amount || 0) !== 0);
    }

    private async applyAndSavePoUpdate(
        po: PurchaseOrder,
        data: any,
        poRepo: Repository<PurchaseOrder>,
        poItemRepo: Repository<PurchaseOrderItem>,
    ) {
        const hasItemsUpdate = Boolean(data.items && Array.isArray(data.items));
        const hasVatUpdate = data.vat_rate !== undefined;
        const hasShippingUpdate = data.shipping_fee !== undefined;

        const previousItemsTotal = calculatePurchaseItemsSubtotal(po.items);
        const previousVatRate = po.vat_rate;
        this.applyPoUpdateFields(po, data);
        if (hasItemsUpdate) {
            this.applyPoItemsUpdate(po, data.items);
            for (const item of po.items || []) {
                item.subtotal = calculatePurchaseLineSubtotal(item.quantity, item.unit_price);
            }
            await poItemRepo.save(po.items);
        }

        if ((hasItemsUpdate || hasVatUpdate || hasShippingUpdate || (po.items?.length ?? 0) > 0) && po.type !== POType.POOLED) {
            const vatBasis = pickPurchaseVatBasis(
                [po.vat_basis],
                inferPurchaseVatBasis(
                    po.total_amount,
                    Math.round(previousItemsTotal),
                    previousVatRate,
                ),
            );
            if (!po.vat_basis) po.vat_basis = vatBasis;
            po.total_amount = calculatePurchaseOrderTotals({
                items: po.items,
                vatRate: po.vat_rate,
                ...(hasShippingUpdate ? { shippingFee: Number(data.shipping_fee || 0) } : {}),
                vatBasis,
            }).totalAmount;
        }

        const saved = await poRepo.save(po);
        if (saved.parent_po_id) {
            await recomputePooledParentTotal(poRepo, saved.parent_po_id, [saved]);
        }
        return saved;
    }

    private applyPoUpdateFields(po: PurchaseOrder, data: any) {
        if (data.outsourcing_delivery_info) {
            const { qc_submissions, qc_extra, ...info } = data.outsourcing_delivery_info;
            for (const key of ['qc_submissions', 'qc_extra']) {
                if (po.outsourcing_delivery_info?.[key]) info[key] = po.outsourcing_delivery_info[key];
            }
            po.outsourcing_delivery_info = info;
        }
        if (data.delivery_info) {
            const shortClose = po.delivery_info?.short_close;
            const { short_close: ignored, ...deliveryInfo } = data.delivery_info;
            po.delivery_info = shortClose ? { ...deliveryInfo, short_close: shortClose } : deliveryInfo;
        }
        if (data.packing_list_details) po.packing_list_details = data.packing_list_details;
        if (data.semi_finished_products !== undefined) po.semi_finished_products = data.semi_finished_products;
        if (data.excluded_outsourcing_materials !== undefined) po.excluded_outsourcing_materials = data.excluded_outsourcing_materials;
        if (data.expected_delivery_date !== undefined) {
            const day = data.expected_delivery_date;
            try {
                if (day !== null && typeof day !== 'string') throw new RangeError();
                po.expected_delivery_date = day === null || day === '' ? null : toBusinessDate(day);
            } catch {
                throw new BadRequestException('Ngày giao dự kiến không hợp lệ');
            }
        }
        if (data.note !== undefined) po.note = data.note;
        if (data.supplier_id) po.supplier = { id: data.supplier_id } as any;
        if (data.vat_rate !== undefined) po.vat_rate = data.vat_rate;
        if (data.project_id !== undefined) po.project_id = data.project_id;
        if (data.task_id !== undefined) po.task_id = data.task_id;
    }

    private applyPoItemsUpdate(po: PurchaseOrder, items: any[]) {
        for (const itemDTO of items) {
            const staffNote = itemDTO.staff_note === undefined ? undefined : this.normalizeStaffNote(itemDTO.staff_note);
            const poItem = po.items.find(i => i.id === itemDTO.id);
            if (poItem) {
                if (staffNote !== undefined) poItem.staff_note = staffNote;
                if (itemDTO.product_id !== undefined) {
                    poItem.product = { id: itemDTO.product_id } as any;
                    poItem.product_id = itemDTO.product_id;
                }
                if (itemDTO.quantity !== undefined) poItem.quantity = Number(itemDTO.quantity);
                if (itemDTO.unit_price !== undefined) poItem.unit_price = Number(itemDTO.unit_price);
                if (itemDTO.note !== undefined) poItem.note = itemDTO.note;
                if (itemDTO.internal_note !== undefined) poItem.internal_note = itemDTO.internal_note;
                if (itemDTO.front_color !== undefined) poItem.front_color = itemDTO.front_color;
                if (itemDTO.back_color !== undefined) poItem.back_color = itemDTO.back_color;
                if (itemDTO.print_design_id !== undefined) {
                    poItem.print_design_id = itemDTO.print_design_id;
                    poItem.print_design = { id: itemDTO.print_design_id } as any;
                }
                poItem.subtotal = calculatePurchaseLineSubtotal(poItem.quantity, poItem.unit_price);
            }
        }
    }

    async lockPaymentOrder(where: { id: number } | { po_code: string }, manager: EntityManager) {
        const repo = manager.getRepository(PurchaseOrder);
        const source = await repo.findOne({ where });
        if (!source) return;
        const { locked } = await this.lockPaymentOrders([{ id: source.id }], manager);
        return locked.get(source.id);
    }

    async lockPaymentOrders(
        refs: { id?: number; code?: string }[],
        manager?: EntityManager,
        options: { includeSiblings?: boolean; lockReceiptPlan?: boolean; supplierId?: number | null } = {},
    ) {
        const repo = manager?.getRepository(PurchaseOrder) ?? this.poRepo;
        const byRef = new Map<string, PurchaseOrder>();
        const ids = new Set<number>();
        const supplierIds = new Set<number>();
        if (options.supplierId) supplierIds.add(options.supplierId);
        for (const ref of refs) {
            const order = await repo.findOne({
                where: ref.id ? { id: ref.id } : { po_code: ref.code },
                relations: options.supplierId !== undefined ? ['child_pos', 'supplier'] : ['child_pos'],
            });
            if (!order) continue;
            byRef.set(ref.id ? `id:${ref.id}` : `code:${ref.code}`, order);
            ids.add(order.id);
            if (order.supplier_id) supplierIds.add(order.supplier_id);
            if (order.parent_po_id) {
                ids.add(order.parent_po_id);
                const parent = await repo.findOne({
                    where: { id: order.parent_po_id },
                    ...(options.includeSiblings ? { relations: ['child_pos'] } : {}),
                });
                if (parent?.supplier_id) supplierIds.add(parent.supplier_id);
                for (const child of parent?.child_pos ?? []) {
                    ids.add(child.id);
                    if (child.supplier_id) supplierIds.add(child.supplier_id);
                }
            }
            if (order.type === POType.POOLED) {
                for (const child of order.child_pos ?? []) {
                    ids.add(child.id);
                    if (child.supplier_id) supplierIds.add(child.supplier_id);
                }
            }
        }

        if (manager && options.lockReceiptPlan) {
            const planIds = new Set([...byRef.values()].map(order => order.pfo_id).filter(Boolean));
            for (const id of [...planIds].sort((a, b) => a - b)) {
                await lockFinanceRow(manager.getRepository(ProductionFulfillmentOrder), { id });
            }
        }
        if (manager && supplierIds.size) {
            const suppliers = manager.getRepository(Supplier);
            for (const id of [...supplierIds].sort((a, b) => a - b)) {
                await lockFinanceRow(suppliers, { id });
            }
        }
        const locked = new Map<number, PurchaseOrder>();
        for (const id of [...ids].sort((a, b) => a - b)) {
            const row = await lockFinanceRow(repo, { id }, !!manager);
            if (!row) continue;
            if (manager && ((row.parent_po_id && !ids.has(row.parent_po_id)) ||
                (row.supplier_id && !supplierIds.has(row.supplier_id)))) {
                throw new BadRequestException('Liên kết đơn mua vừa thay đổi. Vui lòng thử lại.');
            }
            locked.set(id, row);
        }
        for (const order of new Set(byRef.values())) {
            const current = locked.get(order.id);
            if (options.lockReceiptPlan && current?.pfo_id !== order.pfo_id) {
                throw new BadRequestException('Lệnh sản xuất của đơn mua vừa thay đổi. Vui lòng thử lại.');
            }
            if (current?.type !== POType.POOLED) continue;
            const refreshed = await repo.findOne({ where: { id: order.id }, relations: ['child_pos'] });
            const children = refreshed?.child_pos ?? [];
            if (children.some(child => !locked.has(child.id))) {
                throw new BadRequestException('Các đơn mua con vừa thay đổi. Vui lòng thử lại.');
            }
            order.child_pos = children;
        }
        return { byRef, locked };
    }

    async updatePayments(
        allocations: { id?: number; code?: string; amount: number; childAllocations?: { id?: number; code?: string; amount: number }[] }[],
        manager?: EntityManager,
        lockedOrders?: Awaited<ReturnType<PurchasingService['lockPaymentOrders']>>,
    ): Promise<{ childAllocationsByRef: Map<string, { po_id: number; poCode: string; amount: number }[]> }> {
        if (!manager && this.poRepo.manager?.transaction) {
            return this.poRepo.manager.transaction(tx => this.updatePayments(allocations, tx));
        }
        const repo = manager?.getRepository(PurchaseOrder) ?? this.poRepo;
        const { byRef, locked } = lockedOrders ?? await this.lockPaymentOrders(allocations, manager);
        const childAllocationsByRef = new Map<string, { po_id: number; poCode: string; amount: number }[]>();

        for (const { id, code, amount, childAllocations } of allocations) {
            const refKey = id ? `id:${id}` : `code:${code}`;
            const parent = byRef.get(refKey);
            if (!parent) {
                if (amount > 0) {
                    throw new BadRequestException(`Không tìm thấy đơn mua ${code || id}`);
                }
                continue;
            }
            const order = locked.get(parent.id);
            if (!order) {
                if (amount > 0) {
                    throw new BadRequestException(`Không tìm thấy đơn mua ${code || id}`);
                }
                continue;
            }
            if (amount > 0 && (order.status === POStatus.CANCELLED || order.status === POStatus.DRAFT)) {
                throw new BadRequestException(
                    `Không thể ghi nhận thanh toán cho đơn mua ${order.po_code || order.id} ở trạng thái ${order.status}`,
                );
            }
            const amountCents = Math.round(Number(amount || 0) * 100);
            if (amountCents > 0) {
                // PO đóng giao thiếu: trần theo hàng đã nhận. PO khác: trần là số lớn hơn giữa công nợ
                // theo hàng đã nhận và giá trị PO còn lại, để vẫn cho phép trả trước/đặt cọc khi chưa nhận hàng.
                const netCents = Math.round(await this.getPoNetPayable(order, manager) * 100);
                const capCents = order.delivery_info?.short_close
                    ? netCents
                    : Math.max(netCents, Math.round(Number(order.total_amount || 0) * 100) - Math.round(Number(order.paid_amount || 0) * 100));
                if (amountCents > capCents) {
                    throw new BadRequestException('Số tiền vượt quá công nợ còn phải trả của PO.');
                }
            }
            const nextParentCents = Math.max(0, Math.round(Number(order.paid_amount || 0) * 100) + amountCents);

            const children = parent.child_pos ?? [];
            const childRows = children
                .map(child => locked.get(child.id))
                .filter((row): row is PurchaseOrder => Boolean(row))
                .sort((a, b) => Number(a.id) - Number(b.id));

            if (order.type === POType.POOLED && childRows.length > 0) {
                const appliedChildSplits: { po_id: number; poCode: string; amount: number }[] = [];
                const parentTotal = Number(order.total_amount || 0);
                const knownDeltas = pooledChildPaymentDeltas(amountCents, childRows, parentTotal, childAllocations);
                if (Array.isArray(childAllocations) && childAllocations.length > 0) {
                    for (const delta of knownDeltas ?? []) {
                        const row = childRows.find(r => r.id === delta.po_id);
                        if (!row) continue;
                        const nextChildCents = Math.max(0, Math.round(Number(row.paid_amount || 0) * 100) + delta.cents);
                        row.paid_amount = nextChildCents / 100;
                        await repo.save(row);
                        appliedChildSplits.push({
                            po_id: row.id,
                            poCode: row.po_code,
                            amount: delta.cents / 100,
                        });
                    }
                } else {
                    let shares;
                    if (knownDeltas) {
                        shares = knownDeltas;
                    } else {
                        const weights = await Promise.all(childRows.map(async child => ({
                            id: child.id,
                            po_code: child.po_code,
                            total_amount: Math.max(0, await this.getPoNetPayable(child, manager)),
                        })));
                        const outstandingCents = weights.reduce((sum, row) => sum + Math.round(row.total_amount * 100), 0);
                        if (amountCents > outstandingCents) {
                            throw new BadRequestException('Số tiền vượt quá công nợ phải trả của PO gộp.');
                        }
                        shares = distributePooledPaymentCents(amountCents, weights);
                    }
                    for (const share of shares) {
                        const row = childRows.find(r => r.id === share.po_id);
                        if (!row) continue;
                        const nextChildCents = Math.max(0, Math.round(Number(row.paid_amount || 0) * 100) + share.cents);
                        row.paid_amount = nextChildCents / 100;
                        await repo.save(row);
                        appliedChildSplits.push({
                            po_id: row.id,
                            poCode: row.po_code,
                            amount: share.cents / 100,
                        });
                    }
                }
                childAllocationsByRef.set(refKey, appliedChildSplits);
            } else if (order.parent_po_id) {
                const parentPo = locked.get(order.parent_po_id) || await repo.findOne({ where: { id: order.parent_po_id } });
                if (parentPo) {
                    parentPo.paid_amount = Math.max(0, Math.round(Number(parentPo.paid_amount || 0) * 100) + amountCents) / 100;
                    await repo.save(parentPo);
                }
            }
            order.paid_amount = nextParentCents / 100;
            await repo.save(order);
        }
        return { childAllocationsByRef };
    }

    async updatePayment(poCode: string, amount: number, manager?: EntityManager) {
        return this.updatePayments([{ code: poCode, amount }], manager);
    }

    async updatePaymentById(id: number, amount: number, manager?: EntityManager) {
        return this.updatePayments([{ id, amount }], manager);
    }

    // --- TÍNH TOÁN NPL VÀ BTP CẦN THIẾT CHO ĐƠN GIA CÔNG ---
    async getOutsourcingMaterials(poId: number) {
        const po = await this.poRepo.findOne({ where: { id: poId }, relations: ['items', 'items.product'] });
        if (!po || po.type !== POType.OUTSOURCING) return [];

        let mrpData: any[] = [];
        if (po.pfo_id) {
            const plan = await this.planRepo.findOne({ where: { id: po.pfo_id } });
            if (plan && Array.isArray(plan.mrp_data)) {
                mrpData = plan.mrp_data;
            }
        }

        // --- MỚI: Truy vấn danh sách Phiếu Xuất Kho (PXK) liên quan đến PO này ---
        // (Không lấy phiếu nháp DRAFT)
        const goodsIssues = await this.poRepo.manager.find('GoodsIssue', {
            where: { po_id: poId },
            relations: ['items']
        }) as any[];
        const validPXKs = goodsIssues.filter(gi => gi.status !== 'DRAFT');

        const materialNeeds = new Map<string, any>();

        for (const item of po.items) {
            if (item.product_id && item.product?.sku) {
                // 1. Lấy Vật tư NPL (từ BOM)
                const boms = await this.productsService.getBomByProductSku(item.product.sku);
                for (const bom of boms) {
                    if (bom.material) {
                        const matId = bom.material.id;
                        const needQty = Number(bom.quantity) * Number(item.quantity) * (1 + Number(bom.waste_percent || 0) / 100);
                        const usedQty = Number(bom.quantity) * Number(item.actual_quantity || 0) * (1 + Number(bom.waste_percent || 0) / 100);

                        let reserved_for_plan = false;
                        const mrpItem = mrpData.find(m => m.material_id === matId);
                        if (mrpItem && mrpItem.use_stock !== false) {
                            reserved_for_plan = true;
                        }

                        const key = `MAT_${matId}`;
                        if (materialNeeds.has(key)) {
                            const exist = materialNeeds.get(key);
                            exist.quantity += needQty;
                            exist.used_quantity += usedQty;
                            if (reserved_for_plan) exist.reserved_for_plan = true;
                        } else {
                            materialNeeds.set(key, {
                                type: 'MATERIAL',
                                material_id: matId,
                                code: bom.material.code,
                                name: bom.material.name,
                                unit: bom.material.unit,
                                quantity: needQty,
                                used_quantity: usedQty,
                                stock: Number(bom.material.quantity_in_stock || 0),
                                reserved_for_plan: reserved_for_plan
                            });
                        }
                    }
                }

                // 2. Lấy Bán Thành Phẩm (từ Components)
                const components = await this.poRepo.manager.find('ProductComponent', {
                    where: { parent_product: { id: item.product_id } },
                    relations: ['child_product']
                }) as any[];
                
                for (const comp of components) {
                    if (comp.child_product && comp.child_product.product_type === 'SEMI_FINISHED') {
                        const prodId = comp.child_product.id;
                        const needQty = Number(comp.quantity) * Number(item.quantity);
                        const usedQty = Number(comp.quantity) * Number(item.actual_quantity || 0);
                        
                        const key = `PROD_${prodId}`;
                        if (materialNeeds.has(key)) {
                            const exist = materialNeeds.get(key);
                            exist.quantity += needQty;
                            exist.used_quantity += usedQty;
                        } else {
                            materialNeeds.set(key, {
                                type: 'SEMI_FINISHED',
                                product_id: prodId,
                                code: comp.child_product.sku,
                                name: comp.child_product.name,
                                unit: comp.child_product.unit,
                                quantity: needQty,
                                used_quantity: usedQty,
                                stock: Number(comp.child_product.quantity_in_stock || 0),
                                reserved_for_plan: false
                            });
                        }
                    }
                }
            }
        }

        // 3. Lấy Bán Thành Phẩm được phối trộn & tạo ra từ các PO Gia công khác của cùng Lệnh SX (PFO)
        const btpMaterialMap = new Map<number | string, string[]>();

        if (po.pfo_id) {
            const siblingPos = await this.poRepo.find({
                where: { pfo_id: po.pfo_id, type: POType.OUTSOURCING }
            });
            for (const sib of siblingPos) {
                if (Array.isArray(sib.semi_finished_products)) {
                    for (const btp of sib.semi_finished_products) {
                        // Track components mixed into BTP
                        if (Array.isArray(btp.components)) {
                            for (const comp of btp.components) {
                                const cKey = comp.material_id || comp.material_code || comp.material_name;
                                if (cKey) {
                                    const existing = btpMaterialMap.get(cKey) || [];
                                    existing.push(btp.btp_name || btp.btp_code || 'BTP');
                                    btpMaterialMap.set(cKey, existing);
                                }
                            }
                        }

                        // Nếu BTP này được tạo từ PO khác và chuyển sang PO này (hoặc NCC này)
                        if (sib.id !== po.id) {
                            const isMatch = (!btp.target_po_id && !btp.target_vendor_id) ||
                                            (btp.target_po_id && Number(btp.target_po_id) === Number(po.id)) ||
                                            (btp.target_vendor_id && Number(btp.target_vendor_id) === Number(po.supplier_id));

                            if (isMatch) {
                                const btpKey = `BTP_RECIPE_${sib.id}_${btp.id || btp.btp_name}`;
                                materialNeeds.set(btpKey, {
                                    key: btpKey,
                                    type: 'SEMI_FINISHED',
                                    product_id: btp.product_id || null,
                                    code: btp.btp_code || `BTP-GC-${sib.id}`,
                                    name: btp.btp_name || btp.name || 'Bán thành phẩm gia công',
                                    unit: btp.unit || 'm',
                                    quantity: Number(btp.output_quantity || btp.quantity || 0),
                                    used_quantity: 0, // Tính năng sau
                                    stock: Number(btp.output_quantity || btp.quantity || 0),
                                    reserved_for_plan: true,
                                    from_po_id: sib.id,
                                    from_po_code: sib.po_code,
                                    from_stage: sib.note,
                                    formula_desc: Array.isArray(btp.components) ? btp.components.map((c: any) => `${c.quantity} ${c.unit || ''} ${c.material_name || ''}`).join(' + ') : ''
                                });
                            }
                        }
                    }
                }
            }
        }

        // Đánh dấu NPL nào đã được phối trộn trong BTP và gắn key định danh
        const result: any[] = [];
        const excludedList = Array.isArray(po.excluded_outsourcing_materials) ? po.excluded_outsourcing_materials : [];
        const savedCategories = po.outsourcing_delivery_info?.material_categories || {};

        for (const [key, item] of materialNeeds.entries()) {
            item.key = key;
            const matId = item.material_id;

            // Áp dụng Loại NPL đã lưu (nếu có)
            if (savedCategories[key]) {
                item.material_category = savedCategories[key];
            } else if (matId && savedCategories[`MAT_${matId}`]) {
                item.material_category = savedCategories[`MAT_${matId}`];
            } else if (item.product_id && savedCategories[`PROD_${item.product_id}`]) {
                item.material_category = savedCategories[`PROD_${item.product_id}`];
            }

            if (matId && btpMaterialMap.has(matId)) {
                item.mixed_in_btp = true;
                item.used_in_btp_names = btpMaterialMap.get(matId);
            } else if (item.code && btpMaterialMap.has(item.code)) {
                item.mixed_in_btp = true;
                item.used_in_btp_names = btpMaterialMap.get(item.code);
            }

            // Tính số lượng thực giao từ PXK
            let deliveredQty = 0;
            const pxks: { code: string; date: string; qty: number }[] = [];

            for (const gi of validPXKs) {
                if (gi.items && Array.isArray(gi.items)) {
                    for (const giItem of gi.items) {
                        const isMatch = (matId && Number(giItem.material_id) === Number(matId)) || 
                                        (item.product_id && Number(giItem.product_id) === Number(item.product_id));
                        if (isMatch) {
                            deliveredQty += Number(giItem.quantity || 0);
                            pxks.push({ code: gi.code, date: gi.issue_date, qty: Number(giItem.quantity || 0) });
                        }
                    }
                }
            }
            item.delivered_quantity = deliveredQty;
            item.pxks = pxks;

            // Kiểm tra danh sách loại bỏ của PO này
            if (!excludedList.includes(key) && !(matId && excludedList.includes(`MAT_${matId}`)) && !(item.product_id && excludedList.includes(`PROD_${item.product_id}`))) {
                result.push(item);
            }
        }

        return result;
    }
    // ------------------------------------------------------

    async remove(id: number, draftOnly = false) {
        return this.poRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(PurchaseOrder);
            const po = await repo.findOne({
                where: { id },
                lock: { mode: 'pessimistic_write' },
            });
            if (!po) throw new NotFoundException('PO không tồn tại');
            if (draftOnly && po.status !== POStatus.DRAFT) {
                throw new ConflictException('PO không còn ở trạng thái nháp');
            }

            await this.assertCanCancelOrRemovePo(po.id, po.po_code, manager);
            await repo.update({ parent_po_id: id }, { parent_po_id: null });
            return repo.delete(id);
        });
    }

    async batchDelete(ids: number[]) {
        let deletedCount = 0;
        const skipped: { id: number; po_code?: string; reason: string }[] = [];
        for (const id of ids) {
            const po = await this.poRepo.findOne({ where: { id }, select: { id: true, po_code: true, status: true } });
            if (!po || po.status !== POStatus.DRAFT) {
                skipped.push({ id, po_code: po?.po_code, reason: po ? 'PO không còn ở trạng thái nháp' : 'PO không tồn tại' });
                continue;
            }
            try {
                await this.remove(id, true);
                deletedCount++;
            } catch (error) {
                if (!(error instanceof BadRequestException || error instanceof NotFoundException || error instanceof ConflictException)) throw error;
                skipped.push({ id, po_code: po.po_code, reason: error.message });
            }
        }
        return { deletedCount, skipped };
    }

    async createGoodsReceipt(poId: number, data: any) {
        const pooledDirectReceiveError =
            'Không thể nhập kho trực tiếp cho đơn mua gộp; vui lòng nhập kho qua phiếu nhập của PO gộp.';
        const clientRequestId = normalizeClientRequestId(data?.client_request_id);
        if (!clientRequestId) {
            const po = await this.poRepo.findOne({ where: { id: Number(poId) } });
            if (po?.type === POType.POOLED) {
                throw new BadRequestException(pooledDirectReceiveError);
            }
            throw new BadRequestException('Cần client_request_id để nhập kho từ đơn mua');
        }
        const fingerprint = canonicalClientRequestFingerprint({
            poId: Number(poId),
            code: data.code ?? null,
            items: data.items ?? null,
            note: data.note ?? null,
            date: data.date ?? null,
            shipping_fee: data.shipping_fee ?? null,
            delivery_note_url: data.delivery_note_url ?? null,
        });

        return this.poRepo.manager.transaction(async (manager) => {
            const poItemRepo = manager.getRepository(PurchaseOrderItem);
            const grRepo = manager.getRepository<GoodsReceipt>('GoodsReceipt');
            await acquireClientRequestLock(manager, PO_RECEIPT_LOCK_NAMESPACE, clientRequestId, manager.connection?.options?.type);
            const existing = await grRepo.findOne({
                where: { client_request_id: clientRequestId },
                relations: ['items'],
            });
            if (existing) {
                if (existing.client_request_fingerprint !== fingerprint) {
                    throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu nhập kho khác');
                }
                return existing;
            }

            const { locked } = await this.lockPaymentOrders([{ id: poId }], manager, { lockReceiptPlan: true, includeSiblings: true });
            const po = locked.get(Number(poId));
            if (!po) throw new NotFoundException('PO not found');
            if (po.type === POType.POOLED) {
                throw new BadRequestException(pooledDirectReceiveError);
            }

            if (!PurchasingService.ALLOWED_RECEIPT_PO_STATUSES.includes(po.status)) {
                throw new BadRequestException(
                    `Không thể xác nhận nhập kho: PO đang ở trạng thái ${po.status} (chỉ cho phép khi PO ở trạng thái CONFIRMED, ORDERED hoặc PARTIAL_DELIVERED)`,
                );
            }

            const rawItems = Array.isArray(data?.items) ? data.items : [];
            if (rawItems.length === 0) {
                throw new BadRequestException('Danh sách hàng nhập kho không hợp lệ');
            }

            const poItems = po.items?.length
                ? po.items
                : typeof poItemRepo?.find === 'function'
                    ? await poItemRepo.find({ where: { purchase_order: { id: poId } }, relations: ['material', 'product'] })
                    : typeof poItemRepo?.findBy === 'function'
                        ? await poItemRepo.findBy({ purchase_order: { id: poId } })
                        : [];

            const existingReceipts = typeof grRepo?.find === 'function'
                ? await grRepo.find({
                    where: { po_id: poId, status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]) },
                    relations: ['items'],
                })
                : [];

            const returnedItems = typeof this.inventoryService.loadConfirmedReturnedPoItems === 'function'
                ? await this.inventoryService.loadConfirmedReturnedPoItems(poItems, manager, po)
                : [];
            const validatedItems = validatePoReceiptItems(po, poItems, existingReceipts, rawItems, returnedItems);
            const receiptItems = validatedItems.map((item) => ({
                ...(item.po_item_id !== undefined ? { po_item_id: item.po_item_id } : {}),
                material_id: item.material_id ?? null,
                product_id: item.product_id ?? null,
                quantity: item.quantity,
            }));

            const draft = await this.inventoryService.createDraftReceipt({
                po_id: po.id,
                code: data.code,
                items: receiptItems,
                note: data.note || `Nhập từ PO ${po.po_code}`,
            }, manager);
            await grRepo.update(draft.id, {
                client_request_id: clientRequestId,
                client_request_fingerprint: fingerprint,
            });

            await this.inventoryService.confirmReceipt(
                draft.id,
                {
                    actual_receive_date: data.date,
                    shipping_fee: data.shipping_fee,
                    delivery_note_url: data.delivery_note_url,
                },
                'KHO_NPL',
                undefined,
                manager,
            );

            return grRepo.findOneOrFail({ where: { id: draft.id }, relations: ['items'] });
        });
    }

    async renewPortalLink(id: number, repo = this.poRepo, saved?: PurchaseOrder) {
        const uuid = uuidv4();
        const result = await repo.createQueryBuilder().update()
            .set({ uuid, portal_issued_at: () => 'now()' }).where({ id })
            .returning(['portal_issued_at', 'status']).execute();
        if (!result.affected) throw new NotFoundException('Đơn hàng không tồn tại');
        if (saved) Object.assign(saved, { uuid, portal_issued_at: result.raw[0].portal_issued_at });
        return { uuid, expires_at: orderExpiry(result.raw[0]) };
    }

    private portalItems(manager: EntityManager, po: PurchaseOrder) {
        return manager.getRepository(PurchaseOrderItem).findBy({
            purchase_order: po.type === POType.POOLED
                ? { parent_po_id: po.id, status: Not(POStatus.CANCELLED) }
                : { id: po.id },
        });
    }

    async addQcExtra(id: number, itemId: number, count: number) {
        if (!Number.isSafeInteger(itemId) || itemId <= 0 || !Number.isInteger(count) || count < 1 || count > QC_LIMIT) {
            throw new BadRequestException('Mặt hàng hoặc số lượt mở thêm không hợp lệ');
        }
        return this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            const po = await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!po) throw new NotFoundException('Đơn hàng không tồn tại');
            const items = await this.portalItems(manager, po);
            if (!items.some(item => item.id === itemId)) throw new BadRequestException('Mặt hàng không hợp lệ');
            const info = po.outsourcing_delivery_info ?? {};
            info.qc_extra ??= {};
            info.qc_extra[itemId] = (info.qc_extra[itemId] ?? 0) + count;
            await orders.update(id, { outsourcing_delivery_info: info });
            return { item_id: itemId, qc_remaining: qcRemaining(info, itemId) };
        });
    }

    async getByUuid(uuid: string) {
        return this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            const po = await orders.findOne({ where: { uuid }, lock: { mode: 'pessimistic_read' } });
            if (!po) throw new NotFoundException('Đơn hàng không tồn tại hoặc link đã hết hạn');
            assertPortalActive(orderExpiry(po), Date.now());
            return this.portalOrder(orders, uuid);
        });
    }

    private async portalOrder(orders: Repository<PurchaseOrder>, uuid: string) {
        const po = await orders.findOne({
            where: { uuid },
            relations: ['supplier', 'items', 'items.product', 'items.material', 'items.print_design',
                'child_pos', 'child_pos.items', 'child_pos.items.product', 'child_pos.items.material', 'child_pos.items.print_design']
        });
        if (!po) throw new NotFoundException('Đơn hàng không tồn tại hoặc link đã hết hạn');
        return toSupplierPortalPo(po, false, this.filesService);
    }

    async supplierAction(uuid: string, action: SupplierAction) {
        let pfoId: number | null | undefined;
        const write = async (manager: EntityManager, po: PurchaseOrder) => {
            const orders = manager.getRepository(PurchaseOrder);
            const originalStatus = po.status;
            const inProgress = [POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED].includes(originalStatus);
            const items = await this.portalItems(manager, po);
            const info = po.outsourcing_delivery_info ?? {};
            const timestamp = new Date().toISOString();

            switch (action.action) {
                case 'CONFIRM':
                    if (originalStatus === POStatus.DRAFT) throw new BadRequestException(PO_DRAFT_NOT_SENT_MESSAGE);
                    if (originalStatus !== POStatus.SENT) throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                    po.status = POStatus.CONFIRMED;
                    info.confirmed_at = timestamp;
                    info.confirmed_note = action.note || null;
                    break;
                case 'REJECT':
                    if (originalStatus === POStatus.DRAFT) throw new BadRequestException(PO_DRAFT_NOT_SENT_MESSAGE);
                    if (originalStatus !== POStatus.SENT) throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                    await this.assertCanCancelOrRemovePo(po.id, po.po_code, manager);
                    await this.cleanupCancelledPODrafts(po, manager);
                    po.status = POStatus.CANCELLED;
                    info.rejection = { reason: action.reason || 'Không có lý do', rejected_at: timestamp, note: action.note || '' };
                    break;
                case 'UPDATE_PROGRESS': {
                    if (!inProgress) throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                    let completed = action.completed_qty ?? 0;
                    const updatedItems = [];
                    for (const progress of action.items ?? []) {
                        const item = items.find(item => item.id === progress.item_id);
                        if (!item) throw new BadRequestException('Mặt hàng không hợp lệ');
                        item.actual_quantity = (Number(item.actual_quantity) || 0) + progress.completed_qty;
                        item.actual_subtotal = item.actual_quantity * Number(item.unit_price || 0);
                        completed += progress.completed_qty;
                        updatedItems.push(item);
                    }
                    if (updatedItems.length) await manager.getRepository(PurchaseOrderItem).save(updatedItems);
                    info.progress_updates ??= [];
                    info.progress_updates.push({
                        completed_qty: completed, items: action.items ?? [],
                        note: action.note || '', photos: action.photos ?? [], timestamp,
                    });
                    if (originalStatus === POStatus.CONFIRMED) po.status = POStatus.ORDERED;
                    break;
                }
                case 'MARK_COMPLETED':
                    if (!inProgress) throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                    if (info.completed_at) {
                        throw new BadRequestException('Đơn hàng đã được báo hoàn thành trước đó');
                    }
                    info.completed_at = timestamp;
                    info.completion_note = action.note || '';
                    info.completion_photos = action.photos ?? [];
                    break;
                case 'SUBMIT_QC': {
                    if (originalStatus === POStatus.DRAFT || originalStatus === POStatus.CANCELLED) {
                        throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                    }
                    const selected = action.item_id === undefined ? items : items.filter(item => item.id === action.item_id);
                    if (!selected.length) throw new BadRequestException('Mặt hàng không hợp lệ');
                    if (selected.some(item => !qcRemaining(info, item.id))) {
                        throw new BadRequestException('Mặt hàng này đã gửi kết quả kiểm hàng tối đa 5 lần. Vui lòng liên hệ người phụ trách mua hàng để được mở thêm.');
                    }
                    const receipts = await manager.getRepository(GoodsReceipt).find({
                        where: { po_id: po.id, status: GoodsReceiptStatus.COMPLETED },
                        relations: ['items'],
                    });
                    const receivedItems = receipts.flatMap(receipt => receipt.items ?? []).filter(line => {
                        if (action.item_id === undefined && po.type !== POType.POOLED) return true;
                        if (action.item_id === undefined && line.po_item_id != null) return items.some(item => item.id === line.po_item_id);
                        if (line.po_item_id != null) return line.po_item_id === action.item_id;
                        const matches = items.filter(item => line.material_id != null
                            ? item.material_id === line.material_id
                            : line.product_id != null && item.product_id === line.product_id);
                        return matches.length === 1 && (action.item_id === undefined || matches[0].id === action.item_id);
                    });
                    const totalQuantity = receivedItems.length
                        ? receivedItems.reduce((sum, line) => sum + Math.round(Number(line.quantity) * 100), 0) / 100
                        : selected.reduce((sum, item) => sum + Math.round(Number(item.quantity) * 100), 0) / 100;
                    assertInspectionQuantities(totalQuantity, action.inspected_quantity, action.passed_quantity, action.defect_quantity);

                    const qcRepo = manager.getRepository('QualityInspection');
                    const inspectionDate = toBusinessDate(timestamp);
                    const code = await getInspectionCode(manager, `QC-SUP-${inspectionDate.slice(2).replace(/-/g, '')}-`);
                    await qcRepo.save(qcRepo.create({
                        code,
                        type: 'OUTSOURCING',
                        status: 'PENDING',
                        po_id: po.id,
                        supplier_id: po.supplier_id,
                        pfo_id: po.pfo_id,
                        total_quantity: totalQuantity,
                        inspected_quantity: action.inspected_quantity,
                        passed_quantity: action.passed_quantity,
                        defect_quantity: action.defect_quantity,
                        inspection_date: inspectionDate,
                        note: action.note ? `[NGC tự kiểm] ${action.note}` : '[NGC tự kiểm]',
                        inspector: po.supplier?.name || 'Nhà gia công',
                        created_at: new Date(),
                    }));
                    info.qc_submissions ??= {};
                    for (const item of selected) {
                        info.qc_submissions[item.id] = (info.qc_submissions[item.id] ?? 0) + 1;
                    }
                    await orders.update(po.id, { outsourcing_delivery_info: info });
                    break;
                }
            }

            if (action.action !== 'SUBMIT_QC') {
                const update = await orders.update({ id: po.id, status: originalStatus }, {
                    status: po.status, outsourcing_delivery_info: info,
                });
                if (update.affected !== 1) throw new BadRequestException('Trạng thái đơn hàng không hợp lệ');
                po.outsourcing_delivery_info = info;
            }
            pfoId = po.pfo_id;
            return this.portalOrder(orders, uuid);
        };

        const response = await this.poRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(PurchaseOrder);
            const po = await orders.findOne({ where: { uuid }, lock: { mode: 'pessimistic_write' } });
            if (!po) throw new NotFoundException('Đơn hàng không tồn tại');

            assertPortalActive(orderExpiry(po), Date.now());
            if ((action.action === 'UPDATE_PROGRESS' || action.action === 'SUBMIT_QC') && action.client_request_id) {
                return runPortalWrite(manager, ['supplier-po', po.id, po.uuid, action.action], action, undefined,
                    () => write(manager, po));
            }
            return write(manager, po);
        });
        if (pfoId) await this.planningService.checkAndUpdatePfoStatus(pfoId);
        return response;
    }

    // --- MỚI: TỔNG HỢP NHU CẦU MUA HÀNG (PO GỘP) ---
    async getPendingRequirements() {
        console.log('Start getPendingRequirements');
        try {
            // 1. Load tất cả Plan đang ở trạng thái CALCULATED
            const plans = await this.planningService.findAll();
            console.log('Found plans:', plans.length);
            const calcPlans = plans.filter(p => p.status === PfoStatus.DRAFT);
            console.log('Calc plans:', calcPlans.length);

            // 2. Load tất cả Item đã đặt hàng (Active)
            const allPoItems = await this.poItemRepo.find({ relations: ['purchase_order'] });
            console.log('Found PO items:', allPoItems.length);
            const activePoItems = allPoItems.filter(i => i.purchase_order && i.purchase_order.status !== 'CANCELLED');
            console.log('Active PO items:', activePoItems.length);

            const orderedQtyMap = new Map<string, number>(); // key: pfoId_type_idOrRef

            for (const item of activePoItems) {
                if (item.pfo_id) { // Chỉ quan tâm item có link đến Plan
                    // Nếu là Material
                    if (item.material_id) {
                        const key = `${item.pfo_id}_MAT_${item.material_id}`;
                        orderedQtyMap.set(key, (orderedQtyMap.get(key) || 0) + Number(item.quantity));
                    } else {
                        // Nếu là Outsourcing (Dựa vào Description match)
                        // Format: "StepName (SKU)"
                        const key = `${item.pfo_id}_OUT_${item.description}`;
                        orderedQtyMap.set(key, (orderedQtyMap.get(key) || 0) + Number(item.quantity));
                    }
                }
            }

            const pendingItems = [];

            for (const plan of calcPlans) {
                // A. Parse mrp_data (Material)
                let mrpResult = [];
                if (typeof plan.mrp_data === 'string') { try { mrpResult = JSON.parse(plan.mrp_data); } catch (e) { } }
                else { mrpResult = plan.mrp_data || []; }

                if (Array.isArray(mrpResult)) {
                    for (const item of mrpResult) {
                        const key = `${plan.id}_MAT_${item.material_id}`;
                        const ordered = orderedQtyMap.get(key) || 0;
                        const needed = Number(item.net_requirement || 0);
                        const remaining = needed - ordered;

                        if (remaining > 0) {
                            pendingItems.push({
                                type: 'MATERIAL',
                                pfo_id: plan.id,
                                plan_code: plan.code,
                                material_id: item.material_id, // Quan trọng
                                material_code: item.material_code,
                                material_name: item.material_name,
                                supplier_name: item.supplier_name,
                                unit: item.unit,
                                reference_price: item.reference_price,
                                needed_qty: needed,
                                ordered_qty: ordered,
                                remaining_qty: remaining,

                                description: item.material_name,
                                // --- MỚI: Truyền dữ liệu gốc/hao hụt ---
                                raw_quantity: item.gross_raw || 0,
                                wastage_rate: item.wastage_percent || 0,
                                total_quantity: item.gross_requirement || 0
                                // ---------------------------------------
                            });
                        }
                    }
                }

                // B. Parse outsourcing_data (Gia Công)
                let outResult = [];
                if (typeof plan.outsourcing_data === 'string') { try { outResult = JSON.parse(plan.outsourcing_data); } catch (e) { } }
                else { outResult = plan.outsourcing_data || []; }

                if (Array.isArray(outResult)) {
                    for (const item of outResult) {
                        const desc = `${item.step_name} (${item.product_sku})`;
                        const key = `${plan.id}_OUT_${desc}`;
                        const ordered = orderedQtyMap.get(key) || 0;
                        const needed = Number(item.quantity || 0);
                        const remaining = needed - ordered;

                        if (remaining > 0) {
                            pendingItems.push({
                                type: 'OUTSOURCING',
                                pfo_id: plan.id,
                                plan_code: plan.code,
                                material_id: null,
                                material_code: item.product_sku,
                                material_name: item.step_name, // Display as Name
                                supplier_name: item.supplier_name,
                                supplier_id: item.supplier_id, // Outsourcing often has Supplier ID
                                unit: 'Unit',
                                reference_price: item.unit_price,
                                needed_qty: needed,
                                ordered_qty: ordered,
                                remaining_qty: remaining,
                                description: desc // Quan trong để link PO
                            });
                        }
                    }
                }
            }

            return pendingItems;
        } catch (err) {
            console.error('Error in getPendingRequirements:', err);
            throw err;
        }
    }

    // --- MỚI: POOLED PO LOGIC ---

    async clearPooledPOs() {
        return this.poRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(PurchaseOrder);
            const pooledRows = typeof repo.find === 'function'
                ? await repo.find({
                    where: { type: POType.POOLED },
                    order: { id: 'ASC' },
                })
                : [];
            const pooledIds = pooledRows
                .map((p) => Number(p.id))
                .filter((id) => Number.isInteger(id) && id > 0);
            const linkedChildren = pooledIds.length > 0 && typeof repo.find === 'function'
                ? await repo.find({
                    where: { parent_po_id: In(pooledIds) },
                    order: { id: 'ASC' },
                })
                : [];

            const allPoIds = Array.from(
                new Set([
                    ...pooledIds,
                    ...linkedChildren
                        .map((c) => Number(c.id))
                        .filter((id) => Number.isInteger(id) && id > 0),
                ]),
            ).sort((a, b) => a - b);

            const lockedPooled: PurchaseOrder[] = [];
            for (const id of allPoIds) {
                const locked = await repo.findOne({
                    where: { id },
                    lock: { mode: 'pessimistic_write' },
                });
                if (locked && locked.type === POType.POOLED) {
                    lockedPooled.push(locked);
                }
            }

            for (const po of lockedPooled) {
                await this.assertCanCancelOrRemovePo(po.id, po.po_code, manager);
            }

            // Unlink all and delete pooled POs inside the same transaction
            await repo.update({ type: POType.MATERIAL }, { parent_po_id: null });
            await repo.update({ type: POType.OUTSOURCING }, { parent_po_id: null });
            return repo.delete({ type: POType.POOLED });
        });
    }

    // Lấy danh sách PO_NPL có thể gộp (chưa có parent_po_id)
    async getAvailableForPooling(type: POType = POType.MATERIAL) {
        const qb = this.poRepo.createQueryBuilder('po')
            .leftJoinAndSelect('po.supplier', 'supplier')
            .leftJoinAndSelect('po.items', 'items')
            .leftJoinAndSelect('items.material', 'material')
            .leftJoinAndSelect('po.pfo', 'pfo')
            .leftJoinAndSelect('pfo.sales_order', 'so')
            .leftJoinAndSelect('so.customer', 'customer')
            .where('po.type = :type', { type })
            .andWhere('po.status = :status', { status: POStatus.DRAFT })
            .andWhere('po.parent_po_id IS NULL')
            .orderBy('po.created_at', 'DESC');

        if (type === POType.OUTSOURCING) {
            // Không gộp các PO đã xuất kho NPL
            qb.andWhere('NOT EXISTS (SELECT 1 FROM goods_issues gi WHERE gi.po_id = po.id)');
        } else if (type === POType.MATERIAL) {
            // Không gộp các PO đã nhập kho (đáng lẽ chuyển status nhưng filter cho chắc)
            qb.andWhere('NOT EXISTS (SELECT 1 FROM goods_receipts gr WHERE gr.po_id = po.id)');
        }

        return qb.getMany();
    }

    // Tạo Pooled PO từ danh sách child PO IDs
    async createPooledPO(dto: { supplier_id: number, child_po_ids: number[] }) {
        if (!dto.child_po_ids || dto.child_po_ids.length === 0) {
            throw new BadRequestException('Vui lòng chọn ít nhất 1 PO');
        }
        await this.assertPoCatalogActive(dto.supplier_id, []);

        const sortedChildIds = Array.from(
            new Set(
                dto.child_po_ids
                    .map((id) => Number(id))
                    .filter((id) => Number.isSafeInteger(id) && id > 0),
            ),
        ).sort((a, b) => a - b);

        if (sortedChildIds.length === 0) {
            throw new NotFoundException('Không tìm thấy PO');
        }

        return this.poRepo.manager.transaction(async (manager) => {
            const repo = manager.getRepository(PurchaseOrder);

            // Khoá các PO nguồn theo id tăng dần (cùng thứ tự với clearPooledPOs/transitionPO)
            const childPos: PurchaseOrder[] = [];
            for (const childId of sortedChildIds) {
                const locked = await repo.findOne({
                    where: { id: childId },
                    lock: { mode: 'pessimistic_write' },
                });
                if (locked) childPos.push(locked);
            }

            if (childPos.length === 0 || childPos.length !== sortedChildIds.length) {
                throw new NotFoundException('Không tìm thấy PO');
            }

            // Kiểm tra lại sau khi khoá: chặn gộp trùng hoặc PO đã chuyển trạng thái
            const alreadyPooled = childPos.filter((p) => p.parent_po_id != null);
            if (alreadyPooled.length > 0) {
                const codes = alreadyPooled.map((p) => p.po_code || `#${p.id}`).join(', ');
                throw new ConflictException(`PO ${codes} đã được gộp vào PO khác`);
            }
            const invalidType = childPos.filter((p) => p.type === POType.POOLED);
            if (invalidType.length > 0) {
                const codes = invalidType.map((p) => p.po_code || `#${p.id}`).join(', ');
                throw new ConflictException(`PO ${codes} là PO gộp, không thể gộp tiếp`);
            }
            const nonDraft = childPos.filter((p) => p.status != null && p.status !== POStatus.DRAFT);
            if (nonDraft.length > 0) {
                const codes = nonDraft.map((p) => p.po_code || `#${p.id}`).join(', ');
                throw new ConflictException(`PO ${codes} không ở trạng thái nháp, không thể gộp`);
            }

            const suppliers = new Set(childPos.map(p => Number(p.supplier_id)).filter(Boolean));
            if (dto.supplier_id) suppliers.add(Number(dto.supplier_id));
            if (suppliers.size > 1) {
                throw new BadRequestException('Các PO con và PO gộp phải cùng nhà cung cấp.');
            }
            const supplierId = [...suppliers][0] ?? null;

            // Tính tổng tiền từ các child POs
            const totalAmount = Math.round(
                childPos.reduce((sum, p) => sum + Number(p.total_amount || 0), 0),
            );

            // --- MỚI: Merge các tab data từ child POs ---
            const mergedPackingMap = new Map<string, any>();
            let formCodeCounter = 1;
            for (const child of childPos) {
                if (Array.isArray(child.packing_list_details)) {
                    for (const p of child.packing_list_details) {
                        const nameKey = (p.material_name || '').trim().toLowerCase();
                        const idKey = p.material_id ? `id-${p.material_id}` : null;
                        const primaryKey = idKey || nameKey;
                        if (!primaryKey) continue;

                        let existing = (idKey && mergedPackingMap.get(idKey)) || (nameKey && mergedPackingMap.get(nameKey));
                        if (!existing) {
                            existing = {
                                id: Date.now() + Math.random(),
                                po_form_code: formCodeCounter++,
                                material_name: p.material_name,
                                material_id: p.material_id || null,
                                quantity: Number(p.quantity || 0),
                                n1: p.n1 ? String(p.n1) : '',
                                n2: p.n2 ? String(p.n2) : '',
                                c1: p.c1 ? String(p.c1) : '',
                                c2: p.c2 ? String(p.c2) : '',
                                g1: p.g1 ? String(p.g1) : '',
                                g2: p.g2 ? String(p.g2) : '',
                                odd: p.odd ? String(p.odd) : '',
                                border: p.border ? String(p.border) : '',
                                note: p.note || ''
                            };
                            if (idKey) mergedPackingMap.set(idKey, existing);
                            if (nameKey) mergedPackingMap.set(nameKey, existing);
                        } else {
                            existing.quantity = Number(existing.quantity || 0) + Number(p.quantity || 0);
                            if (p.n1) existing.n1 = String((Number(existing.n1) || 0) + Number(p.n1));
                            if (p.n2) existing.n2 = String((Number(existing.n2) || 0) + Number(p.n2));
                            if (p.c1) existing.c1 = String((Number(existing.c1) || 0) + Number(p.c1));
                            if (p.c2) existing.c2 = String((Number(existing.c2) || 0) + Number(p.c2));
                            if (p.g1) existing.g1 = String((Number(existing.g1) || 0) + Number(p.g1));
                            if (p.g2) existing.g2 = String((Number(existing.g2) || 0) + Number(p.g2));
                            if (p.odd) existing.odd = String((Number(existing.odd) || 0) + Number(p.odd));
                            if (p.border) existing.border = String((Number(existing.border) || 0) + Number(p.border));
                            if (p.note && (!existing.note || !existing.note.includes(p.note))) {
                                existing.note = existing.note ? `${existing.note}; ${p.note}` : p.note;
                            }
                        }
                    }
                }
            }
            const mergedPackingList = Array.from(new Set(mergedPackingMap.values()));

            // Lấy thông tin giao hàng từ PO con đầu tiên có dữ liệu
            const firstDeliveryInfo = childPos.find(p => p.delivery_info)?.delivery_info;
            const firstOutsourcingDeliveryInfo = childPos.find(p => p.outsourcing_delivery_info)?.outsourcing_delivery_info;

            const pooledPO = repo.create({
                po_code: `POOLED-${Date.now()}`,
                uuid: uuidv4(),
                type: POType.POOLED,
                supplier_id: supplierId,
                status: 'DRAFT' as any,
                total_amount: totalAmount,
                packing_list_details: mergedPackingList.length > 0 ? mergedPackingList : null,
                delivery_info: firstDeliveryInfo || null,
                outsourcing_delivery_info: firstOutsourcingDeliveryInfo
                    ? Object.fromEntries(Object.entries(firstOutsourcingDeliveryInfo)
                        .filter(([key]) => !['qc_submissions', 'qc_extra'].includes(key)))
                    : null,
                note: `Gộp ${childPos.length} PO: ${childPos.map(p => p.po_code).join(', ')}`
            });

            await repo.save(pooledPO);

            for (const child of childPos) {
                if (Number(child.supplier_id || 0) !== Number(supplierId)) {
                    await this.renewPortalLink(child.id, repo);
                }
            }
            // Link child POs to this Pooled PO
            await repo.update({ id: In(sortedChildIds) }, { parent_po_id: pooledPO.id, supplier_id: supplierId });

            return pooledPO;
        });
    }

    // Lấy aggregate view của Pooled PO
    async getPooledAggregate(pooledId: number) {
        const po = await this.poRepo.findOne({
            where: { id: pooledId },
            relations: ['child_pos', 'child_pos.items', 'child_pos.items.material', 'child_pos.items.product', 'child_pos.pfo', 'child_pos.pfo.sales_order', 'child_pos.pfo.sales_order.customer', 'supplier']
        });

        if (!po) throw new NotFoundException('Không tìm thấy PO');
        if (po.type !== POType.POOLED) throw new BadRequestException('PO này không phải Pooled PO');

        // Aggregate by material OR by product/description, AND unit_price (cùng giá gộp, khác giá tách dòng)
        const activeChildren = (po.child_pos || []).filter((c) => c.status !== POStatus.CANCELLED);
        const targetPoIds = Array.from(new Set([po.id, ...activeChildren.map((c) => c.id)]));
        const allReceipts = targetPoIds.length > 0 && typeof this.grRepo?.find === 'function'
            ? await this.grRepo.find({
                where: { po_id: In(targetPoIds), status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]) },
                relations: ['items'],
            })
            : [];
        const allChildItems = activeChildren.flatMap((c) => (c.items || []).map((it) => ({ childPoId: c.id, item: it })));
        const deliveredByPoItem = new Map<number, number>();
        const draftByPoItem = new Map<number, number>();
        for (const receipt of (allReceipts || [])) {
            const targetMap = receipt.status === GoodsReceiptStatus.DRAFT ? draftByPoItem : deliveredByPoItem;
            for (const ri of (receipt.items || [])) {
                const qty = Number(ri.quantity || 0);
                if (!qty) continue;
                if (ri.po_item_id != null) {
                    targetMap.set(ri.po_item_id, (targetMap.get(ri.po_item_id) || 0) + qty);
                } else if (ri.material_id || ri.product_id) {
                    const scope = receipt.po_id === po.id
                        ? allChildItems
                        : allChildItems.filter(x => x.childPoId === receipt.po_id);
                    const matches = scope.filter(x =>
                        (ri.material_id && x.item.material_id === ri.material_id) ||
                        (ri.product_id && x.item.product_id === ri.product_id),
                    );
                    if (matches.length === 1 && matches[0].item.id != null) {
                        const pid = matches[0].item.id;
                        targetMap.set(pid, (targetMap.get(pid) || 0) + qty);
                    }
                }
            }
        }
        const returnedItems = typeof this.inventoryService?.loadConfirmedReturnedPoItems === 'function'
            ? await this.inventoryService.loadConfirmedReturnedPoItems(allChildItems.map((x) => x.item))
            : [];
        for (const retItem of returnedItems || []) {
            const parent = retItem.purchase_return;
            if (
                !retItem.po_item_id ||
                !parent ||
                parent.return_type !== 'VENDOR_RETURN' ||
                !['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
            ) {
                continue;
            }
            const retQty = Number(retItem.quantity || 0);
            if (retQty > 0) {
                deliveredByPoItem.set(
                    retItem.po_item_id,
                    Math.max(0, (deliveredByPoItem.get(retItem.po_item_id) || 0) - retQty),
                );
            }
        }

        const itemMap = new Map<string, any>();

        for (const childPO of activeChildren) {
            for (const item of (childPO.items || [])) {
                // Khoá gồm mã hàng + đơn giá: cùng giá vẫn gộp, khác giá tách dòng
                const baseKey = item.material_id
                    ? `mat-${item.material_id}`
                    : item.product_id
                        ? `prod-${item.product_id}`
                        : `desc-${(item.description || 'unknown').trim()}`;
                const unitPrice = Number(item.unit_price || 0);
                const key = `${baseKey}::price-${Math.round(unitPrice * 100)}`;

                if (!itemMap.has(key)) {
                    itemMap.set(key, {
                        material_id: item.material_id || null,
                        material_name: item.material?.name || item.description || '-',
                        material_code: item.material?.code || null,
                        material_unit: item.material?.unit || '',
                        product_id: item.product_id || null,
                        product: item.product || null,
                        unit: item.material?.unit || '',
                        conversion_factor: item.material?.conversion_factor || 1,
                        purchase_unit: item.material?.purchase_unit || '',
                        unit_price: unitPrice,
                        total_ordered: 0,
                        total_subtotal: 0,
                        total_delivered: 0,
                        remaining: 0,
                        po_sources: [],
                        po_details: [] // Chi tiết từng PO con
                    });
                }

                const agg = itemMap.get(key);
                const itemDelivered = item.id != null
                    ? Math.round((deliveredByPoItem.get(item.id) || 0) * 1000) / 1000
                    : 0;
                const itemDraft = item.id != null
                    ? Math.round((draftByPoItem.get(item.id) || 0) * 1000) / 1000
                    : 0;
                const itemOrdered = Number(item.quantity || 0);
                const itemRemaining = Math.max(0, Math.round((itemOrdered - itemDelivered - itemDraft) * 1000) / 1000);
                agg.total_ordered += itemOrdered;
                agg.total_subtotal += Number(item.subtotal || 0);
                agg.total_delivered = Math.round((agg.total_delivered + itemDelivered) * 1000) / 1000;

                if (!agg.po_sources.includes(childPO.po_code)) {
                    agg.po_sources.push(childPO.po_code);
                }

                // Thêm chi tiết PO con cho expand UI
                agg.po_details.push({
                    po_code: childPO.po_code,
                    child_po_id: childPO.id,
                    po_item_id: item.id ?? null,
                    material_id: item.material_id || null,
                    product_id: item.product_id || null,
                    quantity: itemOrdered,
                    delivered: itemDelivered,
                    draft_quantity: itemDraft,
                    remaining: itemRemaining,
                    unit_price: unitPrice,
                    subtotal: Number(item.subtotal || 0)
                });
            }
        }

        // Calculate remaining
        for (const agg of itemMap.values()) {
            agg.remaining = Math.max(0, Math.round((agg.total_ordered - agg.total_delivered) * 1000) / 1000);
        }

        // Tự động tổng hợp chi tiết đóng gói (packing_list_details) từ các PO con
        const childPackingMap = new Map<string, any>();
        let packIdx = 1;
        for (const childPO of activeChildren) {
            if (Array.isArray(childPO.packing_list_details)) {
                for (const p of childPO.packing_list_details) {
                    const nameKey = (p.material_name || '').trim().toLowerCase();
                    const idKey = p.material_id ? `id-${p.material_id}` : null;
                    const primaryKey = idKey || nameKey;
                    if (!primaryKey) continue;

                    let cp = (idKey && childPackingMap.get(idKey)) || (nameKey && childPackingMap.get(nameKey));
                    if (!cp) {
                        cp = {
                            id: Date.now() + Math.random(),
                            po_form_code: packIdx++,
                            material_name: p.material_name,
                            material_id: p.material_id || null,
                            quantity: Number(p.quantity || 0),
                            n1: p.n1 ? String(p.n1) : '',
                            n2: p.n2 ? String(p.n2) : '',
                            c1: p.c1 ? String(p.c1) : '',
                            c2: p.c2 ? String(p.c2) : '',
                            g1: p.g1 ? String(p.g1) : '',
                            g2: p.g2 ? String(p.g2) : '',
                            odd: p.odd ? String(p.odd) : '',
                            border: p.border ? String(p.border) : '',
                            note: p.note || ''
                        };
                        if (idKey) childPackingMap.set(idKey, cp);
                        if (nameKey) childPackingMap.set(nameKey, cp);
                    } else {
                        cp.quantity = Number(cp.quantity || 0) + Number(p.quantity || 0);
                        if (p.n1) cp.n1 = String((Number(cp.n1) || 0) + Number(p.n1));
                        if (p.n2) cp.n2 = String((Number(cp.n2) || 0) + Number(p.n2));
                        if (p.c1) cp.c1 = String((Number(cp.c1) || 0) + Number(p.c1));
                        if (p.c2) cp.c2 = String((Number(cp.c2) || 0) + Number(p.c2));
                        if (p.g1) cp.g1 = String((Number(cp.g1) || 0) + Number(p.g1));
                        if (p.g2) cp.g2 = String((Number(cp.g2) || 0) + Number(p.g2));
                        if (p.odd) cp.odd = String((Number(cp.odd) || 0) + Number(p.odd));
                        if (p.border) cp.border = String((Number(cp.border) || 0) + Number(p.border));
                        if (p.note && (!cp.note || !cp.note.includes(p.note))) {
                            cp.note = cp.note ? `${cp.note}; ${p.note}` : p.note;
                        }
                    }
                }
            }
        }
        const aggregatedPackingList = Array.from(new Set(childPackingMap.values()));

        return {
            pooled_po: {
                id: po.id,
                po_code: po.po_code,
                supplier: po.supplier,
                total_amount: po.total_amount,
                child_count: po.child_pos?.length || 0,
                child_pos: po.child_pos,
                packing_list_details: po.packing_list_details
            },
            aggregated_items: Array.from(itemMap.values()),
            aggregated_packing_list: aggregatedPackingList
        };
    }
    // ----------------------------

    // --- SUPPLIER PORTAL ---
    async getSupplierPortalData(uuid: string) {
        const supplier = await this.poRepo.manager.findOne('Supplier', { where: { uuid } }) as any;
        if (!supplier) throw new NotFoundException('Không tìm thấy Supplier hoặc link đã hết hạn');
        assertPortalActive(supplierExpiry(supplier.portal_issued_at), Date.now());

        const pos = await this.poRepo.find({
            where: { supplier_id: supplier.id, status: Not(POStatus.DRAFT) },
            relations: ['items', 'items.product', 'items.material', 'child_pos', 'child_pos.items', 'child_pos.items.product', 'child_pos.items.material'],
            order: { created_at: 'DESC' }
        });

        // Lấy thông tin QC (Module Kiểm tra chất lượng) liên quan đến Supplier này
        const qcLogs = await this.poRepo.manager.find('QualityInspection', {
            where: { supplier_id: supplier.id },
            order: { created_at: 'DESC' } as any
        });

        return toSupplierPortalDashboard(supplier, pos, qcLogs);
    }

    async getSupplierPortalOutsourcingMaterials(uuid: string, poId: number) {
        const supplier = await this.poRepo.manager.findOne('Supplier', { where: { uuid } }) as any;
        if (!supplier) throw new NotFoundException('Không tìm thấy Supplier hoặc link đã hết hạn');
        assertPortalActive(supplierExpiry(supplier.portal_issued_at), Date.now());

        const po = await this.poRepo.findOne({
            where: { id: Number(poId), supplier_id: supplier.id, status: Not(POStatus.DRAFT) }
        });
        if (!po) {
            throw new NotFoundException('Không tìm thấy đơn mua hàng hoặc đơn không thuộc nhà cung cấp này');
        }

        const materials = await this.getOutsourcingMaterials(Number(poId));
        return Array.isArray(materials)
            ? materials.map(toSupplierPortalOutsourcingMaterial)
            : materials;
    }
}
