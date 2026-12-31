import { randomCodeSuffix } from '../common/utils/document-code.util';
import { allocateSuggestionStock, suggestionOrders } from './suggestion-lines';
import { SystemService } from '../system/system.service';
import { calculatePurchaseAmountByVatBasis, getPurchaseVatBasis } from '../purchasing/purchase-vat-basis.util';
import { EXPORTED_DELIVERY_STATUSES, isExportedDeliveryStatus } from '../sales/delivery-status';
import { getOpenDeliveryQuantities } from '../sales/delivery-quantities';
import { Injectable, BadRequestException, NotFoundException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { ProductionFulfillmentOrder, PfoStatus } from './pfo.entity';
import { PfoMaterialRequirement } from './pfo-material-requirement.entity';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import { SalesOrderItem, BookingStatus } from '../sales/sales-order-item.entity';
import { Product } from '../products/product.entity';
import { ProductsService } from '../products/products.service';
import { MaterialsService } from '../materials/materials.service';
import { PurchaseOrder, POType, POStatus } from '../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import { InventoryService } from '../inventory/inventory.service';
import { PurchaseReturnsService } from '../inventory/purchase-returns.service';
// import { MrpCalculationService } from './mrp-calculation.service';
import { GanttService } from './gantt.service';
import { WorkOrder, WorkOrderStatus } from '../production/work-order.entity';
// Phiếu xuất NPL thuộc gói INVENTORY — truy vấn theo tên entity để không import chéo gói (module-boundaries).
const GOODS_ISSUE_ENTITY = 'GoodsIssue';
const GOODS_ISSUE_DRAFT = 'DRAFT';

import { PfoQcRecord } from './pfo-qc-record.entity';

@Injectable()
export class PlanningService {
    constructor(
        @InjectRepository(ProductionFulfillmentOrder) private planRepo: Repository<ProductionFulfillmentOrder>,
        @InjectRepository(PfoQcRecord) private historyRepo: Repository<PfoQcRecord>,
        @InjectRepository(SalesOrder) private orderRepo: Repository<SalesOrder>,
        @InjectRepository(SalesOrderItem) private orderItemRepo: Repository<SalesOrderItem>,
        @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
        @InjectRepository(PurchaseOrderItem) private poItemRepo: Repository<PurchaseOrderItem>,
        @InjectRepository(WorkOrder) private woRepo: Repository<WorkOrder>,
        private productsService: ProductsService,
        private materialsService: MaterialsService,
        @Inject(forwardRef(() => InventoryService)) private inventoryService: InventoryService,
        private ganttService: GanttService,
        @Optional() @Inject(forwardRef(() => PurchaseReturnsService)) private purchaseReturnsService?: PurchaseReturnsService,
        @Optional() private systemService?: SystemService,
    ) { }

    async getSuggestion() {
        const rawOrders = await this.orderRepo.find({
            where: {
                status: In([
                    SalesOrderStatus.SO_PENDING,
                    SalesOrderStatus.SO_CONFIRMED,
                    SalesOrderStatus.SAMPLE_APPROVED,
                    SalesOrderStatus.DEPOSITED,
                ]),
            },
            relations: ['customer', 'items', 'items.product', 'deliveries', 'deliveries.items', 'pfos'],
            order: { delivery_date: 'ASC' }
        });
        const orders = suggestionOrders(rawOrders, false);

        const stocks = await this.inventoryService.getAllStocks();
        const stockMap = new Map<string, number>();
        // Build stock map for ALL warehouses (excluding KHO_MAU)
        const stockMapAll = new Map<string, number>();

        stocks.forEach(s => {
            if (s.item_type === 'PRODUCT' && s.warehouse_code === 'KHO_TP') {
                const key = String(s.item_id);
                stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
            }
            if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                const key = String(s.item_id);
                stockMapAll.set(key, (stockMapAll.get(key) || 0) + Number(s.quantity));
            }
        });

        const enrichedOrders = [];
        for (const o of orders) {
            let canFulfill = true;
            let totalItems = 0;

            const enrichedItems = [];
            const usedStock = new Map<string, number>();
            for (const item of o.items) {
                let stock = 0;
                let totalStock = 0;
                let availableStock = 0;
                const product = item.product;
                const approvedBooking = Number(product?.approved_booking_stock || 0);
                const bookingStock = Number(product?.booking_stock || 0);
                
                if (product) {
                    if (product.product_type === 'COMBO') {
                        const components = await this.productsService.getComboComponents(product.sku);
                        if (components && components.length > 0) {
                            let minStockTp = Infinity;
                            let minStockAll = Infinity;
                            let minAvailableAll = Infinity;
                            for (const c of components) {
                                if (c.child_product) {
                                    const childId = String(c.child_product.id);
                                    const childStockTp = stockMap.get(childId) || 0;
                                    const childStockAll = stockMapAll.get(childId) || 0;
                                    const childApproved = Number(c.child_product.approved_booking_stock || 0);
                                    const childAvailable = Math.max(0, childStockAll - childApproved);
                                    
                                    const reqQty = Number(c.quantity) || 1;
                                    
                                    const possibleTp = Math.floor(childStockTp / reqQty);
                                    const possibleAll = Math.floor(childStockAll / reqQty);
                                    const possibleAvailable = Math.floor(childAvailable / reqQty);
                                    
                                    if (possibleTp < minStockTp) minStockTp = possibleTp;
                                    if (possibleAll < minStockAll) minStockAll = possibleAll;
                                    if (possibleAvailable < minAvailableAll) minAvailableAll = possibleAvailable;
                                }
                            }
                            stock = minStockTp === Infinity ? 0 : minStockTp;
                            totalStock = minStockAll === Infinity ? 0 : minStockAll;
                            availableStock = minAvailableAll === Infinity ? 0 : minAvailableAll;
                        }
                    } else {
                        stock = stockMap.get(String(product.id)) || 0;
                        totalStock = stockMapAll.get(String(product.id)) || 0;
                        availableStock = Math.max(0, totalStock - approvedBooking);
                    }
                }
                availableStock = allocateSuggestionStock(usedStock, item.sku || product?.sku, item.quantity, availableStock);
                totalItems++;
                if (availableStock < Number(item.quantity)) canFulfill = false;
                
                enrichedItems.push({
                    ...item,
                    available_stock_tp: stock,
                    total_stock: totalStock,
                    approved_booking_stock: approvedBooking,
                    booking_stock: bookingStock,
                    available_stock: availableStock,
                });
            }

            if (!o.customer_name && o.customer) {
                o.customer_name = o.customer.name;
            }
            const has_pending_export = o.deliveries && o.deliveries.some((d: any) => d.status === 'PENDING_EXPORT');
            enrichedOrders.push({ 
                ...o, 
                deliveries: o.deliveries?.map(({ items, ...delivery }) => delivery),
                items: enrichedItems, 
                can_fulfill_stock: (totalItems > 0 && canFulfill),
                has_pending_export 
            });
        }

        return enrichedOrders;
    }

    async createPlan(data: any) {
        const orders = await this.orderRepo.find({ where: { order_code: In(data.orderCodes) } });
        if (!orders.length) throw new BadRequestException('Không tìm thấy đơn hàng');

        const plan = this.planRepo.create({
            code: data.code, name: data.name, start_date: data.start_date, end_date: data.end_date, status: PfoStatus.DRAFT
        });
        const saved = await this.planRepo.save(plan);
        await this.orderRepo.update({ id: In(orders.map(o => o.id)) }, { status: SalesOrderStatus.PLANNED as any });
        return saved;
    }

    async findOne(id: number) {
        return this.planRepo.findOne({
            where: { id },
            relations: [
                'sales_order',
                'sales_order.items',
                'sales_order.items.product',
                'sales_order.items.product.components',
                'sales_order.items.product.components.child_product',
                'sales_order.items.product.components.child_product.boms',
                'sales_order.items.product.components.child_product.boms.material',
                'sales_order.items.product.boms',
                'sales_order.items.product.boms.material'
            ]
        });
    }

    // --- Delegate to MrpCalculationService ---
    async calculateMaterialNeeds(planId: number, force: boolean = false) {
        // return this.mrpCalculationService.calculateMaterialNeeds(planId, force);
        throw new Error("Obsolete method");
    }

    async saveAnalysis(id: number, mrpData: any, outsourcingData: any, logisticsData: any) {
        const plan = await this.planRepo.findOneBy({ id });
        if (!plan) throw new NotFoundException();

        // 1. Tạo bản ghi history trước khi lưu
        const lastVersion = await this.historyRepo.findOne({
            where: { pfo_id: id },
            order: { version: 'DESC' }
        });
        const currentVersion = lastVersion ? lastVersion.version + 1 : 1;
        
        const history = this.historyRepo.create({
            pfo_id: id,
            version: currentVersion,
            changes_summary: { type: 'MRP_SAVE', description: 'Lưu kết quả MRP / Phân bổ thủ công' },
            snapshot_data: {
                mrp_data: mrpData,
                outsourcing_data: outsourcingData,
                logistics_data: logisticsData,
                gantt_config: plan.gantt_config
            },
            created_by: 'User' // Ideally from req.user
        });
        await this.historyRepo.save(history);

        // 2. Cập nhật Kế hoạch
        plan.mrp_data = mrpData;
        plan.outsourcing_data = outsourcingData;
        if (logisticsData) plan.logistics_data = logisticsData;
        await this.planRepo.save(plan);

        // 3. Cập nhật tồn kho (reserved stock)
        if (Array.isArray(mrpData)) {
            const materialIds = mrpData.map(item => item.material_id).filter(Boolean);
            if (materialIds.length > 0) {
                await this.updateMaterialReservedStock(materialIds);
            }
        }

        return { message: 'Đã lưu kết quả phân tích', version: currentVersion };
    }

    async updateMaterialReservedStock(materialIds: number[]) {
        if (!materialIds.length) return;
        const activePlans = await this.planRepo.find({
            where: { status: In([PfoStatus.DRAFT, PfoStatus.DRAFT, PfoStatus.MATERIAL_PREP, PfoStatus.WAITING_VENDOR, PfoStatus.IN_PRODUCTION]) }
        });
        
        const reservedMap = new Map<number, number>();
        materialIds.forEach(id => reservedMap.set(id, 0));

        for (const p of activePlans) {
            if (Array.isArray(p.mrp_data)) {
                for (const item of p.mrp_data) {
                    if (item.material_id && materialIds.includes(item.material_id)) {
                        const useStock = item.use_stock !== false;
                        if (useStock) {
                            const gross = Number(item.gross_requirement) || 0;
                            const net = Number(item.net_requirement) || 0;
                            const reserved = Math.max(0, gross - net);
                            const actualReserved = Math.min(reserved, Number(item.available_stock || 0));
                            reservedMap.set(item.material_id, (reservedMap.get(item.material_id) || 0) + actualReserved);
                        }
                    }
                }
            }
        }

        for (const [matId, reserved] of reservedMap.entries()) {
            await this.materialsService.materialRepo.update(matId, { reserved_stock: reserved });
        }
    }

    // S04 tạo PO gia công trực tiếp, chưa lưu định mức PFO. Dùng cùng BOM với modal xuất kho.
    private async outsourcingRequirement(pfoId: number, field: 'material_id' | 'product_id', targetId: number) {
        const orders = await this.poRepo.find({
            where: { pfo_id: pfoId, type: POType.OUTSOURCING },
            relations: ['items', 'items.product'],
        });
        let quantity = 0;
        let material: { code: string; name: string } | undefined;
        for (const order of orders) {
            if (order.status === POStatus.CANCELLED) continue;
            for (const item of order.items) {
                if (!item.product?.sku || (item.pfo_id != null && item.pfo_id !== pfoId)) continue;
                if (field === 'product_id') {
                    if (!item.product_id) continue;
                    const components = await this.poRepo.manager.find<{
                        quantity: number;
                        parent_product: { id: number };
                        child_product: { id: number; sku: string; name: string; product_type: string };
                    }>('ProductComponent', {
                        where: { parent_product: { id: item.product_id }, child_product: { id: targetId } },
                        relations: ['child_product'],
                    });
                    for (const component of components) {
                        const child = component.child_product;
                        if (child?.id !== targetId || child.product_type !== 'SEMI_FINISHED') continue;
                        material = { code: child.sku, name: child.name };
                        quantity += Number(component.quantity) * Number(item.quantity);
                    }
                    continue;
                }
                const bom = await this.productsService.getBomByProductSku(item.product.sku);
                for (const row of bom) {
                    if (row.material?.id !== targetId) continue;
                    material = row.material;
                    quantity += Number(row.quantity) * Number(item.quantity) * (1 + Number(row.waste_percent ?? 0) / 100);
                }
            }
        }
        if (!material || !Number.isFinite(quantity) || quantity <= 0) return null;
        return this.planRepo.manager.getRepository(PfoMaterialRequirement).create({
            pfo_id: pfoId, [field]: targetId, material_code: material.code, material_name: material.name,
            planned_quantity: quantity, actual_order_quantity: quantity,
        });
    }

    async requestAdditionalMaterial(planId: number, data: { material_id?: number; product_id?: number; requested_qty?: number; quantity?: number; note?: string }) {
        const id = Number(planId);
        if (!Number.isInteger(id) || id <= 0 || id > 2147483647) {
            throw new BadRequestException('ID Lệnh SX không hợp lệ');
        }
        const numeric = (value: unknown) => typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN;
        const isProduct = data?.product_id != null;
        if (isProduct === (data?.material_id != null)) {
            throw new BadRequestException('Cần cung cấp đúng một ID nguyên phụ liệu hoặc bán thành phẩm');
        }
        const field = isProduct ? 'product_id' : 'material_id';
        const targetId = numeric(data[field]);
        if (!Number.isInteger(targetId) || targetId <= 0 || targetId > 2147483647) {
            throw new BadRequestException(isProduct ? 'ID bán thành phẩm không hợp lệ' : 'ID nguyên phụ liệu không hợp lệ');
        }
        if (data.note != null && (typeof data.note !== 'string' || data.note.includes('\0'))) {
            throw new BadRequestException('Ghi chú không hợp lệ');
        }
        const requestedQty = numeric(data.requested_qty ?? data.quantity);
        if (!Number.isFinite(requestedQty) || requestedQty <= 0) {
            throw new BadRequestException('Số lượng bổ sung phải lớn hơn 0');
        }

        const plan = await this.planRepo.findOne({
            where: { id },
            relations: ['material_requirements'],
        });
        if (!plan) throw new NotFoundException('Lệnh SX không tồn tại');

        const noteSuffix = data?.note ? `Bổ sung: ${requestedQty} - ${data.note}` : `Bổ sung: ${requestedQty}`;

        const requirements = Array.isArray(plan.material_requirements) ? plan.material_requirements : [];
        const matches = (row: { material_id?: number; product_id?: number }) =>
            numeric(row?.[field]) === targetId && (!isProduct || row.material_id == null);
        let reqItem = requirements.find(matches) ?? null;
        const reqRepo = this.planRepo?.manager?.getRepository?.(PfoMaterialRequirement);

        let mrpData: any[] = [];
        if (typeof plan.mrp_data === 'string') {
            try {
                const parsed = JSON.parse(plan.mrp_data);
                if (Array.isArray(parsed)) mrpData = parsed;
            } catch (e) { }
        } else if (Array.isArray(plan.mrp_data)) {
            mrpData = plan.mrp_data;
        }

        const mrpItem = mrpData.find(matches);
        // S04 có thể đã lưu yêu cầu bổ sung của loại còn lại.
        if (!reqItem && !mrpItem && !requirements.some(r => r?.[field] != null) && plan.mrp_data == null) {
            reqItem = await this.outsourcingRequirement(id, field, targetId);
        }
        if (!reqItem && !mrpItem) {
            throw new BadRequestException(isProduct
                ? 'Bán thành phẩm này không nằm trong định mức, không thể bổ sung theo cách này.'
                : 'NPL này không nằm trong định mức, không thể bổ sung theo cách này.');
        }

        const increment = (value: unknown) => {
            const total = numeric(value ?? 0) + requestedQty;
            if (!Number.isFinite(total)) throw new BadRequestException('Số lượng định mức không hợp lệ');
            return total;
        };
        if (mrpItem) {
            mrpItem.net_requirement = increment(mrpItem.net_requirement);
            mrpItem.gross_requirement = increment(mrpItem.gross_requirement);
            if (data.note) {
                if (mrpItem.note != null && typeof mrpItem.note !== 'string') {
                    throw new BadRequestException('Ghi chú định mức không hợp lệ');
                }
                mrpItem.note = (mrpItem.note ? mrpItem.note + ' | ' : '') + noteSuffix;
            }
        }
        if (reqItem) {
            reqItem.actual_order_quantity = increment(reqItem.actual_order_quantity ?? reqItem.planned_quantity);
            reqItem.planned_quantity = increment(reqItem.planned_quantity);
            reqItem.note = (reqItem.note ? reqItem.note + ' | ' : '') + noteSuffix;
            if (reqRepo && typeof reqRepo.save === 'function') {
                await reqRepo.save(reqItem);
            } else {
                await this.planRepo.save(plan);
            }
        }

        if (mrpItem) {
            plan.mrp_data = mrpData;
            await this.planRepo.save(plan);
        }

        return {
            message: isProduct ? 'Đã cập nhật yêu cầu bổ sung bán thành phẩm vào Lệnh SX' : 'Đã cập nhật yêu cầu bổ sung NPL vào Lệnh SX',
            mrp_data: mrpData,
            ...(reqItem ? { material_requirement: reqItem } : {}),
        };
    }

    async invalidateAnalysisCache(planId: number) {
        await this.planRepo.update(planId, {
            mrp_data: null,
            outsourcing_data: null,
            logistics_data: null
        });
    }

    // --- HÀM TẠO PO (Dùng chung cho NPL và Gia Công) ---
    async generatePos(planId: number, data: any[]) {
        const supplierGroups = {};

        for (const item of data) {
            const qty = item.net_requirement !== undefined ? item.net_requirement : item.quantity;
            if (qty > 0) {
                const suppName = item.supplier_name || 'Unknown';
                if (!supplierGroups[suppName]) supplierGroups[suppName] = [];
                supplierGroups[suppName].push({ ...item, qtyToBuy: qty });
            }
        }

        const vatBasis = await getPurchaseVatBasis(this.systemService);
        const createdPos = [];
        for (const [suppName, items] of Object.entries(supplierGroups)) {
            if (!items || (items as any[]).length === 0) continue;
            const isMaterial = (items as any)[0].material_id !== undefined;

            const po = this.poRepo.create({
                po_code: `PO-${isMaterial ? 'NPL' : 'GC'}-${planId}-${randomCodeSuffix()}`,
                type: isMaterial ? POType.MATERIAL : 'OUTSOURCING' as any,
                pfo_id: planId,
                vat_basis: vatBasis,
                status: POStatus.DRAFT,
                note: `Tự động từ Kế hoạch ${planId}. NCC: ${suppName}`
            });

            await this.poRepo.save(po);

            const poItems = (items as any[]).map(i => {
                const price = isMaterial ? (i.reference_price || 0) : (i.unit_price || 0);
                const sub = i.qtyToBuy * price;
                const desc = isMaterial ? i.material_name : `${i.step_name} (${i.product_sku})`;

                const poItem = this.poItemRepo.create({
                    purchase_order: po,
                    description: desc,
                    quantity: i.qtyToBuy,
                    unit_price: price,
                    subtotal: sub,
                    pfo_id: planId,
                    material_id: isMaterial ? i.material_id : null,
                    product_id: !isMaterial ? i.product_id : null,
                    raw_quantity: i.gross_raw || 0,
                    wastage_rate: i.wastage_percent || 0,
                    total_quantity: i.gross_requirement || 0
                });

                if (isMaterial) poItem.material_id = i.material_id;
                return poItem;
            });

            await this.poItemRepo.save(poItems);

            const totalAmount = poItems.reduce((acc, item) => acc + item.subtotal, 0);
            po.total_amount = calculatePurchaseAmountByVatBasis({
                preVatGoodsAmount: totalAmount,
                vatRate: po.vat_rate,
                vatBasis,
            }).totalAmount;
            await this.poRepo.save(po);
            createdPos.push(po.po_code);
        }

        if (createdPos.length > 0) {
            const plan = await this.planRepo.findOne({ where: { id: planId } });
            if (plan) {
                const hasOutsourcing = createdPos.some(c => c.includes('PO-GC'));
                const hasMaterial = createdPos.some(c => c.includes('PO-NPL'));
                if (hasOutsourcing && plan.status !== PfoStatus.WAITING_VENDOR) {
                    plan.status = PfoStatus.WAITING_VENDOR;
                } else if (hasMaterial && plan.status !== PfoStatus.WAITING_VENDOR && plan.status !== PfoStatus.MATERIAL_PREP) {
                    plan.status = PfoStatus.MATERIAL_PREP;
                }
                await this.planRepo.save(plan);
            }
        }

        return { message: `Đã tạo ${createdPos.length} Đơn đặt hàng`, pos: createdPos };
    }

    /**
     * Danh sách PFO. Không tham số = hành vi cũ (kèm milestones, material_requirements và khử trùng tên NCC).
     * lite: giữ đủ cột PFO + sales_order + sales_order.customer, bỏ join milestones/material_requirements.
     */
    async findAll(opts: { lite?: boolean; projection?: 'dashboard' } = {}) {
        if (opts.lite && opts.projection === 'dashboard') {
            return this.planRepo.find({
                order: { id: 'DESC' },
                relations: ['sales_order'],
                select: {
                    id: true, code: true, status: true, planned_start_date: true, committed_finish_date: true,
                    sales_order: { id: true, order_code: true },
                },
            });
        }
        if (opts.lite) {
            return this.planRepo.find({
                order: { id: 'DESC' },
                relations: ['sales_order', 'sales_order.customer'],
            });
        }

        const pfos = await this.planRepo.find({ 
            order: { id: 'DESC' }, 
            relations: ['sales_order', 'sales_order.customer', 'milestones', 'material_requirements'] 
        }); 

        return pfos.map(pfo => {
            if (!pfo.vendor_name && pfo.milestones && pfo.milestones.length > 0) {
                const vendorNames = Array.from(new Set(pfo.milestones.map(m => m.vendor_name).filter(Boolean)));
                if (vendorNames.length > 0) {
                    pfo.vendor_name = vendorNames.join(', ');
                }
            }
            return pfo;
        });
    }

    async deletePlan(id: number) {
        const plan = await this.planRepo.findOne({ where: { id }, relations: ['sales_order'] });
        if (!plan) throw new NotFoundException('Kế hoạch không tồn tại');

        const existingPos = await this.poRepo.count({ where: { pfo_id: id } });
        if (existingPos > 0) {
            throw new BadRequestException('Không thể xóa kế hoạch đã tạo Đơn mua hàng (PO)');
        }

        if (plan.sales_order) {
            await this.orderRepo.update({ pfos: { id } }, { pfos: null });
        }

        await this.planRepo.remove(plan);
        return { message: 'Đã xóa kế hoạch sản xuất' };
    }

    // --- Delegate to MrpCalculationService ---
    async syncPoPrices(planId: number) {
        // return this.mrpCalculationService.syncPoPrices(planId);
        throw new Error("Obsolete method");
    }

    // --- Delegate to GanttService ---
    async getGanttData() {
        return this.ganttService.getGanttData();
    }

    async saveGanttConfig(planId: number, config: any) {
        return this.ganttService.saveGanttConfig(planId, config);
    }

    // =============================================
    // --- MỚI: PLAN LIFECYCLE MANAGEMENT ---
    // =============================================

    private static readonly POST_PRODUCTION_PFO_STATUSES: PfoStatus[] = [
        PfoStatus.READY_TO_SHIP,
        PfoStatus.RECEIVING,
        PfoStatus.RECONCILIATION,
        PfoStatus.CLOSED,
    ];

    private static readonly PRE_READY_TO_SHIP_PFO_STATUSES: PfoStatus[] = [
        PfoStatus.DRAFT,
        PfoStatus.PENDING_APPROVAL,
        PfoStatus.WAITING_VENDOR,
        PfoStatus.MATERIAL_PREP,
        PfoStatus.IN_PRODUCTION,
        PfoStatus.QC,
    ];

    private async findDraftGoodsIssuesForPfo(planId: number): Promise<any[]> {
        const giRepo = this.planRepo?.manager?.getRepository?.<any>(GOODS_ISSUE_ENTITY);
        if (!giRepo || typeof giRepo.find !== 'function') return [];

        const pos = await this.poRepo.find({ where: { pfo_id: planId } });
        const poIds = new Set<number>();
        for (const po of pos || []) {
            if (po?.id) poIds.add(po.id);
            if (po?.parent_po_id) poIds.add(po.parent_po_id);
        }

        const where: any[] = [{ pfo_id: planId, status: GOODS_ISSUE_DRAFT }];
        if (poIds.size > 0) {
            where.push({ po_id: In(Array.from(poIds)), status: GOODS_ISSUE_DRAFT });
        }

        const drafts = await giRepo.find({ where });
        const seen = new Set<number>();
        return (drafts || []).filter(gi => {
            if (gi.id == null) return true;
            if (seen.has(gi.id)) return false;
            seen.add(gi.id);
            return true;
        });
    }

    // Cập nhật status plan thủ công
    async updatePfoStatus(planId: number, status: string) {
        if (!status || !Object.values(PfoStatus).includes(status as PfoStatus)) {
            throw new BadRequestException(`Trạng thái Lệnh SX (PFO) không hợp lệ: ${status}`);
        }

        const plan = await this.planRepo.findOne({ 
            where: { id: planId },
            relations: ['sales_order', 'sales_order.customer', 'milestones', 'material_requirements']
        });
        if (!plan) throw new NotFoundException('Kế hoạch không tồn tại');

        const targetStatus = status as PfoStatus;
        if (PlanningService.POST_PRODUCTION_PFO_STATUSES.includes(targetStatus)) {
            const draftIssues = await this.findDraftGoodsIssuesForPfo(planId);
            if (draftIssues.length > 0) {
                const codes = draftIssues.map(gi => gi.code).filter(Boolean).join(', ');
                throw new BadRequestException(
                    `Không thể chuyển Lệnh SX sang ${targetStatus}: còn phiếu xuất NPL nháp${codes ? ` (${codes})` : ''} gắn Lệnh SX — vui lòng xác nhận hoặc xóa phiếu nháp trước.`
                );
            }
        }

        if (targetStatus === PfoStatus.CLOSED) {
            await this.assertPfoClosable(planId, plan);
        }

        plan.status = targetStatus;
        return this.planRepo.save(plan);
    }

    private async assertPfoClosable(planId: number, _plan: ProductionFulfillmentOrder): Promise<void> {
        const manager = this.planRepo?.manager;
        const getSafeRepo = (entityName: string) => {
            try {
                const repo = manager?.getRepository?.<any>(entityName);
                return repo && typeof repo.find === 'function' ? repo : null;
            } catch {
                return null;
            }
        };

        const prodRepo = getSafeRepo('ProductionOrder');
        const prodOrders: any[] = prodRepo ? (await prodRepo.find({ where: { pfo_id: planId } })) || [] : [];
        const openProductionOrders = prodOrders
            .filter(o => o.status !== 'COMPLETED' && o.status !== 'CANCELLED')
            .map(o => `${o.code || `LSX#${o.id}`} (${o.status})`);

        const woRepo = typeof this.woRepo?.find === 'function' ? this.woRepo : getSafeRepo('WorkOrder');
        const woMap = new Map<number, WorkOrder>();
        if (woRepo && typeof woRepo.find === 'function') {
            const byPfo = (await woRepo.find({ where: { pfo_id: planId } })) || [];
            for (const wo of byPfo) {
                if (wo?.id != null) woMap.set(Number(wo.id), wo);
            }
            const prodIds = prodOrders.map(o => o.id).filter(id => id != null);
            if (prodIds.length > 0) {
                const byOrders = (await woRepo.find({ where: { production_order_id: In(prodIds) } })) || [];
                for (const wo of byOrders) {
                    if (wo?.id != null) woMap.set(Number(wo.id), wo);
                }
            }
        }
        // WO thuộc lệnh SX đã huỷ không chặn đóng PFO (huỷ lệnh không huỷ WO con).
        const cancelledOrderIds = new Set(
            prodOrders.filter(o => o.status === 'CANCELLED' && o.id != null).map(o => Number(o.id)),
        );
        const openWorkOrders = Array.from(woMap.values())
            .filter(wo => wo.status !== WorkOrderStatus.COMPLETED && wo.status !== WorkOrderStatus.CANCELLED)
            .filter(wo => wo.production_order_id == null || !cancelledOrderIds.has(Number(wo.production_order_id)))
            .map(wo => `${wo.code || `WO#${wo.id}`} (${wo.status})`);

        // Mốc tiến độ (PfoMilestone) chỉ để theo dõi: app không có luồng hoàn thành/huỷ mốc,
        // nên không dùng làm điều kiện chặn đóng PFO.

        const openParts: string[] = [];
        if (openWorkOrders.length > 0) openParts.push(`Công việc: ${openWorkOrders.join(', ')}`);
        if (openProductionOrders.length > 0) openParts.push(`Lệnh sản xuất: ${openProductionOrders.join(', ')}`);

        if (openParts.length > 0) {
            throw new BadRequestException(
                `Không thể đóng Lệnh SX (PFO) vì còn mục chưa hoàn thành hoặc hủy: ${openParts.join('; ')}`,
            );
        }
    }

    async updatePfoQuantity(id: number, quantity: number) {
        const pfo = await this.planRepo.findOne({ where: { id } });
        if (!pfo) throw new NotFoundException('PFO không tồn tại');
        
        pfo.quantity = quantity;
        await this.planRepo.save(pfo);

        return { message: 'Cập nhật số lượng KHSX thành công', pfo };
    }

    async updatePfoCustomQuantities(id: number, customQuantities: Record<string, number>) {
        const pfo = await this.planRepo.findOne({ where: { id } });
        if (!pfo) throw new NotFoundException('PFO không tồn tại');
        
        pfo.custom_quantities = { ...pfo.custom_quantities, ...customQuantities };
        await this.planRepo.save(pfo);

        return { message: 'Cập nhật số lượng KHSX thành công', pfo };
    }

    // Auto-detect plan status từ PO statuses
    async checkAndUpdatePfoStatus(planId: number) {
        try {
            const plan = await this.planRepo.findOne({ where: { id: planId } });
            if (!plan) return;

            // Không lùi trạng thái khi PFO đã ở READY_TO_SHIP / RECEIVING / RECONCILIATION / CLOSED
            if (!PlanningService.PRE_READY_TO_SHIP_PFO_STATUSES.includes(plan.status)) {
                return;
            }

            // Lấy tất cả PO thuộc plan này (bỏ qua PO đã hủy)
            const pos = await this.poRepo.find({ where: { pfo_id: planId } });
            const activePos = pos.filter(po => po.status !== POStatus.CANCELLED);
            if (activePos.length === 0) return;

            const allPosDelivered = activePos.every(
                po => [POStatus.DELIVERED, POStatus.COMPLETED].includes(po.status)
            );
            const anyPoOrdered = activePos.some(
                po => [POStatus.ORDERED, POStatus.PARTIAL_DELIVERED, POStatus.DELIVERED, POStatus.COMPLETED, POStatus.CONFIRMED].includes(po.status)
            );

            let hasPendingReturn = false;
            if (
                allPosDelivered &&
                this.purchaseReturnsService &&
                typeof this.purchaseReturnsService.hasOpenReturnsForPos === 'function'
            ) {
                hasPendingReturn = await this.purchaseReturnsService.hasOpenReturnsForPos(
                    pos.map(p => p.id),
                );
            }

            // Auto-transition logic: chỉ tiến khi hợp lệ, không lùi trạng thái
            if (allPosDelivered && !hasPendingReturn) {
                const draftIssues = await this.findDraftGoodsIssuesForPfo(planId);
                if (draftIssues.length === 0 && plan.status !== PfoStatus.READY_TO_SHIP) {
                    plan.status = PfoStatus.READY_TO_SHIP;
                    await this.planRepo.save(plan);
                }
            } else if (anyPoOrdered && plan.status === PfoStatus.DRAFT) {
                // Có ít nhất 1 PO đã order → Plan chuyển sang IN_PRODUCTION
                plan.status = PfoStatus.IN_PRODUCTION;
                await this.planRepo.save(plan);
            }
        } catch (e) {
            console.error('Auto-update plan status failed:', e);
        }
    }

    async confirmBookings(planId: number, itemIds?: number[]) {
        const confirmedCount = await this.orderItemRepo.manager.transaction(async manager => {
            const plan = await manager.getRepository(ProductionFulfillmentOrder).findOne({
                where: { id: planId },
                relations: ['sales_order'],
            });
            if (!plan) throw new NotFoundException('Kế hoạch không tồn tại');

            const orderId = plan.sales_order_id ?? plan.sales_order?.id;
            if (!orderId) return 0;

            // Lock SalesOrder first (without relations) in the same order as revertBooking and confirmStockExport.
            const order = await manager.getRepository(SalesOrder).findOneOrFail({
                where: { id: orderId },
                lock: { mode: 'pessimistic_write' },
            });
            if (order.status === SalesOrderStatus.CANCELLED || order.status === SalesOrderStatus.COMPLETED) {
                throw new BadRequestException(
                    order.status === SalesOrderStatus.CANCELLED
                        ? 'Không thể duyệt giữ hàng: đơn hàng đã bị hủy (CANCELLED)'
                        : 'Không thể duyệt giữ hàng: đơn hàng đã hoàn thành (COMPLETED)',
                );
            }

            const itemsRepo = manager.getRepository(SalesOrderItem);
            const orderItems = await itemsRepo.find({
                where: { order_id: orderId },
                relations: ['product', 'product.components', 'product.components.child_product'],
                order: { position: 'ASC', id: 'ASC' },
            });

            const targets = orderItems.filter(
                item => item.booking_status === BookingStatus.TEMPORARY && (!itemIds || itemIds.includes(item.id)),
            );
            if (targets.length === 0) return 0;

            const deliveries = manager.getRepository<SalesOrder['deliveries'][number]>('SalesDelivery');
            const exports = await deliveries.find({
                where: { order_id: orderId, status: In(EXPORTED_DELIVERY_STATUSES) },
                relations: ['items'],
            });
            const openByLine = this.inventoryService?.getOpenDeliveryQuantities
                ? await this.inventoryService.getOpenDeliveryQuantities(manager, orderId, orderItems, exports)
                : getOpenDeliveryQuantities(orderItems, exports);

            // Collect and lock affected Product rows in ascending ID order to avoid deadlocks and lost updates.
            const productIds = new Set<number>();
            for (const item of targets) {
                const product = item.product;
                if (!product) continue;
                if (product.product_type === 'COMBO') {
                    for (const comp of product.components ?? []) {
                        if (comp.child_product) productIds.add(comp.child_product.id);
                    }
                } else {
                    productIds.add(product.id);
                }
            }

            const productRepo = manager.getRepository(Product);
            const lockedProducts = new Map<number, Product>();
            for (const productId of [...productIds].sort((a, b) => a - b)) {
                const locked = await productRepo.findOne({
                    where: { id: productId },
                    lock: { mode: 'pessimistic_write' },
                });
                if (locked) lockedProducts.set(productId, locked);
            }

            // Fetch real stock inside the transaction after acquiring locks.
            const allStocks = await this.inventoryService.getProductStocks([...lockedProducts.keys()], manager);
            const stockMap = new Map<number, number>();
            for (const s of allStocks) {
                if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                    const key = Number(s.item_id);
                    stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
                }
            }

            let count = 0;
            for (const item of targets) {
                const product = item.product;
                const previousBookedQty = Number(item.booked_quantity || 0);
                // Re-confirming a reverted line uses the booked_quantity already held in booking_stock.
                const openQty = openByLine.get(item) ?? 0;
                const requestedQty = previousBookedQty > 0 ? Math.min(previousBookedQty, openQty) : openQty;
                let actualBookedQty = 0;

                if (product) {
                    if (product.product_type === 'COMBO') {
                        const components = product.components ?? [];
                        let minAvailable = Infinity;
                        for (const c of components) {
                            if (c.child_product) {
                                const lockedChild = lockedProducts.get(c.child_product.id) ?? c.child_product;
                                const childStock = stockMap.get(c.child_product.id) || 0;
                                const childApproved = Number(lockedChild.approved_booking_stock || 0);
                                const childAvailable = Math.max(0, childStock - childApproved);
                                const possible = Math.floor(childAvailable / Number(c.quantity));
                                if (possible < minAvailable) minAvailable = possible;
                            }
                        }
                        const availableStock = minAvailable === Infinity ? 0 : minAvailable;
                        actualBookedQty = Math.min(requestedQty, availableStock);
                        const bookingDelta = actualBookedQty - previousBookedQty;

                        const updates = components
                            .filter(comp => comp.child_product)
                            .map(comp => ({
                                id: comp.child_product.id,
                                approvedDelta: actualBookedQty * Number(comp.quantity),
                                bookingDelta: bookingDelta * Number(comp.quantity),
                            }))
                            .sort((a, b) => a.id - b.id);

                        for (const u of updates) {
                            if (u.approvedDelta > 0 || u.bookingDelta !== 0) {
                                await this.applyAtomicBookingApproval(productRepo, u.id, u.approvedDelta, u.bookingDelta);
                            }
                            const lockedChild = lockedProducts.get(u.id);
                            if (lockedChild) {
                                lockedChild.approved_booking_stock = Number(lockedChild.approved_booking_stock || 0) + u.approvedDelta;
                                lockedChild.booking_stock = Math.max(0, Number(lockedChild.booking_stock || 0) + u.bookingDelta);
                            }
                        }
                    } else {
                        const lockedProduct = lockedProducts.get(product.id) ?? product;
                        const realStock = stockMap.get(product.id) || 0;
                        const approvedBooking = Number(lockedProduct.approved_booking_stock || 0);
                        const availableStock = Math.max(0, realStock - approvedBooking);
                        actualBookedQty = Math.min(requestedQty, availableStock);
                        const bookingDelta = actualBookedQty - previousBookedQty;

                        if (actualBookedQty > 0 || bookingDelta !== 0) {
                            await this.applyAtomicBookingApproval(productRepo, product.id, actualBookedQty, bookingDelta);
                        }
                        if (lockedProduct) {
                            lockedProduct.approved_booking_stock = Number(lockedProduct.approved_booking_stock || 0) + actualBookedQty;
                            lockedProduct.booking_stock = Math.max(0, Number(lockedProduct.booking_stock || 0) + bookingDelta);
                        }
                    }
                }

                await itemsRepo.update(item.id, {
                    booking_status: BookingStatus.CONFIRMED,
                    booking_expires_at: null,
                    booked_quantity: actualBookedQty,
                });
                count++;
            }

            return count;
        });

        if (confirmedCount > 0) {
            await this.invalidateAnalysisCache(planId);
        }

        return { message: `Đã xác nhận ${confirmedCount} mục giữ chỗ.` };
    }

    private async applyAtomicBookingApproval(
        productRepo: Repository<Product>,
        productId: number,
        approvedDelta: number,
        bookingDelta: number,
    ) {
        const setFields: Record<string, any> = {};
        const params: Record<string, number> = { id: productId };
        if (approvedDelta > 0) {
            setFields.approved_booking_stock = () => 'COALESCE(approved_booking_stock, 0) + :approvedDelta';
            params.approvedDelta = approvedDelta;
        }
        if (bookingDelta > 0) {
            setFields.booking_stock = () => 'COALESCE(booking_stock, 0) + :bookingDelta';
            params.bookingDelta = bookingDelta;
        } else if (bookingDelta < 0) {
            setFields.booking_stock = () => 'GREATEST(0, COALESCE(booking_stock, 0) - :bookingRelease)';
            params.bookingRelease = Math.abs(bookingDelta);
        }
        if (Object.keys(setFields).length === 0) return;
        await productRepo.createQueryBuilder().update()
            .set(setFields)
            .where('id = :id', params)
            .execute();
    }

    // --- Lấy booking items kèm thông tin tồn kho cho BookingApprovalModal ---
    async getBookingItemsWithStock(planId: number) {
        const plan = await this.planRepo.findOne({
            where: { id: planId },
            relations: [
                'sales_order', 'sales_order.items', 'sales_order.items.product',
                'sales_order.items.product.components', 'sales_order.items.product.components.child_product',
                'sales_order.customer'
            ]
        });
        if (!plan) throw new NotFoundException('Kế hoạch không tồn tại');

        // Fetch real stock
        const allStocks = await this.inventoryService.getAllStocks();
        const stockMap = new Map<number, number>();
        for (const s of allStocks) {
            if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                const key = Number(s.item_id);
                stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
            }
        }

        const extractedItems: any[] = [];
        for (const order of (plan.sales_order ? [plan.sales_order] : [])) {
            const customerName = order.customer_name || order.customer?.name || '';
            for (const item of order.items) {
                const product = item.product;
                const productType = product?.product_type || 'STANDARD';
                const realStock = product ? (stockMap.get(product.id) || 0) : 0;
                const approvedBooking = Number(product?.approved_booking_stock || 0);
                const bookingStockVal = Number(product?.booking_stock || 0);
                const availableStock = Math.max(0, realStock - approvedBooking);

                let comboComponents: any[] = [];
                let minRealStock = Infinity;
                let minApprovedBooking = Infinity;
                let minAvailableStock = Infinity;
                let minBookingStock = Infinity;

                if (productType === 'COMBO' && product?.components?.length > 0) {
                    comboComponents = product.components.map((c: any) => {
                        const childStock = c.child_product ? (stockMap.get(c.child_product.id) || 0) : 0;
                        const childApproved = Number(c.child_product?.approved_booking_stock || 0);
                        const childAvailable = Math.max(0, childStock - childApproved);
                        const childBooking = Number(c.child_product?.booking_stock || 0);
                        const reqQty = Number(c.quantity) || 1;

                        const possibleStock = Math.floor(childStock / reqQty);
                        const possibleApproved = Math.floor(childApproved / reqQty);
                        const possibleAvailable = Math.floor(childAvailable / reqQty);
                        const possibleBooking = Math.floor(childBooking / reqQty);

                        if (possibleStock < minRealStock) minRealStock = possibleStock;
                        if (possibleApproved < minApprovedBooking) minApprovedBooking = possibleApproved;
                        if (possibleAvailable < minAvailableStock) minAvailableStock = possibleAvailable;
                        if (possibleBooking < minBookingStock) minBookingStock = possibleBooking;

                        return {
                            sku: c.child_product?.sku || '',
                            name: c.child_product?.name || '',
                            quantity_per_combo: Number(c.quantity),
                            total_needed: Number(item.booked_quantity || item.quantity || 0) * Number(c.quantity),
                            real_stock: childStock,
                            approved_booking_stock: childApproved,
                            available_stock: childAvailable,
                        };
                    });
                }

                const finalRealStock = productType === 'COMBO' ? (minRealStock === Infinity ? 0 : minRealStock) : realStock;
                const finalApprovedBooking = productType === 'COMBO' ? (minApprovedBooking === Infinity ? 0 : minApprovedBooking) : approvedBooking;
                const finalAvailableStock = productType === 'COMBO' ? (minAvailableStock === Infinity ? 0 : minAvailableStock) : availableStock;
                const finalBookingStock = productType === 'COMBO' ? (minBookingStock === Infinity ? 0 : minBookingStock) : bookingStockVal;

                extractedItems.push({
                    ...item,
                    order_code: order.order_code,
                    customer_name: customerName,
                    sku: product?.sku || item.sku,
                    product_name: product?.name || '',
                    product_type: productType,
                    real_stock: finalRealStock,
                    approved_booking_stock: finalApprovedBooking,
                    booking_stock: finalBookingStock,
                    available_stock: finalAvailableStock,
                    combo_components: comboComponents.length > 0 ? comboComponents : undefined,
                });
            }
        }
        return { items: extractedItems, plan: { id: plan.id, name: plan.name || plan.code } };
    }

    // --- MỚI: Revert Booking (CONFIRMED → TEMPORARY) ---
    async revertBooking(itemId: number) {
        const item = await this.orderItemRepo.manager.transaction(async manager => {
            const items = manager.getRepository(SalesOrderItem);
            const entry = await items.findOneBy({ id: itemId });
            if (!entry) throw new NotFoundException('Booking không tồn tại');

            // Share the order lock used by confirmStockExport before checking delivery status.
            const order = await manager.getRepository(SalesOrder).findOneOrFail({
                where: { id: entry.order_id }, lock: { mode: 'pessimistic_write' },
            });
            if (order.status === SalesOrderStatus.CANCELLED || order.status === SalesOrderStatus.COMPLETED) {
                throw new BadRequestException(
                    order.status === SalesOrderStatus.CANCELLED
                        ? 'Không thể hoàn tác booking: đơn hàng đã bị hủy (CANCELLED)'
                        : 'Không thể hoàn tác booking: đơn hàng đã hoàn thành (COMPLETED)',
                );
            }
            const booking = await items.findOne({
                where: { id: itemId },
                relations: ['product', 'product.components', 'product.components.child_product',
                    'order', 'order.deliveries', 'order.deliveries.items', 'order.pfos'],
            });
            if (!booking) throw new NotFoundException('Booking không tồn tại');
            if (booking.booking_status !== BookingStatus.CONFIRMED) {
                throw new BadRequestException('Chỉ có thể hoàn tác booking đã duyệt');
            }
            const hasExport = booking.order?.deliveries?.some(delivery =>
                isExportedDeliveryStatus(delivery.status) &&
                delivery.items?.some(line => line.sku === booking.sku && Number(line.quantity) > 0));
            if (hasExport) {
                throw new BadRequestException(`Sản phẩm ${booking.sku} đã xuất kho, không thể hoàn tác booking`);
            }

            const product = booking.product;
            const quantity = Number(booking.booked_quantity || 0);
            const stockItems = product?.product_type === 'COMBO'
                ? (product.components ?? []).flatMap(component => component.child_product
                    ? [{ id: component.child_product.id, quantity: quantity * Number(component.quantity) }]
                    : [])
                : product ? [{ id: product.id, quantity }] : [];
            stockItems.sort((a, b) => a.id - b.id);
            for (const stockItem of stockItems) {
                await manager.getRepository(Product).createQueryBuilder().update()
                    .set({ approved_booking_stock: () => 'GREATEST(0, COALESCE(approved_booking_stock, 0) - :quantity)' })
                    .where('id = :id', stockItem)
                    .execute();
            }

            const expires = new Date();
            expires.setDate(expires.getDate() + 5);
            await items.update(itemId, {
                booking_status: BookingStatus.TEMPORARY,
                booking_expires_at: expires,
            });
            return booking;
        });

        for (const pfo of item.order?.pfos || []) {
            if (pfo?.id) {
                await this.invalidateAnalysisCache(pfo.id);
            }
        }
        return { message: `Đã chuyển booking ${item.sku} về trạng thái chờ duyệt` };
    }

    // --- MỚI: Thống kê bookings theo tháng/năm ---
    async getBookingStats(month?: string, year?: string) {
        const query = this.orderItemRepo.createQueryBuilder('item')
            .leftJoin('item.order', 'order')
            .leftJoin('item.product', 'product')
            .where('item.booking_status IN (:...statuses)', { statuses: [BookingStatus.TEMPORARY, BookingStatus.CONFIRMED] })
            .andWhere('(order.status IS NULL OR order.status != :cancelledStatus)', { cancelledStatus: SalesOrderStatus.CANCELLED })
            .select([
                'product.sku AS sku',
                'item.booking_status AS status',
                'SUM(item.booked_quantity) AS total_quantity'
            ])
            .groupBy('product.sku, item.booking_status');

        if (month && year) {
            // Lọc theo delivery_date của order
            // MySQL/PostgreSQL support EXTRACT(MONTH FROM date) hoặc YEAR/MONTH function.
            // Để tương thích cao, truyền param dạng string YYYY-MM
            const monthStr = month.padStart(2, '0');
            const startDate = `${year}-${monthStr}-01`;
            const endDate = `${year}-${monthStr}-31`; // Simplified, PostgreSQL handles it if we use >= and <= 
            
            // Cách chuẩn: >= startDate AND < nextMonth
            const nextMonth = Number(month) === 12 ? 1 : Number(month) + 1;
            const nextYear = Number(month) === 12 ? Number(year) + 1 : Number(year);
            const nextMonthStr = String(nextMonth).padStart(2, '0');
            const nextMonthDate = `${nextYear}-${nextMonthStr}-01`;

            query.andWhere('order.delivery_date >= :startDate', { startDate })
                 .andWhere('order.delivery_date < :nextMonthDate', { nextMonthDate });
        } else if (year) {
            const startDate = `${year}-01-01`;
            const nextYearDate = `${Number(year) + 1}-01-01`;
            query.andWhere('order.delivery_date >= :startDate', { startDate })
                 .andWhere('order.delivery_date < :nextYearDate', { nextYearDate });
        }

        const rawData = await query.getRawMany();
        
        // Cần tính gộp cho Combo components
        const statsMap = new Map<string, { booked: number, approved: number }>();

        for (const row of rawData) {
            const sku = row.sku;
            if (!sku) continue;
            
            const qty = Number(row.total_quantity) || 0;
            const isApproved = row.status === BookingStatus.CONFIRMED;

            // Kiểm tra xem SKU này là STANDARD hay COMBO
            const product = await this.productsService.findOneBySku(sku);
            if (!product) continue;

            if (product.product_type === 'COMBO') {
                const components = await this.productsService.getComboComponents(sku);
                for (const comp of components) {
                    if (comp.child_product && comp.child_product.sku) {
                        const childSku = comp.child_product.sku;
                        const childQty = qty * Number(comp.quantity);
                        
                        const current = statsMap.get(childSku) || { booked: 0, approved: 0 };
                        // Invariant: booking_stock = TEMPORARY + CONFIRMED, approved_booking_stock = CONFIRMED
                        current.booked += childQty;
                        if (isApproved) {
                            current.approved += childQty;
                        }
                        statsMap.set(childSku, current);
                    }
                }
            } else {
                const current = statsMap.get(sku) || { booked: 0, approved: 0 };
                // Invariant: booking_stock = TEMPORARY + CONFIRMED, approved_booking_stock = CONFIRMED
                current.booked += qty;
                if (isApproved) {
                    current.approved += qty;
                }
                statsMap.set(sku, current);
            }
        }

        const result = {};
        statsMap.forEach((value, key) => {
            result[key] = {
                booking_stock: value.booked,
                approved_booking_stock: value.approved
            };
        });
        return result;
    }

    // --- MỚI: Đồng bộ lại toàn bộ số lượng booking cho sản phẩm ---
    async syncBookingStock() {
        const stats = await this.getBookingStats();
        // Since productRepo is private in productsService, we use any to access it
        const productRepo = (this.productsService as any).productRepo;
        const allProducts = await productRepo.find();
        
        let updated = 0;
        for (const p of allProducts) {
            const stat = stats[p.sku] || { booking_stock: 0, approved_booking_stock: 0 };
            const bs = Number(stat.booking_stock) || 0;
            const abs = Number(stat.approved_booking_stock) || 0;
            
            if (Number(p.booking_stock ?? 0) !== bs || Number(p.approved_booking_stock ?? 0) !== abs) {
                p.booking_stock = bs;
                p.approved_booking_stock = abs;
                await productRepo.save(p);
                updated++;
            }
        }

        // [MỚI] Tự động Fix các Booking tạm thời bị kẹt khi KHSX đã xuất NPL (dành cho các dữ liệu cũ trước khi có bản vá)
        try {
            await this.planRepo.manager.query(`
                UPDATE sales_order_items i
                SET booking_status = 'CONFIRMED'
                FROM production_fulfillment_orders p
                JOIN goods_issues gi ON gi.pfo_id = p.id
                WHERE i.order_id = p.sales_order_id
                  AND gi.status IN ('CONFIRMED', 'DELIVERED')
                  AND i.booking_status = 'TEMPORARY'
            `);
            await this.planRepo.manager.query(`
                UPDATE production_fulfillment_orders p
                SET status = 'IN_PRODUCTION'
                FROM goods_issues gi
                WHERE gi.pfo_id = p.id 
                  AND gi.status IN ('CONFIRMED', 'DELIVERED')
                  AND p.status IN ('DRAFT', 'PENDING_APPROVAL', 'WAITING_VENDOR', 'MATERIAL_PREP')
            `);
        } catch (e) {
            console.error('Error auto-fixing stuck bookings:', e);
        }

        return { message: `Đã đồng bộ lại tồn kho booking cho ${updated} sản phẩm`, updated };
    }

    // --- MỚI: Lấy tất cả bookings ---
    async getAllBookings() {
        const items = await this.orderItemRepo.find({
            where: {
                booking_status: In([BookingStatus.TEMPORARY, BookingStatus.CONFIRMED])
            },
            relations: ['order', 'order.assigned_to', 'order.customer', 'order.pfos', 'product']
        });
        if (items.length === 0) return [];

        // Batch-load combo components once per distinct combo SKU
        const comboSkus = [
            ...new Set(
                items
                    .filter(item => item.product?.product_type === 'COMBO' && item.product?.sku)
                    .map(item => item.product.sku),
            ),
        ];
        const comboComponentsMap = new Map<string, any[]>();
        if (comboSkus.length > 0) {
            if (typeof this.productsService.getComboComponentsBySkus === 'function') {
                const loaded = await this.productsService.getComboComponentsBySkus(comboSkus);
                loaded.forEach((v, k) => comboComponentsMap.set(k, v));
            } else {
                for (const sku of comboSkus) {
                    comboComponentsMap.set(sku, await this.productsService.getComboComponents(sku));
                }
            }
        }

        // Collect only product IDs referenced by booking items and combo children
        const neededProductIds = new Set<number>();
        for (const item of items) {
            if (item.product?.id) {
                neededProductIds.add(Number(item.product.id));
            }
            if (item.product?.product_type === 'COMBO' && item.product?.sku) {
                const components = comboComponentsMap.get(item.product.sku) || [];
                for (const c of components) {
                    if (c.child_product?.id) {
                        neededProductIds.add(Number(c.child_product.id));
                    }
                }
            }
        }

        let stockMap: Map<number, number>;
        const productIds = [...neededProductIds];
        if (typeof this.inventoryService.getProductStockTotals === 'function') {
            stockMap = await this.inventoryService.getProductStockTotals(productIds);
        } else {
            const allStocks = await this.inventoryService.getAllStocks(productIds, 'PRODUCT');
            stockMap = new Map<number, number>();
            for (const s of allStocks) {
                if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                    const key = Number(s.item_id);
                    stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
                }
            }
        }

        const results = [];
        for (const item of items) {
            const product = item.product;
            let comboComponents: any[] = [];
            let minRealStock = Infinity;
            let minApprovedBooking = Infinity;
            let minAvailableStock = Infinity;
            let minBookingStock = Infinity;
            const realStock = product ? (stockMap.get(Number(product.id)) || 0) : 0;
            const approvedBooking = Number(product?.approved_booking_stock || 0);
            const bookingStockTotal = Number(product?.booking_stock || 0);
            const availableStock = Math.max(0, realStock - approvedBooking);

            if (product?.product_type === 'COMBO') {
                const components = comboComponentsMap.get(product.sku) || [];
                comboComponents = components.map(c => {
                    const childStock = c.child_product ? (stockMap.get(Number(c.child_product.id)) || 0) : 0;
                    const childApproved = Number(c.child_product?.approved_booking_stock || 0);
                    const childAvailable = Math.max(0, childStock - childApproved);
                    const childBooking = Number(c.child_product?.booking_stock || 0);
                    const reqQty = Number(c.quantity) || 1;

                    const possibleStock = Math.floor(childStock / reqQty);
                    const possibleApproved = Math.floor(childApproved / reqQty);
                    const possibleAvailable = Math.floor(childAvailable / reqQty);
                    const possibleBooking = Math.floor(childBooking / reqQty);

                    if (possibleStock < minRealStock) minRealStock = possibleStock;
                    if (possibleApproved < minApprovedBooking) minApprovedBooking = possibleApproved;
                    if (possibleAvailable < minAvailableStock) minAvailableStock = possibleAvailable;
                    if (possibleBooking < minBookingStock) minBookingStock = possibleBooking;

                    return {
                        sku: c.child_product?.sku || '',
                        name: c.child_product?.name || '',
                        quantity_per_combo: Number(c.quantity),
                        total_needed: Number(item.booked_quantity || 0) * Number(c.quantity),
                        real_stock: childStock,
                        approved_booking_stock: childApproved,
                        available_stock: childAvailable,
                    };
                });
            }

            const finalRealStock = product?.product_type === 'COMBO' ? (minRealStock === Infinity ? 0 : minRealStock) : realStock;
            const finalApprovedBooking = product?.product_type === 'COMBO' ? (minApprovedBooking === Infinity ? 0 : minApprovedBooking) : approvedBooking;
            const finalAvailableStock = product?.product_type === 'COMBO' ? (minAvailableStock === Infinity ? 0 : minAvailableStock) : availableStock;
            const finalBookingStock = product?.product_type === 'COMBO' ? (minBookingStock === Infinity ? 0 : minBookingStock) : bookingStockTotal;

            const pfos = Array.isArray(item.order?.pfos) ? item.order.pfos : [];
            const latestPfo = pfos.length > 0
                ? [...pfos].sort((a, b) => Number(b?.id || 0) - Number(a?.id || 0))[0]
                : null;

            results.push({
                id: item.id,
                sku: item.sku,
                product_name: product?.name || '',
                product_type: product?.product_type || 'STANDARD',
                quantity: Number(item.quantity),
                booked_quantity: Number(item.booked_quantity || 0),
                booking_status: item.booking_status,
                booking_expires_at: item.booking_expires_at,
                order_code: item.order?.order_code || '',
                customer_name: item.order?.customer_name || item.order?.customer?.name || '',
                delivery_date: item.order?.delivery_date,
                assigned_to_name: item.order?.assigned_to?.full_name || '',
                plan_code: latestPfo?.code || '',
                order_id: item.order?.id,
                real_stock: finalRealStock,
                approved_booking_stock: finalApprovedBooking,
                booking_stock: finalBookingStock,
                available_stock: finalAvailableStock,
                combo_components: comboComponents.length > 0 ? comboComponents : undefined,
            });
        }
        return results;
    }

    // --- MỚI: Lấy bookings theo SKU ---
    async getBookingsBySku(sku: string) {
        const allBookings = await this.getAllBookings();
        const filtered = [];

        for (const item of allBookings) {
            if (item.sku === sku) {
                filtered.push(item);
            } else if (item.combo_components && item.combo_components.length > 0) {
                const comp = item.combo_components.find((c: any) => c.sku === sku);
                if (comp) {
                    filtered.push({
                        ...item,
                        sku: comp.sku, // Override SKU to show the child SKU
                        booked_quantity: (item.booked_quantity || 0) * comp.quantity_per_combo,
                        quantity: (item.quantity || 0) * comp.quantity_per_combo,
                    });
                }
            }
        }
        return filtered;
    }

    // --- MỚI: Dashboard Tổng hợp Nhu cầu NPL & Gia Công ---
    async getSummaryDashboard(query: any) {
        let { from_date, to_date, customers } = query;

        const qb = this.planRepo.createQueryBuilder('p')
            .leftJoinAndSelect('p.sales_order', 'so')
            .leftJoinAndSelect('so.customer', 'c');

        if (from_date) {
            qb.andWhere('p.start_date >= :fromDate', { fromDate: from_date });
        }
        if (to_date) {
            qb.andWhere('p.start_date <= :toDate', { toDate: to_date });
        }
        
        // Cần lấy tất cả plan thỏa điều kiện thời gian trước, để lấy list KH
        const allPlansInRange = await qb.getMany();

        // Lấy danh sách khách hàng unique có trong khoảng thời gian này
        const customerSet = new Set<string>();
        for (const p of allPlansInRange) {
            if (p.sales_order) {
                const cName = p.sales_order.customer_name || p.sales_order.customer?.name;
                if (cName) customerSet.add(cName);
            }
        }
        const customer_list = Array.from(customerSet).sort();

        // Lọc theo khách hàng nếu có truyền lên
        let plansToProcess = allPlansInRange;
        if (customers) {
            const customerArr = customers.split(',').map((c: string) => c.trim());
            plansToProcess = allPlansInRange.filter(p => {
                if (!p.sales_order) return false;
                const cName = p.sales_order.customer_name || p.sales_order.customer?.name;
                return cName && customerArr.includes(cName);
            });
        }

        const plan_codes = plansToProcess.map(p => p.code);

        // Map để gộp dữ liệu MRP
        const mrpMap = new Map<number, any>();
        
        // Fetch tồn kho real-time cho NPL
        // Để không fetch n+1, ta sẽ thu thập tất cả material_ids trước
        const matIds = new Set<number>();
        plansToProcess.forEach(p => {
            if (p.mrp_data && Array.isArray(p.mrp_data)) {
                p.mrp_data.forEach(item => {
                    if (item.material_id) matIds.add(item.material_id);
                });
            }
        });

        const stockMap = new Map<number, number>();
        if (matIds.size > 0) {
            const mats = await this.materialsService.materialRepo.find({
                where: { id: In(Array.from(matIds)) },
                select: ['id', 'quantity_in_stock']
            });
            mats.forEach(m => stockMap.set(m.id, Number(m.quantity_in_stock || 0)));
        }

        // Gộp dữ liệu MRP
        for (const p of plansToProcess) {
            if (p.mrp_data && Array.isArray(p.mrp_data)) {
                for (const item of p.mrp_data) {
                    const matId = item.material_id;
                    if (!matId) continue;

                    if (!mrpMap.has(matId)) {
                        mrpMap.set(matId, {
                            material_id: item.material_id,
                            material_code: item.material_code,
                            material_name: item.material_name,
                            unit: item.unit,
                            supplier_name: item.supplier_name,
                            reference_price: Number(item.reference_price || 0),
                            wastage_percent: Number(item.wastage_percent || 0),
                            gross_requirement: 0,
                            gross_raw: 0,
                            supplier_stock: 0,
                            details: []
                        });
                    }

                    const existing = mrpMap.get(matId);
                    existing.gross_requirement += Number(item.gross_requirement || 0);
                    existing.gross_raw += Number(item.gross_raw || 0);
                    existing.supplier_stock = Math.max(existing.supplier_stock, Number(item.supplier_stock || 0)); // Tồn kho NCC không cộng dồn theo plan, mà lấy theo thực tế
                    // Cập nhật wastage_percent lớn nhất nếu khác nhau
                    if (Number(item.wastage_percent || 0) > existing.wastage_percent) {
                        existing.wastage_percent = Number(item.wastage_percent || 0);
                    }
                    if (item.details && Array.isArray(item.details)) {
                        existing.details.push(...item.details);
                    }
                }
            }
        }

        const mrp_summary = Array.from(mrpMap.values()).map(item => {
            const currentStock = stockMap.get(item.material_id) || 0;
            const totalAvailableStock = currentStock + item.supplier_stock;
            const net = Math.max(0, Math.ceil(item.gross_requirement - totalAvailableStock));
            
            // Gộp trùng sản phẩm trong details
            const detailMap = new Map<string, any>();
            item.details.forEach((d: any) => {
                const key = d.product_name;
                if (!detailMap.has(key)) {
                    detailMap.set(key, { ...d });
                } else {
                    const ed = detailMap.get(key);
                    ed.qty_needed += Number(d.qty_needed || 0);
                    ed.gross_req += Number(d.gross_req || 0);
                }
            });

            return {
                ...item,
                available_stock: currentStock,
                net_requirement: net,
                details: Array.from(detailMap.values())
            };
        });

        // Gộp dữ liệu Outsourcing
        const outsourcingMap = new Map<string, any>();
        for (const p of plansToProcess) {
            if (p.outsourcing_data && Array.isArray(p.outsourcing_data)) {
                for (const item of p.outsourcing_data) {
                    const key = `${item.product_sku}_${item.step_name}`;
                    if (!outsourcingMap.has(key)) {
                        outsourcingMap.set(key, {
                            product_sku: item.product_sku,
                            step_name: item.step_name,
                            supplier_name: item.supplier_name,
                            unit_price: Number(item.unit_price || 0),
                            quantity: 0,
                            total_cost: 0
                        });
                    }
                    const existing = outsourcingMap.get(key);
                    existing.quantity += Number(item.quantity || 0);
                    existing.total_cost += Number(item.total_cost || 0);
                }
            }
        }
        const outsourcing_summary = Array.from(outsourcingMap.values());

        return {
            customer_list,
            plan_codes,
            mrp_summary,
            outsourcing_summary
        };
    }

    // --- MỚI: Version History, Production Status, Sync BOD ---
    async getHistory(planId: number) {
        return this.historyRepo.find({
            where: { pfo_id: planId },
            order: { version: 'DESC' }
        });
    }

    async getProductionStatus(planId: number) {
        // Lấy WorkOrders của plan
        const workOrders = await this.woRepo.find({
            where: { pfo_id: planId },
            relations: ['steps', 'production_order']
        });
        
        // Lấy POs
        const pos = await this.poRepo.find({
            where: { pfo_id: planId },
            relations: ['items']
        });

        const plan = await this.planRepo.findOne({
            where: { id: planId },
            relations: ['sales_order']
        });

        return {
            workOrders,
            purchaseOrders: pos,
            salesOrders: plan?.sales_order ? [plan.sales_order] : []
        };
    }

    async initProduction(planId: number) {
        const plan = await this.planRepo.findOne({
            where: { id: planId },
            relations: ['sales_order', 'sales_order.items', 'sales_order.items.product']
        });
        if (!plan) throw new NotFoundException('Plan not found');

        // Check if any WorkOrder already exists for this plan
        const existingWos = await this.woRepo.find({ where: { pfo_id: planId } });
        if (existingWos.length > 0) {
            return { message: 'Đã khởi tạo Lệnh sản xuất rồi' };
        }

        const defaultSteps = [
            'Mua NPL', 'Nối vải', 'Chần gòn', 'Thêu', 'In ấn', 'Gia công May', 'Đóng gói', 'Giao hàng'
        ];

        let createdCount = 0;
        for (const so of (plan.sales_order ? [plan.sales_order] : [])) {
            const lines = so.items.filter(item => item.product);
            const reserved = new Set(lines.map(item => item.product.sku));
            const nextSuffix = new Map<string, number>();
            if (reserved.size < lines.length) lines.sort((a, b) => a.id - b.id);
            for (const item of lines) {
                
                const routings = await this.productsService.getRoutings(item.product.id);
                
                let stepsToCreate = [];
                if (routings && routings.length > 0) {
                    stepsToCreate = routings.map((r: any, idx: number) => ({
                        step_name: r.step_name || r.process?.name || `Step ${idx + 1}`,
                        order_index: idx + 1,
                        assigned_to: r.supplier?.name || null,
                        supplier_id: r.supplier_id || null,
                        status: 'PENDING'
                    }));
                } else {
                    stepsToCreate = defaultSteps.map((name, idx) => ({
                        step_name: name,
                        order_index: idx + 1,
                        status: 'PENDING'
                    }));
                }

                const sku = item.product.sku;
                let suffix = nextSuffix.get(sku) || 1;
                // A real SKU such as A-2 must keep its unsuffixed code.
                while (suffix > 1 && reserved.has(`${sku}-${suffix}`)) suffix++;
                nextSuffix.set(sku, suffix + 1);
                const wo = this.woRepo.create({
                    code: `WO-${plan.code}-${sku}${suffix === 1 ? '' : '-' + suffix}`,
                    product_sku: item.product.sku,
                    quantity: Number(item.quantity),
                    pfo_id: planId,
                    status: WorkOrderStatus.PENDING,
                    steps: stepsToCreate
                });
                await this.woRepo.save(wo);
                createdCount++;
            }
        }
        
        return { message: `Đã khởi tạo ${createdCount} Lệnh sản xuất`, planId };
    }

    async syncBodFollowUp(planId: number) {
        const plan = await this.planRepo.findOne({
            where: { id: planId },
            relations: ['sales_order']
        });
        if (!plan) throw new NotFoundException('Plan not found');

        const { workOrders, purchaseOrders } = await this.getProductionStatus(planId);

        let nplCheckboxes = [];
        let prodCheckboxes = [];
        let nplNote = '';
        
        const hasDeliveredMaterial = purchaseOrders.some(po => po.type === POType.MATERIAL && [POStatus.DELIVERED, POStatus.COMPLETED].includes(po.status));
        if (hasDeliveredMaterial) {
            nplCheckboxes.push('fabric');
            nplCheckboxes.push('quilt'); // Giả sử vải và gòn chung
            nplNote += ` Đã giao nguyên liệu (PO cập nhật: ${new Date().toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}).`;
        }

        const hasCompletedWo = workOrders.some(wo => wo.status === WorkOrderStatus.COMPLETED);
        const hasInProgressWo = workOrders.some(wo => wo.status === WorkOrderStatus.IN_PROGRESS);
        
        if (hasDeliveredMaterial) prodCheckboxes.push('fabric');
        if (hasInProgressWo || hasCompletedWo) {
            prodCheckboxes.push('process');
        }

        // Cập nhật lại vào các SalesOrder của KHSX này
        for (const so of (plan.sales_order ? [plan.sales_order] : [])) {
            const currentBod = so.bod_follow_up || {};
            
            // Lấy existing checkboxes và merge
            const extNpl = currentBod.npl_checkboxes || [];
            const extProd = currentBod.prod_checkboxes || [];
            
            const newNpl = Array.from(new Set([...extNpl, ...nplCheckboxes]));
            const newProd = Array.from(new Set([...extProd, ...prodCheckboxes]));
            
            so.bod_follow_up = {
                ...currentBod,
                npl_checkboxes: newNpl,
                prod_checkboxes: newProd,
                npl_note: currentBod.npl_note ? currentBod.npl_note + nplNote : nplNote
            };
            
            await this.orderRepo.save(so);
        }

        return { message: 'Đồng bộ BOD FollowUp thành công', planId };
    }
}
