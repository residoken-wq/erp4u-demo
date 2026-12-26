import { Injectable, NotFoundException, BadRequestException, ConflictException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, Not } from 'typeorm';
import { Supplier } from './supplier.entity';
import { SupplierMaterial } from './supplier-material.entity';
import { ProductRouting } from '../products/product-routing.entity';
import { Product } from '../products/product.entity';
import { Process } from '../processes/process.entity';
import { Material } from '../materials/material.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { CatalogActor, removeCatalogRecord, setCatalogActive, stripCatalogActiveFlag } from '../common/utils/catalog-delete.util';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { CostFormulasService } from '../inventory/cost-formula/cost-formulas.service';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission } from '../auth/rbac-assert.helper';

@Injectable()
export class SuppliersService {
    constructor(
        @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
        @InjectRepository(SupplierMaterial) private supplierMaterialRepo: Repository<SupplierMaterial>,
        @InjectRepository(ProductRouting) private routingRepo: Repository<ProductRouting>,
        @InjectRepository(Material) private materialRepo: Repository<Material>,
        @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturns: Pick<PurchaseReturnsService, 'getSupplierPurchaseBalances'>,
        @Optional() @Inject(forwardRef(() => CostFormulasService)) private costFormulasService?: CostFormulasService,
        @Optional() @InjectRepository(Process) private processRepo?: Repository<Process>,
        @Optional() @InjectRepository(Product) private productRepo?: Repository<Product>,
        @Optional() private readonly permCacheService?: PermissionCacheService,
    ) { }

    // --- HÀM CRUD CƠ BẢN (KHÔNG THỂ THIẾU) ---

