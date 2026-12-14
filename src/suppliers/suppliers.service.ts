import { Injectable, NotFoundException, BadRequestException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, Not } from 'typeorm';
import { Supplier } from './supplier.entity';
import { SupplierMaterial } from './supplier-material.entity';
import { ProductRouting } from '../products/product-routing.entity';
import { Material } from '../materials/material.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { CatalogActor, removeCatalogRecord, setCatalogActive, stripCatalogActiveFlag } from '../common/utils/catalog-delete.util';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
import { CostFormulasService } from '../inventory/cost-formula/cost-formulas.service';

@Injectable()
export class SuppliersService {
    constructor(
        @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
        @InjectRepository(SupplierMaterial) private supplierMaterialRepo: Repository<SupplierMaterial>,
        @InjectRepository(ProductRouting) private routingRepo: Repository<ProductRouting>,
        @InjectRepository(Material) private materialRepo: Repository<Material>,
        @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturns: Pick<PurchaseReturnsService, 'getSupplierPurchaseBalances'>,
        @Optional() @Inject(forwardRef(() => CostFormulasService)) private costFormulasService?: CostFormulasService,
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
    async addSupplierPrice(data: any) {
        const { supplierId, itemId, itemType, productId, price, isPreferred, validFrom, validTo } = data;

        if (!supplierId || !itemId || !price) {
            throw new BadRequestException('Missing required fields: supplierId, itemId, price');
        }

        if (itemType === 'MATERIAL') {
            // Xử lý thông qua hàm chuyên biệt (Upsert)
            return this.addMaterialPrice(supplierId, {
                material_id: itemId, price, valid_from: validFrom, valid_to: validTo, is_preferred: isPreferred
            });

        } else if (itemType === 'PROCESS') {
            // LOGIC XỬ LÝ GIÁ GIA CÔNG (Sản phẩm + Công đoạn)

            // FIX: Dùng quan hệ process_id (itemId) và supplier_id
            const existingRouting = await this.routingRepo.findOne({
                where: {
                    supplier: { id: supplierId },
                    product: { id: productId || null },
                    process: { id: itemId } // Dùng quan hệ process đã fix ở Bước 1
                }
            });

            // Tương tự, nếu không tồn tại thì báo lỗi (chờ người dùng định nghĩa routing)
            if (!existingRouting) throw new NotFoundException('Vui lòng định nghĩa quy trình sản phẩm trước khi thêm giá gia công.');

            existingRouting.cost = price;
            // Cập nhật các trường ngày nếu Entity ProductRouting có
            // existingRouting.valid_from = validFrom;
            // existingRouting.valid_to = validTo; 
            return this.routingRepo.save(existingRouting);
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
