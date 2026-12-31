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
import { DataSource, EntityManager, ILike, In, Not, Repository } from 'typeorm';
import {
  INVENTORY_REVERSAL_LOCK_NAMESPACE,
  PURCHASE_RETURN_CREATE_LOCK_NAMESPACE,
  PURCHASE_RETURN_SETTLE_LOCK_NAMESPACE,
} from '../common/advisory-lock-keys';
import { toBusinessDate, todayVN } from '../common/business-date';
import { acquireClientRequestLock, canonicalClientRequestFingerprint, normalizeClientRequestId } from '../common/utils/client-request-id.util';
import { Material } from '../materials/material.entity';
import { FinanceService } from '../finance/finance.service';
import { PfoExecutionService } from '../planning/pfo-execution.service';
import { PlanningService } from '../planning/planning.service';
import { Product } from '../products/product.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import {
  POStatus,
  POType,
  PurchaseOrder,
} from '../purchasing/entities/purchase-order.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { SystemService } from '../system/system.service';
import { lockPurchaseOrderScope } from './inventory-lock.helper';
import {
  CancelPurchaseReturnDto,
  ConfirmPurchaseReturnStockDto,
  ConvertPurchaseReturnToDebtOffsetDto,
  CreatePurchaseReturnDto,
  PurchaseReturnItemInput,
  SettlePurchaseReturnDto,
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
import {
  MasterLockTarget,
  StockLockTarget,
  lockMastersInOrder,
  lockStocksInOrder,
  lockWarehousesInOrder,
} from './inventory-lock.helper';
import { getOutsourcingOutputLimits, InventoryService, isOutsourcingOutputLine } from './inventory.service';
import { StockHistory } from './stock-history.entity';
import {
  PurchaseVatBasis,
  calculatePurchaseAmountByVatBasis,
  calculatePurchaseItemsSubtotal,
  getPurchaseVatBasis,
  inferPurchaseVatBasis,
  parseStoredPurchaseVatBasis,
  pickPurchaseVatBasis,
} from '../purchasing/purchase-vat-basis.util';

import { PurchaseReturnDebtAllocation } from './entities/purchase-return-debt-allocation.entity';
import {
  allocatePurchaseDebtReduction,
  calculatePurchasePayable,
  isPayablePurchaseOrder,
  nonPayablePurchaseStatuses,
  pooledPurchaseType,
} from '../purchasing/purchase-payable.query';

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
// Chủ dự án duyệt 30/12/2026: chỉ phiếu trả hoàn tất từ mốc này giữ phần chênh giá nhập, đơn cũ không đổi số nợ.
const KEEP_RECEIPT_PRICE_GAP_FROM = new Date('2026-12-31T00:00:00+07:00');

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
  source_vat_rate?: number | null;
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
  /** Cơ sở VAT dùng để định giá phiếu trả NCC (null với trả NPL gia công) */
  vat_basis?: PurchaseVatBasis | null;
}

/**
 * Ngày nghiệp vụ VN cho chứng từ trả NCC từ ngày người dùng gửi (trống ⇒ hôm nay theo giờ VN).
 * Nhận YYYY-MM-DD, thời điểm ISO có múi giờ, hoặc giờ không kèm múi giờ (hiểu là giờ VN); dạng khác hoặc ngày sai ⇒ 400.
 */
export function toPurchaseReturnTxDate(raw: unknown): string {
  const value = typeof raw === 'string' ? raw.trim() : raw;
  if (!value) return todayVN();
  try {
    if (value instanceof Date) return toBusinessDate(value);
    const text = String(value);
    // Giờ không kèm múi giờ được hiểu là giờ VN (người nhập ở VN) ⇒ lấy phần ngày, không phụ thuộc múi giờ máy chủ.
    const naive = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.exec(text);
    return toBusinessDate(naive ? naive[1] : text);
  } catch {
    throw new BadRequestException(
      'Ngày chứng từ không hợp lệ (dùng YYYY-MM-DD hoặc thời điểm ISO có múi giờ)',
    );
  }
}
/**
 * Dấu vân tay ổn định cho nội dung quyết định của lệnh tất toán phiếu trả NCC:
 * cách tất toán, giá chứng từ (sắp theo dòng), phí ship hoàn, mã điều chỉnh VAT, ngày, phương thức.
 * Ghi chú không tính (không đổi số liệu).
 */
export function settleRequestFingerprint(dto: SettlePurchaseReturnDto = {}): string {
  const num = (value: unknown) => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? Math.round(n * 100) / 100 : String(value);
  };
  const text = (value: unknown) =>
    value === undefined || value === null ? null : String(value).trim() || null;
  const date = (value: unknown) => {
    const raw = text(value);
    if (!raw) return null;
    try {
      return toPurchaseReturnTxDate(raw);
    } catch {
      return raw;
    }
  };
  const prices = Array.isArray(dto?.document_prices)
    ? dto.document_prices
        .map((p) => ({
          item_id: num(p?.item_id),
          unit_price: num(p?.unit_price),
          vat_rate: num(p?.vat_rate),
          document: text(p?.document),
        }))
        .sort((a, b) => String(a.item_id).localeCompare(String(b.item_id), 'en', { numeric: true }))
    : null;
  return canonicalClientRequestFingerprint({
    settlement_method: text(dto?.settlement_method),
    document_prices: prices,
    shipping_fee_refund: num(dto?.shipping_fee_refund),
    supplier_vat_adjust_code: text(dto?.supplier_vat_adjust_code),
    date: date(dto?.date),
    payment_method: text(dto?.payment_method),
  });
}

interface PurchaseReturnFilters {
  return_type?: string;
  status?: string;
  po_id?: number;
  supplier_id?: number;
  goods_issue_id?: number;
  search?: string;
  outsourcing_only?: boolean;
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
    @Optional()
    @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
    @Optional()
    @Inject(forwardRef(() => PlanningService))
    private readonly planningService?: PlanningService,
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

  async getPurchaseVatBasis(): Promise<PurchaseVatBasis> {
    return getPurchaseVatBasis(this.systemService);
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
      reference_date: toBusinessDate(earliest),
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
    const [yyyy, mm, dd] = toBusinessDate(now).split('-');
    const yy = yyyy.slice(-2);
    const suffix = Math.floor(100 + Math.random() * 900);
    const ms = String(now.getTime()).slice(-4);
    return `${prefix}-${yy}${mm}${dd}-${ms}${suffix}`;
  }

