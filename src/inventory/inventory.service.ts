import { Injectable, BadRequestException, ConflictException, NotFoundException, Inject, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, EntityManager } from 'typeorm';
import { StockHistory } from './stock-history.entity';
import { InventoryStock } from './inventory-stock.entity';
import { GoodsReceipt, GoodsReceiptStatus } from './entities/goods-receipt.entity';
import { GoodsReceiptItem } from './entities/goods-receipt-item.entity';
import { ShippingCarrier } from './entities/shipping-carrier.entity';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { PurchaseOrder, POStatus, POType } from '../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import { EXPORTED_DELIVERY_STATUSES } from '../sales/delivery-status';
// Trạng thái đơn bán (gói SALES) — dùng chuỗi để không import entity chéo gói (module-boundaries).
const SalesOrderStatus = {
  PARTIAL_DELIVERY: 'PARTIAL_DELIVERY',
  DELIVERED: 'DELIVERED',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { SalesOrderItem, BookingStatus } from '../sales/sales-order-item.entity';
import { ProductsService } from '../products/products.service';
import { GoodsIssue, GoodsIssueDeliveryMode, GoodsIssueStatus, GoodsIssueType } from './entities/goods-issue.entity';
import { GoodsIssueItem } from './entities/goods-issue-item.entity';
import { SupplierStock } from './entities/supplier-stock.entity';
import { SupplierTransaction, SupplierTransactionType } from './entities/supplier-transaction.entity';
import { FinanceService } from '../finance/finance.service';
import { PlanningService } from '../planning/planning.service';
// Giá trị trạng thái PFO (gói PRODUCTION) — dùng chuỗi để không import entity chéo gói (module-boundaries).
const PfoStatus = {
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  WAITING_VENDOR: 'WAITING_VENDOR',
  MATERIAL_PREP: 'MATERIAL_PREP',
  IN_PRODUCTION: 'IN_PRODUCTION',
  READY_TO_SHIP: 'READY_TO_SHIP',
  RECEIVING: 'RECEIVING',
  RECONCILIATION: 'RECONCILIATION',
  CLOSED: 'CLOSED',
} as const;
import * as dayjs from 'dayjs';

@Injectable()
export class InventoryService {
  constructor(
    @InjectRepository(StockHistory) private historyRepo: Repository<StockHistory>,
    @InjectRepository(InventoryStock) private stockRepo: Repository<InventoryStock>,
    @InjectRepository(Product) private productRepo: Repository<Product>,
    @InjectRepository(Material) private materialRepo: Repository<Material>,
    @InjectRepository(GoodsReceipt) private receiptRepo: Repository<GoodsReceipt>,
    @InjectRepository(GoodsReceiptItem) private receiptItemRepo: Repository<GoodsReceiptItem>,
    @InjectRepository(ShippingCarrier) private carrierRepo: Repository<ShippingCarrier>,
    @InjectRepository(Supplier) private supplierRepo: Repository<Supplier>,
    @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem) private poItemRepo: Repository<PurchaseOrderItem>,
    @InjectRepository(SalesDelivery) private deliveryRepo: Repository<SalesDelivery>,
    @InjectRepository(GoodsIssue) private goodsIssueRepo: Repository<GoodsIssue>,
    @InjectRepository(GoodsIssueItem) private giItemRepo: Repository<GoodsIssueItem>,
    @InjectRepository(SupplierStock) private supplierStockRepo: Repository<SupplierStock>,
    @InjectRepository(SupplierTransaction) private supplierTxRepo: Repository<SupplierTransaction>,
    private productsService: ProductsService,
    @Inject(forwardRef(() => FinanceService)) private financeService: FinanceService,
    @Inject(forwardRef(() => PlanningService)) private planningService: PlanningService,
  ) { }

  // --- SHIPPING CARRIER MANAGEMENT ---
  async getAllShippingCarriers() {
    return this.carrierRepo.find({ order: { name: 'ASC' } });
  }

  async createShippingCarrier(data: Partial<ShippingCarrier>) {
    const carrier = this.carrierRepo.create(data);
    return this.carrierRepo.save(carrier);
  }

  async updateShippingCarrier(id: number, data: Partial<ShippingCarrier>) {
    await this.carrierRepo.update(id, data);
    return this.carrierRepo.findOne({ where: { id } });
  }

  async deleteShippingCarrier(id: number) {
    await this.carrierRepo.delete(id);
    return { success: true, message: 'Đã xóa đơn vị vận chuyển' };
  }

  async getAllStocks() {
    const stocks = await this.stockRepo.find();
    
    for (const stock of stocks) {
      if (stock.warehouse_code === 'KHO_BTP' && stock.item_type === 'PRODUCT') {
        try {
          const pos = await this.stockRepo.manager.query(`
            SELECT semi_finished_products 
            FROM purchase_orders 
            WHERE type = 'OUTSOURCING' 
            AND semi_finished_products IS NOT NULL
            LIMIT 10
          `);
          
          for (const row of pos) {
            const list = typeof row.semi_finished_products === 'string' ? JSON.parse(row.semi_finished_products) : row.semi_finished_products;
            if (Array.isArray(list)) {
              const btp = list.find((b: any) => Number(b.product_id) === Number(stock.item_id));
              if (btp && btp.btp_name) {
                (stock as any).btp_name = btp.btp_name;
                break;
              }
            }
          }
        } catch (e) {}
      }
    }
    
    return stocks;
  }

  async getHistory() {
    return this.historyRepo.find({ order: { created_at: 'DESC' }, take: 100 });
  }

  async getStockQuantity(itemType: 'PRODUCT' | 'MATERIAL', itemId: number, warehouseCode = 'KHO_TP', manager?: EntityManager): Promise<number> {
    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    if (manager) {
      let stock = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stock) {
        try {
          const newStock = stockRepo.create({
            item_type: itemType,
            item_id: itemId,
            warehouse_code: warehouseCode,
            quantity: 0,
          });
          stock = await stockRepo.save(newStock);
        } catch {
          stock = await stockRepo.findOne({
            where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode },
            lock: { mode: 'pessimistic_write' },
          });
        }
      }
      return Number(stock?.quantity || 0);
    }
    const stock = await stockRepo.findOne({
      where: { item_type: itemType, item_id: itemId, warehouse_code: warehouseCode }
    });
    return Number(stock?.quantity || 0);
  }

  /**
   * Khoá các bản ghi master theo thứ tự cố định (MATERIAL trước PRODUCT, id tăng dần)
   * để đảm bảo thứ tự khoá thống nhất (Master -> InventoryStock) và tránh deadlock.
   */
  async lockMastersInOrder(
    targets: Array<{ itemType: 'PRODUCT' | 'MATERIAL'; itemId: number }>,
    manager: EntityManager,
  ): Promise<{ products: Map<number, Product>; materials: Map<number, Material> }> {
    const productRepo = manager.getRepository(Product);
    const materialRepo = manager.getRepository(Material);

    const materialIds = Array.from(
      new Set(
        targets
          .filter((t) => t.itemType === 'MATERIAL')
          .map((t) => Number(t.itemId))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ).sort((a, b) => a - b);

    const productIds = Array.from(
      new Set(
        targets
          .filter((t) => t.itemType === 'PRODUCT')
          .map((t) => Number(t.itemId))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ).sort((a, b) => a - b);

    const materials = new Map<number, Material>();
    for (const id of materialIds) {
      const mat = await materialRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (mat) materials.set(id, mat);
    }

    const products = new Map<number, Product>();
    for (const id of productIds) {
      const prod = await productRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (prod) products.set(id, prod);
    }

    return { products, materials };
  }

  async adjustStock(
    type: 'IMPORT' | 'EXPORT' | 'OPENING',
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    quantity: number,
    refCode: string,
    note: string,
    warehouse: string, // <--- Tham số mới
    updated_by: string = 'System', // <--- MỚI
    manager?: EntityManager,
  ) {
    if (!warehouse) throw new BadRequestException('Chưa chọn kho');

    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const productRepo = manager ? manager.getRepository(Product) : this.productRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;

    let masterItem: any;
    let itemCode = '';

    // 1. Khoá & Kiểm tra Item Master TRƯỚC khi khoá InventoryStock (thứ tự khoá chuẩn Master -> Stock)
    if (manager) {
      const locked = await this.lockMastersInOrder([{ itemType, itemId }], manager);
      if (itemType === 'PRODUCT') {
        masterItem = locked.products.get(Number(itemId));
        if (!masterItem) throw new BadRequestException('SP không tồn tại');
        itemCode = masterItem.sku;
      } else {
        masterItem = locked.materials.get(Number(itemId));
        if (!masterItem) throw new BadRequestException('NPL không tồn tại');
        itemCode = masterItem.code;
      }
    } else if (itemType === 'PRODUCT') {
      masterItem = await productRepo.findOne({ where: { id: itemId } });
      if (!masterItem) throw new BadRequestException('SP không tồn tại');
      itemCode = masterItem.sku;
    } else {
      masterItem = await materialRepo.findOne({ where: { id: itemId } });
      if (!masterItem) throw new BadRequestException('NPL không tồn tại');
      itemCode = masterItem.code;
    }

    // 2. Lấy hoặc Tạo record tồn kho cho KHO CỤ THỂ (có pessimistic_write lock khi trong transaction)
    let stockRecord: InventoryStock | null = null;
    if (manager) {
      stockRecord = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
        lock: { mode: 'pessimistic_write' },
      });
      if (!stockRecord) {
        try {
          const newRecord = stockRepo.create({
            item_type: itemType,
            item_id: itemId,
            warehouse_code: warehouse,
            quantity: 0,
          });
          stockRecord = await stockRepo.save(newRecord);
        } catch (error) {
          stockRecord = await stockRepo.findOne({
            where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
            lock: { mode: 'pessimistic_write' },
          });
          if (!stockRecord) {
            throw new ConflictException('Could not establish the warehouse stock record', { cause: error });
          }
        }
      }
    } else {
      stockRecord = await stockRepo.findOne({
        where: { item_type: itemType, item_id: itemId, warehouse_code: warehouse },
      });
      if (!stockRecord) {
        stockRecord = stockRepo.create({
          item_type: itemType,
          item_id: itemId,
          warehouse_code: warehouse,
          quantity: 0,
        });
      }
    }

    // 3. Tính toán
    const change = type === 'EXPORT' ? -Number(quantity) : Number(quantity);
    stockRecord.quantity = Number(stockRecord.quantity) + change;

    // Nếu xuất quá tồn kho (tùy nghiệp vụ, ở đây cho phép âm hoặc chặn)
    // if (stockRecord.quantity < 0) throw new BadRequestException('Không đủ tồn kho để xuất');

    await stockRepo.save(stockRecord);

    // 4. Cập nhật Tổng Tồn vào Master (để hiển thị nhanh - Bỏ qua KHO_MAU)
    // Tính tổng lại từ bảng inventory_stock cho chính xác
    const allStocks = await stockRepo.find({ where: { item_type: itemType, item_id: itemId } });
    const totalQty = allStocks
      .filter(s => s.warehouse_code !== 'KHO_MAU')
      .reduce((sum, s) => sum + Number(s.quantity), 0);

    if (itemType === 'PRODUCT') {
      await productRepo.update(itemId, { quantity_in_stock: totalQty });
    } else {
      await materialRepo.update(itemId, { quantity_in_stock: totalQty });
    }

    // 5. Ghi Log
    const history = historyRepo.create({
      type, item_type: itemType, item_id: itemId, item_code: itemCode,
      quantity: quantity,
      balance_after: stockRecord.quantity, // Balance của riêng kho này
      warehouse: warehouse, // Ghi nhận kho
      reference_code: refCode || 'MANUAL',
      note,
      updated_by
    });

    return historyRepo.save(history);
  }

  // --- CHUYỂN ĐỔI BTP (BTP REPURPOSING) ---
  async convertBtp(sourceSku: string, targetSku: string, quantity: number, updatedBy: string = 'System') {
    if (quantity <= 0) throw new BadRequestException('Số lượng chuyển đổi phải lớn hơn 0');
    if (sourceSku === targetSku) throw new BadRequestException('Mã nguồn và đích không được giống nhau');

    const sourceProduct = await this.productRepo.findOne({ where: { sku: sourceSku } });
    if (!sourceProduct) throw new BadRequestException(`Sản phẩm nguồn ${sourceSku} không tồn tại`);

    const targetProduct = await this.productRepo.findOne({ where: { sku: targetSku } });
    if (!targetProduct) throw new BadRequestException(`Sản phẩm đích ${targetSku} không tồn tại`);

    if (sourceProduct.name !== targetProduct.name) {
      throw new BadRequestException('Chỉ được phép chuyển đổi giữa các biến thể của cùng một sản phẩm cha (Cùng Tên)');
    }

    const warehouse = 'KHO_BTP';

    // Kiểm tra tồn kho KHO_BTP của nguồn
    const sourceStock = await this.stockRepo.findOne({ where: { item_type: 'PRODUCT', item_id: sourceProduct.id, warehouse_code: warehouse } });
    if (!sourceStock || Number(sourceStock.quantity) < quantity) {
      throw new BadRequestException(`Tồn kho BTP của ${sourceSku} không đủ (Hiện có: ${sourceStock?.quantity || 0})`);
    }

    const refCode = `CVT-${dayjs().format('YYYYMMDDHHmmss')}`;

    // 1. Xuất kho BTP nguồn
    await this.adjustStock(
      'EXPORT', 'PRODUCT', sourceProduct.id, quantity, refCode,
      `Chuyển đổi ${quantity} BTP sang mã ${targetSku}`, warehouse, updatedBy
    );

    // 2. Nhập kho BTP đích
    await this.adjustStock(
      'IMPORT', 'PRODUCT', targetProduct.id, quantity, refCode,
      `Nhận ${quantity} BTP chuyển đổi từ mã ${sourceSku}`, warehouse, updatedBy
    );

    return { success: true, message: `Đã chuyển đổi thành công ${quantity} BTP từ ${sourceSku} sang ${targetSku}` };
  }

  // --- HÀM RESET DỮ LIỆU TỒN KHO ---
  async resetAllStocks() {
    // 1. Xóa lịch sử
    await this.historyRepo.clear();

    // 2. Xóa chi tiết tồn kho
    await this.stockRepo.clear();

    // 3. Reset Master Data về 0
    await this.productRepo.createQueryBuilder().update().set({ quantity_in_stock: 0 }).execute();
    await this.materialRepo.createQueryBuilder().update().set({ quantity_in_stock: 0 }).execute();

    return { message: 'Đã reset toàn bộ tồn kho về 0' };
  }

  // --- HÀM CHUYỂN KHO (ATOMIC) ---
  async transferStock(
    itemType: 'PRODUCT' | 'MATERIAL',
    itemId: number,
    quantity: number,
    fromWh: string,
    toWh: string,
    note: string,
    updated_by: string = 'System'
  ) {
    if (!fromWh || !toWh) throw new BadRequestException('Vui lòng chọn đủ 2 kho');
    if (fromWh === toWh) throw new BadRequestException('Kho đi và kho đến phải khác nhau');

    const runTransfer = async (manager?: EntityManager) => {
      // Xuất kho nguồn
      await this.adjustStock('EXPORT', itemType, itemId, quantity, `TRANSFER_OUT`, `Chuyển tới ${toWh}: ${note}`, fromWh, updated_by, manager);

      // Nhập kho đích
      await this.adjustStock('IMPORT', itemType, itemId, quantity, `TRANSFER_IN`, `Nhận từ ${fromWh}: ${note}`, toWh, updated_by, manager);

      return { message: 'Chuyển kho thành công' };
    };

    if (typeof this.stockRepo?.manager?.transaction === 'function') {
      return this.stockRepo.manager.transaction((manager) => runTransfer(manager));
    }
    return runTransfer();
  }

    async getReceiptsByPo(poId: number) {
        return this.receiptRepo.find({
            where: { po_id: poId },
            relations: ['items']
        });
    }

  // --- SUPPLIER STOCK MANAGEMENT ---
  async adjustSupplierStock(
    supplierId: number,
    materialId: number,
    quantityChange: number,
    type: SupplierTransactionType,
    referenceCode: string,
    note: string,
    manager?: EntityManager,
  ) {
    const supplierStockRepo = manager ? manager.getRepository(SupplierStock) : this.supplierStockRepo;
    const supplierTxRepo = manager ? manager.getRepository(SupplierTransaction) : this.supplierTxRepo;

    let stock = manager
      ? await supplierStockRepo.findOne({
          where: { supplier_id: supplierId, material_id: materialId },
          lock: { mode: 'pessimistic_write' },
        })
      : await supplierStockRepo.findOne({
          where: { supplier_id: supplierId, material_id: materialId },
        });

    if (!stock) {
      stock = supplierStockRepo.create({
        supplier_id: supplierId,
        material_id: materialId,
        quantity: 0
      });
    }

    stock.quantity = Number(stock.quantity) + Number(quantityChange);
    await supplierStockRepo.save(stock);

    const tx = supplierTxRepo.create({
      supplier_id: supplierId,
      material_id: materialId,
      type,
      quantity: quantityChange,
      balance_after: stock.quantity,
      reference_code: referenceCode,
      note
    });
    await supplierTxRepo.save(tx);

    return stock;
  }

  async getSupplierStocks(supplierId: number, startDate?: string, endDate?: string) {
    const stocks = await this.supplierStockRepo.find({
      where: { supplier_id: supplierId },
      relations: ['material']
    });

    const query = this.supplierTxRepo.createQueryBuilder('tx')
      .leftJoinAndSelect('tx.material', 'material')
      .where('tx.supplier_id = :supplierId', { supplierId })
      .orderBy('tx.created_at', 'DESC');

    if (startDate) query.andWhere('tx.created_at >= :startDate', { startDate });
    if (endDate) query.andWhere('tx.created_at <= :endDate', { endDate });

    const transactions = await query.getMany();
    return { stocks, transactions };
  }

  async getAllSupplierStocks() {
    return this.supplierStockRepo.find({
      relations: ['material']
    });
  }

  // --- GOODS RECEIPT FLOW ---

  async createDraftReceipt(data: { po_id?: number | null; items: any[]; note?: string; code?: string }) {
    if (data.po_id) {
      const po = await this.poRepo.findOne({ where: { id: data.po_id } });
      if (!po) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');
      if (po.status === POStatus.CANCELLED || po.status === POStatus.COMPLETED) {
        throw new BadRequestException(`Không thể tạo phiếu nhập nháp: PO đang ở trạng thái ${po.status}`);
      }
    }

    // 1. Create Header
    const receipt = this.receiptRepo.create({
      code: data.code || `PNK-${Date.now()}`,
      po_id: data.po_id ?? null,
      status: GoodsReceiptStatus.DRAFT,
      note: data.note
    });
    await this.receiptRepo.save(receipt);

    // 2. Create Items
    if (data.items && data.items.length > 0) {
      for (const item of data.items) {
        const rItem = this.receiptItemRepo.create({
          receipt: receipt,
          material_id: item.material_id,
          product_id: item.product_id,
          po_item_id: item.po_item_id,
          quantity: item.quantity,
          packing_data: item.packing_data || null
        });
        await this.receiptItemRepo.save(rItem);
      }
    }

    return receipt;
  }

  async getPendingReceipts() {
    return this.receiptRepo.find({
      where: { status: GoodsReceiptStatus.DRAFT },
      relations: [
        'items',
        'items.material',
        'items.product',
        'items.po_item',
        'purchase_order',
        'purchase_order.supplier',
        'purchase_order.items',
        'purchase_order.items.material',
        'purchase_order.items.product',
        'purchase_order.pfo',
        'purchase_order.pfo.sales_order',
        'purchase_order.pfo.sales_order.customer'
      ],
      order: { created_at: 'DESC' }
    });
  }

  async deleteDraftReceipt(id: number) {
    const receipt = await this.receiptRepo.findOne({ where: { id } });
    if (!receipt) throw new BadRequestException('Phiếu nhập không tồn tại');
    if (receipt.status !== GoodsReceiptStatus.DRAFT) throw new BadRequestException('Chỉ xóa được phiếu nháp');
    await this.receiptRepo.delete(id);
    return { success: true, message: 'Đã xóa phiếu nhập' };
  }

  private static readonly ALLOWED_RECEIPT_PO_STATUSES = [
    POStatus.CONFIRMED,
    POStatus.ORDERED,
    POStatus.PARTIAL_DELIVERED,
  ];

  private static readonly BLOCKED_GI_PO_STATUSES = [
    POStatus.DRAFT,
    POStatus.COMPLETED,
    POStatus.CANCELLED,
  ];

  private static readonly BLOCKED_GI_PFO_STATUSES = [
    PfoStatus.READY_TO_SHIP,
    PfoStatus.RECEIVING,
    PfoStatus.RECONCILIATION,
    PfoStatus.CLOSED,
  ];

  private static readonly ADVANCEABLE_PFO_STATUSES = [
    PfoStatus.DRAFT,
    PfoStatus.PENDING_APPROVAL,
    PfoStatus.WAITING_VENDOR,
    PfoStatus.MATERIAL_PREP,
  ];

  async confirmReceipt(id: number, data?: { items?: any[], actual_receive_date?: string, shipping_fee?: number, delivery_note_url?: string }, warehouseCode: string = 'KHO_NPL', updated_by: string = 'System') {
    const receipt = await this.receiptRepo.findOne({
      where: { id },
      relations: ['items', 'purchase_order', 'purchase_order.items']
    });
    if (!receipt) throw new BadRequestException('Phiếu nhập không tồn tại');
    if (receipt.status !== GoodsReceiptStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');

    if (receipt.po_id || receipt.purchase_order) {
      const po = receipt.purchase_order || (receipt.po_id ? await this.poRepo.findOne({ where: { id: receipt.po_id } }) : null);
      if (!po) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');
      if (!InventoryService.ALLOWED_RECEIPT_PO_STATUSES.includes(po.status)) {
        throw new BadRequestException(
          `Không thể xác nhận nhập kho: PO đang ở trạng thái ${po.status} (chỉ cho phép khi PO ở trạng thái CONFIRMED, ORDERED hoặc PARTIAL_DELIVERED)`
        );
      }
    }

    // Cập nhật thông tin phiếu nếu có
    if (data) {
      if (data.actual_receive_date) receipt.actual_receive_date = data.actual_receive_date;
      if (data.shipping_fee !== undefined) receipt.shipping_fee = data.shipping_fee;
      if (data.delivery_note_url !== undefined) receipt.delivery_note_url = data.delivery_note_url;

      // Cập nhật số lượng item
      if (data.items && data.items.length > 0) {
        for (const inputItem of data.items) {
          const matchedItem = receipt.items.find(i => i.id === inputItem.id);
          if (matchedItem) {
            matchedItem.quantity = inputItem.quantity;
            await this.receiptItemRepo.save(matchedItem);
          }
        }
      }
      await this.receiptRepo.save(receipt);
    }

    // 1. Loop items and import to stock
    let totalValue = 0;

    for (const item of receipt.items) {
      if (item.material_id) {
        await this.adjustStock(
          'IMPORT',
          'MATERIAL',
          item.material_id,
          item.quantity,
          receipt.code,
          `Nhập kho từ PO ${receipt.po_id ? '#' + receipt.po_id : ''}`,
          warehouseCode,
          updated_by
        );
      } else if (item.product_id) {
        let targetWarehouse = warehouseCode === 'KHO_NPL' ? 'KHO_TP' : warehouseCode;
        if (receipt.purchase_order?.type === 'OUTSOURCING' && !item.po_item_id) {
            targetWarehouse = 'KHO_BTP';
        }

        await this.adjustStock(
          'IMPORT',
          'PRODUCT',
          item.product_id,
          item.quantity,
          receipt.code,
          `Nhập kho từ PO ${receipt.po_id ? '#' + receipt.po_id : ''}`,
          targetWarehouse,
          updated_by
        );

        // [MỚI] Tự động trừ Tồn kho NPL của NCC dựa trên Định mức (BOM)
        if (receipt.purchase_order && receipt.purchase_order.supplier_id) {
          const product = await this.productRepo.findOne({ where: { id: item.product_id } });
          if (product) {
            const boms = await this.productsService.getProductBOM(product.sku);
            for (const bom of boms) {
              const qtyConsumed = Number(bom.quantity || 0) * Number(item.quantity);
              if (qtyConsumed > 0) {
                await this.adjustSupplierStock(
                  receipt.purchase_order.supplier_id,
                  bom.material_id,
                  -qtyConsumed,
                  SupplierTransactionType.CONSUME_NPL,
                  receipt.code,
                  `Khấu trừ NPL sản xuất ${product.sku} (SL: ${item.quantity})`
                );
              }
            }
          }
        }
      }

      // Calculate Debt: Find PO Price
      if (receipt.po_id && item.po_item_id) {
        const poItem = await this.poItemRepo.findOne({ where: { id: item.po_item_id } });
        if (poItem) {
          totalValue += Number(item.quantity) * Number(poItem.unit_price);
        }
      }
    }

    // 2. Update Supplier Debt
    // Cộng thêm phí vận chuyển vào công nợ
    const totalDebt = totalValue + Number(receipt.shipping_fee || 0);

    if (receipt.purchase_order && receipt.purchase_order.supplier_id && totalDebt > 0) {
      const supplier = await this.supplierRepo.findOne({ where: { id: receipt.purchase_order.supplier_id } });
      if (supplier) {
        supplier.debt = Number(supplier.debt || 0) + totalDebt;
        await this.supplierRepo.save(supplier);
      }
    }

    // Cập nhật thông tin vào PO
    if (receipt.po_id) {
      const po = await this.poRepo.findOne({ where: { id: receipt.po_id } });
      if (po) {
        po.total_amount = Number(po.total_amount || 0) + Number(receipt.shipping_fee || 0);
        await this.poRepo.save(po);
      }
    }

    // 3. Update Receipt Status
    receipt.delivery_date = new Date().toISOString();
    receipt.status = GoodsReceiptStatus.COMPLETED;
    await this.receiptRepo.save(receipt);

    // 4. --- MỚI: Auto-detect Partial / Full Delivery → Update PO Status ---
    if (receipt.po_id && receipt.purchase_order) {
      await this.updatePODeliveryStatus(receipt.po_id);
    }

    return { message: 'Đã nhập kho thành công', receipt };
  }

  // --- MỚI: Kiểm tra và cập nhật PO delivery status ---
  private async updatePODeliveryStatus(poId: number) {
    try {
      const po = await this.poRepo.findOne({ where: { id: poId }, relations: ['items'] });
      if (!po || !po.items || po.items.length === 0) return;
      if ([POStatus.COMPLETED, POStatus.CANCELLED].includes(po.status)) return;

      // Lấy tất cả phiếu nhập đã confirmed cho PO này
      const allReceipts = await this.receiptRepo.find({
        where: { po_id: poId, status: GoodsReceiptStatus.COMPLETED },
        relations: ['items']
      });

      // Tính tổng đã nhận per PO item
      const totalReceived = new Map<number, number>();
      for (const gr of allReceipts) {
        for (const ri of (gr.items || [])) {
          if (ri.po_item_id) {
            totalReceived.set(
              ri.po_item_id,
              (totalReceived.get(ri.po_item_id) || 0) + Number(ri.quantity)
            );
          }
        }
      }

      // So sánh vs PO items
      let allDelivered = true;
      let anyDelivered = false;

      for (const poItem of po.items) {
        const received = totalReceived.get(poItem.id) || 0;
        if (received > 0) anyDelivered = true;
        if (received < Number(poItem.quantity) * 0.95) allDelivered = false; // Tolerance 5%
      }

      // Update PO status
      if (allDelivered) {
        po.status = 'DELIVERED' as any;
      } else if (anyDelivered) {
        po.status = 'PARTIAL_DELIVERED' as any;
      }
      // Nếu chưa giao gì thì giữ nguyên status

      await this.poRepo.save(po);
    } catch (e) {
      console.error('Auto-update PO delivery status failed:', e);
      // Không throw — không block nhập kho
    }
  }

  // --- SALES DELIVERY CONFIRMATION FLOW ---

  async getPendingDeliveries() {
    return this.deliveryRepo.find({
      where: { status: 'PENDING_EXPORT' }, // Or whatever status was set in SalesService
      relations: ['sales_order', 'sales_order.customer', 'items'],
      order: { created_at: 'DESC' }
    });
  }

  async getCompletedDeliveries() {
    return this.deliveryRepo.find({
      where: { status: In(EXPORTED_DELIVERY_STATUSES) },
      relations: ['sales_order', 'sales_order.customer', 'items'],
      order: { created_at: 'DESC' }
    });
  }

  async confirmStockExport(deliveryId: number, warehouseCode: string = 'KHO_TP', updated_by: string = 'System') {
    return this.deliveryRepo.manager.transaction(async manager => {
      const deliveries = manager.getRepository(SalesDelivery);
      const orders = manager.getRepository<any>('SalesOrder');
      const products = manager.getRepository(Product);
      const entry = await deliveries.findOne({ where: { id: deliveryId } });
      if (!entry) throw new BadRequestException('Phiếu xuất không tồn tại');

      // Serialize exports for the same order, then lock the delivery before reading its items.
      const order = await orders.findOne({
        where: { id: entry.order_id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) throw new BadRequestException('Đơn hàng không tồn tại');
      if (order.status === SalesOrderStatus.CANCELLED || order.status === SalesOrderStatus.COMPLETED) {
        throw new BadRequestException(
          order.status === SalesOrderStatus.CANCELLED
            ? 'Không thể xác nhận xuất kho: đơn hàng đã bị hủy (CANCELLED)'
            : 'Không thể xác nhận xuất kho: đơn hàng đã hoàn thành (COMPLETED)',
        );
      }

      const lockedDelivery = await deliveries.findOne({
        where: { id: deliveryId },
        lock: { mode: 'pessimistic_write' },
      });
      if (lockedDelivery?.status !== 'PENDING_EXPORT') {
        throw new BadRequestException('Phiếu đã xử lý hoặc không ở trạng thái chờ xuất');
      }

      const delivery = await deliveries.findOneOrFail({
        where: { id: deliveryId },
        relations: ['items', 'sales_order'],
      });
      let totalCogs = 0;
      for (const item of delivery.items) {
        if (!item.sku) continue;
        const product = await products.findOne({
          where: { sku: item.sku },
          relations: ['components', 'components.child_product'],
        });
        if (!product) throw new BadRequestException(`Không tìm thấy sản phẩm ${item.sku}`);

        try {
          const components = product.components;
          const quantity = Number(item.quantity);
          const stockItems = components?.length
            ? components.flatMap(component => component.child_product
              ? [{ id: component.child_product.id, quantity: quantity * Number(component.quantity) }]
              : [])
            : [{ id: product.id, quantity }];

          for (const stockItem of stockItems) {
            await this.adjustStock(
              'EXPORT', 'PRODUCT', stockItem.id, stockItem.quantity, delivery.code,
              `Xuất ${item.sku} (Đơn ${order.order_code})`, warehouseCode, updated_by, manager,
            );
            await products.createQueryBuilder()
              .update()
              .set({
                booking_stock: () => 'GREATEST(0, COALESCE(booking_stock, 0) - :quantity)',
                approved_booking_stock: () => 'GREATEST(0, COALESCE(approved_booking_stock, 0) - :quantity)',
              })
              .where('id = :id', stockItem)
              .execute();
          }
          totalCogs += quantity * Number(product.cost_price || 0);
        } catch (e) {
          throw new BadRequestException(`Lỗi xuất kho ${item.sku}: ${e.message}`);
        }
      }

      await deliveries.update(deliveryId, { status: 'SHIPPED' });
      delivery.status = 'SHIPPED';
      if (order.status !== SalesOrderStatus.COMPLETED && order.status !== SalesOrderStatus.CANCELLED) {
        const orderItems = await manager.getRepository(SalesOrderItem).find({ where: { order_id: order.id } });
        const exported = await deliveries.find({
          where: { order_id: order.id, status: In(EXPORTED_DELIVERY_STATUSES) },
          relations: ['items'],
        });
        const orderedBySku = new Map<string, number>();
        const exportedBySku = new Map<string, number>();
        for (const item of orderItems) {
          orderedBySku.set(item.sku, (orderedBySku.get(item.sku) ?? 0) + Number(item.quantity));
        }
        for (const shipped of exported) {
          for (const item of shipped.items) {
            exportedBySku.set(item.sku, (exportedBySku.get(item.sku) ?? 0) + Number(item.quantity));
          }
        }
        const fullyExported = orderedBySku.size > 0 && [...orderedBySku].every(
          ([sku, quantity]) => (exportedBySku.get(sku) ?? 0) >= quantity,
        );
        const status = fullyExported ? SalesOrderStatus.DELIVERED : SalesOrderStatus.PARTIAL_DELIVERY;
        if (order.status !== status) {
          await orders.save({ id: order.id, status });
          (delivery.sales_order as any).status = status;
        }
      }

      if (totalCogs > 0) {
        await this.financeService.createTransaction({
          date: new Date().toISOString().split('T')[0],
          type: 'EXPENSE',
          amount: totalCogs,
          reference_code: delivery.code,
          reference_type: 'GOODS_ISSUE_PRODUCT',
          description: `Giá vốn xuất kho sản phẩm (Phiếu ${delivery.code})`,
          allocations: [{ refCode: order.order_code, amount: totalCogs }],
          partner_name: delivery.sales_order.customer?.name || order.customer_name || 'Khách hàng',
        }, manager);
      }

      return { message: 'Đã xuất kho thành công', delivery };
    });
  }

  // ==========================================
  // --- GOODS ISSUE (PHIẾU XUẤT KHO NPL) ---
  // ==========================================

  async createGoodsIssue(data: any) {
    const gi = this.goodsIssueRepo.create({
      code: data.code || `PXK-${dayjs().format('YYMMDD')}-${String(Math.floor(Math.random() * 1000)).padStart(3, '0')}`,
      type: data.type || 'OUTSOURCING',
      delivery_mode: data.delivery_mode || 'PER_ORDER',
      po_id: data.po_id || null,
      supplier_id: data.supplier_id || null,
      pfo_id: data.pfo_id || null,
      production_order_id: data.production_order_id ? Number(data.production_order_id) : null,
      issue_date: data.issue_date || dayjs().format('YYYY-MM-DD'),
      vehicle: data.vehicle || null,
      note: data.note || null,
      status: GoodsIssueStatus.DRAFT
    });
    const saved = await this.goodsIssueRepo.save(gi);

    if (data.items && data.items.length > 0) {
      for (const item of data.items) {
        const giItem = this.giItemRepo.create({
          issue_id: saved.id,
          material_id: item.material_id,
          quantity: Number(item.quantity),
          material_category: item.material_category || null,
          note: item.note || null
        });
        await this.giItemRepo.save(giItem);
      }
    }

    return this.goodsIssueRepo.findOne({ where: { id: saved.id }, relations: ['items', 'items.material', 'supplier'] });
  }

  private async validateGoodsIssueParents(pfoId?: number | null, poId?: number | null) {
    let po: PurchaseOrder | null = null;
    if (poId) {
      po = await this.poRepo.findOne({ where: { id: poId } });
      if (!po) throw new BadRequestException('PO liên kết không tồn tại');
      if (InventoryService.BLOCKED_GI_PO_STATUSES.includes(po.status)) {
        throw new BadRequestException(`Không thể thao tác phiếu xuất NPL: PO liên kết đang ở trạng thái ${po.status}`);
      }
    }

    const effectivePfoId = pfoId || po?.pfo_id || null;
    if (effectivePfoId) {
      const pfo: any = await this.goodsIssueRepo.manager.findOne('ProductionFulfillmentOrder', { where: { id: effectivePfoId } });
      if (!pfo) throw new BadRequestException('Lệnh SX (PFO) liên kết không tồn tại');
      if (InventoryService.BLOCKED_GI_PFO_STATUSES.includes(pfo.status)) {
        throw new BadRequestException(`Không thể thao tác phiếu xuất NPL: Lệnh SX (PFO) đã qua giai đoạn sản xuất (${pfo.status})`);
      }
    }

    return { po, effectivePfoId };
  }

  async updateGoodsIssue(id: number, data: any) {
    const gi = await this.goodsIssueRepo.findOne({ where: { id }, relations: ['items'] });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');

    // Kiểm tra trạng thái cha hiện tại trước khi sửa
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id);

    // Không cho đổi liên kết PFO / PO / NCC sau khi phiếu đã xác nhận
    if (gi.status !== GoodsIssueStatus.DRAFT) {
      if (data.pfo_id !== undefined && (data.pfo_id ?? null) !== (gi.pfo_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi Lệnh SX (PFO) khi phiếu xuất đã xác nhận');
      }
      if (data.po_id !== undefined && (data.po_id ?? null) !== (gi.po_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi PO liên kết khi phiếu xuất đã xác nhận');
      }
      if (data.supplier_id !== undefined && (data.supplier_id ?? null) !== (gi.supplier_id ?? null)) {
        throw new BadRequestException('Không thể thay đổi Nhà gia công khi phiếu xuất đã xác nhận');
      }
    }

    const nextPfoId = data.pfo_id !== undefined ? data.pfo_id : gi.pfo_id;
    const nextPoId = data.po_id !== undefined ? data.po_id : gi.po_id;
    if ((nextPfoId ?? null) !== (gi.pfo_id ?? null) || (nextPoId ?? null) !== (gi.po_id ?? null)) {
      await this.validateGoodsIssueParents(nextPfoId, nextPoId);
    }

    // Có thể cập nhật metadata khi cha chưa đóng/hủy (liên kết chỉ đổi khi DRAFT)
    if (data.note !== undefined) gi.note = data.note;
    if (data.vehicle !== undefined) gi.vehicle = data.vehicle;
    if (gi.status === GoodsIssueStatus.DRAFT) {
      if (data.supplier_id !== undefined) gi.supplier_id = data.supplier_id;
      if (data.pfo_id !== undefined) gi.pfo_id = data.pfo_id;
      if (data.production_order_id !== undefined) {
        gi.production_order_id = data.production_order_id ? Number(data.production_order_id) : null;
      }
      if (data.po_id !== undefined) gi.po_id = data.po_id;
      if (data.type !== undefined) gi.type = data.type;
      if (data.delivery_mode !== undefined) gi.delivery_mode = data.delivery_mode;
    }
    if (data.issue_date !== undefined) gi.issue_date = data.issue_date;

    await this.goodsIssueRepo.save(gi);

    // CHỈ CHO PHÉP sửa danh sách NPL nếu phiếu còn nháp
    if (data.items && gi.status === GoodsIssueStatus.DRAFT) {
      // Xóa hết item cũ
      if (gi.items && gi.items.length > 0) {
        await this.giItemRepo.remove(gi.items);
      }
      // Tạo lại item mới
      for (const item of data.items) {
        const giItem = this.giItemRepo.create({
          issue_id: gi.id,
          material_id: item.material_id,
          quantity: Number(item.quantity),
          material_category: item.material_category || null,
          note: item.note || null,
          supplier_id: item.supplier_id || null
        });
        await this.giItemRepo.save(giItem);
      }
    }

    return this.goodsIssueRepo.findOne({ where: { id }, relations: ['items', 'items.material', 'supplier'] });
  }

  async getGoodsIssues(query?: { po_id?: number; supplier_id?: number }) {
    const where: any = {};
    if (query?.po_id) where.po_id = query.po_id;
    if (query?.supplier_id) where.supplier_id = query.supplier_id;

    return this.goodsIssueRepo.find({
      where,
      relations: [
        'items', 
        'items.material', 
        'supplier', 
        'purchase_order', 
        'purchase_order.pfo', 
        'purchase_order.pfo.sales_order', 
        'purchase_order.pfo.sales_order.customer', 
        'purchase_order.child_pos', 
        'purchase_order.child_pos.pfo', 
        'purchase_order.child_pos.pfo.sales_order', 
        'purchase_order.child_pos.pfo.sales_order.customer'
      ],
      order: { created_at: 'DESC' }
    });
  }

  async getUnlinkedIssues(pfoId: number, supplierId?: number) {
    if (supplierId !== undefined && (!Number.isSafeInteger(supplierId) || supplierId <= 0)) {
      throw new BadRequestException('supplierId phải là số nguyên dương');
    }

    const baseWhere = {
      pfo_id: pfoId,
      po_id: IsNull(),
      type: GoodsIssueType.OUTSOURCING,
      status: In([GoodsIssueStatus.DRAFT, GoodsIssueStatus.CONFIRMED]),
    };

    const where = supplierId !== undefined
      ? [
          { ...baseWhere, supplier_id: supplierId },
          { ...baseWhere, supplier_id: IsNull() },
        ]
      : baseWhere;

    return this.goodsIssueRepo.find({
      where,
      relations: ['items', 'items.material', 'supplier'],
      order: { created_at: 'DESC' },
    });
  }

  async linkGoodsIssueToPo(id: number, poId: number | string) {
    const gi = Number.isSafeInteger(id) && id > 0
      ? await this.goodsIssueRepo.findOne({ where: { id } })
      : null;
    if (!gi) throw new NotFoundException('Phiếu xuất kho không tồn tại');

    const purchaseOrderId = typeof poId === 'number' || typeof poId === 'string' ? Number(poId) : NaN;
    const po = Number.isSafeInteger(purchaseOrderId) && purchaseOrderId > 0
      ? await this.poRepo.findOne({
        where: { id: purchaseOrderId },
        relations: ['items', 'child_pos', 'child_pos.items'],
      })
      : null;
    if (!po) throw new NotFoundException('Đơn mua hàng không tồn tại');
    if (po.status === POStatus.CANCELLED) {
      throw new BadRequestException('Đơn mua hàng đã bị huỷ');
    }
    if (gi.supplier_id != null && gi.supplier_id !== po.supplier_id) {
      throw new BadRequestException('Nhà cung cấp của đơn mua hàng không khớp phiếu xuất kho');
    }

    const orders = po.type === POType.POOLED ? po.child_pos : [po];
    const matchesIssue = orders.some(order =>
      order.status !== POStatus.CANCELLED
      && (gi.type !== GoodsIssueType.OUTSOURCING || order.type === POType.OUTSOURCING)
      && (gi.pfo_id == null || order.pfo_id === gi.pfo_id
        || order.items?.some(item => item.pfo_id === gi.pfo_id))
    );
    if (!matchesIssue) {
      throw new BadRequestException('Loại đơn mua hàng hoặc lệnh sản xuất không khớp phiếu xuất kho');
    }

    // S5 (#106): kiểm trạng thái PFO/PO cũ và mới trước khi đổi liên kết
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id);
    await this.validateGoodsIssueParents(gi.pfo_id, po.id);

    gi.po_id = po.id;
    return this.goodsIssueRepo.save(gi);
  }

  async getGoodsIssueDetail(id: number) {
    const gi = await this.goodsIssueRepo.findOne({
      where: { id },
      relations: ['items', 'items.material', 'supplier', 'purchase_order']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    return gi;
  }

  private async applyGoodsIssueConfirmationEffects(
    gi: GoodsIssue,
    updated_by: string = 'System',
    manager?: EntityManager,
  ): Promise<GoodsIssue> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const materialRepo = manager ? manager.getRepository(Material) : this.materialRepo;
    const supplierRepo = manager ? manager.getRepository(Supplier) : this.supplierRepo;
    const txManager = manager || giRepo.manager;

    const sortedItems = [...(gi.items || [])].sort(
      (a, b) => Number(a.material_id || 0) - Number(b.material_id || 0),
    );

    // Xuất kho thực tế từng NPL (cùng thứ tự khoá Master -> Stock)
    let totalNplCost = 0;
    for (const item of sortedItems) {
      if (item.material_id) {
        let unitCost = Number(item.material?.cost_price ?? 0);
        if (!item.material && typeof materialRepo?.findOne === 'function') {
          const mat = await materialRepo.findOne({ where: { id: item.material_id } });
          unitCost = Number(mat?.cost_price ?? 0);
        }
        totalNplCost += Number(item.quantity) * unitCost;

        await this.adjustStock(
          'EXPORT', 'MATERIAL', item.material_id,
          Number(item.quantity), gi.code,
          `Xuất cho GC: ${gi.note || gi.code}`,
          'KHO_NPL',
          updated_by,
          manager,
        );

        // [MỚI] Tự động cộng Tồn kho NPL cho NCC khi xuất kho giao NCC
        const actualSupplierId = item.supplier_id || gi.supplier_id;
        if (actualSupplierId && gi.type === GoodsIssueType.OUTSOURCING) {
          await this.adjustSupplierStock(
            actualSupplierId,
            item.material_id,
            Number(item.quantity),
            SupplierTransactionType.RECEIVE_NPL,
            gi.code,
            `Nhận NPL từ Phiếu xuất ${gi.code}`,
            manager,
          );
        }
      }
    }

    // --- MỚI: Cập nhật Finance / SO Profit ---
    if (totalNplCost > 0 && gi.pfo_id) {
      try {
        const plan = await this.planningService?.findOne?.(gi.pfo_id);
        if (plan && plan.sales_order) {
          const salesOrders = [plan.sales_order];
          let totalPlanItems = 0;
          salesOrders.forEach(so => {
            so.items?.forEach(i => {
              totalPlanItems += Number(i.quantity || 0);
            });
          });

          const allocations = [];
          salesOrders.forEach(so => {
            let soItemsQty = 0;
            so.items?.forEach(i => { soItemsQty += Number(i.quantity || 0); });

            let allocatedAmount = 0;
            if (totalPlanItems > 0) {
              allocatedAmount = (soItemsQty / totalPlanItems) * totalNplCost;
            } else {
              allocatedAmount = totalNplCost / salesOrders.length;
            }

            if (allocatedAmount > 0) {
              allocations.push({ refCode: so.order_code, amount: allocatedAmount });
            }
          });

          if (allocations.length > 0) {
            let partnerName = gi.supplier?.name;
            if (!partnerName && gi.supplier_id && typeof supplierRepo?.findOne === 'function') {
              const sup = await supplierRepo.findOne({ where: { id: gi.supplier_id } });
              partnerName = sup?.name;
            }
            await this.financeService.createTransaction({
              date: new Date().toISOString().split('T')[0],
              type: 'EXPENSE',
              amount: totalNplCost,
              reference_code: gi.code,
              reference_type: 'GOODS_ISSUE_NPL',
              description: `Chi phí NPL xuất kho KHSX ${plan.code} (Phiếu ${gi.code})`,
              allocations: allocations,
              partner_name: partnerName || 'Kho Nội Bộ',
            }, manager);
          }
        }
      } catch (e) {
        console.error('Failed to create Finance Transaction for Goods Issue:', e);
      }
    }
    // ----------------------------------------

    gi.status = GoodsIssueStatus.CONFIRMED;
    const saved = await giRepo.save(gi);
    if (!saved.items && gi.items) {
      saved.items = gi.items;
    }

    // [AUTO-UPDATE PFO] Cập nhật KHSX sang IN_PRODUCTION (không ép lùi trạng thái) và tự động duyệt Booking tạm thời
    if (gi.pfo_id && txManager) {
      try {
        const pfo: any = await txManager.findOne('ProductionFulfillmentOrder', { where: { id: gi.pfo_id } });
        if (pfo) {
          if (InventoryService.ADVANCEABLE_PFO_STATUSES.includes(pfo.status)) {
            await txManager.update('ProductionFulfillmentOrder', gi.pfo_id, { status: PfoStatus.IN_PRODUCTION });
          }
          if (pfo.sales_order_id) {
            await txManager.update(
              SalesOrderItem,
              { order_id: pfo.sales_order_id, booking_status: BookingStatus.TEMPORARY },
              { booking_status: BookingStatus.CONFIRMED, booking_expires_at: null },
            );
          }
        }
      } catch (err) {
        console.error('Error auto-updating PFO and bookings on material issue:', err);
      }
    }

    return saved;
  }

  async confirmGoodsIssue(id: number, updated_by: string = 'System', body?: any, manager?: EntityManager) {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    const gi = await giRepo.findOne({
      where: { id },
      relations: ['items', 'items.material']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if (gi.status !== GoodsIssueStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');

    // Kiểm tra trạng thái PFO & PO liên kết trước khi xuất kho / ghi dữ liệu
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id);

    // Cập nhật số lượng và nhà gia công cho từng item
    if (body?.items && body.items.length > 0) {
      for (const inputItem of body.items) {
        const matchedItem = gi.items.find(i => i.id === inputItem.id);
        if (matchedItem) {
          if (inputItem.quantity !== undefined) matchedItem.quantity = inputItem.quantity;
          if (inputItem.supplier_id !== undefined) matchedItem.supplier_id = inputItem.supplier_id;
          await giItemRepo.save(matchedItem);
        }
      }
    }

    if (body?.supplier_id) {
      gi.supplier_id = body.supplier_id;
      await giRepo.save(gi);
    }

    return this.applyGoodsIssueConfirmationEffects(gi, updated_by, manager);
  }

  async markGoodsIssueDelivered(id: number) {
    const gi = await this.goodsIssueRepo.findOne({ where: { id } });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
    if (gi.status !== GoodsIssueStatus.CONFIRMED) {
      throw new BadRequestException('Chỉ có thể đánh dấu đã giao cho phiếu đã xác nhận xuất kho (CONFIRMED)');
    }
    await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id);
    gi.status = GoodsIssueStatus.DELIVERED;
    return this.goodsIssueRepo.save(gi);
  }

  async deleteGoodsIssue(id: number) {
    const gi = await this.goodsIssueRepo.findOne({ 
      where: { id },
      relations: ['items', 'items.material']
    });
    if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');

    // Chặn xóa phiếu đã xác nhận xuất kho hoặc đã giao
    if (gi.status === GoodsIssueStatus.CONFIRMED || gi.status === GoodsIssueStatus.DELIVERED) {
      throw new BadRequestException('Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
    }
    if (gi.status !== GoodsIssueStatus.DRAFT) {
      throw new BadRequestException('Chỉ xóa được phiếu nháp');
    }

    if (gi.items && gi.items.length > 0) {
      await this.giItemRepo.delete({ issue_id: id });
    }
    await this.goodsIssueRepo.delete(id);
    return { success: true, message: 'Đã xóa phiếu xuất kho' };
  }

  // ==========================================================
  // --- PRODUCTION ORDER INTEGRATION HELPERS (PRD-019/028) ---
  // ==========================================================

  async createConfirmedProductionIssue(
    params: {
      productionOrderId: number;
      productionOrderCode: string;
      pfoId?: number | null;
      supplierId?: number | null;
      type?: GoodsIssueType;
      issueDate?: string;
      note?: string;
      updatedBy?: string;
      items: Array<{ material_id: number; quantity: number; note?: string | null }>;
    },
    manager?: EntityManager,
  ): Promise<GoodsIssue | null> {
    const validItems = (params.items || []).filter(
      (i) => Number(i.material_id) > 0 && Number(i.quantity) > 0,
    );
    if (validItems.length === 0) return null;

    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const giItemRepo = manager ? manager.getRepository(GoodsIssueItem) : this.giItemRepo;

    const baseCode = `PXK-${params.productionOrderCode}`;
    const existing = await giRepo.findOne({ where: { code: baseCode } });
    const code = existing
      ? `${baseCode}-${String(Math.floor(100 + Math.random() * 900))}`
      : baseCode;

    const gi = giRepo.create({
      code,
      type: params.type || GoodsIssueType.PRODUCTION,
      delivery_mode: GoodsIssueDeliveryMode.PER_ORDER,
      status: GoodsIssueStatus.DRAFT,
      production_order_id: params.productionOrderId,
      pfo_id: params.pfoId ?? null,
      supplier_id: params.supplierId ?? null,
      issue_date: params.issueDate || dayjs().format('YYYY-MM-DD'),
      note: params.note || `Xuất kho NPL khi bắt đầu lệnh ${params.productionOrderCode}`,
    });
    const savedGi = await giRepo.save(gi);

    const giItems = validItems.map((item) =>
      giItemRepo.create({
        issue_id: savedGi.id,
        material_id: Number(item.material_id),
        quantity: Number(item.quantity),
        note: item.note || `Xuất sản xuất lệnh ${params.productionOrderCode}`,
      }),
    );
    savedGi.items = await giItemRepo.save(giItems);

    return this.applyGoodsIssueConfirmationEffects(savedGi, params.updatedBy || 'System', manager);
  }

  private async getPoIdsForPfo(
    pfoId?: number | null,
    manager?: EntityManager,
  ): Promise<number[]> {
    if (!pfoId) return [];
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const pos = await poRepo.find({ where: { pfo_id: pfoId } });
    const ids = new Set<number>();
    for (const po of pos || []) {
      if (po?.id) ids.add(po.id);
      if (po?.parent_po_id) ids.add(po.parent_po_id);
    }
    return Array.from(ids);
  }

  private isGoodsIssueEligibleForOrder(
    gi: GoodsIssue,
    productionOrderId: number,
    pfoId: number | null | undefined,
    pfoPoIds: Set<number>,
  ): boolean {
    if (gi.production_order_id != null) {
      return Number(gi.production_order_id) === Number(productionOrderId);
    }
    if (pfoId != null) {
      if (gi.pfo_id != null && Number(gi.pfo_id) === Number(pfoId)) return true;
      if (gi.po_id != null && pfoPoIds.has(Number(gi.po_id))) return true;
    }
    return false;
  }

  async getProductionOrderConfirmedIssues(
    params: { productionOrderId: number; pfoId?: number | null },
    manager?: EntityManager,
  ): Promise<GoodsIssue[]> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    const confirmedStatuses = [GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED];
    const where: any[] = [
      { production_order_id: params.productionOrderId, status: In(confirmedStatuses) },
    ];
    if (params.pfoId != null) {
      where.push({ pfo_id: params.pfoId, status: In(confirmedStatuses) });
    }
    if (poIds.length > 0) {
      where.push({ po_id: In(poIds), status: In(confirmedStatuses) });
    }

    const issues = await giRepo.find({
      where,
      relations: ['items', 'items.material', 'items.product'],
      order: { created_at: 'ASC', id: 'ASC' },
    });

    const seen = new Set<number>();
    return (issues || []).filter((gi) => {
      if (seen.has(gi.id)) return false;
      seen.add(gi.id);
      return this.isGoodsIssueEligibleForOrder(
        gi,
        params.productionOrderId,
        params.pfoId,
        poIdSet,
      );
    });
  }

  async lockAndFetchConfirmedIssueItemsForOrder(
    itemIds: number[],
    params: { productionOrderId: number; pfoId?: number | null },
    manager: EntityManager,
  ): Promise<Map<number, { item: GoodsIssueItem; issue: GoodsIssue }>> {
    const uniqueSortedIds = Array.from(
      new Set(itemIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)),
    ).sort((a, b) => a - b);

    const result = new Map<number, { item: GoodsIssueItem; issue: GoodsIssue }>();
    if (uniqueSortedIds.length === 0) return result;

    const giItemRepo = manager.getRepository(GoodsIssueItem);
    const giRepo = manager.getRepository(GoodsIssue);
    const materialRepo = manager.getRepository(Material);
    const productRepo = manager.getRepository(Product);

    const lockedItems = await giItemRepo.find({
      where: { id: In(uniqueSortedIds) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    const issueIds = Array.from(new Set(lockedItems.map((i) => i.issue_id)));
    const issues =
      issueIds.length > 0
        ? await giRepo.find({ where: { id: In(issueIds) } })
        : [];
    const issueMap = new Map<number, GoodsIssue>(issues.map((g) => [g.id, g]));

    const materialIds = Array.from(
      new Set(lockedItems.map((i) => i.material_id).filter((id): id is number => Boolean(id))),
    );
    const productIds = Array.from(
      new Set(lockedItems.map((i) => i.product_id).filter((id): id is number => Boolean(id))),
    );
    const [materials, products] = await Promise.all([
      materialIds.length > 0 ? materialRepo.find({ where: { id: In(materialIds) } }) : Promise.resolve([]),
      productIds.length > 0 ? productRepo.find({ where: { id: In(productIds) } }) : Promise.resolve([]),
    ]);
    const materialMap = new Map<number, Material>(materials.map((m) => [m.id, m]));
    const productMap = new Map<number, Product>(products.map((p) => [p.id, p]));

    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    for (const item of lockedItems) {
      const issue = issueMap.get(item.issue_id);
      if (!issue) continue;
      if (
        issue.status !== GoodsIssueStatus.CONFIRMED &&
        issue.status !== GoodsIssueStatus.DELIVERED
      ) {
        throw new BadRequestException(
          `Phiếu xuất ${issue.code} chưa xác nhận xuất kho (trạng thái: ${issue.status}), không thể dùng làm nguồn tiêu hao`,
        );
      }
      if (
        !this.isGoodsIssueEligibleForOrder(
          issue,
          params.productionOrderId,
          params.pfoId,
          poIdSet,
        )
      ) {
        throw new BadRequestException(
          `Dòng xuất #${item.id} (${issue.code}) không thuộc lệnh sản xuất này`,
        );
      }
      if (item.material_id && !item.material) {
        item.material = materialMap.get(item.material_id) as Material;
      }
      if (item.product_id && !item.product) {
        item.product = productMap.get(item.product_id) as Product;
      }
      result.set(item.id, { item, issue });
    }

    return result;
  }

  async findDraftGoodsIssuesForProductionOrder(
    params: { productionOrderId: number; pfoId?: number | null },
    manager?: EntityManager,
  ): Promise<GoodsIssue[]> {
    const giRepo = manager ? manager.getRepository(GoodsIssue) : this.goodsIssueRepo;
    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);
    const poIdSet = new Set(poIds);

    const where: any[] = [
      { production_order_id: params.productionOrderId, status: GoodsIssueStatus.DRAFT },
    ];
    if (params.pfoId != null) {
      where.push({ pfo_id: params.pfoId, status: GoodsIssueStatus.DRAFT });
    }
    if (poIds.length > 0) {
      where.push({ po_id: In(poIds), status: GoodsIssueStatus.DRAFT });
    }

    const drafts = await giRepo.find({ where });
    const seen = new Set<number>();
    return (drafts || []).filter((gi) => {
      if (seen.has(gi.id)) return false;
      seen.add(gi.id);
      return this.isGoodsIssueEligibleForOrder(
        gi,
        params.productionOrderId,
        params.pfoId,
        poIdSet,
      );
    });
  }

  async findReceiptsAndImportsForProductionOrder(
    params: {
      productionOrderId?: number;
      productionOrderCode: string;
      productId: number;
      pfoId?: number | null;
      excludeReceiptIds?: number[];
    },
    manager?: EntityManager,
  ): Promise<{
    draftReceipts: Array<{ id: number; code: string; status: string; product_quantity: number }>;
    completedReceipts: Array<{
      id: number;
      code: string;
      status: string;
      actual_receive_date: string | null;
      delivery_date: string | null;
      product_quantity: number;
    }>;
    existingStockImports: StockHistory[];
  }> {
    const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
    const historyRepo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    const poIds = await this.getPoIdsForPfo(params.pfoId, manager);

    const excludedIds = new Set<number>(
      (params.excludeReceiptIds || []).map((id) => Number(id)).filter((id) => Number.isFinite(id)),
    );
    if (params.excludeReceiptIds === undefined) {
      try {
        const prodRepo = manager
          ? manager.getRepository<any>('ProductionOrder')
          : receiptRepo.manager?.getRepository?.<any>('ProductionOrder');
        if (prodRepo && typeof prodRepo.createQueryBuilder === 'function') {
          const linkedQb = prodRepo
            .createQueryBuilder('po')
            .select(['po.id', 'po.completion_receipt_id'])
            .where('po.completion_receipt_id IS NOT NULL');
          if (params.productionOrderId != null) {
            linkedQb.andWhere('po.id != :orderId', { orderId: params.productionOrderId });
          }
          const linkedOrders = await linkedQb.getMany();
          for (const lo of linkedOrders || []) {
            if (lo?.completion_receipt_id != null) {
              excludedIds.add(Number(lo.completion_receipt_id));
            }
          }
        }
      } catch {
        // Ignore in isolated inventory unit tests without ProductionOrder metadata
      }
    }

    let candidateReceipts: GoodsReceipt[] = [];
    if (poIds.length > 0) {
      candidateReceipts = await receiptRepo
        .createQueryBuilder('r')
        .leftJoinAndSelect('r.items', 'items')
        .where('r.status IN (:...statuses)', {
          statuses: [GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED],
        })
        .andWhere('r.po_id IN (:...poIds)', { poIds })
        .orderBy('r.id', 'ASC')
        .getMany();
    }

    const draftReceipts: Array<{ id: number; code: string; status: string; product_quantity: number }> = [];
    const completedReceipts: Array<{
      id: number;
      code: string;
      status: string;
      actual_receive_date: string | null;
      delivery_date: string | null;
      product_quantity: number;
    }> = [];

    for (const receipt of candidateReceipts || []) {
      if (excludedIds.has(Number(receipt.id))) continue;
      const matchingItems = (receipt.items || []).filter(
        (it) => Number(it.product_id) === Number(params.productId),
      );
      if (matchingItems.length === 0) continue;
      const productQty = matchingItems.reduce((sum, it) => sum + Number(it.quantity || 0), 0);
      if (receipt.status === GoodsReceiptStatus.DRAFT) {
        draftReceipts.push({
          id: receipt.id,
          code: receipt.code,
          status: receipt.status,
          product_quantity: Math.round((productQty + Number.EPSILON) * 100) / 100,
        });
      } else if (receipt.status === GoodsReceiptStatus.COMPLETED && productQty > 0) {
        completedReceipts.push({
          id: receipt.id,
          code: receipt.code,
          status: receipt.status,
          actual_receive_date: receipt.actual_receive_date || null,
          delivery_date: receipt.delivery_date || null,
          product_quantity: Math.round((productQty + Number.EPSILON) * 100) / 100,
        });
      }
    }

    const existingStockImports = await historyRepo.find({
      where: {
        type: 'IMPORT',
        item_type: 'PRODUCT',
        item_id: params.productId,
        reference_code: params.productionOrderCode,
      },
      order: { id: 'ASC' },
    });

    return {
      draftReceipts,
      completedReceipts,
      existingStockImports: existingStockImports || [],
    };
  }

  async hasOpenPurchaseOrdersForPfo(
    pfoId?: number | null,
    manager?: EntityManager,
  ): Promise<boolean> {
    if (!pfoId) return false;
    const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
    const pos = await poRepo.find({ where: { pfo_id: pfoId } });
    return (pos || []).some(
      (po) =>
        po.status !== POStatus.CANCELLED &&
        po.status !== POStatus.DELIVERED &&
        po.status !== POStatus.COMPLETED,
    );
  }

  async getMaterialWarehouseStocks(
    materialIds: number[],
    warehouseCode = 'KHO_NPL',
    manager?: EntityManager,
  ): Promise<Record<number, number>> {
    const cleanIds = Array.from(
      new Set(materialIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0)),
    );
    const result: Record<number, number> = {};
    if (cleanIds.length === 0) return result;

    const stockRepo = manager ? manager.getRepository(InventoryStock) : this.stockRepo;
    const rows = await stockRepo.find({
      where: {
        item_type: 'MATERIAL',
        item_id: In(cleanIds),
        warehouse_code: warehouseCode,
      },
    });
    for (const r of rows || []) {
      result[Number(r.item_id)] = Number(r.quantity || 0);
    }
    return result;
  }
}
