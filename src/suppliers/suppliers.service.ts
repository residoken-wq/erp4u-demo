import { randomUUID } from 'crypto';
import { supplierExpiry } from '../common/portal-links';
import { Injectable, NotFoundException, BadRequestException, ConflictException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, Not } from 'typeorm';
import { Supplier, SupplierType } from './supplier.entity';
import { SupplierMaterial } from './supplier-material.entity';
import { ProductRouting } from '../products/product-routing.entity';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { CatalogActor, removeCatalogRecord, setCatalogActive, stripCatalogActiveFlag } from '../common/utils/catalog-delete.util';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { CostFormulasService } from '../inventory/cost-formula/cost-formulas.service';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission } from '../auth/rbac-assert.helper';
import { parseOptionalBusinessDate } from '../common/routing-price-validity';

@Injectable()
export class SuppliersService {
    constructor(
        @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
        @InjectRepository(SupplierMaterial) private supplierMaterialRepo: Repository<SupplierMaterial>,
        @InjectRepository(ProductRouting) private routingRepo: Repository<ProductRouting>,
        @InjectRepository(Material) private materialRepo: Repository<Material>,
        @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturns: Pick<PurchaseReturnsService, 'getSupplierPurchaseBalances'>,
        @Optional() @Inject(forwardRef(() => CostFormulasService)) private costFormulasService?: CostFormulasService,
        @InjectRepository(Product) private productRepo?: Repository<Product>,
        @Optional() private readonly permCacheService?: PermissionCacheService,
    ) { }

    // --- HÀM CRUD CƠ BẢN (KHÔNG THỂ THIẾU) ---

    async create(data: any) {
        if (!String(data?.code ?? '').trim()) throw new BadRequestException('Vui lòng nhập mã nhà cung cấp');
        if (!String(data?.name ?? '').trim()) throw new BadRequestException('Vui lòng nhập tên nhà cung cấp');
        try {
            const { uuid, portal_issued_at, portal_expires_at, ...fields } = data;
            return await this.supplierRepo.save(this.supplierRepo.create(fields));
        } catch (error) {
            const db = error?.driverError ?? error;
            if (db?.code === '23505' && (!db.detail || /\(code\)/.test(db.detail))) {
                throw new ConflictException('Mã nhà cung cấp đã tồn tại');
            }
            throw error;
        }
    }
    async findAll(options?: { includeInactive?: boolean; types?: string | string[]; lite?: boolean }) {
        const qb = this.supplierRepo.createQueryBuilder('s')
            .select(['s.id', 's.code', 's.name', 's.type', 's.phone', 's.email', 's.address', 's.note', 's.created_at', 's.uuid', 's.portal_issued_at', 's.is_active', 's.legal_name', 's.tax_code'])
            .orderBy('s.created_at', 'DESC');
        if (!options?.includeInactive) {
            qb.where('s.is_active = :active', { active: true });
        }
        if (options?.types !== undefined) {
            const types = (Array.isArray(options.types) ? options.types : [options.types])
                .flatMap(value => String(value ?? '').split(','))
                .map(type => type.trim());
            const validTypes: string[] = Object.values(SupplierType);
            if (!types.length || types.some(type => !validTypes.includes(type))) {
                throw new BadRequestException('Loại nhà cung cấp không hợp lệ');
            }
            qb.andWhere('s.type IN (:...types)', { types });
        }
        if (options?.lite) return (await qb.getMany()).map(e => ({ ...e, portal_expires_at: supplierExpiry(e.portal_issued_at) }));

        qb
            .leftJoin('s.transactions', 't', 't.type = :type AND t.status = :paymentStatus AND t.is_external_order = false', {
                type: 'EXPENSE', paymentStatus: 'COMPLETED',
            })
            .addSelect('SUM(CASE WHEN t.reference_code LIKE :poPrefix OR t.reference_code LIKE :bulkPrefix THEN t.amount ELSE 0 END)', 'paid_po')
            .addSelect('SUM(CASE WHEN t.reference_code IS NULL OR (t.reference_code NOT LIKE :poPrefix AND t.reference_code NOT LIKE :bulkPrefix) THEN t.amount ELSE 0 END)', 'paid_other')
            .groupBy('s.id')
            .setParameter('poPrefix', 'PO-%')
            .setParameter('bulkPrefix', 'BULK-PO-%');

        const { entities, raw } = await qb.getRawAndEntities();

        const debtBySupplier = await this.purchaseDebtInCents();
        const paymentsBySupplier = new Map(raw.map(row => [row.s_id, row]));
        return entities.map(e => {
            const r = paymentsBySupplier.get(e.id);
            return {
                ...e,
                portal_expires_at: supplierExpiry(e.portal_issued_at),
                debt: (debtBySupplier.get(e.id) ?? 0) / 100,
                paid_po: r ? Math.abs(Number(r.paid_po)) : 0,
                paid_other: r ? Math.abs(Number(r.paid_other)) : 0
            };
        });
    }
    private async purchaseDebtInCents() {
        const balances = await this.purchaseReturns.getSupplierPurchaseBalances();
        const debtBySupplier = new Map<number, number>();
        for (const order of balances) {
            if (order.supplier_id == null) continue;
            const id = Number(order.supplier_id);
            debtBySupplier.set(id, (debtBySupplier.get(id) ?? 0) + Math.round(order.remaining * 100));
        }
        return debtBySupplier;
    }

