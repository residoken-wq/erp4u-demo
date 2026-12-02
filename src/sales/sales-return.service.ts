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
import { DataSource, EntityManager, In, Like, Repository } from 'typeorm';
import { assertPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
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
  ReceiveSalesReturnDto,
  RejectSalesReturnDto,
  SalesReturnItemInput,
  UpdateSalesReturnDto,
} from './dto/sales-return.dto';
import { SalesDelivery } from './sales-delivery.entity';
import { SalesIssueAllocation } from './sales-issue-allocation.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { SalesOrder, SalesOrderStatus } from './sales-order.entity';
import { SalesReturnItem } from './sales-return-item.entity';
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
      return code;
    }
    return qualityStatus === 'GOOD' ? 'KHO_TP' : 'KHO_LOI';
  }

  private computeLinePricing(
    order: SalesOrder,
    orderItems: SalesOrderItem[],
    soItem: SalesOrderItem | null,
    quantity: number,
  ) {
    const qty = round2(Math.max(0, Number(quantity || 0)));
    const unitPrice = round2(Number(soItem?.unit_price || 0));
    const vatRate = round2(Math.max(0, Number(order.vat_rate || 0)));

    const orderItemsSubtotal = round2(
      orderItems.reduce(
        (sum, oi) => sum + Number(oi.quantity || 0) * Number(oi.unit_price || 0),
        0,
      ),
    );

    let orderDiscountAmount = Number(order.discount_amount || 0);
    if (orderDiscountAmount <= 0 && Number(order.discount_rate || 0) > 0) {
      orderDiscountAmount = round2(
        (orderItemsSubtotal * Number(order.discount_rate || 0)) / 100,
      );
    }
    orderDiscountAmount = round2(
      Math.min(orderItemsSubtotal, Math.max(0, orderDiscountAmount)),
    );

    const gross = round2(qty * unitPrice);
    const discountAmount =
      orderItemsSubtotal > 0 && orderDiscountAmount > 0
        ? round2(Math.min(gross, (gross * orderDiscountAmount) / orderItemsSubtotal))
        : 0;
    const preTaxAmount = round2(Math.max(0, gross - discountAmount));
    const vatAmount = round2((preTaxAmount * vatRate) / 100);
    const lineTotal = round2(preTaxAmount + vatAmount);

    return {
      unit_price: unitPrice,
      discount_amount: discountAmount,
      vat_rate: vatRate,
      vat_amount: vatAmount,
      pre_tax_amount: preTaxAmount,
      line_total: lineTotal,
    };
  }

  private async evaluatePolicyForGroups(
    order: SalesOrder,
    issueGroupKeys: string[],
    manager?: EntityManager,
    now: Date = new Date(),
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

    if (allocs.length === 0 && order.order_date) {
      earliestRefDate = new Date(order.order_date);
      maxElapsedDays = Math.max(
        0,
        Math.floor(
          (now.getTime() - earliestRefDate.getTime()) / (1000 * 60 * 60 * 24),
        ),
      );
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

        const elapsed = Math.max(
          0,
          Math.floor((now.getTime() - refDate.getTime()) / (1000 * 60 * 60 * 24)),
        );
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
  ): Promise<{
    order: SalesOrder;
    orderItems: SalesOrderItem[];
    summary: ReturnableOrderSummary;
  }> {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const orderItemRepo = this.getRepo(SalesOrderItem, this.orderItemRepo, manager);

    const order = await orderRepo.findOne({
      where: { id: salesOrderId },
      relations: ['customer'],
    });
    if (!order) {
      throw new NotFoundException(`Đơn hàng #${salesOrderId} không tồn tại`);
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
    const now = new Date();
    const yy = String(now.getFullYear()).slice(-2);
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const prefix = `RT-${yy}${mm}${dd}-`;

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

      const pricing = this.computeLinePricing(order, orderItems, soItem, qty);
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

    if (requestKey) {
      const existing = await this.returnRepo.findOne({
        where: { request_key: requestKey },
        relations: ['items'],
      });
      if (existing) {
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
    }

    const reason = (dto.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do trả hàng');
    }

    const created = await this.runInTransaction(async (manager) => {
      const { order, orderItems, summary } = await this.ensureOrderAndSummary(
        salesOrderId,
        manager,
      );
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
      const retRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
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

      return savedHeader;
    });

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
          `Chỉ được gửi duyệt phiếu trả ở trạng thái Nháp (hiện tại: ${ret.status})`,
        );
      }
      if (!ret.reason || !ret.reason.trim()) {
        throw new BadRequestException('Phải nhập lý do trả hàng trước khi gửi duyệt');
      }
      if (!ret.items || ret.items.length === 0) {
        throw new BadRequestException('Phiếu trả hàng chưa có dòng sản phẩm nào');
      }

      const { order, summary } = await this.ensureOrderAndSummary(
        salesOrderId,
        manager,
      );
      this.assertOrderEligibleForReturn(order);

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
        title: '📩 Phiếu trả hàng chờ duyệt',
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
        title: '📦 Phiếu trả hàng cần nhập kho',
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
        title: '↩️ Phiếu trả hàng bị từ chối',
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

    const received = await this.runInTransaction(async (manager) => {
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

      // Consistent lock order: SalesOrder -> SalesIssueAllocation -> SalesReturn -> InventoryStock (inside adjustStock)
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
      const actorName = actor?.full_name || actor?.username || 'Kho';

      let totalReceivedQty = 0;
      let totalReceivedAmount = 0;
      let totalReversedCost = 0;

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

        // Compute exact reversal cost breakdown and validate quota
        const breakdown = await this.sourceService.calculateReturnCostReversal(
          {
            salesOrderId: order.id,
            issueGroupKey: item.issue_group_key,
            returnSoldQuantity: recvQty,
            includeReservedInAvailability: true,
          },
          manager,
        );

        const stockHistoryIdsByAllocationId: Record<number, number | null> = {};
        for (const comp of breakdown.components) {
          if (!comp.component_product_id) {
            throw new BadRequestException(
              `Nguồn xuất ${item.sku} (${comp.component_sku}) thiếu mã sản phẩm để nhập kho`,
            );
          }
          const history = await this.inventoryService!.adjustStock(
            'IMPORT',
            'PRODUCT',
            comp.component_product_id,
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

      if (totalReceivedQty <= EPSILON) {
        throw new BadRequestException(
          'Tổng số lượng thực nhận phải lớn hơn 0 (nếu không nhận hàng, vui lòng hủy phiếu)',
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
      return saved;
    });

    await this.logActivity(
      'RECEIVE_SALES_RETURN',
      `Kho xác nhận nhập lại phiếu trả ${received.return_code} (Đơn ${received.order_code})`,
      actor,
      received,
    );

    await this.notifyPermissionHolders(
      'FINANCE',
      'update',
      {
        title: '💰 Hàng trả đã nhập kho — chờ xử lý tài chính',
        message: `Kho đã nhập lại hàng cho phiếu trả ${received.return_code} (Đơn ${received.order_code}).`,
        link: `/orders?order=${received.sales_order_id}`,
      },
      actor,
    );

    if (
      received.created_by_user_id &&
      received.created_by_user_id !== (actor?.id ?? actor?.userId)
    ) {
      await this.notifyUser(received.created_by_user_id, {
        title: '✅ Kho đã nhập lại hàng trả',
        message: `Phiếu trả ${received.return_code} (Đơn ${received.order_code}) đã được Kho xác nhận nhập lại.`,
        link: `/orders?order=${received.sales_order_id}`,
      });
    }

    return received;
  }

  async listAll(filters?: {
    status?: string;
    sales_order_id?: number;
    search?: string;
  }): Promise<SalesReturn[]> {
    const qb = this.returnRepo
      .createQueryBuilder('sr')
      .leftJoinAndSelect('sr.items', 'items')
      .orderBy('sr.created_at', 'DESC')
      .addOrderBy('items.id', 'ASC');

    if (filters?.status && filters.status !== 'ALL') {
      qb.andWhere('sr.status = :status', { status: filters.status });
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

    return qb.getMany();
  }

  async listByOrder(salesOrderId: number): Promise<SalesReturn[]> {
    return this.returnRepo.find({
      where: { sales_order_id: salesOrderId },
      relations: ['items'],
      order: { created_at: 'DESC' },
    });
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
    return found;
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
