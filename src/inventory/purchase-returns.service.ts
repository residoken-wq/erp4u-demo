import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Not, Repository } from 'typeorm';
import { Material } from '../materials/material.entity';
import { PfoExecutionService } from '../planning/pfo-execution.service';
import { Product } from '../products/product.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import {
  POStatus,
  POType,
  PurchaseOrder,
} from '../purchasing/entities/purchase-order.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { SystemService } from '../system/system.service';
import {
  CancelPurchaseReturnDto,
  ConfirmPurchaseReturnStockDto,
  CreatePurchaseReturnDto,
  PurchaseReturnItemInput,
  UpdatePurchaseReturnDto,
} from './dto/purchase-return.dto';
import { GoodsIssueItem } from './entities/goods-issue-item.entity';
import {
  GoodsIssue,
  GoodsIssueStatus,
  GoodsIssueType,
} from './entities/goods-issue.entity';
import { GoodsReceiptItem } from './entities/goods-receipt-item.entity';
import {
  GoodsReceipt,
  GoodsReceiptStatus,
} from './entities/goods-receipt.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';
import {
  PurchaseReturn,
  PurchaseReturnSettlementMethod,
  PurchaseReturnStatus,
  PurchaseReturnType,
} from './entities/purchase-return.entity';
import { SupplierStock } from './entities/supplier-stock.entity';
import { SupplierTransactionType } from './entities/supplier-transaction.entity';
import { InventoryStock } from './inventory-stock.entity';
import { InventoryService } from './inventory.service';
import { StockHistory } from './stock-history.entity';

export const DEFAULT_PURCHASE_RETURN_WINDOW_DAYS = 30;
export const PURCHASE_RETURN_WINDOW_CONFIG_KEY = 'PURCHASE_RETURN_WINDOW_DAYS';

export const VALID_PURCHASE_RETURN_WAREHOUSES: readonly string[] = [
  'KHO_NPL',
  'KHO_TP',
  'KHO_BTP',
  'KHO_LOI',
  'KHO_THANH_LY',
];

export const COMMITTED_PURCHASE_RETURN_STATUSES: PurchaseReturnStatus[] = [
  'PENDING_STOCK',
  'STOCK_CONFIRMED',
  'COMPLETED',
];

const BLOCKED_RETURN_PO_STATUSES: POStatus[] = [
  POStatus.DRAFT,
  POStatus.SENT,
  POStatus.CANCELLED,
];

const EPSILON = 1e-6;

export function round2(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function round3(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 1000) / 1000;
}

export interface PurchaseReturnPolicyEvaluation {
  window_days: number;
  reference_date: string | null;
  elapsed_days: number;
  is_overdue: boolean;
  warning_message: string | null;
}

interface ResolvedReturnItemData {
  child_po_id: number | null;
  po_item_id: number | null;
  goods_receipt_item_id: number | null;
  goods_issue_item_id: number | null;
  material_id: number | null;
  product_id: number | null;
  warehouse_code: string;
  quantity: number;
  unit_price: number;
  subtotal: number;
  packing_data: any;
  note: string | null;
  supplier_id_override?: number | null;
}

interface ValidatedReturnDraft {
  return_type: PurchaseReturnType;
  po_id: number | null;
  goods_receipt_id: number | null;
  goods_issue_id: number | null;
  pfo_id: number | null;
  supplier_id: number;
  warehouse_code: string;
  settlement_method: PurchaseReturnSettlementMethod;
  total_goods_amount: number;
  total_amount: number;
  policy: PurchaseReturnPolicyEvaluation;
  items: ResolvedReturnItemData[];
}

@Injectable()
export class PurchaseReturnsService {
  private readonly logger = new Logger(PurchaseReturnsService.name);

  constructor(
    @InjectRepository(PurchaseReturn)
    private readonly returnRepo: Repository<PurchaseReturn>,
    @InjectRepository(PurchaseReturnItem)
    private readonly returnItemRepo: Repository<PurchaseReturnItem>,
    @InjectRepository(PurchaseOrder)
    private readonly poRepo: Repository<PurchaseOrder>,
    @InjectRepository(PurchaseOrderItem)
    private readonly poItemRepo: Repository<PurchaseOrderItem>,
    @InjectRepository(GoodsReceipt)
    private readonly receiptRepo: Repository<GoodsReceipt>,
    @InjectRepository(GoodsReceiptItem)
    private readonly receiptItemRepo: Repository<GoodsReceiptItem>,
    @InjectRepository(GoodsIssue)
    private readonly issueRepo: Repository<GoodsIssue>,
    @InjectRepository(GoodsIssueItem)
    private readonly issueItemRepo: Repository<GoodsIssueItem>,
    @InjectRepository(SupplierStock)
    private readonly supplierStockRepo: Repository<SupplierStock>,
    @InjectRepository(InventoryStock)
    private readonly stockRepo: Repository<InventoryStock>,
    @InjectRepository(StockHistory)
    private readonly historyRepo: Repository<StockHistory>,
    @InjectRepository(Material)
    private readonly materialRepo: Repository<Material>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    @InjectRepository(Supplier)
    private readonly supplierRepo: Repository<Supplier>,
    @Inject(forwardRef(() => InventoryService))
    private readonly inventoryService: InventoryService,
    @Optional()
    @Inject(forwardRef(() => PfoExecutionService))
    private readonly pfoExecutionService?: PfoExecutionService,
    @Optional()
    private readonly systemService?: SystemService,
    @Optional()
    private readonly dataSource?: DataSource,
  ) {}

  private getRepo<T>(
    entity: any,
    fallback: Repository<T>,
    manager?: EntityManager,
  ): Repository<T> {
    if (manager) {
      const repo = manager.getRepository<T>(entity);
      if (repo) return repo;
    }
    return fallback;
  }