    async findOne(id: number) {
        const supplier = await this.supplierRepo.findOne({
            where: { id },
            relations: ['price_list', 'price_list.material', 'routings', 'routings.product']
        });
        if (!supplier) throw new NotFoundException('Not found');
        const debtBySupplier = await this.purchaseDebtInCents();
        return { ...supplier, debt: (debtBySupplier.get(Number(supplier.id)) ?? 0) / 100 };
    }
    async renewPortalLink(id: number) {
        const uuid = randomUUID();
        const result = await this.supplierRepo.createQueryBuilder().update()
            .set({ uuid, portal_issued_at: () => 'now()' }).where({ id })
            .returning(['portal_issued_at']).execute();
        if (!result.affected) throw new NotFoundException('Không tìm thấy nhà cung cấp');
        return { uuid, expires_at: supplierExpiry(result.raw[0].portal_issued_at) };
    }

    async update(id: number, data: any) {
        // DEL-SOFT: is_active chỉ đổi qua deactivate/reactivate (có ghi nhật ký)
        // Công nợ và số dư tín dụng chỉ đổi qua chứng từ; bỏ qua số đang hiển thị mà form gửi kèm.
        const { debt: _debt, credit_balance: _credit, uuid, portal_issued_at, portal_expires_at, ...clean } = stripCatalogActiveFlag(data) as any;
        if (Object.keys(clean).length > 0) await this.supplierRepo.update(id, clean);
        return this.findOne(id);
    }
    async remove(id: number, actor?: CatalogActor | null, reason?: string | null) {
        return removeCatalogRecord<Supplier>({
            repo: this.supplierRepo,
            id: Number(id),
            module: 'PURCHASE',
            notFoundMessage: 'Nhà cung cấp không tồn tại',
            subject: (s) => `Nhà cung cấp ${s.code || `#${s.id}`}`,
            references: (s) => [
                { entity: 'PurchaseOrder', where: { supplier_id: s.id }, label: 'đơn mua hàng' },
                { entity: 'PurchaseReturn', where: { supplier_id: s.id }, label: 'phiếu trả hàng NCC' },
                { entity: 'Transaction', where: { supplier_id: s.id }, label: 'phiếu thu/chi' },
                { entity: 'SupplierTransaction', where: { supplier_id: s.id }, label: 'giao dịch công nợ NCC' },
                { entity: 'GoodsIssue', where: { supplier_id: s.id }, label: 'phiếu xuất gia công' },
                { entity: 'SupplierStock', where: { supplier_id: s.id }, label: 'tồn gửi NCC' },
                { entity: 'OutsourcingAssignment', where: { supplier_id: s.id }, label: 'giao việc gia công' },
                { entity: 'GoodsIssueItem', where: { supplier_id: s.id }, label: 'phiếu xuất gia công' },
                { entity: 'ProductionOrderIssueAllocation', where: { supplier_id: s.id }, label: 'cấp phát sản xuất' },
                { entity: 'QualityInspection', where: { supplier_id: s.id }, label: 'phiếu kiểm tra chất lượng' },
                { entity: 'PrintSample', where: { supplier_id: s.id }, label: 'mẫu in' },
                { entity: 'ProductionFulfillmentOrder', where: { vendor_id: s.id }, label: 'lệnh PFO' },
                { entity: 'PfoMilestone', where: { vendor_id: s.id }, label: 'lệnh PFO' },
                { entity: 'PfoMaterialRequirement', where: { supplier_id: s.id }, label: 'lệnh PFO' },
                { entity: 'WorkOrderStep', where: { supplier_id: s.id }, label: 'công đoạn lệnh sản xuất' },
                { entity: 'ProductRouting', where: { supplier_id: s.id }, label: 'quy trình gia công sản phẩm' },
            ],
            snapshot: (s) => ({ code: s.code }),
            actor,
            reason,
        });
    }

