import { SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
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
import { createHash } from 'node:crypto';
import { DataSource, EntityManager, FindManyOptions, In, IsNull, Like, MoreThanOrEqual, Not, Repository } from 'typeorm';
import { assertPermission, hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { POS_SHIFT_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { todayVN, toBusinessDate } from '../common/business-date';
import { CreditTransactionType } from '../customers/customer-credit.entity';
import { CustomersService } from '../customers/customers.service';
import { FinanceService } from '../finance/finance.service';
import { getOrderAllocatedAmount, isOrderReceipt } from '../finance/order-payment';
import { isPosTransfer } from '../finance/pos-payment-method';
import {
  MasterLockTarget,
  StockLockTarget,
  lockMastersInOrder,
  lockStocksInOrder,
  lockWarehousesInOrder,
} from '../inventory/inventory-lock.helper';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { Product } from '../products/product.entity';
import { SystemService } from '../system/system.service';
import { GroupPermission } from '../users/entities/group-permission.entity';
import { User } from '../users/entities/user.entity';
import {
  ApproveSalesReturnDto,
  CancelSalesReturnDto,
  CreateSalesReturnDto,
  HandleSalesReturnVatDto,
  ReceiveSalesReturnDto,
  RejectSalesReturnDto,
  SalesReturnItemInput,
  SettleSalesReturnDto,
  UpdateSalesReturnDto,
} from './dto/sales-return.dto';
import { releasePromotionUsageIfFullyReturned } from './promotion-usage.helper';
import { EasyInvoiceService } from './easyinvoice.service';
import { ConfirmPosReturnDto, PosReturnPreviewDto } from './dto/pos-return-preview.dto';
import { PosShift } from './pos-shifts/pos-shift.entity';
import { PosShiftsService } from './pos-shifts/pos-shifts.service';
import { SalesDelivery } from './sales-delivery.entity';
import { SalesIssueAllocation } from './sales-issue-allocation.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { SalesOrder, SalesOrderStatus, VatInvoiceRecord } from './sales-order.entity';
import {
  CumulativeReturnedLineTotals,
  OrderItemTargetPricing,
  ReceiptRefundableSnapshot,
  allocateAmountAcrossReceipts,
  buildOrderItemPricingTargets,
  computeCumulativeReturnLinePricing,
  computeOrderSettlementBalance,
  extractTransactionPaymentMethod,
} from './sales-return-accounting.util';
import { SalesReturnItem } from './sales-return-item.entity';
import {
  SalesReturnSettlement,
  SalesReturnSettlementType,
} from './sales-return-settlement.entity';
import {
  ReturnableIssueGroupSummary,
  ReturnableOrderSummary,
  SalesReturnSourceService,
  round2,
} from './sales-return-source.service';
import {
  SalesReturnQualityStatus,
  SalesReturnStockLine,
} from './sales-return-stock-line.entity';
import {
  SalesReturnVatHandlingStatus,
  SalesReturnVatLink,
} from './sales-return-vat-link.entity';
import { SalesReturn, SalesReturnStatus } from './sales-return.entity';

export const DEFAULT_RETURN_WINDOW_DAYS = 30;
export const RETURN_WINDOW_CONFIG_KEY = 'SALES_RETURN_WINDOW_DAYS';

export const VALID_QUALITY_STATUSES: readonly SalesReturnQualityStatus[] = [
  'GOOD',
  'DEFECTIVE',
  'SCRAP',
  'QUARANTINE',
];

export const VALID_RETURN_WAREHOUSES: readonly string[] = [
  'KHO_TP',
  'KHO_LOI',
  'KHO_BTP',
  'KHO_THANH_LY',
];

const EPSILON = 1e-6;

export interface ReturnPolicyEvaluation {
  window_days: number;
  reference_date: Date | null;
  elapsed_days: number;
  is_overdue: boolean;
}

export interface ReturnableOrderWithPolicy extends ReturnableOrderSummary {
  order_code: string;
  order_status: SalesOrderStatus;
  order_source: string;
  eligible: boolean;
  ineligible_reason: string | null;
  policy: ReturnPolicyEvaluation;
}


/** Ngày nghiệp vụ của hoá đơn VAT nháp: DD/MM/YYYY ⇒ YYYY-MM-DD; dạng khác giữ cách cũ (cắt phần giờ). */
export function vatDraftBusinessDate(raw: unknown): string {
  const text = String(raw).trim();
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  try {
    return toBusinessDate(raw instanceof Date ? raw : text);
  } catch {
    return text.split('T')[0];
  }
}
const SALES_RETURN_LIST_LIMIT = 500;
const PENDING_TRANSFER_MESSAGE = 'Đơn còn khoản chuyển khoản chờ xác nhận. Vui lòng yêu cầu kế toán xử lý khoản này trước khi trả hàng.';
const SALES_RETURN_OPEN_STATUSES: SalesReturnStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED'];

interface SalesReturnFilters {
  status?: string;
  sales_order_id?: number;
  search?: string;
  statuses?: string[];
}

export const SALES_RETURN_ALL_STATUSES: SalesReturnStatus[] = [
  'DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'RECEIVED', 'COMPLETED', 'CANCELLED',
];

@Injectable()
export class SalesReturnService {
  private readonly logger = new Logger(SalesReturnService.name);

  constructor(
    @InjectRepository(SalesReturn)
    private readonly returnRepo: Repository<SalesReturn>,
    @InjectRepository(SalesReturnItem)
    private readonly returnItemRepo: Repository<SalesReturnItem>,
    @InjectRepository(SalesOrder)
    private readonly orderRepo: Repository<SalesOrder>,
    @InjectRepository(SalesOrderItem)
    private readonly orderItemRepo: Repository<SalesOrderItem>,
    @InjectRepository(SalesDelivery)
    private readonly deliveryRepo: Repository<SalesDelivery>,
    @InjectRepository(SalesIssueAllocation)
    private readonly allocationRepo: Repository<SalesIssueAllocation>,
    @InjectRepository(SalesReturnStockLine)
    private readonly stockLineRepo: Repository<SalesReturnStockLine>,
    @InjectRepository(Product)
    private readonly productRepo: Repository<Product>,
    private readonly sourceService: SalesReturnSourceService,
    @Optional()
    @Inject(forwardRef(() => InventoryService))
    private readonly inventoryService?: InventoryService,
    @Optional()
    private readonly systemService?: SystemService,
    @Optional()
    private readonly notificationsService?: NotificationsService,
    @Optional()
    private readonly permCache?: PermissionCacheService,
    @Optional()
    @InjectRepository(User)
    private readonly userRepo?: Repository<User>,
    @Optional()
    @InjectRepository(GroupPermission)
    private readonly groupPermRepo?: Repository<GroupPermission>,
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    @InjectRepository(SalesReturnSettlement)
    private readonly settlementRepo?: Repository<SalesReturnSettlement>,
    @Optional()
    @InjectRepository(SalesReturnVatLink)
    private readonly vatLinkRepo?: Repository<SalesReturnVatLink>,
    @Optional()
    @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
    @Optional()
    private readonly customersService?: CustomersService,
    @Optional()
    private readonly easyInvoiceService?: EasyInvoiceService,
    @Optional()
    private readonly posShiftsService?: PosShiftsService,
    @Optional() private readonly ownerScope?: SalesOwnerScopeService,
  ) {}

  private getOptionalRepo<T>(
    entity: any,
    fallback?: Repository<T>,
    manager?: EntityManager,
  ): Repository<T> | undefined {
    if (manager) {
      const repo = manager.getRepository<T>(entity);
      if (repo) return repo;
    }
    return fallback;
  }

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
    const fallbackManager = {
      getRepository: (entity: any) => {
        if (entity === SalesReturn) return this.returnRepo;
        if (entity === SalesReturnItem) return this.returnItemRepo;
        if (entity === SalesOrder) return this.orderRepo;
        if (entity === SalesOrderItem) return this.orderItemRepo;
        if (entity === SalesDelivery) return this.deliveryRepo;
        if (entity === SalesIssueAllocation) return this.allocationRepo;
        if (entity === SalesReturnStockLine) return this.stockLineRepo;
        if (entity === Product) return this.productRepo;
        if (entity === SalesReturnSettlement) return this.settlementRepo;
        if (entity === SalesReturnVatLink) return this.vatLinkRepo;
        return undefined;
      },
    } as unknown as EntityManager;
    return work(fallbackManager);
  }

  async getReturnWindowDays(): Promise<number> {
    if (!this.systemService) return DEFAULT_RETURN_WINDOW_DAYS;
    try {
      const raw = await this.systemService.getValue(RETURN_WINDOW_CONFIG_KEY);
      if (raw === null || raw === undefined || String(raw).trim() === '') {
        return DEFAULT_RETURN_WINDOW_DAYS;
      }
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed >= 0) {
        return Math.floor(parsed);
      }
    } catch (e: any) {
      this.logger.warn(`Could not read ${RETURN_WINDOW_CONFIG_KEY}: ${e.message}`);
    }
    return DEFAULT_RETURN_WINDOW_DAYS;
  }

  private validateQualityStatus(
    status?: string | null,
  ): SalesReturnQualityStatus {
    const normalized = (status || 'GOOD').toUpperCase() as SalesReturnQualityStatus;
    if (!VALID_QUALITY_STATUSES.includes(normalized)) {
      throw new BadRequestException(
        `Tình trạng hàng không hợp lệ: ${status}. Chỉ hỗ trợ: ${VALID_QUALITY_STATUSES.join(', ')}`,
      );
    }
    return normalized;
  }

  private resolveTargetWarehouse(
    qualityStatus: SalesReturnQualityStatus,
    requestedWarehouse?: string | null,
  ): string {
    if (requestedWarehouse && requestedWarehouse.trim()) {
      const code = requestedWarehouse.trim().toUpperCase();
      if (!VALID_RETURN_WAREHOUSES.includes(code)) {
        throw new BadRequestException(
          `Kho nhận hàng trả không hợp lệ: ${requestedWarehouse}. Chỉ hỗ trợ: ${VALID_RETURN_WAREHOUSES.join(', ')}`,
        );
      }
      if (qualityStatus !== 'GOOD' && code !== 'KHO_LOI') {
        throw new BadRequestException('Hàng lỗi phải được nhập vào KHO_LOI');
      }
      return code;
    }
    return qualityStatus === 'GOOD' ? 'KHO_TP' : 'KHO_LOI';
  }

  private async loadCumulativeReturnedByOrderItem(
    salesOrderId: number,
    excludeReturnId: number | null,
    manager?: EntityManager,
  ): Promise<Map<number, CumulativeReturnedLineTotals>> {
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(SalesReturnItem, this.returnItemRepo, manager);
    const settledReturns = await retRepo.find({
      where: {
        sales_order_id: salesOrderId,
        status: In(['RECEIVED', 'COMPLETED'] as SalesReturnStatus[]),
      },
      select: ['id', 'status'],
    });
    const returnIds = settledReturns
      .map((r) => r.id)
      .filter((id) => (excludeReturnId ? id !== excludeReturnId : true));
    const map = new Map<number, CumulativeReturnedLineTotals>();
    if (returnIds.length === 0) return map;

    const prevItems = await retItemRepo.find({
      where: { sales_return_id: In(returnIds) },
    });
    for (const it of prevItems) {
      const qty = round2(Number(it.received_quantity || 0));
      if (qty <= EPSILON || !it.sales_order_item_id) continue;
      const cur = map.get(it.sales_order_item_id) || {
        qty: 0,
        discount_amount: 0,
        pre_tax_amount: 0,
        vat_amount: 0,
        line_total: 0,
      };
      cur.qty = round2(cur.qty + qty);
      cur.discount_amount = round2(
        cur.discount_amount + Number(it.discount_amount || 0),
      );
      cur.pre_tax_amount = round2(
        cur.pre_tax_amount + Number(it.pre_tax_amount || 0),
      );
      cur.vat_amount = round2(cur.vat_amount + Number(it.vat_amount || 0));
      cur.line_total = round2(cur.line_total + Number(it.line_total || 0));
      map.set(it.sales_order_item_id, cur);
    }
    return map;
  }

  private computeLinePricing(
    order: SalesOrder,
    orderItems: SalesOrderItem[],
    soItem: SalesOrderItem | null,
    quantity: number,
    targets?: Map<number, OrderItemTargetPricing>,
    cumulativeByOrderItem?: Map<number, CumulativeReturnedLineTotals>,
  ) {
    const resolvedTargets =
      targets || buildOrderItemPricingTargets(order, orderItems);
    const target = soItem ? resolvedTargets.get(soItem.id) || null : null;
    const prevTotals =
      soItem && cumulativeByOrderItem
        ? cumulativeByOrderItem.get(soItem.id) || null
        : null;

    const pricing = computeCumulativeReturnLinePricing({
      order,
      target,
      soItemUnitPrice: Number(soItem?.unit_price || 0),
      soItemQuantity: Number(soItem?.quantity || 0),
      quantity,
      previousTotals: prevTotals,
    });

    if (soItem && cumulativeByOrderItem) {
      const cur = cumulativeByOrderItem.get(soItem.id) || {
        qty: 0,
        discount_amount: 0,
        pre_tax_amount: 0,
        vat_amount: 0,
        line_total: 0,
      };
      cumulativeByOrderItem.set(soItem.id, {
        qty: round2(cur.qty + Number(quantity || 0)),
        discount_amount: round2(cur.discount_amount + pricing.discount_amount),
        pre_tax_amount: round2(cur.pre_tax_amount + pricing.pre_tax_amount),
        vat_amount: round2(cur.vat_amount + pricing.vat_amount),
        line_total: round2(cur.line_total + pricing.line_total),
      });
    }

    return pricing;
  }

  private async evaluatePolicyForGroups(
    order: SalesOrder,
    issueGroupKeys: string[],
    manager?: EntityManager,
    now: Date = new Date(),
    useBusinessDates = false,
  ): Promise<ReturnPolicyEvaluation> {
    const windowDays = await this.getReturnWindowDays();
    const allocRepo = this.getRepo(
      SalesIssueAllocation,
      this.allocationRepo,
      manager,
    );
    const deliveryRepo = this.getRepo(SalesDelivery, this.deliveryRepo, manager);

    const allocs =
      issueGroupKeys.length > 0
        ? await allocRepo.find({
            where: {
              sales_order_id: order.id,
              issue_group_key: In(issueGroupKeys),
            },
          })
        : await allocRepo.find({ where: { sales_order_id: order.id } });

    const deliveryIds = Array.from(
      new Set(
        allocs
          .map((a) => a.sales_delivery_id)
          .filter((id): id is number => Boolean(id)),
      ),
    );
    const deliveries =
      deliveryIds.length > 0
        ? await deliveryRepo.find({ where: { id: In(deliveryIds) } })
        : [];
    const deliveryById = new Map<number, SalesDelivery>();
    for (const d of deliveries) {
      deliveryById.set(d.id, d);
    }

    let earliestRefDate: Date | null = null;
    let maxElapsedDays = 0;
    const elapsedDays = (reference: Date) => {
      const elapsed = useBusinessDates
        ? Date.parse(todayVN(now)) - Date.parse(todayVN(reference))
        : now.getTime() - reference.getTime();
      return Math.max(0, Math.floor(elapsed / 86_400_000));
    };

    if (allocs.length === 0 && order.order_date) {
      earliestRefDate = new Date(order.order_date);
      maxElapsedDays = elapsedDays(earliestRefDate);
    } else {
      for (const alloc of allocs) {
        const delivery = alloc.sales_delivery_id
          ? deliveryById.get(alloc.sales_delivery_id)
          : undefined;
        const rawRef =
          alloc.source_type === 'POS'
            ? order.order_date || alloc.created_at
            : delivery?.delivery_date || alloc.created_at || order.order_date;
        if (!rawRef) continue;
        const refDate = new Date(rawRef);
        if (Number.isNaN(refDate.getTime())) continue;

        const elapsed = elapsedDays(refDate);
        if (elapsed >= maxElapsedDays) {
          maxElapsedDays = elapsed;
          earliestRefDate = refDate;
        }
      }
    }

    return {
      window_days: windowDays,
      reference_date: earliestRefDate,
      elapsed_days: maxElapsedDays,
      is_overdue: maxElapsedDays > windowDays,
    };
  }

  private assertOrderEligibleForReturn(order: SalesOrder) {
    if (order.status === SalesOrderStatus.QUOTATION) {
      throw new BadRequestException(
        'Không thể tạo phiếu trả hàng cho đơn đang ở trạng thái Báo giá (QUOTATION)',
      );
    }
    if (order.status === SalesOrderStatus.CANCELLED) {
      throw new BadRequestException(
        'Đơn hàng đã hủy — không thể lập phiếu trả hàng',
      );
    }
  }

  private async ensureOrderAndSummary(
    salesOrderId: number,
    manager?: EntityManager,
    lockOrder = false,
  ): Promise<{
    order: SalesOrder;
    orderItems: SalesOrderItem[];
    summary: ReturnableOrderSummary;
  }> {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const orderItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);

    const order = await orderRepo.findOne({
      where: { id: salesOrderId },
      ...(lockOrder && manager
        ? { lock: { mode: 'pessimistic_write' } }
        : { relations: ['customer'] }),
    });
    if (!order) {
      throw new NotFoundException(`Đơn hàng #${salesOrderId} không tồn tại`);
    }
    // FOR UPDATE không đi kèm relation: nạp khách hàng riêng để phiếu trả nháp mang đúng tên khách.
    if (lockOrder && manager && order.customer_id && !order.customer) {
      const customerRepo = manager.getRepository<{ id: number; name?: string | null }>('Customer');
      if (typeof customerRepo?.findOne === 'function') {
        const customer = await customerRepo.findOne({
          where: { id: order.customer_id },
          select: ['id', 'name'],
        });
        if (customer) order.customer = customer as SalesOrder['customer'];
      }
    }

    const orderItems = await orderItemRepo.find({
      where: { order_id: salesOrderId },
      order: { position: 'ASC', id: 'ASC' },
    });

    let summary = await this.sourceService.getReturnableSummary(
      salesOrderId,
      manager,
    );
    if (
      !summary.has_issue_snapshots &&
      order.status !== SalesOrderStatus.QUOTATION &&
      order.status !== SalesOrderStatus.CANCELLED
    ) {
      await this.sourceService.reconstructLegacyIssuesForOrder(
        salesOrderId,
        manager,
      );
      summary = await this.sourceService.getReturnableSummary(
        salesOrderId,
        manager,
      );
    }

    return { order, orderItems, summary };
  }

  async getReturnableForOrder(
    salesOrderId: number,
  ): Promise<ReturnableOrderWithPolicy> {
    const { order, summary } = await this.ensureOrderAndSummary(salesOrderId);
    let eligible = true;
    let ineligibleReason: string | null = null;

    if (order.status === SalesOrderStatus.QUOTATION) {
      eligible = false;
      ineligibleReason = 'Đơn hàng đang ở trạng thái Báo giá — chưa thể trả hàng';
    } else if (order.status === SalesOrderStatus.CANCELLED) {
      eligible = false;
      ineligibleReason = 'Đơn hàng đã hủy — không thể trả hàng';
    } else if (!summary.has_issue_snapshots || summary.total_issued_quantity <= 0) {
      eligible = false;
      ineligibleReason = 'Đơn hàng chưa có chứng từ xuất kho hợp lệ để trả hàng';
    } else if (summary.total_returnable_quantity <= EPSILON) {
      eligible = false;
      ineligibleReason =
        'Đơn hàng đã trả hết hoặc toàn bộ số lượng còn lại đang được giữ trên phiếu trả khác';
    }

    const policy = await this.evaluatePolicyForGroups(
      order,
      summary.issue_groups.map((g) => g.issue_group_key),
    );

    return {
      ...summary,
      order_code: order.order_code,
      order_status: order.status,
      order_source: order.order_source || 'ERP',
      eligible,
      ineligible_reason: ineligibleReason,
      policy,
    };
  }

  async lookupPosReturn(receipt: string, actor: any) {
    return this.buildPosReturnPreview(receipt, actor);
  }

  async previewPosReturn(body: PosReturnPreviewDto, actor: any) {
    return this.buildPosReturnPreview(body.receipt, actor, body.items);
  }

  private async buildPosReturnPreview(
    receipt: string,
    actor: any,
    selection?: PosReturnPreviewDto['items'],
  ) {
    await this.assertPosReturnPermissions(actor);
    const code = typeof receipt === 'string'
      ? receipt.trim().toUpperCase().replace(/^ERP4U:POS:V1:/, '')
      : '';
    if (!/^[A-Z0-9][A-Z0-9_-]{0,99}$/.test(code)) {
      throw new BadRequestException('Mã đơn hoặc QR POS không hợp lệ');
    }
    const order = await this.orderRepo.findOne({
      where: { order_code: code, order_source: 'POS' },
    });
    const sourceOrder = await this.assertPosReturnOrderAccess(order, actor);
    return (await this.evaluatePosReturn(sourceOrder, actor, selection)).preview;
  }

  async pendingPosReturns(actor: any, requestKey?: string) {
    await this.assertPosReturnPermissions(actor);
    const actorId = Number(actor?.id ?? actor?.userId);
    if (!Number.isSafeInteger(actorId) || actorId <= 0) throw new NotFoundException();
    if (requestKey !== undefined && (typeof requestKey !== 'string' || !requestKey.trim() || requestKey.length > 160)) {
      throw new BadRequestException('POS_RETURN_INVALID_REQUEST_KEY');
    }
    const read = async (manager?: EntityManager) => {
      const returnRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const rows = await returnRepo.find({
        where: {
          created_by_user_id: actorId,
          request_fingerprint: Not(IsNull()),
          pos_shift_id: Not(IsNull()),
          ...(requestKey
            ? { request_key: requestKey }
            : { request_key: Not(IsNull()), created_at: MoreThanOrEqual(new Date(Date.now() - 24 * 60 * 60_000)) }),
        },
        order: { id: 'DESC' },
      });
      const requests = [];
      for (const row of rows) {
        const order = await this.getRepo(SalesOrder, this.orderRepo, manager).findOne({
          where: { id: row.sales_order_id, order_source: 'POS' },
        });
        try {
          await this.assertPosReturnOrderAccess(order, actor, manager);
        } catch (error) {
          if (error instanceof NotFoundException) continue;
          throw error;
        }
        const settlements = await this.getRepo(SalesReturnSettlement, this.settlementRepo!, manager).find({
          where: { sales_return_id: row.id, status: 'SETTLED' },
          order: { id: 'ASC' },
        });
        requests.push({
          request_key: row.request_key,
          recorded: true,
          result: { ...this.posReturnResult(row, settlements), replayed: true },
        });
      }
      return requests.length || !requestKey ? requests : [{ request_key: requestKey, recorded: false }];
    };
    if (!requestKey) return read();
    return this.runInTransaction(async (manager) => {
      await this.lockSalesReturnKey(manager, 'return-request:' + requestKey);
      return read(manager);
    });
  }

  async confirmPosReturn(dto: ConfirmPosReturnDto, actor: any) {
    await this.assertPosReturnPermissions(actor);
    if (!this.posShiftsService || !this.financeService || !this.inventoryService) {
      throw new BadRequestException('POS_RETURN_UNAVAILABLE');
    }

    const actorId = Number(actor?.id ?? actor?.userId);
    const actorName = actor?.full_name || actor?.username || 'POS';
    const requestKey = dto.request_key.trim();
    const reason = dto.reason.trim();
    const items = [...dto.items].sort((a, b) => a.order_item_id - b.order_item_id);
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([
        actorId, dto.order_id, dto.pos_shift_id, reason,
        items.map((item) => [item.order_item_id, item.quantity]),
      ]))
      .digest('hex');

    const result = await this.runInTransaction(async (manager) => {
      await this.lockSalesReturnKey(manager, 'return-request:' + requestKey);
      const returnRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const settlementRepo = this.getRepo(SalesReturnSettlement, this.settlementRepo!, manager);
      const existing = await returnRepo.findOne({ where: { request_key: requestKey } });
      if (existing) {
        if (existing.request_fingerprint !== fingerprint) {
          throw new ConflictException('POS_RETURN_REQUEST_CONFLICT');
        }
        const order = await this.getRepo(SalesOrder, this.orderRepo, manager).findOne({
          where: { id: existing.sales_order_id, order_source: 'POS' },
        });
        await this.assertPosReturnOrderAccess(order, actor, manager);
        return {
          result: {
            ...this.posReturnResult(existing, await settlementRepo.find({
              where: { sales_return_id: existing.id, status: 'SETTLED' },
              order: { id: 'ASC' },
            })),
            replayed: true,
          },
          created: false,
        };
      }

      const businessDate = todayVN();
      const { shift, expectedCash } = await this.posShiftsService!.lockOpenShiftForReturn(
        dto.pos_shift_id, actor, businessDate, manager,
      );
      if (businessDate !== todayVN()) throw new ConflictException('NO_OPEN_SHIFT');
      await this.financeService!.lockTransactionPeriod(businessDate, manager);
      const order = await this.getRepo(SalesOrder, this.orderRepo, manager).findOne({
        where: { id: dto.order_id, order_source: 'POS' },
        // Serialize order edits while allowing drafts holding the return-code lock to insert their FK.
        lock: { mode: 'for_no_key_update' },
      });
      const sourceOrder = await this.assertPosReturnOrderAccess(order, actor, manager);
      if (!dto.confirm_duplicate) {
        // The source order lock serializes different keys, including requests from different shifts.
        const recent = await returnRepo.find({
          where: {
            sales_order_id: sourceOrder.id,
            created_by_user_id: actorId,
            request_fingerprint: Not(IsNull()),
            pos_shift_id: Not(IsNull()),
            created_at: MoreThanOrEqual(new Date(Date.now() - 15 * 60_000)),
          },
          relations: { items: true },
          order: { id: 'DESC' },
        });
        const duplicate = recent.find((row) => {
          const totals = new Map<number, number>();
          for (const item of row.items) {
            if (item.sales_order_item_id == null) return false;
            totals.set(item.sales_order_item_id, round2(
              (totals.get(item.sales_order_item_id) ?? 0) + Number(item.requested_quantity),
            ));
          }
          return totals.size === items.length && items.every(
            (item) => totals.get(item.order_item_id) === item.quantity,
          );
        });
        if (duplicate) {
          throw new ConflictException({
            message: 'POS_RETURN_DUPLICATE_INTENT',
            request_key: duplicate.request_key,
          });
        }
      }
      const { preview, summary, orderItems, policy, receiptIds, inputs } = await this.evaluatePosReturn(
        sourceOrder, actor, items, { manager, shift, expectedCash, businessDate },
      );
      if (!preview.eligible || !receiptIds || !policy) {
        throw new BadRequestException({
          message: preview.blocking_reasons.includes('PENDING_TRANSFER') ? PENDING_TRANSFER_MESSAGE : 'POS_RETURN_INELIGIBLE',
          blocking_reasons: preview.blocking_reasons,
        });
      }
      if (dto.expected_refund_amount != null && dto.expected_refund_amount !== preview.refund_amount) {
        throw new ConflictException('POS_RETURN_AMOUNT_CHANGED');
      }

      const targetWarehouse = inputs[0].target_warehouse_code!;
      const { itemsData, totalRequestedAmount } = await this.validateAndBuildReturnItems(
        sourceOrder, orderItems, summary, inputs, targetWarehouse, manager,
      );
      const ret = await returnRepo.save(returnRepo.create({
        return_code: await this.generateReturnCode(manager),
        sales_order_id: sourceOrder.id,
        order_code: sourceOrder.order_code,
        customer_id: sourceOrder.customer_id ?? null,
        customer_name: sourceOrder.customer_name,
        status: 'APPROVED',
        reason,
        target_warehouse_code: targetWarehouse,
        request_key: requestKey,
        request_fingerprint: fingerprint,
        pos_shift_id: shift.id,
        is_overdue: false,
        return_window_days: policy.window_days,
        total_requested_amount: totalRequestedAmount,
        created_by_user_id: actorId,
        created_by_name: actorName,
        approved_by_user_id: actorId,
        approved_by_name: actorName,
        approved_at: new Date(),
      }));
      const itemRepo = this.getRepo(SalesReturnItem, this.returnItemRepo, manager);
      await itemRepo.save(itemsData.map((item) => itemRepo.create({
        ...item,
        sales_return_id: ret.id,
        approved_quantity: item.requested_quantity,
      })));
      const received = await this.receiveReturnInTransaction(ret.id, {}, actor, manager, null, businessDate);
      if (Number(received.total_received_amount) !== preview.refund_amount) {
        throw new ConflictException('POS_RETURN_AMOUNT_CHANGED');
      }
      const settled = await this.settleReturnInTransaction(
        ret.id, { settlement_type: 'REFUND', amount: preview.refund_amount },
        actor, manager, null, businessDate, { shift, receiptIds },
      );
      return {
        result: this.posReturnResult({ ...received, status: settled.status }, settled.settlements),
        created: true,
      };
    });

    if (result.created) {
      await this.logActivity(
        'CONFIRM_POS_RETURN',
        'POS return ' + result.result.return_code,
        actor,
        { id: result.result.return_id, ...result.result },
      );
    }
    return result.result;
  }

  private posReturnResult(ret: SalesReturn, settlements: SalesReturnSettlement[]) {
    return {
      return_id: ret.id,
      return_code: ret.return_code,
      sales_order_id: ret.sales_order_id,
      order_code: ret.order_code,
      status: ret.status,
      pos_shift_id: ret.pos_shift_id,
      refund_amount: round2(settlements.reduce((sum, row) => sum + Number(row.amount), 0)),
      refund_transaction_ids: settlements.flatMap((row) => row.refund_transaction_id == null ? [] : [row.refund_transaction_id]),
    };
  }

  private async lockSalesReturnKey(manager: EntityManager, key: string) {
    await manager.query(
      "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
      [POS_SHIFT_LOCK_NAMESPACE, key],
    );
  }

  private async assertPosReturnPermissions(actor: any) {
    await assertPermission(actor, this.permCache, 'POS_RETURN', 'create');
    await assertPermission(actor, this.permCache, 'SALES', 'view');
    await assertPermission(actor, this.permCache, 'POS_SHIFT', 'view');
  }

  private async assertPosReturnOrderAccess(order: SalesOrder | null, actor: any, manager?: EntityManager) {
    const actorId = Number(actor?.id ?? actor?.userId);
    const saleShift = order?.pos_shift_id
      ? await (manager ?? this.orderRepo.manager).getRepository(PosShift).findOneBy({ id: order.pos_shift_id })
      : null;
    const sellerId = saleShift?.cashier_id ?? order?.assigned_to_id;
    if (!order || !Number.isSafeInteger(actorId) || actorId <= 0 ||
      ((sellerId !== actorId || (this.ownerScope && !(await this.ownerScope.canView(actor, order)))) &&
        !(await hasPermission(actor, this.permCache, 'POS_RETURN_OTHER', 'create')))) {
      throw new NotFoundException('Không tìm thấy đơn POS');
    }
    return order;
  }

  private async evaluatePosReturn(
    order: SalesOrder,
    actor: any,
    selection?: PosReturnPreviewDto['items'],
    transaction?: { manager: EntityManager; shift: PosShift; expectedCash: number; businessDate: string },
  ) {
    const manager = transaction?.manager;
    const orderItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);
    const [summary, orderItems, cumulative, currentShift] = await Promise.all([
      this.sourceService.getReturnableSummary(order.id, manager),
      orderItemRepo.find({ where: { order_id: order.id }, order: { position: 'ASC', id: 'ASC' } }),
      this.loadCumulativeReturnedByOrderItem(order.id, null, manager),
      transaction ? undefined : this.posShiftsService?.getCurrentShift(actor),
    ]);
    const selected = new Map(selection?.map((line) => [line.order_item_id, line.quantity]));
    const targets = buildOrderItemPricingTargets(order, orderItems);
    const groups: ReturnableIssueGroupSummary[] = [];
    const inputs: SalesReturnItemInput[] = [];
    let stockReviewRequired = false;
    const items = orderItems.map((item) => {
      const returnable = summary.items.find((line) => line.sales_order_item_id === item.id);
      const available = returnable?.returnable_quantity ?? 0;
      const quantity = selection ? selected.get(item.id) ?? 0 : available;
      if (quantity > available) {
        throw new BadRequestException('Số lượng vượt quá số hàng còn trả được');
      }
      selected.delete(item.id);
      if (quantity > 0) {
        let remaining = quantity;
        const candidates = [...(returnable?.issue_groups ?? [])]
          .sort((a, b) => a.issue_group_key.localeCompare(b.issue_group_key));
        for (const group of candidates) {
          const fromGroup = round2(Math.min(remaining, group.returnable_sold_quantity));
          if (fromGroup <= 0) continue;
          groups.push(group);
          const warehouses = new Set(group.components.map((component) => component.warehouse_code));
          const [warehouse] = warehouses;
          if (
            group.needs_reconciliation || group.source_type !== 'POS' ||
            warehouses.size !== 1 || !VALID_RETURN_WAREHOUSES.includes(warehouse) ||
            (group.is_combo && !Number.isInteger(fromGroup))
          ) {
            stockReviewRequired = true;
          }
          inputs.push({
            issue_group_key: group.issue_group_key,
            requested_quantity: fromGroup,
            target_warehouse_code: warehouse,
          });
          remaining = round2(remaining - fromGroup);
          if (remaining === 0) break;
        }
        if (remaining > 0) stockReviewRequired = true;
      }
      return {
        order_item_id: item.id,
        sku: item.sku,
        returnable_quantity: available,
        quantity,
        amount: quantity > 0
          ? this.computeLinePricing(order, orderItems, item, quantity, targets, cumulative).line_total
          : 0,
      };
    });
    if (selected.size > 0) {
      throw new BadRequestException('Dòng hàng không thuộc đơn POS');
    }

    const returnAmount = round2(items.reduce((sum, item) => sum + item.amount, 0));
    const today = transaction?.businessDate ?? todayVN();
    const shift = transaction?.shift ?? currentShift?.shift;
    const activeShift = shift && toBusinessDate(shift.business_date) === today;
    const reasons: string[] = [];
    if (order.status !== SalesOrderStatus.COMPLETED) reasons.push('ORDER_NOT_COMPLETED');
    if (!groups.length) reasons.push('NO_RETURNABLE_ITEMS');
    if (stockReviewRequired) reasons.push('STOCK_REVIEW_REQUIRED');
    const policy = groups.length ? await this.evaluatePolicyForGroups(
      order, groups.map((group) => group.issue_group_key), manager, new Date(), true,
    ) : null;
    if (policy?.is_overdue) reasons.push('RETURN_WINDOW_EXPIRED');
    if (this.normalizeVatInvoices(order.vat_invoice_data)
      .some((invoice) => ![3, 5].includes(Number(invoice.invoiceStatus)))) {
      reasons.push('VAT_INVOICE');
    }
    if (!activeShift) reasons.push('NO_OPEN_SHIFT');
    else if (Number(transaction?.expectedCash ?? currentShift?.summary?.refund_available_cash ?? 0) < returnAmount) {
      reasons.push('INSUFFICIENT_SHIFT_CASH');
    }
    const coverage = returnAmount > 0 ? await this.getPosCashRefundReceipts(order, returnAmount, manager) : null;
    const receiptIds = coverage === 'PENDING_TRANSFER' ? null : coverage;
    if (coverage === 'PENDING_TRANSFER') {
      reasons.push(coverage);
    } else if (returnAmount > 0 && !receiptIds) {
      reasons.push('INELIGIBLE_CASH_RECEIPT');
    }
    if (groups.length && returnAmount <= 0) reasons.push('NO_REFUND_AMOUNT');
    if (activeShift && this.financeService) {
      try {
        await this.financeService.assertPeriodOpenForDate(today, manager);
      } catch (error) {
        if (!(error instanceof BadRequestException)) throw error;
        reasons.push('ACCOUNTING_PERIOD_CLOSED');
      }
    }

    const preview = {
      order_id: order.id,
      order_code: order.order_code,
      items: items.map(({ order_item_id, sku, returnable_quantity }) => ({
        order_item_id, sku, returnable_quantity,
      })),
      refund_amount: returnAmount,
      eligible: reasons.length === 0,
      blocking_reasons: reasons,
      guidance: coverage === 'PENDING_TRANSFER' ? PENDING_TRANSFER_MESSAGE : reasons.length ? 'Sử dụng quy trình trả hàng hiện hành khi không thể hoàn nhanh tại quầy.' : null,
    };
    return { preview, summary, orderItems, policy, receiptIds, inputs };
  }

  private async getPosCashRefundReceipts(order: SalesOrder, returnAmount: number, manager?: EntityManager) {
    const settlementRepo = this.getOptionalRepo(SalesReturnSettlement, this.settlementRepo, manager);
    if (!this.financeService || !settlementRepo) return null;
    const returnRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const [transactions, returns, settlements] = await Promise.all([
      this.financeService.getTransactionsByRefCodes(
        [order.order_code], manager, { includeOrderAllocations: true, forPosRefund: true },
      ),
      returnRepo.find({
        where: { sales_order_id: order.id, status: In(['RECEIVED', 'COMPLETED']) },
      }),
      settlementRepo.find({ where: { sales_order_id: order.id, status: 'SETTLED' } }),
    ]);
    const used = new Map<number, number>();
    for (const settlement of settlements) {
      if (settlement.original_transaction_id) {
        const id = settlement.original_transaction_id;
        used.set(id, round2((used.get(id) ?? 0) + Number(settlement.amount)));
      }
    }
    let grossPaid = 0;
    let cashAvailable = 0;
    const receiptIds = new Set<number>();
    let directRefunds = 0;
    for (const tx of transactions ?? []) {
      if (tx.type === 'INCOME' && tx.reference_type === 'SALES' &&
        tx.status === 'DRAFT' && isPosTransfer(tx.payment_method)) return 'PENDING_TRANSFER' as const;
      if (tx.status !== 'COMPLETED') continue;
      const amount = getOrderAllocatedAmount(tx, order.order_code);
      if (tx.type === 'INCOME' && tx.reference_type !== 'SALES_RETURN_COGS_REVERSAL') {
        grossPaid += amount;
        if (tx.reference_type === 'SALES' && tx.payment_method === 'CASH' &&
          tx.cash_account_id && tx.cash_account?.type === 'CASH') {
          receiptIds.add(tx.id);
          cashAvailable += Math.max(0, round2(amount - (used.get(tx.id) ?? 0)));
        }
      }
      if (tx.type === 'EXPENSE' && tx.reference_type === 'SALES_REFUND') directRefunds += amount;
    }
    const balance = computeOrderSettlementBalance({
      orderTotalAmount: Number(order.total_amount),
      grossPaid,
      previousReturnedAmount: returns.reduce((sum, ret) => sum + Number(ret.total_received_amount), 0),
      previousRefundedOrCredited: settlements.reduce((sum, row) => sum + Number(row.amount), directRefunds),
      thisReturnAmount: returnAmount,
    });
    const hasCoverage = balance.max_refundable_amount >= returnAmount &&
      round2(cashAvailable - directRefunds) >= returnAmount;
    return hasCoverage ? receiptIds : null;
  }

  private normalizePayloadFingerprint(
    salesOrderId: number,
    items: Array<{ issue_group_key: string; requested_quantity: number }>,
  ): string {
    const normalized = items
      .map((i) => `${i.issue_group_key}:${round2(Number(i.requested_quantity || 0))}`)
      .sort()
      .join('|');
    return `${salesOrderId}::${normalized}`;
  }

  private async generateReturnCode(manager?: EntityManager): Promise<string> {
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const yymmdd = todayVN().slice(2).replace(/-/g, '');
    const prefix = `RT-${yymmdd}-`;

    if (manager?.connection?.options?.type === 'postgres') {
      await this.lockSalesReturnKey(manager, 'return-code:' + prefix);
    }
    const existing = await retRepo.find({
      where: { return_code: Like(`${prefix}%`) },
      select: ['return_code'],
    });
    let maxSeq = 0;
    for (const row of existing) {
      const suffix = String(row.return_code || '').slice(prefix.length);
      const n = parseInt(suffix, 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
  }

  private async validateAndBuildReturnItems(
    order: SalesOrder,
    orderItems: SalesOrderItem[],
    summary: ReturnableOrderSummary,
    rawItems: SalesReturnItemInput[],
    defaultWarehouse: string,
    manager?: EntityManager,
  ): Promise<{
    itemsData: Array<Partial<SalesReturnItem>>;
    totalRequestedAmount: number;
  }> {
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new BadRequestException('Phải chọn ít nhất 1 dòng sản phẩm cần trả');
    }

    const groupByKey = new Map<string, ReturnableIssueGroupSummary>();
    for (const g of summary.issue_groups) {
      groupByKey.set(g.issue_group_key, g);
    }

    const soItemById = new Map<number, SalesOrderItem>();
    for (const oi of orderItems) {
      soItemById.set(oi.id, oi);
    }

    const productRepo = this.getRepo(Product, this.productRepo, manager);
    const productIds = Array.from(
      new Set(
        summary.issue_groups
          .map((g) => g.sold_product_id)
          .filter((id): id is number => Boolean(id)),
      ),
    );
    const products =
      productIds.length > 0
        ? await productRepo.find({ where: { id: In(productIds) } })
        : [];
    const productById = new Map<number, Product>();
    for (const p of products) productById.set(p.id, p);

    const seenGroups = new Set<string>();
    const itemsData: Array<Partial<SalesReturnItem>> = [];
    let totalRequestedAmount = 0;
    const pricingTargets = buildOrderItemPricingTargets(order, orderItems);
    const cumulativeMap = await this.loadCumulativeReturnedByOrderItem(
      order.id,
      null,
      manager,
    );

    for (const input of rawItems) {
      const groupKey = String(input.issue_group_key || '').trim();
      if (!groupKey) {
        throw new BadRequestException('Thiếu khóa nguồn xuất (issue_group_key)');
      }
      if (seenGroups.has(groupKey)) {
        throw new BadRequestException(
          `Nguồn xuất ${groupKey} bị trùng lặp trong cùng phiếu trả hàng`,
        );
      }
      seenGroups.add(groupKey);

      const group = groupByKey.get(groupKey);
      if (!group) {
        throw new NotFoundException(
          `Không tìm thấy nguồn xuất ${groupKey} thuộc đơn hàng ${order.order_code}`,
        );
      }

      const qty = round2(Number(input.requested_quantity || 0));
      if (qty <= 0) {
        throw new BadRequestException(
          `Số lượng trả cho ${group.sold_sku} phải lớn hơn 0`,
        );
      }
      if (group.is_combo && Math.abs(qty - Math.round(qty)) > EPSILON) {
        throw new BadRequestException(
          `Sản phẩm combo ${group.sold_sku} phải trả theo bộ nguyên (số nguyên dương)`,
        );
      }
      if (qty > group.returnable_sold_quantity + EPSILON) {
        throw new ConflictException(
          `Số lượng trả cho ${group.sold_sku} vượt quá số còn được trả (Yêu cầu: ${qty}, Còn được trả: ${group.returnable_sold_quantity})`,
        );
      }

      const qualityStatus = this.validateQualityStatus(input.quality_status);
      const targetWh = this.resolveTargetWarehouse(
        qualityStatus,
        input.target_warehouse_code || defaultWarehouse,
      );

      // Lot validation if source tracks a specific lot
      const sourceLotCodes = Array.from(
        new Set(
          group.components
            .map((c) => c.lot_code)
            .filter((l): l is string => Boolean(l && l.trim())),
        ),
      );
      let lotCode = input.lot_code?.trim() || null;
      if (sourceLotCodes.length === 1) {
        if (lotCode && lotCode !== sourceLotCodes[0]) {
          throw new BadRequestException(
            `Lô hàng trả (${lotCode}) không khớp lô xuất gốc (${sourceLotCodes[0]}) cho ${group.sold_sku}`,
          );
        }
        if (!lotCode) lotCode = sourceLotCodes[0];
      }

      const soItem = group.sales_order_item_id
        ? soItemById.get(group.sales_order_item_id) || null
        : orderItems.find((oi) => oi.sku === group.sold_sku) || null;
      const prod = group.sold_product_id
        ? productById.get(group.sold_product_id) || null
        : null;

      const pricing = this.computeLinePricing(
        order,
        orderItems,
        soItem,
        qty,
        pricingTargets,
        cumulativeMap,
      );
      totalRequestedAmount = round2(totalRequestedAmount + pricing.line_total);

      itemsData.push({
        sales_order_item_id: group.sales_order_item_id,
        sales_delivery_id: group.sales_delivery_id,
        sales_delivery_item_id: group.sales_delivery_item_id,
        issue_group_key: group.issue_group_key,
        product_id: group.sold_product_id,
        sku: group.sold_sku,
        product_name:
          soItem?.vat_content || prod?.name || group.sold_sku,
        unit: prod?.unit || 'Cái',
        is_combo: group.is_combo,
        requested_quantity: qty,
        approved_quantity: 0,
        received_quantity: 0,
        quality_status: qualityStatus,
        target_warehouse_code: targetWh,
        lot_code: lotCode,
        reason: input.reason?.trim() || null,
        ...pricing,
        reversed_cost_amount: 0,
      });
    }

    return { itemsData, totalRequestedAmount };
  }

  async createDraft(
    salesOrderId: number,
    dto: CreateSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    const requestKey = dto.request_key?.trim() || null;
    if (!requestKey) {
      throw new BadRequestException(
        'Cần khóa yêu cầu (request_key) khi tạo phiếu trả hàng',
      );
    }
    if (requestKey.length > 160) {
      throw new BadRequestException(
        'Khóa yêu cầu (request_key) không được vượt quá 160 ký tự',
      );
    }

    const findExistingDraft = async (repo: Repository<SalesReturn>) => {
      const existing = await repo.findOne({
        where: { request_key: requestKey },
        relations: ['items'],
      });
      if (existing) {
        if (existing.request_fingerprint) {
          throw new ConflictException('POS_RETURN_REQUEST_CONFLICT');
        }
        const existingFp = this.normalizePayloadFingerprint(
          existing.sales_order_id,
          (existing.items || []).map((i) => ({
            issue_group_key: i.issue_group_key,
            requested_quantity: Number(i.requested_quantity),
          })),
        );
        const incomingFp = this.normalizePayloadFingerprint(
          salesOrderId,
          dto.items || [],
        );
        if (existingFp === incomingFp) {
          return existing;
        }
        throw new ConflictException(
          'Khóa yêu cầu (request_key) đã tồn tại với nội dung khác',
        );
      }
      return null;
    };
    const existing = await findExistingDraft(this.returnRepo);
    if (existing) return existing;

    const reason = (dto.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do trả hàng');
    }

    const { created, replay } = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      if (manager?.connection?.options?.type === 'postgres') {
        await this.lockSalesReturnKey(manager, 'return-request:' + requestKey);
        const existing = await findExistingDraft(retRepo);
        if (existing) return { created: existing, replay: true };
      }
      const { order, orderItems, summary } = await this.ensureOrderAndSummary(
        salesOrderId,
        manager,
        true,
      );
      const existingAfterOrderLock = await findExistingDraft(retRepo);
      if (existingAfterOrderLock) {
        return { created: existingAfterOrderLock, replay: true };
      }
      this.assertOrderEligibleForReturn(order);

      if (!summary.has_issue_snapshots || summary.total_issued_quantity <= 0) {
        throw new BadRequestException(
          'Đơn hàng chưa có chứng từ xuất kho hợp lệ để trả hàng',
        );
      }

      const defaultWh = this.resolveTargetWarehouse(
        'GOOD',
        dto.target_warehouse_code,
      );

      const { itemsData, totalRequestedAmount } =
        await this.validateAndBuildReturnItems(
          order,
          orderItems,
          summary,
          dto.items,
          defaultWh,
          manager,
        );

      const policy = await this.evaluatePolicyForGroups(
        order,
        itemsData.map((i) => i.issue_group_key as string),
        manager,
      );

      const returnCode = await this.generateReturnCode(manager);
      const itemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );

      const header = retRepo.create({
        return_code: returnCode,
        sales_order_id: order.id,
        order_code: order.order_code,
        customer_id: order.customer_id ?? null,
        customer_name:
          order.customer?.name || order.customer_name || 'Khách lẻ',
        status: 'DRAFT',
        reason,
        note: dto.note?.trim() || null,
        target_warehouse_code: defaultWh,
        request_key: requestKey,
        is_overdue: policy.is_overdue,
        return_window_days: policy.window_days,
        total_requested_amount: totalRequestedAmount,
        total_received_amount: 0,
        total_reversed_cost: 0,
        created_by_user_id: actor?.id ?? actor?.userId ?? null,
        created_by_name: actor?.full_name || actor?.username || 'System',
      });

      const savedHeader = await retRepo.save(header);

      const itemEntities = itemsData.map((d) =>
        itemRepo.create({
          ...d,
          sales_return_id: savedHeader.id,
        }),
      );
      const savedItems = await itemRepo.save(itemEntities);
      savedHeader.items = savedItems;

      return { created: savedHeader, replay: false };
    });

    if (replay) return created;

    await this.logActivity(
      'CREATE_SALES_RETURN_DRAFT',
      `Tạo nháp phiếu trả hàng ${created.return_code} cho đơn ${created.order_code}`,
      actor,
      created,
    );

    if (dto.submit) {
      return this.submitReturn(created.sales_order_id, created.id, actor);
    }

    return created;
  }

  async updateDraft(
    salesOrderId: number,
    returnId: number,
    dto: UpdateSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    const updated = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const itemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
        relations: ['items'],
      });
      if (!ret) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }
      if (ret.status !== 'DRAFT') {
        throw new ConflictException(
          `Chỉ được chỉnh sửa phiếu trả ở trạng thái Nháp (hiện tại: ${ret.status})`,
        );
      }

      const { order, orderItems, summary } = await this.ensureOrderAndSummary(
        salesOrderId,
        manager,
      );
      this.assertOrderEligibleForReturn(order);

      if (dto.reason !== undefined) {
        const trimmed = dto.reason.trim();
        if (!trimmed) {
          throw new BadRequestException('Lý do trả hàng không được để trống');
        }
        ret.reason = trimmed;
      }
      if (dto.note !== undefined) {
        ret.note = dto.note?.trim() || null;
      }
      if (dto.target_warehouse_code !== undefined) {
        ret.target_warehouse_code = this.resolveTargetWarehouse(
          'GOOD',
          dto.target_warehouse_code,
        );
      }

      if (dto.items !== undefined) {
        const { itemsData, totalRequestedAmount } =
          await this.validateAndBuildReturnItems(
            order,
            orderItems,
            summary,
            dto.items,
            ret.target_warehouse_code,
            manager,
          );

        await itemRepo.delete({ sales_return_id: ret.id });
        const newItems = itemsData.map((d) =>
          itemRepo.create({
            ...d,
            sales_return_id: ret.id,
          }),
        );
        ret.items = await itemRepo.save(newItems);
        ret.total_requested_amount = totalRequestedAmount;
      }

      const policy = await this.evaluatePolicyForGroups(
        order,
        (ret.items || []).map((i) => i.issue_group_key),
        manager,
      );
      ret.is_overdue = policy.is_overdue;
      ret.return_window_days = policy.window_days;

      return retRepo.save(ret);
    });

    await this.logActivity(
      'UPDATE_SALES_RETURN_DRAFT',
      `Cập nhật nháp phiếu trả hàng ${updated.return_code}`,
      actor,
      updated,
    );

    return updated;
  }

  async deleteDraft(
    salesOrderId: number,
    returnId: number,
    actor?: any,
  ): Promise<{ success: boolean; id: number }> {
    let deletedCode = '';
    let orderCode = '';

    await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const itemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
      });
      if (!ret) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }
      if (ret.status !== 'DRAFT') {
        throw new ConflictException(
          `Chỉ được xóa phiếu trả ở trạng thái Nháp (hiện tại: ${ret.status})`,
        );
      }

      deletedCode = ret.return_code;
      orderCode = ret.order_code;
      await itemRepo.delete({ sales_return_id: ret.id });
      await retRepo.delete({ id: ret.id });
    });

    await this.logActivity(
      'DELETE_SALES_RETURN_DRAFT',
      `Xóa nháp phiếu trả hàng ${deletedCode} (Đơn ${orderCode})`,
      actor,
      { id: returnId, sales_order_id: salesOrderId, order_code: orderCode },
    );

    return { success: true, id: returnId };
  }

  async submitReturn(
    salesOrderId: number,
    returnId: number,
    actor?: any,
  ): Promise<SalesReturn> {
    const submitted = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(SalesReturnItem, this.returnItemRepo, manager);
      const allocRepo = this.getRepo(SalesIssueAllocation, this.allocationRepo, manager);

      // Thứ tự khóa cố định như approveReturn: SalesOrder -> SalesIssueAllocation -> SalesReturn.
      // Gửi trùng/đồng thời sẽ chờ ở khóa đơn, rồi thấy trạng thái đã đổi và nhận Conflict.
      const { order, summary } = await this.ensureOrderAndSummary(
        salesOrderId,
        manager,
        true,
      );
      this.assertOrderEligibleForReturn(order);

      await allocRepo.find({
        where: { sales_order_id: salesOrderId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      // FOR UPDATE không đi kèm relation: khóa header trước, nạp dòng hàng riêng.
      const ret = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }
      // Kiểm lại trạng thái SAU khi đã khóa.
      if (ret.status !== 'DRAFT') {
        throw new ConflictException(
          `Chỉ được gửi duyệt phiếu trả ở trạng thái Nháp (hiện tại: ${ret.status})`,
        );
      }
      ret.items = await retItemRepo.find({
        where: { sales_return_id: ret.id },
        order: { id: 'ASC' },
      });
      if (!ret.reason || !ret.reason.trim()) {
        throw new BadRequestException('Phải nhập lý do trả hàng trước khi gửi duyệt');
      }
      if (!ret.items || ret.items.length === 0) {
        throw new BadRequestException('Phiếu trả hàng chưa có dòng sản phẩm nào');
      }

      const groupByKey = new Map<string, ReturnableIssueGroupSummary>();
      for (const g of summary.issue_groups) {
        groupByKey.set(g.issue_group_key, g);
      }

      for (const item of ret.items) {
        const group = groupByKey.get(item.issue_group_key);
        if (!group) {
          throw new NotFoundException(
            `Không tìm thấy nguồn xuất ${item.issue_group_key}`,
          );
        }
        const reqQty = round2(Number(item.requested_quantity || 0));
        if (group.is_combo && Math.abs(reqQty - Math.round(reqQty)) > EPSILON) {
          throw new BadRequestException(
            `Sản phẩm combo ${item.sku} phải trả theo bộ nguyên`,
          );
        }
        if (reqQty > group.returnable_sold_quantity + EPSILON) {
          throw new ConflictException(
            `Số lượng trả cho ${item.sku} (${reqQty}) vượt quá số còn được trả (${group.returnable_sold_quantity})`,
          );
        }
      }

      const policy = await this.evaluatePolicyForGroups(
        order,
        ret.items.map((i) => i.issue_group_key),
        manager,
      );

      ret.status = 'PENDING_APPROVAL';
      ret.is_overdue = policy.is_overdue;
      ret.return_window_days = policy.window_days;
      ret.submitted_by_user_id = actor?.id ?? actor?.userId ?? null;
      ret.submitted_by_name = actor?.full_name || actor?.username || 'System';
      ret.submitted_at = new Date();
      ret.reject_reason = null;

      return retRepo.save(ret);
    });

    await this.logActivity(
      'SUBMIT_SALES_RETURN',
      `Gửi duyệt phiếu trả hàng ${submitted.return_code}`,
      actor,
      submitted,
    );

    await this.notifyPermissionHolders(
      'SALES_RETURN_APPROVE',
      'update',
      {
        title: 'Phiếu trả hàng chờ duyệt',
        message: `Phiếu trả ${submitted.return_code} (Đơn ${submitted.order_code}) đang chờ quản lý duyệt${submitted.is_overdue ? ' [QUÁ HẠN]' : ''}.`,
        link: `/orders?order=${submitted.sales_order_id}`,
      },
      actor,
    );

    return submitted;
  }

  async approveReturn(
    salesOrderId: number,
    returnId: number,
    dto: ApproveSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    if (this.permCache) {
      await assertPermission(
        actor,
        this.permCache,
        'SALES_RETURN_APPROVE',
        'update',
        'Bạn không có quyền duyệt phiếu trả hàng (SALES_RETURN_APPROVE:update)',
      );
    }

    const approved = await this.runInTransaction(async (manager) => {
      const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
      const allocRepo = this.getRepo(
        SalesIssueAllocation,
        this.allocationRepo,
        manager,
      );
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );
      const orderItemRepo = this.getRepo(
        SalesOrderItem,
        this.orderItemRepo,
        manager,
      );

      // Consistent lock order: SalesOrder -> SalesIssueAllocation -> SalesReturn
      const order = await orderRepo.findOne({
        where: { id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!order) {
        throw new NotFoundException(`Đơn hàng #${salesOrderId} không tồn tại`);
      }
      this.assertOrderEligibleForReturn(order);

      await allocRepo.find({
        where: { sales_order_id: salesOrderId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      const lockedHeader = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!lockedHeader) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }
      if (lockedHeader.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          `Chỉ được duyệt phiếu ở trạng thái Chờ duyệt (hiện tại: ${lockedHeader.status})`,
        );
      }

      const items = await retItemRepo.find({
        where: { sales_return_id: lockedHeader.id },
        order: { id: 'ASC' },
      });
      const orderItems = await orderItemRepo.find({
        where: { order_id: salesOrderId },
        order: { position: 'ASC', id: 'ASC' },
      });

      const policy = await this.evaluatePolicyForGroups(
        order,
        items.map((i) => i.issue_group_key),
        manager,
      );
      const isOverdue = policy.is_overdue || lockedHeader.is_overdue;
      const exceptionReason = dto?.overdue_exception_reason?.trim() || null;

      if (isOverdue && (!exceptionReason || exceptionReason.length < 3)) {
        throw new BadRequestException(
          `Phiếu trả hàng đã quá thời hạn ${policy.window_days} ngày — bắt buộc nhập lý do duyệt ngoại lệ`,
        );
      }

      const overrideMap = new Map<string, number>();
      if (Array.isArray(dto?.items)) {
        for (const ov of dto.items) {
          if (ov.id) overrideMap.set(`ID:${ov.id}`, Number(ov.approved_quantity));
          if (ov.issue_group_key) {
            overrideMap.set(`KEY:${ov.issue_group_key}`, Number(ov.approved_quantity));
          }
        }
      }

      let totalApprovedAmount = 0;
      const soItemById = new Map(orderItems.map((oi) => [oi.id, oi]));
      const pricingTargets = buildOrderItemPricingTargets(order, orderItems);
      const cumulativeMap = await this.loadCumulativeReturnedByOrderItem(
        order.id,
        lockedHeader.id,
        manager,
      );

      for (const item of items) {
        const overrideQty = overrideMap.has(`ID:${item.id}`)
          ? overrideMap.get(`ID:${item.id}`)!
          : overrideMap.has(`KEY:${item.issue_group_key}`)
            ? overrideMap.get(`KEY:${item.issue_group_key}`)!
            : Number(item.requested_quantity);

        const approvedQty = round2(Number(overrideQty || 0));
        if (approvedQty <= 0) {
          throw new BadRequestException(
            `Số lượng duyệt cho ${item.sku} phải lớn hơn 0`,
          );
        }
        if (approvedQty > Number(item.requested_quantity) + EPSILON) {
          throw new BadRequestException(
            `Số lượng duyệt cho ${item.sku} (${approvedQty}) không được vượt quá số lượng yêu cầu (${item.requested_quantity})`,
          );
        }
        if (item.is_combo && Math.abs(approvedQty - Math.round(approvedQty)) > EPSILON) {
          throw new BadRequestException(
            `Sản phẩm combo ${item.sku} phải duyệt theo bộ nguyên`,
          );
        }

        // Hold quota as RESERVED in sales_return_stock_lines (throws 409 if over limit)
        await this.sourceService.recordReturnStockLines(manager, {
          salesOrderId,
          issueGroupKey: item.issue_group_key,
          returnSoldQuantity: approvedQty,
          ledgerStatus: 'RESERVED',
          salesReturnId: lockedHeader.id,
          salesReturnItemId: item.id,
          targetWarehouseCode: item.target_warehouse_code,
          qualityStatus: item.quality_status,
          lotCode: item.lot_code,
          note: `Giữ hạn mức khi duyệt phiếu trả ${lockedHeader.return_code}`,
        });

        const soItem = item.sales_order_item_id
          ? soItemById.get(item.sales_order_item_id) || null
          : orderItems.find((oi) => oi.sku === item.sku) || null;
        const pricing = this.computeLinePricing(
          order,
          orderItems,
          soItem,
          approvedQty,
          pricingTargets,
          cumulativeMap,
        );

        item.approved_quantity = approvedQty;
        item.discount_amount = pricing.discount_amount;
        item.pre_tax_amount = pricing.pre_tax_amount;
        item.vat_amount = pricing.vat_amount;
        item.line_total = pricing.line_total;
        totalApprovedAmount = round2(totalApprovedAmount + pricing.line_total);
      }

      await retItemRepo.save(items);

      lockedHeader.status = 'APPROVED';
      lockedHeader.is_overdue = isOverdue;
      lockedHeader.return_window_days = policy.window_days;
      lockedHeader.overdue_exception_reason = isOverdue ? exceptionReason : null;
      if (dto?.note !== undefined) {
        lockedHeader.note = dto.note?.trim() || lockedHeader.note;
      }
      lockedHeader.approved_by_user_id = actor?.id ?? actor?.userId ?? null;
      lockedHeader.approved_by_name =
        actor?.full_name || actor?.username || 'System';
      lockedHeader.approved_at = new Date();
      lockedHeader.total_requested_amount = totalApprovedAmount;

      const saved = await retRepo.save(lockedHeader);
      saved.items = items;
      return saved;
    });

    await this.logActivity(
      'APPROVE_SALES_RETURN',
      `Duyệt phiếu trả hàng ${approved.return_code}${approved.is_overdue ? ' (duyệt ngoại lệ quá hạn)' : ''}`,
      actor,
      approved,
    );

    await this.notifyPermissionHolders(
      'INVENTORY',
      'update',
      {
        title: 'Phiếu trả hàng cần nhập kho',
        message: `Phiếu trả ${approved.return_code} (Đơn ${approved.order_code}) đã được duyệt — chờ Kho xác nhận nhập lại.`,
        link: `/inventory?tab=SALES_RETURNS`,
      },
      actor,
    );

    return approved;
  }

  async rejectReturn(
    salesOrderId: number,
    returnId: number,
    dto: RejectSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    if (this.permCache) {
      await assertPermission(
        actor,
        this.permCache,
        'SALES_RETURN_APPROVE',
        'update',
        'Bạn không có quyền từ chối phiếu trả hàng (SALES_RETURN_APPROVE:update)',
      );
    }

    const rejectReason = (dto?.reject_reason || '').trim();
    if (!rejectReason) {
      throw new BadRequestException('Vui lòng nhập lý do từ chối phiếu trả hàng');
    }

    const rejected = await this.runInTransaction(async (manager) => {
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );

      const ret = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }
      if (ret.status !== 'PENDING_APPROVAL') {
        throw new ConflictException(
          `Chỉ được từ chối phiếu ở trạng thái Chờ duyệt (hiện tại: ${ret.status})`,
        );
      }

      const items = await retItemRepo.find({
        where: { sales_return_id: ret.id },
      });
      for (const item of items) {
        item.approved_quantity = 0;
        item.received_quantity = 0;
      }
      if (items.length > 0) {
        await retItemRepo.save(items);
      }

      ret.status = 'DRAFT';
      ret.rejected_by_user_id = actor?.id ?? actor?.userId ?? null;
      ret.rejected_by_name = actor?.full_name || actor?.username || 'System';
      ret.rejected_at = new Date();
      ret.reject_reason = rejectReason;

      const saved = await retRepo.save(ret);
      saved.items = items;
      return saved;
    });

    await this.logActivity(
      'REJECT_SALES_RETURN',
      `Từ chối phiếu trả hàng ${rejected.return_code}: ${rejectReason}`,
      actor,
      rejected,
    );

    if (rejected.created_by_user_id) {
      await this.notifyUser(rejected.created_by_user_id, {
        title: 'Phiếu trả hàng bị từ chối',
        message: `Phiếu trả ${rejected.return_code} bị từ chối: ${rejectReason}`,
        link: `/orders?order=${rejected.sales_order_id}`,
      });
    }

    return rejected;
  }

  async cancelReturn(
    salesOrderId: number,
    returnId: number,
    dto: CancelSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    const cancelReason = (dto?.cancel_reason || '').trim();
    if (!cancelReason) {
      throw new BadRequestException('Vui lòng nhập lý do hủy phiếu trả hàng');
    }

    const cancelled = await this.runInTransaction(async (manager) => {
      const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
      const allocRepo = this.getRepo(
        SalesIssueAllocation,
        this.allocationRepo,
        manager,
      );
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );
      const lineRepo = this.getRepo(
        SalesReturnStockLine,
        this.stockLineRepo,
        manager,
      );

      await orderRepo.findOne({
        where: { id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      await allocRepo.find({
        where: { sales_order_id: salesOrderId },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });

      const ret = await retRepo.findOne({
        where: { id: returnId, sales_order_id: salesOrderId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(
          `Không tìm thấy phiếu trả #${returnId} của đơn #${salesOrderId}`,
        );
      }

      const cancellableStatuses: SalesReturnStatus[] = [
        'DRAFT',
        'PENDING_APPROVAL',
        'APPROVED',
      ];
      if (!cancellableStatuses.includes(ret.status)) {
        throw new ConflictException(
          `Không thể hủy phiếu trả hàng ở trạng thái ${ret.status}`,
        );
      }

      if (ret.status === 'APPROVED') {
        if (this.permCache) {
          await assertPermission(
            actor,
            this.permCache,
            'SALES_RETURN_APPROVE',
            'update',
            'Chỉ quản lý có quyền duyệt mới được hủy phiếu trả đã duyệt',
          );
        }

        const reservedLines = await lineRepo.find({
          where: { sales_return_id: ret.id, ledger_status: 'RESERVED' },
        });
        for (const line of reservedLines) {
          line.ledger_status = 'CANCELLED';
          line.note = `Hủy phiếu trả ${ret.return_code}: ${cancelReason}`;
        }
        if (reservedLines.length > 0) {
          await lineRepo.save(reservedLines);
        }
      }

      const items = await retItemRepo.find({
        where: { sales_return_id: ret.id },
      });

      ret.status = 'CANCELLED';
      ret.cancelled_by_user_id = actor?.id ?? actor?.userId ?? null;
      ret.cancelled_by_name = actor?.full_name || actor?.username || 'System';
      ret.cancelled_at = new Date();
      ret.cancel_reason = cancelReason;

      const saved = await retRepo.save(ret);
      saved.items = items;
      return saved;
    });

    await this.logActivity(
      'CANCEL_SALES_RETURN',
      `Hủy phiếu trả hàng ${cancelled.return_code}: ${cancelReason}`,
      actor,
      cancelled,
    );

    return cancelled;
  }

  async receiveReturn(
    returnId: number,
    dto: ReceiveSalesReturnDto,
    actor?: any,
  ): Promise<SalesReturn> {
    if (this.permCache) {
      await assertPermission(
        actor,
        this.permCache,
        'INVENTORY',
        'update',
        'Bạn không có quyền xác nhận nhập lại hàng trả (INVENTORY:update)',
      );
    }

    if (!this.inventoryService) {
      throw new BadRequestException(
        'InventoryService chưa sẵn sàng để nhập kho',
      );
    }

    const receiveKey = dto?.receive_request_key?.trim() || null;

    if (receiveKey) {
      const existingByKey = await this.returnRepo.findOne({
        where: { receive_request_key: receiveKey },
        relations: ['items'],
      });
      if (existingByKey) {
        if (
          existingByKey.id === returnId &&
          existingByKey.status === 'RECEIVED'
        ) {
          return existingByKey;
        }
        throw new ConflictException(
          'Khóa nhận kho (receive_request_key) đã được sử dụng cho phiếu khác',
        );
      }
    }

    const received = await this.runInTransaction((manager) =>
      this.receiveReturnInTransaction(returnId, dto, actor, manager, receiveKey),
    );

    await this.logActivity(
      'RECEIVE_SALES_RETURN',
      `Kho xác nhận nhập lại phiếu trả ${received.return_code} (Đơn ${received.order_code})`,
      actor,
      received,
    );

    const vatLinksList: SalesReturnVatLink[] =
      (received as any).vat_links || [];
    const hasIssuedVatWarning = vatLinksList.some(
      (v) => v.handling_status === 'NEEDS_ACTION',
    );
    const hasDraftVatWarning = vatLinksList.some(
      (v) => v.handling_status === 'DRAFT_NEEDS_UPDATE',
    );
    const vatSuffix = hasIssuedVatWarning
      ? ' [Cảnh báo VAT: Cần xử lý hóa đơn điều chỉnh/thay thế]'
      : hasDraftVatWarning
        ? ' [VAT nháp: Cần kiểm tra cập nhật/xóa nháp]'
        : '';

    await this.notifyPermissionHolders(
      'FINANCE',
      'update',
      {
        title: 'Hàng trả đã nhập kho — chờ xử lý tài chính',
        message: `Kho đã nhập lại hàng cho phiếu trả ${received.return_code} (Đơn ${received.order_code}).${vatSuffix}`,
        link: `/finance?tab=SALES_RETURNS`,
      },
      actor,
    );

    if (
      received.created_by_user_id &&
      received.created_by_user_id !== (actor?.id ?? actor?.userId)
    ) {
      await this.notifyUser(received.created_by_user_id, {
        title: 'Kho đã nhập lại hàng trả',
        message: `Phiếu trả ${received.return_code} (Đơn ${received.order_code}) đã được Kho xác nhận nhập lại.`,
        link: `/orders?order=${received.sales_order_id}`,
      });
    }

    return received;
  }

  private async receiveReturnInTransaction(
    returnId: number,
    dto: ReceiveSalesReturnDto,
    actor: any,
    manager: EntityManager,
    receiveKey: string | null = null,
    cogsReversalDate = todayVN(),
  ): Promise<SalesReturn> {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const allocRepo = this.getRepo(
      SalesIssueAllocation,
      this.allocationRepo,
      manager,
    );
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(
      SalesReturnItem,
      this.returnItemRepo,
      manager,
    );
    const orderItemRepo = this.getRepo(
      SalesOrderItem,
      this.orderItemRepo,
      manager,
    );
    const lineRepo = this.getRepo(
      SalesReturnStockLine,
      this.stockLineRepo,
      manager,
    );

    const initialHeader = await retRepo.findOne({ where: { id: returnId } });
    if (!initialHeader) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }

    // Khoá kỳ kế toán (ngày ghi đảo giá vốn) trước SO, cùng thứ tự với luồng ghi thu.
    await this.financeService?.lockTransactionPeriod(cogsReversalDate, manager);

    // Consistent lock order: AccountingPeriod -> SalesOrder -> SalesIssueAllocation -> SalesReturn -> InventoryStock
    const order = await orderRepo.findOne({
      where: { id: initialHeader.sales_order_id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new NotFoundException(
        `Đơn hàng #${initialHeader.sales_order_id} không tồn tại`,
      );
    }

    const orderAllocs = await allocRepo.find({
      where: { sales_order_id: order.id },
      order: { id: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });

    const ret = await retRepo.findOne({
      where: { id: returnId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ret) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }

    if (
      receiveKey &&
      ret.receive_request_key === receiveKey &&
      ret.status === 'RECEIVED'
    ) {
      ret.items = await retItemRepo.find({
        where: { sales_return_id: ret.id },
        order: { id: 'ASC' },
      });
      return ret;
    }

    if (ret.status !== 'APPROVED') {
      throw new ConflictException(
        `Chỉ được xác nhận nhập kho cho phiếu đã duyệt (hiện tại: ${ret.status})`,
      );
    }

    const items = await retItemRepo.find({
      where: { sales_return_id: ret.id },
      order: { id: 'ASC' },
    });
    const orderItems = await orderItemRepo.find({
      where: { order_id: order.id },
      order: { position: 'ASC', id: 'ASC' },
    });

    // Release this return's RESERVED lines first so availability check measures real remaining quota
    const reservedLines = await lineRepo.find({
      where: { sales_return_id: ret.id, ledger_status: 'RESERVED' },
    });
    for (const line of reservedLines) {
      line.ledger_status = 'RELEASED';
      line.note = `Giải phóng giữ chỗ khi Kho xác nhận nhập phiếu ${ret.return_code}`;
    }
    if (reservedLines.length > 0) {
      await lineRepo.save(reservedLines);
    }

    const receiveOverrideByKey = new Map<
      string,
      NonNullable<ReceiveSalesReturnDto['items']>[number]
    >();
    if (Array.isArray(dto?.items)) {
      for (const rItem of dto.items) {
        if (rItem.id) receiveOverrideByKey.set(`ID:${rItem.id}`, rItem);
        if (rItem.issue_group_key) {
          receiveOverrideByKey.set(`KEY:${rItem.issue_group_key}`, rItem);
        }
      }
    }

    const allocsByGroup = new Map<string, SalesIssueAllocation[]>();
    for (const a of orderAllocs) {
      const gKey = a.issue_group_key || `ALLOC:${a.id}`;
      const list = allocsByGroup.get(gKey) || [];
      list.push(a);
      allocsByGroup.set(gKey, list);
    }

    const soItemById = new Map(orderItems.map((oi) => [oi.id, oi]));
    const pricingTargets = buildOrderItemPricingTargets(order, orderItems);
    const cumulativeMap = await this.loadCumulativeReturnedByOrderItem(
      order.id,
      ret.id,
      manager,
    );
    const actorName = actor?.full_name || actor?.username || 'Kho';

    let totalReceivedQty = 0;
    let totalReceivedAmount = 0;
    let totalReversedCost = 0;

    const receivableEntries: Array<{
      item: SalesReturnItem;
      recvQty: number;
      qualityStatus: SalesReturnQualityStatus;
      targetWh: string;
      lotCode: string | null;
      breakdown: Awaited<ReturnType<SalesReturnSourceService['calculateReturnCostReversal']>>;
    }> = [];
    const whCodesToLock: string[] = [];
    const masterTargetsToLock: MasterLockTarget[] = [];
    const stockTargetsToLock: StockLockTarget[] = [];

    for (const item of items) {
      const ov = receiveOverrideByKey.get(`ID:${item.id}`) ||
        receiveOverrideByKey.get(`KEY:${item.issue_group_key}`);

      const recvQty = round2(
        ov !== undefined
          ? Number(ov.received_quantity || 0)
          : Number(item.approved_quantity || 0),
      );

      if (recvQty < 0) {
        throw new BadRequestException(
          `Số lượng thực nhận cho ${item.sku} không được âm`,
        );
      }
      if (recvQty > Number(item.approved_quantity) + EPSILON) {
        throw new BadRequestException(
          `Số lượng thực nhận cho ${item.sku} (${recvQty}) không được vượt quá số đã duyệt (${item.approved_quantity})`,
        );
      }
      if (
        recvQty > 0 &&
        item.is_combo &&
        Math.abs(recvQty - Math.round(recvQty)) > EPSILON
      ) {
        throw new BadRequestException(
          `Sản phẩm combo ${item.sku} phải nhập lại theo bộ nguyên`,
        );
      }

      const qualityStatus = this.validateQualityStatus(
        ov?.quality_status || item.quality_status,
      );
      const targetWh = this.resolveTargetWarehouse(
        qualityStatus,
        ov?.target_warehouse_code ||
          (ov?.quality_status && ov.quality_status !== item.quality_status
            ? undefined
            : item.target_warehouse_code),
      );

      const groupAllocs = allocsByGroup.get(item.issue_group_key) || [];
      const sourceLotCodes = Array.from(
        new Set(
          groupAllocs
            .map((a) => a.lot_code)
            .filter((l): l is string => Boolean(l && l.trim())),
        ),
      );
      let lotCode =
        ov?.lot_code !== undefined
          ? ov.lot_code?.trim() || null
          : item.lot_code;
      if (recvQty > 0 && sourceLotCodes.length === 1) {
        if (lotCode && lotCode !== sourceLotCodes[0]) {
          throw new BadRequestException(
            `Lô thực nhận (${lotCode}) không khớp lô xuất gốc (${sourceLotCodes[0]}) cho ${item.sku}`,
          );
        }
        if (!lotCode) lotCode = sourceLotCodes[0];
      }

      item.quality_status = qualityStatus;
      item.target_warehouse_code = targetWh;
      item.lot_code = lotCode;
      item.received_quantity = recvQty;

      if (recvQty <= 0) {
        item.discount_amount = 0;
        item.pre_tax_amount = 0;
        item.vat_amount = 0;
        item.line_total = 0;
        item.reversed_cost_amount = 0;
        continue;
      }

      totalReceivedQty = round2(totalReceivedQty + recvQty);

      // Compute exact reversal cost breakdown and validate quota before locking inventory
      const breakdown = await this.sourceService.calculateReturnCostReversal(
        {
          salesOrderId: order.id,
          issueGroupKey: item.issue_group_key,
          returnSoldQuantity: recvQty,
          includeReservedInAvailability: true,
        },
        manager,
      );

      for (const comp of breakdown.components) {
        if (!comp.component_product_id) {
          throw new BadRequestException(
            `Nguồn xuất ${item.sku} (${comp.component_sku}) thiếu mã sản phẩm để nhập kho`,
          );
        }
        whCodesToLock.push(targetWh);
        masterTargetsToLock.push({
          itemType: 'PRODUCT',
          itemId: comp.component_product_id,
        });
        stockTargetsToLock.push({
          warehouseCode: targetWh,
          itemType: 'PRODUCT',
          itemId: comp.component_product_id,
        });
      }

      receivableEntries.push({
        item,
        recvQty,
        qualityStatus,
        targetWh,
        lotCode,
        breakdown,
      });
    }

    if (totalReceivedQty <= EPSILON) {
      throw new BadRequestException(
        'Tổng số lượng thực nhận phải lớn hơn 0 (nếu không nhận hàng, vui lòng hủy phiếu)',
      );
    }

    // Tiền-khoá theo thứ tự chuẩn: Warehouse (ASC) -> Master (MATERIAL -> PRODUCT, id ASC) -> InventoryStock (ASC)
    const sortedWhCodes = Array.from(new Set(whCodesToLock)).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    for (const whCode of sortedWhCodes) {
      if (this.inventoryService?.assertWarehouseInTx) {
        await this.inventoryService.assertWarehouseInTx(whCode, 'PRODUCT', manager);
      } else {
        await lockWarehousesInOrder([whCode], manager);
      }
    }
    if (masterTargetsToLock.length > 0) {
      if (this.inventoryService?.lockMastersInOrder) {
        await this.inventoryService.lockMastersInOrder(masterTargetsToLock, manager);
      } else {
        await lockMastersInOrder(masterTargetsToLock, manager);
      }
    }
    if (stockTargetsToLock.length > 0) {
      if (this.inventoryService?.lockStocksInOrder) {
        await this.inventoryService.lockStocksInOrder(stockTargetsToLock, manager);
      } else {
        await lockStocksInOrder(stockTargetsToLock, manager);
      }
    }

    for (const entry of receivableEntries) {
      const { item, recvQty, qualityStatus, targetWh, lotCode, breakdown } = entry;
      const stockHistoryIdsByAllocationId: Record<number, number | null> = {};
      for (const comp of breakdown.components) {
        const history = await this.inventoryService!.adjustStock(
          'IMPORT',
          'PRODUCT',
          comp.component_product_id!,
          comp.return_component_quantity,
          ret.return_code,
          `Nhập lại hàng khách trả ${ret.return_code} (Đơn ${order.order_code} - ${qualityStatus})`,
          targetWh,
          actorName,
          manager,
        );
        stockHistoryIdsByAllocationId[comp.allocation_id] =
          (history as any)?.id ?? null;
      }

      await this.sourceService.recordReturnStockLines(manager, {
        salesOrderId: order.id,
        issueGroupKey: item.issue_group_key,
        returnSoldQuantity: recvQty,
        ledgerStatus: 'RECEIVED',
        salesReturnId: ret.id,
        salesReturnItemId: item.id,
        targetWarehouseCode: targetWh,
        qualityStatus,
        lotCode,
        stockHistoryIdsByAllocationId,
        note:
          dto?.note?.trim() ||
          `Kho xác nhận nhập lại phiếu trả ${ret.return_code}`,
      });

      const soItem = item.sales_order_item_id
        ? soItemById.get(item.sales_order_item_id) || null
        : orderItems.find((oi) => oi.sku === item.sku) || null;
      const pricing = this.computeLinePricing(
        order,
        orderItems,
        soItem,
        recvQty,
        pricingTargets,
        cumulativeMap,
      );

      item.discount_amount = pricing.discount_amount;
      item.pre_tax_amount = pricing.pre_tax_amount;
      item.vat_amount = pricing.vat_amount;
      item.line_total = pricing.line_total;
      item.reversed_cost_amount = breakdown.reversed_cost_total;

      totalReceivedAmount = round2(totalReceivedAmount + pricing.line_total);
      totalReversedCost = round2(
        totalReversedCost + breakdown.reversed_cost_total,
      );
    }

    await retItemRepo.save(items);

    ret.status = 'RECEIVED';
    ret.receive_request_key = receiveKey;
    ret.received_by_user_id = actor?.id ?? actor?.userId ?? null;
    ret.received_by_name = actorName;
    ret.received_at = new Date();
    ret.receive_note = dto?.note?.trim() || null;
    ret.total_received_amount = totalReceivedAmount;
    ret.total_reversed_cost = totalReversedCost;

    const saved = await retRepo.save(ret);
    saved.items = items;

    // Trả toàn bộ đơn → hoàn lượt khuyến mãi (order đã khoá FOR UPDATE; idempotent)
    await releasePromotionUsageIfFullyReturned(order, manager);

    // Task 3 (2): Record non-cash COGS reversal transaction from snapshot
    if (totalReversedCost > 0 && this.financeService) {
      await this.financeService.createTransaction(
        {
          date: cogsReversalDate,
          type: 'INCOME',
          status: 'COMPLETED',
          amount: totalReversedCost,
          reference_code: saved.return_code,
          reference_type: 'SALES_RETURN_COGS_REVERSAL',
          description: `[ĐẢO GIÁ VỐN - PHI TIỀN MẶT] Nhập lại hàng trả ${saved.return_code} (Đơn ${order.order_code})`,
          partner_name: order.customer_name || 'Khách lẻ',
          allocations: [
            {
              refCode: order.order_code,
              returnCode: saved.return_code,
              returnId: saved.id,
              amount: totalReversedCost,
              nonCash: true,
            },
          ],
          is_accounting: false,
        },
        manager,
      );
    }

    // Task 3 (3): Detect VAT invoices on order & flag for accountant (never auto-publish)
    const createdVatLinks = await this.detectAndCreateVatLinksForReturn(
      order,
      saved,
      items,
      manager,
    );
    (saved as any).vat_links = createdVatLinks;

    if (
      this.financeService &&
      typeof this.financeService.syncSOPaymentStatus === 'function'
    ) {
      await this.financeService.syncSOPaymentStatus(order.order_code, manager);
    }

    return saved;
  }

  private normalizeVatInvoices(data: any): VatInvoiceRecord[] {
    if (!data) return [];
    const list = Array.isArray(data)
      ? data
      : typeof data === 'object' && data.ikey
        ? [data]
        : [];
    return list.filter((inv) => inv && inv.ikey);
  }

  private async detectAndCreateVatLinksForReturn(
    order: SalesOrder,
    ret: SalesReturn,
    items: SalesReturnItem[],
    manager: EntityManager,
  ): Promise<SalesReturnVatLink[]> {
    const vatLinkRepo = this.getOptionalRepo(
      SalesReturnVatLink,
      this.vatLinkRepo,
      manager,
    );
    if (!vatLinkRepo) return [];

    const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
    if (invoices.length === 0) return [];

    const receivedItems = items.filter(
      (it) => round2(Number(it.received_quantity || 0)) > EPSILON,
    );
    if (receivedItems.length === 0) return [];

    const existingLinks = await vatLinkRepo.find({
      where: { sales_return_id: ret.id },
    });
    const existingKeys = new Set(existingLinks.map((l) => l.link_key));
    const toCreate: SalesReturnVatLink[] = [];

    for (const inv of invoices) {
      const invStatus = Number(inv.invoiceStatus ?? 0);
      // 5 = Cancelled, 3 = Already replaced
      if (invStatus === 5 || invStatus === 3) continue;

      const invItems = Array.isArray(inv.items) ? inv.items : [];
      const matchedItems =
        invItems.length > 0
          ? receivedItems.filter((retItem) =>
              invItems.some((ii) => {
                if (ii.sku && retItem.sku) {
                  return (
                    String(ii.sku).trim().toUpperCase() ===
                    String(retItem.sku).trim().toUpperCase()
                  );
                }
                if (ii.productName && retItem.product_name) {
                  return (
                    String(ii.productName).trim().toLowerCase() ===
                    String(retItem.product_name).trim().toLowerCase()
                  );
                }
                return false;
              }),
            )
          : receivedItems;

      if (matchedItems.length === 0) continue;

      const linkKey = `VAT:${ret.id}:${inv.ikey}`;
      if (existingKeys.has(linkKey)) continue;
      existingKeys.add(linkKey);

      const preTax = round2(
        matchedItems.reduce(
          (sum, it) => sum + Number(it.pre_tax_amount || 0),
          0,
        ),
      );
      const vatAmt = round2(
        matchedItems.reduce((sum, it) => sum + Number(it.vat_amount || 0), 0),
      );
      const totalAmt = round2(
        matchedItems.reduce((sum, it) => sum + Number(it.line_total || 0), 0),
      );

      const linkType = invStatus === 0 ? 'DRAFT' : 'ISSUED';
      const handlingStatus: SalesReturnVatHandlingStatus =
        linkType === 'DRAFT' ? 'DRAFT_NEEDS_UPDATE' : 'NEEDS_ACTION';

      toCreate.push(
        vatLinkRepo.create({
          sales_return_id: ret.id,
          sales_order_id: order.id,
          original_ikey: inv.ikey,
          original_invoice_no: inv.invoiceNo || null,
          original_invoice_status: invStatus,
          link_type: linkType,
          handling_status: handlingStatus,
          action_type: null,
          returned_pre_tax_amount: preTax,
          returned_vat_amount: vatAmt,
          returned_total_amount: totalAmt,
          link_key: linkKey,
          note:
            linkType === 'ISSUED'
              ? `Hóa đơn VAT ${inv.invoiceNo || inv.ikey} đã phát hành — cần lập hóa đơn điều chỉnh hoặc thay thế trên EasyInvoice`
              : `Hóa đơn VAT nháp ${inv.ikey} — cần cập nhật hoặc xóa nháp theo số lượng còn lại`,
        }),
      );
    }

    if (toCreate.length === 0) return existingLinks;
    const saved = await vatLinkRepo.save(toCreate);
    return [...existingLinks, ...saved];
  }

  private async enrichReturnsWithAccountingData(
    returns: SalesReturn[],
    manager?: EntityManager,
  ): Promise<SalesReturn[]> {
    if (!returns || returns.length === 0) return returns;
    const settlementRepo = this.getOptionalRepo(
      SalesReturnSettlement,
      this.settlementRepo,
      manager,
    );
    const vatLinkRepo = this.getOptionalRepo(
      SalesReturnVatLink,
      this.vatLinkRepo,
      manager,
    );
    if (!settlementRepo && !vatLinkRepo) return returns;

    const returnIds = returns.map((r) => r.id);
    const [settlements, vatLinks] = await Promise.all([
      settlementRepo
        ? settlementRepo.find({
            where: { sales_return_id: In(returnIds) },
            order: { id: 'ASC' },
          })
        : Promise.resolve([]),
      vatLinkRepo
        ? vatLinkRepo.find({
            where: { sales_return_id: In(returnIds) },
            order: { id: 'ASC' },
          })
        : Promise.resolve([]),
    ]);

    const settlementsByRet = new Map<number, SalesReturnSettlement[]>();
    for (const s of settlements) {
      const list = settlementsByRet.get(s.sales_return_id) || [];
      list.push(s);
      settlementsByRet.set(s.sales_return_id, list);
    }
    const vatByRet = new Map<number, SalesReturnVatLink[]>();
    for (const v of vatLinks) {
      const list = vatByRet.get(v.sales_return_id) || [];
      list.push(v);
      vatByRet.set(v.sales_return_id, list);
    }

    for (const ret of returns) {
      const retSettlements = settlementsByRet.get(ret.id) || [];
      const retVatLinks = vatByRet.get(ret.id) || [];
      const settledList = retSettlements.filter((s) => s.status === 'SETTLED');
      const settledAmt = round2(
        settledList.reduce((sum, s) => sum + Number(s.amount || 0), 0),
      );
      const receivableOffsetAmt = round2(
        settledList.reduce(
          (sum, s) => sum + Number(s.receivable_offset_amount || 0),
          0,
        ),
      );
      const hasPendingVat = retVatLinks.some((v) =>
        ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(
          v.handling_status,
        ),
      );
      (ret as any).settlements = retSettlements;
      (ret as any).vat_links = retVatLinks;
      (ret as any).settlement_status =
        settledList.length > 0 ? 'SETTLED' : 'UNSETTLED';
      (ret as any).settled_amount = settledAmt;
      (ret as any).receivable_offset_amount = receivableOffsetAmt;
      (ret as any).has_pending_vat = hasPendingVat;
      (ret as any).can_credit_customer = Boolean(ret.customer_id);
    }

    return returns;
  }

  private async listQuery(filters?: SalesReturnFilters, actor?: ScopeActor | null) {
    const qb = this.returnRepo.createQueryBuilder('sr');

    if (filters?.status && filters.status !== 'ALL') {
      qb.andWhere('sr.status = :status', { status: filters.status });
    }
    if (filters?.statuses?.length) {
      qb.andWhere('sr.status IN (:...filterStatuses)', { filterStatuses: filters.statuses });
    }
    if (filters?.sales_order_id) {
      qb.andWhere('sr.sales_order_id = :soId', { soId: filters.sales_order_id });
    }
    if (filters?.search && filters.search.trim()) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      qb.andWhere(
        '(LOWER(sr.return_code) LIKE :q OR LOWER(sr.order_code) LIKE :q OR LOWER(COALESCE(sr.customer_name, \'\')) LIKE :q)',
        { q },
      );
    }

    const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'owner') : null;
    if (scope) {
      qb.innerJoin('sales_orders', 'owner', 'owner.id = sr.sales_order_id')
        .andWhere(scope.sql, scope.parameters);
    }
    return qb;
  }

  async countAll(filters?: SalesReturnFilters, actor?: ScopeActor | null) {
    const qb = await this.listQuery(filters, actor);
    return { count: await qb.getCount() };
  }

  async listAll(filters?: SalesReturnFilters, actor?: ScopeActor | null): Promise<SalesReturn[]> {
    const qb = await this.listQuery(filters, actor);
    const list = await qb
      .leftJoinAndSelect('sr.items', 'items')
      .orderBy('sr.created_at', 'DESC')
      .addOrderBy('items.id', 'ASC')
      .getMany();
    return this.enrichReturnsWithAccountingData(list);
  }

  async listAllLimited(filters?: SalesReturnFilters, actor?: ScopeActor | null) {
    const limit = SALES_RETURN_LIST_LIMIT;
    const total = await (await this.listQuery(filters, actor)).getCount();
    const openStatuses = filters?.statuses?.length
      ? SALES_RETURN_OPEN_STATUSES.filter((st) => filters.statuses!.includes(st))
      : SALES_RETURN_OPEN_STATUSES;
    const open = openStatuses.length === 0 ? [] : await (await this.listQuery(filters, actor))
      .andWhere('sr.status IN (:...openStatuses)', { openStatuses })
      .select(['sr.id', 'sr.created_at'])
      .orderBy('sr.created_at', 'DESC')
      .addOrderBy('sr.id', 'DESC')
      .getMany();
    const take = limit - open.length;
    const closed = take > 0
      ? await (await this.listQuery(filters, actor))
          .andWhere('sr.status NOT IN (:...openStatuses)', { openStatuses: SALES_RETURN_OPEN_STATUSES })
          .select(['sr.id', 'sr.created_at'])
          .orderBy('sr.created_at', 'DESC')
          .addOrderBy('sr.id', 'DESC')
          .take(take)
          .getMany()
      : [];
    const ids = [...open, ...closed].map((r) => r.id);
    if (!ids.length) return { items: [], total, limit, truncated: false };
    const rows = await this.returnRepo.createQueryBuilder('sr')
      .leftJoinAndSelect('sr.items', 'items')
      .where('sr.id IN (:...ids)', { ids })
      .orderBy('sr.created_at', 'DESC')
      .addOrderBy('sr.id', 'DESC')
      .addOrderBy('items.id', 'ASC')
      .getMany();
    const items = await this.enrichReturnsWithAccountingData(rows);
    return { items, total, limit, truncated: items.length < total };
  }

  private async financeQuery(
    filters: Pick<SalesReturnFilters, 'status' | 'search'> | undefined,
    actor: ScopeActor | null | undefined,
    options: FindManyOptions<SalesReturn>,
  ) {
    const allowedStatuses: SalesReturnStatus[] =
      filters?.status && filters.status !== 'ALL'
        ? [filters.status as SalesReturnStatus]
        : ['RECEIVED', 'COMPLETED'];

    const criteria = { ...options, where: { status: In(allowedStatuses) } };
    const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'owner') : null;
    const scoped = scope
      ? this.returnRepo.createQueryBuilder('sr').setFindOptions(criteria)
        .innerJoin('sales_orders', 'owner', 'owner.id = sr.sales_order_id')
        .andWhere(scope.sql, scope.parameters)
      : null;
    return { criteria, scoped };
  }

  private filterFinanceReturns(list: SalesReturn[], search?: string) {
    const q = search?.trim().toLowerCase();
    return q ? list.filter((r) =>
      r.return_code?.toLowerCase().includes(q) ||
      r.order_code?.toLowerCase().includes(q) ||
      (r.customer_name || '').toLowerCase().includes(q),
    ) : list;
  }

  async countForFinance(filters?: Pick<SalesReturnFilters, 'status' | 'search'>, actor?: ScopeActor | null) {
    const search = filters?.search?.trim();
    const { criteria, scoped } = await this.financeQuery(filters, actor, search
      ? { select: ['id', 'return_code', 'order_code', 'customer_name'] }
      : {});
    if (!search) {
      return { count: scoped ? await scoped.getCount() : await this.returnRepo.count(criteria) };
    }
    // Preserve literal substring matching (including % and _) without loading items.
    const rows = scoped ? await scoped.getMany() : await this.returnRepo.find(criteria);
    return { count: this.filterFinanceReturns(rows, search).length };
  }

  async listForFinance(filters?: Pick<SalesReturnFilters, 'status' | 'search'>, actor?: ScopeActor | null): Promise<SalesReturn[]> {
    const { criteria, scoped } = await this.financeQuery(filters, actor, {
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
    const list = scoped ? await scoped.getMany() : await this.returnRepo.find(criteria);
    return this.enrichReturnsWithAccountingData(this.filterFinanceReturns(list, filters?.search));
  }

  /**
   * Finance list capped at SALES_RETURN_LIST_LIMIT rows. Returns that are not yet refunded/settled
   * or still have pending VAT work are never cut; the rest is filled with the newest ones.
   */
  async listForFinanceLimited(filters?: Pick<SalesReturnFilters, 'status' | 'search'>, actor?: ScopeActor | null) {
    const limit = SALES_RETURN_LIST_LIMIT;
    const { criteria, scoped } = await this.financeQuery(filters, actor, {
      select: ['id', 'status', 'created_at', 'return_code', 'order_code', 'customer_name'],
      order: { created_at: 'DESC', id: 'DESC' },
    });
    const rawRows = scoped ? await scoped.getMany() : await this.returnRepo.find(criteria);
    const light = this.filterFinanceReturns(rawRows, filters?.search);
    const total = light.length;
    if (!total) return { items: [], total, limit, truncated: false };

    const ids = light.map((r) => r.id);
    const settlementRepo = this.getOptionalRepo(SalesReturnSettlement, this.settlementRepo);
    const vatLinkRepo = this.getOptionalRepo(SalesReturnVatLink, this.vatLinkRepo);
    const [settlements, vatLinks] = await Promise.all([
      settlementRepo ? settlementRepo.find({ where: { sales_return_id: In(ids) } }) : Promise.resolve(null),
      vatLinkRepo ? vatLinkRepo.find({ where: { sales_return_id: In(ids) } }) : Promise.resolve([]),
    ]);
    const settled = new Set<number>(
      (settlements ?? []).filter((s) => s.status === 'SETTLED').map((s) => s.sales_return_id),
    );
    const pendingVat = new Set<number>(
      vatLinks
        .filter((v) => ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(v.handling_status))
        .map((v) => v.sales_return_id),
    );
    const isOpen = (r: SalesReturn) => settlements === null || r.status === 'RECEIVED' || !settled.has(r.id) || pendingVat.has(r.id);
    const open = light.filter(isOpen);
    const closed = light.filter((r) => !isOpen(r)).slice(0, Math.max(0, limit - open.length));
    const keep = [...open, ...closed];
    const keepIds = keep.map((r) => r.id);
    const rows = await this.returnRepo.find({
      where: { id: In(keepIds) },
      relations: ['items'],
      order: { created_at: 'DESC', id: 'DESC' },
    });
    const items = await this.enrichReturnsWithAccountingData(rows);
    return { items, total, limit, truncated: items.length < total };
  }

  async listByOrder(salesOrderId: number): Promise<SalesReturn[]> {
    const list = await this.returnRepo.find({
      where: { sales_order_id: salesOrderId },
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
    return this.enrichReturnsWithAccountingData(list);
  }

  async getDetail(
    returnId: number,
    salesOrderId?: number,
  ): Promise<SalesReturn> {
    const where: any = { id: returnId };
    if (salesOrderId !== undefined) {
      where.sales_order_id = salesOrderId;
    }
    const found = await this.returnRepo.findOne({
      where,
      relations: ['items', 'sales_order'],
    });
    if (!found) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }
    await this.enrichReturnsWithAccountingData([found]);
    return found;
  }

  private async getOrderIncomeTransactions(
    orderCode: string,
    manager?: EntityManager,
  ): Promise<any[]> {
    if (!this.financeService) return [];
    const txs = await this.financeService.getTransactionsByRefCodes(
      [orderCode],
      manager,
      { includeOrderAllocations: true },
    );
    return (txs || []).filter(
      (t: any) =>
        t &&
        t.type === 'INCOME' &&
        t.status === 'COMPLETED' &&
        t.reference_type !== 'SALES_RETURN_COGS_REVERSAL',
    );
  }

  private async computeAccountingSummaryWithManager(
    returnId: number,
    manager?: EntityManager,
  ) {
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const retItemRepo = this.getRepo(
      SalesReturnItem,
      this.returnItemRepo,
      manager,
    );
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const allocRepo = this.getRepo(
      SalesIssueAllocation,
      this.allocationRepo,
      manager,
    );
    const settlementRepo = this.getOptionalRepo(
      SalesReturnSettlement,
      this.settlementRepo,
      manager,
    );
    const vatLinkRepo = this.getOptionalRepo(
      SalesReturnVatLink,
      this.vatLinkRepo,
      manager,
    );

    const ret = await retRepo.findOne({ where: { id: returnId } });
    if (!ret) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }
    const items = await retItemRepo.find({
      where: { sales_return_id: ret.id },
      order: { id: 'ASC' },
    });
    const order = await orderRepo.findOne({
      where: { id: ret.sales_order_id },
      relations: ['customer', 'items'],
    });
    if (!order) {
      throw new NotFoundException(
        `Đơn hàng #${ret.sales_order_id} không tồn tại`,
      );
    }

    const groupKeys = Array.from(
      new Set(items.map((i) => i.issue_group_key).filter(Boolean)),
    );
    const allocs =
      groupKeys.length > 0
        ? await allocRepo.find({
            where: {
              sales_order_id: order.id,
              issue_group_key: In(groupKeys),
            },
          })
        : [];
    const cogsNeedsReconciliation = allocs.some(
      (a) => a.reconciliation_status === 'NEEDS_RECONCILIATION',
    );

    const [
      allOrderReturns,
      allOrderSettlements,
      retVatLinks,
      incomeTxs,
      allRefTxs,
    ] = await Promise.all([
      retRepo.find({
        where: {
          sales_order_id: order.id,
          status: In(['RECEIVED', 'COMPLETED'] as SalesReturnStatus[]),
        },
      }),
      settlementRepo
        ? settlementRepo.find({
            where: { sales_order_id: order.id, status: 'SETTLED' },
            order: { id: 'ASC' },
          })
        : Promise.resolve([]),
      vatLinkRepo
        ? vatLinkRepo.find({
            where: { sales_return_id: ret.id },
            order: { id: 'ASC' },
          })
        : Promise.resolve([]),
      this.getOrderIncomeTransactions(order.order_code, manager),
      this.financeService
        ? this.financeService.getTransactionsByRefCodes(
            [order.order_code],
            manager,
            { includeOrderAllocations: true },
          )
        : Promise.resolve([]),
    ]);

    const retSettlements = allOrderSettlements.filter(
      (s) => s.sales_return_id === ret.id,
    );
    const otherSettled = allOrderSettlements.filter(
      (s) => s.sales_return_id !== ret.id,
    );

    const settledByOriginalTx = new Map<number, number>();
    for (const s of allOrderSettlements) {
      if (s.original_transaction_id) {
        settledByOriginalTx.set(
          s.original_transaction_id,
          round2(
            (settledByOriginalTx.get(s.original_transaction_id) || 0) +
              Number(s.amount || 0),
          ),
        );
      }
    }
    const overpaymentBreakdown =
      this.financeService &&
      typeof this.financeService.getOrderOverpaymentCreditedBreakdown ===
        'function'
        ? await this.financeService.getOrderOverpaymentCreditedBreakdown(
            order,
            manager,
            {
              receiptTxIds: incomeTxs
                .map((t: any) => Number(t.id))
                .filter(Boolean),
              excludeCreditIds: allOrderSettlements
                .map((s) => Number(s.customer_credit_id))
                .filter(Boolean),
            },
          )
        : { total: 0, byTransactionId: new Map<number, number>() };
    for (const [txId, creditAmt] of overpaymentBreakdown.byTransactionId.entries()) {
      settledByOriginalTx.set(
        txId,
        round2((settledByOriginalTx.get(txId) || 0) + creditAmt),
      );
    }

    const originalReceipts: ReceiptRefundableSnapshot[] = incomeTxs
      .slice()
      .sort((a: any, b: any) => Number(a.id || 0) - Number(b.id || 0))
      .map((tx: any) => {
        const txAmt = round2(getOrderAllocatedAmount(tx, order.order_code));
        const used = round2(settledByOriginalTx.get(tx.id) || 0);
        const rem = round2(Math.max(0, txAmt - used));
        return {
          transaction_id: tx.id,
          date: tx.date || null,
          amount: txAmt,
          already_settled_amount: used,
          remaining_refundable_amount: rem,
          detected_method: extractTransactionPaymentMethod(tx),
          description: tx.description || '',
        };
      })
      .filter((r) => r.amount > 0);

    const grossPaid = round2(
      originalReceipts.reduce((sum, r) => sum + r.amount, 0),
    );
    const prevReturnedAmount = round2(
      allOrderReturns
        .filter((r) => r.id !== ret.id)
        .reduce((sum, r) => sum + Number(r.total_received_amount || 0), 0),
    );
    const prevReturnSettled = round2(
      otherSettled.reduce((sum, s) => sum + Number(s.amount || 0), 0),
    );
    const directRefundTxAmount = round2(
      (allRefTxs || [])
        .filter(
          (t: any) =>
            t.type === 'EXPENSE' &&
            t.status === 'COMPLETED' &&
            t.reference_type === 'SALES_REFUND',
        )
        .reduce(
          (sum: number, t: any) =>
            sum + getOrderAllocatedAmount(t, order.order_code),
          0,
        ),
    );
    const prevRefundedOrCredited = round2(
      prevReturnSettled + directRefundTxAmount + overpaymentBreakdown.total,
    );

    const thisReturnValue = round2(
      ret.status === 'RECEIVED' || ret.status === 'COMPLETED'
        ? Number(ret.total_received_amount || 0)
        : Number(ret.total_requested_amount || 0),
    );

    const balance = computeOrderSettlementBalance({
      orderTotalAmount: Number(order.total_amount || 0),
      grossPaid,
      previousReturnedAmount: prevReturnedAmount,
      previousRefundedOrCredited: prevRefundedOrCredited,
      thisReturnAmount: thisReturnValue,
    });

    const isSettled = retSettlements.length > 0;
    const settledAmount = round2(
      retSettlements.reduce((sum, s) => sum + Number(s.amount || 0), 0),
    );
    const hasPendingVat = retVatLinks.some((v) =>
      ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(
        v.handling_status,
      ),
    );

    return {
      return_id: ret.id,
      return_code: ret.return_code,
      status: ret.status,
      sales_order_id: order.id,
      order_code: order.order_code,
      order_source: order.order_source || 'ERP',
      customer_id: order.customer_id ?? null,
      customer_name: order.customer?.name || order.customer_name || 'Khách lẻ',
      can_credit_customer: Boolean(order.customer_id),
      total_received_amount: round2(Number(ret.total_received_amount || 0)),
      total_reversed_cost: round2(Number(ret.total_reversed_cost || 0)),
      cogs_needs_reconciliation: cogsNeedsReconciliation,
      order_total_amount: round2(Number(order.total_amount || 0)),
      order_gross_paid: grossPaid,
      order_previous_returned_amount: prevReturnedAmount,
      order_previous_refunded_or_credited: prevRefundedOrCredited,
      order_net_paid_before_this: balance.order_net_paid_before_this,
      unpaid_receivable_before_this: balance.unpaid_receivable_before_this,
      receivable_offset_amount: isSettled
        ? round2(
            retSettlements.reduce(
              (sum, s) => sum + Number(s.receivable_offset_amount || 0),
              0,
            ),
          )
        : balance.receivable_offset_amount,
      max_refundable_amount: isSettled ? 0 : balance.max_refundable_amount,
      suggested_refund_amount: isSettled ? 0 : balance.max_refundable_amount,
      settlement_status: isSettled ? 'SETTLED' : 'UNSETTLED',
      settled_amount: settledAmount,
      original_receipts: originalReceipts,
      settlements: retSettlements,
      vat_links: retVatLinks,
      has_pending_vat: hasPendingVat,
      items,
    };
  }

  async getAccountingSummary(returnId: number) {
    return this.computeAccountingSummaryWithManager(returnId);
  }

  async settleReturn(
    returnId: number,
    dto: SettleSalesReturnDto,
    actor?: any,
  ) {
    if (this.permCache) {
      await assertPermission(
        actor,
        this.permCache,
        'FINANCE',
        'update',
        'Bạn không có quyền xác nhận hoàn tiền / ghi có phiếu trả hàng (FINANCE:update)',
      );
    }

    const requestKey = dto?.request_key?.trim() || null;
    if (requestKey && this.settlementRepo) {
      const existingByKey = await this.settlementRepo.findOne({
        where: { request_key: requestKey },
      });
      if (existingByKey) {
        if (existingByKey.sales_return_id === returnId) {
          return this.computeAccountingSummaryWithManager(returnId);
        }
        throw new ConflictException(
          'Khóa yêu cầu thanh toán (request_key) đã được sử dụng cho phiếu trả khác',
        );
      }
    }

    const result = await this.runInTransaction((manager) =>
      this.settleReturnInTransaction(returnId, dto, actor, manager, requestKey),
    );

    await this.logActivity(
      'SETTLE_SALES_RETURN',
      `Kế toán xác nhận ${dto.settlement_type} cho phiếu trả ${result.return_code} (${result.settled_amount.toLocaleString()}đ)`,
      actor,
      {
        id: result.return_id,
        return_code: result.return_code,
        sales_order_id: result.sales_order_id,
        order_code: result.order_code,
        status: result.status,
      },
    );

    return result;
  }

  private async settleReturnInTransaction(
    returnId: number,
    dto: SettleSalesReturnDto,
    actor: any,
    manager: EntityManager,
    requestKey: string | null = null,
    refundDate = todayVN(),
    posRefund?: { shift: PosShift; receiptIds: Set<number> },
  ) {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const settlementRepo = this.getRepo(
      SalesReturnSettlement,
      this.settlementRepo!,
      manager,
    );
    const vatLinkRepo = this.getOptionalRepo(
      SalesReturnVatLink,
      this.vatLinkRepo,
      manager,
    );

    const initialRet = await retRepo.findOne({ where: { id: returnId } });
    if (!initialRet) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }

    if (dto?.settlement_type === 'REFUND') {
      await this.financeService?.lockTransactionPeriod(refundDate, manager);
    }

    // Consistent lock order: AccountingPeriod -> SalesOrder -> SalesReturn
    const order = await orderRepo.findOne({
      where: { id: initialRet.sales_order_id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!order) {
      throw new NotFoundException(
        `Đơn hàng #${initialRet.sales_order_id} không tồn tại`,
      );
    }

    const ret = await retRepo.findOne({
      where: { id: returnId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!ret) {
      throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
    }

    const existingSettlements = await settlementRepo.find({
      where: { sales_return_id: ret.id, status: 'SETTLED' },
    });
    if (requestKey) {
      const matchedReq = existingSettlements.find(
        (s) => s.request_key === requestKey,
      );
      if (matchedReq) {
        return this.computeAccountingSummaryWithManager(ret.id, manager);
      }
    }
    if (existingSettlements.length > 0) {
      throw new ConflictException(
        `Phiếu trả ${ret.return_code} đã được kế toán xác nhận hoàn tiền / ghi có trước đó`,
      );
    }
    if (ret.status !== 'RECEIVED') {
      throw new ConflictException(
        `Chỉ được quyết toán kế toán cho phiếu ở trạng thái Đã nhập kho (hiện tại: ${ret.status})`,
      );
    }

    const summary = await this.computeAccountingSummaryWithManager(
      ret.id,
      manager,
    );
    const actorName = actor?.full_name || actor?.username || 'Kế toán';
    const actorId = actor?.id ?? actor?.userId ?? null;
    const now = new Date();
    const note = dto?.note?.trim() || null;

    if (posRefund && (summary.has_pending_vat || summary.max_refundable_amount !== dto.amount)) {
      throw new ConflictException('POS_RETURN_SETTLEMENT_CHANGED');
    }

    const maxRefundable = summary.max_refundable_amount;
    const receivableOffset = summary.receivable_offset_amount;
    const requestedType = dto?.settlement_type as SalesReturnSettlementType;

    if (maxRefundable <= EPSILON) {
      const reqAmt = round2(Number(dto?.amount || 0));
      if (reqAmt > EPSILON) {
        throw new BadRequestException(
          `Không thể hoàn tiền / ghi có ${reqAmt.toLocaleString()}đ vì đơn hàng còn công nợ chưa thu hoặc đã hoàn đủ (Tối đa được hoàn: 0đ)`,
        );
      }
      const offsetRow = settlementRepo.create({
        sales_return_id: ret.id,
        sales_order_id: order.id,
        settlement_type: 'RECEIVABLE_OFFSET',
        payment_method: 'RECEIVABLE_OFFSET',
        original_transaction_id: null,
        refund_transaction_id: null,
        customer_credit_id: null,
        amount: 0,
        receivable_offset_amount: receivableOffset,
        status: 'SETTLED',
        idempotency_key: `SETTLE:${ret.id}:OFFSET:${requestKey || 'DEFAULT'}`,
        request_key: requestKey,
        note:
          note ||
          `Cấn trừ công nợ phải thu cho phiếu trả ${ret.return_code} (Đơn ${order.order_code})`,
        settled_by_user_id: actorId,
        settled_by_name: actorName,
        settled_at: now,
      });
      await settlementRepo.save(offsetRow);
    } else {
      if (requestedType !== 'REFUND' && requestedType !== 'CREDIT') {
        throw new BadRequestException(
          'Vui lòng chọn phương thức Hoàn tiền (REFUND) hoặc Ghi có (CREDIT)',
        );
      }

      const settleAmount =
        dto?.amount !== undefined && dto?.amount !== null
          ? round2(Number(dto.amount))
          : maxRefundable;
      if (!Number.isFinite(settleAmount) || settleAmount <= EPSILON) {
        throw new BadRequestException(
          'Số tiền hoàn / ghi có phải lớn hơn 0',
        );
      }
      if (settleAmount > maxRefundable + 0.01) {
        throw new BadRequestException(
          `Số tiền hoàn / ghi có (${settleAmount.toLocaleString()}đ) vượt quá số tiền đã thu đủ điều kiện hoàn (${maxRefundable.toLocaleString()}đ)`,
        );
      }

      let slices;
      try {
        slices = allocateAmountAcrossReceipts(
          settleAmount,
          posRefund
            ? summary.original_receipts
              .filter((receipt) => posRefund.receiptIds.has(receipt.transaction_id))
              .map((receipt) => ({ ...receipt, detected_method: 'CASH' as const }))
            : summary.original_receipts,
          dto?.allocations,
        );
      } catch (err: any) {
        throw new BadRequestException(err.message);
      }

      if (posRefund && slices.some((slice) => slice.method !== 'CASH')) {
        throw new ConflictException('POS_RETURN_SETTLEMENT_CHANGED');
      }

      if (requestedType === 'CREDIT') {
        if (!order.customer_id) {
          throw new BadRequestException(
            'Đơn hàng khách lẻ chưa định danh khách hàng — không thể ghi có, vui lòng hoàn tiền theo phương thức gốc',
          );
        }
        if (dto?.customer_agreed !== true) {
          throw new BadRequestException(
            'Chỉ được ghi có vào số dư khách hàng khi khách hàng đồng ý',
          );
        }
        if (!this.customersService) {
          throw new BadRequestException(
            'CustomersService chưa sẵn sàng để ghi có số dư khách hàng',
          );
        }

        const creditRecord = await this.customersService.addCredit(
          order.customer_id,
          settleAmount,
          CreditTransactionType.ADD,
          note ||
            `Ghi có từ phiếu trả hàng ${ret.return_code} (Đơn ${order.order_code})`,
          ret.return_code,
          manager,
        );

        const toSave = slices.map((slice, idx) =>
          settlementRepo.create({
            sales_return_id: ret.id,
            sales_order_id: order.id,
            settlement_type: 'CREDIT',
            payment_method: 'CREDIT',
            original_transaction_id: slice.original_transaction_id,
            refund_transaction_id: null,
            customer_credit_id: (creditRecord as any)?.id ?? null,
            amount: slice.amount,
            receivable_offset_amount: idx === 0 ? receivableOffset : 0,
            status: 'SETTLED',
            idempotency_key: `SETTLE:${ret.id}:CREDIT:${slice.original_transaction_id ?? 'NONE'}:${idx}`,
            request_key: idx === 0 ? requestKey : null,
            note:
              note ||
              `Ghi có số dư khách hàng từ phiếu trả ${ret.return_code}`,
            settled_by_user_id: actorId,
            settled_by_name: actorName,
            settled_at: now,
          }),
        );
        await settlementRepo.save(toSave);
      } else {
        // REFUND: create new EXPENSE transaction(s) matching original payment method(s), never mutate old receipts
        if (!this.financeService) {
          throw new BadRequestException(
            'FinanceService chưa sẵn sàng để tạo phiếu chi hoàn tiền',
          );
        }

        const toSave: SalesReturnSettlement[] = [];

        for (let idx = 0; idx < slices.length; idx++) {
          const slice = slices[idx];
          const refundTx = await this.financeService.createTransaction(
            {
              date: refundDate,
              type: 'EXPENSE',
              status: 'COMPLETED',
              amount: slice.amount,
              reference_code: order.order_code,
              reference_type: 'SALES_RETURN_REFUND',
              ...(posRefund && {
                pos_shift_id: posRefund.shift.id,
                cash_account_id: posRefund.shift.cash_account_id,
              }),
              description: `[HOÀN TIỀN TRẢ HÀNG] Phiếu ${ret.return_code} (${order.order_code}) - Phương thức: ${slice.method}${note ? ` | ${note}` : ''}`,
              partner_name: summary.customer_name,
              allocations: [
                {
                  refCode: order.order_code,
                  returnCode: ret.return_code,
                  returnId: ret.id,
                  originalTransactionId: slice.original_transaction_id,
                  method: slice.method,
                  amount: slice.amount,
                },
              ],
              is_accounting: false,
            },
            manager,
          );

          toSave.push(
            settlementRepo.create({
              sales_return_id: ret.id,
              sales_order_id: order.id,
              settlement_type: 'REFUND',
              payment_method: slice.method,
              original_transaction_id: slice.original_transaction_id,
              refund_transaction_id: (refundTx as any)?.id ?? null,
              customer_credit_id: null,
              amount: slice.amount,
              receivable_offset_amount: idx === 0 ? receivableOffset : 0,
              status: 'SETTLED',
              idempotency_key: `SETTLE:${ret.id}:REFUND:${slice.original_transaction_id ?? 'NONE'}:${idx}`,
              request_key: idx === 0 ? requestKey : null,
              note:
                note ||
                `Hoàn tiền theo phương thức gốc (${slice.method}) cho phiếu trả ${ret.return_code}`,
              settled_by_user_id: actorId,
              settled_by_name: actorName,
              settled_at: now,
            }),
          );
        }
        await settlementRepo.save(toSave);
      }
    }

    if (
      this.financeService &&
      typeof this.financeService.syncSOPaymentStatus === 'function'
    ) {
      await this.financeService.syncSOPaymentStatus(order.order_code, manager);
    }

    const vatLinks = vatLinkRepo
      ? await vatLinkRepo.find({ where: { sales_return_id: ret.id } })
      : [];
    const hasPendingVat = vatLinks.some((v) =>
      ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(
        v.handling_status,
      ),
    );

    if (!hasPendingVat) {
      ret.status = 'COMPLETED';
      ret.completed_by_user_id = actorId;
      ret.completed_by_name = actorName;
      ret.completed_at = now;
      await retRepo.save(ret);
    }

    return this.computeAccountingSummaryWithManager(ret.id, manager);
  }

  async handleReturnVat(
    returnId: number,
    dto: HandleSalesReturnVatDto,
    actor?: any,
  ) {
    if (this.permCache) {
      await assertPermission(
        actor,
        this.permCache,
        'FINANCE',
        'update',
        'Bạn không có quyền xử lý hóa đơn VAT phiếu trả hàng (FINANCE:update)',
      );
    }

    const result = await this.runInTransaction(async (manager) => {
      const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
      const retItemRepo = this.getRepo(
        SalesReturnItem,
        this.returnItemRepo,
        manager,
      );
      const vatLinkRepo = this.getRepo(
        SalesReturnVatLink,
        this.vatLinkRepo!,
        manager,
      );
      const settlementRepo = this.getOptionalRepo(
        SalesReturnSettlement,
        this.settlementRepo,
        manager,
      );

      const initialRet = await retRepo.findOne({ where: { id: returnId } });
      if (!initialRet) {
        throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
      }

      const now = new Date();
      const opDate = toBusinessDate(now);
      if (
        (dto.action_type === 'DELETE_DRAFT' || dto.action_type === 'RECREATE_DRAFT') &&
        this.financeService?.assertPeriodOpenForDate
      ) {
        const initialOrder = await orderRepo.findOne({
          where: { id: initialRet.sales_order_id },
        });
        const initialLinks = await vatLinkRepo.find({
          where: { sales_return_id: initialRet.id },
          order: { id: 'ASC' },
        });
        const initialTargetLink = dto?.vat_link_id
          ? initialLinks.find((l) => l.id === Number(dto.vat_link_id))
          : dto?.original_ikey
            ? initialLinks.find((l) => l.original_ikey === dto.original_ikey)
            : initialLinks[0];
        const initialInvoices = initialOrder
          ? this.normalizeVatInvoices(initialOrder.vat_invoice_data)
          : [];
        const initialTargetInv = initialTargetLink
          ? initialInvoices.find((i) => i.ikey === initialTargetLink.original_ikey)
          : undefined;
        const datesToCheck = new Set<string>([opDate]);
        const draftDateRaw = initialTargetInv?.issueDate || initialTargetInv?.issuedAt;
        if (draftDateRaw) {
          // issueDate lưu dạng DD/MM/YYYY (formatVatDate); thời điểm có múi giờ quy về ngày VN.
          datesToCheck.add(vatDraftBusinessDate(draftDateRaw));
        }
        const contextLabel =
          dto.action_type === 'RECREATE_DRAFT'
            ? 'lập lại hóa đơn VAT nháp'
            : 'xóa hóa đơn VAT nháp';
        for (const checkDate of Array.from(datesToCheck).sort()) {
          await this.financeService.assertPeriodOpenForDate(checkDate, manager, {
            contextLabel,
          });
        }
      }

      const lockedOrder = await orderRepo.findOne({
        where: { id: initialRet.sales_order_id },
        lock: { mode: 'pessimistic_write' },
      });
      const order = lockedOrder && await orderRepo.findOne({
        where: { id: lockedOrder.id },
        relations: ['items', 'items.product', 'customer'],
      });
      if (!order) {
        throw new NotFoundException(
          `Đơn hàng #${initialRet.sales_order_id} không tồn tại`,
        );
      }

      const ret = await retRepo.findOne({
        where: { id: returnId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ret) {
        throw new NotFoundException(`Phiếu trả hàng #${returnId} không tồn tại`);
      }
      if (ret.status !== 'RECEIVED') {
        throw new ConflictException(
          `Chỉ xử lý VAT cho phiếu ở trạng thái Đã nhập kho (hiện tại: ${ret.status})`,
        );
      }

      const links = await vatLinkRepo.find({
        where: { sales_return_id: ret.id },
        order: { id: 'ASC' },
      });
      const targetLink = dto?.vat_link_id
        ? links.find((l) => l.id === Number(dto.vat_link_id))
        : dto?.original_ikey
          ? links.find((l) => l.original_ikey === dto.original_ikey)
          : links[0];

      if (!targetLink) {
        throw new NotFoundException(
          'Không tìm thấy liên kết hóa đơn VAT cần xử lý trên phiếu trả này',
        );
      }

      const actorName = actor?.full_name || actor?.username || 'Kế toán';
      const actorId = actor?.id ?? actor?.userId ?? null;
      const actionType = dto.action_type;

      if (actionType === 'DELETE_DRAFT' || actionType === 'RECREATE_DRAFT') {
        if (targetLink.link_type !== 'DRAFT') {
          throw new BadRequestException(
            'Chỉ có thể xóa hoặc lập lại nháp đối với hóa đơn ở trạng thái Bản nháp',
          );
        }
        const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
        const idx = invoices.findIndex(
          (i) => i.ikey === targetLink.original_ikey,
        );
        if (idx >= 0) {
          const targetInv = invoices[idx];
          if (Number(targetInv.invoiceStatus) !== 0) {
            throw new BadRequestException(
              `Hóa đơn ${targetInv.ikey} không còn ở trạng thái Bản nháp — hãy chọn hóa đơn điều chỉnh/thay thế`,
            );
          }
          if (this.easyInvoiceService) {
            try {
              await this.easyInvoiceService.removeDraftInvoice(
                targetInv.ikey,
                targetInv.pattern,
                targetInv.serial,
              );
            } catch (e: any) {
              this.logger.warn(
                `Could not remove draft ${targetInv.ikey} on EasyInvoice: ${e.message}`,
              );
            }
          }
          invoices.splice(idx, 1);
        }

        let recreatedIkey: string | null = null;
        if (actionType === 'RECREATE_DRAFT' && this.easyInvoiceService) {
          const allOrderReturns = await retRepo.find({
            where: {
              sales_order_id: order.id,
              status: In(['RECEIVED', 'COMPLETED'] as SalesReturnStatus[]),
            },
          });
          const allRetIds = allOrderReturns.map((r) => r.id);
          const allRetItems =
            allRetIds.length > 0
              ? await retItemRepo.find({
                  where: { sales_return_id: In(allRetIds) },
                })
              : [];
          const returnedByOrderItem = new Map<number, number>();
          for (const ri of allRetItems) {
            if (ri.sales_order_item_id) {
              returnedByOrderItem.set(
                ri.sales_order_item_id,
                round2(
                  (returnedByOrderItem.get(ri.sales_order_item_id) || 0) +
                    Number(ri.received_quantity || 0),
                ),
              );
            }
          }
          const remainingItems = (order.items || [])
            .map((oi) => {
              const remQty = round2(
                Math.max(
                  0,
                  Number(oi.quantity || 0) -
                    (returnedByOrderItem.get(oi.id) || 0),
                ),
              );
              return { ...oi, quantity: remQty };
            })
            .filter((oi) => oi.quantity > EPSILON);

          if (remainingItems.length > 0) {
            let maxSuffix = 1;
            for (const inv of invoices) {
              if (inv.ikey?.startsWith(`${order.order_code}-`)) {
                const n = parseInt(
                  inv.ikey.slice(`${order.order_code}-`.length),
                  10,
                );
                if (Number.isFinite(n) && n > maxSuffix) maxSuffix = n;
              }
            }
            recreatedIkey = `${order.order_code}-${maxSuffix + 1}`;
            const draftRes = await this.easyInvoiceService.createDraftInvoice(
              order,
              remainingItems,
              recreatedIkey,
            );
            const issuedAt = now.toISOString();
            invoices.push({
              ikey: recreatedIkey,
              invoiceNo: '',
              lookupCode: '',
              linkView: '',
              issueDate: opDate,
              invoiceStatus: 0,
              pattern: draftRes.apiResult?.Pattern || '',
              serial: draftRes.apiResult?.Serial || '',
              issuedAt,
              totalAmount: draftRes.totalAmount,
              vatAmount: draftRes.vatAmount,
              grandTotal: draftRes.grandTotal,
              items: draftRes.items,
            });
          }
        }

        const latestWithLink = [...invoices].reverse().find((i) => i.linkView);
        await orderRepo.update(order.id, {
          vat_invoice_data: invoices as any,
          vat_invoice_link: latestWithLink?.linkView || '',
        } as Partial<SalesOrder>);

        targetLink.action_type = actionType;
        targetLink.handling_status = 'RESOLVED';
        targetLink.adjustment_ikey = recreatedIkey;
        targetLink.sync_error = null;
        targetLink.note = dto.note?.trim() || targetLink.note;
        targetLink.handled_by_user_id = actorId;
        targetLink.handled_by_name = actorName;
        targetLink.handled_at = now;
      } else if (actionType === 'NOT_APPLICABLE') {
        targetLink.action_type = 'NOT_APPLICABLE';
        targetLink.handling_status = 'NOT_APPLICABLE';
        targetLink.sync_error = null;
        targetLink.note =
          dto.note?.trim() || 'Kế toán xác nhận không áp dụng điều chỉnh VAT';
        targetLink.handled_by_user_id = actorId;
        targetLink.handled_by_name = actorName;
        targetLink.handled_at = now;
      } else if (
        actionType === 'ADJUSTMENT' ||
        actionType === 'REPLACEMENT'
      ) {
        // NEVER auto-publish/sign an invoice via EasyInvoice! Only read-only lookup or manual record
        targetLink.action_type = actionType;
        targetLink.adjustment_ikey =
          dto.adjustment_ikey?.trim() || targetLink.adjustment_ikey;
        targetLink.adjustment_invoice_no =
          dto.adjustment_invoice_no?.trim() || targetLink.adjustment_invoice_no;
        targetLink.adjustment_lookup_code =
          dto.adjustment_lookup_code?.trim() ||
          targetLink.adjustment_lookup_code;
        targetLink.adjustment_link_view =
          dto.adjustment_link_view?.trim() || targetLink.adjustment_link_view;
        targetLink.note = dto.note?.trim() || targetLink.note;
        targetLink.handled_by_user_id = actorId;
        targetLink.handled_by_name = actorName;
        targetLink.handled_at = now;

        if (
          dto.sync_easyinvoice &&
          targetLink.adjustment_ikey &&
          this.easyInvoiceService
        ) {
          try {
            const info = await this.easyInvoiceService.getInvoiceInfo(
              targetLink.adjustment_ikey,
            );
            if (!info) {
              targetLink.handling_status = 'WAITING_SYNC';
              targetLink.sync_error = `Chưa tìm thấy hóa đơn ${targetLink.adjustment_ikey} trên EasyInvoice`;
            } else {
              const st = Number.parseInt(info.InvoiceStatus, 10);
              targetLink.adjustment_invoice_no =
                info.No || targetLink.adjustment_invoice_no;
              targetLink.adjustment_lookup_code =
                info.LookupCode || targetLink.adjustment_lookup_code;
              targetLink.adjustment_link_view =
                info.LinkView || targetLink.adjustment_link_view;
              if (st === 1 || st === 2) {
                targetLink.handling_status = 'RESOLVED';
                targetLink.sync_error = null;
              } else {
                targetLink.handling_status = 'WAITING_SYNC';
                targetLink.sync_error = `Hóa đơn ${targetLink.adjustment_ikey} đang ở trạng thái ${st} (chưa ký phát hành)`;
              }
            }
          } catch (err: any) {
            targetLink.handling_status = 'WAITING_SYNC';
            targetLink.sync_error =
              err?.message || 'Lỗi đồng bộ trạng thái EasyInvoice';
          }
        } else {
          if (
            !targetLink.adjustment_invoice_no &&
            !targetLink.adjustment_ikey &&
            !dto.note?.trim()
          ) {
            throw new BadRequestException(
              'Vui lòng nhập số hóa đơn / ikey điều chỉnh-thay thế hoặc ghi chú xử lý VAT',
            );
          }
          targetLink.handling_status = 'RESOLVED';
          targetLink.sync_error = null;
        }
      } else {
        throw new BadRequestException(
          `Hành động VAT không hợp lệ: ${actionType}`,
        );
      }

      await vatLinkRepo.save(targetLink);

      const refreshedLinks = await vatLinkRepo.find({
        where: { sales_return_id: ret.id },
      });
      const hasPendingVat = refreshedLinks.some((v) =>
        ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(
          v.handling_status,
        ),
      );
      const settledList = settlementRepo
        ? await settlementRepo.find({
            where: { sales_return_id: ret.id, status: 'SETTLED' },
          })
        : [];

      if (!hasPendingVat && settledList.length > 0) {
        ret.status = 'COMPLETED';
        ret.completed_by_user_id = actorId;
        ret.completed_by_name = actorName;
        ret.completed_at = now;
        await retRepo.save(ret);
      }

      return this.computeAccountingSummaryWithManager(ret.id, manager);
    });

    await this.logActivity(
      'HANDLE_SALES_RETURN_VAT',
      `Xử lý VAT (${dto.action_type}) cho phiếu trả ${result.return_code}`,
      actor,
      {
        id: result.return_id,
        return_code: result.return_code,
        sales_order_id: result.sales_order_id,
        order_code: result.order_code,
        status: result.status,
      },
    );

    return result;
  }

  private async loadOrderReturnFinancialMap(
    orderIds: number[],
    manager?: EntityManager,
  ): Promise<
    Map<
      number,
      {
        returned_amount: number;
        refunded_amount: number;
        credited_amount: number;
        reversed_cogs: number;
        refund_transaction_ids: number[];
        credited_ids?: number[];
      }
    >
  > {
    const result = new Map<
      number,
      {
        returned_amount: number;
        refunded_amount: number;
        credited_amount: number;
        reversed_cogs: number;
        refund_transaction_ids: number[];
        credited_ids?: number[];
      }
    >();
    const uniqueIds = Array.from(
      new Set(orderIds.filter((id) => Number.isFinite(id))),
    );
    if (uniqueIds.length === 0) return result;

    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const settlementRepo = this.getOptionalRepo(
      SalesReturnSettlement,
      this.settlementRepo,
      manager,
    );

    const [returns, settlements] = await Promise.all([
      retRepo.find({
        where: {
          sales_order_id: In(uniqueIds),
          status: In(['RECEIVED', 'COMPLETED'] as SalesReturnStatus[]),
        },
      }),
      settlementRepo
        ? settlementRepo.find({
            where: {
              sales_order_id: In(uniqueIds),
              status: 'SETTLED',
            },
          })
        : Promise.resolve([]),
    ]);

    for (const r of returns) {
      const cur = result.get(r.sales_order_id) || {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
        refund_transaction_ids: [],
        credited_ids: [],
      };
      cur.returned_amount = round2(
        cur.returned_amount + Number(r.total_received_amount || 0),
      );
      cur.reversed_cogs = round2(
        cur.reversed_cogs + Number(r.total_reversed_cost || 0),
      );
      result.set(r.sales_order_id, cur);
    }

    for (const s of settlements) {
      const cur = result.get(s.sales_order_id) || {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
        refund_transaction_ids: [],
        credited_ids: [],
      };
      if (s.settlement_type === 'REFUND') {
        cur.refunded_amount = round2(
          cur.refunded_amount + Number(s.amount || 0),
        );
        if (
          s.refund_transaction_id != null &&
          Number.isFinite(Number(s.refund_transaction_id))
        ) {
          cur.refund_transaction_ids.push(Number(s.refund_transaction_id));
        }
      } else if (s.settlement_type === 'CREDIT') {
        cur.credited_amount = round2(
          cur.credited_amount + Number(s.amount || 0),
        );
        if (
          s.customer_credit_id != null &&
          Number.isFinite(Number(s.customer_credit_id))
        ) {
          (cur.credited_ids ??= []).push(Number(s.customer_credit_id));
        }
      }
      result.set(s.sales_order_id, cur);
    }

    return result;
  }

  async getOrderReturnFinancialSummaryMap(
    orderIds: number[],
    manager?: EntityManager,
  ): Promise<
    Map<
      number,
      {
        returned_amount: number;
        refunded_amount: number;
        credited_amount: number;
        reversed_cogs: number;
      }
    >
  > {
    const fullMap = await this.loadOrderReturnFinancialMap(orderIds, manager);
    const result = new Map<
      number,
      {
        returned_amount: number;
        refunded_amount: number;
        credited_amount: number;
        reversed_cogs: number;
      }
    >();
    for (const [orderId, entry] of fullMap.entries()) {
      result.set(orderId, {
        returned_amount: entry.returned_amount,
        refunded_amount: entry.refunded_amount,
        credited_amount: entry.credited_amount,
        reversed_cogs: entry.reversed_cogs,
      });
    }
    return result;
  }

  async getOrderReturnFinancialSummaryWithLinksMap(
    orderIds: number[],
    manager?: EntityManager,
  ) {
    return this.loadOrderReturnFinancialMap(orderIds, manager);
  }

  async getOrderReturnFinancialSummaryWithLinks(
    orderIdOrCode: number | string,
    manager?: EntityManager,
  ) {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const order =
      typeof orderIdOrCode === 'number'
        ? await orderRepo.findOne({ where: { id: orderIdOrCode } })
        : await orderRepo.findOne({
            where: { order_code: String(orderIdOrCode) },
          });
    if (!order) {
      return {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
        refund_transaction_ids: [] as number[],
        credited_ids: [] as number[] | undefined,
      };
    }
    const map = await this.loadOrderReturnFinancialMap([order.id], manager);
    return (
      map.get(order.id) || {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
        refund_transaction_ids: [] as number[],
        credited_ids: [] as number[],
      }
    );
  }

  async getOrderReturnFinancialSummary(
    orderIdOrCode: number | string,
    manager?: EntityManager,
  ) {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const order =
      typeof orderIdOrCode === 'number'
        ? await orderRepo.findOne({ where: { id: orderIdOrCode } })
        : await orderRepo.findOne({
            where: { order_code: String(orderIdOrCode) },
          });
    if (!order) {
      return {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
      };
    }
    const map = await this.getOrderReturnFinancialSummaryMap([order.id], manager);
    return (
      map.get(order.id) || {
        returned_amount: 0,
        refunded_amount: 0,
        credited_amount: 0,
        reversed_cogs: 0,
      }
    );
  }

  // Task 3 (4): Foundation for R1 (enabled by default; tenant can disable via SALES_CANCEL_REQUIRE_REVERSAL=false)
  async getSalesReversalBalance(
    orderId: number,
    manager?: EntityManager,
  ) {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const deliveryRepo = this.getRepo(SalesDelivery, this.deliveryRepo, manager);
    const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const settlementRepo = this.getOptionalRepo(
      SalesReturnSettlement,
      this.settlementRepo,
      manager,
    );
    const vatLinkRepo = this.getOptionalRepo(
      SalesReturnVatLink,
      this.vatLinkRepo,
      manager,
    );

    const order = await orderRepo.findOne({ where: { id: orderId } });
    if (!order) {
      throw new NotFoundException(`Đơn hàng #${orderId} không tồn tại`);
    }

    const [
      issueSummary,
      deliveries,
      returns,
      settlements,
      vatLinks,
      incomeTxs,
      allRefTxs,
    ] = await Promise.all([
      this.sourceService.getReturnableSummary(order.id, manager),
      deliveryRepo.find({ where: { order_id: order.id } }),
      retRepo.find({ where: { sales_order_id: order.id } }),
      settlementRepo
        ? settlementRepo.find({ where: { sales_order_id: order.id } })
        : Promise.resolve([]),
      vatLinkRepo
        ? vatLinkRepo.find({ where: { sales_order_id: order.id } })
        : Promise.resolve([]),
      this.getOrderIncomeTransactions(order.order_code, manager),
      this.financeService
        ? this.financeService.getTransactionsByRefCodes(
            [order.order_code],
            manager,
            { includeOrderAllocations: true },
          )
        : Promise.resolve([]),
    ]);

    const items = issueSummary.items.map((it) => ({
      sales_order_item_id: it.sales_order_item_id,
      sold_sku: it.sold_sku,
      issued_quantity: it.issued_quantity,
      returned_quantity: it.returned_quantity,
      reserved_quantity: it.reserved_quantity,
      unreturned_quantity: round2(
        Math.max(0, it.issued_quantity - it.returned_quantity),
      ),
      needs_reconciliation: it.needs_reconciliation,
    }));

    const totalUnreturnedQty = round2(
      Math.max(
        0,
        issueSummary.total_issued_quantity -
          issueSummary.total_returned_quantity,
      ),
    );

    const grossCollected = round2(
      incomeTxs.reduce(
        (sum: number, t: any) =>
          sum + getOrderAllocatedAmount(t, order.order_code),
        0,
      ),
    );
    const settledList = settlements.filter((s) => s.status === 'SETTLED');
    const refundedAmount = round2(
      settledList
        .filter((s) => s.settlement_type === 'REFUND')
        .reduce((sum, s) => sum + Number(s.amount || 0), 0),
    );
    const returnCreditedAmount = round2(
      settledList
        .filter((s) => s.settlement_type === 'CREDIT')
        .reduce((sum, s) => sum + Number(s.amount || 0), 0),
    );
    const overpaymentCreditedAmount =
      this.financeService &&
      typeof this.financeService.getOrderOverpaymentCreditedAmount ===
        'function'
        ? round2(
            await this.financeService.getOrderOverpaymentCreditedAmount(
              order,
              manager,
              {
                receiptTxIds: incomeTxs
                  .map((t: any) => Number(t.id))
                  .filter(Boolean),
                excludeCreditIds: settledList
                  .map((s) => Number(s.customer_credit_id))
                  .filter(Boolean),
              },
            ),
          )
        : 0;
    const creditedAmount = round2(
      returnCreditedAmount + overpaymentCreditedAmount,
    );
    const directRefundTxAmount = round2(
      (allRefTxs || [])
        .filter(
          (t: any) =>
            t.type === 'EXPENSE' &&
            t.status === 'COMPLETED' &&
            t.reference_type === 'SALES_REFUND',
        )
        .reduce(
          (sum: number, t: any) =>
            sum + getOrderAllocatedAmount(t, order.order_code),
          0,
        ),
    );
    const totalReversedPayment = round2(
      refundedAmount + creditedAmount + directRefundTxAmount,
    );
    const netCollected = round2(
      Math.max(0, grossCollected - totalReversedPayment),
    );

    const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
    const resolvedIkeys = new Set(
      vatLinks
        .filter(
          (v) =>
            v.handling_status === 'RESOLVED' ||
            v.handling_status === 'NOT_APPLICABLE',
        )
        .map((v) => v.original_ikey),
    );
    const unresolvedVatInvoices = invoices.filter((inv) => {
      const st = Number(inv.invoiceStatus ?? 0);
      if (st === 5 || st === 3) return false;
      if (st === 0) return true; // unremoved draft still exists on SO
      return !resolvedIkeys.has(inv.ikey);
    });

    const pendingDeliveriesCount = deliveries.filter((d: any) =>
      ['DRAFT', 'PENDING_EXPORT'].includes(String(d.status || '').toUpperCase()),
    ).length;
    const pendingReturnsCount = returns.filter((r) =>
      ['PENDING_APPROVAL', 'APPROVED', 'RECEIVED'].includes(r.status),
    ).length;
    const pendingVatLinksCount = vatLinks.filter((v) =>
      ['NEEDS_ACTION', 'DRAFT_NEEDS_UPDATE', 'WAITING_SYNC'].includes(
        v.handling_status,
      ),
    ).length;

    const blockingReasons: string[] = [];
    if (issueSummary.needs_reconciliation) {
      blockingReasons.push(
        'Nguồn xuất kho còn dữ liệu thiếu/mơ hồ cần đối soát trước khi hủy',
      );
    }
    if (totalUnreturnedQty > EPSILON) {
      blockingReasons.push(
        `Còn ${totalUnreturnedQty} sản phẩm đã xuất chưa nhập trả lại đủ`,
      );
    }
    if (netCollected > EPSILON) {
      blockingReasons.push(
        `Còn ${netCollected.toLocaleString()}đ tiền đã thu chưa hoàn tiền hoặc ghi có`,
      );
    }
    if (unresolvedVatInvoices.length > 0 || pendingVatLinksCount > 0) {
      blockingReasons.push(
        `Còn ${Math.max(unresolvedVatInvoices.length, pendingVatLinksCount)} hóa đơn VAT chưa xử lý điều chỉnh/thay thế/xóa nháp`,
      );
    }
    if (pendingReturnsCount > 0) {
      blockingReasons.push(
        `Còn ${pendingReturnsCount} phiếu trả hàng đang xử lý chưa hoàn tất`,
      );
    }
    if (pendingDeliveriesCount > 0) {
      blockingReasons.push(
        `Còn ${pendingDeliveriesCount} phiếu giao hàng đang chờ xuất`,
      );
    }
    const draftOrderReceipts = (allRefTxs || []).filter(
      (t: any) => t && t.status === 'DRAFT' && isOrderReceipt(t),
    );
    if (draftOrderReceipts.some((t: any) => !t.payment_return_reason)) {
      blockingReasons.push(
        'Đơn còn khoản thu chờ kế toán xác nhận. Xử lý khoản thu đó trước khi huỷ đơn.',
      );
    }
    if (draftOrderReceipts.some((t: any) => Boolean(t.payment_return_reason))) {
      blockingReasons.push(
        'Đơn còn khoản thu bị kế toán trả lại. Sửa hoặc xoá khoản đó trước khi huỷ đơn.',
      );
    }

    return {
      sales_order_id: order.id,
      order_code: order.order_code,
      needs_reconciliation: issueSummary.needs_reconciliation,
      total_issued_quantity: issueSummary.total_issued_quantity,
      total_returned_quantity: issueSummary.total_returned_quantity,
      total_reserved_quantity: issueSummary.total_reserved_quantity,
      total_unreturned_quantity: totalUnreturnedQty,
      items,
      gross_collected_amount: grossCollected,
      refunded_amount: round2(refundedAmount + directRefundTxAmount),
      credited_amount: creditedAmount,
      total_reversed_payment_amount: totalReversedPayment,
      net_collected_amount: netCollected,
      vat_invoices_total: invoices.filter((i) => Number(i.invoiceStatus ?? 0) !== 5).length,
      unresolved_vat_count: unresolvedVatInvoices.length,
      unresolved_vat_invoices: unresolvedVatInvoices.map((i) => ({
        ikey: i.ikey,
        invoiceNo: i.invoiceNo,
        invoiceStatus: i.invoiceStatus,
      })),
      pending_deliveries_count: pendingDeliveriesCount,
      pending_returns_count: pendingReturnsCount,
      pending_vat_links_count: pendingVatLinksCount,
      can_cancel_after_reversal: blockingReasons.length === 0,
      blocking_reasons: blockingReasons,
    };
  }

  private async logActivity(
    action: string,
    description: string,
    actor: any,
    ret: Partial<SalesReturn>,
  ) {
    if (!this.systemService) return;
    try {
      await this.systemService.logAction(
        'SALES_RETURNS',
        action,
        description,
        actor?.id ?? actor?.userId,
        actor?.username,
        ret.return_code || String(ret.id),
        {
          sales_return_id: ret.id,
          sales_order_id: ret.sales_order_id,
          order_code: ret.order_code,
          status: ret.status,
        },
        undefined,
        actor?.full_name || actor?.username,
      );
    } catch (e: any) {
      this.logger.warn(`Failed to log sales return activity: ${e.message}`);
    }
  }

  private async notifyUser(
    userId: number,
    payload: { title: string; message: string; link?: string },
  ) {
    if (!this.notificationsService || !userId) return;
    try {
      await this.notificationsService.create({
        user_id: userId,
        title: payload.title,
        message: payload.message,
        type: 'INFO',
        link: payload.link,
        is_read: false,
      });
    } catch (e: any) {
      this.logger.warn(`Failed to send notification to user ${userId}: ${e.message}`);
    }
  }

  private async notifyPermissionHolders(
    moduleCode: string,
    action: 'view' | 'create' | 'update' | 'delete',
    payload: { title: string; message: string; link?: string },
    excludeActor?: any,
  ) {
    if (!this.notificationsService || !this.userRepo || !this.groupPermRepo) {
      return;
    }
    try {
      const actionCol =
        action === 'update'
          ? 'can_update'
          : action === 'create'
            ? 'can_create'
            : action === 'delete'
              ? 'can_delete'
              : 'can_view';
      const perms = await this.groupPermRepo.find({
        where: { module_code: moduleCode, [actionCol]: true } as any,
      });
      const groupIds = Array.from(new Set(perms.map((p) => p.group_id)));
      if (groupIds.length === 0) return;

      const users = await this.userRepo.find({
        where: { group_id: In(groupIds), is_active: true },
        select: ['id'],
      });
      const excludeId = excludeActor?.id ?? excludeActor?.userId;
      for (const u of users) {
        if (excludeId && u.id === excludeId) continue;
        await this.notifyUser(u.id, payload);
      }
    } catch (e: any) {
      this.logger.warn(
        `Failed to notify ${moduleCode}:${action} holders: ${e.message}`,
      );
    }
  }
}