    async create(data: any) { return this.supplierRepo.save(this.supplierRepo.create(data)); }
    async findAll(options?: { includeInactive?: boolean }) {
        const qb = this.supplierRepo.createQueryBuilder('s')
            .leftJoin('s.transactions', 't', 't.type = :type', { type: 'EXPENSE' })
            .select(['s.id', 's.code', 's.name', 's.type', 's.phone', 's.email', 's.address', 's.note', 's.created_at', 's.uuid', 's.is_active'])
            .addSelect('SUM(CASE WHEN t.reference_code LIKE :poPrefix OR t.reference_code LIKE :bulkPrefix THEN t.amount ELSE 0 END)', 'paid_po')
            .addSelect('SUM(CASE WHEN t.reference_code IS NULL OR (t.reference_code NOT LIKE :poPrefix AND t.reference_code NOT LIKE :bulkPrefix) THEN t.amount ELSE 0 END)', 'paid_other')
            .groupBy('s.id')
            .orderBy('s.created_at', 'DESC') // Note: Order by in group by might require s.created_at in select
            .setParameter('poPrefix', 'PO-%')
            .setParameter('bulkPrefix', 'BULK-PO-%');
        // DEL-SOFT: mặc định ẩn nhà cung cấp đã ngừng sử dụng
        if (!options?.includeInactive) {
            qb.where('s.is_active = :active', { active: true });
        }

        const { entities, raw } = await qb.getRawAndEntities();

        const balances = await this.purchaseReturns.getSupplierPurchaseBalances();
        const debtBySupplier = new Map<number, number>();
        for (const order of balances) {
            if (order.supplier_id == null) continue;
            const id = Number(order.supplier_id);
            debtBySupplier.set(id, (debtBySupplier.get(id) ?? 0) + Math.round(order.remaining * 100));
        }
        const paymentsBySupplier = new Map(raw.map(row => [row.s_id, row]));
        return entities.map(e => {
            const r = paymentsBySupplier.get(e.id);
            return {
                ...e,
                debt: (debtBySupplier.get(e.id) ?? 0) / 100,
                paid_po: r ? Math.abs(Number(r.paid_po)) : 0,
                paid_other: r ? Math.abs(Number(r.paid_other)) : 0
            };
        });
    }
    async findOne(id: number) {
        const supplier = await this.supplierRepo.findOne({
            where: { id },
            relations: ['price_list', 'price_list.material', 'routings', 'routings.product']
        });
        if (!supplier) throw new NotFoundException('Not found');
        return supplier;
    }
    async update(id: number, data: any) {
        // DEL-SOFT: is_active chỉ đổi qua deactivate/reactivate (có ghi nhật ký)
        const clean = stripCatalogActiveFlag(data);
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

            const runInTx = async <T>(fn: (manager: EntityManager) => Promise<T>): Promise<T> => {
                if (typeof this.routingRepo?.manager?.transaction === 'function') {
                    return this.routingRepo.manager.transaction(fn);
                }
                const fallbackManager = {
                    getRepository: (entity: any) => {
                        if (entity === ProductRouting || entity === 'ProductRouting') return this.routingRepo;
                        if (entity === Product || entity === 'Product') return this.productRepo;
                        if (entity === Process || entity === 'Process') return this.processRepo;
                        if (entity === Supplier || entity === 'Supplier') return this.supplierRepo;
                        return null;
                    },
                } as unknown as EntityManager;
                return fn(fallbackManager);
            };

            return runInTx(async (manager) => {
                const txRoutingRepo = manager.getRepository(ProductRouting);
                const txProductRepo = manager.getRepository(Product);
                const txProcessRepo = manager.getRepository(Process);
                const txSupplierRepo = manager.getRepository(Supplier);

                const product = txProductRepo
                    ? await txProductRepo.findOne({
                        where: { id: prodId },
                        ...(confirmed ? { lock: { mode: 'pessimistic_write' as const } } : {}),
                    })
                    : null;
                if (!product) {
                    throw new NotFoundException('Sản phẩm không tồn tại.');
                }

                const process = txProcessRepo
                    ? await txProcessRepo.findOne({ where: { id: procId } })
                    : null;
                if (!process) {
                    throw new NotFoundException('Công đoạn không tồn tại.');
                }

                const supplier = txSupplierRepo
                    ? await txSupplierRepo.findOne({ where: { id: supId } })
                    : null;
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

                // 1. Có dòng (supplier, product, process) => cập nhật cost như cũ
                const ownRouting = routings.find((r) => getRoutingSupplierId(r) === supId);
                if (ownRouting) {
                    ownRouting.cost = numericPrice;
                    return txRoutingRepo.save(ownRouting);
                }

                // 2. Có dòng (product, process) với supplier_id IS NULL
                const unassignedRouting = routings.find((r) => getRoutingSupplierId(r) === null);
                if (unassignedRouting) {
                    if (!confirmed) {
                        throw new ConflictException({
                            code: 'ROUTING_STEP_UNASSIGNED',
                            productName,
                            processName,
                            message: `Công đoạn ${processName} của sản phẩm ${productName} chưa gắn xưởng gia công.`,
                        });
                    }
                    await assertPermission(
                        user,
                        this.permCacheService,
                        'PRODUCT',
                        'update',
                        'Bạn không có quyền sửa quy trình sản phẩm (cần quyền PRODUCT:update) để gán xưởng gia công.',
                    );
                    unassignedRouting.supplier_id = supId;
                    unassignedRouting.supplier = { id: supId } as Supplier;
                    unassignedRouting.cost = numericPrice;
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
                    if (!currentSupplierName && otherSupplierId != null && txSupplierRepo) {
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
                if (!confirmed) {
                    throw new ConflictException({
                        code: 'ROUTING_STEP_MISSING',
                        productName,
                        processName,
                        message: `Sản phẩm ${productName} chưa có công đoạn ${processName} trong quy trình sản phẩm.`,
                    });
                }

                await assertPermission(
                    user,
                    this.permCacheService,
                    'PRODUCT',
                    'update',
                    'Bạn không có quyền sửa quy trình sản phẩm (cần quyền PRODUCT:update) để thêm công đoạn vào quy trình.',
                );

                const productRoutings = await txRoutingRepo.find({
                    where: { product_id: prodId },
                    select: ['id', 'step_order'],
                });
                const maxStepOrder = productRoutings.reduce(
                    (max, r) => Math.max(max, Number(r.step_order) || 0),
                    0,
                );
                const newRouting = txRoutingRepo.create({
                    product_id: prodId,
                    process_id: procId,
                    supplier_id: supId,
                    step_name: process.name,
                    cost: numericPrice,
                    step_order: maxStepOrder + 1,
                    is_required: true,
                });
                return txRoutingRepo.save(newRouting);
            });
        }

        throw new BadRequestException('Invalid itemType');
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
