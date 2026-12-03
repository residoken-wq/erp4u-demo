import { Injectable, BadRequestException, ConflictException, NotFoundException, Inject, Optional, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In, IsNull, Between, EntityManager } from 'typeorm';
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
import { GoodsIssue, GoodsIssueStatus, GoodsIssueType } from './entities/goods-issue.entity';
import { GoodsIssueItem } from './entities/goods-issue-item.entity';
import { SupplierStock } from './entities/supplier-stock.entity';
import { SupplierTransaction, SupplierTransactionType } from './entities/supplier-transaction.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';
import { FinanceService } from '../finance/finance.service';
import { PlanningService } from '../planning/planning.service';
import {
  DeliveryExportLineInput,
  ExportComponentSnapshotInput,
  SalesReturnSourceService,
} from '../sales/sales-return-source.service';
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

import { SystemService } from '../system/system.service';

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
    @Optional() @Inject(forwardRef(() => SalesReturnSourceService)) private salesReturnSourceService?: SalesReturnSourceService,
    @Optional() @InjectRepository(PurchaseReturnItem) private purchaseReturnItemRepo?: Repository<PurchaseReturnItem>,
    @Optional() private systemService?: SystemService,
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

  async adjustStock(
    type: 'IMPORT' | 'EXPORT',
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

    // 1. Kiểm tra Item Master
    if (itemType === 'PRODUCT') {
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
    const change = type === 'IMPORT' ? Number(quantity) : -Number(quantity);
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

    // 1. Kiểm tra tồn kho tại kho đi (Optional: Nếu muốn chặn âm)
    // const stockSrc = await this.stockRepo.findOne({ where: { item_type: itemType, item_id: itemId, warehouse_code: fromWh } });
    // if (!stockSrc || Number(stockSrc.quantity) < quantity) throw new BadRequestException('Kho nguồn không đủ tồn');

    // 2. Thực hiện chuyển (Transaction logic could be better, but reuse adjustStock is safe enough for now)
    // Xuất kho nguồn
    await this.adjustStock('EXPORT', itemType, itemId, quantity, `TRANSFER_OUT`, `Chuyển tới ${toWh}: ${note}`, fromWh, updated_by);

    // Nhập kho đích
    await this.adjustStock('IMPORT', itemType, itemId, quantity, `TRANSFER_IN`, `Nhận từ ${fromWh}: ${note}`, toWh, updated_by);

    return { message: 'Chuyển kho thành công' };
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
    const supplierStockRepo = manager
      ? manager.getRepository(SupplierStock)
      : this.supplierStockRepo;
    const supplierTxRepo = manager
      ? manager.getRepository(SupplierTransaction)
      : this.supplierTxRepo;

    let stock = await supplierStockRepo.findOne({
      where: { supplier_id: supplierId, material_id: materialId },
      ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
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

  async createDraftReceipt(data: { po_id: number; items: any[]; note?: string }) {
    // 1. Create Header
    const receipt = this.receiptRepo.create({
      code: `PNK-${Date.now()}`,
      po_id: data.po_id,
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
    const confirm = async (manager?: EntityManager) => {
      const receiptRepo = manager?.getRepository(GoodsReceipt) || this.receiptRepo;
      const receiptItemRepo = manager?.getRepository(GoodsReceiptItem) || this.receiptItemRepo;
      const poRepo = manager?.getRepository(PurchaseOrder) || this.poRepo;
      const poItemRepo = manager?.getRepository(PurchaseOrderItem) || this.poItemRepo;
      const supplierRepo = manager?.getRepository(Supplier) || this.supplierRepo;
      if (manager) {
        const source = await receiptRepo.findOne({ where: { id } });
        if (source?.po_id) {
          const po = await poRepo.findOne({ where: { id: source.po_id } });
          if (po?.parent_po_id) {
            const parent = await poRepo.findOne({ where: { id: po.parent_po_id }, lock: { mode: 'pessimistic_write' } });
            if (parent?.status === POStatus.CANCELLED) throw new BadRequestException('PO gộp đã hủy');
          }
          await poRepo.findOne({ where: { id: source.po_id }, lock: { mode: 'pessimistic_write' } });
        }
        await receiptRepo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      }
      const receipt = await receiptRepo.findOne({
        where: { id },
        relations: ['items', 'purchase_order', 'purchase_order.items']
      });
      if (!receipt) throw new BadRequestException('Phiếu nhập không tồn tại');
      if (receipt.status !== GoodsReceiptStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');

      if (receipt.po_id || receipt.purchase_order) {
        const poId = receipt.po_id || receipt.purchase_order.id;
        const po = manager
          ? await poRepo.findOne({ where: { id: poId }, lock: { mode: 'pessimistic_write' } })
          : receipt.purchase_order || await poRepo.findOne({ where: { id: poId } });
        if (!po) throw new BadRequestException('Đơn đặt hàng (PO) liên kết không tồn tại');
        receipt.purchase_order = po;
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
              await receiptItemRepo.save(matchedItem);
            }
          }
        }
        await receiptRepo.save(receipt);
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
            updated_by,
            manager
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
            updated_by,
            manager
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
                    `Khấu trừ NPL sản xuất ${product.sku} (SL: ${item.quantity})`,
                    manager
                  );
                }
              }
            }
          }
        }

        // Calculate Debt: Find PO Price
        if (receipt.po_id && item.po_item_id) {
          const poItem = await poItemRepo.findOne({ where: { id: item.po_item_id } });
          if (poItem) {
            item.return_snapshot = {
              unit_price: Number(poItem.unit_price),
              vat_rate: Number(receipt.purchase_order?.vat_rate || 0),
              product_id: item.product_id || null,
            };
            await receiptItemRepo.save(item);
            totalValue += Number(item.quantity) * item.return_snapshot.unit_price;
          }
        }
      }

      // 2. Update Supplier Debt
      // Cộng thêm phí vận chuyển vào công nợ
      const totalDebt = totalValue + Number(receipt.shipping_fee || 0);

      if (receipt.purchase_order && receipt.purchase_order.supplier_id && totalDebt > 0) {
        const supplier = await supplierRepo.findOne({
          where: { id: receipt.purchase_order.supplier_id },
          ...(manager && { lock: { mode: 'pessimistic_write' } }),
        });
        if (supplier) {
          supplier.debt = Number(supplier.debt || 0) + totalDebt;
          await supplierRepo.save(supplier);
        }
      }

      // Cập nhật thông tin vào PO
      if (receipt.po_id) {
        const po = await poRepo.findOne({ where: { id: receipt.po_id } });
        if (po) {
          po.total_amount = Number(po.total_amount || 0) + Number(receipt.shipping_fee || 0);
          await poRepo.save(po);
        }
      }

      // 3. Update Receipt Status
      receipt.delivery_date = new Date().toISOString();
      receipt.status = GoodsReceiptStatus.COMPLETED;
      await receiptRepo.save(receipt);

      // 4. --- MỚI: Auto-detect Partial / Full Delivery → Update PO Status ---
      if (receipt.po_id && receipt.purchase_order) {
        if (manager) await this.updatePODeliveryStatus(receipt.po_id, manager);
        else await this.updatePODeliveryStatus(receipt.po_id);
      }

      return { message: 'Đã nhập kho thành công', receipt };
    };
    return typeof this.receiptRepo.manager?.transaction === 'function'
      ? this.receiptRepo.manager.transaction(confirm)
      : confirm();
  }

  // --- MỚI: Kiểm tra và cập nhật PO delivery status (đã trừ hàng trả NCC) ---
  async updatePODeliveryStatus(poId: number, manager?: EntityManager) {
    try {
      const poRepo = manager ? manager.getRepository(PurchaseOrder) : this.poRepo;
      const receiptRepo = manager ? manager.getRepository(GoodsReceipt) : this.receiptRepo;
      const returnItemRepo = manager
        ? manager.getRepository(PurchaseReturnItem)
        : this.purchaseReturnItemRepo;

      const po = await poRepo.findOne({ where: { id: poId }, relations: ['items'] });
      if (!po || !po.items || po.items.length === 0) return;
      if ([POStatus.COMPLETED, POStatus.CANCELLED].includes(po.status)) return;

      // Lấy tất cả phiếu nhập đã confirmed cho PO này
      const allReceipts = await receiptRepo.find({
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

      // Trừ phần đã xác nhận xuất trả NCC (STOCK_CONFIRMED / COMPLETED)
      const totalReturned = new Map<number, number>();
      const poItemIds = po.items.map((item) => item.id).filter(Boolean);
      if (returnItemRepo && poItemIds.length > 0) {
        const returnItems = await returnItemRepo.find({
          where: { po_item_id: In(poItemIds) },
          relations: ['purchase_return'],
        });
        for (const retItem of returnItems) {
          const parent = retItem.purchase_return;
          if (
            retItem.po_item_id &&
            parent &&
            parent.return_type === 'VENDOR_RETURN' &&
            ['STOCK_CONFIRMED', 'COMPLETED'].includes(parent.status)
          ) {
            totalReturned.set(
              retItem.po_item_id,
              (totalReturned.get(retItem.po_item_id) || 0) + Number(retItem.quantity || 0),
            );
          }
        }
      }

      // So sánh net_received = total_received - total_returned vs PO items
      let allDelivered = true;
      let anyDelivered = false;

      for (const poItem of po.items) {
        const received = totalReceived.get(poItem.id) || 0;
        const returned = totalReturned.get(poItem.id) || 0;
        const netReceived = Math.max(0, received - returned);
        if (netReceived > 0) anyDelivered = true;
        if (netReceived < Number(poItem.quantity) * 0.95) allDelivered = false; // Tolerance 5%
      }

      // Update PO status
      if (allDelivered) {
        po.status = 'DELIVERED' as any;
      } else if (anyDelivered) {
        po.status = 'PARTIAL_DELIVERED' as any;
      }
      // Nếu chưa giao gì thì giữ nguyên status

      await poRepo.save(po);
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
      if (order.status === 'CANCELLED') {
        const config = await this.systemService?.getValue('SALES_CANCEL_REQUIRE_REVERSAL');
        if (['1', 'true'].includes(String(config).trim().toLowerCase())) {
          throw new BadRequestException('Đơn bán đã hủy');
        }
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
      const exportLines: DeliveryExportLineInput[] = [];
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
          const stockItemMeta = components?.length
            ? components.flatMap(component => component.child_product
              ? [{
                  id: component.child_product.id,
                  quantity: quantity * Number(component.quantity),
                  sku: component.child_product.sku || item.sku,
                  isComboComponent: true,
                  comboRatio: Number(component.quantity),
                  costPrice: Number(component.child_product.cost_price || 0),
                }]
              : [])
            : [{
                id: product.id,
                quantity,
                sku: product.sku || item.sku,
                isComboComponent: false,
                comboRatio: 1,
                costPrice: Number(product.cost_price || 0),
              }];

          const recordedComponents: ExportComponentSnapshotInput[] = [];
          for (const meta of stockItemMeta) {
            const stockItem = { id: meta.id, quantity: meta.quantity };
            const history = await this.adjustStock(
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

            recordedComponents.push({
              componentProductId: meta.id,
              componentSku: meta.sku,
              isComboComponent: meta.isComboComponent,
              comboRatio: meta.comboRatio,
              componentQuantity: meta.quantity,
              componentUnitCostHint: meta.costPrice,
              stockHistoryId: history?.id ?? null,
            });
          }
          totalCogs += quantity * Number(product.cost_price || 0);
          exportLines.push({
            deliveryItemId: (item as any).id ?? null,
            sku: item.sku,
            soldQuantity: quantity,
            productId: product.id,
            soldUnitCost: Number(product.cost_price || 0),
            components: recordedComponents,
          });
        } catch (e) {
          throw new BadRequestException(`Lỗi xuất kho ${item.sku}: ${e.message}`);
        }
      }

      if (this.salesReturnSourceService && exportLines.length > 0) {
        await this.salesReturnSourceService.recordDeliveryExport(manager, {
          orderId: order.id,
          deliveryId: delivery.id,
          deliveryCode: delivery.code,
          warehouseCode,
          lines: exportLines,
        });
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

  private async validateGoodsIssueParents(pfoId?: number | null, poId?: number | null, manager?: EntityManager) {
    let po: PurchaseOrder | null = null;
    if (poId) {
      po = await (manager?.getRepository(PurchaseOrder) || this.poRepo).findOne({ where: { id: poId } });
      if (!po) throw new BadRequestException('PO liên kết không tồn tại');
      if (InventoryService.BLOCKED_GI_PO_STATUSES.includes(po.status)) {
        throw new BadRequestException(`Không thể thao tác phiếu xuất NPL: PO liên kết đang ở trạng thái ${po.status}`);
      }
    }

    const effectivePfoId = pfoId || po?.pfo_id || null;
    if (effectivePfoId) {
      const pfo: any = await (manager || this.goodsIssueRepo.manager).findOne('ProductionFulfillmentOrder', { where: { id: effectivePfoId } });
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

  async confirmGoodsIssue(id: number, updated_by: string = 'System', body?: any) {
    const confirm = async (manager?: EntityManager) => {
      const issueRepo = manager?.getRepository(GoodsIssue) || this.goodsIssueRepo;
      const itemRepo = manager?.getRepository(GoodsIssueItem) || this.giItemRepo;
      const issueManager = manager || issueRepo.manager;
      if (manager) {
        const source = await issueRepo.findOne({ where: { id } });
        if (!source) throw new BadRequestException('Phiếu xuất kho không tồn tại');
        const pos = manager.getRepository(PurchaseOrder);
        const po = source.po_id ? await pos.findOne({ where: { id: source.po_id } }) : null;
        const pfoId = source.pfo_id || po?.pfo_id;
        if (pfoId) {
          const pfo = await manager.findOne<any>('ProductionFulfillmentOrder', { where: { id: pfoId } });
          if (pfo?.sales_order_id) {
            const order = await manager.findOne<any>('SalesOrder', {
              where: { id: pfo.sales_order_id },
              lock: { mode: 'pessimistic_write' },
            });
            if (order?.status === 'CANCELLED') throw new BadRequestException('Đơn bán đã hủy');
          }
        }
        if (po?.parent_po_id) {
          const parent = await pos.findOne({ where: { id: po.parent_po_id }, lock: { mode: 'pessimistic_write' } });
          if (parent?.status === POStatus.CANCELLED) throw new BadRequestException('PO gộp đã hủy');
        }
        if (source.po_id) await pos.findOne({ where: { id: source.po_id }, lock: { mode: 'pessimistic_write' } });
        const locked = await issueRepo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
        if (!locked || locked.po_id !== source.po_id || locked.pfo_id !== source.pfo_id) {
          throw new ConflictException('Nguồn phiếu xuất đã thay đổi');
        }
      }
      const gi = await issueRepo.findOne({
        where: { id },
        relations: ['items', 'items.material']
      });
      if (!gi) throw new BadRequestException('Phiếu xuất kho không tồn tại');
      if (gi.status !== GoodsIssueStatus.DRAFT) throw new BadRequestException('Phiếu đã xử lý');

      // Kiểm tra trạng thái PFO & PO liên kết trước khi xuất kho / ghi dữ liệu
      await this.validateGoodsIssueParents(gi.pfo_id, gi.po_id, manager);

      // Cập nhật số lượng và nhà gia công cho từng item
      if (body?.items && body.items.length > 0) {
        for (const inputItem of body.items) {
          const matchedItem = gi.items.find(i => i.id === inputItem.id);
          if (matchedItem) {
            if (inputItem.quantity !== undefined) matchedItem.quantity = inputItem.quantity;
            if (inputItem.supplier_id !== undefined) matchedItem.supplier_id = inputItem.supplier_id;
            await itemRepo.save(matchedItem);
          }
        }
      }

      if (body?.supplier_id) {
        gi.supplier_id = body.supplier_id;
        await issueRepo.save(gi);
      }

      // Xuất kho thực tế từng NPL
      let totalNplCost = 0;
      const issueCosts = [];
      for (const item of gi.items) {
        if (item.material_id) {
          const quantity = Number(item.quantity);
          const amount = quantity * Number(item.material?.cost_price || 0);
          totalNplCost += amount;
          issueCosts.push({ issueItemId: item.id, quantity, amount });

          await this.adjustStock(
            'EXPORT', 'MATERIAL', item.material_id,
            Number(item.quantity), gi.code,
            `Xuất cho GC: ${gi.note || gi.code}`,
            'KHO_NPL',
            updated_by,
            manager
          );

          // [MỚI] Tự động cộng Tồn kho NPL cho NCC khi xuất kho giao NCC
          const actualSupplierId = item.supplier_id || gi.supplier_id;
          if (actualSupplierId && gi.type === 'OUTSOURCING') {
            await this.adjustSupplierStock(
              actualSupplierId,
              item.material_id,
              Number(item.quantity),
              SupplierTransactionType.RECEIVE_NPL,
              gi.code,
              `Nhận NPL từ Phiếu xuất ${gi.code}`,
              manager
            );
          }
        }
      }

      // --- MỚI: Cập nhật Finance / SO Profit ---
      if (totalNplCost > 0 && gi.pfo_id) {
        try {
          const plan = await this.planningService.findOne(gi.pfo_id);
          if (plan && plan.sales_order) {
            const salesOrders = [plan.sales_order];
            // Tính tổng số lượng sản phẩm của KHSX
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
                  allocatedAmount = totalNplCost / salesOrders.length; // fallback chia đều
               }

               if (allocatedAmount > 0) {
                  allocations.push({ refCode: so.order_code, amount: allocatedAmount });
               }
            });

            if (allocations.length > 0) {
               const sourceAllocations = allocations.map((allocation, index) =>
                 index === 0 ? { ...allocation, issueCosts } : allocation,
               );
               await this.financeService.createTransaction({
                  date: new Date().toISOString().split('T')[0],
                  type: 'EXPENSE',
                  amount: totalNplCost,
                  reference_code: gi.code,
                  reference_type: 'GOODS_ISSUE_NPL',
                  description: `Chi phí NPL xuất kho KHSX ${plan.code} (Phiếu ${gi.code})`,
                  allocations: sourceAllocations,
                  partner_name: gi.supplier ? gi.supplier.name : 'Kho Nội Bộ'
               }, manager);
            }
          }
        } catch (e) {
           console.error('Failed to create Finance Transaction for Goods Issue:', e);
        }
      }
      // ----------------------------------------

      gi.status = GoodsIssueStatus.CONFIRMED;
      const saved = await issueRepo.save(gi);

      // [AUTO-UPDATE PFO] Cập nhật KHSX sang IN_PRODUCTION (không ép lùi trạng thái) và tự động duyệt Booking tạm thời
      if (gi.pfo_id) {
        try {
          const pfo: any = await issueManager.findOne('ProductionFulfillmentOrder', { where: { id: gi.pfo_id } });
          if (pfo) {
            if (InventoryService.ADVANCEABLE_PFO_STATUSES.includes(pfo.status)) {
              await issueManager.update('ProductionFulfillmentOrder', gi.pfo_id, { status: PfoStatus.IN_PRODUCTION });
            }
            if (pfo.sales_order_id) {
              await issueManager.update(SalesOrderItem,
                  { order_id: pfo.sales_order_id, booking_status: BookingStatus.TEMPORARY },
                  { booking_status: BookingStatus.CONFIRMED, booking_expires_at: null }
              );
            }
          }
        } catch (err) {
          console.error('Error auto-updating PFO and bookings on material issue:', err);
        }
      }

      return saved;
    };
    return typeof this.goodsIssueRepo.manager?.transaction === 'function'
      ? this.goodsIssueRepo.manager.transaction(confirm)
      : confirm();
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

  async getExportStockHistoryByReferenceCodes(
    referenceCodes: string[],
    manager?: EntityManager,
  ): Promise<StockHistory[]> {
    if (!referenceCodes || referenceCodes.length === 0) return [];
    const repo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    return repo.find({
      where: {
        type: 'EXPORT',
        item_type: 'PRODUCT',
        reference_code: In(referenceCodes),
      },
      order: { id: 'ASC' },
    });
  }

  async getPosCheckoutStockHistories(
    fromDate: Date,
    toDate: Date,
    manager?: EntityManager,
  ): Promise<StockHistory[]> {
    const repo = manager ? manager.getRepository(StockHistory) : this.historyRepo;
    return repo.find({
      where: {
        type: 'EXPORT',
        item_type: 'PRODUCT',
        reference_code: 'POS-CHECKOUT',
        warehouse: 'KHO_TP',
        created_at: Between(fromDate, toDate),
      },
      order: { id: 'ASC' },
    });
  }
}