  /**
   * Khoá chứng từ nguồn theo thứ tự chung: NCC trước, rồi PO theo id tăng dần, rồi
   * PNK/PXK. Phiếu trả có khoá ngoại tới NCC, nên ghi phiếu cũng cần khoá dòng NCC:
   * khoá PO trước sẽ chờ vòng tròn với luồng xác nhận phiếu nhập (NCC → PO).
   */
  private async lockSourceParents(
    params: {
      supplierId?: number | null;
      poId?: number | null;
      childPoIds?: number[];
      goodsReceiptId?: number | null;
      goodsIssueId?: number | null;
    },
    manager: EntityManager,
  ): Promise<void> {
    const seedPoIds = [params.poId, ...(params.childPoIds || [])].filter(
      (id): id is number => Number.isInteger(id) && id > 0,
    );

    const supplierIds = new Set<number>();
    if (params.supplierId) supplierIds.add(Number(params.supplierId));
    if (seedPoIds.length > 0) {
      const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
      const sources = await poRepo.find({
        select: ['id', 'supplier_id'] as any,
        where: { id: In(seedPoIds) },
      });
      for (const po of sources || []) {
        if (po?.supplier_id) supplierIds.add(Number(po.supplier_id));
      }
    }
    for (const supplierId of [...supplierIds].sort((x, y) => x - y)) {
      await this.getRepo(Supplier, this.supplierRepo, manager).findOne({
        where: { id: supplierId },
        lock: { mode: 'pessimistic_write' },
      });
    }

    if (seedPoIds.length > 0) {
      const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
      await lockPurchaseOrderScope(poRepo, seedPoIds, { lock: true });
    }

    if (params.goodsReceiptId) {
      const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
      await receiptRepo.findOne({
        where: { id: params.goodsReceiptId },
        lock: { mode: 'pessimistic_write' },
      });
    }

    if (params.goodsIssueId) {
      const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);
      await issueRepo.findOne({
        where: { id: params.goodsIssueId },
        lock: { mode: 'pessimistic_write' },
      });
    }
  }

  /**
   * Thứ tự khóa chung khi một giao dịch khóa cả NCC và PO:
   * NCC trước, sau đó các PO theo id tăng dần trong một truy vấn
   * (WHERE id IN (...) ORDER BY id FOR UPDATE). Các luồng khác chạm cả hai bảng
   * (ghi nhận tín dụng NCC, thanh toán PO) giữ cùng thứ tự để tránh deadlock.
   */
  private async lockSupplierThenPurchaseOrders(
    params: {
      supplierId?: number | null;
      poIds?: Array<number | null | undefined>;
      includeSupplierOrders?: boolean;
    },
    manager: EntityManager,
  ): Promise<Supplier | null> {
    const supplierId = Number(params.supplierId);
    const hasSupplier = Number.isInteger(supplierId) && supplierId > 0;
    const supplier = hasSupplier
      ? await this.getRepo(Supplier, this.supplierRepo, manager).findOne({
        where: { id: supplierId },
        lock: { mode: 'pessimistic_write' },
      })
      : null;
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const sourceIds = (params.poIds || []).filter(
      (pid): pid is number => Number.isInteger(pid) && (pid as number) > 0,
    );
    const where: any[] = [];
    if (sourceIds.length) where.push({ id: In(sourceIds) });
    if (params.includeSupplierOrders && hasSupplier) where.push({ supplier_id: supplierId });
    if (!where.length) return supplier;
    const related = await poRepo.find({ select: ['id', 'parent_po_id', 'type'] as any, where });
    const ids = new Set<number>(sourceIds);
    const pooledParentIds = new Set<number>();
    for (const row of related || []) {
      if (row?.id) ids.add(Number(row.id));
      if (row?.parent_po_id) {
        // Khoá đủ cả nhóm PO gộp ngay lần đầu, để bước khoá sau không phải lấy thêm PO id nhỏ hơn.
        ids.add(Number(row.parent_po_id));
        pooledParentIds.add(Number(row.parent_po_id));
      }
      if (row?.type === POType.POOLED && row?.id) {
        pooledParentIds.add(Number(row.id));
      }
    }
    if (pooledParentIds.size > 0 && typeof poRepo.find === 'function') {
      const children = await poRepo.find({
        select: ['id'] as any,
        where: { parent_po_id: In([...pooledParentIds]) },
      });
      for (const ch of children || []) {
        if (ch?.id) ids.add(Number(ch.id));
      }
    }
    if (!ids.size) return supplier;
    await poRepo.find({
      where: { id: In([...ids].sort((a, b) => a - b)) },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    return supplier;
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
    const receiptScopePoIds = isPooled
      ? Array.from(new Set([po.id, ...targetPoIds]))
      : po.parent_po_id
        ? Array.from(new Set([po.id, po.parent_po_id]))
        : targetPoIds;

    const rawReceipts =
      receiptScopePoIds.length > 0
        ? await receiptRepo.find({
            where: {
              po_id: In(receiptScopePoIds),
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
    const targetPoItemIdSet = new Set(allPoItemIds);
    const receipts = (!isPooled && po.parent_po_id)
      ? rawReceipts
          .map((gr) =>
            gr.po_id === po.id
              ? gr
              : {
                  ...gr,
                  items: (gr.items || []).filter(
                    (ri) => ri.po_item_id != null && targetPoItemIdSet.has(ri.po_item_id),
                  ),
                },
          )
          .filter((gr) => gr.po_id === po.id || (gr.items || []).length > 0)
      : rawReceipts;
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
        unit_price: 0,
        po_unit_price: Number(poItem.unit_price || 0),
        default_warehouse_code: defaultWh,
      };
    });

    const poMap = new Map(targetPos.map((p) => [p.id, p]));
    const poItemChildMap = new Map(allPoItems.map((x) => [x.poItem.id, x.childPo]));
    const poItemUnitPriceMap = new Map(
      allPoItems.map((x) => [x.poItem.id, Number(x.poItem.unit_price || 0)]),
    );
    const receiptItemRows = allReceiptItems.map(({ receipt, receiptItem }) => {
      const resolvedChildPo =
        (receiptItem.po_item_id ? poItemChildMap.get(receiptItem.po_item_id) : undefined) ??
        poMap.get(receipt.po_id) ??
        (isPooled ? null : po);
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
        : resolvedChildPo?.type === POType.OUTSOURCING && !receiptItem.po_item_id
          ? 'KHO_BTP'
          : 'KHO_TP';
      const snapshot = receiptItem.return_snapshot;
      const unitPrice = Number(snapshot?.unit_price ?? 0);
      const poUnitPrice = receiptItem.po_item_id
        ? Number(receiptItem.po_item?.unit_price ?? poItemUnitPriceMap.get(receiptItem.po_item_id) ?? 0)
        : 0;

      const sourceVatBasis = (isPooled || Boolean(po.parent_po_id)) && resolvedChildPo && receipt.po_id !== resolvedChildPo.id
        ? (parseStoredPurchaseVatBasis(resolvedChildPo.vat_basis) ?? parseStoredPurchaseVatBasis(receipt.vat_basis))
        : parseStoredPurchaseVatBasis(receipt.vat_basis);

      return {
        goods_receipt_id: receipt.id,
        goods_receipt_code: receipt.code,
        receive_date:
          receipt.actual_receive_date ||
          receipt.delivery_date ||
          (receipt.created_at
            ? toBusinessDate(receipt.created_at)
            : null),
        goods_receipt_item_id: receiptItem.id,
        source_vat_rate: snapshot?.vat_rate ?? null,
        source_vat_basis: sourceVatBasis,
        child_po_id: resolvedChildPo?.id || null,
        child_po_code: resolvedChildPo?.po_code || null,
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
        po_unit_price: poUnitPrice,
        default_warehouse_code: defaultWh,
        packing_data: receiptItem.packing_data || null,
      };
    });

    for (const line of poItemRows) {
      const sources = receiptItemRows.filter(item => item.po_item_id === line.po_item_id && item.returnable_quantity > EPSILON);
      if (sources.length > 0 && sources[0].source_vat_rate != null &&
          sources.every(item => item.unit_price === sources[0].unit_price && item.source_vat_rate === sources[0].source_vat_rate)) {
        line.unit_price = sources[0].unit_price;
      }
    }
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
        vat_rate: Number(c.vat_rate || 0),
        total_amount: Number(c.total_amount || 0),
        paid_amount: Number(c.paid_amount || 0),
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
      stored_vat_basis?: string | null;
      stored_goods_amount?: number | null;
      enforce_source_basis?: boolean;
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
      stored_vat_basis?: string | null;
      stored_goods_amount?: number | null;
      enforce_source_basis?: boolean;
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
      relations: ['child_pos', 'child_pos.items', 'items'],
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
      const isParentPooledReceipt = Boolean(po.parent_po_id && receipt.po_id === po.parent_po_id);
      if (!isChildReceipt && !isParentPooledReceipt) {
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
    const unlinkedPooledPoItems = new Set<number>();
    const resolvedItems: ResolvedReturnItemData[] = [];
    const sourceBases = new Set<PurchaseVatBasis>();
    const childById = new Map((po.child_pos || []).map((child) => [child.id, child]));
    const referencedReceiptDates: Array<string | null> = [];

    for (const rawItem of input.items) {
      const qty = round3(Number(rawItem.quantity));
      let childPoId: number | null = rawItem.child_po_id || null;
      let poItemId: number | null = rawItem.po_item_id || null;
      let griId: number | null = rawItem.goods_receipt_item_id || null;
      let materialId: number | null = rawItem.material_id || null;
      let productId: number | null = rawItem.product_id || null;
      let unitPrice = 0;
      let sourceVatRate: number | null = null;
      let sourceVatBasis: PurchaseVatBasis | null = null;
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
        if (griMeta.po_item_id) {
          if (childPoId && childPoId !== griMeta.child_po_id) {
            throw new BadRequestException(
              `child_po_id (${childPoId}) không khớp PO con #${griMeta.child_po_id} của dòng nhập #${griId}`,
            );
          }
          if (poItemId && poItemId !== griMeta.po_item_id) {
            throw new BadRequestException(
              `po_item_id (${poItemId}) không khớp dòng nhập #${griId}`,
            );
          }
          childPoId = griMeta.child_po_id;
          poItemId = griMeta.po_item_id;
          materialId = griMeta.material_id;
          productId = griMeta.product_id;
          unitPrice = griMeta.unit_price;
        } else {
          if (griMeta.child_po_id && childPoId && childPoId !== griMeta.child_po_id) {
            throw new BadRequestException(
              `child_po_id (${childPoId}) không khớp PO con #${griMeta.child_po_id} của dòng nhập #${griId}`,
            );
          }
          if (poItemId) {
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
            const sameMat = poItemMeta.material_id != null && poItemMeta.material_id === griMeta.material_id;
            const sameProd = poItemMeta.product_id != null && poItemMeta.product_id === griMeta.product_id;
            if ((poItemMeta.material_id != null || poItemMeta.product_id != null) && !sameMat && !sameProd) {
              throw new BadRequestException(
                `Dòng PO #${poItemId} không khớp mặt hàng của dòng nhập #${griId}`,
              );
            }
            childPoId = poItemMeta.child_po_id;
            poItemId = poItemMeta.po_item_id;
            materialId = griMeta.material_id ?? poItemMeta.material_id;
            productId = griMeta.product_id ?? poItemMeta.product_id;
            unitPrice = griMeta.unit_price > 0 || griMeta.source_vat_rate != null
              ? griMeta.unit_price
              : Number((poItemMeta as any).po_unit_price ?? poItemMeta.unit_price ?? 0);
            unlinkedPooledPoItems.add(poItemId);
          } else {
            childPoId = griMeta.child_po_id;
            poItemId = null;
            materialId = griMeta.material_id;
            productId = griMeta.product_id;
            unitPrice = griMeta.unit_price;
          }
        }
        sourceVatRate = griMeta.source_vat_rate;
        sourceVatBasis = griMeta.source_vat_basis;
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
        const sources = returnable.receipt_items.filter(row => row.po_item_id === poItemId && row.returnable_quantity > EPSILON);
        const receiptBases = new Set(sources.map((row) => pickPurchaseVatBasis(
          [row.source_vat_basis, childById.get(row.child_po_id)?.vat_basis, po.vat_basis],
          'POST_VAT',
        )));
        if (receiptBases.size > 1) {
          throw new BadRequestException('Các lô nhập có cơ sở VAT khác nhau. Hãy chọn dòng phiếu nhập cụ thể và tách phiếu trả theo cơ sở VAT.');
        }
        sourceVatBasis = sources.find((row) => row.source_vat_basis)?.source_vat_basis;
        const source = sources.length === 1 ? sources[0] : undefined;
        if (sources.length > 1 && sources[0].source_vat_rate != null &&
            sources.every(row => row.unit_price === sources[0].unit_price && row.source_vat_rate === sources[0].source_vat_rate)) {
          unitPrice = sources[0].unit_price;
          sourceVatRate = sources[0].source_vat_rate;
        }
        if (source && qty <= source.returnable_quantity + EPSILON) {
          griId = source.goods_receipt_item_id;
          unitPrice = source.unit_price;
          sourceVatRate = source.source_vat_rate;
          requestedByReceiptItem.set(griId, round3((requestedByReceiptItem.get(griId) || 0) + qty));
        }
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

      const sourceBasis = parseStoredPurchaseVatBasis(sourceVatBasis)
        ?? parseStoredPurchaseVatBasis(childById.get(childPoId)?.vat_basis)
        ?? parseStoredPurchaseVatBasis(po.vat_basis);
      if (sourceBasis) sourceBases.add(sourceBasis);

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
        source_vat_rate: sourceVatRate,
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
      const cap =
        unlinkedPooledPoItems.has(poItemId) && meta.received_quantity <= EPSILON
          ? Math.max(0, round3(meta.ordered_quantity - meta.committed_quantity))
          : meta.returnable_quantity;
      if (reqQty > cap + EPSILON) {
        throw new BadRequestException(
          `Số lượng trả (${reqQty}) vượt quá số lượng còn được trả (${cap}) của dòng PO #${poItemId}`,
        );
      }
    }

    const enforceSourceBasis = excludeReturnId == null || input.enforce_source_basis;
    if (enforceSourceBasis && sourceBases.size > 1) {
      throw new BadRequestException('Các dòng hàng có cơ sở VAT khác nhau. Hãy tách phiếu trả theo cơ sở VAT.');
    }
    const storedBasis = parseStoredPurchaseVatBasis(input.stored_vat_basis);
    if (input.enforce_source_basis && storedBasis && sourceBases.size > 0 && !sourceBases.has(storedBasis)) {
      throw new BadRequestException('Cơ sở VAT của dòng nguồn khác phiếu trả. Hãy tạo phiếu trả riêng cho các dòng này.');
    }
    const vatBasis = storedBasis
      ?? (input.stored_goods_amount == null
        ? null
        : this.inferReturnVatBasis(resolvedItems, po.id, input.stored_goods_amount))
      ?? sourceBases.values().next().value
      ?? (excludeReturnId == null ? await this.getPurchaseVatBasis() : 'POST_VAT');
    const valuation = await this.reconcileFinalReturnValuationByPo({
      valuation: this.computeGoodsValuationWithVat(resolvedItems, po.id, vatBasis),
      items: resolvedItems,
      po,
      vatBasis,
      excludeReturnId,
      manager,
    });
    const totalGoodsAmount = valuation.total_goods_amount;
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
      vat_basis: vatBasis,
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
      stored_vat_basis?: string | null;
      stored_goods_amount?: number | null;
      enforce_source_basis?: boolean;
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

  private async getComboReturnSource(
    receiptItemId: number | null | undefined,
    fallbackReceiptId: number | null,
    manager: EntityManager,
  ) {
    const receiptItem = receiptItemId
      ? await this.getRepo(GoodsReceiptItem, this.receiptItemRepo, manager).findOne({ where: { id: receiptItemId } })
      : null;
    const receiptId = receiptItem?.receipt_id ?? fallbackReceiptId;
    const receipt = receiptId
      ? await this.getRepo(GoodsReceipt, this.receiptRepo, manager).findOne({ where: { id: receiptId } })
      : null;
    return { receiptCode: receipt?.code, snapshot: receiptItem?.return_snapshot };
  }

  private async preLockInventoryTargets(
    masterTargets: MasterLockTarget[],
    stockTargets: StockLockTarget[],
    manager: EntityManager,
  ): Promise<void> {
    const whCodes = Array.from(
      new Set(
        stockTargets
          .map((s) => (s.warehouseCode || '').trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    for (const whCode of whCodes) {
      const lineTypes = Array.from(
        new Set(
          stockTargets
            .filter((s) => s.warehouseCode === whCode)
            .map((s) => s.itemType),
        ),
      ).sort();
      if (this.inventoryService?.assertWarehouseInTx) {
        for (const lt of lineTypes) {
          await this.inventoryService.assertWarehouseInTx(whCode, lt, manager);
        }
      } else {
        await lockWarehousesInOrder([whCode], manager);
      }
    }

    if (masterTargets.length > 0) {
      if (this.inventoryService?.lockMastersInOrder) {
        await this.inventoryService.lockMastersInOrder(masterTargets, manager);
      } else {
        await lockMastersInOrder(masterTargets, manager);
      }
    }

    if (stockTargets.length > 0) {
      if (this.inventoryService?.lockStocksInOrder) {
        await this.inventoryService.lockStocksInOrder(stockTargets, manager);
      } else {
        await lockStocksInOrder(stockTargets, manager);
      }
    }
  }

  private async collectVendorReturnStockPlan(
    ret: PurchaseReturn,
    items: Array<{
      material_id: number | null;
      product_id: number | null;
      goods_receipt_item_id?: number | null;
      quantity: number;
      warehouse_code: string;
    }>,
    manager: EntityManager,
  ) {
    const stockRepo = this.getRepo(InventoryStock, this.stockRepo, manager);
    const productRepo = this.getRepo(Product, this.productRepo, manager);
    const historyRepo = this.getRepo(StockHistory, this.historyRepo, manager);

    const neededByStockKey = new Map<
      string,
      { itemType: 'PRODUCT' | 'MATERIAL'; itemId: number; warehouse: string; qty: number }
    >();
    const neededProductTotal = new Map<number, number>();
    const masterTargets: MasterLockTarget[] = [];
    const comboDecisionByItemKey = new Map<
      string,
      { product: Product; asComponents: boolean; components: any[] }
    >();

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
      masterTargets.push({ itemType, itemId });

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

        const comboDecision = await this.shouldExportComboAsComponents(
          product,
          product.product_type === 'COMBO'
            ? await this.getComboReturnSource(item.goods_receipt_item_id, ret.goods_receipt_id, manager)
            : null,
          { stockRepo, historyRepo },
        );
        comboDecisionByItemKey.set(
          `${item.product_id}:${item.goods_receipt_item_id || 0}:${ret.goods_receipt_id || 0}`,
          { product, ...comboDecision },
        );

        if (comboDecision.asComponents) {
          for (const comp of comboDecision.components) {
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

    const stockTargets: StockLockTarget[] = Array.from(neededByStockKey.values()).map((entry) => ({
      warehouseCode: entry.warehouse,
      itemType: entry.itemType,
      itemId: entry.itemId,
    }));

    return {
      neededByStockKey,
      neededProductTotal,
      masterTargets,
      stockTargets,
      comboDecisionByItemKey,
    };
  }

  private async verifyVendorReturnStockAvailability(
    ret: PurchaseReturn,
    items: Array<{
      material_id: number | null;
      product_id: number | null;
      goods_receipt_item_id?: number | null;
      quantity: number;
      warehouse_code: string;
    }>,
    manager: EntityManager,
    precomputedPlan?: Awaited<ReturnType<PurchaseReturnsService['collectVendorReturnStockPlan']>>,
  ): Promise<void> {
    const stockRepo = this.getRepo(InventoryStock, this.stockRepo, manager);
    const productRepo = this.getRepo(Product, this.productRepo, manager);

    const { neededByStockKey, neededProductTotal } =
      precomputedPlan || (await this.collectVendorReturnStockPlan(ret, items, manager));

    for (const entry of neededByStockKey.values()) {
      const stock = await stockRepo.findOne({
        where: {
          item_type: entry.itemType,
          item_id: entry.itemId,
          warehouse_code: entry.warehouse,
        },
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
    source: { receiptCode?: string; snapshot?: GoodsReceiptItem['return_snapshot'] } | null,
    repos: {
      stockRepo: Repository<InventoryStock>;
      historyRepo: Repository<StockHistory>;
    },
  ): Promise<{ asComponents: boolean; components: any[] }> {
    if (product.product_type !== 'COMBO') {
      return { asComponents: false, components: [] };
    }

    const snapshot = source?.snapshot;
    if (snapshot?.components?.length) {
      return {
        asComponents: true,
        components: snapshot.components.map(component => ({
          child_product: { id: component.child_product_id },
          quantity: component.quantity,
        })),
      };
    }
    if (snapshot?.product_id === product.id) return { asComponents: false, components: [] };

    const parentImport = source?.receiptCode && await repos.historyRepo.findOne({
      where: { type: 'IMPORT', item_type: 'PRODUCT', item_id: product.id, reference_code: source.receiptCode },
    });
    if (parentImport) return { asComponents: false, components: [] };
    throw new BadRequestException('Cần đối soát thành phần nhập gốc của combo ' + product.sku);
  }

  private listWhere(filters?: PurchaseReturnFilters) {
    const where: any = {};
    if (filters?.outsourcing_only && filters.return_type && filters.return_type !== 'OUTSOURCING_MATERIAL_RETURN') return null;
    if (filters?.return_type) where.return_type = filters.return_type;
    if (filters?.outsourcing_only) where.return_type = 'OUTSOURCING_MATERIAL_RETURN';
    if (filters?.status) where.status = filters.status;
    if (filters?.po_id) where.po_id = filters.po_id;
    if (filters?.supplier_id) where.supplier_id = filters.supplier_id;
    if (filters?.goods_issue_id) where.goods_issue_id = filters.goods_issue_id;

    const search = filters?.search?.trim();
    if (!search) return where;
    // Keep substring searches literal, including SQL wildcard characters.
    const match = ILike('%' + search.replace(/[\\%_]/g, '\\$&') + '%');
    return [
      { code: match },
      { purchase_order: { po_code: match } },
      { supplier: { name: match } },
      { goods_receipt: { code: match } },
      { goods_issue: { code: match } },
    ].map(condition => ({ ...where, ...condition }));
  }

  async countAll(filters?: PurchaseReturnFilters) {
    const where = this.listWhere(filters);
    return { count: where ? await this.returnRepo.count({ where }) : 0 };
  }

  private async withRefundStatus(returns: PurchaseReturn[]) {
    const ids = [...new Set(returns.flatMap(ret =>
      ret.finance_transaction_id ? [ret.finance_transaction_id] : [],
    ))];
    const transactions = ids.length
      ? await this.returnRepo.manager?.getRepository<{
          id: number;
          reference_type: string;
          status: string;
        }>('Transaction').find({
          select: { id: true, status: true },
          where: { id: In(ids), reference_type: 'PURCHASE_RETURN_REFUND' },
        })
      : [];
    const statuses = new Map(transactions?.map(tx => [tx.id, tx.status]));
    return returns.map(ret => Object.assign(ret, {
      refund_transaction_status: statuses.get(ret.finance_transaction_id) ?? null,
    }));
  }

  async listAll(filters?: PurchaseReturnFilters) {
    const where = this.listWhere(filters);
    if (!where) return [];
    const returns = await this.returnRepo.find({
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
    return this.withRefundStatus(returns);
  }

  async getDetail(id: number, outsourcingOnly = false) {
    const ret = await this.returnRepo.findOne({
      where: outsourcingOnly ? { id, return_type: 'OUTSOURCING_MATERIAL_RETURN' } : { id },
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
    const [detail] = await this.withRefundStatus([ret]);
    return detail;
  }

  async createDraft(dto: CreatePurchaseReturnDto, user?: any) {
    const { client_request_id, ...content } = dto ?? {};
    const clientRequestId = normalizeClientRequestId(client_request_id);
    if (!clientRequestId) throw new BadRequestException('Cần client_request_id để tạo phiếu trả hàng');
    const fingerprint = canonicalClientRequestFingerprint({ ...content, submit: Boolean(dto?.submit) });
    const actorName = this.extractActorName(user);

    const createdId = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      await acquireClientRequestLock(
        manager, PURCHASE_RETURN_CREATE_LOCK_NAMESPACE, clientRequestId, manager.connection?.options?.type,
      );
      const existing = await retRepo.findOne({ where: { request_key: clientRequestId } });
      if (existing) {
        if (existing.client_request_fingerprint !== fingerprint) {
          throw new ConflictException('client_request_id đã được sử dụng cho yêu cầu trả hàng khác');
        }
        return existing.id;
      }

      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );

      if (dto.submit) {
        let resolvedPoId = dto.po_id;
        const childPoIds = (dto.items || [])
          .map((i) => i.child_po_id)
          .filter((id): id is number => Boolean(id));

        if (!resolvedPoId && dto.goods_receipt_id) {
          const receiptRepo = this.getRepo(
            GoodsReceipt,
            this.receiptRepo,
            manager,
          );
          const receipt = await receiptRepo.findOne({
            where: { id: dto.goods_receipt_id },
          });
          if (receipt?.po_id) {
            resolvedPoId = receipt.po_id;
          }
          const receiptChildPoId = (receipt as any)?.child_po_id;
          if (receiptChildPoId) {
            childPoIds.push(receiptChildPoId);
          }
        }

        await this.lockSourceParents(
          {
            poId: resolvedPoId,
            childPoIds,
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
        vat_basis: resolved.vat_basis ?? null,
        refund_amount: 0,
        debt_reduced_amount: 0,
        supplier_vat_adjust_code: dto.supplier_vat_adjust_code || null,
        reason: dto.reason || null,
        note: dto.note || null,
        return_date: dto.return_date || null,
        is_overdue: resolved.policy.is_overdue,
        return_window_days: resolved.policy.window_days,
        overdue_warning: resolved.policy.warning_message,
        request_key: clientRequestId,
        client_request_fingerprint: fingerprint,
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
          source_vat_rate: item.source_vat_rate,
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
      const existingItems = dto.items
        ? []
        : await retItemRepo.find({ where: { return_id: ret.id } });
      const itemsToValidate: PurchaseReturnItemInput[] = dto.items
        ? dto.items
        : existingItems.map((i) => ({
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
          stored_vat_basis: ret.vat_basis,
          stored_goods_amount: ret.total_goods_amount,
          enforce_source_basis: true,
        },
        ret.id,
        manager,
      );

      ret.warehouse_code = resolved.warehouse_code;
      ret.settlement_method = resolved.settlement_method;
      ret.total_goods_amount = resolved.total_goods_amount;
      ret.total_amount = resolved.total_amount;
      if (!ret.vat_basis && resolved.vat_basis) ret.vat_basis = resolved.vat_basis;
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
          source_vat_rate: item.source_vat_rate,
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
    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const ret = await retRepo.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (ret.status !== 'DRAFT') {
        throw new BadRequestException(
          `Chỉ xoá cứng được phiếu ở trạng thái DRAFT (hiện tại: ${ret.status})`,
        );
      }
      await this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager).delete({ return_id: id });
      await retRepo.delete(id);
    });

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
          supplierId: snapshot.supplier_id,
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
          stored_vat_basis: ret.vat_basis,
          stored_goods_amount: ret.total_goods_amount,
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

      ret.vat_basis = resolved.vat_basis ?? ret.vat_basis;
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
          supplierId: snapshot.supplier_id,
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
          stored_vat_basis: ret.vat_basis,
          stored_goods_amount: ret.total_goods_amount,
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

      // Đồng bộ toàn bộ thông tin đã resolve (giá, lô nhập/xuất, kho) vào từng dòng trước khi kiểm kho và lưu DB
      items.forEach((item, idx) => {
        const resolvedItem = resolved.items[idx];
        if (!resolvedItem) return;
        item.child_po_id = resolvedItem.child_po_id;
        item.po_item_id = resolvedItem.po_item_id;
        item.goods_receipt_item_id = resolvedItem.goods_receipt_item_id;
        item.goods_issue_item_id = resolvedItem.goods_issue_item_id;
        item.material_id = resolvedItem.material_id;
        item.product_id = resolvedItem.product_id;
        item.warehouse_code = resolvedItem.warehouse_code;
        item.quantity = resolvedItem.quantity;
        item.unit_price = resolvedItem.unit_price;
        item.source_vat_rate = resolvedItem.source_vat_rate ?? null;
        item.subtotal = resolvedItem.subtotal;
        item.packing_data = resolvedItem.packing_data;
        item.note = resolvedItem.note;
      });

      if (ret.return_type === 'VENDOR_RETURN') {
        const stockPlan = await this.collectVendorReturnStockPlan(
          ret,
          resolved.items,
          manager,
        );
        await this.preLockInventoryTargets(
          stockPlan.masterTargets,
          stockPlan.stockTargets,
          manager,
        );
        await this.verifyVendorReturnStockAvailability(
          ret,
          resolved.items,
          manager,
          stockPlan,
        );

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
            const cachedCombo = stockPlan.comboDecisionByItemKey.get(
              `${item.product_id}:${item.goods_receipt_item_id || 0}:${ret.goods_receipt_id || 0}`,
            );
            const product = cachedCombo?.product || await productRepo.findOne({
              where: { id: item.product_id },
              relations: ['components', 'components.child_product'],
            });
            const comboDecision = cachedCombo
              ? { asComponents: cachedCombo.asComponents, components: cachedCombo.components }
              : product
                ? await this.shouldExportComboAsComponents(
                    product,
                    product.product_type === 'COMBO'
                      ? await this.getComboReturnSource(item.goods_receipt_item_id, ret.goods_receipt_id, manager)
                      : null,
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
        // OUTSOURCING_MATERIAL_RETURN: gom mục tiêu -> tiền-khoá Warehouse -> Material -> InventoryStock -> SupplierStock (supplier_id, material_id ASC)
        const gi = ret.goods_issue_id
          ? await issueRepo.findOne({ where: { id: ret.goods_issue_id } })
          : null;

        const outsourcingEntries: Array<{
          item: PurchaseReturnItem;
          materialId: number;
          targetWh: string;
          qty: number;
          actualSupplierId: number;
        }> = [];
        const masterTargets: MasterLockTarget[] = [];
        const stockTargets: StockLockTarget[] = [];
        const supplierTargetMap = new Map<string, { supplierId: number; materialId: number }>();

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

          outsourcingEntries.push({
            item,
            materialId: item.material_id,
            targetWh,
            qty,
            actualSupplierId,
          });
          masterTargets.push({ itemType: 'MATERIAL', itemId: item.material_id });
          stockTargets.push({
            warehouseCode: targetWh,
            itemType: 'MATERIAL',
            itemId: item.material_id,
          });
          const supKey = `${actualSupplierId}::${item.material_id}`;
          if (!supplierTargetMap.has(supKey)) {
            supplierTargetMap.set(supKey, {
              supplierId: actualSupplierId,
              materialId: item.material_id,
            });
          }
        }

        await this.preLockInventoryTargets(masterTargets, stockTargets, manager);

        const sortedSupTargets = Array.from(supplierTargetMap.values()).sort(
          (a, b) => a.supplierId - b.supplierId || a.materialId - b.materialId,
        );
        const remainingSupQty = new Map<string, number>();
        for (const target of sortedSupTargets) {
          const supStock = await supplierStockRepo.findOne({
            where: {
              supplier_id: target.supplierId,
              material_id: target.materialId,
            },
            lock: { mode: 'pessimistic_write' },
          });
          remainingSupQty.set(
            `${target.supplierId}::${target.materialId}`,
            Number(supStock?.quantity || 0),
          );
        }

        for (const entry of outsourcingEntries) {
          const supKey = `${entry.actualSupplierId}::${entry.materialId}`;
          const curSupQty = remainingSupQty.get(supKey) ?? 0;
          if (curSupQty + EPSILON < entry.qty) {
            throw new BadRequestException(
              `Tồn kho NPL tại nhà gia công không đủ để hoàn (cần ${entry.qty}, hiện có ${curSupQty})`,
            );
          }
          remainingSupQty.set(supKey, round3(curSupQty - entry.qty));
        }

        for (const entry of outsourcingEntries) {
          const hist = await this.inventoryService.adjustStock(
            'IMPORT',
            'MATERIAL',
            entry.materialId,
            entry.qty,
            ret.code,
            `[HOÀN NPL] Nhập hoàn từ ${gi?.code || 'gia công'} (${ret.code})`,
            entry.targetWh,
            actorName,
            manager,
          );
          entry.item.stock_history_id = hist?.id || null;
          await retItemRepo.save(entry.item);

          await this.inventoryService.adjustSupplierStock(
            entry.actualSupplierId,
            entry.materialId,
            -entry.qty,
            SupplierTransactionType.RETURN_NPL,
            ret.code,
            `[HOÀN NPL] Hoàn về ${entry.targetWh} từ ${gi?.code || ret.code}`,
            manager,
          );

          if (ret.pfo_id && this.pfoExecutionService) {
            await this.pfoExecutionService.adjustIssuedQuantityOnMaterialReturn(
              ret.pfo_id,
              entry.materialId,
              entry.qty,
              manager,
            );
          }
        }
      }

      ret.warehouse_code = headerOverrideWh;
      ret.vat_basis = resolved.vat_basis ?? ret.vat_basis;
      ret.total_goods_amount = resolved.total_goods_amount;
      ret.total_amount = round2(
        resolved.total_goods_amount + Number(ret.shipping_fee_refund || 0),
      );
      ret.status = 'STOCK_CONFIRMED';
      ret.confirmed_by = actorName;
      ret.confirmed_at = new Date();
      ret.return_date =
        dto?.return_date ||
        ret.return_date ||
        toBusinessDate(ret.confirmed_at);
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

  private async resolveLinkedFinanceTransaction(
    ret: PurchaseReturn,
    manager: EntityManager,
  ): Promise<{ txRepo: any; linkedTx: any } | null> {
    if (!ret.finance_transaction_id || typeof manager?.getRepository !== 'function') {
      return null;
    }
    let txRepo: any;
    try {
      txRepo = manager.getRepository<any>('Transaction');
    } catch {
      return null;
    }
    if (!txRepo || typeof txRepo.findOne !== 'function') {
      return null;
    }
    const linkedTx = await txRepo.findOne({
      where: { id: ret.finance_transaction_id },
      lock: { mode: 'pessimistic_write' },
    });
    return { txRepo, linkedTx };
  }

  private async applyOverpaidPoPaidReductions(
    plan: {
      is_pooled: boolean;
      po_id: number | null;
      total_overpaid_amount: number;
      po_breakdown: Array<{ po_id: number; overpaid_amount: number }>;
    },
    manager: EntityManager,
  ): Promise<Map<number, number>> {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const paidReducedByPo = new Map<number, number>();
    let totalPaidReduction = 0;
    const parentIdsToReduce = new Map<number, number>();

    for (const b of plan.po_breakdown) {
      if (b.overpaid_amount > EPSILON) {
        const targetPo = await poRepo.findOne({
          where: { id: b.po_id },
          lock: { mode: 'pessimistic_write' },
        });
        if (targetPo) {
          const actualReduce = Math.min(
            Number(targetPo.paid_amount || 0),
            b.overpaid_amount,
          );
          if (actualReduce > EPSILON) {
            targetPo.paid_amount = Math.max(
              0,
              round2(Number(targetPo.paid_amount || 0) - actualReduce),
            );
            await poRepo.save(targetPo);
            paidReducedByPo.set(
              targetPo.id,
              round2((paidReducedByPo.get(targetPo.id) || 0) + actualReduce),
            );
            totalPaidReduction = round2(totalPaidReduction + actualReduce);
            if (targetPo.parent_po_id) {
              parentIdsToReduce.set(
                targetPo.parent_po_id,
                round2(
                  (parentIdsToReduce.get(targetPo.parent_po_id) || 0) +
                    actualReduce,
                ),
              );
            }
          }
        }
      }
    }

    if (plan.is_pooled && plan.po_id && !parentIdsToReduce.has(plan.po_id)) {
      if (totalPaidReduction > EPSILON) {
        parentIdsToReduce.set(plan.po_id, totalPaidReduction);
      } else if (plan.total_overpaid_amount > EPSILON) {
        parentIdsToReduce.set(plan.po_id, plan.total_overpaid_amount);
      }
    }

    for (const [parentId, reduceAmt] of parentIdsToReduce.entries()) {
      const parentPo = await poRepo.findOne({
        where: { id: parentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (parentPo && reduceAmt > EPSILON) {
        parentPo.paid_amount = Math.max(
          0,
          round2(Number(parentPo.paid_amount || 0) - reduceAmt),
        );
        await poRepo.save(parentPo);
      }
    }

    return paidReducedByPo;
  }

  /**
   * Huỷ phiếu trả NCC đã xuất kho sẽ thu hồi phần "được nhập bù" mà phiếu đã mở ra trên dòng PO.
   * Chặn khi phiếu nhập (nháp + hoàn tất) đã dùng phần đó, nếu không tổng nhập sẽ vượt số lượng đặt.
   * Gọi sau khi đã khoá PO (lockSourceParents) để xếp hàng với luồng xác nhận phiếu nhập.
   */
  private async assertCancelKeepsReceiptsWithinOrdered(
    returnId: number,
    returnItems: Array<{
      po_item_id?: number | null;
      material_id?: number | null;
      product_id?: number | null;
      child_po_id?: number | null;
    }>,
    manager: EntityManager,
    returnPoId?: number | null,
  ): Promise<void> {
    await this.assertCancelKeepsOutputReceiptsWithinLimit(returnId, returnItems, manager, returnPoId);
    const poItemIds = Array.from(
      new Set(
        returnItems
          .map((item) => Number(item.po_item_id))
          .filter((pid) => Number.isInteger(pid) && pid > 0),
      ),
    );
    if (poItemIds.length === 0) return;

    const poItemRepo = this.getRepo(PurchaseOrderItem, this.poItemRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const receiptItemRepo = this.getRepo(GoodsReceiptItem, this.receiptItemRepo, manager);
    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager);
    if (
      typeof poItemRepo?.find !== 'function' ||
      typeof receiptItemRepo?.find !== 'function' ||
      typeof receiptRepo?.find !== 'function'
    ) {
      return;
    }

    const toUnits = (value: unknown) => Math.round(Number(value || 0) * 100);
    const poItems = (await poItemRepo.find({ where: { id: In(poItemIds) } })) || [];

    const receiptItems = (await receiptItemRepo.find({ where: { po_item_id: In(poItemIds) } })) || [];
    const receiptIds = Array.from(new Set(receiptItems.map((ri) => ri.receipt_id).filter(Boolean)));
    const liveReceiptIds = new Set(
      receiptIds.length > 0
        ? ((await receiptRepo.find({
            where: {
              id: In(receiptIds),
              status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]),
            },
          })) || []).map((r) => r.id)
        : [],
    );
    const received = new Map<number, number>();
    for (const ri of receiptItems) {
      if (!liveReceiptIds.has(ri.receipt_id)) continue;
      received.set(ri.po_item_id, (received.get(ri.po_item_id) ?? 0) + toUnits(ri.quantity));
    }

    const otherReturnItems =
      typeof retItemRepo?.find === 'function'
        ? ((await retItemRepo.find({ where: { po_item_id: In(poItemIds) } })) || []).filter(
            (ri) => ri.return_id !== returnId,
          )
        : [];
    const otherReturnIds = Array.from(new Set(otherReturnItems.map((ri) => ri.return_id).filter(Boolean)));
    const activeOtherReturnIds = new Set(
      otherReturnIds.length > 0 && typeof retRepo?.find === 'function'
        ? ((await retRepo.find({
            where: {
              id: In(otherReturnIds),
              return_type: 'VENDOR_RETURN',
              status: In(['STOCK_CONFIRMED', 'COMPLETED']),
            },
          })) || []).map((r) => r.id)
        : [],
    );
    const returned = new Map<number, number>();
    for (const ri of otherReturnItems) {
      if (!activeOtherReturnIds.has(ri.return_id) || !ri.po_item_id) continue;
      returned.set(ri.po_item_id, (returned.get(ri.po_item_id) ?? 0) + toUnits(ri.quantity));
    }

    for (const poItem of poItems) {
      const net = (received.get(poItem.id) ?? 0) - (returned.get(poItem.id) ?? 0);
      const ordered = toUnits(poItem.quantity);
      if (net > ordered) {
        throw new BadRequestException(
          `Không thể huỷ phiếu trả hàng: dòng đơn mua #${poItem.id} đã có phiếu nhập bù, nếu huỷ thì tổng nhập ` +
            `(${net / 100}) vượt số lượng đặt (${ordered / 100}). Hãy huỷ hoặc điều chỉnh phiếu nhập bù trước.`,
        );
      }
    }
  }

  /**
   * Như assertCancelKeepsReceiptsWithinOrdered nhưng cho dòng đầu ra PO gia công (không có po_item_id):
   * tổng nhập (nháp + hoàn tất) trừ các phiếu trả khác còn hiệu lực không được vượt hạn mức đầu ra của PO.
   */
  private async assertCancelKeepsOutputReceiptsWithinLimit(
    returnId: number,
    returnItems: Array<{
      po_item_id?: number | null;
      material_id?: number | null;
      product_id?: number | null;
      child_po_id?: number | null;
    }>,
    manager: EntityManager,
    returnPoId?: number | null,
  ): Promise<void> {
    const candidates = returnItems.filter(
      (item) => item.po_item_id == null && item.material_id == null && Number(item.product_id) > 0,
    );
    if (candidates.length === 0) return;
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const receiptItemRepo = this.getRepo(GoodsReceiptItem, this.receiptItemRepo, manager);
    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager);
    if (
      typeof poRepo?.findOne !== 'function' ||
      typeof receiptRepo?.find !== 'function' ||
      typeof receiptItemRepo?.find !== 'function'
    ) {
      return;
    }
    const toUnits = (value: unknown) => Math.round(Number(value || 0) * 100);
    const productsByPo = new Map<number, Set<number>>();
    for (const item of candidates) {
      const poId = Number(item.child_po_id || returnPoId);
      if (!Number.isInteger(poId) || poId <= 0) continue;
      if (!productsByPo.has(poId)) productsByPo.set(poId, new Set());
      productsByPo.get(poId)!.add(Number(item.product_id));
    }

    for (const poId of Array.from(productsByPo.keys()).sort((a, b) => a - b)) {
      const po = await poRepo.findOne({ where: { id: poId } });
      const outputLimits = getOutsourcingOutputLimits(po);
      const productIds = Array.from(productsByPo.get(poId)!).filter((pid) => outputLimits.has(pid));
      if (productIds.length === 0) continue;

      const liveReceipts = (await receiptRepo.find({
        where: { po_id: poId, status: In([GoodsReceiptStatus.DRAFT, GoodsReceiptStatus.COMPLETED]) },
      })) || [];
      const liveReceiptIds = liveReceipts.map((r) => r.id);
      const receiptItems = liveReceiptIds.length > 0
        ? (await receiptItemRepo.find({ where: { receipt_id: In(liveReceiptIds) } })) || []
        : [];
      const received = new Map<number, number>();
      for (const ri of receiptItems) {
        if (!isOutsourcingOutputLine(ri, outputLimits)) continue;
        received.set(Number(ri.product_id), (received.get(Number(ri.product_id)) ?? 0) + toUnits(ri.quantity));
      }

      const otherReturnItems = typeof retItemRepo?.find === 'function'
        ? ((await retItemRepo.find({ where: { child_po_id: poId } })) || []).filter(
            (ri) => ri.return_id !== returnId && isOutsourcingOutputLine(ri, outputLimits),
          )
        : [];
      const otherReturnIds = Array.from(new Set(otherReturnItems.map((ri) => ri.return_id).filter(Boolean)));
      const activeOtherReturnIds = new Set(
        otherReturnIds.length > 0 && typeof retRepo?.find === 'function'
          ? ((await retRepo.find({
              where: {
                id: In(otherReturnIds),
                return_type: 'VENDOR_RETURN',
                status: In(['STOCK_CONFIRMED', 'COMPLETED']),
              },
            })) || []).map((r) => r.id)
          : [],
      );
      const returned = new Map<number, number>();
      for (const ri of otherReturnItems) {
        if (!activeOtherReturnIds.has(ri.return_id)) continue;
        returned.set(Number(ri.product_id), (returned.get(Number(ri.product_id)) ?? 0) + toUnits(ri.quantity));
      }

      for (const productId of productIds) {
        const net = (received.get(productId) ?? 0) - (returned.get(productId) ?? 0);
        const limit = outputLimits.get(productId)!;
        if (net > limit) {
          throw new BadRequestException(
            `Không thể huỷ phiếu trả hàng: đầu ra gia công (sản phẩm #${productId}) của đơn mua #${poId} đã có phiếu nhập bù, ` +
              `nếu huỷ thì tổng nhập (${net / 100}) vượt số lượng đặt (${limit / 100}). Hãy huỷ hoặc điều chỉnh phiếu nhập bù trước.`,
          );
        }
      }
    }
  }

  async cancelReturn(
    id: number,
    dto: CancelPurchaseReturnDto = {},
    user?: any,
  ) {
    const actorName = this.extractActorName(user);
    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);

      await acquireClientRequestLock(
        manager,
        INVENTORY_REVERSAL_LOCK_NAMESPACE,
        `PURCHASE_RETURN_CANCEL:${id}`,
        manager?.connection?.options?.type,
      );

      const snapshot = await retRepo.findOne({
        where: { id },
        relations: ['items'],
      });
      if (!snapshot) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (snapshot.status === 'CANCELLED') {
        return;
      }

      const childPoIds = (snapshot.items || [])
        .map((i) => i.child_po_id)
        .filter((cid): cid is number => Boolean(cid));
      await this.lockSourceParents(
        {
          supplierId: snapshot.supplier_id,
          poId: snapshot.po_id,
          childPoIds,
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
      if (ret.status === 'CANCELLED') {
        return;
      }

      const linkedTxCtx = await this.resolveLinkedFinanceTransaction(ret, manager);
      const linkedTx = linkedTxCtx?.linkedTx;
      if (
        linkedTx &&
        linkedTx.reference_type === 'PURCHASE_RETURN_REFUND' &&
        linkedTx.status === 'COMPLETED'
      ) {
        throw new BadRequestException(
          'Không thể huỷ phiếu trả hàng vì phiếu thu hoàn tiền NCC đã hoàn tất (COMPLETED). Vui lòng đảo phiếu hoàn NCC trước.',
        );
      }

      if (ret.status === 'COMPLETED') {
        if (
          ret.settlement_method === 'CASH_REFUND' &&
          linkedTx &&
          linkedTx.reference_type === 'PURCHASE_RETURN_REFUND' &&
          linkedTx.status === 'DRAFT'
        ) {
          throw new BadRequestException(
            `Không thể huỷ phiếu trả hàng ${ret.code} đã tất toán hoàn tiền. Phiếu thu hoàn tiền NCC vẫn ở trạng thái nháp: hãy dùng thao tác "Chuyển sang cấn trừ công nợ" nếu NCC không hoàn tiền mặt`,
          );
        }
        throw new BadRequestException(
          `Không thể huỷ phiếu trả hàng đã tất toán (trạng thái hiện tại: ${ret.status})`,
        );
      }
      if (!['DRAFT', 'PENDING_STOCK', 'STOCK_CONFIRMED'].includes(ret.status)) {
        throw new BadRequestException(
          `Không thể huỷ phiếu ở trạng thái ${ret.status}`,
        );
      }

      const wasStockConfirmed = ret.status === 'STOCK_CONFIRMED';
      const retItemRepo = wasStockConfirmed
        ? this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager)
        : null;
      const loadedItems =
        wasStockConfirmed && typeof retItemRepo?.find === 'function'
          ? await retItemRepo.find({
              where: { return_id: ret.id },
              order: { id: 'ASC' },
            })
          : null;
      const items = (loadedItems && loadedItems.length > 0 ? loadedItems : snapshot.items) || [];

      if (wasStockConfirmed && ret.return_type === 'VENDOR_RETURN') {
        await this.assertCancelKeepsReceiptsWithinOrdered(ret.id, items, manager, ret.po_id);
      }

      // Defensive only: a return in DRAFT/PENDING_STOCK/STOCK_CONFIRMED never has a refund receipt
      // (only settleReturn links finance_transaction_id and moves it to COMPLETED). Kept in case of
      // legacy/inconsistent data so a stray DRAFT refund is not left behind.
      if (
        linkedTx &&
        linkedTx.reference_type === 'PURCHASE_RETURN_REFUND' &&
        linkedTx.status === 'DRAFT'
      ) {
        linkedTx.status = 'CANCELLED';
        linkedTx.description = [
          linkedTx.description,
          `[HUỶ PHIẾU TRẢ ${ret.code}${dto?.cancel_reason ? `: ${dto.cancel_reason}` : ''}]`,
        ]
          .filter(Boolean)
          .join(' | ');
        await linkedTxCtx!.txRepo.save(linkedTx);
      }

      if (wasStockConfirmed) {
        const historyRepo = this.getRepo(StockHistory, this.historyRepo, manager);
        const productRepo = this.getRepo(Product, this.productRepo, manager);
        const stockRepo = this.getRepo(InventoryStock, this.stockRepo, manager);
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
        const cancelNoteSuffix = dto?.cancel_reason ? `: ${dto.cancel_reason}` : '';
        if (ret.return_type === 'VENDOR_RETURN') {
          const exportHistories =
            typeof historyRepo?.find === 'function'
              ? (await historyRepo.find({
                  where: { reference_code: ret.code, type: 'EXPORT' },
                  order: { id: 'ASC' },
                })) || []
              : [];

          const restoreEntries: Array<{
            itemType: 'PRODUCT' | 'MATERIAL';
            itemId: number;
            warehouse: string;
            qty: number;
            note: string;
          }> = [];

          if (exportHistories.length > 0) {
            for (const h of exportHistories) {
              const qty = Number(h.quantity || 0);
              if (qty <= EPSILON) continue;
              restoreEntries.push({
                itemType: h.item_type as 'PRODUCT' | 'MATERIAL',
                itemId: Number(h.item_id),
                warehouse: h.warehouse || ret.warehouse_code || 'KHO_NPL',
                qty,
                note: `[HUỶ TRẢ NCC] Nhập hoàn kho từ ${ret.code}${cancelNoteSuffix}`,
              });
            }
          } else {
            for (const item of items) {
              const targetWh = item.warehouse_code || ret.warehouse_code || 'KHO_NPL';
              const qty = Number(item.quantity || 0);
              if (qty <= EPSILON) continue;
              if (item.material_id) {
                restoreEntries.push({
                  itemType: 'MATERIAL',
                  itemId: Number(item.material_id),
                  warehouse: targetWh,
                  qty,
                  note: `[HUỶ TRẢ NCC] Nhập hoàn kho từ ${ret.code}${cancelNoteSuffix}`,
                });
              } else if (item.product_id) {
                const product =
                  typeof productRepo?.findOne === 'function'
                    ? await productRepo.findOne({
                        where: { id: item.product_id },
                        relations: ['components', 'components.child_product'],
                      })
                    : null;
                const comboDecision = product
                  ? await this.shouldExportComboAsComponents(
                      product,
                      product.product_type === 'COMBO'
                        ? await this.getComboReturnSource(
                            item.goods_receipt_item_id,
                            ret.goods_receipt_id,
                            manager,
                          )
                        : null,
                      { stockRepo, historyRepo },
                    )
                  : { asComponents: false, components: [] };
                if (comboDecision.asComponents) {
                  for (const comp of comboDecision.components) {
                    if (!comp.child_product?.id) continue;
                    const compQty = round3(qty * Number(comp.quantity));
                    if (compQty <= EPSILON) continue;
                    restoreEntries.push({
                      itemType: 'PRODUCT',
                      itemId: Number(comp.child_product.id),
                      warehouse: targetWh,
                      qty: compQty,
                      note: `[HUỶ TRẢ NCC] Nhập hoàn kho từ ${ret.code} (Thành phần combo ${product?.sku || item.product_id})${cancelNoteSuffix}`,
                    });
                  }
                } else {
                  restoreEntries.push({
                    itemType: 'PRODUCT',
                    itemId: Number(item.product_id),
                    warehouse: targetWh,
                    qty,
                    note: `[HUỶ TRẢ NCC] Nhập hoàn kho từ ${ret.code}${cancelNoteSuffix}`,
                  });
                }
              }
            }
          }

          if (restoreEntries.length > 0) {
            const masterTargets: MasterLockTarget[] = restoreEntries.map((e) => ({
              itemType: e.itemType,
              itemId: e.itemId,
            }));
            const stockTargets: StockLockTarget[] = restoreEntries.map((e) => ({
              warehouseCode: e.warehouse,
              itemType: e.itemType,
              itemId: e.itemId,
            }));
            await this.preLockInventoryTargets(masterTargets, stockTargets, manager);

            for (const entry of restoreEntries) {
              await this.inventoryService.adjustStock(
                'IMPORT',
                entry.itemType,
                entry.itemId,
                entry.qty,
                ret.code,
                entry.note,
                entry.warehouse,
                actorName,
                manager,
              );
            }
          }
        } else {
          const gi = ret.goods_issue_id && typeof issueRepo?.findOne === 'function'
            ? await issueRepo.findOne({ where: { id: ret.goods_issue_id } })
            : null;
          const outsourcingEntries: Array<{
            materialId: number;
            targetWh: string;
            qty: number;
            actualSupplierId: number;
          }> = [];
          const masterTargets: MasterLockTarget[] = [];
          const stockTargets: StockLockTarget[] = [];
          const supplierTargetMap = new Map<string, { supplierId: number; materialId: number }>();

          for (const item of items) {
            if (!item.material_id) continue;
            const targetWh = item.warehouse_code || ret.warehouse_code || 'KHO_NPL';
            const qty = Number(item.quantity || 0);
            if (qty <= EPSILON) continue;
            const gii =
              item.goods_issue_item_id && typeof issueItemRepo?.findOne === 'function'
                ? await issueItemRepo.findOne({ where: { id: item.goods_issue_item_id } })
                : null;
            const actualSupplierId =
              gii?.supplier_id || gi?.supplier_id || ret.supplier_id;
            outsourcingEntries.push({
              materialId: Number(item.material_id),
              targetWh,
              qty,
              actualSupplierId,
            });
            masterTargets.push({ itemType: 'MATERIAL', itemId: Number(item.material_id) });
            stockTargets.push({
              warehouseCode: targetWh,
              itemType: 'MATERIAL',
              itemId: Number(item.material_id),
            });
            const supKey = `${actualSupplierId}::${item.material_id}`;
            if (!supplierTargetMap.has(supKey)) {
              supplierTargetMap.set(supKey, {
                supplierId: actualSupplierId,
                materialId: Number(item.material_id),
              });
            }
          }

          if (outsourcingEntries.length > 0) {
            await this.preLockInventoryTargets(masterTargets, stockTargets, manager);
            const sortedSupTargets = Array.from(supplierTargetMap.values()).sort(
              (a, b) => a.supplierId - b.supplierId || a.materialId - b.materialId,
            );
            for (const target of sortedSupTargets) {
              if (typeof supplierStockRepo?.findOne === 'function') {
                await supplierStockRepo.findOne({
                  where: {
                    supplier_id: target.supplierId,
                    material_id: target.materialId,
                  },
                  lock: { mode: 'pessimistic_write' },
                });
              }
            }
            for (const entry of outsourcingEntries) {
              await this.inventoryService.adjustStock(
                'EXPORT',
                'MATERIAL',
                entry.materialId,
                entry.qty,
                ret.code,
                `[HUỶ HOÀN NPL] Đảo nhập hoàn từ ${ret.code}${cancelNoteSuffix}`,
                entry.targetWh,
                actorName,
                manager,
              );
              await this.inventoryService.adjustSupplierStock(
                entry.actualSupplierId,
                entry.materialId,
                entry.qty,
                SupplierTransactionType.ADJUSTMENT,
                ret.code,
                `[HUỶ HOÀN NPL] Đảo hoàn về ${entry.targetWh} (${ret.code})${cancelNoteSuffix}`,
                manager,
              );
              if (ret.pfo_id && this.pfoExecutionService) {
                await this.pfoExecutionService.adjustIssuedQuantityOnMaterialReturn(
                  ret.pfo_id,
                  entry.materialId,
                  -entry.qty,
                  manager,
                );
              }
            }
          }
        }
      }

      ret.status = 'CANCELLED';
      ret.cancelled_by = actorName;
      ret.cancelled_at = new Date();
      ret.cancel_reason = dto?.cancel_reason || null;
      await retRepo.save(ret);

      if (wasStockConfirmed && ret.return_type === 'VENDOR_RETURN') {
        const affectedPoIds = Array.from(
          new Set(
            [ret.po_id, ...items.map((i) => i.child_po_id)].filter(
              (pid): pid is number => Number.isInteger(pid) && pid > 0,
            ),
          ),
        ).sort((a, b) => a - b);
        for (const pid of affectedPoIds) {
          await this.inventoryService.updatePODeliveryStatus(pid, manager);
        }
      }
    });

    return this.getDetail(id);
  }

  private computeGoodsValuationWithVat(
    items: Array<{
      child_po_id?: number | null;
      subtotal?: number;
      quantity?: number;
      unit_price?: number;
      source_vat_rate?: number | null;
    }>,
    fallbackPoId: number | null,
    vatBasis: PurchaseVatBasis = 'POST_VAT',
  ) {
    const preVatByPo = new Map<number, number>();
    const vatByPo = new Map<number, number>();
    let totalPreVat = 0;

    for (const item of items) {
      const lineSub =
        item.subtotal !== undefined && item.subtotal !== null
          ? round2(Number(item.subtotal || 0))
          : round2(Number(item.quantity || 0) * Number(item.unit_price || 0));
      totalPreVat = round2(totalPreVat + lineSub);
      const pid = Number(item.child_po_id || fallbackPoId || 0);
      if (pid > 0) {
        preVatByPo.set(pid, round2((preVatByPo.get(pid) || 0) + lineSub));
        const lineVat =
          vatBasis === 'POST_VAT'
            ? round2((lineSub * Number(item.source_vat_rate ?? 0)) / 100)
            : 0;
        vatByPo.set(pid, round2((vatByPo.get(pid) || 0) + lineVat));
      }
    }

    if (preVatByPo.size === 0) {
      return {
        pre_vat_goods_amount: totalPreVat,
        vat_amount: 0,
        total_goods_amount: totalPreVat,
        by_po: new Map<
          number,
          { pre_vat: number; vat_rate: number; vat_amount: number; total_with_vat: number }
        >(),
      };
    }

    const byPo = new Map<
      number,
      { pre_vat: number; vat_rate: number; vat_amount: number; total_with_vat: number }
    >();
    let totalVat = 0;
    let totalWithVat = 0;

    for (const [pid, preVat] of preVatByPo.entries()) {
      const vatAmount = vatBasis === 'POST_VAT' ? vatByPo.get(pid) || 0 : 0;
      const vatRate =
        vatBasis === 'POST_VAT' && preVat
          ? round2((vatAmount * 100) / preVat)
          : 0;
      const goodsWithVat = round2(preVat + vatAmount);
      byPo.set(pid, {
        pre_vat: preVat,
        vat_rate: vatRate,
        vat_amount: vatAmount,
        total_with_vat: goodsWithVat,
      });
      totalVat = round2(totalVat + vatAmount);
      totalWithVat = round2(totalWithVat + goodsWithVat);
    }

    return {
      pre_vat_goods_amount: totalPreVat,
      vat_amount: totalVat,
      total_goods_amount: totalWithVat,
      by_po: byPo,
    };
  }

  private distributeAmountProportionally(
    totalToDistribute: number,
    weights: Array<{ key: number; weight: number }>,
  ): Map<number, number> {
    const result = new Map<number, number>();
    const cleanTotal = round2(totalToDistribute);
    if (cleanTotal <= 0 || weights.length === 0) {
      for (const w of weights) result.set(w.key, 0);
      return result;
    }

    const totalWeight = weights.reduce(
      (sum, w) => sum + Math.max(0, Number(w.weight || 0)),
      0,
    );
    let remaining = cleanTotal;
    for (let i = 0; i < weights.length; i++) {
      const entry = weights[i];
      if (i === weights.length - 1) {
        result.set(entry.key, round2(Math.max(0, remaining)));
      } else {
        const share =
          totalWeight > EPSILON
            ? round2((cleanTotal * Math.max(0, entry.weight)) / totalWeight)
            : round2(cleanTotal / weights.length);
        const clamped = Math.min(remaining, Math.max(0, share));
        result.set(entry.key, clamped);
        remaining = round2(remaining - clamped);
      }
    }
    return result;
  }

  private inferReturnVatBasis(
    items: Parameters<PurchaseReturnsService['computeGoodsValuationWithVat']>[0],
    poId: number,
    storedGoodsAmount: number,
  ): PurchaseVatBasis | null {
    const preVat = this.computeGoodsValuationWithVat(items, poId, 'PRE_VAT').total_goods_amount;
    const postVat = this.computeGoodsValuationWithVat(items, poId, 'POST_VAT').total_goods_amount;
    if (preVat === postVat) return null;
    if (Number(storedGoodsAmount) === preVat) return 'PRE_VAT';
    if (Number(storedGoodsAmount) === postVat) return 'POST_VAT';
    return null;
  }

  private getSettledReturnBreakdownByPo(ret: PurchaseReturn): {
    goodsByPo: Map<number, number>;
    shippingByPo: Map<number, number>;
    totalByPo: Map<number, number>;
  } {
    const basis = this.inferReturnVatBasis(ret.items || [], ret.po_id, ret.total_goods_amount)
      ?? pickPurchaseVatBasis([ret.vat_basis], 'POST_VAT');
    const valuation = this.computeGoodsValuationWithVat(ret.items || [], ret.po_id, basis);
    const weights = Array.from(valuation.by_po, ([key, value]) => ({ key, weight: value.pre_vat }))
      .sort((a, b) => a.key - b.key);
    if (weights.length === 0) weights.push({ key: ret.po_id, weight: 0 });
    const shipping = Number(ret.shipping_fee_refund || 0);
    const goodsTotal = ret.total_amount == null
      ? Number(ret.total_goods_amount ?? valuation.total_goods_amount)
      : Math.max(0, round2(Number(ret.total_amount) - shipping));
    // Phiếu trả hết đã được bù làm tròn theo từng PO: nếu tổng đã chốt đúng bằng các PO làm tròn đồng
    // thì lấy lại đúng số từng PO, không chia đều phần bù sang PO khác.
    const roundedByPo = new Map(Array.from(valuation.by_po, ([key, value]) => [key, Math.round(value.total_with_vat)]));
    const roundedTotal = Array.from(roundedByPo.values()).reduce((sum, value) => sum + value, 0);
    const wasRounded = goodsTotal !== valuation.total_goods_amount && goodsTotal === roundedTotal;
    const goodsByPo = wasRounded ? roundedByPo : this.distributeAmountProportionally(
      goodsTotal,
      weights.map(({ key, weight }) => ({ key, weight: valuation.by_po.get(key)?.total_with_vat ?? weight })),
    );
    const shippingByPo = this.distributeAmountProportionally(shipping, weights);
    const totalByPo = new Map(weights.map(({ key }) => [
      key,
      round2((goodsByPo.get(key) || 0) + (shippingByPo.get(key) || 0)),
    ]));
    return { goodsByPo, shippingByPo, totalByPo };
  }

  private getSettledReturnAmountsByPo(ret: PurchaseReturn): Map<number, number> {
    return this.getSettledReturnBreakdownByPo(ret).totalByPo;
  }

  /**
   * Khi đợt trả làm cho toàn bộ hàng đã nhập của một PO được trả HẾT, điều chỉnh phần tiền hàng (+ VAT)
   * của PO đó thành đúng phần còn lại của đơn gốc (trừ tổng tiền hàng đã trả ở các phiếu COMPLETED trước,
   * không tính phí ship hoàn) để công nợ PO về đúng 0. Trả một phần giữ nguyên cách tính từng dòng.
   */
  private async reconcileFinalReturnValuationByPo(params: {
    valuation: ReturnType<PurchaseReturnsService['computeGoodsValuationWithVat']>;
    items: Array<{
      child_po_id?: number | null;
      po_item_id?: number | null;
      quantity?: number;
      source_vat_rate?: number | null;
    }>;
    po: PurchaseOrder;
    poById?: Map<number, PurchaseOrder>;
    vatBasis: PurchaseVatBasis;
    excludeReturnId?: number | null;
    manager?: EntityManager;
    completedReceipts?: GoodsReceipt[];
    priorCompletedReturns?: PurchaseReturn[];
  }) {
    const { valuation, items, po, vatBasis, excludeReturnId, manager } = params;
    if (valuation.by_po.size === 0 || items.some((it) => it.source_vat_rate == null)) {
      return valuation;
    }

    const poById = new Map<number, PurchaseOrder>(params.poById ?? []);
    if (!poById.has(po.id)) poById.set(po.id, po);
    for (const c of po.child_pos || []) {
      if (!poById.has(c.id)) poById.set(c.id, c);
    }

    const involvedPoIds = Array.from(valuation.by_po.keys()).sort((a, b) => a - b);
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    for (const pid of involvedPoIds) {
      if (!poById.has(pid) && typeof poRepo?.findOne === 'function') {
        const loaded = await poRepo.findOne({ where: { id: pid }, relations: ['items'] });
        if (loaded) poById.set(loaded.id, loaded);
      }
    }

    const parentReceiptPoIds = Array.from(
      new Set(
        involvedPoIds
          .map((id) => poById.get(id)?.parent_po_id)
          .filter((id): id is number => Boolean(id)),
      ),
    );
    const receiptScopePoIds = Array.from(
      new Set([po.id, ...involvedPoIds, ...parentReceiptPoIds]),
    );

    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const completedReceipts =
      params.completedReceipts ??
      (typeof receiptRepo?.find === 'function'
        ? await receiptRepo.find({
            where: {
              po_id: In(receiptScopePoIds),
              status: GoodsReceiptStatus.COMPLETED,
            },
            relations: ['items', 'purchase_order'],
          })
        : []);

    if (completedReceipts.length === 0) {
      return valuation;
    }

    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager);
    let priorCompletedReturns = params.priorCompletedReturns;
    if (!priorCompletedReturns) {
      const [directPrior, childPriorItems] = await Promise.all([
        typeof retRepo?.find === 'function'
          ? retRepo.find({
              where: {
                po_id: In(receiptScopePoIds),
                return_type: 'VENDOR_RETURN',
                status: 'COMPLETED',
              },
              relations: ['items'],
            })
          : Promise.resolve([]),
        typeof retItemRepo?.find === 'function'
          ? retItemRepo.find({
              where: { child_po_id: In(involvedPoIds) },
              relations: ['purchase_return'],
            })
          : Promise.resolve([]),
      ]);
      const priorMap = new Map<number, PurchaseReturn>();
      for (const r of directPrior) priorMap.set(r.id, r);
      const extraIds = Array.from(
        new Set(
          childPriorItems
            .map((ci) => ci.purchase_return)
            .filter(
              (pr): pr is PurchaseReturn =>
                Boolean(pr) &&
                pr.return_type === 'VENDOR_RETURN' &&
                pr.status === 'COMPLETED' &&
                !priorMap.has(pr.id),
            )
            .map((pr) => pr.id),
        ),
      );
      if (extraIds.length > 0 && typeof retRepo?.find === 'function') {
        const extra = await retRepo.find({
          where: {
            id: In(extraIds),
            return_type: 'VENDOR_RETURN',
            status: 'COMPLETED',
          },
          relations: ['items'],
        });
        for (const r of extra) priorMap.set(r.id, r);
      }
      priorCompletedReturns = Array.from(priorMap.values());
    }

    const childByPoItemId = new Map<number, number>();
    for (const targetPo of poById.values()) {
      if (targetPo.parent_po_id) {
        for (const poItem of targetPo.items || []) {
          childByPoItemId.set(poItem.id, targetPo.id);
        }
      }
    }

    const receivedQtyByPo = new Map<number, number>();
    const receiptCountByPo = new Map<number, Set<number>>();
    for (const receipt of completedReceipts) {
      if (receipt.status !== GoodsReceiptStatus.COMPLETED) continue;
      const receiptPo = poById.get(receipt.po_id);
      const isPooledReceipt =
        receiptPo?.type === POType.POOLED || parentReceiptPoIds.includes(receipt.po_id);
      for (const ri of receipt.items || []) {
        const targetPid =
          isPooledReceipt && ri.po_item_id
            ? (childByPoItemId.get(ri.po_item_id) ?? receipt.po_id)
            : receipt.po_id;
        receiptCountByPo.set(targetPid, (receiptCountByPo.get(targetPid) ?? new Set<number>()).add(receipt.id));
        receivedQtyByPo.set(
          targetPid,
          round3((receivedQtyByPo.get(targetPid) || 0) + Number(ri.quantity || 0)),
        );
      }
    }

    const priorQtyByPo = new Map<number, number>();
    const priorGoodsByPo = new Map<number, number>();
    for (const prevRet of priorCompletedReturns) {
      if (prevRet.return_type !== 'VENDOR_RETURN' || prevRet.status !== 'COMPLETED') continue;
      if (excludeReturnId && prevRet.id === excludeReturnId) continue;
      const mappedItems = (prevRet.items || []).map((item) => {
        const childId = item.po_item_id ? childByPoItemId.get(item.po_item_id) : undefined;
        return (!item.child_po_id || item.child_po_id === prevRet.po_id) &&
          childId &&
          poById.get(childId)?.parent_po_id === prevRet.po_id
          ? { ...item, child_po_id: childId }
          : item;
      });
      for (const item of mappedItems) {
        const targetPid = Number(item.child_po_id || prevRet.po_id || 0);
        if (targetPid > 0) {
          priorQtyByPo.set(
            targetPid,
            round3((priorQtyByPo.get(targetPid) || 0) + Number(item.quantity || 0)),
          );
        }
      }
      for (const [pid, goodsVal] of this.getSettledReturnBreakdownByPo({
        ...prevRet,
        items: mappedItems,
      }).goodsByPo) {
        priorGoodsByPo.set(pid, round2((priorGoodsByPo.get(pid) || 0) + goodsVal));
      }
    }

    const thisQtyByPo = new Map<number, number>();
    for (const item of items) {
      const targetPid = Number(item.child_po_id || po.id || 0);
      if (targetPid > 0) {
        thisQtyByPo.set(
          targetPid,
          round3((thisQtyByPo.get(targetPid) || 0) + Number(item.quantity || 0)),
        );
      }
    }

    const { received: receivedPayableByPo } = this.getPurchaseAmounts(
      completedReceipts,
      [],
      Array.from(poById.values()),
      true,
    );

    const targets = new Map<number, { goods: number; tolerance: number }>();
    for (const pid of involvedPoIds) {
      const receivedQty = receivedQtyByPo.get(pid) || 0;
      const priorQty = priorQtyByPo.get(pid) || 0;
      const thisQty = thisQtyByPo.get(pid) || 0;
      if (receivedQty <= EPSILON || priorQty + thisQty < receivedQty - EPSILON) {
        continue;
      }

      const receivedPayable = receivedPayableByPo.get(pid);
      if (receivedPayable == null || !Number.isFinite(receivedPayable)) {
        continue;
      }

      const targetPo = poById.get(pid);
      const committedTotal =
        targetPo?.total_amount != null && Number.isFinite(Number(targetPo.total_amount))
          ? round2(Number(targetPo.total_amount))
          : 0;
      const poGoodsCap =
        committedTotal > 0
          ? Math.min(committedTotal, round2(receivedPayable))
          : round2(receivedPayable);
      const priorGoods = priorGoodsByPo.get(pid) || 0;
      const remainingGoods = round2(Math.max(0, poGoodsCap - priorGoods));

      targets.set(pid, { goods: remainingGoods, tolerance: 1 + (receiptCountByPo.get(pid)?.size || 0) });
    }
    return this.settleGoodsRounding(valuation, targets);
  }

  /**
   * Đưa tiền hàng (+ VAT) từng PO về đúng số đích, chỉ khi lệch trong mức làm tròn cho phép. Lệch lớn hơn
   * có lý do khác (nhập bù sau khi trả, phí hoặc chiết khấu của PO) nên giữ giá trị của chính hàng trả.
   */
  private settleGoodsRounding(
    valuation: ReturnType<PurchaseReturnsService['computeGoodsValuationWithVat']>,
    targets: Map<number, { goods: number; tolerance: number }>,
  ) {
    for (const [pid, { goods, tolerance }] of targets) {
      const entry = valuation.by_po.get(pid);
      if (!entry) continue;
      const diff = round2(goods - entry.total_with_vat);
      if (Math.abs(diff) <= EPSILON || Math.abs(diff) > tolerance) continue;
      // Có thuế thì bù vào tiền thuế, giữ nguyên thuế suất; không thuế thì bù vào tiền hàng.
      if (entry.vat_amount > 0 && entry.vat_amount + diff >= 0) {
        entry.vat_amount = round2(entry.vat_amount + diff);
        valuation.vat_amount = round2(valuation.vat_amount + diff);
      } else {
        entry.pre_vat = round2(entry.pre_vat + diff);
        valuation.pre_vat_goods_amount = round2(valuation.pre_vat_goods_amount + diff);
      }
      entry.total_with_vat = goods;
      valuation.total_goods_amount = round2(valuation.total_goods_amount + diff);
    }
    return valuation;
  }

  private async loadPoTransactions(
    poIds: number[],
    poCodes: string[],
    manager?: EntityManager,
  ): Promise<any[]> {
    if (!this.financeService) return [];
    if (typeof this.financeService.getTransactionsForPoReferences === 'function') {
      return this.financeService.getTransactionsForPoReferences(
        poIds,
        poCodes,
        manager,
      );
    }
    if (typeof this.financeService.getTransactionsByRefCodes === 'function') {
      return this.financeService.getTransactionsByRefCodes(poCodes, manager);
    }
    return [];
  }

  private extractTxPoAllocationAmount(
    tx: any,
    poId: number,
    poCode: string,
  ): { matched: boolean; amount: number; overpaidOffset: number } {
    if (Array.isArray(tx?.allocations) && tx.allocations.length > 0) {
      const match = tx.allocations.find(
        (a: any) =>
          (a?.po_id && Number(a.po_id) === poId) ||
          (a?.poCode && String(a.poCode).trim() === poCode),
      );
      if (match) {
        return {
          matched: true,
          amount: round2(Number(match.amount || 0)),
          overpaidOffset: round2(Number(match.overpaidOffset || 0)),
        };
      }
    }
    if (tx?.reference_code && String(tx.reference_code).trim() === poCode) {
      return {
        matched: true,
        amount: round2(Number(tx.amount || 0)),
        overpaidOffset: 0,
      };
    }
    return { matched: false, amount: 0, overpaidOffset: 0 };
  }

  private async computeSettlementPlan(
    ret: PurchaseReturn,
    shippingFeeRefund: number,
    manager?: EntityManager,
  ) {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(
      PurchaseReturnItem,
      this.returnItemRepo,
      manager,
    );
    const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);
    const supplierRepo = this.getRepo(Supplier, this.supplierRepo, manager);

    const items =
      ret.items && ret.items.length > 0
        ? ret.items
        : await retItemRepo.find({ where: { return_id: ret.id } });
    const supplier = await supplierRepo.findOne({
      where: { id: ret.supplier_id },
    });

    if (ret.return_type === 'OUTSOURCING_MATERIAL_RETURN') {
      const gi = ret.goods_issue_id
        ? await issueRepo.findOne({ where: { id: ret.goods_issue_id } })
        : null;
      const transactions = gi?.code && this.financeService?.getTransactionsByRefCodes
        ? await this.financeService.getTransactionsByRefCodes([gi.code], manager)
        : [];
      const source = transactions.filter(tx =>
        tx.reference_type === 'GOODS_ISSUE_NPL' && tx.status === 'COMPLETED' && tx.type === 'EXPENSE',
      );
      const nplCostAllocations: Array<{ refCode: string; amount: number }> = [];
      let totalGoods = 0;
      if (source.length > 1) {
        throw new BadRequestException('Multiple source cost entries for this goods issue require reconciliation');
      }
      if (source.length === 1 && gi) {
        const transaction = source[0];
        const allocations = Array.isArray(transaction.allocations) ? transaction.allocations : [];
        let costs = allocations.find(allocation => Array.isArray(allocation?.issueCosts))?.issueCosts;
        if (!costs) {
          const issueItems = await this.getRepo(GoodsIssueItem, this.issueItemRepo, manager).find({
            where: { issue_id: gi.id },
          });
          if (issueItems.length === 1) {
            const item = issueItems[0];
            costs = [{ issueItemId: item.id, quantity: item.quantity, amount: transaction.amount }];
          }
        }
        for (const item of items) {
          const cost = costs?.find(entry => entry.issueItemId === item.goods_issue_item_id);
          if (!cost || Number(cost.quantity) <= 0) {
            throw new BadRequestException('Source cost is missing for the returned goods issue line');
          }
          totalGoods += Number(cost.amount) * Number(item.quantity) / Number(cost.quantity);
        }
        const priorReturns = await retRepo.find({ where: { goods_issue_id: gi.id, status: 'COMPLETED' } });
        const previouslyReversed = priorReturns
          .filter(prior => prior.id !== ret.id && prior.finance_transaction_id)
          .reduce((sum, prior) => sum + Number(prior.total_goods_amount || 0), 0);
        const remainingSourceCost = Math.max(0, round2(Number(transaction.amount) - previouslyReversed));
        totalGoods = round2(Math.min(totalGoods, remainingSourceCost));
        const weights = allocations.filter(allocation => allocation?.refCode && Number(allocation.amount) > 0);
        const totalWeight = weights.reduce((sum, allocation) => sum + Number(allocation.amount), 0);
        let remaining = totalGoods;
        for (const [index, allocation] of weights.entries()) {
          const amount = index === weights.length - 1
            ? remaining
            : Math.min(remaining, round2(totalGoods * Number(allocation.amount) / totalWeight));
          nplCostAllocations.push({ refCode: allocation.refCode, amount });
          remaining = round2(remaining - amount);
        }
      }
      const totalAmount = round2(totalGoods + round2(shippingFeeRefund));

      return {
        return_id: ret.id,
        return_code: ret.code,
        return_type: ret.return_type,
        status: ret.status,
        po_id: ret.po_id,
        po_code: null as string | null,
        is_pooled: false,
        goods_issue_id: ret.goods_issue_id,
        goods_issue_code: gi?.code || null,
        pfo_id: ret.pfo_id,
        supplier_id: ret.supplier_id,
        supplier_name: supplier?.name || null,
        supplier_debt: Number(supplier?.debt || 0),
        pre_vat_goods_amount: totalGoods,
        vat_amount: 0,
        total_goods_amount: totalGoods,
        shipping_fee_refund: round2(shippingFeeRefund),
        total_amount: totalAmount,
        total_overpaid_amount: 0,
        total_unpaid_offset_amount: 0,
        eligible_methods: ['NPL_RETURN_ONLY'] as PurchaseReturnSettlementMethod[],
        po_breakdown: [] as any[],
        vat_basis: null,
        npl_cost_allocations: nplCostAllocations.filter((a) => a.amount > EPSILON),
      };
    }

    if (!ret.po_id) {
      throw new BadRequestException(
        'Phiếu trả hàng NCC thiếu liên kết PO để tất toán',
      );
    }

    const po = await poRepo.findOne({
      where: { id: ret.po_id },
      relations: ['items', 'child_pos', 'child_pos.items'],
    });
    if (!po) {
      throw new NotFoundException(`Không tìm thấy PO #${ret.po_id}`);
    }

    const isPooled = po.type === POType.POOLED;
    const poById = new Map<number, PurchaseOrder>();
    poById.set(po.id, po);
    for (const c of po.child_pos || []) {
      poById.set(c.id, c);
    }

    const itemChildIds = Array.from(
      new Set(
        items
          .map((it) => Number(it.child_po_id || po.id))
          .filter((id) => id > 0),
      ),
    );
    for (const pid of itemChildIds) {
      if (!poById.has(pid)) {
        const loaded = await poRepo.findOne({ where: { id: pid }, relations: ['items'] });
        if (loaded) poById.set(loaded.id, loaded);
      }
    }

    const vatBasis = parseStoredPurchaseVatBasis(ret.vat_basis)
      ?? this.inferReturnVatBasis(items, po.id, ret.total_goods_amount)
      ?? pickPurchaseVatBasis(items.map((item) => poById.get(item.child_po_id || po.id)?.vat_basis), 'POST_VAT');
    const rawValuation = this.computeGoodsValuationWithVat(items, po.id, vatBasis);
    const involvedPoIds = Array.from(rawValuation.by_po.keys()).sort((a, b) => a - b);
    const parentReceiptPoIds = [...new Set(involvedPoIds.map(id => poById.get(id)?.parent_po_id).filter(Boolean))];
    const receiptScopePoIds = Array.from(
      new Set([po.id, ...involvedPoIds, ...parentReceiptPoIds]),
    );

    const allScopePoIds = Array.from(
      new Set([po.id, ...(po.child_pos || []).map((c) => c.id), ...involvedPoIds]),
    );
    const allScopePoCodes = Array.from(
      new Set(
        allScopePoIds
          .map((pid) => poById.get(pid)?.po_code)
          .filter((c): c is string => Boolean(c)),
      ),
    );

    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const [directPriorReturns, childPriorItems, completedReceipts] = await Promise.all([
      retRepo.find({
        where: {
          po_id: In([...new Set([...allScopePoIds, ...parentReceiptPoIds])]),
          return_type: 'VENDOR_RETURN',
          status: 'COMPLETED',
        },
        relations: ['items'],
      }),
      retItemRepo.find({
        where: { child_po_id: In(allScopePoIds) },
        relations: ['purchase_return'],
      }),
      typeof receiptRepo?.find === 'function'
        ? receiptRepo.find({
            where: { po_id: In(receiptScopePoIds), status: GoodsReceiptStatus.COMPLETED },
            relations: ['items', 'purchase_order'],
          })
        : Promise.resolve([]),
    ]);

    const priorReturnMap = new Map<number, PurchaseReturn>();
    for (const r of directPriorReturns) {
      priorReturnMap.set(r.id, r);
    }
    const extraPriorReturnIds = Array.from(
      new Set(
        childPriorItems
          .map((ci) => ci.purchase_return)
          .filter(
            (pr): pr is PurchaseReturn =>
              Boolean(pr) &&
              pr.return_type === 'VENDOR_RETURN' &&
              pr.status === 'COMPLETED' &&
              !priorReturnMap.has(pr.id),
          )
          .map((pr) => pr.id),
      ),
    );
    if (extraPriorReturnIds.length > 0) {
      const extraPriorReturns = await retRepo.find({
        where: {
          id: In(extraPriorReturnIds),
          return_type: 'VENDOR_RETURN',
          status: 'COMPLETED',
        },
        relations: ['items'],
      });
      for (const r of extraPriorReturns) {
        priorReturnMap.set(r.id, r);
      }
    }
    const priorReturns = Array.from(priorReturnMap.values());

    // Phiếu đã hoàn tất: dùng số đã chốt trên phiếu, không tính lại theo quy tắc mới.
    const valuation = ret.status === 'COMPLETED'
      ? this.settleGoodsRounding(rawValuation, new Map(
          Array.from(this.getSettledReturnBreakdownByPo({ ...ret, items }).goodsByPo, ([pid, goods]) =>
            [pid, { goods, tolerance: 1 + completedReceipts.length }]),
        ))
      : await this.reconcileFinalReturnValuationByPo({
          valuation: rawValuation,
          items,
          po,
          poById,
          vatBasis,
          excludeReturnId: ret.id,
          manager,
          completedReceipts,
          priorCompletedReturns: priorReturns,
        });
    const totalGoodsAmount = valuation.total_goods_amount;
    const totalAmount = round2(totalGoodsAmount + round2(shippingFeeRefund));
    const shippingWeights = involvedPoIds.map((pid) => ({
      key: pid,
      weight: valuation.by_po.get(pid)?.pre_vat || 0,
    }));
    const shippingByPo = this.distributeAmountProportionally(
      shippingFeeRefund,
      shippingWeights,
    );
    const parentReceipts = completedReceipts.filter((r) =>
      parentReceiptPoIds.includes(r.po_id),
    );

    const pendingRefundByReturnId = new Map<number, number>();

    const txs = await this.loadPoTransactions(
      allScopePoIds,
      allScopePoCodes,
      manager,
    );
    const pendingRefundByPo = new Map<number, number>();
    for (const tx of txs) {
      if (
        tx.type === 'INCOME' &&
        tx.status === 'DRAFT' &&
        tx.reference_type === 'PURCHASE_RETURN_REFUND'
      ) {
        if (Array.isArray(tx.allocations)) {
          for (const a of tx.allocations) {
            const allocPoId = Number(a?.po_id || 0);
            const amt = round2(Number(a?.amount || 0));
            if (allocPoId > 0 && amt > 0) {
              pendingRefundByPo.set(
                allocPoId,
                round2((pendingRefundByPo.get(allocPoId) || 0) + amt),
              );
            }
            if (a?.returnId && amt > 0) {
              pendingRefundByReturnId.set(
                Number(a.returnId),
                round2((pendingRefundByReturnId.get(Number(a.returnId)) || 0) + amt),
              );
            }
          }
        }
      }
    }

    const { returned: priorReturnedByPo } = this.getPurchaseAmounts(
      parentReceipts, priorReturns.filter(prev => prev.id !== ret.id), [...poById.values()], true,
    );

    const childrenList = po.child_pos || [];
    const sumChildrenPaid = childrenList.reduce(
      (s, c) => s + Number(c.paid_amount || 0),
      0,
    );
    const sumChildrenTotal = childrenList.reduce(
      (s, c) => s + Number(c.total_amount || 0),
      0,
    );

    const poBreakdown: Array<{
      po_id: number;
      po_code: string;
      po_total_amount: number;
      po_paid_amount: number;
      pending_draft_refund_amount: number;
      prior_returned_amount: number;
      pre_vat_goods_amount: number;
      vat_rate: number;
      vat_amount: number;
      goods_amount_with_vat: number;
      shipping_fee_refund: number;
      return_amount: number;
      net_po_total_after_return: number;
      overpaid_amount: number;
      unpaid_offset_amount: number;
      remaining_payable_after_return: number;
    }> = [];

    let totalOverpaid = 0;
    let totalUnpaidOffset = 0;

    for (const pid of involvedPoIds) {
      const targetPo = poById.get(pid)!;
      const v = valuation.by_po.get(pid)!;
      const shipShare = shippingByPo.get(pid) || 0;
      const returnAmount = round2(v.total_with_vat + shipShare);
      const priorReturned = priorReturnedByPo.get(pid) || 0;
      const committed = Number(targetPo.total_amount || 0);
      const poTotal = round2(committed);

      let effectivePaid = round2(Number(targetPo.paid_amount || 0));
      if (
        isPooled &&
        pid !== po.id &&
        effectivePaid <= EPSILON &&
        sumChildrenPaid <= EPSILON &&
        Number(po.paid_amount || 0) > EPSILON
      ) {
        effectivePaid =
          sumChildrenTotal > EPSILON
              ? round2((Number(po.paid_amount) * committed) / sumChildrenTotal)
            : round2(Number(po.paid_amount) / Math.max(1, childrenList.length));
      }

      const pendingDraftRefund = pendingRefundByPo.get(pid) || 0;
      const effectiveAvailablePaid = Math.max(
        0,
        round2(effectivePaid - pendingDraftRefund),
      );
      const netPoTotalAfter = Math.max(
        0,
        round2(poTotal - priorReturned - returnAmount),
      );
      const overpaid = Math.min(
        returnAmount,
        Math.max(0, round2(effectiveAvailablePaid - netPoTotalAfter)),
      );
      const unpaidOffset = round2(Math.max(0, returnAmount - overpaid));
      const remainingPayable = Math.max(
        0,
        round2(netPoTotalAfter - (effectiveAvailablePaid - overpaid)),
      );

      totalOverpaid = round2(totalOverpaid + overpaid);
      totalUnpaidOffset = round2(totalUnpaidOffset + unpaidOffset);

      poBreakdown.push({
        po_id: targetPo.id,
        po_code: targetPo.po_code,
        po_total_amount: poTotal,
        po_paid_amount: effectivePaid,
        pending_draft_refund_amount: pendingDraftRefund,
        prior_returned_amount: priorReturned,
        pre_vat_goods_amount: v.pre_vat,
        vat_rate: v.vat_rate,
        vat_amount: v.vat_amount,
        goods_amount_with_vat: v.total_with_vat,
        shipping_fee_refund: shipShare,
        return_amount: returnAmount,
        net_po_total_after_return: netPoTotalAfter,
        overpaid_amount: overpaid,
        unpaid_offset_amount: unpaidOffset,
        remaining_payable_after_return: remainingPayable,
      });
    }

    const eligibleMethods: PurchaseReturnSettlementMethod[] =
      totalOverpaid > EPSILON ? ['DEBT_OFFSET', 'CASH_REFUND'] : ['DEBT_OFFSET'];

    return {
      return_id: ret.id,
      return_code: ret.code,
      return_type: ret.return_type,
      status: ret.status,
      po_id: po.id,
      po_code: po.po_code,
      is_pooled: isPooled,
      goods_issue_id: null as number | null,
      goods_issue_code: null as string | null,
      pfo_id: ret.pfo_id,
      supplier_id: ret.supplier_id,
      supplier_name: supplier?.name || null,
      supplier_debt: Number(supplier?.debt || 0),
      vat_basis: vatBasis,
      pre_vat_goods_amount: valuation.pre_vat_goods_amount,
      vat_amount: valuation.vat_amount,
      total_goods_amount: totalGoodsAmount,
      shipping_fee_refund: round2(shippingFeeRefund),
      total_amount: totalAmount,
      total_overpaid_amount: totalOverpaid,
      total_unpaid_offset_amount: totalUnpaidOffset,
      eligible_methods: eligibleMethods,
      po_breakdown: poBreakdown,
      npl_cost_allocations: [] as Array<{ refCode: string; amount: number }>,
    };
  }

  async getSettlementSummary(id: number) {
    const ret = await this.getDetail(id);
    const reconciliationItems = ret.return_type === 'VENDOR_RETURN' && ret.status !== 'COMPLETED'
        ? (ret.items || []).filter(item => item.source_vat_rate == null)
          .map(item => ({ id: item.id, name: item.product?.name || item.material?.name,
            quantity: Number(item.quantity), po_id: item.child_po_id || ret.po_id }))
        : [];
    const pendingIds = new Set(reconciliationItems.map(item => item.id));
    const plan = await this.computeSettlementPlan({
      ...ret,
      items: (ret.items || []).map(item => pendingIds.has(item.id) ? { ...item, subtotal: 0, unit_price: 0 } : item),
    }, Number(ret.shipping_fee_refund || 0));
    return { ...plan, reconciliation_items: reconciliationItems };
  }

  /**
   * Khoá kỳ kế toán trước NCC và PO, cùng thứ tự với luồng chi tiền NCC.
   * Kỳ đã khoá chỉ báo lỗi khi thực sự phải ghi sổ, nên giữ lỗi lại tới lúc tạo giao dịch.
   */
  private async prepareSettlementPeriod(txDate: string, manager: EntityManager) {
    if (!this.financeService?.assertPeriodOpenForDate) return () => undefined;
    try {
      const date = await this.financeService.assertPeriodOpenForDate(txDate, manager, { contextLabel: 'tạo giao dịch' });
      return () => ({ date, adjustedFromDate: null, adjustedFromPeriod: null });
    } catch (error) {
      if (!(error instanceof BadRequestException)) throw error;
      return (): never => { throw error; };
    }
  }

  async settleReturn(
    id: number,
    dto: SettlePurchaseReturnDto = {},
    user?: any,
  ) {
    const actorName = this.extractActorName(user);
    const rawRequestKey = dto?.request_key ?? dto?.client_request_id;
    const settleRequestKey =
      typeof rawRequestKey === 'string' && rawRequestKey.trim()
        ? rawRequestKey.trim()
        : null;
    if (settleRequestKey && settleRequestKey.length > 160) {
      throw new BadRequestException('request_key không được vượt quá 160 ký tự');
    }
    const settleFingerprint = settleRequestKey ? settleRequestFingerprint(dto) : null;
    const assertSameSettlePayload = (stored?: string | null) => {
      if (stored && settleFingerprint && stored !== settleFingerprint) {
        throw new ConflictException(
          'request_key đã được dùng để tất toán phiếu này với nội dung khác. Vui lòng tải lại phiếu trước khi gửi lại.',
        );
      }
    };
    const txDate = toPurchaseReturnTxDate(dto?.date);

    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );
      const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
      const supplierRepo = this.getRepo(Supplier, this.supplierRepo, manager);

      if (settleRequestKey) {
        await acquireClientRequestLock(
          manager,
          PURCHASE_RETURN_SETTLE_LOCK_NAMESPACE,
          settleRequestKey,
          manager.connection?.options?.type,
        );
      }

      const snapshot = await retRepo.findOne({
        where: { id },
        relations: ['items'],
      });
      if (!snapshot) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }

      if (settleRequestKey && typeof retRepo.count === 'function') {
        const usedByOther = await retRepo.count({
          where: { settle_request_key: settleRequestKey, id: Not(id) },
        });
        if (usedByOther > 0) {
          throw new ConflictException(
            'request_key đã được sử dụng cho phiếu trả hàng khác',
          );
        }
      }

      if (
        snapshot.status === 'COMPLETED' &&
        settleRequestKey &&
        snapshot.settle_request_key === settleRequestKey
      ) {
        assertSameSettlePayload(snapshot.settle_request_fingerprint);
        return;
      }

      const postingPeriod = await this.prepareSettlementPeriod(txDate, manager);
      const settleChildPoIds = (snapshot.items || [])
        .map((i) => i.child_po_id)
        .filter((cid): cid is number => Boolean(cid));
      const supplier = await this.lockSupplierThenPurchaseOrders(
        {
          supplierId: snapshot.supplier_id,
          poIds: [snapshot.po_id, ...settleChildPoIds],
          includeSupplierOrders:
            (dto?.settlement_method || snapshot.settlement_method) === 'DEBT_OFFSET',
        },
        manager,
      );
      await this.lockSourceParents(
        {
          supplierId: snapshot.supplier_id,
          poId: snapshot.po_id,
          childPoIds: settleChildPoIds,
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
        ret.status === 'COMPLETED' &&
        settleRequestKey &&
        ret.settle_request_key === settleRequestKey
      ) {
        assertSameSettlePayload(ret.settle_request_fingerprint);
        return;
      }
      if (ret.supplier_id !== snapshot.supplier_id) {
        throw new BadRequestException('Nhà cung cấp của phiếu trả hàng vừa thay đổi. Vui lòng thử lại.');
      }
      if (ret.status === 'COMPLETED') {
        throw new BadRequestException('Phiếu trả hàng đã được tất toán (COMPLETED)');
      }
      if (ret.status !== 'STOCK_CONFIRMED') {
        throw new BadRequestException(
          `Chỉ Kế toán chốt được phiếu ở trạng thái STOCK_CONFIRMED (hiện tại: ${ret.status})`,
        );
      }

      const items = await retItemRepo.find({ where: { return_id: ret.id } });
      ret.items = items;
      if (ret.return_type === 'VENDOR_RETURN') {
        if (dto.document_prices !== undefined && !Array.isArray(dto.document_prices)) {
          throw new BadRequestException('Invalid document prices');
        }
        const missing = items.filter(item => item.source_vat_rate == null);
        const prices = dto.document_prices || [];
        if (prices.length !== missing.length) {
          throw new BadRequestException('Cần đối soát đơn giá và VAT theo chứng từ trước khi chốt');
        }
        for (const item of missing) {
          const price = prices.find(entry => entry?.item_id === item.id);
          if (!price || !Number.isFinite(price.unit_price) || price.unit_price < 0 ||
            !Number.isFinite(price.vat_rate) || price.vat_rate < 0 || price.vat_rate > 100 ||
            typeof price.document !== 'string' || !price.document.trim() || price.document.length > 250) {
            throw new BadRequestException('Giá hoặc chứng từ đối soát không hợp lệ cho dòng #' + item.id);
          }
          item.unit_price = round2(price.unit_price);
          item.source_vat_rate = price.vat_rate;
          item.subtotal = round2(Number(item.quantity) * item.unit_price);
          item.valuation_document = price.document.trim();
        }
        if (missing.length) await retItemRepo.save(missing);
      }

      if (dto?.shipping_fee_refund !== undefined && dto?.shipping_fee_refund !== null) {
        const fee = Number(dto.shipping_fee_refund);
        if (!Number.isFinite(fee) || fee < 0) {
          throw new BadRequestException(
            'Phí vận chuyển hoàn lại (shipping_fee_refund) phải >= 0',
          );
        }
        ret.shipping_fee_refund = round2(fee);
      }
      if (dto?.supplier_vat_adjust_code !== undefined) {
        ret.supplier_vat_adjust_code = dto.supplier_vat_adjust_code;
      }

      const plan = await this.computeSettlementPlan(
        ret,
        Number(ret.shipping_fee_refund || 0),
        manager,
      );

      const method = dto?.settlement_method || ret.settlement_method;
      ret.vat_basis = plan.vat_basis ?? ret.vat_basis;
      ret.total_goods_amount = plan.total_goods_amount;
      ret.total_amount = plan.total_amount;

      if (ret.return_type === 'OUTSOURCING_MATERIAL_RETURN') {
        if (method !== 'NPL_RETURN_ONLY') {
          throw new BadRequestException(
            'Phiếu nhập hoàn NPL gia công chỉ hỗ trợ phương thức NPL_RETURN_ONLY',
          );
        }
        ret.settlement_method = 'NPL_RETURN_ONLY';
        ret.refund_amount = 0;
        ret.debt_reduced_amount = 0;

        if (
          plan.npl_cost_allocations.length > 0 &&
          plan.total_goods_amount > EPSILON &&
          this.financeService
        ) {
          const nplTx = await this.financeService.createTransaction(
            {
              date: txDate,
              _resolvedPeriod: postingPeriod(),
              type: 'INCOME',
              status: 'COMPLETED',
              amount: plan.total_goods_amount,
              supplier_id: ret.supplier_id,
              partner_name: supplier?.name || 'Kho Nội Bộ',
              reference_code: ret.code,
              reference_type: 'GOODS_RETURN_NPL',
              description: `[HOÀN CHI PHÍ NPL GIA CÔNG] Phiếu ${ret.code}${plan.goods_issue_code ? ` (PXK ${plan.goods_issue_code})` : ''}${dto?.note ? ` | ${dto.note}` : ''}`,
              allocations: plan.npl_cost_allocations.map((a, idx) => ({
                refCode: a.refCode,
                amount: a.amount,
                returnId: ret.id,
                returnCode: ret.code,
                goodsIssueCode: plan.goods_issue_code,
                nonCash: true,
                ...(idx === 0 && settleRequestKey
                  ? { settleRequestKey }
                  : {}),
              })),
              is_accounting: false,
            },
            manager,
          );
          ret.finance_transaction_id = (nplTx as any)?.id ?? null;
        }
      } else {
        if (!['DEBT_OFFSET', 'CASH_REFUND'].includes(method)) {
          throw new BadRequestException(
            `Phương thức tất toán không hợp lệ: ${method}. Chỉ hỗ trợ DEBT_OFFSET hoặc CASH_REFUND`,
          );
        }
        ret.settlement_method = method;

        if (method === 'DEBT_OFFSET') {
          ret.refund_amount = 0;
          const offsetAmount = round2(
            plan.total_goods_amount + plan.shipping_fee_refund,
          );
          ret.debt_reduced_amount = 0;

          const debtAllocationInputs =
            supplier && offsetAmount > EPSILON && Number(supplier.debt || 0) > EPSILON
            ? await this.loadDebtAllocationInputs(ret, plan, manager)
            : null;

          let supplierCredit = 0;
          if (supplier && offsetAmount > EPSILON) {
            const debt = Math.max(0, Number(supplier.debt || 0));
            const debtReduction = Math.min(debt, offsetAmount);
            ret.debt_reduced_amount = debtReduction;
            supplierCredit = round2(offsetAmount - debtReduction);
            supplier.debt = round2(debt - debtReduction);
            supplier.credit_balance = round2(Number(supplier.credit_balance || 0) + supplierCredit);
            await supplierRepo.save(supplier);
          }

          // Đồng bộ PO.paid_amount khi PO đã thanh toán vượt giá trị còn lại (chuyển phần dư sang cấn trừ NCC)
          const paidReducedByPo = await this.applyOverpaidPoPaidReductions(plan, manager);

          if (debtAllocationInputs) {
            await this.persistDebtAllocations(
              ret,
              plan.po_breakdown,
              Number(ret.debt_reduced_amount || 0),
              debtAllocationInputs,
              paidReducedByPo,
              manager,
            );
          }

          if (this.financeService && offsetAmount > EPSILON) {
            const offsetTx = await this.financeService.createTransaction(
              {
                date: txDate,
                _resolvedPeriod: postingPeriod(),
                type: 'INCOME',
                status: 'COMPLETED',
                amount: offsetAmount,
                supplier_id: ret.supplier_id,
                partner_name: supplier?.name || null,
                reference_code: plan.po_code,
                reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
                description: `[CẤN TRỪ CÔNG NỢ TRẢ NCC] Phiếu ${ret.code} (${plan.po_code})${dto?.note ? ` | ${dto.note}` : ''}`,
                vat_invoice_code: ret.supplier_vat_adjust_code || undefined,
                allocations: plan.po_breakdown.map((b, idx) => ({
                  po_id: b.po_id,
                  poCode: b.po_code,
                  returnId: ret.id,
                  returnCode: ret.code,
                  amount: b.return_amount,
                  overpaidOffset: b.overpaid_amount,
                  nonCash: true,
                  ...(idx === 0 && supplierCredit > EPSILON ? { supplierCredit } : {}),
                  ...(idx === 0 && settleRequestKey
                    ? { settleRequestKey }
                    : {}),
                })),
                is_accounting: false,
              },
              manager,
            );
            ret.finance_transaction_id = (offsetTx as any)?.id ?? null;
          }
        } else {
          // CASH_REFUND: tạo phiếu thu DRAFT chờ NCC hoàn tiền
          if (plan.total_overpaid_amount <= EPSILON) {
            throw new BadRequestException(
              'PO chưa thanh toán vượt giá trị còn lại sau trả hàng — không phát sinh hoàn tiền mặt, vui lòng chọn Cấn trừ công nợ (DEBT_OFFSET)',
            );
          }
          if (!this.financeService) {
            throw new BadRequestException(
              'FinanceService chưa sẵn sàng để tạo phiếu thu hoàn tiền NCC',
            );
          }

          ret.refund_amount = plan.total_overpaid_amount;
          ret.debt_reduced_amount = plan.total_unpaid_offset_amount;

          if (supplier && ret.debt_reduced_amount > EPSILON) {
            supplier.debt = Math.max(
              0,
              round2(Number(supplier.debt || 0) - ret.debt_reduced_amount),
            );
            await supplierRepo.save(supplier);
          }

          const refundSlices = plan.po_breakdown.filter(
            (b) => b.overpaid_amount > EPSILON,
          );
          const refundTx = await this.financeService.createTransaction(
            {
              date: txDate,
              _resolvedPeriod: postingPeriod(),
              type: 'INCOME',
              status: 'DRAFT',
              amount: ret.refund_amount,
              supplier_id: ret.supplier_id,
              partner_name: supplier?.name || null,
              reference_code: plan.po_code,
              reference_type: 'PURCHASE_RETURN_REFUND',
              description: `[CHỜ NCC HOÀN TIỀN TRẢ HÀNG] Phiếu ${ret.code} (${plan.po_code})${dto?.payment_method ? ` [${dto.payment_method}]` : ''}${dto?.note ? ` | ${dto.note}` : ''}`,
              vat_invoice_code: ret.supplier_vat_adjust_code || undefined,
              allocations: refundSlices.map((b, idx) => ({
                po_id: b.po_id,
                poCode: b.po_code,
                returnId: ret.id,
                returnCode: ret.code,
                amount: b.overpaid_amount,
                ...(idx === 0 && settleRequestKey
                  ? { settleRequestKey }
                  : {}),
              })),
              is_accounting: false,
            },
            manager,
          );
          ret.finance_transaction_id = (refundTx as any)?.id ?? null;
        }
      }

      ret.status = 'COMPLETED';
      ret.completed_by = actorName;
      ret.completed_at = new Date();
      if (settleRequestKey) {
        ret.settle_request_key = settleRequestKey;
        ret.settle_request_fingerprint = settleFingerprint;
      }
      if (dto?.note !== undefined && dto?.note !== null) {
        ret.note = dto.note;
      }
      try {
        await retRepo.save(ret);
      } catch (err: any) {
        if (err?.code === '23505') {
          throw new ConflictException(
            'request_key đã được sử dụng cho phiếu trả hàng khác',
          );
        }
        throw err;
      }
    });

    return this.getDetail(id);
  }

  /**
   * 42-06: Chuyển phiếu thu hoàn tiền mặt còn DRAFT sang cấn trừ công nợ (DEBT_OFFSET).
   * Huỷ phiếu thu PURCHASE_RETURN_REFUND còn DRAFT qua repo trong purchase-returns (không nới assertTransactionWritable chung),
   * cập nhật công nợ / paid_amount PO / bút toán PURCHASE_RETURN_DEBT_OFFSET.
   */
  async convertRefundToDebtOffset(
    id: number,
    dto: ConvertPurchaseReturnToDebtOffsetDto = {},
    user?: any,
  ) {
    const txDate = toPurchaseReturnTxDate(dto?.date);

    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        PurchaseReturnItem,
        this.returnItemRepo,
        manager,
      );
      const supplierRepo = this.getRepo(Supplier, this.supplierRepo, manager);

      await acquireClientRequestLock(
        manager,
        INVENTORY_REVERSAL_LOCK_NAMESPACE,
        `PURCHASE_RETURN_CONVERT_DEBT:${id}`,
        manager?.connection?.options?.type,
      );

      const snapshot = await retRepo.findOne({
        where: { id },
        relations: ['items'],
      });
      if (!snapshot) {
        throw new NotFoundException(`Không tìm thấy phiếu trả hàng #${id}`);
      }
      if (snapshot.status === 'COMPLETED' && snapshot.settlement_method === 'DEBT_OFFSET') {
        return;
      }

      const postingPeriod = await this.prepareSettlementPeriod(txDate, manager);
      const childPoIds = (snapshot.items || [])
        .map((i) => i.child_po_id)
        .filter((cid): cid is number => Boolean(cid));
      const supplier = await this.lockSupplierThenPurchaseOrders(
        {
          supplierId: snapshot.supplier_id,
          poIds: [snapshot.po_id, ...childPoIds],
          includeSupplierOrders: true,
        },
        manager,
      );
      await this.lockSourceParents(
        {
          supplierId: snapshot.supplier_id,
          poId: snapshot.po_id,
          childPoIds,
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
      if (ret.status === 'COMPLETED' && ret.settlement_method === 'DEBT_OFFSET') {
        return;
      }
      if (ret.status !== 'COMPLETED') {
        throw new BadRequestException(
          `Chỉ chuyển sang DEBT_OFFSET được với phiếu đã tất toán hoàn tiền (trạng thái hiện tại: ${ret.status})`,
        );
      }
      if (ret.settlement_method !== 'CASH_REFUND') {
        throw new BadRequestException(
          `Chỉ hỗ trợ chuyển đổi từ phương thức CASH_REFUND sang DEBT_OFFSET (hiện tại: ${ret.settlement_method})`,
        );
      }

      const linkedTxCtx = await this.resolveLinkedFinanceTransaction(ret, manager);
      const linkedTx = linkedTxCtx?.linkedTx;
      if (!linkedTx || linkedTx.reference_type !== 'PURCHASE_RETURN_REFUND') {
        throw new BadRequestException(
          'Không tìm thấy phiếu thu hoàn tiền NCC liên kết để chuyển đổi',
        );
      }
      if (linkedTx.status === 'COMPLETED') {
        throw new BadRequestException(
          'Phiếu thu hoàn tiền NCC đã hoàn tất (COMPLETED), không thể chuyển sang cấn trừ công nợ',
        );
      }
      if (linkedTx.status !== 'DRAFT') {
        throw new BadRequestException(
          `Phiếu thu hoàn tiền NCC ở trạng thái ${linkedTx.status}, không thể chuyển sang cấn trừ công nợ`,
        );
      }

      const items = await retItemRepo.find({ where: { return_id: ret.id } });
      ret.items = items;

      if (dto?.supplier_vat_adjust_code !== undefined) {
        ret.supplier_vat_adjust_code = dto.supplier_vat_adjust_code;
      }

      linkedTx.status = 'CANCELLED';
      linkedTx.description = [
        linkedTx.description,
        `[CHUYỂN SANG CẤN TRỪ CÔNG NỢ] Phiếu ${ret.code}`,
      ]
        .filter(Boolean)
        .join(' | ');
      await linkedTxCtx!.txRepo.save(linkedTx);

      const plan = await this.computeSettlementPlan(
        ret,
        Number(ret.shipping_fee_refund || 0),
        manager,
      );

      const remainingRefund = round2(Number(ret.refund_amount || linkedTx.amount || 0));
      // Supplier debt/credit uses the stored refund while PO paid reductions use the recomputed plan:
      // both must describe the same amount, otherwise reject instead of silently picking one.
      const planOverpaid = round2(Number(plan.total_overpaid_amount || 0));
      if (Math.abs(remainingRefund - planOverpaid) > EPSILON) {
        throw new BadRequestException(
          `Số tiền hoàn của phiếu ${ret.code} (${remainingRefund.toLocaleString('vi-VN')}đ) không khớp số đã trả thừa tính lại từ đơn mua (${planOverpaid.toLocaleString('vi-VN')}đ). Vui lòng kiểm tra lại thanh toán đơn mua trước khi chuyển sang cấn trừ công nợ`,
        );
      }
      let extraDebtReduction = 0;
      let supplierCredit = 0;
      if (supplier && remainingRefund > EPSILON) {
        const currentDebt = Math.max(0, Number(supplier.debt || 0));
        extraDebtReduction = Math.min(currentDebt, remainingRefund);
        supplierCredit = round2(remainingRefund - extraDebtReduction);
        supplier.debt = round2(currentDebt - extraDebtReduction);
        supplier.credit_balance = round2(
          Number(supplier.credit_balance || 0) + supplierCredit,
        );
        await supplierRepo.save(supplier);
      }

      ret.debt_reduced_amount = round2(
        Number(ret.debt_reduced_amount || 0) + extraDebtReduction,
      );
      ret.refund_amount = 0;
      ret.settlement_method = 'DEBT_OFFSET';

      // Same order as settleReturn: read debt allocation inputs before PO paid_amount is reduced.
      const debtAllocationInputs =
        supplier && Number(ret.debt_reduced_amount || 0) > EPSILON
          ? await this.loadDebtAllocationInputs(ret, plan, manager)
          : null;

      const paidReducedByPo = await this.applyOverpaidPoPaidReductions(plan, manager);

      if (debtAllocationInputs) {
        await this.persistDebtAllocations(
          ret,
          plan.po_breakdown,
          Number(ret.debt_reduced_amount || 0),
          debtAllocationInputs,
          paidReducedByPo,
          manager,
        );
      }

      const offsetAmount = round2(
        plan.total_goods_amount + plan.shipping_fee_refund,
      );
      if (this.financeService && offsetAmount > EPSILON) {
        const offsetTx = await this.financeService.createTransaction(
          {
            date: txDate,
            _resolvedPeriod: postingPeriod(),
            type: 'INCOME',
            status: 'COMPLETED',
            amount: offsetAmount,
            supplier_id: ret.supplier_id,
            partner_name: supplier?.name || null,
            reference_code: plan.po_code,
            reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
            description: `[CẤN TRỪ CÔNG NỢ TRẢ NCC] Chuyển từ hoàn tiền nháp — Phiếu ${ret.code} (${plan.po_code})${dto?.note ? ` | ${dto.note}` : ''}`,
            vat_invoice_code: ret.supplier_vat_adjust_code || undefined,
            allocations: plan.po_breakdown.map((b, idx) => ({
              po_id: b.po_id,
              poCode: b.po_code,
              returnId: ret.id,
              returnCode: ret.code,
              amount: b.return_amount,
              overpaidOffset: b.overpaid_amount,
              nonCash: true,
              ...(idx === 0 && supplierCredit > EPSILON ? { supplierCredit } : {}),
            })),
            is_accounting: false,
          },
          manager,
        );
        ret.finance_transaction_id = (offsetTx as any)?.id ?? null;
      }

      if (dto?.note !== undefined && dto?.note !== null) {
        ret.note = dto.note;
      }
      await retRepo.save(ret);
    });

    return this.getDetail(id);
  }

  async hasOpenReturnsForPos(poIds: number[]): Promise<boolean> {
    const cleanIds = Array.from(
      new Set((poIds || []).filter((id) => Number.isInteger(id) && id > 0)),
    );
    if (cleanIds.length === 0) return false;

    const directOpen = await this.returnRepo.find({
      where: {
        po_id: In(cleanIds),
        status: In(['PENDING_STOCK', 'STOCK_CONFIRMED']),
      },
    });
    if (directOpen.length > 0) return true;

    const childOpenItems = await this.returnItemRepo.find({
      where: { child_po_id: In(cleanIds) },
      relations: ['purchase_return'],
    });
    return childOpenItems.some(
      (it) =>
        it.purchase_return &&
        ['PENDING_STOCK', 'STOCK_CONFIRMED'].includes(it.purchase_return.status),
    );
  }

  /**
   * Giá trị đã nhận / đã trả theo PO, dùng cơ sở VAT đã chốt trên chứng từ (#367):
   * phiếu nhập dùng payable_amount đã lưu, thiếu thì tính lại theo vat_basis của phiếu/PO;
   * phiếu trả dùng số đã chốt qua getSettledReturnAmountsByPo (gồm phí ship hoàn).
   */
  private getPurchaseAmounts(
    receipts: GoodsReceipt[],
    returns: PurchaseReturn[],
    orders: PurchaseOrder[],
    includePooledReceipts: boolean,
  ) {
    const poById = new Map(orders.map(order => [order.id, order]));
    const childByItem = new Map<number, PurchaseOrder>();
    if (includePooledReceipts) {
      for (const order of orders) {
        if (order.parent_po_id) {
          for (const item of order.items || []) childByItem.set(item.id, order);
        }
      }
    }
    const receivedQty = new Map<number, number>();
    const received = new Map<number, number>();
    const returned = new Map<number, number>();
    const pooledShipping = new Map<number, number>();
    const unlinkedReceiptPoIds = new Set<number>();
    const keepsPriceGapPoIds = new Set<number>();
    for (const receipt of receipts) {
      if (receipt.status !== GoodsReceiptStatus.COMPLETED) continue;
      const items = [...(receipt.items || [])].sort((a, b) => a.id - b.id);
      const po = poById.get(receipt.po_id);
      const isDirectReceipt = po && po.type !== POType.POOLED;
      const isPooledReceipt =
        po?.type === POType.POOLED ||
        receipt.purchase_order?.type === POType.POOLED ||
        items.some((item) => item.po_item_id && childByItem.get(item.po_item_id)?.parent_po_id === receipt.po_id);
      const weightsByItem = new Map<number, number>();
      const pooledGroupItems = new Map<string, {
        childPoId: number | null;
        isOwn: boolean;
        preVat: number;
        vatRate: number;
        vatBasis: PurchaseVatBasis;
      }>();
      let subtotal = 0;
      let snapshotVatRate = 0;
      for (const item of items) {
        if (item.po_item_id) {
          receivedQty.set(item.po_item_id, (receivedQty.get(item.po_item_id) ?? 0) + Number(item.quantity));
        } else {
          unlinkedReceiptPoIds.add(receipt.po_id);
        }
        const price = item.return_snapshot?.unit_price;
        if (!item.po_item_id && price == null) continue;
        const weight = price == null ? NaN : Number(item.quantity) * Number(price);
        subtotal += weight;
        const key = item.po_item_id ?? 0;
        weightsByItem.set(key, (weightsByItem.get(key) ?? 0) + weight);
        const childPo = item.po_item_id ? childByItem.get(item.po_item_id) : undefined;
        const itemVatRate = item.return_snapshot?.vat_rate != null
          ? Number(item.return_snapshot.vat_rate)
          : Number(childPo?.vat_rate ?? po?.vat_rate ?? 0);
        if (item.return_snapshot?.vat_rate != null) snapshotVatRate = itemVatRate;
        if (isPooledReceipt) {
          const isOwn = Boolean(childPo && childPo.parent_po_id === receipt.po_id);
          const groupVatBasis = pickPurchaseVatBasis(
            [childPo?.vat_basis, receipt.vat_basis, receipt.purchase_order?.vat_basis],
            'POST_VAT',
          );
          const groupKey = childPo
            ? `po:${childPo.id}:${itemVatRate}:${groupVatBasis}`
            : `item:${key}:${itemVatRate}:${groupVatBasis}`;
          const existing = pooledGroupItems.get(groupKey);
          if (existing) {
            existing.preVat += weight;
          } else {
            pooledGroupItems.set(groupKey, {
              childPoId: childPo?.id ?? null,
              isOwn,
              preVat: weight,
              vatRate: itemVatRate,
              vatBasis: groupVatBasis,
            });
          }
        }
      }
      const pooledGroupAmounts = new Map<string, {
        childPoId: number | null;
        isOwn: boolean;
        amount: number;
        rawAmount: number;
      }>();
      let pooledCalculatedTotal = 0;
      if (isPooledReceipt && Number.isFinite(subtotal)) {
        for (const [groupKey, group] of pooledGroupItems) {
          const calc = calculatePurchaseAmountByVatBasis({
            preVatGoodsAmount: group.preVat,
            vatRate: group.vatRate,
            vatBasis: group.vatBasis,
          });
          const rawVat = group.vatBasis === 'POST_VAT'
            ? (calc.preVatAmount * Math.max(0, group.vatRate)) / 100
            : 0;
          pooledGroupAmounts.set(groupKey, {
            childPoId: group.childPoId,
            isOwn: group.isOwn,
            amount: calc.totalAmount,
            rawAmount: calc.preVatAmount + rawVat,
          });
          pooledCalculatedTotal += calc.totalAmount;
        }
      }
      let amount: number;
      if (receipt.payable_amount != null) {
        amount = Number(receipt.payable_amount);
      } else {
        const vatBasis = pickPurchaseVatBasis(
          [receipt.vat_basis, po?.vat_basis, isDirectReceipt ? undefined : receipt.purchase_order?.vat_basis],
          'POST_VAT',
        );
        amount = Number.isFinite(subtotal)
          ? (isPooledReceipt
            ? pooledCalculatedTotal
            : calculatePurchaseAmountByVatBasis({
              preVatGoodsAmount: subtotal,
              vatRate: isDirectReceipt ? Number(po.vat_rate || 0) : snapshotVatRate,
              vatBasis,
            }).totalAmount)
          : NaN;
      }
      received.set(receipt.po_id, (received.get(receipt.po_id) ?? 0) + amount);

      const weights = Array.from(weightsByItem, ([key, weight]) => ({ key, weight }))
        .sort((a, b) => a.key - b.key);
      const ownWeights = weights.filter(({ key }) => childByItem.get(key)?.parent_po_id === receipt.po_id);
      if (!ownWeights.length) continue;
      // Phí vận chuyển trên phiếu nhập kho không tính vào công nợ NCC, chỉ phân bổ giá trị hàng (+ VAT).
      if (!Number.isFinite(subtotal)) {
        for (const { key } of ownWeights) {
          const id = childByItem.get(key)!.id;
          received.set(id, (received.get(id) ?? 0) + NaN);
        }
        continue;
      }
      if (isPooledReceipt && pooledGroupAmounts.size > 0) {
        const diff = amount - pooledCalculatedTotal;
        if (diff === 0) {
          for (const group of pooledGroupAmounts.values()) {
            if (!group.isOwn || group.childPoId == null) continue;
            received.set(group.childPoId, (received.get(group.childPoId) ?? 0) + group.amount);
          }
        } else {
          const groupEntries = Array.from(pooledGroupAmounts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
          if (Number.isInteger(diff) && Math.abs(diff) <= groupEntries.length) {
            const step = diff > 0 ? 1 : -1;
            const adjusted = groupEntries.map(([, group]) => ({ ...group, finalAmount: group.amount }));
            // Bù lệch làm tròn 1đ/nhóm vào nhóm có phần lẻ làm tròn lớn nhất theo hướng bù.
            const ranked = adjusted
              .map((g, idx) => ({
                idx,
                bias: diff < 0 ? g.amount - g.rawAmount : g.rawAmount - g.amount,
              }))
              .sort((a, b) => (b.bias - a.bias) || (a.idx - b.idx));
            let remainingDiff = Math.abs(diff);
            for (const { idx } of ranked) {
              if (remainingDiff <= 0) break;
              if (adjusted[idx].finalAmount + step < 0) continue;
              adjusted[idx].finalAmount += step;
              remainingDiff -= 1;
            }
            for (const group of adjusted) {
              if (!group.isOwn || group.childPoId == null) continue;
              received.set(group.childPoId, (received.get(group.childPoId) ?? 0) + group.finalAmount);
            }
          } else {
            const groupByIdx = this.distributeAmountProportionally(
              amount,
              groupEntries.map(([, group], idx) => ({ key: idx, weight: group.amount })),
            );
            groupEntries.forEach(([, group], idx) => {
              if (!group.isOwn || group.childPoId == null) return;
              received.set(group.childPoId, (received.get(group.childPoId) ?? 0) + (groupByIdx.get(idx) ?? 0));
            });
          }
        }
        continue;
      }
      const goodsByItem = this.distributeAmountProportionally(amount, weights);
      for (const { key } of ownWeights) {
        const id = childByItem.get(key)!.id;
        const share = goodsByItem.get(key) ?? 0;
        received.set(id, (received.get(id) ?? 0) + share);
      }
    }
    for (const ret of returns) {
      if (ret.return_type !== 'VENDOR_RETURN' || ret.status !== 'COMPLETED') continue;
      const items = (ret.items || []).map(item => {
        const child = childByItem.get(item.po_item_id);
        return (!item.child_po_id || item.child_po_id === ret.po_id) && child && child.parent_po_id === ret.po_id
          ? { ...item, child_po_id: child.id }
          : item;
      });
      const settledAt = ret.completed_at ?? ret.created_at;
      const keepsPriceGap = !settledAt || new Date(settledAt) >= KEEP_RECEIPT_PRICE_GAP_FROM;
      for (const [id, value] of this.getSettledReturnAmountsByPo({ ...ret, items })) {
        returned.set(id, round2((returned.get(id) ?? 0) + value));
        if (keepsPriceGap && value > EPSILON) keepsPriceGapPoIds.add(id);
      }
    }
    for (const order of orders) {
      const recorded = order.delivery_info?.short_close?.received_payable_amount;
      if (Number.isNaN(received.get(order.id)) && recorded != null) received.set(order.id, Number(recorded));
    }
    // Phiếu nhập giá cao hơn PO cũng làm giá trị nhập vượt tổng PO dù không có nhập bù.
    // Chỉ khi có nhập bù (SL nhận vượt SL đặt) hoặc phiếu nhập có đơn giá cao hơn PO kèm trả hàng
    // thì không cắt về tổng PO trước khi trừ hàng trả để không làm mất phần chênh giá.
    const payableReceived = new Map(received);
    for (const order of orders) {
      const gross = received.get(order.id);
      if (!(gross > Number(order.total_amount))) continue;
      const replaced = (order.items || []).some(item => item.quantity != null &&
        round3(receivedQty.get(item.id) ?? 0) > Number(item.quantity));
      let higherPrice = false;
      if (!replaced && keepsPriceGapPoIds.has(order.id) && !unlinkedReceiptPoIds.has(order.id) && (order.items || []).length > 0) {
        let expectedPreVat = 0;
        let countedQty = 0;
        let allHaveUnitPrice = true;
        for (const item of order.items) {
          const qty = receivedQty.get(item.id) ?? 0;
          if (qty <= 0) continue;
          if (item.unit_price == null) {
            allHaveUnitPrice = false;
            break;
          }
          expectedPreVat += qty * Number(item.unit_price);
          countedQty += qty;
        }
        if (allHaveUnitPrice && countedQty > 0) {
          const orderItemsPreVat = calculatePurchaseItemsSubtotal(order.items);
          const orderVatBasis = pickPurchaseVatBasis(
            [order.vat_basis],
            inferPurchaseVatBasis(
              Number(order.total_amount || 0),
              Math.round(orderItemsPreVat),
              Number(order.vat_rate || 0),
            ),
          );
          const expectedAtPoPrice = calculatePurchaseAmountByVatBasis({
            preVatGoodsAmount: expectedPreVat,
            vatRate: Number(order.vat_rate || 0),
            vatBasis: orderVatBasis,
          }).totalAmount;
          if (gross > expectedAtPoPrice + EPSILON) {
            higherPrice = true;
          }
        }
      }
      if (!replaced && !higherPrice) {
        payableReceived.set(order.id, Number(order.total_amount));
      }
    }
    return { received, payableReceived, returned, pooledShipping };
  }

  private getDebtAllocationRepo(manager?: EntityManager): Repository<PurchaseReturnDebtAllocation> | null {
    const repo = manager?.getRepository?.(PurchaseReturnDebtAllocation) ??
      (this.dataSource as any)?.getRepository?.(PurchaseReturnDebtAllocation);
    return repo && typeof repo.find === 'function' ? repo : null;
  }

  /**
   * Tổng phân bổ giảm công nợ theo PO nhận, chỉ tính các dòng cho PO không phải nguồn của phiếu trả.
   * Phần của PO nguồn đã thể hiện qua giá trị hàng trả và điều chỉnh paid_amount của chính PO đó.
   * Phiếu trả hoàn tất trước khi có bảng phân bổ không có dòng nào nên giữ cách tính theo PO nguồn.
   */
  private async loadDebtAllocationsByPo(ids: number[], manager?: EntityManager) {
    const result = new Map<number, number>();
    const repo = this.getDebtAllocationRepo(manager);
    if (!repo || !ids.length) return result;
    const rows = await repo.find({ where: { po_id: In(ids) } });
    if (!rows.length) return result;
    const returnIds = Array.from(new Set(rows.map(row => row.purchase_return_id)));
    const returns = await this.getRepo(PurchaseReturn, this.returnRepo, manager).find({
      where: { id: In(returnIds) },
      relations: ['items'],
    });
    const sources = new Map<number, Set<number>>();
    for (const ret of returns) {
      if (ret.status !== 'COMPLETED') continue;
      sources.set(ret.id, new Set([
        ret.po_id,
        ...(ret.items || []).map(item => item.child_po_id),
      ].filter((id): id is number => Boolean(id))));
    }
    for (const row of rows) {
      const sourceIds = sources.get(row.purchase_return_id);
      if (!sourceIds || sourceIds.has(row.po_id)) continue;
      result.set(row.po_id, round2((result.get(row.po_id) ?? 0) + Number(row.amount || 0)));
    }
    return result;
  }

  private async loadDebtAllocationInputs(
    ret: PurchaseReturn,
    plan: { po_breakdown: Array<{ po_id: number }> },
    manager: EntityManager,
  ) {
    if (!this.getDebtAllocationRepo(manager)) return null;
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const orders = (await poRepo.find({
      where: { supplier_id: ret.supplier_id },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    })).filter(isPayablePurchaseOrder);
    const sourceIds = new Set(plan.po_breakdown.map(b => b.po_id));
    for (const id of sourceIds) {
      if (!orders.some(order => order.id === id)) {
        const source = await poRepo.findOne({ where: { id } });
        if (source && isPayablePurchaseOrder(source)) orders.push(source);
      }
    }
    const ids = orders.map(order => order.id);
    if (!ids.length) return null;
    const paid = new Map(orders.map(order => [order.id, round2(Number(order.paid_amount || 0))]));
    const receiptPoIds = [...new Set([...ids, ...orders.map(order => order.parent_po_id).filter(Boolean)])];
    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const [receipts, directReturns, childItems, crossAllocated, ordersWithItems] = await Promise.all([
      this.getRepo(GoodsReceipt, this.receiptRepo, manager).find({
        where: { po_id: In(receiptPoIds), status: GoodsReceiptStatus.COMPLETED },
        relations: ['items', 'purchase_order'],
      }),
      retRepo.find({
        where: { po_id: In(receiptPoIds), status: 'COMPLETED', return_type: 'VENDOR_RETURN' },
        relations: ['items'],
      }),
      this.getRepo(PurchaseReturnItem, this.returnItemRepo, manager).find({
        where: { child_po_id: In(ids) },
        relations: ['purchase_return', 'purchase_return.items'],
      }),
      this.loadDebtAllocationsByPo(ids, manager),
      poRepo.find({ where: { id: In(ids) }, relations: ['items'] }),
    ]);
    const returns = new Map<number, PurchaseReturn>();
    for (const row of directReturns) returns.set(row.id, row);
    for (const item of childItems) {
      if (item.purchase_return && item.purchase_return.id !== ret.id) {
        returns.set(item.purchase_return.id, item.purchase_return);
      }
    }
    returns.delete(ret.id);
    const amounts = this.getPurchaseAmounts(receipts, Array.from(returns.values()), ordersWithItems, true);
    return { orders, paid, received: amounts.payableReceived, returned: amounts.returned, crossAllocated };
  }

  /**
   * Lưu phân bổ debt_reduced_amount của phiếu trả DEBT_OFFSET: PO nguồn nhận phần làm giảm số còn phải trả
   * của chính nó, phần dư chuyển cho các PO còn nợ khác của NCC theo ngày tạo rồi id.
   * Phần không phân bổ hết giữ nguyên ở cấp NCC. Gọi lại cho cùng phiếu không tạo thêm dòng.
   */
  private async persistDebtAllocations(
    ret: PurchaseReturn,
    breakdown: Array<{ po_id: number; return_amount: number }>,
    debtReduced: number,
    inputs: {
      orders: PurchaseOrder[];
      paid: Map<number, number>;
      received: Map<number, number>;
      returned: Map<number, number>;
      crossAllocated: Map<number, number>;
    },
    paidReducedByPo: Map<number, number>,
    manager: EntityManager,
  ) {
    const repo = this.getDebtAllocationRepo(manager);
    if (!repo || debtReduced <= EPSILON) return [];
    const existing = await repo.find({ where: { purchase_return_id: ret.id } });
    if (existing.length) return existing;

    const byId = new Map(inputs.orders.map(order => [order.id, order]));
    const sources = breakdown.map(b => {
      const order = byId.get(b.po_id);
      if (!order) return { po_id: b.po_id, capacity: 0 };
      const received = inputs.received.get(order.id) ?? 0;
      const returned = inputs.returned.get(order.id) ?? 0;
      const allocated = inputs.crossAllocated.get(order.id) ?? 0;
      const paidBefore = inputs.paid.get(order.id) ?? Number(order.paid_amount || 0);
      const paidAfter = round2(paidBefore - (paidReducedByPo.get(order.id) || 0));
      const before = calculatePurchasePayable(order.total_amount, paidBefore, received, returned, allocated);
      const after = calculatePurchasePayable(
        order.total_amount, paidAfter, received, round2(returned + Number(b.return_amount || 0)), allocated,
      );
      return { po_id: order.id, capacity: Math.max(0, round2(before - after)) };
    });
    const sourceIds = new Set(breakdown.map(b => b.po_id));
    const others = inputs.orders
      .filter(order => !sourceIds.has(order.id))
      .sort((a, b) =>
        new Date(a.created_at as any).getTime() - new Date(b.created_at as any).getTime() || a.id - b.id,
      )
      .map(order => ({
        po_id: order.id,
        capacity: calculatePurchasePayable(
          order.total_amount, inputs.paid.get(order.id) ?? order.paid_amount,
          inputs.received.get(order.id) ?? 0, inputs.returned.get(order.id) ?? 0,
          inputs.crossAllocated.get(order.id) ?? 0,
        ),
      }));
    const { allocations } = allocatePurchaseDebtReduction(debtReduced, sources, others);
    if (!allocations.length) return [];
    return repo.save(allocations.map(allocation => repo.create({
      purchase_return_id: ret.id,
      po_id: allocation.po_id,
      amount: allocation.amount,
    })));
  }

  async getSupplierPurchaseBalances(forecast?: { start: string; end: string }) {
    return this.dataSource.transaction('REPEATABLE READ', manager =>
      this.loadSupplierPurchaseBalances(manager, forecast),
    );
  }

  private async loadSupplierPurchaseBalances(
    manager: EntityManager,
    forecast?: { start: string; end: string },
  ) {
    const query = manager.getRepository(PurchaseOrder).createQueryBuilder('po')
      .leftJoinAndSelect('po.supplier', 'supplier')
      .leftJoinAndSelect('po.items', 'poItem')
      .select(['po.id', 'po.total_amount', 'po.paid_amount', 'po.supplier_id', 'po.po_code', 'po.created_at',
        'po.vat_basis', 'po.vat_rate', 'po.parent_po_id', 'po.delivery_info', 'supplier.id', 'supplier.name', 'poItem.id', 'poItem.quantity', 'poItem.unit_price'])
      .where('po.status NOT IN (:...excluded)', { excluded: nonPayablePurchaseStatuses })
      .andWhere('po.type <> :pooled', { pooled: pooledPurchaseType });
    if (forecast) {
      query.leftJoin('po.parent_po', 'pool')
        .andWhere('po.status IN (:...open)', { open: [POStatus.CONFIRMED, POStatus.ORDERED, POStatus.DELIVERED] })
        .andWhere('COALESCE(po.expected_delivery_date, pool.expected_delivery_date) BETWEEN :start AND :end', forecast);
    }
    const orders = await query.getMany();
    if (!orders.length) return [];
    const ids = orders.map(order => order.id);
    const receiptPoIds = [...new Set([...ids, ...orders.map(order => order.parent_po_id).filter(Boolean)])];
    const [receipts, returns] = await Promise.all([
      forecast ? [] : manager.getRepository(GoodsReceipt).createQueryBuilder('receipt')
        .leftJoinAndSelect('receipt.items', 'item')
        .leftJoinAndSelect('receipt.purchase_order', 'receiptPo')
        .select(['receipt.id', 'receipt.po_id', 'receipt.status', 'receipt.shipping_fee',
          'receipt.vat_basis', 'receipt.payable_amount', 'receiptPo.id', 'receiptPo.vat_basis',
          'item.id', 'item.po_item_id', 'item.quantity', 'item.return_snapshot'])
        .where('receipt.po_id = ANY(:ids)', { ids: receiptPoIds })
        .andWhere('receipt.status = :status', { status: GoodsReceiptStatus.COMPLETED })
        .getMany(),
      manager.getRepository(PurchaseReturn).createQueryBuilder('ret')
        .leftJoinAndSelect('ret.items', 'item')
        .select(['ret.id', 'ret.po_id', 'ret.status', 'ret.return_type', 'ret.shipping_fee_refund',
          'ret.vat_basis', 'ret.total_amount', 'ret.total_goods_amount',
          'item.id', 'item.po_item_id', 'item.child_po_id', 'item.subtotal', 'item.quantity', 'item.unit_price', 'item.source_vat_rate'])
        .where('ret.status = :status AND ret.return_type = :type', { status: 'COMPLETED', type: 'VENDOR_RETURN' })
        .andWhere(`(ret.po_id = ANY(:receiptPoIds) OR ret.id IN (
          SELECT target.return_id FROM purchase_return_items AS target WHERE target.child_po_id = ANY(:ids)
        ))`, { ids, receiptPoIds })
        .getMany(),
    ]);
    const { payableReceived, returned } = this.getPurchaseAmounts(receipts, returns, orders, true);
    const allocated = await this.loadDebtAllocationsByPo(ids, manager);
    return orders.map(order => {
      const committedAmount = Number(order.total_amount);
      return {
        po_code: order.po_code,
        supplier_id: order.supplier_id,
        supplier_name: order.supplier?.name,
        created_at: order.created_at,
        total_amount: committedAmount,
        paid_amount: Number(order.paid_amount),
        remaining: calculatePurchasePayable(
          committedAmount, order.paid_amount,
          forecast ? committedAmount : payableReceived.get(order.id) ?? 0,
          returned.get(order.id) ?? 0, allocated.get(order.id) ?? 0,
        ),
      };
    });
  }

  // Số dư đảo R2 dùng để kiểm tra khi hủy hoặc xóa PO.
  async getPurchaseReversalBalance(poId: number, manager?: EntityManager, includePooledReceipts = false) {
    const poRepo = this.getRepo(PurchaseOrder, this.poRepo, manager);
    const receiptRepo = this.getRepo(GoodsReceipt, this.receiptRepo, manager);
    const issueRepo = this.getRepo(GoodsIssue, this.issueRepo, manager);
    const retRepo = this.getRepo(PurchaseReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(
      PurchaseReturnItem,
      this.returnItemRepo,
      manager,
    );

    const po = await poRepo.findOne({
      where: { id: poId },
      relations: ['child_pos', 'child_pos.items', 'items'],
    });
    if (!po) {
      throw new NotFoundException(`Không tìm thấy đơn mua hàng #${poId}`);
    }

    const isPooled = po.type === POType.POOLED;
    const targetPos = isPooled ? po.child_pos || [] : [po];
    const targetPoIds = Array.from(
      new Set([po.id, ...targetPos.map((p) => p.id)]),
    );
    const targetPoCodes = Array.from(
      new Set([po.po_code, ...targetPos.map((p) => p.po_code)].filter(Boolean)),
    );

    const includeParent = includePooledReceipts && Boolean(po.parent_po_id);
    const receiptPoIds = includeParent
      ? [...targetPoIds, po.parent_po_id]
      : targetPoIds;
    const [receipts, issues, directReturns, childReturnItems, txs] =
      await Promise.all([
        receiptRepo.find({
          where: { po_id: In(receiptPoIds) },
          relations: ['items', 'purchase_order'],
        }),
        issueRepo.find({
          where: { po_id: In(targetPoIds) },
          relations: ['items'],
        }),
        retRepo.find({
          where: { po_id: In(receiptPoIds) },
          relations: ['items'],
        }),
        retItemRepo.find({
          where: { child_po_id: In(targetPoIds) },
          relations: ['purchase_return', 'purchase_return.items'],
        }),
        this.loadPoTransactions(targetPoIds, targetPoCodes, manager),
      ]);

    const returnMap = new Map<number, PurchaseReturn>();
    for (const r of directReturns) {
      returnMap.set(r.id, r);
    }
    const missingReturnIds = [...new Set(childReturnItems
      .map((line) => line.purchase_return?.id)
      .filter((id) => id && !returnMap.has(id)))];
    if (missingReturnIds.length > 0) {
      const relatedReturns = await retRepo.find({
        where: { id: In(missingReturnIds) },
        relations: ['items'],
      });
      for (const ret of relatedReturns) returnMap.set(ret.id, ret);
    }
    const returns = Array.from(returnMap.values());

    const childItemIds = new Set((po.items || []).map(item => item.id));
    const isTargetReceiptItem = (receipt: GoodsReceipt, item: GoodsReceipt['items'][number]) =>
      !includeParent || receipt.po_id !== po.parent_po_id || childItemIds.has(item.po_item_id);
    const completedReceipts = receipts.filter(
      (r) => r.status === GoodsReceiptStatus.COMPLETED,
    );
    const draftReceiptsCount = receipts.filter(
      (r) => r.status === GoodsReceiptStatus.DRAFT &&
        (!includeParent || r.po_id !== po.parent_po_id || (r.items || []).some(it => isTargetReceiptItem(r, it))),
    ).length;
    const totalReceivedQty = round3(
      completedReceipts.reduce(
        (sum, r) =>
          sum +
          (r.items || []).filter(it => isTargetReceiptItem(r, it))
            .reduce((s, it) => s + Number(it.quantity || 0), 0),
        0,
      ),
    );

    const isTargetReturnItem = (ret: PurchaseReturn, item: PurchaseReturnItem) =>
      targetPoIds.includes(Number(item.child_po_id || ret.po_id)) ||
      (includeParent && ret.po_id === po.parent_po_id &&
        (!item.child_po_id || item.child_po_id === ret.po_id) && childItemIds.has(item.po_item_id));
    const totalReturnedGoodsQty = round3(
      returns
        .filter(
          (r) => r.return_type === 'VENDOR_RETURN' && r.status === 'COMPLETED',
        )
        .reduce((sum, r) => {
          const itemsForTarget = (r.items || []).filter(it => isTargetReturnItem(r, it));
          return (
            sum +
            itemsForTarget.reduce((s, it) => s + Number(it.quantity || 0), 0)
          );
        }, 0),
    );
    const payableIds = targetPos.filter(isPayablePurchaseOrder).map(order => order.id);
    const { received, payableReceived, returned, pooledShipping } = this.getPurchaseAmounts(
      completedReceipts, returns, isPooled ? [po, ...targetPos] : targetPos, isPooled || includeParent,
    );
    const receivedPayable = payableIds.reduce((sum, id) => sum + (received.get(id) ?? 0), 0);
    const returnedPayable = payableIds.reduce((sum, id) => sum + (returned.get(id) ?? 0), 0);
    const pooledReceiptShipping = payableIds.reduce((sum, id) => sum + (pooledShipping.get(id) ?? 0), 0);
    const debtAllocated = await this.loadDebtAllocationsByPo(payableIds, manager);
    const debtAllocatedPayable = payableIds.reduce((sum, id) => sum + (debtAllocated.get(id) ?? 0), 0);
    const unreturnedGoodsQty = Math.max(
      0,
      round3(totalReceivedQty - totalReturnedGoodsQty),
    );

    const confirmedIssues = issues.filter((g) =>
      [GoodsIssueStatus.CONFIRMED, GoodsIssueStatus.DELIVERED].includes(
        g.status,
      ),
    );
    const draftIssuesCount = issues.filter(
      (g) => g.status === GoodsIssueStatus.DRAFT,
    ).length;
    const totalIssuedNplQty = round3(
      confirmedIssues.reduce(
        (sum, g) =>
          sum +
          (g.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0),
        0,
      ),
    );
    const totalReturnedNplQty = round3(
      returns
        .filter(
          (r) =>
            r.return_type === 'OUTSOURCING_MATERIAL_RETURN' &&
            r.status === 'COMPLETED',
        )
        .reduce(
          (sum, r) =>
            sum +
            (r.items || []).filter(it => isTargetReturnItem(r, it))
              .reduce((s, it) => s + Number(it.quantity || 0), 0),
          0,
        ),
    );
    const unreturnedNplQty = Math.max(
      0,
      round3(totalIssuedNplQty - totalReturnedNplQty),
    );

    const pendingReturnsCount = returns.filter((r) =>
      ['PENDING_STOCK', 'STOCK_CONFIRMED'].includes(r.status) &&
      (!includeParent || (r.items || []).some(it => isTargetReturnItem(r, it))),
    ).length;

    const poPaidAmount = isPooled
      ? round2(
          Math.max(
            Number(po.paid_amount || 0),
            (po.child_pos || []).reduce(
              (s, c) => s + Number(c.paid_amount || 0),
              0,
            ),
          ),
        )
      : round2(Number(po.paid_amount || 0));

    let grossPaidFromTx = 0;
    let completedRefundTxAmount = 0;
    let pendingRefundTxAmount = 0;
    let debtOffsetOverpaidAmount = 0;
    let debtOffsetTotalAmount = 0;

    const seenTxIds = new Set<number>();
    for (const tx of txs) {
      if (tx.id && seenTxIds.has(tx.id)) continue;
      if (tx.id) seenTxIds.add(tx.id);

      let sliceAmount = 0;
      let sliceOverpaidOffset = 0;
      const isParentRef =
        tx.reference_code &&
        String(tx.reference_code).trim() === po.po_code &&
        !Array.isArray(tx.allocations);

      if (isParentRef) {
        sliceAmount = round2(Number(tx.amount || 0));
      } else if (Array.isArray(tx.allocations) && tx.allocations.length > 0) {
        const seenChildInAlloc = new Set<string>();
        for (const a of tx.allocations) {
          const matchById = a?.po_id && targetPoIds.includes(Number(a.po_id));
          const matchByCode =
            a?.poCode && targetPoCodes.includes(String(a.poCode).trim());
          if (matchById || matchByCode) {
            const key = `${a.po_id || ''}:${a.poCode || ''}`;
            if (!seenChildInAlloc.has(key)) {
              seenChildInAlloc.add(key);
              sliceAmount = round2(sliceAmount + Number(a.amount || 0));
              sliceOverpaidOffset = round2(
                sliceOverpaidOffset + Number(a.overpaidOffset || 0),
              );
            }
          }
        }
        if (
          sliceAmount <= EPSILON &&
          tx.reference_code &&
          targetPoCodes.includes(String(tx.reference_code).trim())
        ) {
          sliceAmount = round2(Number(tx.amount || 0));
        }
      } else {
        for (const tpo of isPooled ? [po, ...targetPos] : [po]) {
          const ext = this.extractTxPoAllocationAmount(tx, tpo.id, tpo.po_code);
          if (ext.matched) {
            sliceAmount = round2(sliceAmount + ext.amount);
            sliceOverpaidOffset = round2(
              sliceOverpaidOffset + ext.overpaidOffset,
            );
          }
        }
      }

      if (sliceAmount <= EPSILON) continue;

      if (
        tx.type === 'EXPENSE' &&
        tx.status === 'COMPLETED' &&
        (!tx.reference_type ||
          ['PURCHASE', 'BULK_PURCHASE'].includes(tx.reference_type))
      ) {
        grossPaidFromTx = round2(grossPaidFromTx + sliceAmount);
      } else if (
        tx.type === 'INCOME' &&
        tx.reference_type === 'PURCHASE_RETURN_REFUND'
      ) {
        if (tx.status === 'COMPLETED') {
          completedRefundTxAmount = round2(completedRefundTxAmount + sliceAmount);
        } else if (tx.status === 'DRAFT') {
          pendingRefundTxAmount = round2(pendingRefundTxAmount + sliceAmount);
        }
      } else if (
        tx.reference_type === 'PURCHASE_RETURN_DEBT_OFFSET' &&
        tx.status === 'COMPLETED'
      ) {
        debtOffsetTotalAmount = round2(debtOffsetTotalAmount + sliceAmount);
        debtOffsetOverpaidAmount = round2(
          debtOffsetOverpaidAmount + sliceOverpaidOffset,
        );
      }
    }

    const netPaidFromTx =
      grossPaidFromTx > EPSILON
        ? Math.max(
            0,
            round2(
              grossPaidFromTx -
                completedRefundTxAmount -
                debtOffsetOverpaidAmount,
            ),
          )
        : 0;
    const netPaidAmount = round2(Math.max(poPaidAmount, netPaidFromTx));

    const blockingReasons: string[] = [];
    if (unreturnedGoodsQty > EPSILON) {
      blockingReasons.push(
        `Còn ${unreturnedGoodsQty} đơn vị hàng đã nhập chưa trả lại NCC đủ`,
      );
    }
    if (unreturnedNplQty > EPSILON) {
      blockingReasons.push(
        `Còn ${unreturnedNplQty} đơn vị NPL đã xuất gia công chưa nhập hoàn đủ`,
      );
    }
    if (netPaidAmount > EPSILON) {
      blockingReasons.push(
        `Còn ${netPaidAmount.toLocaleString()}đ tiền đã chi NCC chưa hoàn tiền hoặc cấn trừ`,
      );
    }
    if (pendingRefundTxAmount > EPSILON) {
      blockingReasons.push(
        `Còn phiếu thu hoàn tiền NCC ${pendingRefundTxAmount.toLocaleString()}đ ở trạng thái DRAFT chưa duyệt`,
      );
    }
    if (draftReceiptsCount > 0) {
      blockingReasons.push(
        includeParent
          ? `Còn ${draftReceiptsCount} phiếu nhập kho nháp của đơn này hoặc PO gộp có dòng thuộc đơn này. Vui lòng xử lý phiếu trước khi huỷ hoặc xoá.`
          : `Còn ${draftReceiptsCount} phiếu nhập kho DRAFT chưa xử lý`,
      );
    }
    if (draftIssuesCount > 0) {
      blockingReasons.push(
        `Còn ${draftIssuesCount} phiếu xuất kho NPL DRAFT chưa xử lý`,
      );
    }
    if (pendingReturnsCount > 0) {
      blockingReasons.push(
        `Còn ${pendingReturnsCount} phiếu trả hàng/hoàn NPL đang chờ xử lý`,
      );
    }

    return {
      po_id: po.id,
      po_code: po.po_code,
      po_type: po.type,
      is_pooled: isPooled,
      total_received_quantity: totalReceivedQty,
      total_returned_goods_quantity: totalReturnedGoodsQty,
      unreturned_goods_quantity: unreturnedGoodsQty,
      received_payable_amount: Number.isFinite(receivedPayable) ? round2(receivedPayable) : null,
      pooled_receipt_shipping_amount: round2(pooledReceiptShipping),
      ...(!isPooled && payableReceived.get(po.id) > Number(po.total_amount)
        ? { has_replacement_receipt: true } : {}),
      returned_payable_amount: round2(returnedPayable),
      debt_allocated_payable_amount: round2(debtAllocatedPayable),
      total_issued_npl_quantity: totalIssuedNplQty,
      total_returned_npl_quantity: totalReturnedNplQty,
      unreturned_npl_quantity: unreturnedNplQty,
      po_paid_amount: poPaidAmount,
      gross_paid_amount: round2(Math.max(grossPaidFromTx, poPaidAmount)),
      refunded_amount: completedRefundTxAmount,
      pending_refund_amount: pendingRefundTxAmount,
      debt_offset_amount: debtOffsetTotalAmount,
      net_paid_amount: netPaidAmount,
      draft_receipts_count: draftReceiptsCount,
      draft_issues_count: draftIssuesCount,
      pending_returns_count: pendingReturnsCount,
      can_cancel_after_reversal: blockingReasons.length === 0,
      blocking_reasons: blockingReasons,
    };
  }
}