    async setActive(id: number, active: boolean, actor?: CatalogActor | null, reason?: string | null) {
        return setCatalogActive<Supplier>({
            repo: this.supplierRepo,
            id: Number(id),
            active,
            module: 'PURCHASE',
            notFoundMessage: 'Nhà cung cấp không tồn tại',
            subject: (s) => `nhà cung cấp ${s.code || `#${s.id}`}`,
            actor,
            reason,
        });
    }

    /**
     * Khóa các dòng NCC theo id tăng dần. Thứ tự khóa chung khi giao dịch chạm cả NCC và PO:
     * NCC trước, sau đó PO theo id tăng dần — gọi hàm này trước khi khóa PO.
     */
    async lockSuppliers(supplierIds: Array<number | null | undefined>, manager: EntityManager) {
        const ids = [...new Set(supplierIds.map(Number).filter(id => Number.isInteger(id) && id > 0))]
            .sort((a, b) => a - b);
        const repo = manager.getRepository(Supplier);
        for (const id of ids) {
            await repo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        }
    }

    async adjustDebt(supplierId: number, delta: number, manager?: EntityManager) {
        if (!supplierId || !Number.isFinite(Number(delta))) return null;
        const repo = manager ? manager.getRepository(Supplier) : this.supplierRepo;
        const supplier = await repo.findOne({
            where: { id: supplierId },
            ...(manager ? { lock: { mode: 'pessimistic_write' } } : {}),
        });
        if (!supplier) return null;
        supplier.debt = Math.max(
            0,
            Math.round((Number(supplier.debt || 0) + Number(delta) + Number.EPSILON) * 100) / 100,
        );
        return repo.save(supplier);
    }


    // --- LOGIC GIÁ NPL ---
    async addMaterialPrice(supplierId: number, data: any) {
        const { material_id, price, valid_from, valid_to, is_preferred } = data;

        let record = await this.supplierMaterialRepo.findOne({
            where: { supplier: { id: supplierId }, material: { id: material_id } }
        });

        if (record) {
            record.price = price;
            if (valid_from) record.valid_from = valid_from;
            if (valid_to) record.valid_to = valid_to;
            record.is_preferred = is_preferred;
        } else {
            record = this.supplierMaterialRepo.create({
                supplier: { id: supplierId },
                material: { id: material_id },
                price: price,
                valid_from: valid_from,
                valid_to: valid_to,
                is_preferred: is_preferred
            });
        }

        const saved = await this.supplierMaterialRepo.save(record);

        if (is_preferred) {
            let shouldUpdateCostPrice = true;
            if (this.costFormulasService) {
                const material = await this.materialRepo.findOne({ where: { id: material_id } });
                const categoryId = material
                    ? await this.costFormulasService.resolveCategoryIdForItem(material as any)
                    : null;
                const activeVersion = await this.costFormulasService.resolveEffectiveVersion(
                    'MATERIAL_PURCHASE',
                    categoryId,
                );
                if (activeVersion) {
                    const currentCost = Number(material?.cost_price ?? 0);
                    shouldUpdateCostPrice = currentCost === 0;
                }
            }
            if (shouldUpdateCostPrice) {
                await this.materialRepo.update(material_id, { cost_price: price });
            }
        }
        return saved;
    }