  private async runInTransaction<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (this.dataSource && typeof this.dataSource.transaction === 'function') {
      return this.dataSource.transaction(work);
    }
    if (
      this.returnRepo?.manager &&
      typeof this.returnRepo.manager.transaction === 'function'
    ) {
      return this.returnRepo.manager.transaction(work);
    }
    const repoMap = new Map<any, any>([
      [PurchaseReturn, this.returnRepo],
      [PurchaseReturnItem, this.returnItemRepo],
      [PurchaseOrder, this.poRepo],
      [PurchaseOrderItem, this.poItemRepo],
      [GoodsReceipt, this.receiptRepo],
      [GoodsReceiptItem, this.receiptItemRepo],
      [GoodsIssue, this.issueRepo],
      [GoodsIssueItem, this.issueItemRepo],
      [SupplierStock, this.supplierStockRepo],
      [InventoryStock, this.stockRepo],
      [StockHistory, this.historyRepo],
      [Material, this.materialRepo],
      [Product, this.productRepo],
      [Supplier, this.supplierRepo],
    ]);
    const fallbackManager = {
      getRepository: (entity: any) => repoMap.get(entity),
    } as unknown as EntityManager;
    return work(fallbackManager);
  }

  private extractActorName(user?: any): string {
    return user?.full_name || user?.username || 'System';
  }

  async getReturnWindowDays(): Promise<number> {
    if (!this.systemService) return DEFAULT_PURCHASE_RETURN_WINDOW_DAYS;
    try {
      const raw = await this.systemService.getValue(
        PURCHASE_RETURN_WINDOW_CONFIG_KEY,
      );
      if (raw === null || raw === undefined || String(raw).trim() === '') {
        return DEFAULT_PURCHASE_RETURN_WINDOW_DAYS;
      }
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.floor(parsed);
      }
    } catch (e: any) {
      this.logger.warn(
        `Could not read ${PURCHASE_RETURN_WINDOW_CONFIG_KEY}: ${e.message}`,
      );
    }
    return DEFAULT_PURCHASE_RETURN_WINDOW_DAYS;
  }

  private parseValidDate(value: Date | string | null | undefined): Date | null {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  private evaluateOverduePolicy(
    referenceDates: Array<Date | string | null | undefined>,
    windowDays: number,
    now: Date = new Date(),
  ): PurchaseReturnPolicyEvaluation {
    const validDates = referenceDates
      .map((d) => this.parseValidDate(d))
      .filter((d): d is Date => d !== null)
      .sort((a, b) => a.getTime() - b.getTime());

    if (validDates.length === 0) {
      return {
        window_days: windowDays,
        reference_date: null,
        elapsed_days: 0,
        is_overdue: false,
        warning_message: null,
      };
    }

    const earliest = validDates[0];
    const elapsedDays = Math.max(
      0,
      Math.floor((now.getTime() - earliest.getTime()) / (1000 * 60 * 60 * 24)),
    );
    const isOverdue = elapsedDays > windowDays;
    return {
      window_days: windowDays,
      reference_date: earliest.toISOString().split('T')[0],
      elapsed_days: elapsedDays,
      is_overdue: isOverdue,
      warning_message: isOverdue
        ? `Cảnh báo mềm: Đã quá ${elapsedDays} ngày kể từ ngày nhận/xuất gốc (ngưỡng ${windowDays} ngày)`
        : null,
    };
  }

  private validateWarehouseCode(code?: string | null): string {
    const normalized = String(code || '').trim().toUpperCase();
    if (!VALID_PURCHASE_RETURN_WAREHOUSES.includes(normalized)) {
      throw new BadRequestException(
        `Kho không hợp lệ: ${code}. Chỉ hỗ trợ: ${VALID_PURCHASE_RETURN_WAREHOUSES.join(', ')}`,
      );
    }
    return normalized;
  }

  private generateCode(returnType: PurchaseReturnType): string {
    const prefix =
      returnType === 'OUTSOURCING_MATERIAL_RETURN' ? 'PHN' : 'PTN';
    const now = new Date();
    const yy = String(now.getUTCFullYear()).slice(-2);
    const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(now.getUTCDate()).padStart(2, '0');
    const suffix = Math.floor(100 + Math.random() * 900);
    const ms = String(now.getTime()).slice(-4);
    return `${prefix}-${yy}${mm}${dd}-${ms}${suffix}`;
  }

  private async lockSourceParents(
    params: {
      poId?: number | null;
      childPoIds?: number[];
      goodsReceiptId?: number | null;
      goodsIssueId?: number | null;
    },
    manager: EntityManager,
  ): Promise<void> {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);

    const poIdsToLock = Array.from(
      new Set(
        [params.poId, ...(params.childPoIds || [])].filter(
          (id): id is number => Number.isInteger(id) && id > 0,
        ),
      ),
    ).sort((a, b) => a - b);

    for (const pid of poIdsToLock) {
      await poRepo.findOne({
        where: { id: pid },
        lock: { mode: 'pessimistic_write' },
      });
    }

    if (params.goodsReceiptId) {
      await receiptRepo.findOne({
        where: { id: params.goodsReceiptId },
        lock: { mode: 'pessimistic_write' },
      });
    }

    if (params.goodsIssueId) {
      await issueRepo.findOne({
        where: { id: params.goodsIssueId },
        lock: { mode: 'pessimistic_write' },
      });
    }
  }

  private async loadCommittedQuantities(
    params: {
      poItemIds?: number[];
      receiptItemIds?: number[];
      issueItemIds?: number[];
      excludeReturnId?: number | null;
    },
    manager?: EntityManager,
  ): Promise<{
    byReceiptItem: Map<number, number>;
    byPoItem: Map<number, number>;
    byIssueItem: Map<number, number>;
  }> {
    const retItemRepo = this.getRepo(
      PurchaseReturnItem,
      this.returnItemRepo,
      manager,
    );
    const byReceiptItem = new Map<number, number>();
    const byPoItem = new Map<number, number>();
    const byIssueItem = new Map<number, number>();

    const whereConditions: any[] = [];
    if (params.receiptItemIds && params.receiptItemIds.length > 0) {
      whereConditions.push({ goods_receipt_item_id: In(params.receiptItemIds) });
    }
    if (params.poItemIds && params.poItemIds.length > 0) {
      whereConditions.push({ po_item_id: In(params.poItemIds) });
    }
    if (params.issueItemIds && params.issueItemIds.length > 0) {
      whereConditions.push({ goods_issue_item_id: In(params.issueItemIds) });
    }
    if (whereConditions.length === 0) {
      return { byReceiptItem, byPoItem, byIssueItem };
    }

    const existingItems = await retItemRepo.find({
      where: whereConditions,
      relations: ['purchase_return'],
    });

    const seenItemIds = new Set<number>();
    for (const item of existingItems) {
      if (item.id && seenItemIds.has(item.id)) continue;
      if (item.id) seenItemIds.add(item.id);
      if (params.excludeReturnId && item.return_id === params.excludeReturnId) {
        continue;
      }
      const parent = item.purchase_return;
      if (!parent || !COMMITTED_PURCHASE_RETURN_STATUSES.includes(parent.status)) {
        continue;
      }
      const qty = Number(item.quantity || 0);
      if (qty <= EPSILON) continue;

      if (item.goods_receipt_item_id) {
        byReceiptItem.set(
          item.goods_receipt_item_id,
          round3((byReceiptItem.get(item.goods_receipt_item_id) || 0) + qty),
        );
      }
      if (item.po_item_id) {
        byPoItem.set(
          item.po_item_id,
          round3((byPoItem.get(item.po_item_id) || 0) + qty),
        );
      }
      if (item.goods_issue_item_id) {
        byIssueItem.set(
          item.goods_issue_item_id,
          round3((byIssueItem.get(item.goods_issue_item_id) || 0) + qty),
        );
      }
    }

    return { byReceiptItem, byPoItem, byIssueItem };
  }

  async getReturnableForPo(
    poId: number,
    excludeReturnId?: number,
    manager?: EntityManager,
  ) {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);

    const po = await poRepo.findOne({
      where: { id: poId },
      relations: [
        'supplier',
        'items',
        'items.material',
        'items.product',
        'child_pos',
        'child_pos.items',
        'child_pos.items.material',
        'child_pos.items.product',
      ],
    });
    if (!po) {
      throw new NotFoundException(`Không tìm thấy đơn mua hàng #${poId}`);
    }

    const windowDays = await this.getReturnWindowDays();
    const isPooled = po.type === POType.POOLED;
    const targetPos = isPooled
      ? (po.child_pos || []).filter((c) => c.status !== POStatus.CANCELLED)
      : [po];
    const targetPoIds = targetPos.map((p) => p.id);

    const receipts =
      targetPoIds.length > 0
        ? await receiptRepo.find({
            where: {
              po_id: In(targetPoIds),
              status: GoodsReceiptStatus.COMPLETED,
            },
            relations: ['items', 'items.material', 'items.product', 'items.po_item'],
            order: { id: 'ASC' },
          })
        : [];

    const allPoItems = targetPos.flatMap((child) =>
      (child.items || []).map((it) => ({ childPo: child, poItem: it })),
    );
    const allPoItemIds = allPoItems.map((x) => x.poItem.id);
    const allReceiptItems = receipts.flatMap((gr) =>
      (gr.items || []).map((ri) => ({ receipt: gr, receiptItem: ri })),
    );
    const allReceiptItemIds = allReceiptItems.map((x) => x.receiptItem.id);

    const { byReceiptItem, byPoItem } = await this.loadCommittedQuantities(
      {
        poItemIds: allPoItemIds,
        receiptItemIds: allReceiptItemIds,
        excludeReturnId,
      },
      manager,
    );

    const receivedByPoItem = new Map<number, number>();
    for (const { receiptItem } of allReceiptItems) {
      if (receiptItem.po_item_id) {
        receivedByPoItem.set(
          receiptItem.po_item_id,
          round3(
            (receivedByPoItem.get(receiptItem.po_item_id) || 0) +
              Number(receiptItem.quantity || 0),
          ),
        );
      }
    }

    const poItemRows = allPoItems.map(({ childPo, poItem }) => {
      const receivedQty = receivedByPoItem.get(poItem.id) || 0;
      const committedQty = byPoItem.get(poItem.id) || 0;
      const remainingQty = Math.max(0, round3(receivedQty - committedQty));
      const defaultWh = poItem.material_id
        ? 'KHO_NPL'
        : childPo.type === POType.OUTSOURCING && !poItem.id
          ? 'KHO_BTP'
          : 'KHO_TP';
      return {
        child_po_id: childPo.id,
        child_po_code: childPo.po_code,
        po_item_id: poItem.id,
        material_id: poItem.material_id || null,
        material_code: poItem.material?.code || null,
        material_name: poItem.material?.name || null,
        product_id: poItem.product_id || null,
        product_sku: poItem.product?.sku || null,
        product_name: poItem.product?.name || null,
        description: poItem.description || null,
        ordered_quantity: Number(poItem.quantity || 0),
        received_quantity: receivedQty,
        committed_quantity: committedQty,
        returnable_quantity: remainingQty,
        unit_price: Number(poItem.unit_price || 0),
        default_warehouse_code: defaultWh,
      };
    });

    const poMap = new Map(targetPos.map((p) => [p.id, p]));
    const receiptItemRows = allReceiptItems.map(({ receipt, receiptItem }) => {
      const parentPo = poMap.get(receipt.po_id) || po;
      const receivedQty = Number(receiptItem.quantity || 0);
      const committedOnReceiptItem = byReceiptItem.get(receiptItem.id) || 0;
      let remainingQty = Math.max(0, round3(receivedQty - committedOnReceiptItem));
      if (receiptItem.po_item_id) {
        const poReceived = receivedByPoItem.get(receiptItem.po_item_id) || 0;
        const poCommitted = byPoItem.get(receiptItem.po_item_id) || 0;
        const poRemaining = Math.max(0, round3(poReceived - poCommitted));
        remainingQty = Math.min(remainingQty, poRemaining);
      }

      const defaultWh = receiptItem.material_id
        ? 'KHO_NPL'
        : parentPo.type === POType.OUTSOURCING && !receiptItem.po_item_id
          ? 'KHO_BTP'
          : 'KHO_TP';
      const unitPrice = receiptItem.po_item
        ? Number(receiptItem.po_item.unit_price || 0)
        : receiptItem.product
          ? Number(receiptItem.product.cost_price || 0)
          : Number(receiptItem.material?.cost_price || 0);

      return {
        goods_receipt_id: receipt.id,
        goods_receipt_code: receipt.code,
        receive_date:
          receipt.actual_receive_date ||
          receipt.delivery_date ||
          (receipt.created_at
            ? new Date(receipt.created_at).toISOString().split('T')[0]
            : null),
        goods_receipt_item_id: receiptItem.id,
        child_po_id: parentPo.id,
        child_po_code: parentPo.po_code,
        po_item_id: receiptItem.po_item_id || null,
        material_id: receiptItem.material_id || null,
        material_code: receiptItem.material?.code || null,
        material_name: receiptItem.material?.name || null,
        product_id: receiptItem.product_id || null,
        product_sku: receiptItem.product?.sku || null,
        product_name: receiptItem.product?.name || null,
        received_quantity: receivedQty,
        committed_quantity: committedOnReceiptItem,
        returnable_quantity: remainingQty,
        unit_price: unitPrice,
        default_warehouse_code: defaultWh,
        packing_data: receiptItem.packing_data || null,
      };
    });

    const receiveDates = receipts.map(
      (r) => r.actual_receive_date || r.delivery_date || r.created_at,
    );
    const policy = this.evaluateOverduePolicy(receiveDates, windowDays);

    let eligible = true;
    let ineligibleReason: string | null = null;
    if (BLOCKED_RETURN_PO_STATUSES.includes(po.status)) {
      eligible = false;
      ineligibleReason = `Không thể trả hàng cho PO đang ở trạng thái ${po.status}`;
    } else if (receipts.length === 0) {
      eligible = false;
      ineligibleReason = 'PO chưa có phiếu nhập kho đã hoàn tất (COMPLETED)';
    }

    return {
      po_id: po.id,
      po_code: po.po_code,
      po_type: po.type,
      po_status: po.status,
      is_pooled: isPooled,
      supplier_id: po.supplier_id,
      supplier_name: po.supplier?.name || null,
      eligible,
      ineligible_reason: ineligibleReason,
      policy,
      child_pos: targetPos.map((c) => ({
        id: c.id,
        po_code: c.po_code,
        type: c.type,
        status: c.status,
        items: poItemRows.filter((r) => r.child_po_id === c.id),
      })),
      po_items: poItemRows,
      receipt_items: receiptItemRows,
    };
  }

  async getReturnableForGoodsIssue(
    issueId: number,
    excludeReturnId?: number,
    manager?: EntityManager,
  ) {
    const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);
    const supplierStockRepo = this.getRepo(
      SupplierStock,
      this.supplierStockRepo,
      manager,
    );

    const gi = await issueRepo.findOne({
      where: { id: issueId },
      relations: ['items', 'items.material', 'supplier', 'purchase_order'],
    });
    if (!gi) {
      throw new NotFoundException(`Không tìm thấy phiếu xuất kho #${issueId}`);
    }

    const windowDays = await this.getReturnWindowDays();
    const policy = this.evaluateOverduePolicy(
      [gi.issue_date || gi.created_at],
      windowDays,
    );

    const validStatuses: GoodsIssueStatus[] = [
      GoodsIssueStatus.CONFIRMED,
      GoodsIssueStatus.DELIVERED,
    ];
    let eligible = true;
    let ineligibleReason: string | null = null;
    if (gi.type !== GoodsIssueType.OUTSOURCING) {
      eligible = false;
      ineligibleReason = `Chỉ hỗ trợ nhập hoàn NPL từ phiếu xuất gia công (OUTSOURCING), hiện tại là ${gi.type}`;
    } else if (!validStatuses.includes(gi.status)) {
      eligible = false;
      ineligibleReason = `Phiếu xuất kho ${gi.code} đang ở trạng thái ${gi.status} — chỉ hoàn được khi CONFIRMED hoặc DELIVERED`;
    }

    const issueItems = gi.items || [];
    const issueItemIds = issueItems.map((i) => i.id);
    const { byIssueItem } = await this.loadCommittedQuantities(
      { issueItemIds, excludeReturnId },
      manager,
    );

    const itemRows = [];
    for (const item of issueItems) {
      const actualSupplierId = item.supplier_id || gi.supplier_id || null;
      const issuedQty = Number(item.quantity || 0);
      const committedQty = byIssueItem.get(item.id) || 0;
      const remainingByIssue = Math.max(0, round3(issuedQty - committedQty));

      let supplierStockQty = 0;
      if (actualSupplierId && item.material_id) {
        const ss = await supplierStockRepo.findOne({
          where: {
            supplier_id: actualSupplierId,
            material_id: item.material_id,
          },
        });
        supplierStockQty = Math.max(0, Number(ss?.quantity || 0));
      }

      const returnableQty = actualSupplierId
        ? Math.min(remainingByIssue, supplierStockQty)
        : 0;

      itemRows.push({
        goods_issue_item_id: item.id,
        material_id: item.material_id || null,
        material_code: item.material?.code || null,
        material_name: item.material?.name || null,
        supplier_id: actualSupplierId,
        issued_quantity: issuedQty,
        committed_quantity: committedQty,
        remaining_by_issue: remainingByIssue,
        supplier_stock_quantity: supplierStockQty,
        returnable_quantity: round3(returnableQty),
        unit_price: Number(item.material?.cost_price || 0),
        default_warehouse_code: 'KHO_NPL',
      });
    }

    return {
      goods_issue_id: gi.id,
      goods_issue_code: gi.code,
      goods_issue_type: gi.type,
      goods_issue_status: gi.status,
      po_id: gi.po_id || null,
      pfo_id: gi.pfo_id || null,
      supplier_id: gi.supplier_id || null,
      supplier_name: gi.supplier?.name || null,
      eligible,
      ineligible_reason: ineligibleReason,
      policy,
      items: itemRows,
    };
  }

  private async validateAndResolveDraft(
    input: {
      return_type: PurchaseReturnType;
      po_id?: number | null;
      goods_receipt_id?: number | null;
      goods_issue_id?: number | null;
      supplier_id?: number | null;
      warehouse_code?: string | null;
      settlement_method?: PurchaseReturnSettlementMethod;
      items: PurchaseReturnItemInput[];
    },
    excludeReturnId: number | null,
    manager: EntityManager,
  ): Promise<ValidatedReturnDraft> {
    if (!Array.isArray(input.items) || input.items.length === 0) {
      throw new BadRequestException('Phiếu trả hàng phải có ít nhất 1 dòng hàng');
    }

    for (const item of input.items) {
      if (!Number.isFinite(Number(item.quantity)) || Number(item.quantity) <= 0) {
        throw new BadRequestException('Số lượng trả/hoàn phải lớn hơn 0');
      }
    }

    if (input.return_type === 'VENDOR_RETURN') {
      return this.validateVendorReturnDraft(input, excludeReturnId, manager);
    }
    if (input.return_type === 'OUTSOURCING_MATERIAL_RETURN') {
      return this.validateMaterialReturnDraft(input, excludeReturnId, manager);
    }

    throw new BadRequestException(
      `Loại chứng từ trả hàng không hợp lệ: ${input.return_type}`,
    );
  }

  private async validateVendorReturnDraft(
    input: {
      po_id?: number | null;
      goods_receipt_id?: number | null;
      supplier_id?: number | null;
      warehouse_code?: string | null;
      settlement_method?: PurchaseReturnSettlementMethod;
      items: PurchaseReturnItemInput[];
    },
    excludeReturnId: number | null,
    manager: EntityManager,
  ): Promise<ValidatedReturnDraft> {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);

    let receipt: GoodsReceipt | null = null;
    if (input.goods_receipt_id) {
      receipt = await receiptRepo.findOne({
        where: { id: input.goods_receipt_id },
        relations: ['purchase_order', 'items'],
      });
      if (!receipt) {
        throw new NotFoundException(
          `Không tìm thấy phiếu nhập kho #${input.goods_receipt_id}`,
        );
      }
      if (receipt.status !== GoodsReceiptStatus.COMPLETED) {
        throw new BadRequestException(
          `Chỉ được trả hàng từ phiếu nhập đã hoàn tất (COMPLETED), hiện tại là ${receipt.status}`,
        );
      }
    }

    const resolvedPoId = input.po_id || receipt?.po_id || null;
    if (!resolvedPoId) {
      throw new BadRequestException(
        'Phiếu trả hàng NCC phải liên kết với đơn mua hàng (po_id) hoặc phiếu nhập có po_id',
      );
    }

    const po = await poRepo.findOne({
      where: { id: resolvedPoId },
      relations: ['child_pos', 'items'],
    });
    if (!po) {
      throw new NotFoundException(`Không tìm thấy đơn mua hàng #${resolvedPoId}`);
    }
    if (BLOCKED_RETURN_PO_STATUSES.includes(po.status)) {
      throw new BadRequestException(
        `Không thể trả hàng cho PO đang ở trạng thái ${po.status}`,
      );
    }

    if (receipt && receipt.po_id && receipt.po_id !== po.id) {
      const isChildReceipt =
        po.type === POType.POOLED &&
        (po.child_pos || []).some((c) => c.id === receipt!.po_id);
      if (!isChildReceipt) {
        throw new BadRequestException(
          'Phiếu nhập kho không thuộc đơn mua hàng đã chọn',
        );
      }
    }

    if (!po.supplier_id && !input.supplier_id) {
      throw new BadRequestException('Không xác định được nhà cung cấp của PO');
    }
    const supplierId = po.supplier_id || Number(input.supplier_id);
    if (input.supplier_id && Number(input.supplier_id) !== supplierId) {
      throw new BadRequestException(
        'Nhà cung cấp trên phiếu trả không khớp nhà cung cấp của PO',
      );
    }

    const returnable = await this.getReturnableForPo(
      po.id,
      excludeReturnId ?? undefined,
      manager,
    );
    if (!returnable.eligible) {
      throw new BadRequestException(
        returnable.ineligible_reason || 'PO không đủ điều kiện trả hàng',
      );
    }

    const receiptItemMap = new Map(
      returnable.receipt_items.map((r) => [r.goods_receipt_item_id, r]),
    );
    const poItemMap = new Map(
      returnable.po_items.map((p) => [p.po_item_id, p]),
    );

    const headerWarehouse = input.warehouse_code
      ? this.validateWarehouseCode(input.warehouse_code)
      : null;

    const requestedByReceiptItem = new Map<number, number>();
    const requestedByPoItem = new Map<number, number>();
    const resolvedItems: ResolvedReturnItemData[] = [];
    const referencedReceiptDates: Array<string | null> = [];

    for (const rawItem of input.items) {
      const qty = round3(Number(rawItem.quantity));
      let childPoId: number | null = rawItem.child_po_id || null;
      let poItemId: number | null = rawItem.po_item_id || null;
      let griId: number | null = rawItem.goods_receipt_item_id || null;
      let materialId: number | null = rawItem.material_id || null;
      let productId: number | null = rawItem.product_id || null;
      let unitPrice = 0;
      let defaultWarehouse = 'KHO_NPL';

      if (griId) {
        const griMeta = receiptItemMap.get(griId);
        if (!griMeta) {
          throw new BadRequestException(
            `Dòng phiếu nhập #${griId} không thuộc PO #${po.id} hoặc chưa hoàn tất nhập kho`,
          );
        }
        if (receipt && griMeta.goods_receipt_id !== receipt.id) {
          throw new BadRequestException(
            `Dòng phiếu nhập #${griId} không thuộc phiếu nhập #${receipt.id}`,
          );
        }
        if (childPoId && childPoId !== griMeta.child_po_id) {
          throw new BadRequestException(
            `child_po_id (${childPoId}) không khớp PO con #${griMeta.child_po_id} của dòng nhập #${griId}`,
          );
        }
        if (poItemId && griMeta.po_item_id && poItemId !== griMeta.po_item_id) {
          throw new BadRequestException(
            `po_item_id (${poItemId}) không khớp dòng nhập #${griId}`,
          );
        }
        childPoId = griMeta.child_po_id;
        poItemId = griMeta.po_item_id;
        materialId = griMeta.material_id;
        productId = griMeta.product_id;
        unitPrice = griMeta.unit_price;
        defaultWarehouse = griMeta.default_warehouse_code;
        referencedReceiptDates.push(griMeta.receive_date);

        requestedByReceiptItem.set(
          griId,
          round3((requestedByReceiptItem.get(griId) || 0) + qty),
        );
      } else if (poItemId) {
        const poItemMeta = poItemMap.get(poItemId);
        if (!poItemMeta) {
          throw new BadRequestException(
            `Dòng PO #${poItemId} không thuộc PO #${po.id}`,
          );
        }
        if (childPoId && childPoId !== poItemMeta.child_po_id) {
          throw new BadRequestException(
            `child_po_id (${childPoId}) không khớp PO con #${poItemMeta.child_po_id} của dòng PO #${poItemId}`,
          );
        }
        childPoId = poItemMeta.child_po_id;
        materialId = poItemMeta.material_id;
        productId = poItemMeta.product_id;
        unitPrice = poItemMeta.unit_price;
        defaultWarehouse = poItemMeta.default_warehouse_code;
      } else {
        throw new BadRequestException(
          'Mỗi dòng trả hàng NCC phải chỉ định goods_receipt_item_id hoặc po_item_id',
        );
      }

      if (po.type === POType.POOLED && (!childPoId || !poItemId)) {
        throw new BadRequestException(
          'PO gộp (POOLED) bắt buộc phân bổ từng dòng trả về đúng PO con (child_po_id) và dòng PO con (po_item_id)',
        );
      }

      if (poItemId) {
        requestedByPoItem.set(
          poItemId,
          round3((requestedByPoItem.get(poItemId) || 0) + qty),
        );
      }

      const lineWarehouse = rawItem.warehouse_code
        ? this.validateWarehouseCode(rawItem.warehouse_code)
        : headerWarehouse || defaultWarehouse;

      const subtotal = round2(qty * unitPrice);
      resolvedItems.push({
        child_po_id: po.type === POType.POOLED ? childPoId : childPoId || po.id,
        po_item_id: poItemId,
        goods_receipt_item_id: griId,
        goods_issue_item_id: null,
        material_id: materialId,
        product_id: productId,
        warehouse_code: lineWarehouse,
        quantity: qty,
        unit_price: unitPrice,
        subtotal,
        packing_data: rawItem.packing_data ?? null,
        note: rawItem.note ?? null,
      });
    }

    for (const [griId, reqQty] of requestedByReceiptItem.entries()) {
      const meta = receiptItemMap.get(griId)!;
      if (reqQty > meta.returnable_quantity + EPSILON) {
        throw new BadRequestException(
          `Số lượng trả (${reqQty}) vượt quá số lượng còn được trả (${meta.returnable_quantity}) của dòng nhập #${griId}`,
        );
      }
    }

    for (const [poItemId, reqQty] of requestedByPoItem.entries()) {
      const meta = poItemMap.get(poItemId)!;
      if (reqQty > meta.returnable_quantity + EPSILON) {
        throw new BadRequestException(
          `Số lượng trả (${reqQty}) vượt quá số lượng còn được trả (${meta.returnable_quantity}) của dòng PO #${poItemId}`,
        );
      }
    }

    const totalGoodsAmount = round2(
      resolvedItems.reduce((sum, item) => sum + item.subtotal, 0),
    );
    const windowDays = await this.getReturnWindowDays();
    const policy =
      referencedReceiptDates.length > 0
        ? this.evaluateOverduePolicy(referencedReceiptDates, windowDays)
        : returnable.policy;

    const resolvedHeaderWarehouse =
      headerWarehouse || resolvedItems[0]?.warehouse_code || 'KHO_NPL';
    const settlementMethod = input.settlement_method || 'DEBT_OFFSET';
    if (!['DEBT_OFFSET', 'CASH_REFUND'].includes(settlementMethod)) {
      throw new BadRequestException(
        `Phương thức tất toán không hợp lệ cho trả hàng NCC: ${settlementMethod}`,
      );
    }

    return {
      return_type: 'VENDOR_RETURN',
      po_id: po.id,
      goods_receipt_id: receipt ? receipt.id : null,
      goods_issue_id: null,
      pfo_id: po.pfo_id || null,
      supplier_id: supplierId,
      warehouse_code: resolvedHeaderWarehouse,
      settlement_method: settlementMethod,
      total_goods_amount: totalGoodsAmount,
      total_amount: totalGoodsAmount,
      policy,
      items: resolvedItems,
    };
  }

  private async validateMaterialReturnDraft(
    input: {
      po_id?: number | null;
      goods_issue_id?: number | null;
      supplier_id?: number | null;
      warehouse_code?: string | null;
      settlement_method?: PurchaseReturnSettlementMethod;
      items: PurchaseReturnItemInput[];
    },
    excludeReturnId: number | null,
    manager: EntityManager,
  ): Promise<ValidatedReturnDraft> {
    if (!input.goods_issue_id) {
      throw new BadRequestException(
        'Phiếu nhập hoàn NPL phải gắn phiếu xuất NPL gốc (goods_issue_id)',
      );
    }

    const returnable = await this.getReturnableForGoodsIssue(
      input.goods_issue_id,
      excludeReturnId ?? undefined,
      manager,
    );
    if (!returnable.eligible) {
      throw new BadRequestException(
        returnable.ineligible_reason ||
          'Phiếu xuất kho không đủ điều kiện nhập hoàn NPL',
      );
    }

    const headerWarehouse = input.warehouse_code
      ? this.validateWarehouseCode(input.warehouse_code)
      : 'KHO_NPL';

    const issueItemMap = new Map(
      returnable.items.map((it) => [it.goods_issue_item_id, it]),
    );
    const requestedByIssueItem = new Map<number, number>();
    const requestedBySupplierMat = new Map<
      string,
      { supplierId: number; materialId: number; qty: number; stockQty: number }
    >();
    const resolvedItems: ResolvedReturnItemData[] = [];
    const detectedSuppliers = new Set<number>();

    for (const rawItem of input.items) {
      const qty = round3(Number(rawItem.quantity));
      let giiId = rawItem.goods_issue_item_id || null;

      if (!giiId && rawItem.material_id) {
        const matches = returnable.items.filter(
          (it) => it.material_id === Number(rawItem.material_id),
        );
        if (matches.length === 1) {
          giiId = matches[0].goods_issue_item_id;
        }
      }

      if (!giiId) {
        throw new BadRequestException(
          'Mỗi dòng nhập hoàn NPL phải chỉ định goods_issue_item_id (hoặc material_id duy nhất trên PXK)',
        );
      }

      const giiMeta = issueItemMap.get(giiId);
      if (!giiMeta) {
        throw new BadRequestException(
          `Dòng phiếu xuất #${giiId} không thuộc phiếu xuất #${input.goods_issue_id}`,
        );
      }
      if (!giiMeta.material_id) {
        throw new BadRequestException(
          `Dòng phiếu xuất #${giiId} không có material_id hợp lệ`,
        );
      }
      if (!giiMeta.supplier_id) {
        throw new BadRequestException(
          `Không xác định được nhà gia công cho dòng phiếu xuất #${giiId}`,
        );
      }

      detectedSuppliers.add(giiMeta.supplier_id);
      requestedByIssueItem.set(
        giiId,
        round3((requestedByIssueItem.get(giiId) || 0) + qty),
      );

      const supMatKey = `${giiMeta.supplier_id}:${giiMeta.material_id}`;
      const prevSupMat = requestedBySupplierMat.get(supMatKey) || {
        supplierId: giiMeta.supplier_id,
        materialId: giiMeta.material_id,
        qty: 0,
        stockQty: giiMeta.supplier_stock_quantity,
      };
      prevSupMat.qty = round3(prevSupMat.qty + qty);
      requestedBySupplierMat.set(supMatKey, prevSupMat);

      const lineWarehouse = rawItem.warehouse_code
        ? this.validateWarehouseCode(rawItem.warehouse_code)
        : headerWarehouse;

      const subtotal = round2(qty * giiMeta.unit_price);
      resolvedItems.push({
        child_po_id: null,
        po_item_id: null,
        goods_receipt_item_id: null,
        goods_issue_item_id: giiId,
        material_id: giiMeta.material_id,
        product_id: null,
        warehouse_code: lineWarehouse,
        quantity: qty,
        unit_price: giiMeta.unit_price,
        subtotal,
        packing_data: rawItem.packing_data ?? null,
        note: rawItem.note ?? null,
        supplier_id_override: giiMeta.supplier_id,
      });
    }

    for (const [giiId, reqQty] of requestedByIssueItem.entries()) {
      const meta = issueItemMap.get(giiId)!;
      if (reqQty > meta.remaining_by_issue + EPSILON) {
        throw new BadRequestException(
          `Số lượng hoàn (${reqQty}) vượt quá số lượng còn được hoàn (${meta.remaining_by_issue}) của dòng xuất #${giiId}`,
        );
      }
    }

    for (const entry of requestedBySupplierMat.values()) {
      if (entry.qty > entry.stockQty + EPSILON) {
        throw new BadRequestException(
          `Tồn kho NPL tại nhà gia công không đủ để hoàn (cần ${entry.qty}, hiện có ${entry.stockQty} cho NPL #${entry.materialId})`,
        );
      }
    }

    const headerSupplierId =
      returnable.supplier_id ||
      (detectedSuppliers.size === 1 ? Array.from(detectedSuppliers)[0] : null) ||
      (input.supplier_id ? Number(input.supplier_id) : null);

    if (!headerSupplierId) {
      throw new BadRequestException(
        'Không xác định được nhà gia công cho phiếu nhập hoàn NPL',
      );
    }

    const totalGoodsAmount = round2(
      resolvedItems.reduce((sum, item) => sum + item.subtotal, 0),
    );

    return {
      return_type: 'OUTSOURCING_MATERIAL_RETURN',
      po_id: returnable.po_id || input.po_id || null,
      goods_receipt_id: null,
      goods_issue_id: returnable.goods_issue_id,
      pfo_id: returnable.pfo_id || null,
      supplier_id: headerSupplierId,
      warehouse_code: headerWarehouse,
      settlement_method: input.settlement_method || 'NPL_RETURN_ONLY',
      total_goods_amount: totalGoodsAmount,
      total_amount: totalGoodsAmount,
      policy: returnable.policy,
      items: resolvedItems,
    };
  }

  private async verifyVendorReturnStockAvailability(
    ret: PurchaseReturn,
    items: Array<{
      material_id: number | null;
      product_id: number | null;
      quantity: number;
      warehouse_code: string;
    }>,
    manager: EntityManager,
  ): Promise<void> {
    const stockRepo = this.getRepo(InventoryStock, this.stockRepo, manager);
    const productRepo = this.getRepo(Product, this.productRepo, manager);
    const historyRepo = this.getRepo(StockHistory, this.historyRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);

    const receiptCode = ret.goods_receipt_id
      ? (await receiptRepo.findOne({ where: { id: ret.goods_receipt_id } }))?.code
      : null;

    const neededByStockKey = new Map<
      string,
      { itemType: 'PRODUCT' | 'MATERIAL'; itemId: number; warehouse: string; qty: number }
    >();
    const neededProductTotal = new Map<number, number>();

    const addNeeded = (
      itemType: 'PRODUCT' | 'MATERIAL',
      itemId: number,
      warehouse: string,
      qty: number,
    ) => {
      const key = `${itemType}:${itemId}:${warehouse}`;
      const prev = neededByStockKey.get(key) || {
        itemType,
        itemId,
        warehouse,
        qty: 0,
      };
      prev.qty = round3(prev.qty + qty);
      neededByStockKey.set(key, prev);

      if (itemType === 'PRODUCT') {
        neededProductTotal.set(
          itemId,
          round3((neededProductTotal.get(itemId) || 0) + qty),
        );
      }
    };

    for (const item of items) {
      const qty = Number(item.quantity);
      if (item.material_id) {
        addNeeded('MATERIAL', item.material_id, item.warehouse_code, qty);
      } else if (item.product_id) {
        const product = await productRepo.findOne({
          where: { id: item.product_id },
          relations: ['components', 'components.child_product'],
        });
        if (!product) {
          throw new BadRequestException(`Sản phẩm #${item.product_id} không tồn tại`);
        }

        const isComboComponentExport = await this.shouldExportComboAsComponents(
          product,
          item.warehouse_code,
          qty,
          receiptCode,
          { stockRepo, historyRepo },
        );

        if (isComboComponentExport.asComponents) {
          for (const comp of isComboComponentExport.components) {
            if (!comp.child_product?.id) continue;
            addNeeded(
              'PRODUCT',
              comp.child_product.id,
              item.warehouse_code,
              round3(qty * Number(comp.quantity)),
            );
          }
        } else {
          addNeeded('PRODUCT', item.product_id, item.warehouse_code, qty);
        }
      }
    }

    for (const entry of neededByStockKey.values()) {
      const stock = await stockRepo.findOne({
        where: {
          item_type: entry.itemType,
          item_id: entry.itemId,
          warehouse_code: entry.warehouse,
        },
        lock: { mode: 'pessimistic_write' },
      });
      const whQty = Number(stock?.quantity || 0);
      if (whQty + EPSILON < entry.qty) {
        throw new BadRequestException(
          `Tồn kho ${entry.warehouse} không đủ để xuất trả (cần ${entry.qty}, hiện có ${whQty})`,
        );
      }
    }

    for (const [productId, totalExportQty] of neededProductTotal.entries()) {
      const product = await productRepo.findOne({ where: { id: productId } });
      if (!product) continue;
      const allStocks = await stockRepo.find({
        where: { item_type: 'PRODUCT', item_id: productId },
      });
      const totalRealStock = allStocks
        .filter((s) => s.warehouse_code !== 'KHO_MAU')
        .reduce((sum, s) => sum + Number(s.quantity || 0), 0);
      const approvedBooking = Number(product.approved_booking_stock || 0);
      const available = totalRealStock - approvedBooking;
      if (available + EPSILON < totalExportQty) {
        throw new BadRequestException(
          `Sản phẩm ${product.sku} không đủ tồn khả dụng sau khi trừ giữ chỗ đã duyệt (khả dụng ${Math.max(0, available)}, cần trả ${totalExportQty})`,
        );
      }
    }
  }

  private async shouldExportComboAsComponents(
    product: Product,
    warehouseCode: string,
    qty: number,
    receiptCode: string | null | undefined,
    repos: {
      stockRepo: Repository<InventoryStock>;
      historyRepo: Repository<StockHistory>;
    },
  ): Promise<{ asComponents: boolean; components: any[] }> {
    if (product.product_type !== 'COMBO') {
      return { asComponents: false, components: [] };
    }

    const components = product.components || [];
    if (components.length === 0) {
      return { asComponents: false, components: [] };
    }

    // Kiểm tra lịch sử nhập của PNK gốc: nếu PNK nhập vào SKU cha thì xuất trả đúng SKU cha
    if (receiptCode) {
      const parentImportHistory = await repos.historyRepo.findOne({
        where: {
          type: 'IMPORT',
          item_type: 'PRODUCT',
          item_id: product.id,
          reference_code: receiptCode,
        },
      });
      if (parentImportHistory) {
        return { asComponents: false, components };
      }
    }

    // Nếu kho đích có tồn dưới SKU cha đủ để trả -> xuất SKU cha; ngược lại bung thành phần
    const parentStock = await repos.stockRepo.findOne({
      where: {
        item_type: 'PRODUCT',
        item_id: product.id,
        warehouse_code: warehouseCode,
      },
    });
    if (Number(parentStock?.quantity || 0) + EPSILON >= qty) {
      return { asComponents: false, components };
    }

    return { asComponents: true, components };
  }

  async listAll(filters?: {
    return_type?: string;
    status?: string;
    po_id?: number;
    supplier_id?: number;
    goods_issue_id?: number;
    search?: string;
  }) {
    const where: any = {};
    if (filters?.return_type) where.return_type = filters.return_type;
    if (filters?.status) where.status = filters.status;
    if (filters?.po_id) where.po_id = filters.po_id;
    if (filters?.supplier_id) where.supplier_id = filters.supplier_id;
    if (filters?.goods_issue_id) where.goods_issue_id = filters.goods_issue_id;

    const rows = await this.returnRepo.find({
      where,
      relations: [
        'supplier',
        'purchase_order',
        'goods_receipt',
        'goods_issue',
        'items',
        'items.material',
        'items.product',
        'items.child_po',
      ],
      order: { created_at: 'DESC', id: 'DESC' },
    });

    if (filters?.search && filters.search.trim()) {
      const q = filters.search.trim().toLowerCase();
      return rows.filter(
        (r) =>
          r.code?.toLowerCase().includes(q) ||
          r.purchase_order?.po_code?.toLowerCase().includes(q) ||
          r.supplier?.name?.toLowerCase().includes(q) ||
          r.goods_receipt?.code?.toLowerCase().includes(q) ||
          r.goods_issue?.code?.toLowerCase().includes(q),
      );
    }
    return rows;
  }

  async getDetail(id: number) {
    const ret = await this.returnRepo.findOne({
      where: { id },
      relations: [
        'supplier',
        'purchase_order',
        'goods_receipt',
        'goods_issue',
        'items',
        'items.material',
        'items.product',
        'items.child_po',
        'items.po_item',
        'items.goods_receipt_item',
        'items.goods_issue_item',
      ],
    });
    if (!ret) {
      throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
    }
    return ret;
  }

  async createDraft(dto: CreatePurchaseReturnDto, user?: any) {
    const actorName = this.extractActorName(user);

    if (dto.request_key) {
      const existing = await this.returnRepo.findOne({
        where: { request_key: dto.request_key },
        relations: ['items'],
      });
      if (existing) {
        return existing;
      }
    }

    const createdId = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );

      if (dto.submit) {
        await this.lockSourceParents(
          {
            poId: dto.po_id,
            childPoIds: dto.items
              ?.map((i) => i.child_po_id)
              .filter((id): id is number => Boolean(id)),
            goodsReceiptId: dto.goods_receipt_id,
            goodsIssueId: dto.goods_issue_id,
          },
          manager,
        );
      }

      const resolved = await this.validateAndResolveDraft(dto, null, manager);

      const ret = retRepo.create({
        code: this.generateCode(resolved.return_type),
        return_type: resolved.return_type,
        status: dto.submit ? 'PENDING_STOCK' : 'DRAFT',
        po_id: resolved.po_id,
        goods_receipt_id: resolved.goods_receipt_id,
        goods_issue_id: resolved.goods_issue_id,
        pfo_id: resolved.pfo_id,
        supplier_id: resolved.supplier_id,
        warehouse_code: resolved.warehouse_code,
        settlement_method: resolved.settlement_method,
        total_goods_amount: resolved.total_goods_amount,
        shipping_fee_refund: 0,
        total_amount: resolved.total_amount,
        refund_amount: 0,
        debt_reduced_amount: 0,
        supplier_vat_adjust_code: dto.supplier_vat_adjust_code || null,
        reason: dto.reason || null,
        note: dto.note || null,
        return_date: dto.return_date || null,
        is_overdue: resolved.policy.is_overdue,
        return_window_days: resolved.policy.window_days,
        overdue_warning: resolved.policy.warning_message,
        request_key: dto.request_key || null,
        created_by: actorName,
        submitted_by: dto.submit ? actorName : null,
        submitted_at: dto.submit ? new Date() : null,
      });

      if (dto.submit && resolved.return_type === 'VENDOR_RETURN') {
        await this.verifyVendorReturnStockAvailability(
          ret,
          resolved.items,
          manager,
        );
      }

      const saved = await retRepo.save(ret);
      const itemEntities = resolved.items.map((item) =>
        retItemRepo.create({
          return_id: saved.id,
          child_po_id: item.child_po_id,
          po_item_id: item.po_item_id,
          goods_receipt_item_id: item.goods_receipt_item_id,
          goods_issue_item_id: item.goods_issue_item_id,
          material_id: item.material_id,
          product_id: item.product_id,
          warehouse_code: item.warehouse_code,
          quantity: item.quantity,
          unit_price: item.unit_price,
          subtotal: item.subtotal,
          packing_data: item.packing_data,
          note: item.note,
        }),
      );
      await retItemRepo.save(itemEntities);
      return saved.id;
    });

    return this.getDetail(createdId);
  }

  async updateDraft(id: number, dto: UpdatePurchaseReturnDto) {
    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id },
        relations: ['items'],
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (ret.status !== 'DRAFT') {
        throw new BadRequestException(
          `Chỉ sửa được phiếu ở trạng thái DRAFT (hiện tại: ${ret.status})`,
        );
      }

      if (dto.supplier_vat_adjust_code !== undefined) {
        ret.supplier_vat_adjust_code = dto.supplier_vat_adjust_code;
      }
      if (dto.reason !== undefined) ret.reason = dto.reason;
      if (dto.note !== undefined) ret.note = dto.note;
      if (dto.return_date !== undefined) ret.return_date = dto.return_date;
      if (dto.settlement_method !== undefined) {
        ret.settlement_method = dto.settlement_method;
      }

      const nextWarehouse =
        dto.warehouse_code !== undefined ? dto.warehouse_code : ret.warehouse_code;
      const itemsToValidate: PurchaseReturnItemInput[] = dto.items
        ? dto.items
        : (ret.items || []).map((i) => ({
            child_po_id: i.child_po_id,
            po_item_id: i.po_item_id,
            goods_receipt_item_id: i.goods_receipt_item_id,
            goods_issue_item_id: i.goods_issue_item_id,
            material_id: i.material_id,
            product_id: i.product_id,
            warehouse_code:
              dto.warehouse_code !== undefined
                ? dto.warehouse_code
                : i.warehouse_code,
            quantity: Number(i.quantity),
            packing_data: i.packing_data,
            note: i.note,
          }));

      const resolved = await this.validateAndResolveDraft(
        {
          return_type: ret.return_type,
          po_id: ret.po_id,
          goods_receipt_id: ret.goods_receipt_id,
          goods_issue_id: ret.goods_issue_id,
          supplier_id: ret.supplier_id,
          warehouse_code: nextWarehouse,
          settlement_method: ret.settlement_method,
          items: itemsToValidate,
        },
        ret.id,
        manager,
      );

      ret.warehouse_code = resolved.warehouse_code;
      ret.settlement_method = resolved.settlement_method;
      ret.total_goods_amount = resolved.total_goods_amount;
      ret.total_amount = resolved.total_amount;
      ret.is_overdue = resolved.policy.is_overdue;
      ret.return_window_days = resolved.policy.window_days;
      ret.overdue_warning = resolved.policy.warning_message;

      await retRepo.save(ret);
      await retItemRepo.delete({ return_id: ret.id });
      const newItems = resolved.items.map((item) =>
        retItemRepo.create({
          return_id: ret.id,
          child_po_id: item.child_po_id,
          po_item_id: item.po_item_id,
          goods_receipt_item_id: item.goods_receipt_item_id,
          goods_issue_item_id: item.goods_issue_item_id,
          material_id: item.material_id,
          product_id: item.product_id,
          warehouse_code: item.warehouse_code,
          quantity: item.quantity,
          unit_price: item.unit_price,
          subtotal: item.subtotal,
          packing_data: item.packing_data,
          note: item.note,
        }),
      );
      await retItemRepo.save(newItems);
    });

    return this.getDetail(id);
  }

  async deleteDraft(id: number) {
    const ret = await this.returnRepo.findOne({ where: { id } });
    if (!ret) {
      throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
    }
    if (ret.status !== 'DRAFT') {
      throw new BadRequestException(
        `Chỉ xoá cứng được phiếu ở trạng thái DRAFT (hiện tại: ${ret.status})`,
      );
    }
    await this.returnItemRepo.delete({ return_id: id });
    await this.returnRepo.delete(id);
    return { success: true, message: 'Đã xoá phiếu trả hàng nháp' };
  }

  async submitReturn(id: number, user?: any) {
    const actorName = this.extractActorName(user);

    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );

      const snapshot = await retRepo.findOne({
        where: { id },
        relations: ['items'],
      });
      if (!snapshot) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }

      await this.lockSourceParents(
        {
          poId: snapshot.po_id,
          childPoIds: (snapshot.items || [])
            .map((i) => i.child_po_id)
            .filter((cid): cid is number => Boolean(cid)),
          goodsReceiptId: snapshot.goods_receipt_id,
          goodsIssueId: snapshot.goods_issue_id,
        },
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id },
        relations: ['items'],
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (ret.status !== 'DRAFT') {
        throw new BadRequestException(
          `Chỉ gửi Kho được phiếu ở trạng thái DRAFT (hiện tại: ${ret.status})`,
        );
      }

      const items = await retItemRepo.find({ where: { return_id: ret.id } });
      const resolved = await this.validateAndResolveDraft(
        {
          return_type: ret.return_type,
          po_id: ret.po_id,
          goods_receipt_id: ret.goods_receipt_id,
          goods_issue_id: ret.goods_issue_id,
          supplier_id: ret.supplier_id,
          warehouse_code: ret.warehouse_code,
          settlement_method: ret.settlement_method,
          items: items.map((i) => ({
            child_po_id: i.child_po_id,
            po_item_id: i.po_item_id,
            goods_receipt_item_id: i.goods_receipt_item_id,
            goods_issue_item_id: i.goods_issue_item_id,
            material_id: i.material_id,
            product_id: i.product_id,
            warehouse_code: i.warehouse_code || ret.warehouse_code,
            quantity: Number(i.quantity),
            packing_data: i.packing_data,
            note: i.note,
          })),
        },
        ret.id,
        manager,
      );

      if (ret.return_type === 'VENDOR_RETURN') {
        await this.verifyVendorReturnStockAvailability(
          ret,
          resolved.items,
          manager,
        );
      }

      ret.status = 'PENDING_STOCK';
      ret.is_overdue = resolved.policy.is_overdue;
      ret.return_window_days = resolved.policy.window_days;
      ret.overdue_warning = resolved.policy.warning_message;
      ret.submitted_by = actorName;
      ret.submitted_at = new Date();
      await retRepo.save(ret);
    });

    return this.getDetail(id);
  }

  async confirmStock(
    id: number,
    dto: ConfirmPurchaseReturnStockDto = {},
    user?: any,
  ) {
    const actorName = this.extractActorName(user);

    if (dto?.confirm_request_key) {
      const existing = await this.returnRepo.findOne({
        where: { confirm_request_key: dto.confirm_request_key },
      });
      if (existing && existing.id === id && existing.status !== 'PENDING_STOCK') {
        return this.getDetail(id);
      }
      if (existing && existing.id !== id) {
        throw new ConflictException(
          'confirm_request_key đã được sử dụng cho phiếu trả hàng khác',
        );
      }
    }

    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );
      const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);
      const issueItemRepo = this.getRepo(
        GoodsIssueItem,
        this.issueItemRepo,
        manager,
      );
      const supplierStockRepo = this.getRepo(
        SupplierStock,
        this.supplierStockRepo,
        manager,
      );
      const productRepo = this.getRepo(Product, this.productRepo, manager);
      const stockRepo = this.getRepo(InventoryStock, this.stockRepo, manager);
      const historyRepo = this.getRepo(StockHistory, this.historyRepo, manager);
      const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);

      const snapshot = await retRepo.findOne({
        where: { id },
        relations: ['items'],
      });
      if (!snapshot) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }

      // Khóa pessimistic_write theo thứ tự nhất quán trên PO/PNK/PXK gốc trước khi kiểm hạn mức
      await this.lockSourceParents(
        {
          poId: snapshot.po_id,
          childPoIds: (snapshot.items || [])
            .map((i) => i.child_po_id)
            .filter((cid): cid is number => Boolean(cid)),
          goodsReceiptId: snapshot.goods_receipt_id,
          goodsIssueId: snapshot.goods_issue_id,
        },
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (
        dto?.confirm_request_key &&
        ret.confirm_request_key === dto.confirm_request_key &&
        ret.status !== 'PENDING_STOCK'
      ) {
        return;
      }
      if (ret.status !== 'PENDING_STOCK') {
        throw new BadRequestException(
          `Chỉ Kho xác nhận được phiếu ở trạng thái PENDING_STOCK (hiện tại: ${ret.status})`,
        );
      }

      const items = await retItemRepo.find({ where: { return_id: ret.id } });
      if (items.length === 0) {
        throw new BadRequestException('Phiếu trả hàng không có dòng hàng nào');
      }

      const headerOverrideWh = dto?.warehouse_code
        ? this.validateWarehouseCode(dto.warehouse_code)
        : ret.warehouse_code;
      const itemOverrideMap = new Map(
        (dto?.items || [])
          .filter((i) => i.id)
          .map((i) => [i.id!, i]),
      );

      // Áp dụng override kho / packing_data (nếu Kho chọn lúc kiểm đếm) trước khi kiểm hạn mức & tồn kho
      for (const item of items) {
        const override = itemOverrideMap.get(item.id);
        if (override?.warehouse_code) {
          item.warehouse_code = this.validateWarehouseCode(
            override.warehouse_code,
          );
        } else if (dto?.warehouse_code) {
          item.warehouse_code = headerOverrideWh;
        } else if (!item.warehouse_code) {
          item.warehouse_code = ret.warehouse_code;
        }
        if (override?.packing_data !== undefined) {
          item.packing_data = override.packing_data;
        }
        if (override?.note !== undefined) {
          item.note = override.note;
        }
      }

      const resolved = await this.validateAndResolveDraft(
        {
          return_type: ret.return_type,
          po_id: ret.po_id,
          goods_receipt_id: ret.goods_receipt_id,
          goods_issue_id: ret.goods_issue_id,
          supplier_id: ret.supplier_id,
          warehouse_code: headerOverrideWh,
          settlement_method: ret.settlement_method,
          items: items.map((i) => ({
            child_po_id: i.child_po_id,
            po_item_id: i.po_item_id,
            goods_receipt_item_id: i.goods_receipt_item_id,
            goods_issue_item_id: i.goods_issue_item_id,
            material_id: i.material_id,
            product_id: i.product_id,
            warehouse_code: i.warehouse_code || headerOverrideWh,
            quantity: Number(i.quantity),
            packing_data: i.packing_data,
            note: i.note,
          })),
        },
        ret.id,
        manager,
      );

      if (ret.return_type === 'VENDOR_RETURN') {
        await this.verifyVendorReturnStockAvailability(
          ret,
          resolved.items,
          manager,
        );

        const receiptCode = ret.goods_receipt_id
          ? (await receiptRepo.findOne({ where: { id: ret.goods_receipt_id } }))
              ?.code
          : null;

        for (const item of items) {
          const targetWh = item.warehouse_code || headerOverrideWh;
          const qty = Number(item.quantity);
          const noteText = `[TRẢ NCC] ${ret.reason || ret.code}`;

          if (item.material_id) {
            const hist = await this.inventoryService.adjustStock(
              'EXPORT',
              'MATERIAL',
              item.material_id,
              qty,
              ret.code,
              noteText,
              targetWh,
              actorName,
              manager,
            );
            item.stock_history_id = hist?.id || null;
          } else if (item.product_id) {
            const product = await productRepo.findOne({
              where: { id: item.product_id },
              relations: ['components', 'components.child_product'],
            });
            const comboDecision = product
              ? await this.shouldExportComboAsComponents(
                  product,
                  targetWh,
                  qty,
                  receiptCode,
                  { stockRepo, historyRepo },
                )
              : { asComponents: false, components: [] };

            if (comboDecision.asComponents) {
              let firstHistId: number | null = null;
              for (const comp of comboDecision.components) {
                if (!comp.child_product?.id) continue;
                const compQty = round3(qty * Number(comp.quantity));
                const hist = await this.inventoryService.adjustStock(
                  'EXPORT',
                  'PRODUCT',
                  comp.child_product.id,
                  compQty,
                  ret.code,
                  `${noteText} (Thành phần combo ${product?.sku || item.product_id})`,
                  targetWh,
                  actorName,
                  manager,
                );
                if (!firstHistId && hist?.id) firstHistId = hist.id;
              }
              item.stock_history_id = firstHistId;
            } else {
              const hist = await this.inventoryService.adjustStock(
                'EXPORT',
                'PRODUCT',
                item.product_id,
                qty,
                ret.code,
                noteText,
                targetWh,
                actorName,
                manager,
              );
              item.stock_history_id = hist?.id || null;
            }
          }
          await retItemRepo.save(item);
        }
      } else {
        // OUTSOURCING_MATERIAL_RETURN: tăng tồn kho NPL + giảm SupplierStock + ghi SupplierTransaction(RETURN_NPL)
        const gi = ret.goods_issue_id
          ? await issueRepo.findOne({ where: { id: ret.goods_issue_id } })
          : null;

        for (const item of items) {
          if (!item.material_id) {
            throw new BadRequestException(
              'Dòng nhập hoàn NPL thiếu material_id',
            );
          }
          const targetWh = item.warehouse_code || headerOverrideWh || 'KHO_NPL';
          const qty = Number(item.quantity);
          const gii = item.goods_issue_item_id
            ? await issueItemRepo.findOne({
                where: { id: item.goods_issue_item_id },
              })
            : null;
          const actualSupplierId =
            gii?.supplier_id || gi?.supplier_id || ret.supplier_id;

          // Lock & re-check SupplierStock inside transaction before decrementing
          const supStock = await supplierStockRepo.findOne({
            where: {
              supplier_id: actualSupplierId,
              material_id: item.material_id,
            },
            lock: { mode: 'pessimistic_write' },
          });
          const curSupQty = Number(supStock?.quantity || 0);
          if (curSupQty + EPSILON < qty) {
            throw new BadRequestException(
              `Tồn kho NPL tại nhà gia công không đủ để hoàn (cần ${qty}, hiện có ${curSupQty})`,
            );
          }

          const hist = await this.inventoryService.adjustStock(
            'IMPORT',
            'MATERIAL',
            item.material_id,
            qty,
            ret.code,
            `[HOÀN NPL] Nhập hoàn từ ${gi?.code || 'gia công'} (${ret.code})`,
            targetWh,
            actorName,
            manager,
          );
          item.stock_history_id = hist?.id || null;
          await retItemRepo.save(item);

          await this.inventoryService.adjustSupplierStock(
            actualSupplierId,
            item.material_id,
            -qty,
            SupplierTransactionType.RETURN_NPL,
            ret.code,
            `[HOÀN NPL] Hoàn về ${targetWh} từ ${gi?.code || ret.code}`,
            manager,
          );

          if (ret.pfo_id && this.pfoExecutionService) {
            await this.pfoExecutionService.adjustIssuedQuantityOnMaterialReturn(
              ret.pfo_id,
              item.material_id,
              qty,
              manager,
            );
          }
        }
      }

      ret.warehouse_code = headerOverrideWh;
      ret.status = 'STOCK_CONFIRMED';
      ret.confirmed_by = actorName;
      ret.confirmed_at = new Date();
      ret.return_date =
        dto?.return_date ||
        ret.return_date ||
        new Date().toISOString().split('T')[0];
      if (dto?.note !== undefined) ret.note = dto.note;
      if (dto?.confirm_request_key) {
        ret.confirm_request_key = dto.confirm_request_key;
      }
      ret.is_overdue = resolved.policy.is_overdue;
      ret.return_window_days = resolved.policy.window_days;
      ret.overdue_warning = resolved.policy.warning_message;

      await retRepo.save(ret);

      // Cập nhật lại trạng thái giao nhận PO (trừ hàng trả) nếu PO chưa COMPLETED/CANCELLED
      if (ret.return_type === 'VENDOR_RETURN') {
        const affectedPoIds = Array.from(
          new Set(
            [
              ret.po_id,
              ...items.map((i) => i.child_po_id),
            ].filter((pid): pid is number => Number.isInteger(pid) && pid > 0),
          ),
        );
        for (const pid of affectedPoIds) {
          await this.inventoryService.updatePODeliveryStatus(pid, manager);
        }
      }
    });

    return this.getDetail(id);
  }

  async cancelReturn(
    id: number,
    dto: CancelPurchaseReturnDto = {},
    user?: any,
  ) {
    const actorName = this.extractActorName(user);
    const ret = await this.returnRepo.findOne({ where: { id } });
    if (!ret) {
      throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
    }
    if (!['DRAFT', 'PENDING_STOCK'].includes(ret.status)) {
      throw new BadRequestException(
        `Không thể huỷ phiếu đã qua xác nhận kho (trạng thái hiện tại: ${ret.status})`,
      );
    }

    ret.status = 'CANCELLED';
    ret.cancelled_by = actorName;
    ret.cancelled_at = new Date();
    ret.cancel_reason = dto?.cancel_reason || null;
    await this.returnRepo.save(ret);

    return this.getDetail(id);
  }
}