    // --- FIX: THÊM HÀM XÓA GIÁ NPL ---
    async deleteMaterialPrice(id: number) {
        return this.supplierMaterialRepo.delete(id);
    }


    // --- LOGIC GIÁ CHUNG (cho ManufacturersPage) ---
    async addSupplierPrice(data: any, user?: any) {
        const { supplierId, itemId, itemType, productId, price, isPreferred, validFrom, validTo, confirmRouting } = data || {};

        const numericPrice = Number(price);
        if (!supplierId || !itemId || !price || !Number.isFinite(numericPrice) || numericPrice <= 0) {
            throw new BadRequestException('Thiếu thông tin bắt buộc hoặc giá không hợp lệ (supplierId, itemId, price).');
        }

        if (itemType === 'MATERIAL') {
            // Xử lý thông qua hàm chuyên biệt (Upsert)
            return this.addMaterialPrice(supplierId, {
                material_id: itemId, price: numericPrice, valid_from: validFrom, valid_to: validTo, is_preferred: isPreferred
            });

        } else if (itemType === 'PROCESS') {
            if (!productId) {
                throw new BadRequestException('Vui lòng chọn sản phẩm áp dụng.');
            }

            const supId = Number(supplierId);
            const procId = Number(itemId);
            const prodId = Number(productId);
            const confirmed = Boolean(confirmRouting);
            const { validFrom: routingValidFrom, validTo: routingValidTo } = this.parseRoutingValidity(validFrom, validTo);

            return this.routingRepo.manager.transaction(async (manager) => {
                const txRoutingRepo = manager.getRepository(ProductRouting);
                const txProductRepo = manager.getRepository(Product);
                const txProcessRepo = manager.getRepository<{ id: number; name?: string }>('Process'); // theo tên entity: tránh import chéo gói PRODUCTION
                const txSupplierRepo = manager.getRepository(Supplier);

                const product = await txProductRepo.findOne({
                    where: { id: prodId },
                    ...(confirmed ? { lock: { mode: 'pessimistic_write' as const } } : {}),
                });
                if (!product) {
                    throw new NotFoundException('Sản phẩm không tồn tại.');
                }

                const process = await txProcessRepo.findOne({ where: { id: procId } });
                if (!process) {
                    throw new NotFoundException('Công đoạn không tồn tại.');
                }

                const supplier = await txSupplierRepo.findOne({ where: { id: supId } });
                if (!supplier) {
                    throw new NotFoundException('Nhà gia công không tồn tại.');
                }

                const productName = product.name || product.sku || `SP #${prodId}`;
                const processName = process.name || `Công đoạn #${procId}`;

                const routings = await txRoutingRepo.find({
                    where: {
                        product_id: prodId,
                        process_id: procId,
                    },
                    relations: ['supplier'],
                    order: { id: 'ASC' },
                });

                const getRoutingSupplierId = (r: ProductRouting): number | null => {
                    const raw = r.supplier_id ?? r.supplier?.id ?? null;
                    return raw == null ? null : Number(raw);
                };

                // 1. Có dòng (supplier, product, process) => cập nhật cost như cũ (không kiểm PRODUCT:update)
                const ownRouting = routings.find((r) => getRoutingSupplierId(r) === supId);
                if (ownRouting) {
                    ownRouting.cost = numericPrice;
                    ownRouting.valid_from = routingValidFrom;
                    ownRouting.valid_to = routingValidTo;
                    return txRoutingRepo.save(ownRouting);
                }

                // 2. Có dòng (product, process) với supplier_id IS NULL
                const unassignedRouting = routings.find((r) => getRoutingSupplierId(r) === null);
                if (unassignedRouting) {
                    await assertPermission(
                        user,
                        this.permCacheService,
                        'PRODUCT',
                        'update',
                        `Công đoạn ${processName} của sản phẩm ${productName} chưa gắn xưởng. Cần người có quyền sửa sản phẩm thêm công đoạn này trong Sản phẩm → Quy trình trước.`,
                    );
                    if (!confirmed) {
                        throw new ConflictException({
                            code: 'ROUTING_STEP_UNASSIGNED',
                            productName,
                            processName,
                            message: `Công đoạn ${processName} của sản phẩm ${productName} chưa gắn xưởng gia công.`,
                        });
                    }
                    unassignedRouting.supplier_id = supId;
                    unassignedRouting.supplier = { id: supId } as Supplier;
                    unassignedRouting.cost = numericPrice;
                    unassignedRouting.valid_from = routingValidFrom;
                    unassignedRouting.valid_to = routingValidTo;
                    if (!unassignedRouting.step_name) {
                        unassignedRouting.step_name = processName;
                    }
                    return txRoutingRepo.save(unassignedRouting);
                }

                // 4. Công đoạn đã có nhưng gắn xưởng khác => không đổi, không tạo trùng (kể cả khi confirmRouting = true)
                if (routings.length > 0) {
                    const otherRouting = routings[0];
                    const otherSupplierId = getRoutingSupplierId(otherRouting);
                    let currentSupplierName = otherRouting.supplier?.name;
                    if (!currentSupplierName && otherSupplierId != null) {
                        const otherSupplier = await txSupplierRepo.findOne({ where: { id: otherSupplierId } });
                        currentSupplierName = otherSupplier?.name;
                    }
                    currentSupplierName = currentSupplierName || `Xưởng #${otherSupplierId ?? '?'}`;
                    throw new ConflictException({
                        code: 'ROUTING_STEP_OTHER_SUPPLIER',
                        productName,
                        processName,
                        currentSupplierName,
                        message: `Công đoạn ${processName} của sản phẩm ${productName} đang giao cho xưởng ${currentSupplierName}. Đổi xưởng trong Sản phẩm → Quy trình.`,
                    });
                }

                // 3. Sản phẩm chưa có công đoạn này (không dòng nào cho product+process)
                await assertPermission(
                    user,
                    this.permCacheService,
                    'PRODUCT',
                    'update',
                    `Sản phẩm ${productName} chưa có công đoạn ${processName}. Cần người có quyền sửa sản phẩm thêm công đoạn này trong Sản phẩm → Quy trình trước.`,
                );

                const productRoutings = (await txRoutingRepo.find({
                    where: { product_id: prodId },
                    select: ['id', 'step_order'],
                })) || [];
                const maxStepOrder = productRoutings.reduce(
                    (max, r) => Math.max(max, Number(r.step_order) || 0),
                    0,
                );
                const stepOrder = maxStepOrder + 1;

                if (!confirmed) {
                    throw new ConflictException({
                        code: 'ROUTING_STEP_MISSING',
                        productName,
                        processName,
                        stepOrder,
                        message: `Sản phẩm ${productName} chưa có công đoạn ${processName} trong quy trình sản phẩm.`,
                    });
                }

                const newRouting = txRoutingRepo.create({
                    product_id: prodId,
                    process_id: procId,
                    supplier_id: supId,
                    step_name: process.name,
                    cost: numericPrice,
                    valid_from: routingValidFrom,
                    valid_to: routingValidTo,
                    step_order: stepOrder,
                    is_required: true,
                });
                return txRoutingRepo.save(newRouting);
            }).catch(async (error) => {
                // PostgreSQL aborts the failed transaction. Read only after rollback.
                const failure = error?.driverError ?? error;
                if (!confirmed || failure?.code !== '23505' ||
                    (failure.constraint && failure.constraint !== 'UQ_product_routings_product_process')) {
                    throw error;
                }
                const existing = await this.routingRepo.findOne({
                    where: { product_id: prodId, process_id: procId },
                });
                if (!existing) throw error;
                // Người khác vừa tạo dòng (product, process): áp giá/xưởng như nhánh "đã có" nếu cùng xưởng.
                if (existing.supplier_id != null && Number(existing.supplier_id) === supId) {
                    existing.cost = numericPrice;
                    existing.valid_from = routingValidFrom;
                    existing.valid_to = routingValidTo;
                    return this.routingRepo.save(existing);
                }
                throw new ConflictException('Công đoạn của sản phẩm vừa được người khác lưu với xưởng khác. Tải lại rồi thử lại.');
            });
        }

        throw new BadRequestException('Invalid itemType');
    }


    private parseRoutingValidity(validFrom: unknown, validTo: unknown): { validFrom: string | null; validTo: string | null } {
        let from: string | null;
        let to: string | null;
        try {
            from = parseOptionalBusinessDate(validFrom);
            to = parseOptionalBusinessDate(validTo);
        } catch {
            throw new BadRequestException('Thời hạn giá phải có định dạng YYYY-MM-DD hợp lệ.');
        }
        if (from && to && from > to) {
            throw new BadRequestException('Ngày bắt đầu hiệu lực phải nhỏ hơn hoặc bằng ngày hết hạn.');
        }
        return { validFrom: from, validTo: to };
    }

    private async findSupplierRouting(supplierId: number, routingId: number): Promise<ProductRouting> {
        const sId = Number(supplierId);
        const rId = Number(routingId);
        if (!Number.isInteger(sId) || !Number.isInteger(rId)) {
            throw new BadRequestException('Mã xưởng hoặc dòng định tuyến không hợp lệ.');
        }
        const routing = await this.routingRepo.findOne({ where: { id: rId }, relations: ['product', 'process'] });
        if (!routing || Number(routing.supplier_id) !== sId) {
            throw new NotFoundException('Dòng định tuyến không tồn tại hoặc không thuộc xưởng này.');
        }
        return routing;
    }

    // Sửa giá + thời hạn trên đúng dòng định tuyến của xưởng (không đổi xưởng/công đoạn/sản phẩm)
    async updateSupplierRouting(supplierId: number, routingId: number, data: any) {
        const routing = await this.findSupplierRouting(supplierId, routingId);
        const numericPrice = Number(data?.price);
        if (data?.price === undefined || data?.price === null || data?.price === '' || !Number.isFinite(numericPrice) || numericPrice <= 0) {
            throw new BadRequestException('Giá không hợp lệ (phải lớn hơn 0).');
        }
        const { validFrom, validTo } = this.parseRoutingValidity(data?.validFrom, data?.validTo);
        routing.cost = numericPrice;
        routing.valid_from = validFrom;
        routing.valid_to = validTo;
        return this.routingRepo.save(routing);
    }

    // Gỡ xưởng khỏi công đoạn của sản phẩm: giữ dòng quy trình (công đoạn vẫn thuộc sản phẩm),
    // chỉ bỏ supplier/giá/thời hạn — giống trạng thái "công đoạn chưa gắn xưởng" mà addSupplierPrice đã hỗ trợ.
    async removeSupplierRouting(supplierId: number, routingId: number, user?: any) {
        const routing = await this.findSupplierRouting(supplierId, routingId);
        const productName = routing.product?.name || routing.product?.sku || `SP #${routing.product_id}`;
        const processName = routing.process?.name || routing.step_name || `Công đoạn #${routing.process_id}`;
        await assertPermission(
            user,
            this.permCacheService,
            'PRODUCT',
            'update',
            `Gỡ xưởng khỏi công đoạn ${processName} của sản phẩm ${productName} cần quyền sửa sản phẩm.`,
        );
        routing.supplier_id = null as any;
        routing.supplier = null as any;
        routing.cost = 0;
        routing.valid_from = null;
        routing.valid_to = null;
        await this.routingRepo.save(routing);
        return { success: true, id: routing.id };
    }

    async checkPrice(supplierId: number, processId: number) { return { price: 0 }; }

    // --- MỚI: LẤY LỊCH SỬ GIAO DỊCH (CHI TIỀN) CỦA NCC ---
    async getTransactions(supplierId: number) {
        // Vì Transaction import Supplier, nên SupplierService không thể import TransactionService/Repo trực tiếp dễ dàng (cyclic).
        // Tuy nhiên, ta có thể dùng QueryBuilder hoặc inject forwardRef nếu cần.
        // Ở đây đơn giản nhất là dùng Relation 'transactions' đã định nghĩa ở Entity Supplier.

        const supplier = await this.supplierRepo.findOne({
            where: { id: supplierId },
            relations: ['transactions', 'transactions.category'],
            order: { transactions: { date: 'DESC', created_at: 'DESC' } } as any
        });

        if (!supplier) throw new NotFoundException('Supplier not found');
        return supplier.transactions || [];
    }
}
