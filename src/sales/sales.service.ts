import { unsignedFileUrl } from '../common/storage/unsigned-file-url';
import { isDeadlockError } from '../common/deadlock.filter';
import {
    INTERNAL_PRODUCTION_CUSTOMER_NAME,
    INTERNAL_PRODUCTION_CUSTOMER_PARAM,
    excludeInternalProductionSql,
    isInternalProductionOrder,
} from './internal-production-order';
import { confirmedEstimate } from '../common/cost-snapshot/settlement';
import { snapshot } from '../common/cost-snapshot/snapshot';
import { loadParts } from '../common/cost-snapshot/load-parts';
import { computeContractOrderHash, isContractStale, resolveContractCode } from './contract.helper';
import { matchesOwner, OwnerPredicate, SalesOwnerScopeService, ScopeActor } from '../system/sales-owner-scope.service';
import { ORDER_CODE_LOCK_NAMESPACE, POS_CHECKOUT_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { businessDateStartVN, dayBoundsVN, monthBoundsVN, toBusinessDate, todayVN, yearBoundsVN } from '../common/business-date';
import { findOrderPayments, findPortalOrderPayments, getOrderAllocatedAmount, isOrderReceipt, orderPaymentCents, receiptCodes, matchOrderAllocation, paymentStatus, toSafePortalPaymentDto } from '../finance/order-payment';
import {
    computeOrderReceivableFromPayments,
    loadOrderReceivableDetails,
    loadOrderReceivables,
    OrderReceivableDetails,
    resolveOrderReturnSummaryLoader,
} from '../finance/order-receivable';
import { loadCustomerOpeningOutstanding } from '../customers/customer-opening-balance.util';
import { toSafeSalesCustomerDto } from '../customers/customer-profile.dto';
import { Injectable, NotFoundException, ConflictException, Logger, BadRequestException, Optional, Inject, HttpStatus, HttpException, ForbiddenException, forwardRef } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan, MoreThanOrEqual, In, Not, Or, Raw, DataSource, EntityManager, IsNull, FindOptionsWhere, ObjectLiteral, SelectQueryBuilder } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { isISO8601 } from 'class-validator';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { PackageKey } from '../common/packages/package.registry';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../common/tenancy/tenant-context';
import { TENANT_REGISTRY, TenantRegistry } from '../common/tenancy/tenant-registry.interface';
import { SalesOrder, SalesOrderStatus, PaymentStatus, VatInvoiceRecord } from './sales-order.entity';
import { countSalesGroups, filterSalesOrders, orderDayVN, salesListStatuses, SalesPageQuery, searchSalesOrders } from './sales-page';
import { SalesOrderItem, BookingStatus } from './sales-order-item.entity';
import { calculateOrderTotals } from './sales-calculation.util';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { isPosTransfer } from '../finance/pos-payment-method';
import { ProductSample } from './product-sample.entity';
import { EXPORTED_DELIVERY_STATUSES, isExportedDeliveryStatus, UNEXPORTED_DELIVERY_STATUSES } from './delivery-status';
import { SalesDelivery } from './sales-delivery.entity';
import {
    computeReplacementExcess, describeExcess, freeReplacementError, hasFreeReplacementNote, isFreeReplacementFlag,
    assertWithinReturned, loadReturnedQuantities, withFreeReplacementNote, ReplacementExcess,
} from './free-replacement';
import { SalesComment } from './sales-comment.entity';
import { SalesChecklist } from './sales-checklist.entity';
import { SalesChecklistItem } from './sales-checklist-item.entity';
import { Transaction } from '../finance/transaction.entity';
import { AccountingPeriodService } from '../finance/accounting-periods.service';
import { Product } from '../products/product.entity';
import { ProductsService } from '../products/products.service';
import { attachAvailableStockToProducts } from '../products/booking-visibility.helper';
import { InventoryService } from '../inventory/inventory.service';
import { CustomersService } from '../customers/customers.service';
import { promoteLeadToCustomer } from '../customers/promote-lead';
import { PriceList } from './pricelist/price-list.entity';
import { PriceListRule } from './pricelist/price-list-rule.entity';
import { User } from '../users/entities/user.entity';
import { v4 as uuidv4 } from 'uuid';
import { SalesOrderVersion } from './sales-order-version.entity';
import { SystemService } from '../system/system.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SalesTarget } from './sales-target.entity';
import { Customer } from '../customers/customer.entity';
import { ProjectsService } from '../projects/projects.service';
import { Promotion } from './promotion.entity';
import { releasePromotionUsage, releasePromotionUsageAndPersist } from './promotion-usage.helper';
import { HrService } from '../hr/hr.service';
import { EasyInvoiceService } from './easyinvoice.service';
import { EInvoiceValidationException } from './einvoice-lines.util';
import { EmailService } from '../common/services/email.service';
import { getPublicAppUrl } from '../common/utils/url.util';
import { escapeBrandHtml, resolveEmailBrandName, stripEmailNewlines } from '../common/utils/company-brand.util';
import { resolveTenantPublicAppUrl } from '../common/tenancy/public-app-url';
import { TenantConfigService } from '../common/tenancy/tenant-config.service';
import { sanitizeCustomerComment, sanitizeHtmlContent } from '../common/security/html-sanitizer';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { assertPermission, assertAnyPermission } from '../auth/rbac-assert.helper';
import { FinanceService } from '../finance/finance.service';
import { toSafeCashAccountDto } from '../finance/cash-account.utils';
import {
    ExportComponentSnapshotInput,
    PosExportLineInput,
    OrderReturnProgress,
    SalesReturnSourceService,
    computeOrderReturnProgressStatus,
} from './sales-return-source.service';
import { SalesReturnService } from './sales-return.service';
import { PosShift } from './pos-shifts/pos-shift.entity';
import { assertCatalogActiveForNewDocument } from '../common/utils/catalog-delete.util';
import { decryptRawPii } from '../common/encryption/encryption.transformer';

export { decryptRawPii };

export const POS_SHIFT_REQUIRED_KEY = 'POS_SHIFT_REQUIRED';
export const POS_SHIFT_REQUIRE_SAME_DAY_KEY = 'POS_SHIFT_REQUIRE_SAME_DAY';
export const POS_CLIENT_REQUEST_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;

export interface ResolvedPosPaymentLine {
    method: string;
    isCash: boolean;
    requestedAmount: number;
    tenderedAmount: number;
    recordedAmount: number;
    cash_account_id?: number;
    note?: string;
}

export interface PosPaymentResolution {
    finalTotal: number;
    nonCashTotal: number;
    cashTenderedTotal: number;
    totalTendered: number;
    cashRequired: number;
    changeAmount: number;
    recordedLines: ResolvedPosPaymentLine[];
}

export const POS_TOTAL_CHANGED = 'POS_TOTAL_CHANGED';

/**
 * Rejects a POS checkout when the final total the cashier saw (client cached prices / promotion)
 * differs from the server-computed final total (integer VND, exact match). Absent expected total
 * keeps the legacy behaviour (no comparison).
 */
export function assertPosExpectedTotal(expectedTotalInput: unknown, serverTotalInput: number): void {
    if (expectedTotalInput === undefined || expectedTotalInput === null) return;
    const serverTotal = Math.max(0, Math.round(Number(serverTotalInput) || 0));
    const expectedTotal = Number(expectedTotalInput);
    if (!Number.isFinite(expectedTotal) || Math.round(expectedTotal) !== serverTotal) {
        throw new ConflictException({
            code: POS_TOTAL_CHANGED,
            message: `Tổng tiền đơn hàng đã thay đổi (giá hoặc khuyến mãi vừa cập nhật). Tổng mới: ${serverTotal.toLocaleString('vi-VN')}đ. Vui lòng kiểm tra lại giỏ hàng và tiền thối trước khi thanh toán.`,
            server_total_amount: serverTotal,
            expected_total_amount: Number.isFinite(expectedTotal) ? Math.round(expectedTotal) : null,
        });
    }
}

export function resolvePosPayments(
    payments: Array<{ method?: string; amount?: number; tendered_amount?: number; cash_account_id?: number; note?: string }>,
    finalTotalInput: number,
): PosPaymentResolution {
    if (!Array.isArray(payments) || payments.length === 0) {
        throw new BadRequestException('Chưa nhập thông tin thanh toán');
    }

    const finalTotal = Math.max(0, Math.round(Number(finalTotalInput) || 0));
    const parsed = payments.map((p) => {
        const method = String(p?.method || '').trim().toUpperCase();
        if (!method) {
            throw new BadRequestException('Phương thức thanh toán không được để trống');
        }
        const isCash = method === 'CASH';
        const rawAmount = Number(p?.amount);
        if (!Number.isFinite(rawAmount) || rawAmount < 0) {
            throw new BadRequestException('Số tiền thanh toán phải lớn hơn hoặc bằng 0');
        }
        const requestedAmount = Math.round(rawAmount);

        let tenderedAmount = requestedAmount;
        if (p?.tendered_amount !== undefined && p?.tendered_amount !== null) {
            if (!isCash) {
                throw new BadRequestException('Tiền khách đưa chỉ áp dụng cho phương thức tiền mặt (CASH)');
            }
            const rawTendered = Number(p.tendered_amount);
            if (!Number.isFinite(rawTendered) || rawTendered < 0) {
                throw new BadRequestException('Tiền khách đưa phải lớn hơn hoặc bằng 0');
            }
            tenderedAmount = Math.round(rawTendered);
            if (tenderedAmount < requestedAmount) {
                throw new BadRequestException('Tiền khách đưa không được nhỏ hơn số tiền thanh toán tiền mặt');
            }
        }

        return {
            method,
            isCash,
            requestedAmount,
            tenderedAmount,
            cash_account_id: p?.cash_account_id,
            note: p?.note,
        };
    });

    const nonCashTotal = parsed.filter((p) => !p.isCash).reduce((sum, p) => sum + p.requestedAmount, 0);
    if (nonCashTotal > finalTotal) {
        throw new BadRequestException(
            `Tổng các dòng không tiền mặt (${nonCashTotal.toLocaleString('vi-VN')}đ) vượt quá tổng đơn hàng (${finalTotal.toLocaleString('vi-VN')}đ)`,
        );
    }

    const cashTenderedTotal = parsed.filter((p) => p.isCash).reduce((sum, p) => sum + p.tenderedAmount, 0);
    const totalTendered = nonCashTotal + cashTenderedTotal;
    if (totalTendered < finalTotal) {
        throw new BadRequestException(
            `Số tiền thanh toán không đủ (Tổng đơn: ${finalTotal.toLocaleString('vi-VN')}đ, Đã thanh toán: ${totalTendered.toLocaleString('vi-VN')}đ)`,
        );
    }

    const cashRequired = Math.max(0, finalTotal - nonCashTotal);
    const changeAmount = Math.max(0, cashTenderedTotal - cashRequired);

    let remainingCashToRecord = cashRequired;
    const recordedLines: ResolvedPosPaymentLine[] = parsed.map((line) => {
        if (!line.isCash) {
            return {
                ...line,
                recordedAmount: line.requestedAmount,
            };
        }
        const recordedAmount = Math.min(line.tenderedAmount, remainingCashToRecord);
        remainingCashToRecord -= recordedAmount;
        return {
            ...line,
            recordedAmount,
        };
    });

    return {
        finalTotal,
        nonCashTotal,
        cashTenderedTotal,
        totalTendered,
        cashRequired,
        changeAmount,
        recordedLines,
    };
}

export function escapeSqlLikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
// --- CHECKLIST TEMPLATES ---
const EARLY_ORDER_CHECKLIST_TASKS: Array<{ code: string; name: string; sort: number }> = [
    { code: 'SO_SAMPLE', name: 'Xác nhận mẫu (Upload hình, khách duyệt)', sort: 5 },
    { code: 'SO_DEPOSIT', name: 'Thu đặt cọc (30-50%)', sort: 6 },
    { code: 'SO_PLAN', name: 'Lập kế hoạch sản xuất', sort: 7 },
];

const PRE_PRODUCTION_STATUSES = [
    SalesOrderStatus.SO_PENDING,
    SalesOrderStatus.SO_CONFIRMED,
    SalesOrderStatus.SAMPLE_APPROVED,
    SalesOrderStatus.DEPOSITED,
    SalesOrderStatus.PLANNED,
];

const CHECKLIST_TEMPLATES: Record<string, Array<{ code: string; name: string; sort: number }>> = {
    QUOTATION: [
        { code: 'QUOTE_CONTACT', name: 'Liên hệ khách hàng xác nhận yêu cầu', sort: 1 },
        { code: 'QUOTE_SEND', name: 'Gửi báo giá (Link portal / PDF)', sort: 2 },
        { code: 'QUOTE_FOLLOWUP', name: 'Follow-up báo giá (2-3 ngày)', sort: 3 },
        { code: 'QUOTE_CONFIRM', name: 'Xác nhận chốt đơn', sort: 4 },
    ],
    SO_PENDING: EARLY_ORDER_CHECKLIST_TASKS,
    SO_CONFIRMED: EARLY_ORDER_CHECKLIST_TASKS,
    IN_PRODUCTION: [
        { code: 'PROD_UPDATE', name: 'Cập nhật tiến độ cho khách', sort: 8 },
        { code: 'PROD_QC', name: 'Kiểm tra chất lượng (QC) trước hoàn thành', sort: 9 },
    ],
    MANUFACTURING_COMPLETED: [
        { code: 'PROD_FINISH', name: 'Đóng gói & Nhập kho thành phẩm', sort: 9.1 },
        { code: 'DEL_PLAN', name: 'Liên hệ khách lên lịch giao hàng', sort: 9.2 },
    ],
    DELIVERED: [
        { code: 'DEL_CONFIRM', name: 'Xác nhận khách nhận hàng OK', sort: 10 },
        { code: 'DEL_PAYMENT', name: 'Thu công nợ còn lại (50-70%)', sort: 11 },
        { code: 'DEL_INVOICE', name: 'Gửi hóa đơn VAT (nếu có)', sort: 12 },
    ],
    COMPLETED: [
        { code: 'POST_THANKS', name: 'Gửi thư cảm ơn (sau 3 ngày)', sort: 13 },
        { code: 'POST_SURVEY', name: 'Khảo sát hài lòng (sau 7 ngày)', sort: 14 },
        { code: 'POST_UPSELL', name: 'Đề xuất sản phẩm bổ sung (up-sell)', sort: 15 },
        { code: 'POST_CROSSSELL', name: 'Nhắc đặt hàng lại (cross-sell, 30 ngày)', sort: 16 },
    ],
};

/** Nhóm tuổi nợ phải thu theo số ngày (dùng cho báo cáo aging). */
export function agingBucketForDays(daysPast: number): '0-30' | '31-60' | '61-90' | '>90' {
    if (daysPast > 90) return '>90';
    if (daysPast > 60) return '61-90';
    if (daysPast > 30) return '31-60';
    return '0-30';
}

const SERVER_PROMOTION_VAR_KEYS = ['promotion_id', 'promotion_name', 'promotion_discount_amount', 'promotion_usage_released', 'promotion_usage_released_at'] as const;

export const ONLINE_ORDER_REQUIRE_STOCK_KEY = 'ONLINE_ORDER_REQUIRE_STOCK';
// Nhóm NULL, chuỗi rỗng và chỉ khoảng trắng làm một dòng "Chưa phân loại" (dùng cho cả SELECT và GROUP BY).
export const TOP_CATEGORY_EXPR = "COALESCE(NULLIF(TRIM(cat.name), ''), NULLIF(TRIM(p.category), ''), 'Chưa phân loại')";
export const TOP_PRODUCT_CATEGORY_EXPR = "COALESCE(NULLIF(TRIM(cat.name), ''), NULLIF(TRIM(p.category), ''), '')";
// Tỷ lệ phân bổ giá trị phễu có trọng số một lần qua 3 tháng: hiện tại 50%, T+1 30%, T+2 20% (tổng 100%).
export const FORECAST_PIPELINE_ALLOCATION = {
    currentMonth: 0.5,
    nextMonth: 0.3,
    monthAfterNext: 0.2,
} as const;
export const KNOWN_LEAD_SOURCES = ['OUTBOUND', 'REFERRAL', 'FACEBOOK', 'WEBSITE', 'RETURNING_CUSTOMER', 'OTHER'] as const;
export const UNKNOWN_LEAD_SOURCE = 'UNKNOWN';
export const UNKNOWN_LEAD_SOURCE_LABEL = 'Chưa rõ nguồn';

@Injectable()
export class SalesService {
    private readonly logger = new Logger(SalesService.name);
    private posIdempotencyCache = new Map<string, { order: any; expiresAt: number }>();

    constructor(
        @InjectRepository(SalesOrder) public orderRepo: Repository<SalesOrder>,
        @InjectRepository(SalesOrderItem) public itemRepo: Repository<SalesOrderItem>,
        @InjectRepository(ProductSample) public sampleRepo: Repository<ProductSample>,
        @InjectRepository(SalesDelivery) private deliveryRepo: Repository<SalesDelivery>,
        @InjectRepository(SalesComment) private commentRepo: Repository<SalesComment>,
        @InjectRepository(SalesChecklist) private checklistRepo: Repository<SalesChecklist>,
        @InjectRepository(SalesChecklistItem) private checklistItemRepo: Repository<SalesChecklistItem>,
        private systemService: SystemService,
        @InjectRepository(Transaction) private transRepo: Repository<Transaction>,
        @InjectRepository(PriceList) private priceListRepo: Repository<PriceList>,
        @InjectRepository(PriceListRule) private priceListRuleRepo: Repository<PriceListRule>,
        @InjectRepository(User) private userRepo: Repository<User>,
        @InjectRepository(SalesOrderVersion) private versionRepo: Repository<SalesOrderVersion>,
        @InjectRepository(SalesTarget) private targetRepo: Repository<SalesTarget>,
        @InjectRepository(Customer) private customerRepo: Repository<Customer>,
        private productsService: ProductsService,
        private inventoryService: InventoryService,
        @Inject(forwardRef(() => CustomersService)) private customersService: CustomersService,
        private notificationsService: NotificationsService,
        private projectsService: ProjectsService,
        @InjectRepository(Promotion) private promotionRepo: Repository<Promotion>,
        private easyInvoiceService: EasyInvoiceService,
        private emailService: EmailService,
        @Optional()
        @Inject(ENTITLEMENT_PROVIDER)
        private readonly entitlementProvider?: EntitlementProvider,
        @Optional()
        @Inject(TENANT_REGISTRY)
        private readonly tenantRegistry?: TenantRegistry,
        @Optional()
        @Inject(forwardRef(() => HrService))
        private readonly hrService?: HrService,
        @Optional()
        private readonly permCache?: PermissionCacheService,
        @Optional()
        private readonly dataSource?: DataSource,
        @Optional()
        @Inject(forwardRef(() => FinanceService))
        private readonly financeService?: FinanceService,
        @Optional()
        private readonly salesReturnSourceService?: SalesReturnSourceService,
        @Optional()
        private readonly salesReturnService?: SalesReturnService,
        @Optional()
        @InjectRepository(PosShift)
        private readonly posShiftRepo?: Repository<PosShift>,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
        @Optional() private readonly accountingPeriodService?: AccountingPeriodService,
        @Optional() private readonly tenantConfig?: TenantConfigService,
    ) { }


    // ... (Price List Functions - Giữ nguyên) ...
    async validatePriceAgainstPriceList(sku: string, unitPrice: number, currentUserId: number): Promise<boolean> { return true; }
    async createPriceList(data: any) { return this.priceListRepo.save(this.priceListRepo.create(data)); }
    async getAllPriceLists() { return this.priceListRepo.find({ order: { id: 'DESC' } }); }
    async createPriceListRule(id: number, data: any) { return this.priceListRuleRepo.save(this.priceListRuleRepo.create({ ...data, price_list_id: id })); }
    async getPriceListRules(id: number) { return this.priceListRuleRepo.find({ where: { price_list_id: id } }); }

    private async lockOrderCodePrefix(codePrefix: string, manager?: EntityManager): Promise<void> {
        if (!manager || typeof manager.query !== 'function') return;
        const dbType = this.dataSource?.options?.type || (manager as any)?.connection?.options?.type;
        if (dbType && dbType !== 'postgres') return;
        await manager.query(
            "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
            [ORDER_CODE_LOCK_NAMESPACE, codePrefix],
        );
    }

    // --- HELPER: GENERATE ORDER CODE ---
    async generateOrderCode(type: 'SO' | 'QUOTE' | 'SO_WEB', manager?: EntityManager): Promise<string> {
        // SO_WEB = Website order: SO_Web_0001
        // SO = Regular order: SO-YYMM-0001
        // QUOTE = Quotation: BG-YYMM-0001
        const repo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;

        let codePrefix: string;
        let separator: '_' | '-';
        if (type === 'SO_WEB') {
            codePrefix = 'SO_Web_';
            separator = '_';
        } else {
            const prefix = type === 'SO' ? 'SO' : 'BG'; // BG = Báo Giá
            const yymm = todayVN().slice(2, 7).replace('-', '');
            codePrefix = `${prefix}-${yymm}-`;
            separator = '-';
        }

        await this.lockOrderCodePrefix(codePrefix, manager);

        // Tìm mã lớn nhất trong kỳ hiện tại để tăng số thứ tự
        const lastOrder = await repo.createQueryBuilder('order')
            .where('order.order_code LIKE :code', { code: `${codePrefix}%` })
            .orderBy('order.id', 'DESC')
            .getOne();

        let sequence = 1;
        if (lastOrder) {
            const parts = lastOrder.order_code.split(separator);
            const lastSeq = parseInt(parts[parts.length - 1], 10);
            if (!isNaN(lastSeq)) sequence = lastSeq + 1;
        }

        return `${codePrefix}${String(sequence).padStart(4, '0')}`;
    }

    // null / '' = không gửi ngày (giữ mặc định khi tạo, giữ ngày cũ khi sửa) như hành vi trước đây.
    private hasOrderDate(input: unknown): input is string | Date {
        return input !== undefined && input !== null && input !== '';
    }

    private parseOrderDate(input: string | Date): Date {
        try {
            return businessDateStartVN(input);
        } catch (error) {
            if (error instanceof RangeError) throw new BadRequestException('Ngày đơn hàng không hợp lệ');
            throw error;
        }
    }

    async createOrder(data: any, actor?: ScopeActor | null, manager?: EntityManager) {
        if (actor !== undefined && this.ownerScope) {
            await this.assertCustomerScope(actor, data.customer_id);
            data = { ...data, assigned_to_id: await this.ownerScope.initialOwner(actor, data.assigned_to_id) };
        }
        if (manager) {
            const saved = await this.createOrderCore(data, manager);
            await this.runPostCreateOrderEffects(saved, data, manager);
            return saved;
        }

        // Sinh mã + lưu đơn trong cùng transaction để khoá theo tiền tố mã có hiệu lực
        const saved = this.dataSource
            ? await this.dataSource.transaction((manager) => this.createOrderCore(data, manager))
            : await this.createOrderCore(data);
        await this.runPostCreateOrderEffects(saved, data);
        return saved;
    }

    private async assertCustomerScope(actor: ScopeActor | null | undefined, customerId: number) {
        if (actor === undefined || !customerId || Number(customerId) === -1) return;
        const scope = await this.ownerScope?.predicate(actor, 'customer');
        if (!scope) return;
        const visible = await this.customerRepo.createQueryBuilder('customer')
            .where('customer.id = :id', { id: customerId })
            .andWhere(scope.sql, scope.parameters).getExists();
        if (!visible) throw new NotFoundException();
    }

    async createOrderFromPromotion(promotionId: number, orderData: any, manager?: EntityManager) {
        const runInTx = async (manager?: EntityManager) => {
            const promoRepo = manager ? manager.getRepository(Promotion) : this.promotionRepo;
            const result = await promoRepo
                .createQueryBuilder()
                .update(Promotion)
                .set({ used_count: () => 'used_count + 1' })
                .where('id = :id', { id: promotionId })
                .andWhere('(max_uses IS NULL OR used_count < max_uses)')
                .execute();

            if (!result.affected) {
                throw new BadRequestException('Chương trình khuyến mãi đã hết lượt sử dụng');
            }

            const created = await this.createOrderCore(orderData, manager);
            // promotion_id do server ghi (không lấy từ dữ liệu người dùng) để huỷ đơn hoàn đúng lượt KM.
            const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
            created.contract_variables = {
                ...(created.contract_variables && typeof created.contract_variables === 'object' && !Array.isArray(created.contract_variables)
                    ? created.contract_variables : {}),
                promotion_id: promotionId,
            };
            await orderRepo.update({ id: created.id }, { contract_variables: created.contract_variables });
            return created;
        };

        if (manager) {
            const saved = await runInTx(manager);
            await this.runPostCreateOrderEffects(saved, orderData, manager);
            return saved;
        }

        const saved = this.dataSource
            ? await this.dataSource.transaction((manager) => runInTx(manager))
            : await runInTx();

        await this.runPostCreateOrderEffects(saved, orderData);
        return saved;
    }

    private async createOrderCore(data: any, manager?: EntityManager) {
        const orderRepo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        const customerRepo = manager ? manager.getRepository(Customer) : this.customerRepo;
        const itemManager = manager || this.orderRepo.manager;

        // --- AUTO GENERATE CODE IF NEEDED ---
        let orderCode = data.order_code;
        const isWebOrder = data.order_source === 'WEBSITE';
        const usesCatalogPrice = isWebOrder || data.order_source === 'B2B_PORTAL' || data.order_source === 'B2B_PORTAL_PROMO';
        // Custom portal quotes already carry a server-calculated configuration price.
        const orderSource = usesCatalogPrice || data.order_source === 'B2B_PORTAL_CUSTOM' ? data.order_source : 'ERP';

        if (!orderCode || orderCode.startsWith('AUTO-')) {
            // Use SO_WEB for website orders, QUOTE for quotations, SO for regular
            const codeType = data.is_quotation ? 'QUOTE' : (isWebOrder ? 'SO_WEB' : 'SO');
            orderCode = await this.generateOrderCode(codeType, manager);
        }

        let customerName = data.customer_name;
        if (data.customer_id === -1) {
            customerName = INTERNAL_PRODUCTION_CUSTOMER_NAME;
        } else if (data.customer_id) {
            const cust = await customerRepo.findOne({ where: { id: data.customer_id } });
            // DEL-SOFT: không tạo đơn/báo giá mới cho khách đã ngừng sử dụng
            assertCatalogActiveForNewDocument(cust, `Khách hàng ${cust?.code || cust?.name || `#${data.customer_id}`}`);
            if (cust && !customerName) customerName = cust.name;
        }

        const vatRate = data.vat_rate !== undefined && data.vat_rate !== null ? Number(data.vat_rate) : 0;
        const shippingFee = data.shipping_fee !== undefined && data.shipping_fee !== null ? Number(data.shipping_fee) : 0;
        const discountRate = data.discount_rate !== undefined && data.discount_rate !== null ? Number(data.discount_rate) : 0;
        const discountAmount = data.discount_amount !== undefined && data.discount_amount !== null ? Number(data.discount_amount) : 0;

        const order = orderRepo.create({
            order_code: orderCode,
            customer: (data.customer_id && data.customer_id !== -1) ? { id: data.customer_id } : null,
            customer_name: customerName,
            order_date: this.hasOrderDate(data.order_date) ? this.parseOrderDate(data.order_date) : undefined,
            delivery_date: data.delivery_date,
            status: data.is_quotation ? SalesOrderStatus.QUOTATION : SalesOrderStatus.SO_PENDING,
            uuid: uuidv4(),
            vat_company_name: data.vat_company_name, vat_tax_code: data.vat_tax_code, vat_address: data.vat_address, vat_rate: vatRate,
            vat_invoice_link: data.vat_invoice_link, vat_email: data.vat_email,
            require_invoice: data.require_invoice !== undefined ? data.require_invoice : true,
            shipping_address: data.shipping_address, receiver_name: data.receiver_name, receiver_phone: data.receiver_phone, shipping_carrier: data.shipping_carrier, shipping_fee: shippingFee,
            discount_rate: discountRate,
            discount_amount: discountAmount,
            deposit_percent: Number(data.deposit_percent) || 0,
            deposit_amount: Number(data.deposit_amount) || 0,
            payment_note: data.payment_note, terms_content: data.terms_content, note: data.note, internal_note: data.internal_note ?? null,
            assigned_to: data.assigned_to_id ? { id: data.assigned_to_id } as any : null,
            paid_amount: 0,
            payment_status: PaymentStatus.UNPAID,
            order_source: orderSource,
        });

        const validItems = (data.items || []).filter((i: any) => i.sku);

        const orderItems = await Promise.all(validItems.map(async (itemData: any) => {
            const qty = Number(itemData.quantity);
            const product = await this.productsService.findOneBySku(itemData.sku);
            assertCatalogActiveForNewDocument(product as any, `Sản phẩm ${itemData.sku}`);
            if (usesCatalogPrice && !product) {
                throw new BadRequestException(`Không tìm thấy sản phẩm ${itemData.sku}`);
            }

            const requestedPrice = itemData.unit_price !== undefined ? itemData.unit_price : itemData.price;
            // Đơn WEBSITE tính đúng giá storefront hiển thị: giá KM web → giá web → giá gốc.
            const catalogPrice = isWebOrder
                ? (Number(product?.website_sale_price) || Number(product?.website_price) || Number(product?.base_price) || 0)
                : product?.base_price;
            const price = Number((usesCatalogPrice ? catalogPrice : requestedPrice) ?? 0);
            const sub = qty * price;

            return itemManager.create(SalesOrderItem, {
                sku: itemData.sku,
                product: product,
                quantity: qty,
                unit_price: price,
                subtotal: sub,
                variant_color: itemData.variant_color,
                vat_content: itemData.vat_content,
                sample_image: itemData.sample_image,
                image_url: itemData.image_url || (product ? product.image_url : null), // <--- Prioritize User Input
                position: validItems.indexOf(itemData) + 1, // Save Position
                price_ranges: itemData.price_ranges,
                customer_note: itemData.customer_note,
                internal_note: itemData.internal_note
            });
        }));

        order.items = orderItems;

        const isOnlineCatalogOrder =
            orderSource === 'WEBSITE' ||
            orderSource === 'B2B_PORTAL' ||
            orderSource === 'B2B_PORTAL_PROMO';
        if (isOnlineCatalogOrder && await this.isOnlineOrderStockCheckEnabled()) {
            await this.reserveOnlineOrderStock(orderItems, manager);
        }

        const calc = calculateOrderTotals({
            items: orderItems,
            discount_rate: order.discount_rate,
            discount_amount: order.discount_amount,
            vat_rate: order.vat_rate,
            shipping_fee: order.shipping_fee,
        });
        order.discount_amount = calc.discountAmount;
        order.total_amount = calc.totalAmount;
        order.status = data.is_quotation ? SalesOrderStatus.QUOTATION : SalesOrderStatus.SO_PENDING;
        order.paid_amount = 0;
        order.payment_status = PaymentStatus.UNPAID;
        order.post_create_status = 'PENDING';
        order.post_create_state = {
            checklist_done: false,
            log_done: false,
            notification_done: false,
            actor_user_id: data.user_id ?? null,
            actor_username: data.username ?? null,
            attempts: 0,
            last_attempt_at: null,
        };
        order.post_create_error = null;
        order.post_create_attempts = 0;
        // Mốc thời gian tạo: cron chỉ nhận đơn PENDING sau cửa sổ thử lại, nhường lượt đầu cho request.
        order.post_create_last_attempt_at = new Date();

        return orderRepo.save(order);
    }

    /** Trần số lần chạy hiệu ứng sau tạo đơn; quá trần chuyển NEEDS_ATTENTION, cần người xử lý. */
    static readonly POST_CREATE_MAX_ATTEMPTS = 10;
    /** Cửa sổ chống chạy trùng: lần chạy (kể cả RUNNING bị treo) cũ hơn mức này mới được nhận lại. */
    static readonly POST_CREATE_RETRY_WINDOW_MS = 5 * 60 * 1000;

    private async persistPostCreateTracking(
        orderId: number,
        status: string,
        state: NonNullable<SalesOrder['post_create_state']>,
        errorMsg: string | null,
        manager?: EntityManager,
    ): Promise<void> {
        const repo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        if (repo && typeof repo.update === 'function') {
            await repo.update(
                { id: orderId },
                {
                    post_create_status: status,
                    post_create_state: state,
                    post_create_error: errorMsg,
                } as any,
            );
        }
    }

    /**
     * Nhận việc chạy hiệu ứng sau tạo đơn bằng UPDATE có điều kiện (chỉ 1 bên thắng giữa request và cron).
     * - REQUEST: đơn vừa tạo, PENDING và chưa chạy lần nào.
     * - RETRY (cron): PENDING/FAILED/RUNNING treo, chưa đạt trần, lần chạy gần nhất cũ hơn cửa sổ.
     * Trả về số lần chạy sau khi nhận, hoặc null nếu bên khác đã nhận.
     */
    private async claimPostCreateEffects(
        order: SalesOrder,
        mode: 'REQUEST' | 'RETRY',
        manager?: EntityManager,
    ): Promise<number | null> {
        const repo = manager ? manager.getRepository(SalesOrder) : this.orderRepo;
        const prevAttempts = Number(order.post_create_attempts || 0);
        const nextAttempts = prevAttempts + 1;
        if (!repo || typeof repo.update !== 'function') return nextAttempts;
        const now = new Date();
        const cutoff = new Date(now.getTime() - SalesService.POST_CREATE_RETRY_WINDOW_MS);
        const criteria: any =
            mode === 'REQUEST'
                ? { id: order.id, post_create_status: 'PENDING', post_create_attempts: 0 }
                : {
                      id: order.id,
                      post_create_status: In(['PENDING', 'FAILED', 'RUNNING']),
                      post_create_attempts: prevAttempts,
                      post_create_last_attempt_at: Or(IsNull(), LessThan(cutoff)),
                  };
        if (mode === 'RETRY' && prevAttempts >= SalesService.POST_CREATE_MAX_ATTEMPTS) return null;
        const result: any = await repo.update(criteria, {
            post_create_status: 'RUNNING',
            post_create_attempts: nextAttempts,
            post_create_last_attempt_at: now,
        } as any);
        if (!result || Number(result.affected ?? 0) < 1) return null;
        order.post_create_status = 'RUNNING';
        order.post_create_attempts = nextAttempts;
        order.post_create_last_attempt_at = now;
        return nextAttempts;
    }

    async runPostCreateOrderEffects(
        saved: SalesOrder,
        data: any = {},
        manager?: EntityManager,
        options?: { claimedAttempts?: number },
    ) {
        const attempts = options?.claimedAttempts ?? (await this.claimPostCreateEffects(saved, 'REQUEST', manager));
        if (attempts == null) {
            this.logger.warn(`Post-create effects for order #${saved.id} already claimed elsewhere; skipping`);
            return;
        }
        const prevState = saved.post_create_state || {};
        const state: NonNullable<SalesOrder['post_create_state']> = {
            checklist_done: Boolean(prevState.checklist_done),
            log_done: Boolean(prevState.log_done),
            notification_done: Boolean(prevState.notification_done),
            actor_user_id: data?.user_id ?? prevState.actor_user_id ?? null,
            actor_username: data?.username ?? prevState.actor_username ?? null,
            attempts,
            last_attempt_at: new Date().toISOString(),
        };
        const stateBefore = { checklist_done: state.checklist_done, log_done: state.log_done };

        const runEffects = async (effectsManager?: EntityManager) => {
            // AUTO-INIT CHECKLIST (idempotent by task_code)
            if (!state.checklist_done) {
                await this.applyChecklistStage(saved.id, saved.status, effectsManager);
                state.checklist_done = true;
            }

            if (!state.log_done) {
                await this.systemService.logAction(
                    'SALES',
                    'CREATE_ORDER',
                    `Created Order/Quote ${saved.order_code}`,
                    state.actor_user_id ?? undefined,
                    state.actor_username ?? undefined,
                    saved.order_code,
                    undefined,
                    undefined,
                    undefined,
                    effectsManager,
                );
                state.log_done = true;
            }

            // --- NOTIFICATION: Assignee ---
            if (!state.notification_done) {
                const assigneeId = saved.assigned_to?.id ?? saved.assigned_to_id;
                if (assigneeId && Number(assigneeId) !== Number(state.actor_user_id)) {
                    await this.notificationsService.create({
                        user_id: Number(assigneeId),
                        title: 'Bạn được giao đơn hàng mới',
                        message: `Bạn được giao phụ trách đơn hàng ${saved.order_code}`,
                        type: 'INFO',
                        link: saved.status === 'QUOTATION' ? `/sales?order=${saved.id}&highlight=order-${saved.id}` : `/orders?order=${saved.id}&highlight=order-${saved.id}`,
                        is_read: false,
                    });
                }
                state.notification_done = true;
            }
        };

        // Trong transaction của bên gọi: chạy trong SAVEPOINT (manager.transaction lồng nhau) để lỗi DB
        // chỉ rollback phần hiệu ứng, không làm hỏng transaction tạo đơn.
        const useSavepoint = Boolean(manager && typeof (manager as any).transaction === 'function');

        try {
            if (useSavepoint) {
                await manager!.transaction((savepointManager) => runEffects(savepointManager));
            } else {
                await runEffects(manager);
            }

            saved.post_create_status = 'COMPLETED';
            saved.post_create_state = state;
            saved.post_create_error = null;
            await this.persistPostCreateTracking(saved.id, 'COMPLETED', state, null, manager);
        } catch (err: any) {
            if (useSavepoint) {
                // Checklist/log ghi qua savepoint đã bị rollback cùng lỗi
                state.checklist_done = stateBefore.checklist_done;
                state.log_done = stateBefore.log_done;
            }
            const errMsg = err?.message ? String(err.message).slice(0, 1000) : 'Post-create effect failed';
            this.logger.error(
                `Post-create order effects failed for ${saved.order_code} (#${saved.id}): ${errMsg}`,
                err?.stack,
            );
            const failedStatus = attempts >= SalesService.POST_CREATE_MAX_ATTEMPTS ? 'NEEDS_ATTENTION' : 'FAILED';
            saved.post_create_status = failedStatus;
            saved.post_create_state = state;
            saved.post_create_error = errMsg;
            try {
                await this.persistPostCreateTracking(saved.id, failedStatus, state, errMsg, manager);
            } catch (persistErr: any) {
                this.logger.error(
                    `Failed to persist post-create failure state for order #${saved.id}: ${persistErr?.message || persistErr}`,
                );
            }
        }
    }

    async retryPendingPostCreateOrderEffects(limit = 50): Promise<{
        processed: number;
        succeeded: number;
        failed: number;
    }> {
        if (!this.orderRepo || typeof this.orderRepo.find !== 'function') {
            return { processed: 0, succeeded: 0, failed: 0 };
        }
        const max = SalesService.POST_CREATE_MAX_ATTEMPTS;
        const cutoff = new Date(Date.now() - SalesService.POST_CREATE_RETRY_WINDOW_MS);
        const retryable = ['PENDING', 'FAILED', 'RUNNING'];

        // Đơn đã hết lượt (kể cả RUNNING treo ở lần cuối) chuyển trạng thái cần người xử lý
        if (typeof this.orderRepo.update === 'function') {
            await this.orderRepo.update(
                {
                    post_create_status: In(retryable),
                    post_create_attempts: MoreThanOrEqual(max),
                    post_create_last_attempt_at: Or(IsNull(), LessThan(cutoff)),
                } as any,
                { post_create_status: 'NEEDS_ATTENTION' } as any,
            );
        }

        const pendingOrders = await this.orderRepo.find({
            where: { post_create_status: In(retryable), post_create_attempts: LessThan(max) } as any,
            order: { post_create_last_attempt_at: { direction: 'ASC', nulls: 'FIRST' }, id: 'ASC' } as any,
            take: limit,
        });

        let processed = 0;
        let succeeded = 0;
        let failed = 0;
        for (const order of pendingOrders || []) {
            if (order.post_create_status === 'COMPLETED' || order.post_create_status === 'NEEDS_ATTENTION') continue;
            const lastAttempt = order.post_create_last_attempt_at ? new Date(order.post_create_last_attempt_at) : null;
            if (lastAttempt && lastAttempt.getTime() >= cutoff.getTime()) continue;
            const claimedAttempts = await this.claimPostCreateEffects(order, 'RETRY');
            if (claimedAttempts == null) continue;
            processed += 1;
            const state = order.post_create_state || {};
            await this.runPostCreateOrderEffects(
                order,
                {
                    user_id: state.actor_user_id ?? undefined,
                    username: state.actor_username ?? undefined,
                },
                undefined,
                { claimedAttempts },
            );
            if (order.post_create_status === 'COMPLETED') {
                succeeded += 1;
            } else {
                failed += 1;
            }
        }

        return { processed, succeeded, failed };
    }

    /** Trạng thái hiệu ứng sau tạo đơn cần người xem: lỗi đang chờ thử lại hoặc đã hết lượt tự động. */
    static readonly POST_CREATE_ATTENTION_STATUSES = ['FAILED', 'NEEDS_ATTENTION'];
    static readonly POST_CREATE_ATTENTION_LIMIT = 200;

    /**
     * Danh sách đơn có hiệu ứng sau tạo đơn bị lỗi (FAILED/NEEDS_ATTENTION) của tenant hiện tại.
     * Chỉ trả cột cần cho màn theo dõi, áp phạm vi phụ trách như danh sách đơn, tối đa 200 dòng.
     */
    async listPostCreateAttentionOrders(actor?: ScopeActor | null): Promise<{
        total: number;
        items: Array<{
            id: number;
            order_code: string;
            status: string;
            post_create_status: string;
            post_create_attempts: number;
            post_create_last_attempt_at: Date | null;
            post_create_error: string | null;
            order_date: Date | null;
        }>;
    }> {
        const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'owner') : null;
        const qb = this.orderRepo
            .createQueryBuilder('owner')
            .select([
                'owner.id',
                'owner.order_code',
                'owner.status',
                'owner.post_create_status',
                'owner.post_create_attempts',
                'owner.post_create_last_attempt_at',
                'owner.post_create_error',
                'owner.order_date',
            ])
            .where('owner.post_create_status IN (:...attnStatuses)', {
                attnStatuses: SalesService.POST_CREATE_ATTENTION_STATUSES,
            });
        if (scope) qb.andWhere(scope.sql, scope.parameters);
        qb.orderBy('owner.post_create_last_attempt_at', 'DESC', 'NULLS LAST')
            .addOrderBy('owner.id', 'DESC')
            .take(SalesService.POST_CREATE_ATTENTION_LIMIT);
        const [rows, total] = await qb.getManyAndCount();
        return {
            total,
            items: rows.map((o: any) => ({
                id: o.id,
                order_code: o.order_code,
                status: o.status,
                post_create_status: o.post_create_status,
                post_create_attempts: Number(o.post_create_attempts || 0),
                post_create_last_attempt_at: o.post_create_last_attempt_at ?? null,
                post_create_error: o.post_create_error ?? null,
                order_date: o.order_date ?? null,
            })),
        };
    }

    /**
     * Chạy lại thủ công hiệu ứng sau tạo đơn cho đơn FAILED/NEEDS_ATTENTION.
     * Nhận việc bằng UPDATE có điều kiện (đặt RUNNING, lượt về 1, mốc thời gian = bây giờ) nên cron
     * không nhận trùng trong cửa sổ chống chạy trùng; sau đó chạy ngay qua đường xử lý sẵn có.
     * Lỗi lần này chỉ tính 1 lượt, cron sẽ tự thử lại tiếp như đơn mới bị lỗi.
     */
    async retryPostCreateOrderEffects(orderId: number): Promise<{
        id: number;
        post_create_status: string;
        post_create_attempts: number;
        post_create_error: string | null;
    }> {
        const order = await this.orderRepo.findOne({ where: { id: orderId } as any });
        if (!order) throw new NotFoundException(`Không tìm thấy đơn hàng #${orderId}`);
        const allowed = SalesService.POST_CREATE_ATTENTION_STATUSES;
        const conflict = () =>
            new ConflictException(
                `Đơn ${order.order_code} đang ở trạng thái ${order.post_create_status}; chỉ chạy lại được khi lỗi hoặc cần xử lý`,
            );
        if (!allowed.includes(order.post_create_status)) throw conflict();

        const now = new Date();
        const claimed: any = await this.orderRepo.update(
            // Kèm số lần chạy đã đọc: nếu cron vừa chạy xen giữa thì không chiếm được (409), tránh chạy lại hiệu ứng đã xong.
            { id: order.id, post_create_status: In(allowed), post_create_attempts: order.post_create_attempts } as any,
            {
                post_create_status: 'RUNNING',
                post_create_attempts: 1,
                post_create_last_attempt_at: now,
            } as any,
        );
        if (!claimed || Number(claimed.affected ?? 0) < 1) {
            const fresh = await this.orderRepo.findOne({ where: { id: order.id } as any });
            if (fresh) order.post_create_status = fresh.post_create_status;
            throw conflict();
        }
        order.post_create_status = 'RUNNING';
        order.post_create_attempts = 1;
        order.post_create_last_attempt_at = now;

        const state = order.post_create_state || {};
        await this.runPostCreateOrderEffects(
            order,
            {
                user_id: state.actor_user_id ?? undefined,
                username: state.actor_username ?? undefined,
            },
            undefined,
            { claimedAttempts: 1 },
        );
        return {
            id: order.id,
            post_create_status: order.post_create_status,
            post_create_attempts: Number(order.post_create_attempts || 0),
            post_create_error: order.post_create_error ?? null,
        };
    }

    @Cron('*/5 * * * *')
    async retryPendingPostCreateEffectsCron() {
        const tenants = this.tenantRegistry
            ? await this.tenantRegistry.list()
            : [DEFAULT_TENANT_CONTEXT];

        for (const tenant of tenants) {
            try {
                await TenantContext.run(tenant, async () => {
                    if (this.entitlementProvider && !(await this.entitlementProvider.isEnabled(PackageKey.SALES))) {
                        return;
                    }
                    await this.retryPendingPostCreateOrderEffects();
                });
            } catch (err) {
                this.logger.error(
                    `Failed retryPendingPostCreateEffectsCron for tenant ${tenant.tenantId}:`,
                    err,
                );
            }
        }
    }

    private resolvePosTenantKey(): string | null {
        try {
            const ctx = TenantContext.current();
            const tenantId = typeof ctx?.tenantId === 'string' ? ctx.tenantId.trim() : '';
            const schema = typeof ctx?.schema === 'string' ? ctx.schema.trim() : '';
            if (!tenantId && !schema) return null;
            return `${tenantId}:${schema}`;
        } catch {
            return null;
        }
    }

    private resolvePosUserKey(actor?: any): string {
        const rawUserId = actor?.id ?? actor?.userId ?? actor?.sub ?? actor?.username;
        if (rawUserId !== undefined && rawUserId !== null) {
            const normalized = String(rawUserId).trim();
            if (normalized !== '') return normalized;
        }
        return 'anonymous';
    }

    async isSystemFlagEnabled(key: string, defaultValue = false): Promise<boolean> {
        if (!this.systemService || typeof this.systemService.getValue !== 'function') {
            return defaultValue;
        }
        try {
            const raw = await this.systemService.getValue(key);
            if (raw === null || raw === undefined) return defaultValue;
            const normalized = String(raw).trim().toLowerCase();
            if (!normalized) return defaultValue;
            if (normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'off') {
                return false;
            }
            if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on') {
                return true;
            }
            return defaultValue;
        } catch {
            return defaultValue;
        }
    }

    private normalizeShiftBusinessDate(value: string | Date | null | undefined): string {
        if (value === null || value === undefined) return '';
        const normalized = typeof value === 'string' ? value.trim() : value;
        if (normalized === '') return '';
        if (normalized instanceof Date || typeof normalized === 'string') {
            try {
                return toBusinessDate(normalized);
            } catch {
                return typeof normalized === 'string' ? normalized.slice(0, 10) : '';
            }
        }
        return String(normalized).trim().slice(0, 10);
    }

    /**
     * Resolve and lock the cashier's OPEN POS shift BEFORE Warehouse -> Product -> InventoryStock locks.
     * When POS_SHIFT_REQUIRED is disabled, returns the matching OPEN shift id if present, otherwise null.
     */
    private async resolvePosShiftForCheckoutInTx(
        manager: EntityManager,
        dto: PosCheckoutDto,
        currentDate: string,
        actor?: any,
    ): Promise<number | null> {
        const shiftRequired = await this.isSystemFlagEnabled(POS_SHIFT_REQUIRED_KEY, true);
        const requireSameDay = await this.isSystemFlagEnabled(POS_SHIFT_REQUIRE_SAME_DAY_KEY, true);
        const posShiftRepo = manager?.getRepository?.(PosShift) ?? this.posShiftRepo;
        const actorId = Number(actor?.id ?? actor?.userId);
        const hasValidActorId = Number.isInteger(actorId) && actorId > 0;
        const hasRequestedShiftId = dto.pos_shift_id !== undefined && dto.pos_shift_id !== null;
        const requestedShiftId = hasRequestedShiftId ? Number(dto.pos_shift_id) : null;

        if (hasRequestedShiftId && (!Number.isInteger(requestedShiftId) || (requestedShiftId as number) <= 0)) {
            if (shiftRequired) {
                throw new BadRequestException('pos_shift_id không hợp lệ (phải là số nguyên dương)');
            }
            return null;
        }

        if (!hasValidActorId) {
            if (shiftRequired) {
                throw new BadRequestException('Chưa mở ca thu ngân. Không xác định được thu ngân thực hiện thanh toán POS');
            }
            return null;
        }

        if (!posShiftRepo || typeof posShiftRepo.findOne !== 'function') {
            if (shiftRequired) {
                throw new BadRequestException('Chưa mở ca thu ngân. Không thể kiểm tra thông tin ca thu ngân');
            }
            return null;
        }

        const shift = requestedShiftId !== null
            ? await posShiftRepo.findOne({
                where: { id: requestedShiftId },
                lock: { mode: 'pessimistic_write' },
            })
            : await posShiftRepo.findOne({
                where: { cashier_id: actorId, status: 'OPEN' },
                order: { opened_at: 'DESC', id: 'DESC' },
                lock: { mode: 'pessimistic_write' },
            });

        if (!shiftRequired) {
            if (shift && Number(shift.cashier_id) === actorId && shift.status === 'OPEN') {
                return shift.id;
            }
            return null;
        }

        if (!shift) {
            throw new BadRequestException('Chưa mở ca thu ngân. Vui lòng mở ca làm việc trước khi thanh toán POS');
        }
        if (Number(shift.cashier_id) !== actorId) {
            throw new BadRequestException('Chưa mở ca thu ngân hợp lệ: ca thu ngân được chọn thuộc người khác');
        }
        if (shift.status !== 'OPEN') {
            throw new BadRequestException(`Chưa mở ca thu ngân: ca ${shift.shift_code || '#' + shift.id} đã đóng`);
        }
        if (requireSameDay) {
            const shiftDate = this.normalizeShiftBusinessDate(shift.business_date);
            if (shiftDate !== currentDate) {
                throw new BadRequestException(
                    `Ca thu ngân ${shift.shift_code || '#' + shift.id} thuộc ngày ${shiftDate} khác ngày hiện tại (${currentDate}). Vui lòng đóng ca cũ trước khi bán`,
                );
            }
        }
        return shift.id;
    }

    async posCheckout(dto: PosCheckoutDto, actor?: any, clientRequestIdHeader?: string) {
        const rawRequestId = clientRequestIdHeader || dto.client_request_id;
        const clientRequestId = rawRequestId ? String(rawRequestId).trim() : '';
        if (!clientRequestId) {
            throw new BadRequestException('Thiếu mã yêu cầu chống lặp khi thanh toán POS (client_request_id)');
        }
        if (!POS_CLIENT_REQUEST_ID_REGEX.test(clientRequestId)) {
            throw new BadRequestException('client_request_id không hợp lệ (tối đa 64 ký tự, chỉ gồm [A-Za-z0-9_-])');
        }

        const tenantKey = this.resolvePosTenantKey();
        const userKey = this.resolvePosUserKey(actor);
        const posCacheKey = tenantKey ? `${tenantKey}:${userKey}:${clientRequestId}` : null;

        if (posCacheKey) {
            const cached = this.posIdempotencyCache.get(posCacheKey);
            if (cached) {
                if (Date.now() < cached.expiresAt) {
                    return cached.order;
                }
                this.posIdempotencyCache.delete(posCacheKey);
            }
        }

        // 2. Validate items
        const rawItems = dto.items || [];
        if (!rawItems || rawItems.length === 0) {
            throw new BadRequestException('Giỏ hàng trống');
        }

        for (const item of rawItems) {
            if (Number(item.quantity) <= 0) {
                throw new BadRequestException('Số lượng sản phẩm phải lớn hơn 0');
            }
        }

        // 3. Resolve products and enforce server pricing based on RBAC permissions (no string role/username bypass)
        let canOverridePrice = false;
        const actorGroupId = actor?.groupId || actor?.group_id;
        if (actorGroupId && this.permCache) {
            canOverridePrice = await this.permCache.hasAny(actorGroupId, [{ module: 'SALES', action: 'update' }]);
        }
        const orderItemsData: any[] = [];
        const priceOverrides: Array<{ product_id: number; sku: string; base_price: number; unit_price: number }> = [];

        for (let idx = 0; idx < rawItems.length; idx++) {
            const item = rawItems[idx];
            let product: any = null;
            if (item.product_id) {
                product = await this.productsService.findOne(item.product_id);
            }
            if (!product && item.sku) {
                product = await this.productsService.findOneBySku(item.sku);
            }
            if (!product) {
                throw new BadRequestException(`Sản phẩm không tồn tại: ${item.sku || item.product_id}`);
            }

            const serverBasePrice = Number(product.base_price || 0);
            let unitPrice = serverBasePrice;
            if (canOverridePrice && item.unit_price !== undefined && item.unit_price !== null) {
                const requestedPrice = Number(item.unit_price);
                if (!Number.isFinite(requestedPrice) || requestedPrice < 0) {
                    throw new BadRequestException(`Đơn giá không hợp lệ cho sản phẩm ${product.sku}`);
                }
                if (requestedPrice !== serverBasePrice) {
                    priceOverrides.push({
                        product_id: product.id,
                        sku: product.sku,
                        base_price: serverBasePrice,
                        unit_price: requestedPrice,
                    });
                }
                unitPrice = requestedPrice;
            }

            const qty = Number(item.quantity);
            const subtotal = Math.round(qty * unitPrice);

            orderItemsData.push({
                product,
                sku: product.sku,
                quantity: qty,
                unit_price: unitPrice,
                subtotal: subtotal,
                position: idx + 1,
            });
        }

        // 4. Validate manual discounts and calculate base totals
        const discountRateInput = Number(dto.discount_rate) || 0;
        const discountAmountInput = Number(dto.discount_amount) || 0;
        if (discountRateInput < 0 || discountAmountInput < 0) {
            throw new BadRequestException('Chiết khấu không được âm');
        }

        const manualCalc = calculateOrderTotals({
            items: orderItemsData,
            discount_rate: discountRateInput,
            discount_amount: discountAmountInput,
            vat_rate: Number(dto.vat_rate) || 0,
            shipping_fee: Number(dto.shipping_fee) || 0,
        });
        const manualDiscountAmount = manualCalc.discountAmount;
        // Cùng quy tắc ưu tiên với calculateOrderTotals: có discount_amount thì bỏ qua discount_rate
        const appliedDiscountRateInput = discountAmountInput > 0 ? 0 : discountRateInput;

        // Enforce POS max discount limit on manual discount unless user has permission to override price/discount
        const maxDiscountConfig = await this.systemService.getValue('POS_MAX_DISCOUNT_RATE');
        const maxDiscountRate = maxDiscountConfig !== null && !isNaN(Number(maxDiscountConfig))
            ? Number(maxDiscountConfig)
            : 10;
        // 37-08: ghi nhận người duyệt khi giảm vượt hạn mức (chỉ người có SALES:update mới vượt được)
        const manualEffectiveRate = manualCalc.itemsSubtotal > 0
            ? (manualDiscountAmount / manualCalc.itemsSubtotal) * 100
            : 0;
        const discountExceedsLimit = manualDiscountAmount > 0 && (manualEffectiveRate > maxDiscountRate + 0.0001 || appliedDiscountRateInput > maxDiscountRate);
        const approverId = Number(actor?.id ?? actor?.userId);
        const discountApprovedBy = canOverridePrice && discountExceedsLimit && Number.isSafeInteger(approverId) && approverId > 0
            ? approverId
            : null;
        if (!canOverridePrice) {

            if (discountRateInput > maxDiscountRate) {
                throw new BadRequestException(`Tỷ lệ chiết khấu (${discountRateInput}%) vượt quá hạn mức cho phép (${maxDiscountRate}%)`);
            }

            const itemsSubtotal = manualCalc.itemsSubtotal;
            if (itemsSubtotal > 0) {
                const effectiveDiscountRate = (manualDiscountAmount / itemsSubtotal) * 100;
                if (effectiveDiscountRate > maxDiscountRate + 0.0001) {
                    throw new BadRequestException(`Chiết khấu (${manualDiscountAmount.toLocaleString('vi-VN')}đ ~ ${effectiveDiscountRate.toFixed(1)}%) vượt quá hạn mức cho phép (${maxDiscountRate}%)`);
                }
            } else if (manualDiscountAmount > 0) {
                throw new BadRequestException(`Chiết khấu vượt quá hạn mức cho phép (${maxDiscountRate}%)`);
            }
        }

        // 5. Validate payments basic shape (and full amounts when no server-side promotion is attached)
        const payments = dto.payments || [];
        const hasPromotion = dto.promotion_id !== undefined && dto.promotion_id !== null;
        if (!hasPromotion) {
            assertPosExpectedTotal(dto.expected_total_amount, manualCalc.totalAmount);
            resolvePosPayments(payments, manualCalc.totalAmount);
        } else if (!Array.isArray(payments) || payments.length === 0) {
            throw new BadRequestException('Chưa nhập thông tin thanh toán');
        }

        // 6. Check negative stock policy
        const allowNegativeVal = await this.systemService.getValue('ALLOW_NEGATIVE_STOCK_POS');
        const allowNegative = allowNegativeVal === 'true';

        // 7. Execute transaction
        const executeInTransaction = async (manager: EntityManager) => {
            // Idempotency within transaction: acquire advisory lock on postgres and verify existing order
            const dbType = this.dataSource?.options?.type || manager.connection?.options?.type;
            if (dbType === 'postgres') {
                await manager.query(
                    "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
                    [POS_CHECKOUT_LOCK_NAMESPACE, clientRequestId],
                );
            }

            const escapedClientRequestId = escapeSqlLikePattern(clientRequestId);
            const existingOrder = await manager.getRepository(SalesOrder).findOne({
                where: [{
                    payment_note: Raw(
                        (column) => `${column} LIKE :clientRequestPattern ESCAPE '\\'`,
                        { clientRequestPattern: `%[client_request_id:${escapedClientRequestId}]%` },
                    ),
                }],
                relations: ['items', 'items.product']
            });
            if (existingOrder) {
                const pending = Number(existingOrder.paid_amount) < Number(existingOrder.total_amount)
                    ? await manager.getRepository(Transaction).find({
                        where: { reference_code: existingOrder.order_code, reference_type: 'SALES', type: 'INCOME', status: 'DRAFT' },
                        select: ['payment_method', 'amount'],
                    }) : [];
                const pending_transfer_amount = pending.reduce((sum, tx) =>
                    sum + (isPosTransfer(tx.payment_method) ? Number(tx.amount) : 0), 0);
                return { order: Object.assign(existingOrder, { pending_transfer_amount }), isExisting: true };
            }

            // Lock POS shift row before Promotion -> SO prefix -> Warehouse -> Product -> InventoryStock.
            const nowStr = todayVN();
            const posShiftId = await this.resolvePosShiftForCheckoutInTx(manager, dto, nowStr, actor);

            if (payments.some((p: any) => Number(p.amount) > 0) && this.financeService?.assertPeriodOpenForDate) {
                await this.financeService.assertPeriodOpenForDate(nowStr, manager, {
                    contextLabel: 'thanh toán POS',
                });
            }

            let customerName = dto.customer_name || 'Khách lẻ';
            let customerId: number | null = dto.customer_id || null;
            if (customerId && customerId !== -1) {
                const cust = await manager.getRepository(Customer).findOne({ where: { id: customerId } });
                assertCatalogActiveForNewDocument(cust, `Khách hàng ${cust?.code || cust?.name || `#${customerId}`}`);
                if (cust) customerName = cust.name;
            } else {
                customerId = null;
            }

            // Lock and validate promotion server-side (never trust client discount values)
            let lockedPromotion: Promotion | null = null;
            let promoDiscountAmount = 0;
            let appliedPromotionInfo: { id: number; name: string; discount_type: string; discount_amount: number } | null = null;
            const promoRepo = manager.getRepository(Promotion) ?? this.promotionRepo;
            if (hasPromotion) {
                const promotionId = Number(dto.promotion_id);
                if (!Number.isInteger(promotionId) || promotionId <= 0) {
                    throw new BadRequestException('promotion_id không hợp lệ');
                }
                lockedPromotion = await promoRepo.findOne({
                    where: { id: promotionId },
                    lock: { mode: 'pessimistic_write' },
                });
                if (!lockedPromotion) {
                    throw new BadRequestException(`Chương trình khuyến mãi #${promotionId} không tồn tại`);
                }
                const toYmd = (d: Date | string) =>
                    d instanceof Date ? toBusinessDate(d) : String(d).slice(0, 10);
                if (!lockedPromotion.is_active) {
                    throw new BadRequestException(`Chương trình khuyến mãi "${lockedPromotion.name}" đã ngừng kích hoạt`);
                }
                // Promotion validity is a Vietnam business date (UTC would be off by one day before 07:00 VN).
                const promoToday = todayVN();
                if (toYmd(lockedPromotion.start_date) > promoToday || toYmd(lockedPromotion.end_date) < promoToday) {
                    throw new BadRequestException(`Chương trình khuyến mãi "${lockedPromotion.name}" chưa bắt đầu hoặc đã hết hạn`);
                }
                if (
                    lockedPromotion.max_uses !== null &&
                    lockedPromotion.max_uses !== undefined &&
                    Number(lockedPromotion.used_count || 0) >= Number(lockedPromotion.max_uses)
                ) {
                    throw new BadRequestException(`Chương trình khuyến mãi "${lockedPromotion.name}" đã hết lượt sử dụng`);
                }

                const applicableCustomerIds = Array.isArray(lockedPromotion.applicable_customer_ids)
                    ? lockedPromotion.applicable_customer_ids.map(Number)
                    : [];
                if (applicableCustomerIds.length > 0 && (!customerId || !applicableCustomerIds.includes(Number(customerId)))) {
                    throw new BadRequestException(`Chương trình khuyến mãi "${lockedPromotion.name}" không áp dụng cho khách hàng này`);
                }

                const applicableProductIds = Array.isArray(lockedPromotion.applicable_product_ids)
                    ? lockedPromotion.applicable_product_ids.map(Number)
                    : [];
                const eligibleItems = applicableProductIds.length > 0
                    ? orderItemsData.filter((i) => applicableProductIds.includes(Number(i.product.id)))
                    : orderItemsData;
                if (applicableProductIds.length > 0 && eligibleItems.length === 0) {
                    throw new BadRequestException(`Giỏ hàng không có sản phẩm thuộc chương trình khuyến mãi "${lockedPromotion.name}"`);
                }

                const eligibleQty = eligibleItems.reduce((sum, i) => sum + Number(i.quantity || 0), 0);
                const eligibleSubtotal = Math.round(
                    eligibleItems.reduce((sum, i) => sum + Number(i.quantity || 0) * Number(i.unit_price || 0), 0),
                );
                if (
                    lockedPromotion.min_quantity !== null &&
                    lockedPromotion.min_quantity !== undefined &&
                    eligibleQty < Number(lockedPromotion.min_quantity)
                ) {
                    throw new BadRequestException(
                        `Số lượng tối thiểu để áp dụng khuyến mãi "${lockedPromotion.name}" là ${lockedPromotion.min_quantity}`,
                    );
                }
                if (
                    lockedPromotion.min_order_value !== null &&
                    lockedPromotion.min_order_value !== undefined &&
                    manualCalc.itemsSubtotal < Number(lockedPromotion.min_order_value)
                ) {
                    throw new BadRequestException(
                        `Giá trị đơn hàng tối thiểu để áp dụng khuyến mãi "${lockedPromotion.name}" là ${Number(lockedPromotion.min_order_value).toLocaleString('vi-VN')}đ`,
                    );
                }

                if (lockedPromotion.discount_type === 'PERCENTAGE') {
                    const pct = Math.max(0, Math.min(100, Number(lockedPromotion.discount_value || 0)));
                    promoDiscountAmount = Math.min(eligibleSubtotal, Math.round((eligibleSubtotal * pct) / 100));
                } else if (lockedPromotion.discount_type === 'FIXED_AMOUNT') {
                    promoDiscountAmount = Math.min(eligibleSubtotal, Math.max(0, Math.round(Number(lockedPromotion.discount_value || 0))));
                } else {
                    throw new BadRequestException(`Loại khuyến mãi ${lockedPromotion.discount_type} chưa hỗ trợ áp dụng tự động tại POS`);
                }

                appliedPromotionInfo = {
                    id: lockedPromotion.id,
                    name: lockedPromotion.name,
                    discount_type: lockedPromotion.discount_type,
                    discount_amount: promoDiscountAmount,
                };
            }

            const totalDiscountAmount = Math.min(manualCalc.itemsSubtotal, manualDiscountAmount + promoDiscountAmount);
            const finalCalc = calculateOrderTotals({
                items: orderItemsData,
                discount_rate: 0,
                discount_amount: totalDiscountAmount,
                vat_rate: Number(dto.vat_rate) || 0,
                shipping_fee: Number(dto.shipping_fee) || 0,
            });
            const normalizedDiscountAmount = finalCalc.discountAmount;
            // 37-08: chỉ lưu discount_rate khi giảm thuần theo %; giảm theo số tiền/khuyến mãi => rate = 0
            const percentOnlyDiscount = discountRateInput > 0 && discountAmountInput === 0 && !lockedPromotion;
            const normalizedDiscountRate = percentOnlyDiscount && finalCalc.itemsSubtotal > 0 && normalizedDiscountAmount > 0
                ? Math.round(((normalizedDiscountAmount / finalCalc.itemsSubtotal) * 100) * 100) / 100
                : 0;
            const finalTotal = finalCalc.totalAmount;

            assertPosExpectedTotal(dto.expected_total_amount, finalTotal);
            const paymentResolution = resolvePosPayments(payments, finalTotal);
            const pending_transfer_amount = paymentResolution.recordedLines.reduce((sum, line) =>
                sum + (isPosTransfer(line.method) ? line.recordedAmount : 0), 0);
            const confirmedAmount = finalTotal - pending_transfer_amount;

            const comboComponents = new Map<string, Awaited<ReturnType<ProductsService['getComboComponents']>>>();
            const stockProductIds = new Set<number>();
            for (const { product } of orderItemsData) {
                if (product.product_type !== 'COMBO') {
                    stockProductIds.add(product.id);
                    continue;
                }
                if (!comboComponents.has(product.sku)) {
                    comboComponents.set(product.sku, await this.productsService.getComboComponents(product.sku));
                }
                for (const component of comboComponents.get(product.sku) ?? []) {
                    if (component.child_product) stockProductIds.add(component.child_product.id);
                }
            }
            // Match createOrderCore: acquire the SO prefix lock before product locks.
            const orderCode = await this.generateOrderCode('SO', manager);
            if (stockProductIds.size > 0) {
                await this.inventoryService.assertWarehouseInTx?.('KHO_TP', 'PRODUCT', manager);
            }
            const posProducts = await this.lockProductsAscending(manager, stockProductIds);
            await this.inventoryService.lockStocksInOrder?.(
                Array.from(stockProductIds, itemId => ({ warehouseCode: 'KHO_TP', itemType: 'PRODUCT', itemId })),
                manager,
            );

            const posExportComponentsByIdx: ExportComponentSnapshotInput[][] = [];
            // Deduct stock in KHO_TP and check available stock (physical - approved_booking_stock - non-expired TEMPORARY bookings)
            const tempBookingsMap = allowNegative
                ? new Map<number, number>()
                : await this.getActiveTemporaryBookingsMap(manager);
            const productRepo = manager.getRepository(Product);

            const checkAvailableStockForPos = async (targetProd: Product, reqQty: number, label: string) => {
                const stockQty = await this.inventoryService.getStockQuantity('PRODUCT', targetProd.id, 'KHO_TP', manager);
                if (allowNegative) return;
                const freshProd = typeof productRepo?.findOne === 'function'
                    ? await productRepo.findOne({ where: { id: targetProd.id } })
                    : null;
                const approvedBooking = Number(freshProd?.approved_booking_stock ?? targetProd.approved_booking_stock ?? 0);
                const tempBooking = tempBookingsMap.get(Number(targetProd.id)) || 0;
                const availableQty = Math.max(0, stockQty - approvedBooking - tempBooking);
                if (availableQty < reqQty) {
                    throw new BadRequestException(
                        `${label} không đủ tồn kho khả dụng KHO_TP (Tồn vật lý: ${stockQty}, Đã duyệt booking: ${approvedBooking}, Booking tạm còn hạn: ${tempBooking}, Khả dụng: ${availableQty}, Cần: ${reqQty})`,
                    );
                }
            };

            for (const itemData of orderItemsData) {
                const prod = itemData.product;
                const capturedComponents: ExportComponentSnapshotInput[] = [];
                if (prod.product_type === 'COMBO') {
                    const components = comboComponents.get(prod.sku) ?? [];
                    for (const comp of components) {
                        if (comp.child_product) {
                            const reqQty = itemData.quantity * Number(comp.quantity);
                            await checkAvailableStockForPos(
                                comp.child_product,
                                reqQty,
                                `Sản phẩm combo thành phần ${comp.child_product.name || comp.child_product.sku}`,
                            );
                            const history = await this.inventoryService.adjustStock(
                                'EXPORT', 'PRODUCT', comp.child_product.id, reqQty,
                                'POS-CHECKOUT', `Bán lẻ POS Combo ${prod.sku}`, 'KHO_TP', actor?.username || 'POS', manager
                            );
                            capturedComponents.push({
                                componentProductId: comp.child_product.id,
                                componentSku: comp.child_product.sku || prod.sku,
                                isComboComponent: true,
                                comboRatio: Number(comp.quantity),
                                componentQuantity: reqQty,
                                componentUnitCostHint: Number(comp.child_product.cost_price || 0),
                                stockHistoryId: (history as any)?.id ?? null,
                            });
                        }
                    }
                } else {
                    await checkAvailableStockForPos(
                        prod,
                        itemData.quantity,
                        `Sản phẩm ${prod.name || prod.sku}`,
                    );
                    const history = await this.inventoryService.adjustStock(
                        'EXPORT', 'PRODUCT', prod.id, itemData.quantity,
                        'POS-CHECKOUT', `Bán lẻ POS`, 'KHO_TP', actor?.username || 'POS', manager
                    );
                    capturedComponents.push({
                        componentProductId: prod.id,
                        componentSku: prod.sku,
                        isComboComponent: false,
                        comboRatio: 1,
                        componentQuantity: itemData.quantity,
                        componentUnitCostHint: Number(prod.cost_price || 0),
                        stockHistoryId: (history as any)?.id ?? null,
                    });
                }
                posExportComponentsByIdx.push(capturedComponents);
            }

            if (lockedPromotion) {
                lockedPromotion.used_count = Number(lockedPromotion.used_count || 0) + 1;
                await promoRepo.save(lockedPromotion);
            }

            const cashierId = Number(actor?.id ?? actor?.userId);
            const contractVariables: Record<string, any> = {
                client_request_id: clientRequestId,
                ...(appliedPromotionInfo ? { promotion_id: appliedPromotionInfo.id, promotion_name: appliedPromotionInfo.name, promotion_discount_amount: appliedPromotionInfo.discount_amount } : {}),
                ...(priceOverrides.length > 0 ? { price_overridden: true } : {}),
                ...(discountApprovedBy ? { discount_approved_by: discountApprovedBy } : {}),
            };

            const soldAt = new Date();
            const saleLines = orderItemsData.map(item => ({
                ...item,
                expected_cost_snapshot: snapshot('POS', soldAt, item.product.id, Number(item.quantity),
                    Number(item.quantity), (posProducts.get(item.product.id) ?? item.product).cost_price, []),
            }));
            const order = manager.getRepository(SalesOrder).create({
                confirmed_estimate: confirmedEstimate(saleLines),
                order_code: orderCode,
                customer: customerId ? { id: customerId } as any : null,
                customer_name: customerName,
                order_date: new Date(),
                status: SalesOrderStatus.COMPLETED,
                payment_status: paymentStatus(confirmedAmount, finalTotal),
                order_source: 'POS',
                uuid: uuidv4(),
                vat_rate: Number(dto.vat_rate) || 0,
                discount_rate: normalizedDiscountRate,
                discount_amount: normalizedDiscountAmount,
                shipping_fee: Number(dto.shipping_fee) || 0,
                total_amount: finalTotal,
                paid_amount: confirmedAmount,
                tendered_amount: paymentResolution.totalTendered,
                change_amount: paymentResolution.changeAmount,
                note: dto.notes || 'Đơn bán lẻ POS',
                payment_note: `[client_request_id:${clientRequestId}] ${dto.notes || ''}`,
                contract_variables: contractVariables,
                require_invoice: false,
                pos_shift_id: posShiftId,
                ...(Number.isSafeInteger(cashierId) && cashierId > 0 ? { assigned_to_id: cashierId } : {}),
            });

            const savedOrder = await manager.getRepository(SalesOrder).save(order);
            if (customerId) await promoteLeadToCustomer(manager, customerId);

            const orderItems = saleLines.map(item => manager.getRepository(SalesOrderItem).create({
                expected_cost_snapshot: item.expected_cost_snapshot,
                order: savedOrder,
                sku: item.sku,
                product: item.product,
                quantity: item.quantity,
                unit_price: item.unit_price,
                subtotal: item.subtotal,
                position: item.position,
            }));
            const savedOrderItems = await manager.getRepository(SalesOrderItem).save(orderItems);
            savedOrder.items = savedOrderItems;

            if (this.salesReturnSourceService) {
                const posExportLines: PosExportLineInput[] = orderItemsData
                    .map((itemData, idx) => ({
                        salesOrderItemId: savedOrderItems?.[idx]?.id ?? orderItems[idx]?.id,
                        sku: itemData.sku,
                        soldQuantity: Number(itemData.quantity),
                        productId: itemData.product?.id,
                        soldUnitCost: Number(itemData.product?.cost_price || 0),
                        warehouseCode: 'KHO_TP',
                        components: posExportComponentsByIdx[idx] || [],
                    }))
                    .filter((l) => l.components.length > 0 && l.productId);

                if (posExportLines.length > 0) {
                    await this.salesReturnSourceService.recordPosExport(manager, {
                        orderId: savedOrder.id,
                        orderCode: savedOrder.order_code,
                        lines: posExportLines,
                    });
                }
            }

            // Transactions (non-CASH lines record full amount; change is deducted only from CASH)
            const receipts: Transaction[] = [];

            for (const line of paymentResolution.recordedLines) {
                const payAmount = line.recordedAmount;
                if (payAmount > 0) {
                    const resolvedAccountId = this.financeService
                        ? await this.financeService.resolvePosAccountId(line.cash_account_id, line.method, manager)
                        : line.cash_account_id;
                    const trans = manager.getRepository(Transaction).create({
                        type: 'INCOME',
                        status: isPosTransfer(line.method) ? 'DRAFT' : 'COMPLETED',
                        reference_code: savedOrder.order_code,
                        reference_type: 'SALES',
                        amount: payAmount,
                        date: nowStr,
                        partner_name: savedOrder.customer_name || 'Khách lẻ',
                        description: `Thanh toán POS đơn ${savedOrder.order_code} (${line.method || 'CASH'})`,
                        payment_method: line.method || null,
                        pos_shift_id: posShiftId,
                        ...(resolvedAccountId !== undefined ? { cash_account_id: resolvedAccountId } : {}),
                    });
                    await manager.getRepository(Transaction).save(trans);
                    receipts.push(trans);
                }
            }

            // Record COGS transaction for POS checkout when cost_price is present
            const posTotalCogs = Math.round(
                (orderItemsData.reduce((sum, itemData) => sum + Number(itemData.quantity || 0) * Number(itemData.product?.cost_price || 0), 0) + Number.EPSILON) * 100,
            ) / 100;
            if (posTotalCogs > 0) {
                const cogsTx = manager.getRepository(Transaction).create({
                    date: nowStr,
                    type: 'EXPENSE',
                    status: 'COMPLETED',
                    amount: posTotalCogs,
                    reference_code: savedOrder.order_code,
                    reference_type: 'GOODS_ISSUE_PRODUCT',
                    description: `Giá vốn xuất kho bán lẻ POS (${savedOrder.order_code})`,
                    allocations: [{ refCode: savedOrder.order_code, amount: posTotalCogs }],
                    partner_name: savedOrder.customer_name || 'Khách lẻ',
                });
                await manager.getRepository(Transaction).save(cogsTx);
            }

            const { paidAmount: paid_amount } = computeOrderReceivableFromPayments(
                savedOrder,
                receipts,
                undefined,
                { fallbackToRecordedPaid: false },
            );
            const status = paymentStatus(paid_amount, Number(savedOrder.total_amount));
            if (Number(savedOrder.paid_amount) !== paid_amount || savedOrder.payment_status !== status) {
                savedOrder.paid_amount = paid_amount;
                savedOrder.payment_status = status;
                await manager.getRepository(SalesOrder).save(savedOrder);
            }
            return {
                order: Object.assign(savedOrder, { pending_transfer_amount }),
                isExisting: false,
                auditInfo: {
                    itemsSubtotal: finalCalc.itemsSubtotal,
                    discountRate: normalizedDiscountRate,
                    discountAmount: normalizedDiscountAmount,
                    manualDiscountAmount,
                    promotion: appliedPromotionInfo,
                    priceOverrides,
                    totalAmount: finalTotal,
                    tenderedAmount: paymentResolution.totalTendered,
                    changeAmount: paymentResolution.changeAmount,
                    recordedPayments: paymentResolution.recordedLines.map((l) => ({
                        method: l.method,
                        recorded_amount: l.recordedAmount,
                        tendered_amount: l.tenderedAmount,
                        cash_account_id: l.cash_account_id ?? null,
                    })),
                },
            };
        };

        let result: { order: SalesOrder & { pending_transfer_amount: number }; isExisting: boolean; auditInfo?: any };
        try {
            const runPosTx = () => (
                this.dataSource?.transaction
                    ? this.dataSource.transaction(executeInTransaction)
                    : executeInTransaction(this.orderRepo.manager)
            );
            const runWithPolicy = (this.inventoryService as {
                runWithNegativeStockPolicy?: <T>(allow: boolean, fn: () => Promise<T>) => Promise<T>;
            })?.runWithNegativeStockPolicy;
            if (typeof runWithPolicy === 'function') {
                result = await runWithPolicy.call(this.inventoryService, allowNegative, runPosTx);
            } else {
                result = await runPosTx();
            }
        } catch (err: any) {
            this.logger.error(`POS Checkout thất bại: ${err.message}`);
            if (err instanceof BadRequestException || isDeadlockError(err)) throw err;
            // Keep 409 POS_TOTAL_CHANGED intact so the FE can refresh prices and show the server total.
            if (err instanceof ConflictException) throw err;
            throw new BadRequestException(err.message || 'Lỗi xử lý thanh toán POS');
        }

        const resultOrder = result.order;

        // Re-read pending receipts on retry because accounting may have already processed them.
        if (posCacheKey && !resultOrder.pending_transfer_amount) {
            this.posIdempotencyCache.set(posCacheKey, { order: resultOrder, expiresAt: Date.now() + 60000 });
        }

        if (!result.isExisting) {
            try {
                await this.applyChecklistStage(resultOrder.id, resultOrder.status);
                const audit = result.auditInfo;
                const operatorId = Number(actor?.id ?? actor?.userId);
                const operatorUsername = actor?.username || actor?.email || 'POS';
                const operatorFullName = actor?.full_name || actor?.fullName || actor?.name || operatorUsername;
                const auditDescParts = [`POS Checkout ${resultOrder.order_code}`];
                if (audit?.discountAmount > 0) {
                    auditDescParts.push(
                        `Giảm: ${Number(audit.discountAmount).toLocaleString('vi-VN')}đ${audit.discountRate > 0 ? ` (${audit.discountRate}%)` : ''}`,
                    );
                }
                if (audit?.promotion) {
                    auditDescParts.push(`KM: ${audit.promotion.name}`);
                }
                if (audit?.priceOverrides?.length > 0) {
                    auditDescParts.push(`Sửa đơn giá ${audit.priceOverrides.length} SP`);
                }
                await this.systemService.logAction(
                    'SALES',
                    'POS_CHECKOUT',
                    auditDescParts.join(' | '),
                    Number.isFinite(operatorId) && operatorId > 0 ? operatorId : actor?.id,
                    operatorUsername,
                    resultOrder.order_code,
                    {
                        order_code: resultOrder.order_code,
                        operator_id: Number.isFinite(operatorId) && operatorId > 0 ? operatorId : null,
                        operator_username: operatorUsername,
                        items_subtotal: audit?.itemsSubtotal ?? 0,
                        discount_rate: audit?.discountRate ?? 0,
                        discount_amount: audit?.discountAmount ?? 0,
                        manual_discount_amount: audit?.manualDiscountAmount ?? 0,
                        promotion_id: audit?.promotion?.id ?? null,
                        promotion_name: audit?.promotion?.name ?? null,
                        promotion_discount_amount: audit?.promotion?.discount_amount ?? 0,
                        cashier_id: Number.isFinite(operatorId) && operatorId > 0 ? operatorId : null,
                        discount_approved_by: discountApprovedBy,
                        price_overridden: (audit?.priceOverrides?.length ?? 0) > 0,
                        price_overrides: audit?.priceOverrides ?? [],
                        total_amount: audit?.totalAmount ?? Number(resultOrder.total_amount),
                        tendered_amount: audit?.tenderedAmount ?? Number(resultOrder.tendered_amount || 0),
                        change_amount: audit?.changeAmount ?? Number(resultOrder.change_amount || 0),
                    },
                    {
                        payments: audit?.recordedPayments ?? [],
                        pos_shift_id: resultOrder.pos_shift_id ?? null,
                    },
                    operatorFullName,
                );
            } catch (postErr: any) {
                this.logger.warn(`Lỗi post-action sau POS checkout: ${postErr.message}`);
            }
        }

        return resultOrder;
    }

    private async getActiveTemporaryBookingsMap(manager: EntityManager): Promise<Map<number, number>> {
        const map = new Map<number, number>();
        const itemRepo = manager.getRepository(SalesOrderItem) || this.itemRepo;
        const now = new Date();
        let items: SalesOrderItem[] = [];

        if (typeof itemRepo?.createQueryBuilder === 'function') {
            items = await itemRepo
                .createQueryBuilder('item')
                .leftJoinAndSelect('item.product', 'product')
                .leftJoin('item.order', 'ord')
                .where('item.booking_status = :status', { status: BookingStatus.TEMPORARY })
                .andWhere('item.booked_quantity > 0')
                .andWhere('(item.booking_expires_at IS NULL OR item.booking_expires_at > :now)', { now })
                .andWhere('(ord.id IS NULL OR ord.status != :cancelled)', { cancelled: SalesOrderStatus.CANCELLED })
                .getMany();
        } else if (typeof itemRepo?.find === 'function') {
            const allTemp = await itemRepo.find({
                where: { booking_status: BookingStatus.TEMPORARY },
                relations: ['product', 'order'],
            });
            items = (allTemp || []).filter(
                i =>
                    Number(i.booked_quantity || 0) > 0 &&
                    (!i.booking_expires_at || new Date(i.booking_expires_at) > now) &&
                    i.order?.status !== SalesOrderStatus.CANCELLED,
            );
        } else {
            return map;
        }

        for (const item of items) {
            const bookedQty = Number(item.booked_quantity || 0);
            if (bookedQty <= 0) continue;
            const prod = item.product;
            if (prod?.product_type === 'COMBO') {
                const components = await this.productsService.getComboComponents(prod.sku);
                for (const comp of components || []) {
                    if (comp.child_product?.id) {
                        const childId = Number(comp.child_product.id);
                        map.set(childId, (map.get(childId) || 0) + bookedQty * Number(comp.quantity || 0));
                    }
                }
            } else {
                const prodId = Number(item.product_id || prod?.id || 0);
                if (prodId > 0) {
                    map.set(prodId, (map.get(prodId) || 0) + bookedQty);
                }
            }
        }
        return map;
    }

    /**
     * Cài đặt ONLINE_ORDER_REQUIRE_STOCK (mặc định tắt): bật thì đơn website/cổng B2B kiểm tồn khả dụng và giữ chỗ.
     * Tắt mặc định vì nhiều sản phẩm sản xuất theo đơn (loại STANDARD, tồn 0) vẫn phải đặt được qua cổng.
     * Không đọc được cài đặt → không kiểm (không chặn bán hàng), ghi cảnh báo.
     */
    private async isOnlineOrderStockCheckEnabled(): Promise<boolean> {
        if (!this.systemService || typeof this.systemService.getValue !== 'function') return false;
        try {
            const raw = await this.systemService.getValue(ONLINE_ORDER_REQUIRE_STOCK_KEY);
            const normalized = String(raw ?? '').trim().toLowerCase();
            return normalized === 'true' || normalized === '1';
        } catch (err) {
            this.logger.warn(`Không đọc được cài đặt ${ONLINE_ORDER_REQUIRE_STOCK_KEY}, bỏ qua kiểm tồn đơn online: ${(err as Error)?.name ?? 'Error'}`);
            return false;
        }
    }

    private isNonInventoryProduct(product?: Product | null): boolean {
        if (!product) return true;
        const normalizedType = String(product.product_type || '').trim().toUpperCase();
        if (['CUSTOM', 'MADE_TO_ORDER', 'SERVICE', 'NON_INVENTORY', 'DIGITAL'].includes(normalizedType)) {
            return true;
        }
        if ((product as any).track_inventory === false) return true;
        if (product.attributes && (product.attributes.track_inventory === false || product.attributes.made_to_order === true)) {
            return true;
        }
        return false;
    }

    /**
     * Khoá dòng Product và tồn kho (FOR UPDATE) trong transaction đặt đơn online,
     * kiểm tra tồn khả dụng (tồn các kho trừ KHO_MAU - đã giữ chỗ) và giữ chỗ tạm 5 ngày.
     */
    private async reserveOnlineOrderStock(orderItems: SalesOrderItem[], manager?: EntityManager): Promise<void> {
        const stockProductIds = new Set<number>();
        const comboComponentsBySku = new Map<string, any[]>();

        for (const item of orderItems) {
            const product = item.product;
            if (this.isNonInventoryProduct(product)) continue;
            if (product.product_type === 'COMBO') {
                let components = product.components?.length ? product.components : comboComponentsBySku.get(product.sku);
                if (!components) {
                    components = typeof this.productsService?.getComboComponents === 'function'
                        ? await this.productsService.getComboComponents(product.sku)
                        : [];
                    comboComponentsBySku.set(product.sku, components || []);
                }
                for (const comp of components || []) {
                    if (!this.isNonInventoryProduct(comp?.child_product) && comp.child_product?.id) {
                        stockProductIds.add(Number(comp.child_product.id));
                    }
                }
            } else if (product.id) {
                stockProductIds.add(Number(product.id));
            }
        }

        if (stockProductIds.size === 0) return;

        const lockedProducts = manager
            ? await this.lockProductsAscending(manager, stockProductIds)
            : new Map<number, Product>();

        const allStocks = manager && typeof this.inventoryService?.getProductStocks === 'function'
            ? await this.inventoryService.getProductStocks([...stockProductIds], manager, { lock: true })
            : await this.inventoryService.getAllStocks();

        const stockMap = new Map<number, number>();
        for (const s of allStocks || []) {
            if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                const key = Number(s.item_id);
                stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity || 0));
            }
        }

        const effectiveBooking = (prod: Product): number =>
            Math.max(Number(prod.booking_stock || 0), Number(prod.approved_booking_stock || 0));

        const plannedIncrements = new Map<number, { product: Product; qty: number }>();
        const bookedItems: SalesOrderItem[] = [];

        for (const item of orderItems) {
            const product = item.product;
            if (this.isNonInventoryProduct(product)) continue;
            const qty = Number(item.quantity || 0);
            if (qty <= 0) continue;

            if (product.product_type === 'COMBO') {
                const components = product.components?.length
                    ? product.components
                    : (comboComponentsBySku.get(product.sku) ?? []);
                let hasStockedComponent = false;
                for (const comp of components) {
                    const childRaw = comp?.child_product;
                    if (this.isNonInventoryProduct(childRaw) || !childRaw?.id) continue;
                    hasStockedComponent = true;
                    const childId = Number(childRaw.id);
                    const child = lockedProducts.get(childId) ?? childRaw;
                    const neededQty = qty * Number(comp.quantity || 0);
                    if (neededQty <= 0) continue;
                    const alreadyPlanned = plannedIncrements.get(childId)?.qty || 0;
                    const realStock = stockMap.get(childId) || 0;
                    const available = realStock - effectiveBooking(child) - alreadyPlanned;
                    if (available < neededQty) {
                        throw new BadRequestException(
                            `Sản phẩm ${product.name || product.sku} (${product.sku}) không đủ tồn kho thành phần ${child.name || child.sku} (${child.sku}) (Khả dụng: ${Math.max(0, available)}, Cần: ${neededQty})`,
                        );
                    }
                    plannedIncrements.set(childId, { product: child, qty: alreadyPlanned + neededQty });
                }
                if (hasStockedComponent) bookedItems.push(item);
            } else {
                const prodId = Number(product.id);
                const lockedProd = lockedProducts.get(prodId) ?? product;
                const alreadyPlanned = plannedIncrements.get(prodId)?.qty || 0;
                const realStock = stockMap.get(prodId) || 0;
                const available = realStock - effectiveBooking(lockedProd) - alreadyPlanned;
                if (available < qty) {
                    throw new BadRequestException(
                        `Sản phẩm ${product.name || product.sku} (${product.sku}) không đủ tồn kho khả dụng (Khả dụng: ${Math.max(0, available)}, Cần: ${qty})`,
                    );
                }
                plannedIncrements.set(prodId, { product: lockedProd, qty: alreadyPlanned + qty });
                bookedItems.push(item);
            }
        }

        const sortedIncrements = [...plannedIncrements.entries()].sort(([a], [b]) => a - b);
        for (const [prodId, inc] of sortedIncrements) {
            inc.product.booking_stock = Number(inc.product.booking_stock || 0) + inc.qty;
            if (manager) {
                await this.incrementBooking(manager, prodId, inc.qty);
            } else {
                await this.productsService.update(prodId, { booking_stock: inc.product.booking_stock });
            }
        }

        const expires = new Date();
        expires.setDate(expires.getDate() + 5);
        for (const item of bookedItems) {
            item.booked_quantity = Number(item.quantity);
            item.booking_status = BookingStatus.TEMPORARY;
            item.booking_expires_at = expires;
        }
    }

    private async lockProductsAscending(manager: EntityManager, productIds: Iterable<number>): Promise<Map<number, Product>> {
        const locked = new Map<number, Product>();
        const productRepo = manager.getRepository(Product);
        const sortedIds = [...new Set(
            Array.from(productIds)
                .map(Number)
                .filter(id => Number.isSafeInteger(id) && id > 0),
        )].sort((a, b) => a - b);
        if (typeof productRepo?.findOne === 'function') {
            for (const id of sortedIds) {
                const row = await productRepo.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (row) locked.set(id, row);
            }
        }
        return locked;
    }

    private async incrementBooking(manager: EntityManager, id: number, quantity: number) {
        await manager.createQueryBuilder().update(Product).set({
            booking_stock: () => 'COALESCE(booking_stock, 0) + :quantity',
        }).where('id = :id', { id, quantity }).execute();
    }

    private async releaseBookingQuantities(
        itemsToRelease: Array<{ item: SalesOrderItem; quantity: number }>,
        manager?: EntityManager,
    ): Promise<void> {
        if (!itemsToRelease || itemsToRelease.length === 0) return;

        const releases: Array<{ productId: number; product: Product; quantity: number; isConfirmed: boolean }> = [];
        for (const { item, quantity } of itemsToRelease) {
            const releaseQty = Number(quantity || 0);
            if (releaseQty <= 0 || item.booking_status === BookingStatus.NONE || item.booking_status === BookingStatus.EXPIRED) {
                continue;
            }

            const isConfirmed = item.booking_status === BookingStatus.CONFIRMED;
            const product = item.product || (item.sku ? await this.productsService.findOneBySku(item.sku) : null);
            if (!product) continue;

            if (product.product_type === 'COMBO') {
                const components = product.components?.length
                    ? product.components
                    : await this.productsService.getComboComponents(product.sku);
                for (const comp of components) {
                    if (comp.child_product) {
                        releases.push({
                            productId: comp.child_product.id,
                            product: comp.child_product,
                            quantity: releaseQty * Number(comp.quantity),
                            isConfirmed,
                        });
                    }
                }
            } else {
                releases.push({
                    productId: product.id,
                    product,
                    quantity: releaseQty,
                    isConfirmed,
                });
            }
        }

        releases.sort((a, b) => a.productId - b.productId);
        if (manager && releases.length > 0) {
            await this.lockProductsAscending(manager, releases.map(r => r.productId));
        }
        for (const release of releases) {
            if (manager) {
                await this.decrementBooking(manager, release.productId, release.quantity, release.isConfirmed);
            } else {
                release.product.booking_stock = Math.max(0, Number(release.product.booking_stock || 0) - release.quantity);
                const updates: any = { booking_stock: release.product.booking_stock };
                if (release.isConfirmed) {
                    release.product.approved_booking_stock = Math.max(0, Number(release.product.approved_booking_stock || 0) - release.quantity);
                    updates.approved_booking_stock = release.product.approved_booking_stock;
                }
                await this.productsService.update(release.productId, updates);
            }
        }
    }

    // --- REVERT BOOKED INVENTORY ---
    private async releaseOrderBookings(order: SalesOrder, manager?: EntityManager): Promise<void> {
        if (!manager && this.dataSource?.transaction) {
            await this.dataSource.transaction(async txManager => {
                const lockedOrder = await txManager.getRepository(SalesOrder).findOne({
                    where: { id: order.id },
                    lock: { mode: 'pessimistic_write' },
                });
                if (!lockedOrder) return;

                lockedOrder.items = await txManager.getRepository(SalesOrderItem).find({
                    where: { order_id: order.id },
                    relations: ['product'],
                });
                await this.releaseOrderBookings(lockedOrder, txManager);
            });
            return;
        }
        if (!order.items || order.items.length === 0) return;

        const itemsToRelease: Array<{ item: SalesOrderItem; quantity: number }> = [];
        for (const item of order.items) {
            const bookedQty = Number(item.booked_quantity || 0);
            if (bookedQty <= 0 || item.booking_status === BookingStatus.NONE || item.booking_status === BookingStatus.EXPIRED) {
                continue;
            }

            itemsToRelease.push({ item, quantity: bookedQty });
        }

        await this.releaseBookingQuantities(itemsToRelease, manager);

        const itemRepo = manager?.getRepository(SalesOrderItem) ?? this.itemRepo;
        for (const { item } of itemsToRelease) {
            item.booking_status = BookingStatus.NONE;
            item.booked_quantity = 0;
            item.booking_expires_at = null as any;
            await itemRepo.save(item);
        }
    }

    private async decrementBooking(manager: EntityManager, id: number, quantity: number, confirmed: boolean) {
        await manager.createQueryBuilder().update(Product).set({
            booking_stock: () => 'GREATEST(0, COALESCE(booking_stock, 0) - :quantity)',
            ...(confirmed && {
                approved_booking_stock: () => 'GREATEST(0, COALESCE(approved_booking_stock, 0) - :quantity)',
            }),
        }).where('id = :id', { id, quantity }).execute();
    }

    async getSalesReversalBalance(orderId: number, manager?: EntityManager) {
        if (!this.salesReturnService || typeof this.salesReturnService.getSalesReversalBalance !== 'function') {
            throw new BadRequestException('SalesReturnService chưa sẵn sàng để kiểm tra số dư đảo');
        }
        return this.salesReturnService.getSalesReversalBalance(orderId, manager);
    }

    private async findExportedDeliveryForOrder(orderId: number, manager?: EntityManager): Promise<SalesDelivery | null> {
        const deliveries = manager?.getRepository(SalesDelivery) ?? this.deliveryRepo;
        if (!deliveries || typeof deliveries.findOne !== 'function') {
            return null;
        }
        const exported = await deliveries.findOne({
            where: {
                order_id: orderId,
                status: In([...EXPORTED_DELIVERY_STATUSES]),
            },
        });
        if (!exported) return null;
        if (exported.status && !isExportedDeliveryStatus(exported.status)) {
            return null;
        }
        return exported;
    }

    /**
     * Hoàn 1 lượt dùng khuyến mãi khi đơn chuyển sang CANCELLED lần đầu.
     * Idempotent qua cờ `promotion_usage_released` trong `contract_variables`.
     */
    private async releasePromotionUsageOnCancel(order: SalesOrder, manager?: EntityManager): Promise<boolean> {
        return releasePromotionUsage(order, manager, this.promotionRepo);
    }

    // --- CANCEL ORDER ---
    async cancelOrder(id: number, reason: string) {
        const cancel = async (manager?: EntityManager) => {
            const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
            if (manager && !await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } })) {
                throw new NotFoundException('Order not found');
            }
            const order = await orders.findOne({
                where: { id },
                relations: ['items', 'items.product']
            });
            if (!order) throw new NotFoundException('Order not found');
            if (order.status === SalesOrderStatus.CANCELLED) return order;
            if (order.status === SalesOrderStatus.COMPLETED || order.status === SalesOrderStatus.DELIVERED) {
                throw new BadRequestException('Không thể hủy đơn hàng đã hoàn thành hoặc đã giao hàng');
            }
            const balance = await this.getSalesReversalBalance(order.id, manager);
            if (!balance.can_cancel_after_reversal) {
                throw new BadRequestException(
                    `Không thể hủy đơn ${order.order_code} khi chưa đảo hết chứng từ: ${balance.blocking_reasons.join('; ')}`,
                );
            }
            const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
            for (const invoice of invoices.filter(invoice => invoice.invoiceStatus === 0)) {
                await this.removeDraftVatInvoice(order, invoices, invoice.ikey, orders);
            }
            // Match POS checkout: lock the promotion before the booked products.
            await this.releasePromotionUsageOnCancel(order, manager);
            await this.releaseOrderBookings(order, manager);
            order.status = SalesOrderStatus.CANCELLED;
            order.cancel_reason = reason;
            await this.projectsService.cancelSOProject(order.id, manager);
            return orders.save(order);
        };
        return this.dataSource ? this.dataSource.transaction(cancel) : cancel();
    }

    private async attachOrderItemsAvailableStock(items?: Array<{ product?: any }> | null): Promise<void> {
        const products = (items || []).map((it) => it?.product).filter(Boolean);
        if (products.length === 0) return;
        if (typeof (this.productsService as any)?.attachAvailableStock === 'function') {
            await (this.productsService as any).attachAvailableStock(products);
        } else {
            attachAvailableStockToProducts(products);
        }
    }

    // --- LOGIC TÍNH TOÁN THANH TOÁN (Helper dùng chung từ order-receivable.ts) ---
    private getOrderReturnSummaryLoader() {
        return resolveOrderReturnSummaryLoader(this.salesReturnService);
    }

    private toOrderPaymentInfo(rec: OrderReceivableDetails, includeReturnBreakdown: boolean) {
        return {
            paid_amount: rec.paidAmount,
            remaining_amount: rec.remaining,
            payment_status: paymentStatus(rec.paidAmount, rec.netAmount, rec.basePaidAmount),
            deposit_date: rec.depositDate,
            ...(includeReturnBreakdown
                ? {
                    gross_paid_amount: rec.grossPaidAmount,
                    returned_amount: rec.returnedAmount,
                    refunded_amount: rec.refundedAmount,
                    credited_amount: rec.creditedAmount,
                }
                : {}),
        };
    }

    private async loadOrdersPaymentInfo(orders: SalesOrder[]) {
        const loadReturns = this.getOrderReturnSummaryLoader();
        const receivables = await loadOrderReceivableDetails(orders, this.transRepo, loadReturns);
        return { receivables, hasReturnFinancialService: Boolean(loadReturns) };
    }

    async getOrderReceivableDetailsMap(orders: SalesOrder[]) {
        const { receivables } = await this.loadOrdersPaymentInfo(orders);
        return receivables;
    }

    private async calculatePaymentInfo(
        orderCode: string,
        orderId?: number,
        totalAmount = 0,
        recordedPaidAmount = 0,
    ) {
        const loadReturns = this.getOrderReturnSummaryLoader();
        const singleWithLinks = (this.salesReturnService as any)?.getOrderReturnFinancialSummaryWithLinks;
        const singlePlain = this.salesReturnService?.getOrderReturnFinancialSummary;
        const singleLoadReturns = loadReturns
            ? async (ids: number[]) => loadReturns(ids)
            : typeof singleWithLinks === 'function'
                ? async () => {
                    const summary = await singleWithLinks.call(this.salesReturnService, orderId ?? orderCode);
                    return new Map([[orderId ?? 0, summary]]);
                }
                : typeof singlePlain === 'function'
                    ? async () => {
                        const summary = await singlePlain.call(this.salesReturnService, orderId ?? orderCode);
                        return new Map([[orderId ?? 0, summary]]);
                    }
                    : undefined;
        const syntheticOrder = {
            id: orderId ?? 0,
            order_code: orderCode,
            total_amount: totalAmount,
            paid_amount: recordedPaidAmount,
        };
        const balances = await loadOrderReceivableDetails([syntheticOrder], this.transRepo, singleLoadReturns);
        const rec = balances.get(syntheticOrder)!;
        return this.toOrderPaymentInfo(rec, Boolean(singleLoadReturns));
    }

    private toSafeOwnerSummary(user: any) {
        if (!user || typeof user !== 'object') return user;
        return {
            ...(user.id !== undefined ? { id: user.id } : {}),
            ...(user.full_name !== undefined ? { full_name: user.full_name } : {}),
            ...(user.username !== undefined ? { username: user.username } : {}),
        };
    }

    // --- FIND ALL (FIX: Tính tổng tiền đã trả) ---
    private scopedCustomerFields(order: SalesOrder, scope: OwnerPredicate) {
        if (order.customer === undefined) return {};
        if (order.customer && !matchesOwner(scope, order.customer)) {
            return { customer_id: undefined, customer: { name: order.customer.name } };
        }
        const customer = toSafeSalesCustomerDto(order.customer);
        if (customer && order.customer?.assigned_to !== undefined) {
            customer.assigned_to = order.customer.assigned_to
                ? this.toSafeOwnerSummary(order.customer.assigned_to)
                : null;
        }
        return { customer };
    }

    async getAllSamples(actor: ScopeActor | null) {
        const scope = await this.ownerScope?.predicate(actor, 'customer');
        if (!scope) return this.sampleRepo.find({ order: { created_at: 'DESC' } });
        return this.sampleRepo.createQueryBuilder('sample')
            .innerJoin('sample.customer', 'customer')
            .andWhere(scope.sql, scope.parameters)
            .orderBy('sample.created_at', 'DESC').getMany();
    }

    private static readonly LITE_SALES_SELECT = [
        'owner.id', 'owner.uuid', 'owner.order_code', 'owner.status', 'owner.order_date', 'owner.delivery_date',
        'owner.total_amount', 'owner.customer_id', 'owner.customer_name', 'owner.assigned_to_id',
        'customer.id', 'customer.name', 'customer.phone', 'customer.assigned_to_id',
        'seller.id', 'seller.full_name', 'seller.username',
    ];

    async findInboxView(actor?: ScopeActor | null) {
        const scope = actor !== undefined
            ? (await this.ownerScope?.predicate(actor, 'owner')) ?? null
            : null;
        const inboxQuery = () => {
            const qb = this.orderRepo.createQueryBuilder('owner');
            if (scope) qb.andWhere(scope.sql, scope.parameters);
            return qb.leftJoin('owner.customer', 'customer')
                .leftJoin('owner.assigned_to', 'seller')
                .select([
                    'owner.id', 'owner.order_code', 'owner.status', 'owner.assigned_to_id',
                    'owner.customer_name', 'customer.name', 'seller.id', 'seller.full_name', 'seller.username',
                ]);
        };
        const quotations = await inboxQuery()
            .andWhere("owner.status = 'QUOTATION'")
            .addSelect(['owner.order_date', 'owner.total_amount'])
            .getMany();
        const overdue = await inboxQuery()
            .andWhere('owner.delivery_date < :today', { today: todayVN() })
            .andWhere('owner.status::text NOT IN (:...excluded)', {
                excluded: ['QUOTATION', 'DELIVERED', 'COMPLETED', 'CANCELLED'],
            })
            .addSelect('owner.delivery_date')
            .getMany();

        const summary = (order: SalesOrder) => ({
            id: order.id, order_code: order.order_code, status: order.status,
            assigned_to_id: order.assigned_to_id,
            assigned_to: this.toSafeOwnerSummary(order.assigned_to),
            customer_name: order.customer?.name || order.customer_name || null,
        });
        return {
            quotations: quotations.map(order => ({
                ...summary(order), order_date: order.order_date, total_amount: order.total_amount,
            })),
            overdue: overdue.map(order => ({ ...summary(order), delivery_date: order.delivery_date })),
        };
    }

    private static readonly CRM_QUOTE_CONVERTED_STATUSES = new Set([
        'SO_PENDING', 'SO_CONFIRMED', 'SAMPLE_APPROVED', 'DEPOSITED', 'IN_PRODUCTION',
        'PLANNED', 'MANUFACTURING_COMPLETED', 'PARTIAL_DELIVERY', 'DELIVERED', 'COMPLETED',
    ]);

    private static readonly CRM_QUOTE_NON_OPEN_STATUSES = [
        ...SalesService.CRM_QUOTE_CONVERTED_STATUSES,
        'CANCELLED',
    ];

    private static isCrmQuoteRow(row: { status?: string | null; order_code?: string | null }) {
        if (row.status === 'QUOTATION') return true;
        if (!row.status) return false;
        return /^BG-/i.test(row.order_code ?? '') &&
            (row.status === 'CANCELLED' || SalesService.CRM_QUOTE_CONVERTED_STATUSES.has(row.status));
    }

    private toLiteOrderDto(order: SalesOrder, scope: OwnerPredicate) {
        const { id, uuid, order_code, status, order_date, delivery_date, total_amount, assigned_to_id, customer } = order;
        const restricted = customer && !matchesOwner(scope, customer);
        return {
            id, uuid, order_code, status, order_date, delivery_date, total_amount, assigned_to_id,
            assigned_to: this.toSafeOwnerSummary(order.assigned_to),
            customer_name: customer?.name || order.customer_name || null,
            ...(restricted ? { customer: { name: customer.name } } : {
                customer_id: order.customer_id,
                customer: customer && { id: customer.id, name: customer.name, phone: customer.phone },
            }),
        };
    }

    /**
     * Tải dữ liệu cho màn CRM: báo giá (đủ cột như lite=1) và đơn hàng tối giản (không tính công nợ/trả hàng).
     */
    async findCrmView(actor?: ScopeActor | null) {
        const scope = actor !== undefined
            ? (await this.ownerScope?.predicate(actor, 'owner')) ?? null
            : null;
        const scopedQuery = () => {
            const qb = this.orderRepo.createQueryBuilder('owner');
            if (scope) qb.andWhere(scope.sql, scope.parameters);
            return qb;
        };

        const quoteRows = await scopedQuery()
            .andWhere(
                "(CAST(owner.status AS text) = 'QUOTATION' OR (LOWER(owner.order_code) LIKE 'bg-%' AND CAST(owner.status AS text) IN (:...quoteStatuses)))",
                { quoteStatuses: SalesService.CRM_QUOTE_NON_OPEN_STATUSES },
            )
            .leftJoin('owner.customer', 'customer')
            .leftJoin('owner.assigned_to', 'seller')
            .select(SalesService.LITE_SALES_SELECT)
            .orderBy(orderDayVN('owner'), 'DESC')
            .addOrderBy('owner.id', 'DESC')
            .getMany();

        const orderRows = await scopedQuery()
            .andWhere("CAST(owner.status AS text) != 'QUOTATION'")
            .leftJoin('owner.customer', 'customer')
            .select([
                'owner.id', 'owner.status', 'owner.order_date', 'owner.customer_id',
                'customer.id', 'customer.assigned_to_id',
            ])
            .getMany();

        return {
            quotes: quoteRows
                .filter(row => SalesService.isCrmQuoteRow(row))
                .map(order => this.toLiteOrderDto(order, scope)),
            orders: orderRows
                .filter(order => order.status !== 'QUOTATION')
                .map(order => {
                    const restricted = order.customer && !matchesOwner(scope, order.customer);
                    return {
                        status: order.status,
                        order_date: order.order_date,
                        ...(restricted ? {} : {
                            customer_id: order.customer_id,
                            ...(order.customer !== undefined ? { customer: order.customer ? { id: order.customer.id } : null } : {}),
                        }),
                    };
                }),
        };
    }

    /**
     * Tải danh sách đơn hàng/báo giá có áp dụng chung phạm vi người bán và lọc trạng thái SQL.
     */
    async findAll(actor?: ScopeActor | null, opts?: { lite?: boolean; status?: string[] }) {
        const statuses = opts?.status ?? [];
        const bad = statuses.filter(st => !salesListStatuses.has(st));
        if (bad.length) {
            throw new BadRequestException(`Trạng thái đơn hàng không hợp lệ: ${bad.join(', ')}`);
        }
        const scope = actor !== undefined
            ? (await this.ownerScope?.predicate(actor, 'owner')) ?? null
            : null;
        const query = this.orderRepo.createQueryBuilder('owner');
        if (scope) query.andWhere(scope.sql, scope.parameters);
        if (statuses.length) {
            // MANUFACTURING_COMPLETED có thể chưa có trong enum PostgreSQL.
            query.andWhere('CAST(owner.status AS text) IN (:...statuses)', { statuses });
        }
        query.orderBy(orderDayVN('owner'), 'DESC').addOrderBy('owner.id', 'DESC');

        if (opts?.lite) {
            const orders = await query.leftJoin('owner.customer', 'customer')
                .leftJoin('owner.assigned_to', 'seller')
                .select(SalesService.LITE_SALES_SELECT).getMany();
            return orders.map(order => this.toLiteOrderDto(order, scope));
        }

        const orders = await query.setFindOptions({
            relations: ['customer', 'customer.assigned_to', 'assigned_to'],
        }).getMany();
        return this.prepareSalesOrders(orders, scope);
    }

    private async prepareSalesOrders(orders: SalesOrder[], scope: OwnerPredicate) {
        const { receivables, hasReturnFinancialService } = await this.loadOrdersPaymentInfo(orders);
        const codes = orders.map(order => order.order_code);
        const pending = new Set<string>();
        const returned = new Set<string>();
        const draft = {
            type: 'INCOME',
            status: 'DRAFT',
            is_external_order: false,
            customer_opening_balance_id: IsNull(),
            cod_tracking_code: IsNull(),
        } as const;
        if (codes.length && this.transRepo?.find) {
            for (let i = 0; i < codes.length; i += 1000) {
                const batch = codes.slice(i, i + 1000);
                const rows = await this.transRepo.find({
                    select: [
                        'reference_code',
                        'reference_type',
                        'allocations',
                        'type',
                        'status',
                        'payment_return_reason',
                        'cod_tracking_code',
                        'is_external_order',
                        'customer_opening_balance_id',
                    ],
                    where: [{ ...draft, reference_code: In(batch) }, { ...draft, allocations: matchOrderAllocation(batch) }],
                }) ?? [];
                for (const row of rows) {
                    const candidate = {
                        type: 'INCOME' as const,
                        is_external_order: false,
                        customer_opening_balance_id: null,
                        cod_tracking_code: null,
                        ...row,
                    };
                    if (row.status !== 'DRAFT' || !isOrderReceipt(candidate)) continue;
                    const target = row.payment_return_reason ? returned : pending;
                    receiptCodes(row).forEach(code => target.add(code));
                }
            }
        }

        let returnProgressMap = new Map<number, OrderReturnProgress>();
        const hasReturnService = Boolean(
            this.salesReturnSourceService &&
            typeof this.salesReturnSourceService.getOrderReturnProgressMap === 'function',
        );
        if (hasReturnService) {
            returnProgressMap = await this.salesReturnSourceService!.getOrderReturnProgressMap(orders.map(o => o.id));
        }

        return orders.map(order => {
            const retProg = returnProgressMap.get(order.id);
            const rec = receivables.get(order)!;
            const payInfo = this.toOrderPaymentInfo(rec, hasReturnFinancialService);
            const netOrderAmount = rec.netAmount;

            return {
                ...order,
                ...this.scopedCustomerFields(order, scope ?? null),
                customer_name: order.customer?.name || order.customer_name || null,
                ...payInfo,
                ...(pending.has(order.order_code) ? { has_pending_payment: true } : {}),
                ...(returned.has(order.order_code) ? { has_returned_payment: true } : {}),
                ...(hasReturnFinancialService ? { net_order_amount: netOrderAmount } : {}),
                ...(hasReturnService
                    ? {
                        return_progress_status: retProg?.return_progress_status ?? 'NONE',
                        returned_quantity: retProg?.returned_quantity ?? 0,
                        issued_quantity: retProg?.issued_quantity ?? 0,
                        returnable_quantity: retProg?.returnable_quantity ?? 0,
                    }
                    : {}),
            };
        });
    }

    async findPage(filter: SalesPageQuery, actor: ScopeActor | null) {
        const scope = (await this.ownerScope?.predicate(actor, 'owner')) ?? null;
        const scoped = this.orderRepo.createQueryBuilder('owner');
        if (scope) scoped.andWhere(scope.sql, scope.parameters);
        const matches = searchSalesOrders(scoped.clone(), filter);
        const groups = await countSalesGroups(matches.clone());
        const filtered = filterSalesOrders(matches, filter);
        const processingCount = groups.find(g => g.value === 'PROCESSING').count;
        if (filter.withKpi === 'only') {
            return { kpi: await this.salesPageKpi(filtered, [], processingCount) };
        }
        const total = filter.group === 'ALL' && !filter.status.length && filter.source === 'ALL'
            ? groups.find(g => g.value === 'ALL').count
            : await filtered.clone().getCount();

        const direction = filter.sort.endsWith(':asc') ? 'ASC' : 'DESC';
        const page = filtered.clone().select('owner.id', 'id');
        if (filter.sort.startsWith('order_date:')) page.orderBy(orderDayVN('owner'), direction);
        const ids = total === 0 ? [] : (await page.addOrderBy('owner.id', direction)
            .offset((filter.page - 1) * filter.pageSize).limit(filter.pageSize)
            .getRawMany<{ id: number }>()).map(row => Number(row.id));

        // Áp lại scope khi tải quan hệ, kể cả khi đổi người phụ trách giữa hai truy vấn.
        const orders = ids.length ? await scoped.setFindOptions({
            relations: ['customer', 'customer.assigned_to', 'assigned_to'],
        }).andWhere('owner.id IN (:...ids)', { ids }).getMany() : [];
        const byId = new Map(orders.map(order => [order.id, order]));
        const sorted = ids.map(id => byId.get(id)).filter(Boolean);
        const items = sorted.length ? await this.prepareSalesOrders(sorted, scope) : [];

        if (filter.withKpi === false) return { items, total, groups };
        const kpi = total ? await this.salesPageKpi(filtered, items, processingCount)
            : { totalRevenue: 0, totalPaid: 0, totalRemaining: 0, count: 0, processingCount };
        return { items, total, groups, kpi };
    }

    private async salesPageKpi(
        filtered: SelectQueryBuilder<SalesOrder>,
        items: Array<{ id: number; net_order_amount?: number; paid_amount: number }>,
        processingCount: number,
    ) {
        let totalRevenue = 0, totalPaid = 0, count = 0;
        const prepared = new Map(items.map(item => [item.id, item]));
        // Cộng theo thứ tự cố định trên mọi trang. Chỉ đọc 4 cột, không nạp lại công nợ của trang.
        const batchSize = 1000;
        const valid = filtered.select(['owner.id', 'owner.order_code', 'owner.total_amount', 'owner.paid_amount'])
            .andWhere("owner.status NOT IN ('CANCELLED', 'QUOTATION')")
            .orderBy('owner.id', 'ASC').limit(batchSize);
        let lastId: number;
        for (;;) {
            const batch = valid.clone();
            if (lastId !== undefined) batch.andWhere('owner.id > :lastId', { lastId });
            const rows = await batch.getMany();
            const missing = rows.filter(row => !prepared.has(row.id));
            const { receivables, hasReturnFinancialService } = await this.loadOrdersPaymentInfo(missing);
            for (const row of rows) {
                const item = prepared.get(row.id);
                const rec = receivables.get(row);
                const net = item?.net_order_amount ?? (hasReturnFinancialService ? rec?.netAmount : undefined);
                const revenue = Number(net ?? row.total_amount);
                const paid = Number(item?.paid_amount ?? rec?.paidAmount);
                totalRevenue += Number.isFinite(revenue) ? revenue : 0;
                totalPaid += Number.isFinite(paid) ? paid : 0;
                count++;
            }
            if (rows.length < batchSize) break;
            lastId = rows[rows.length - 1].id;
        }
        return { totalRevenue, totalPaid, totalRemaining: totalRevenue - totalPaid, count, processingCount };
    }

    // --- ADVANCED FILTERING FOR AI ---
    async findOrdersByFilters(filters: { month?: number, year?: number, paymentStatus?: string, status?: string, customerName?: string }) {
        const query = this.orderRepo.createQueryBuilder('order')
            .leftJoinAndSelect('order.customer', 'customer')
            .leftJoinAndSelect('order.assigned_to', 'assigned_to');

        const month = Number(filters.month);
        const hasMonth = Number.isInteger(month) && month >= 1 && month <= 12;
        if (filters.year) {
            const { start, end } = hasMonth
                ? monthBoundsVN(Number(filters.year), month)
                : yearBoundsVN(filters.year);
            query.andWhere('order.order_date >= :start AND order.order_date < :nextStart', {
                start, nextStart: new Date(end.getTime() + 1),
            });
        }
        if (filters.paymentStatus) {
            query.andWhere('order.payment_status = :paymentStatus', { paymentStatus: filters.paymentStatus });
        }
        if (filters.status) {
            query.andWhere('order.status = :status', { status: filters.status });
        }
        if (filters.customerName) {
            query.andWhere('(LOWER(customer.name) LIKE LOWER(:cname) OR LOWER(order.order_code) LIKE LOWER(:cname))', { cname: `%${filters.customerName}%` });
        }

        query.orderBy('order.order_date', 'DESC');
        const rows = await query.getMany();
        // Without a year the same calendar month may span multiple reporting years.
        const orders = hasMonth && !filters.year
            ? rows.filter(order => Number(toBusinessDate(order.order_date).slice(5, 7)) === month)
            : rows;

        // Map over orders to include payment info via unified receivable helper
        const { receivables } = await this.loadOrdersPaymentInfo(orders);
        const ordersWithPayment = orders.map((order) => {
            const rec = receivables.get(order)!;
            return {
                ...order,
                ...(order.customer !== undefined ? { customer: toSafeSalesCustomerDto(order.customer) as any } : {}),
                customer_name: order.customer?.name || order.customer_name || null,
                paid_amount: rec.paidAmount,
                net_order_amount: rec.netAmount,
                returned_amount: rec.returnedAmount,
                remaining_amount: rec.remaining,
                payment_status: paymentStatus(rec.paidAmount, rec.netAmount, rec.basePaidAmount),
                deposit_date: rec.depositDate
            };
        });

        return ordersWithPayment;
    }


    // --- FIND ONE (FIX: Tính tổng tiền đã trả) ---
    async findOne(idOrCode: string | number, actor?: ScopeActor | null) {
        const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'order') : null;
        const query = this.orderRepo.createQueryBuilder('order')
            .leftJoinAndSelect('order.customer', 'customer')
            .leftJoinAndSelect('order.assigned_to', 'assigned_to')
            .leftJoinAndSelect('order.items', 'items')
            .leftJoinAndSelect('items.product', 'product');

        if (typeof idOrCode === 'number' || !isNaN(Number(idOrCode))) {
            query.where('order.id = :id', { id: Number(idOrCode) });
        } else {
            query.where('order.order_code = :code', { code: String(idOrCode) });
        }

        if (scope) query.andWhere(scope.sql, scope.parameters);
        query.orderBy('items.position', 'ASC'); // SORT BY POSITION

        const order = await query.getOne();
        if (!order) throw new NotFoundException('Order not found');
        await this.attachOrderItemsAvailableStock(order.items);

        // Tính toán số tiền đã trả
        const info = await this.calculatePaymentInfo(
            order.order_code,
            order.id,
            Number(order.total_amount || 0),
            Number(order.paid_amount || 0),
        );

        let returnProgress: OrderReturnProgress = {
            return_progress_status: 'NONE',
            issued_quantity: 0,
            returned_quantity: 0,
            reserved_quantity: 0,
            returnable_quantity: 0,
        };
        if (this.salesReturnSourceService && typeof this.salesReturnSourceService.getReturnableSummary === 'function') {
            const summary = await this.salesReturnSourceService.getReturnableSummary(order.id);
            const orderedQty = (order.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0);
            returnProgress = {
                return_progress_status: computeOrderReturnProgressStatus({
                    orderedQuantity: orderedQty,
                    issuedQuantity: summary.total_issued_quantity,
                    returnedQuantity: summary.total_returned_quantity,
                    reservedQuantity: summary.total_reserved_quantity,
                    returnableQuantity: summary.total_returnable_quantity,
                }),
                issued_quantity: summary.total_issued_quantity,
                returned_quantity: summary.total_returned_quantity,
                reserved_quantity: summary.total_reserved_quantity,
                returnable_quantity: summary.total_returnable_quantity,
            };
        }

        return {
            ...order,
            contract_stale: isContractStale(order),
            ...this.scopedCustomerFields(order, scope ?? null),
            customer_name: order.customer?.name || order.customer_name || null,
            paid_amount: info.paid_amount,
            payment_status: info.payment_status,
            deposit_date: info.deposit_date,
            ...(info.gross_paid_amount !== undefined
                ? {
                    gross_paid_amount: info.gross_paid_amount,
                    returned_amount: info.returned_amount ?? 0,
                    refunded_amount: info.refunded_amount ?? 0,
                    credited_amount: info.credited_amount ?? 0,
                    net_order_amount: Math.max(0, Number(order.total_amount || 0) - Number(info.returned_amount || 0)),
                }
                : {}),
            return_progress_status: returnProgress.return_progress_status,
            issued_quantity: returnProgress.issued_quantity,
            returned_quantity: returnProgress.returned_quantity,
            reserved_quantity: returnProgress.reserved_quantity,
            returnable_quantity: returnProgress.returnable_quantity,
        }; // Trả về paid_amount realtime
    }

    // --- UPDATE ---
    async update(id: number, data: any, actor?: ScopeActor | null) {
        return this.updateOrderFields(id, data, undefined, undefined, actor);
    }

    private async updateOrderFields(id: number, data: any, transition?: SalesOrderStatus, sampleApproval?: boolean, actor?: ScopeActor | null, inTxHook?: (manager: EntityManager | undefined, saved: SalesOrder) => Promise<void>) {
        const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'order') : null;
        const runInTransaction = async <T>(fn: (manager?: EntityManager) => Promise<T>): Promise<T> => {
            if (typeof this.dataSource?.transaction === 'function') {
                return this.dataSource.transaction(fn);
            }
            if (typeof this.orderRepo?.manager?.transaction === 'function') {
                return this.orderRepo.manager.transaction(fn);
            }
            return fn();
        };

        const { saved, oldOrder } = await runInTransaction(async (manager) => {
            const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
            const itemsRepo = manager?.getRepository(SalesOrderItem) ?? this.itemRepo;
            const customers = manager?.getRepository(Customer) ?? this.customerRepo;

            if (manager) {
                const lockedOrder = await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
                if (!lockedOrder) throw new NotFoundException('Order Not Found');
            }
            const order = await orders.findOne({ where: { id }, relations: ['items', 'items.product'] });
            if (!order || !matchesOwner(scope ?? null, order)) throw new NotFoundException('Order Not Found');
            const isCustomerChanged = Boolean(data.customer_id) && (
                Number(data.customer_id) === -1
                    ? !(order.customer_id == null && order.customer_name === INTERNAL_PRODUCTION_CUSTOMER_NAME)
                    : (order.customer_id == null || Number(data.customer_id) !== Number(order.customer_id))
            );
            if (isCustomerChanged) {
                const transRepo = manager?.getRepository<Transaction>('Transaction') ?? this.transRepo;
                if (transRepo && typeof transRepo.find === 'function') {
                    const drafts = await transRepo.find({
                        where: [
                            { status: 'DRAFT', type: 'INCOME', reference_code: order.order_code },
                            { status: 'DRAFT', type: 'INCOME', allocations: matchOrderAllocation([order.order_code]) },
                        ],
                    });
                    const draftReceipts = (drafts || []).filter((t: any) => t && t.status === 'DRAFT' && isOrderReceipt(t));
                    if (draftReceipts.length > 0) {
                        const hasPending = draftReceipts.some((t: any) => !t.payment_return_reason);
                        const hasReturned = draftReceipts.some((t: any) => Boolean(t.payment_return_reason));
                        const msg = hasPending && hasReturned
                            ? 'Đơn còn khoản thu chờ kế toán xác nhận hoặc bị trả lại. Xử lý khoản thu đó trước khi đổi khách hàng.'
                            : hasReturned
                                ? 'Đơn còn khoản thu bị kế toán trả lại. Sửa hoặc xoá khoản đó trước khi đổi khách hàng.'
                                : 'Đơn còn khoản thu chờ kế toán xác nhận. Xử lý khoản thu đó trước khi đổi khách hàng.';
                        throw new BadRequestException(msg);
                    }
                }
                await this.assertCustomerScope(actor, data.customer_id);
                if (Number(data.customer_id) !== -1) {
                    // DEL-SOFT: không đổi đơn sang khách đã ngừng sử dụng (giữ nguyên khách cũ thì vẫn sửa được)
                    const nextCust = await customers.findOne({ where: { id: data.customer_id } });
                    assertCatalogActiveForNewDocument(nextCust, `Khách hàng ${nextCust?.code || nextCust?.name || `#${data.customer_id}`}`);
                }
            }

            if (data.status !== undefined && data.status !== order.status) {
                throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái đơn hàng.');
            }
            if (data.is_production_sample_approved !== undefined &&
                data.is_production_sample_approved !== (order.is_production_sample_approved ?? false)) {
                throw new BadRequestException('Vui lòng dùng thao tác duyệt mẫu sản xuất riêng.');
            }
            if (sampleApproval !== undefined &&
                !PRE_PRODUCTION_STATUSES.includes(order.status)) {
                throw new BadRequestException('Trạng thái hiện tại không cho phép thay đổi duyệt mẫu sản xuất.');
            }

            if (data.items) {
                const hasExportedDelivery = await this.findExportedDeliveryForOrder(order.id, manager);
                if (
                    hasExportedDelivery ||
                    [
                        SalesOrderStatus.PARTIAL_DELIVERY,
                        SalesOrderStatus.DELIVERED,
                        SalesOrderStatus.COMPLETED,
                    ].includes(order.status)
                ) {
                    throw new BadRequestException(
                        'Không thể sửa danh sách sản phẩm khi đơn hàng đã xuất kho hoặc hoàn thành',
                    );
                }
            }

            const oldOrder = { ...order, items: order.items?.map(i => ({ sku: i.sku, qty: i.quantity })) };
            if (transition && order.status === transition) return { saved: order, oldOrder };
            if (transition === SalesOrderStatus.COMPLETED && order.status !== SalesOrderStatus.DELIVERED) {
                throw new BadRequestException('Chỉ được hoàn tất đơn hàng đã giao đủ.');
            }
            if (transition === SalesOrderStatus.DEPOSITED &&
                (![SalesOrderStatus.SO_PENDING, SalesOrderStatus.SO_CONFIRMED, SalesOrderStatus.SAMPLE_APPROVED].includes(order.status) ||
                    ![PaymentStatus.PARTIAL_PAID, PaymentStatus.PAID].includes(order.payment_status))) {
                throw new BadRequestException('Chỉ được ghi nhận đặt cọc cho đơn đã có thanh toán và đang chờ hoặc đã duyệt mẫu.');
            }
            if (transition === SalesOrderStatus.IN_PRODUCTION &&
                (!PRE_PRODUCTION_STATUSES.includes(order.status) ||
                    !order.is_production_sample_approved)) {
                throw new BadRequestException('Chỉ được bắt đầu sản xuất đơn đã duyệt mẫu và ở trạng thái phù hợp.');
            }
            if (transition) order.status = transition;

            if (data.customer_id) {
                if (data.customer_id === -1) {
                    order.customer = null;
                    order.customer_name = INTERNAL_PRODUCTION_CUSTOMER_NAME;
                } else {
                    order.customer = { id: data.customer_id } as any;
                    if (data.customer_name) {
                        order.customer_name = data.customer_name;
                    } else {
                        const cust = await customers.findOne({ where: { id: data.customer_id } });
                        if (cust) order.customer_name = cust.name;
                    }
                }
            }
            if (this.hasOrderDate(data.order_date)) order.order_date = this.parseOrderDate(data.order_date);
            if (data.delivery_date) order.delivery_date = data.delivery_date;
            if (data.note !== undefined) order.note = data.note;
            if (data.internal_note !== undefined) order.internal_note = data.internal_note;
            if (data.terms_content !== undefined) order.terms_content = data.terms_content;
            if (sampleApproval !== undefined) order.is_production_sample_approved = sampleApproval;

            // --- SAMPLE IMAGES ---
            if (data.approved_sample_images !== undefined) {
                order.approved_sample_images = Array.isArray(data.approved_sample_images)
                    ? data.approved_sample_images.map((url: unknown) => typeof url === 'string' ? unsignedFileUrl(url) : url)
                    : data.approved_sample_images;
                await orders.update(id, { approved_sample_images: order.approved_sample_images });
            }

            // --- INVOICE INFO ---
            if (data.vat_company_name !== undefined) order.vat_company_name = data.vat_company_name;
            if (data.vat_tax_code !== undefined) order.vat_tax_code = data.vat_tax_code;
            if (data.vat_address !== undefined) order.vat_address = data.vat_address;
            if (data.vat_invoice_link !== undefined) order.vat_invoice_link = data.vat_invoice_link;
            if (data.vat_email !== undefined) order.vat_email = data.vat_email;
            if (data.require_invoice !== undefined) order.require_invoice = data.require_invoice;

            // --- DELIVERY & CONTACT INFO ---
            if (data.shipping_address !== undefined) order.shipping_address = data.shipping_address;
            if (data.receiver_name !== undefined) order.receiver_name = data.receiver_name;
            if (data.receiver_phone !== undefined) order.receiver_phone = data.receiver_phone;
            if (data.shipping_carrier !== undefined) order.shipping_carrier = data.shipping_carrier;
            if (data.contact_name !== undefined) order.contact_name = data.contact_name;
            if (data.contact_phone !== undefined) order.contact_phone = data.contact_phone;

            if (data.vat_rate !== undefined) order.vat_rate = Number(data.vat_rate) || 0;
            if (data.shipping_fee !== undefined) order.shipping_fee = Number(data.shipping_fee) || 0;

            if (data.discount_rate !== undefined) order.discount_rate = Number(data.discount_rate) || 0;
            if (data.discount_amount !== undefined) {
                order.discount_amount = Number(data.discount_amount) || 0;
            } else if (data.discount_rate !== undefined) {
                order.discount_amount = 0;
            }
            if (data.deposit_percent !== undefined) order.deposit_percent = Number(data.deposit_percent) || 0;
            if (data.deposit_amount !== undefined) order.deposit_amount = Number(data.deposit_amount) || 0;
            if (data.assigned_to_id !== undefined) order.assigned_to = data.assigned_to_id ? { id: data.assigned_to_id } as any : null;

            // --- CONTRACT BUILDER DATA ---
            const prevContractVars: Record<string, any> = order.contract_variables && typeof order.contract_variables === 'object' && !Array.isArray(order.contract_variables)
                ? { ...order.contract_variables } : {};
            if (data.contract_html !== undefined) order.contract_html = data.contract_html;
            if (data.contract_variables !== undefined) {
                // Giữ các khoá KM do server ghi: người dùng không được gài/xoá để huỷ đơn hoàn lượt KM tuỳ ý.
                const prevVars = order.contract_variables && typeof order.contract_variables === 'object' && !Array.isArray(order.contract_variables)
                    ? order.contract_variables : {};
                const nextVars = data.contract_variables && typeof data.contract_variables === 'object' && !Array.isArray(data.contract_variables)
                    ? { ...data.contract_variables } : data.contract_variables;
                if (nextVars && typeof nextVars === 'object' && !Array.isArray(nextVars)) {
                    for (const key of SERVER_PROMOTION_VAR_KEYS) {
                        delete nextVars[key];
                        if (prevVars[key] !== undefined) nextVars[key] = prevVars[key];
                    }
                }
                order.contract_variables = nextVars;
            }
            if (data.contract_template_id !== undefined) order.contract_template_id = data.contract_template_id;
            if (data.contract_status !== undefined) order.contract_status = data.contract_status;

            const hasPricingFieldChange =
                data.items !== undefined ||
                data.vat_rate !== undefined ||
                data.shipping_fee !== undefined ||
                data.discount_rate !== undefined ||
                data.discount_amount !== undefined;

            if (data.items) {
                const oldItems = order.items || [];
                const validItems = data.items.filter((i: any) => i.sku);
                const oldItemsById = new Map<number, SalesOrderItem>();
                for (const oldItem of oldItems) {
                    if (Number.isSafeInteger(Number(oldItem.id)) && Number(oldItem.id) > 0) {
                        oldItemsById.set(Number(oldItem.id), oldItem);
                    }
                }

                // Map kept items by line id first so duplicate SKUs never overwrite each other;
                // only fall back to unmatched same-SKU FIFO when caller omits line id.
                const matchedOldSet = new Set<SalesOrderItem>();
                const matchedOldPerIndex: Array<SalesOrderItem | null> = new Array(validItems.length).fill(null);
                validItems.forEach((itemData: any, idx: number) => {
                    const itemId = Number(itemData.id);
                    if (Number.isSafeInteger(itemId) && itemId > 0) {
                        const oldItem = oldItemsById.get(itemId);
                        if (oldItem && oldItem.sku === itemData.sku && !matchedOldSet.has(oldItem)) {
                            matchedOldSet.add(oldItem);
                            matchedOldPerIndex[idx] = oldItem;
                        }
                    }
                });

                const unmatchedBySku = new Map<string, SalesOrderItem[]>();
                for (const oldItem of oldItems) {
                    if (matchedOldSet.has(oldItem)) continue;
                    const list = unmatchedBySku.get(oldItem.sku) ?? [];
                    list.push(oldItem);
                    unmatchedBySku.set(oldItem.sku, list);
                }

                validItems.forEach((itemData: any, idx: number) => {
                    if (matchedOldPerIndex[idx]) return;
                    const itemId = Number(itemData.id);
                    if (Number.isSafeInteger(itemId) && itemId > 0) return;
                    const queue = unmatchedBySku.get(itemData.sku);
                    if (queue && queue.length > 0) {
                        const oldItem = queue.shift()!;
                        matchedOldSet.add(oldItem);
                        matchedOldPerIndex[idx] = oldItem;
                    }
                });

                const itemsToRelease: Array<{ item: SalesOrderItem; quantity: number }> = [];
                const removedOldItems = oldItems.filter(oldItem => !matchedOldSet.has(oldItem));
                for (const removed of removedOldItems) {
                    const bookedQty = Number(removed.booked_quantity || 0);
                    if (
                        bookedQty > 0 &&
                        removed.booking_status &&
                        removed.booking_status !== BookingStatus.NONE &&
                        removed.booking_status !== BookingStatus.EXPIRED
                    ) {
                        itemsToRelease.push({ item: removed, quantity: bookedQty });
                    }
                }

                const newItems = await Promise.all(validItems.map(async (itemData: any, idx: number) => {
                    const qty = Number(itemData.quantity) || 0;
                    const price = Number(itemData.unit_price) || 0;
                    const sub = qty * price;

                    const matchedOld = matchedOldPerIndex[idx];
                    const product = (await this.productsService.findOneBySku(itemData.sku)) ?? matchedOld?.product ?? null;
                    // DEL-SOFT: chỉ chặn dòng MỚI hoặc dòng đổi sang sản phẩm khác; dòng cũ có sản phẩm đã ngừng dùng vẫn sửa được
                    if (!matchedOld || matchedOld.sku !== itemData.sku) {
                        assertCatalogActiveForNewDocument(product as any, `Sản phẩm ${itemData.sku}`);
                    }

                    const oldBookedQty = Number(matchedOld?.booked_quantity || 0);
                    const hasActiveBooking = Boolean(
                        matchedOld &&
                        oldBookedQty > 0 &&
                        matchedOld.booking_status &&
                        matchedOld.booking_status !== BookingStatus.NONE &&
                        matchedOld.booking_status !== BookingStatus.EXPIRED,
                    );
                    const targetBookedQty = hasActiveBooking ? Math.min(oldBookedQty, Math.max(0, qty)) : 0;
                    const releaseQty = hasActiveBooking ? Math.max(0, oldBookedQty - targetBookedQty) : 0;
                    if (matchedOld && releaseQty > 0) {
                        itemsToRelease.push({ item: matchedOld, quantity: releaseQty });
                    }

                    return itemsRepo.create({
                        ...(matchedOld?.id ? { id: matchedOld.id } : {}),
                        order,
                        sku: itemData.sku,
                        product: product,
                        quantity: qty,
                        unit_price: price,
                        subtotal: sub,
                        variant_color: itemData.variant_color,
                        vat_content: itemData.vat_content,
                        sample_image: itemData.sample_image,
                        image_url: itemData.image_url || (product ? product.image_url : null),
                        position: idx + 1,
                        price_ranges: itemData.price_ranges,
                        customer_note: itemData.customer_note,
                        internal_note: itemData.internal_note,
                        booking_status: targetBookedQty > 0 ? matchedOld!.booking_status : BookingStatus.NONE,
                        booked_quantity: targetBookedQty,
                        booking_expires_at: targetBookedQty > 0 ? matchedOld!.booking_expires_at : null,
                    });
                }));

                if (itemsToRelease.length > 0) {
                    await this.releaseBookingQuantities(itemsToRelease, manager);
                }

                const removedIds = removedOldItems
                    .map(oldItem => Number(oldItem.id))
                    .filter(itemId => Number.isSafeInteger(itemId) && itemId > 0);
                if (removedIds.length > 0) {
                    await itemsRepo.delete({ id: In(removedIds) });
                }
                if (newItems.length > 0) {
                    if (order.confirmed_at) {
                        const added = newItems.filter(item => !item.id && !item.expected_cost_snapshot);
                        for (const item of added) item.product_id = item.product?.id ?? null;
                        if (added.length) await this.captureExpectedCosts(manager, added, new Date(), 'SO_UPDATE');
                    }
                    await itemsRepo.save(newItems);
                }

                // --- QUAN TRỌNG: Cập nhật lại relation trong object Order để save(order) ko bị cascade lại items cũ ---
                order.items = newItems;
            }

            if (hasPricingFieldChange) {
                const calc = calculateOrderTotals({
                    items: order.items || [],
                    discount_rate: order.discount_rate,
                    discount_amount: order.discount_amount,
                    vat_rate: order.vat_rate,
                    shipping_fee: order.shipping_fee,
                });
                order.discount_amount = calc.discountAmount;
                order.total_amount = calc.totalAmount;
            }

            // Lưu hợp đồng: server cố định số hợp đồng và dấu băm đơn tại thời điểm lưu (phát hiện hợp đồng lệch đơn).
            if (data.contract_html !== undefined || data.contract_variables !== undefined) {
                const vars = order.contract_variables && typeof order.contract_variables === 'object' && !Array.isArray(order.contract_variables)
                    ? { ...order.contract_variables } : {};
                vars.contract_code = resolveContractCode(order.id, prevContractVars.contract_code, vars.contract_code);
                if (data.contract_html !== undefined) vars.contract_order_hash = computeContractOrderHash(order);
                else if (prevContractVars.contract_order_hash !== undefined) vars.contract_order_hash = prevContractVars.contract_order_hash;
                else delete vars.contract_order_hash;
                order.contract_variables = vars;
            }

            const saved = await orders.save(order);
            const PROMOTING_STATUSES: SalesOrderStatus[] = [
                SalesOrderStatus.DEPOSITED, SalesOrderStatus.IN_PRODUCTION, SalesOrderStatus.COMPLETED,
            ];
            const CONFIRMED_STATUSES: SalesOrderStatus[] = [
                ...PROMOTING_STATUSES, SalesOrderStatus.PLANNED,
                SalesOrderStatus.PARTIAL_DELIVERY, SalesOrderStatus.DELIVERED,
            ];
            const promoteCustomerId = data.customer_id && Number(data.customer_id) !== -1
                ? Number(data.customer_id)
                : (Number(data.customer_id) === -1 ? null : saved.customer_id);
            if (manager && promoteCustomerId != null && (
                (transition && PROMOTING_STATUSES.includes(transition)) ||
                (isCustomerChanged && (saved.confirmed_at || CONFIRMED_STATUSES.includes(saved.status)))
            )) {
                await promoteLeadToCustomer(manager, promoteCustomerId);
            }
            if (
                hasPricingFieldChange &&
                saved.order_code &&
                this.financeService &&
                typeof this.financeService.syncSOPaymentStatus === 'function'
            ) {
                await this.financeService.syncSOPaymentStatus(saved.order_code, manager);
            }

            if (inTxHook) await inTxHook(manager, saved);

            return { saved, oldOrder };
        });

        // SYNC CHECKLIST IF STATUS CHANGED
        if (transition) {
            await this.syncStatusChecklist(saved);
            if (oldOrder.status === saved.status) return this.findOne(saved.id, actor);
        }

        // --- CALCULATE DIFF ---
        const changes: any = {};
        // Simple comparison for key fields
        const fieldsToCheck = [
            'status', 'delivery_date', 'customer_name', 'note', 'internal_note', 'vat_company_name',
            'shipping_fee', 'discount_amount', 'total_amount'
        ];

        fieldsToCheck.forEach(field => {
            if (JSON.stringify(oldOrder[field]) !== JSON.stringify(saved[field])) {
                changes[field] = { old: oldOrder[field], new: saved[field] };
            }
        });

        // Items comparison (simplified)
        if (data.items) {
            const oldItemsStr = JSON.stringify(oldOrder.items);
            const newItemsStr = JSON.stringify(saved.items?.map(i => ({ sku: i.sku, qty: i.quantity })));
            if (oldItemsStr !== newItemsStr) {
                changes['items'] = 'Items changed';
            }
        }

        // Log Update with Details
        await this.systemService.logAction(
            'SALES',
            'UPDATE_ORDER',
            `Updated Order ${saved.order_code}`,
            data.user_id,
            data.username,
            saved.order_code,
            Object.keys(changes).length > 0 ? changes : null // Pass diff as details
        );

        // --- NOTIFICATIONS ---
        const oldAssigneeId = oldOrder.assigned_to?.id;
        const newAssigneeId = saved.assigned_to?.id;
        const currentUserId = Number(data.user_id);

        // 1. Assignee Changed
        if (newAssigneeId && newAssigneeId !== oldAssigneeId) {
            if (Number(newAssigneeId) !== currentUserId) {
                await this.notificationsService.create({
                    user_id: Number(newAssigneeId),
                    title: 'Bạn được giao đơn hàng',
                    message: `Đơn hàng ${saved.order_code} đã được chuyển giao cho bạn.`,
                    type: 'INFO',
                    link: saved.status === 'QUOTATION' ? `/sales?order=${saved.id}&highlight=order-${saved.id}` : `/orders?order=${saved.id}&highlight=order-${saved.id}`,
                    is_read: false
                });
            }
        }

        // 2. Status Changed
        if (oldOrder.status !== saved.status) {
            // Notify Assignee (if they didn't change it themselves)
            if (newAssigneeId && Number(newAssigneeId) !== currentUserId) {
                await this.notificationsService.create({
                    user_id: Number(newAssigneeId),
                    title: 'Cập nhật trạng thái đơn hàng',
                    message: `Đơn hàng ${saved.order_code} đã chuyển sang: ${saved.status}`,
                    type: 'INFO',
                    link: saved.status === 'QUOTATION' ? `/sales?order=${saved.id}&highlight=order-${saved.id}` : `/orders?order=${saved.id}&highlight=order-${saved.id}`,
                    is_read: false
                });
            }
        }
        // Return fresh data with payment info
        return this.findOne(saved.id, actor);
    }

    private async captureExpectedCosts(manager: EntityManager, pending: SalesOrderItem[], at: Date,
        source: 'SO_CONFIRMATION' | 'SO_UPDATE') {
        const ids = [...new Set(pending.map(item => item.product_id).filter(Boolean))];
        const products = ids.length ? await manager.getRepository(Product).find({ where: { id: In(ids) } }) : [];
        const byId = new Map(products.map(product => [product.id, product]));
        const productionIds = pending
            .filter(item => item.product_id && Number(item.quantity) > Number(item.booked_quantity ?? 0))
            .map(item => item.product_id);
        const parts = await loadParts(manager, [...new Set(productionIds)]);
        for (const item of pending) {
            item.expected_cost_snapshot = snapshot(source, at, item.product_id,
                Number(item.quantity), Number(item.booked_quantity ?? 0), byId.get(item.product_id)?.cost_price,
                parts.get(item.product_id) ?? []);
        }
    }

    async confirmOrder(id: number, actor: { id: number; username: string; full_name?: string }) {
        if (!Number.isSafeInteger(actor?.id) || actor.id <= 0) {
            throw new ForbiddenException('Không xác định được người xác nhận');
        }

        return this.orderRepo.manager.transaction(async manager => {
            const orders = manager.getRepository(SalesOrder);
            const order = await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!order) throw new NotFoundException('Đơn hàng không tồn tại');
            if (order.status === SalesOrderStatus.QUOTATION || order.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Trạng thái đơn hàng không cho phép xác nhận');
            }
            if (!order.confirmed_at) {
                if (order.status !== SalesOrderStatus.SO_PENDING) {
                    throw new BadRequestException('Chỉ có thể xác nhận đơn hàng đang chờ xác nhận');
                }
                order.status = SalesOrderStatus.SO_CONFIRMED;
                order.confirmed_at = new Date();
                const items = manager.getRepository(SalesOrderItem);
                const lines = await items.find({
                    where: { order_id: id },
                    order: { id: 'ASC' }, lock: { mode: 'pessimistic_write' },
                });
                const pending = lines.filter(item => item.expected_cost_snapshot == null);
                await this.captureExpectedCosts(manager, pending, order.confirmed_at, 'SO_CONFIRMATION');
                order.confirmed_estimate = confirmedEstimate(lines);
                for (const item of pending) {
                    await items.update({ id: item.id, expected_cost_snapshot: IsNull() },
                        { expected_cost_snapshot: item.expected_cost_snapshot });
                }
                order.confirmed_by_id = actor.id;
                order.confirmed_by_name = actor.full_name || actor.username || String(actor.id);
                await orders.save(order);
                await promoteLeadToCustomer(manager, order.customer_id);
                await this.systemService.logAction(
                    'SALES_ORDERS', 'CONFIRM_ORDER', 'Xác nhận đơn hàng ' + order.order_code,
                    actor.id, actor.username, String(order.id),
                    { old: { confirmed_at: null, status: SalesOrderStatus.SO_PENDING }, new: { confirmed_at: order.confirmed_at, status: order.status } },
                    undefined, order.confirmed_by_name, manager,
                );
            }
            return {
                status: order.status,
                confirmed_at: order.confirmed_at,
                confirmed_by_id: order.confirmed_by_id,
                confirmed_by_name: order.confirmed_by_name,
            };
        });
    }

    // --- REVISIONS ---
    async createRevision(orderId: number, userId?: number, username?: string) {
        const order = await this.createRevisionCore(orderId, undefined, username, userId);
        await this.systemService.logAction('SALES', 'CREATE_REVISION', `Created Version ${order.version - 1} for ${order.order_code}`, userId, username, order.order_code);
        return this.getRevisions(orderId);
    }

    /** Ghi một version (snapshot + tăng version đơn); dùng chung cho endpoint cũ và lưu hợp đồng + version. */
    private async createRevisionCore(orderId: number, manager: EntityManager | undefined, username?: string, userId?: number) {
        const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        const versions = manager?.getRepository(SalesOrderVersion) ?? this.versionRepo;
        const order = await orders.findOne({ where: { id: orderId }, relations: ['items', 'items.product'] });
        if (!order) throw new NotFoundException('Order not found');

        // Snapshot current data
        const snapshot = { ...order };
        delete (snapshot as any).id; // Avoid ID conflict in snapshot if strictly used

        const version = versions.create({
            order,
            version_number: order.version,
            data_snapshot: snapshot,
            created_by: username || (userId != null ? String(userId) : null as any)
        });
        await versions.save(version);

        // Increment Order Version
        order.version = (order.version || 1) + 1;
        await orders.save(order);
        return order;
    }

    /**
     * Lưu hợp đồng và (tuỳ chọn) tạo version trong CÙNG một giao dịch: lỗi ở bước nào thì không bước nào được ghi.
     * Quyền SALES update/create và phạm vi chủ đơn do controller kiểm tra.
     */
    async saveContract(id: number, body: any, actor?: ScopeActor | null) {
        const createVersion = body?.create_version === true;
        const patch = {
            contract_template_id: body?.contract_template_id,
            contract_html: body?.contract_html,
            contract_variables: body?.contract_variables,
            contract_status: createVersion ? 'OFFICIAL' : (body?.contract_status ?? 'DRAFT'),
        };
        if (!['DRAFT', 'OFFICIAL'].includes(patch.contract_status)) {
            throw new BadRequestException('Trạng thái hợp đồng không hợp lệ');
        }
        if (typeof patch.contract_html !== 'string' || !patch.contract_html.trim()) {
            throw new BadRequestException('Nội dung hợp đồng không được để trống');
        }
        let revisionOrder: SalesOrder | undefined;
        const result = await this.updateOrderFields(id, patch, undefined, undefined, actor, async (manager, saved) => {
            if (createVersion) {
                revisionOrder = await this.createRevisionCore(saved.id, manager, (actor as any)?.username, (actor as any)?.id);
            }
        });
        if (revisionOrder) {
            await this.systemService.logAction('SALES', 'CREATE_REVISION', `Created Version ${revisionOrder.version - 1} for ${revisionOrder.order_code}`, (actor as any)?.id, (actor as any)?.username, revisionOrder.order_code);
            return this.findOne(id, actor);
        }
        return result;
    }

    async getRevisions(orderId: number) {
        return this.versionRepo.find({ where: { order: { id: orderId } }, order: { version_number: 'DESC' } });
    }

    async updateQuote(id: number, b: any, actor?: ScopeActor | null) { return this.update(id, b, actor); }
    async getOrder(code: string) { return this.findOne(code); }

    // ... (Các hàm phụ khác giữ nguyên) ...
    async completeOrder(id: number) {
        return this.updateOrderFields(id, {}, SalesOrderStatus.COMPLETED);
    }

    async markOrderDeposited(id: number) {
        return this.updateOrderFields(id, {}, SalesOrderStatus.DEPOSITED);
    }

    async setProductionSampleApproval(id: number, approved: boolean) {
        if (typeof approved !== 'boolean') throw new BadRequestException('Giá trị duyệt mẫu phải là boolean.');
        return this.updateOrderFields(id, {}, undefined, approved);
    }

    async startOrderProduction(id: number) {
        return this.updateOrderFields(id, {}, SalesOrderStatus.IN_PRODUCTION);
    }

    /** Move a DEPOSITED order back to SO_CONFIRMED (when confirmed) or SO_PENDING; payments are kept as recorded. */
    async revertOrderDeposit(id: number, reason: string, actor?: any) {
        const text = typeof reason === 'string' ? reason.trim() : '';
        const run = async (manager?: EntityManager) => {
            const checkReceiptPeriods = await this.accountingPeriodService?.preparePeriodReadCheck(manager);
            const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
            const order = await orders.findOne({ where: { id }, ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}) });
            if (!order) throw new NotFoundException('Order Not Found');
            const targetStatus = order.confirmed_at ? SalesOrderStatus.SO_CONFIRMED : SalesOrderStatus.SO_PENDING;
            if (order.status === targetStatus) return order;
            if (!text) throw new BadRequestException('Vui lòng nhập lý do chuyển trạng thái đơn hàng.');
            if (order.status !== SalesOrderStatus.DEPOSITED) {
                throw new BadRequestException('Chỉ được chuyển về chờ xử lý đơn hàng đang ở trạng thái đã đặt cọc.');
            }
            const deliveries = manager?.getRepository(SalesDelivery) ?? this.deliveryRepo;
            if (await deliveries.count({ where: { order_id: id } })) {
                throw new BadRequestException('Không thể lùi trạng thái khi đơn bán đã có phiếu xuất kho.');
            }
            if (this.normalizeVatInvoices(order.vat_invoice_data).length) {
                throw new BadRequestException('Không thể lùi trạng thái khi đơn bán đã có hóa đơn điện tử.');
            }
            const transactions = manager?.getRepository(Transaction) ?? this.transRepo;
            const receipts = await transactions.find({
                where: [
                    { type: 'INCOME', status: In(['DRAFT', 'COMPLETED']), reference_code: order.order_code },
                    { type: 'INCOME', status: In(['DRAFT', 'COMPLETED']), allocations: matchOrderAllocation([order.order_code]) },
                ],
                select: ['date'],
                order: { date: 'ASC' },
            });
            if (receipts.length) {
                if (!checkReceiptPeriods) throw new BadRequestException('Không thể kiểm tra kỳ kế toán của phiếu thu.');
                await checkReceiptPeriods(receipts.map(receipt => receipt.date), 'lùi trạng thái đơn bán có phiếu thu');
            }
            order.status = targetStatus;
            const saved = await orders.save(order);
            if (this.systemService && typeof this.systemService.logAction === 'function') {
                await this.systemService.logAction(
                    'SALES', 'REVERT_STATUS',
                    `Chuyển đơn ${order.order_code} từ DEPOSITED về ${targetStatus}: ${text}`,
                    actor?.id ?? actor?.userId, actor?.username, order.order_code,
                    { from: SalesOrderStatus.DEPOSITED, to: targetStatus, reason: text },
                    undefined, actor?.full_name, manager,
                );
            }
            return saved;
        };
        const saved = typeof this.dataSource?.transaction === 'function'
            ? await this.dataSource.transaction(run)
            : await run();
        await this.syncStatusChecklist(saved);
        return saved;
    }

    private async syncStatusChecklist(order: SalesOrder) {
        try {
            if (typeof this.dataSource?.transaction !== 'function') {
                await this.applyChecklistStage(order.id, order.status);
                return;
            }
            await this.dataSource.transaction(async manager => {
                const current = await manager.getRepository(SalesOrder).findOne({
                    where: { id: order.id },
                    lock: { mode: 'pessimistic_write' },
                });
                if (current) await this.applyChecklistStage(current.id, current.status, manager);
            });
        } catch (error) {
            this.logger.error(`Lỗi đồng bộ checklist đơn bán #${order.id}`, error);
        }
    }
    // --- CUSTOMER PORTAL COMMENTS (SECURED BY UUID & RATE LIMITED) ---
    async portalAddComment(uuid: string, body: any, manager?: EntityManager) {
        // Luôn chạy trong transaction để khoá dòng đơn trước khi đếm hạn mức, giữ khoá tới khi lưu xong.
        if (manager) return this.portalAddCommentLocked(uuid, body, manager);
        if (this.dataSource) {
            return this.dataSource.transaction(tx => this.portalAddCommentLocked(uuid, body, tx));
        }
        return this.portalAddCommentLocked(uuid, body, undefined);
    }

    private async portalAddCommentLocked(uuid: string, body: any, manager?: EntityManager) {
        const orderRepo = manager?.getRepository(SalesOrder) ?? this.orderRepo;
        const commentRepo = manager?.getRepository(SalesComment) ?? this.commentRepo;
        let order: SalesOrder | null = null;
        try {
            // Khoá dòng đơn (không join: FOR UPDATE không áp được lên phía nullable của outer join).
            order = await orderRepo.findOne({
                where: { uuid },
                ...(manager ? { lock: { mode: 'pessimistic_write' as const } } : {}),
            });
        } catch (err: any) {
            if (err?.code === '22P02' || String(err?.message).includes('invalid input syntax for type uuid')) {
                throw new NotFoundException('Quote not found');
            }
            throw err;
        }
        if (!order) throw new NotFoundException('Quote not found');

        // Rate limit: 20 comments / hour / order counted in DB (đã giữ khoá dòng đơn nên các yêu cầu đồng thời được tuần tự hoá)
        const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
        const hourlyCount = await commentRepo.count({
            where: {
                order: { id: order.id },
                sender_type: 'CUSTOMER',
                created_at: MoreThanOrEqual(oneHourAgo)
            }
        });
        if (hourlyCount >= 20) {
            throw new HttpException('Quá nhiều bình luận. Giới hạn 20 bình luận/giờ.', HttpStatus.TOO_MANY_REQUESTS);
        }

        let name = (body?.name || '').trim();
        if (name.length > 100) name = name.substring(0, 100);
        if (!name) {
            const customerName = order.customer_name
                || (order.customer_id ? (await (manager ?? this.orderRepo.manager)?.getRepository(Customer).findOne({ where: { id: order.customer_id }, select: ['id', 'name'] }))?.name : undefined);
            name = customerName || 'Khách hàng';
        }

        const rawContent = (body?.content || '').trim();
        const cleanContent = sanitizeCustomerComment(rawContent);
        if (!cleanContent) {
            throw new BadRequestException('Nội dung bình luận không được để trống');
        }
        if (cleanContent.length > 5000) {
            throw new BadRequestException('Nội dung bình luận tối đa 5000 ký tự');
        }

        const comment = commentRepo.create({
            order,
            content: cleanContent,
            sender_type: 'CUSTOMER',
            sender_name: name,
            comment_type: 'CUSTOMER',
            is_visible: true,
            mentioned_user_ids: undefined,
        });

        const saved = await commentRepo.save(comment);
        // DTO công khai: tuyệt đối không trả order/customer/thông tin nội bộ (kết quả còn được lưu để phát lại theo Idempotency-Key).
        return {
            id: saved.id,
            content: saved.content,
            sender_type: saved.sender_type,
            sender_name: saved.sender_name,
            comment_type: saved.comment_type,
            is_visible: saved.is_visible,
            created_at: saved.created_at,
        };
    }

    async portalDeleteComment(uuid: string, commentId: number) {
        let order: SalesOrder | null = null;
        try {
            order = await this.orderRepo.findOne({ where: { uuid } });
        } catch (err: any) {
            if (err?.code === '22P02' || String(err?.message).includes('invalid input syntax for type uuid')) {
                throw new NotFoundException('Quote not found');
            }
            throw err;
        }
        if (!order) throw new NotFoundException('Quote not found');

        const comment = await this.commentRepo.findOne({
            where: { id: commentId, order: { id: order.id } }
        });
        if (!comment || comment.sender_type !== 'CUSTOMER') {
            throw new NotFoundException('Comment not found');
        }
        if (comment.deleted_at) {
            return { success: true };
        }

        comment.deleted_at = new Date();
        comment.deleted_by = 'Khách hàng';
        comment.content = `[Đã thu hồi] ${comment.content}`;
        await this.commentRepo.save(comment);
        return { success: true };
    }

    // --- STAFF COMMENTS ---
    async addStaffComment(orderId: number, body: any, user: any) {
        if (user) {
            await assertPermission(user, this.permCache, 'SALES', 'create');
        }
        const order = await this.orderRepo.findOne({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');

        if (body.comment_type !== 'CUSTOMER' && body.comment_type !== 'INTERNAL') {
            throw new BadRequestException('comment_type phải là CUSTOMER hoặc INTERNAL');
        }

        const rawContent = (body.content || '').trim();
        const cleanContent = sanitizeHtmlContent(rawContent).trim();
        if (!cleanContent) {
            throw new BadRequestException('Nội dung không được để trống');
        }

        let validMentionedIds: string | undefined = undefined;
        if (body.mentioned_user_ids && body.comment_type === 'INTERNAL') {
            const rawIds = String(body.mentioned_user_ids)
                .split(',')
                .map(s => parseInt(s.trim(), 10))
                .filter(n => !isNaN(n) && n > 0);

            if (rawIds.length > 0) {
                const activeUsers = await this.userRepo.find({
                    where: { id: In(rawIds), is_active: true },
                    select: ['id']
                });
                const activeIdSet = new Set(activeUsers.map(u => u.id));
                const filtered = rawIds.filter(id => activeIdSet.has(id));
                if (filtered.length > 0) {
                    validMentionedIds = filtered.join(',');
                }
            }
        }

        const comment = this.commentRepo.create({
            order,
            content: cleanContent,
            sender_type: 'STAFF',
            sender_name: user?.full_name || user?.username || 'Nhân viên',
            created_by_user_id: user?.id || user?.userId,
            comment_type: body.comment_type,
            mentioned_user_ids: validMentionedIds,
            is_visible: body.comment_type === 'CUSTOMER'
        });

        const saved = await this.commentRepo.save(comment);

        if (validMentionedIds) {
            for (const idStr of validMentionedIds.split(',')) {
                const targetUserId = parseInt(idStr, 10);
                await this.notificationsService.create({
                    user_id: targetUserId,
                    title: `${comment.sender_name} đã nhắc đến bạn`,
                    message: `Trong đơn hàng ${order.order_code}: ${cleanContent.replace(/<[^>]*>/g, '').substring(0, 100)}...`,
                    type: 'INFO',
                    link: order.status === 'QUOTATION'
                        ? `/sales?order=${order.id}&tab=INTERNAL&highlight=comment-${saved.id}`
                        : `/orders?order=${order.id}&tab=INTERNAL&highlight=comment-${saved.id}`,
                    is_read: false
                });
            }
        }

        return saved;
    }

    async updateStaffComment(id: number, content: string, user: any) {
        if (user) {
            await assertPermission(user, this.permCache, 'SALES', 'update');
        }
        const comment = await this.commentRepo.findOne({ where: { id } });
        if (!comment) throw new NotFoundException('Comment not found');

        if (comment.sender_type === 'CUSTOMER') {
            throw new ForbiddenException('Không thể sửa bình luận của khách hàng');
        }

        let hasSalesUpdate = false;
        const commentUserGroupId = user?.groupId || user?.group_id;
        if (commentUserGroupId && this.permCache) {
            hasSalesUpdate = await this.permCache.hasAny(commentUserGroupId, [{ module: 'SALES', action: 'update' }]);
        }
        const isOwner = comment.created_by_user_id && comment.created_by_user_id === (user?.id || user?.userId);

        if (!hasSalesUpdate && !isOwner) {
            throw new ForbiddenException('Bạn không có quyền sửa bình luận này');
        }

        const cleanContent = sanitizeHtmlContent(content || '').trim();
        if (!cleanContent) {
            throw new BadRequestException('Nội dung không được để trống');
        }

        comment.content = cleanContent;
        comment.edited_at = new Date();
        return this.commentRepo.save(comment);
    }

    // Filter out deleted comments (deleted_at is null means not deleted)
    async getComments(orderId: number, user?: any) {
        if (user) {
            await assertPermission(user, this.permCache, 'SALES', 'view');
        }
        return this.commentRepo.find({
            where: { order: { id: orderId }, deleted_at: IsNull() },
            order: { created_at: 'ASC' }
        });
    }

    // Get all comments including deleted (for admin view)
    async getAllComments(orderId: number) {
        return this.commentRepo.find({
            where: { order: { id: orderId } },
            order: { created_at: 'ASC' }
        });
    }

    async toggleCommentVisibility(id: number, user?: any) {
        if (user) {
            await assertAnyPermission(user, this.permCache, [
                { module: 'SALES', action: 'update' },
                { module: 'SALES', action: 'create' },
            ]);
        }
        const comment = await this.commentRepo.findOne({ where: { id } });
        if (!comment) throw new NotFoundException('Comment not found');

        if (comment.comment_type !== 'CUSTOMER') {
            throw new BadRequestException('Chỉ có thể ẩn/hiện bình luận loại CUSTOMER');
        }

        comment.is_visible = !comment.is_visible;
        return this.commentRepo.save(comment);
    }

    // Soft delete: mark as deleted but keep in database
    async softDeleteComment(id: number, deletedBy: string = 'Khách hàng') {
        const comment = await this.commentRepo.findOne({ where: { id } });
        if (!comment) throw new NotFoundException('Comment not found');

        comment.deleted_at = new Date();
        comment.deleted_by = deletedBy;
        comment.content = `[Đã thu hồi] ${comment.content}`;
        return this.commentRepo.save(comment);
    }

    async softDeleteStaffComment(id: number, user: any) {
        if (user) {
            await assertPermission(user, this.permCache, 'SALES', 'delete');
        }
        const comment = await this.commentRepo.findOne({ where: { id } });
        if (!comment) throw new NotFoundException('Comment not found');

        comment.deleted_at = new Date();
        comment.deleted_by = user?.full_name || user?.username || 'Nhân viên';
        comment.content = `[Đã thu hồi] ${comment.content}`;
        return this.commentRepo.save(comment);
    }
    
    async getActivities(orderId: number) {
        return this.systemService.getActivityLogsForEntity('sales_orders', String(orderId));
    }
    
    async convertQuoteToSo(id: number, accepted: boolean) {
        const transactionHost = this.dataSource ?? this.orderRepo.manager;
        return transactionHost.transaction(manager => this.transitionQuote({ id }, accepted, manager));
    }

    private async transitionQuote(
        where: FindOptionsWhere<SalesOrder>, accepted: boolean, manager: EntityManager, customerMetadata?: unknown,
    ) {
        const orders = manager.getRepository(SalesOrder);
        const order = await orders.findOne({ where, lock: { mode: 'pessimistic_write' } });
        if (!order) throw new NotFoundException(where.uuid ? 'Quote not found' : 'Order not found');

        const status = accepted ? SalesOrderStatus.SO_PENDING : SalesOrderStatus.CANCELLED;
        const changes: Partial<SalesOrder> = { status, updated_at: new Date() };
        const updated = await orders.update({ id: order.id, status: SalesOrderStatus.QUOTATION }, changes);
        if (updated.affected !== 1) {
            throw new ConflictException('Báo giá đã được xử lý hoặc đã thay đổi trạng thái.');
        }

        Object.assign(order, changes);
        order.items = await manager.getRepository(SalesOrderItem).find({
            where: { order_id: order.id }, relations: ['product'],
        });
        if (accepted) {
            await this.applyChecklistStage(order.id, status, manager);
            if (order.customer_id) {
                await this.customersService.convertToCustomer(order.customer_id, manager);
            }
            await this.projectsService.createSOProject(order.id, manager);
            if (where.uuid) {
                await this.systemService.logAction(
                    'SALES', 'CUSTOMER_ACCEPT', `Khách hàng xác nhận đơn ${order.order_code}`,
                    null, 'Customer', order.order_code, null, customerMetadata, undefined, manager,
                );
            }
        } else {
            // Khuyến mãi trước, sản phẩm giữ chỗ sau: cùng thứ tự với bán tại quầy và huỷ đơn.
            if (await this.releasePromotionUsageOnCancel(order, manager)) {
                await orders.update({ id: order.id }, { contract_variables: order.contract_variables });
            }
            await this.releaseOrderBookings(order, manager);
            await this.projectsService.cancelSOProject(order.id, manager);
        }
        return order;
    }
    async approveAllSamples(id: number) {
        const order = await this.orderRepo.findOne({ where: { id }, relations: ['items'] });
        if (!order) throw new NotFoundException();
        for (const item of order.items) { item.is_sample_approved = true; await this.orderRepo.manager.save(item); }
        if ([SalesOrderStatus.SO_PENDING, SalesOrderStatus.SO_CONFIRMED].includes(order.status)) {
            order.status = SalesOrderStatus.SAMPLE_APPROVED;
        }
        const saved = await this.orderRepo.save(order);
        await this.applyChecklistStage(saved.id, saved.status);
        return saved;
    }
    async deleteQuote(id: number, cascade: boolean = false) {
        const order = await this.orderRepo.findOne({
            where: { id },
            relations: ['items', 'items.product']
        });
        if (!order) throw new NotFoundException('Quote not found');

        if (order.status !== SalesOrderStatus.QUOTATION && order.status !== SalesOrderStatus.CANCELLED) {
            throw new BadRequestException('Chỉ có thể xóa báo giá ở trạng thái "Báo giá" hoặc "Đã hủy"');
        }

        // Release any booked inventory before deleting items
        await this.releaseOrderBookings(order);

        // Hoàn lượt khuyến mãi (idempotent) trước khi xoá dòng
        const quoteVars: any = order.contract_variables;
        if (quoteVars && typeof quoteVars === 'object' && quoteVars.promotion_id && !quoteVars.promotion_usage_released) {
            await (this.dataSource ?? this.orderRepo.manager).transaction(
                (manager) => releasePromotionUsageAndPersist(order, manager, this.promotionRepo),
            );
        }

        // Xóa các items liên quan
        await this.itemRepo.delete({ order: { id } });

        // Xóa checklist nếu có
        const checklist = await this.checklistRepo.findOne({ where: { order_id: id } });
        if (checklist) {
            await this.checklistItemRepo.delete({ checklist: { id: checklist.id } });
            await this.checklistRepo.delete(checklist.id);
        }

        // Xóa comments nếu có
        await this.commentRepo.delete({ order: { id } });

        // Xóa Versions/Revisions nếu có
        await this.versionRepo.delete({ order: { id } });

        if (cascade) {
            // Unlink Social Orders
            try { await this.orderRepo.manager.query(`UPDATE social_orders SET sales_order_id = NULL WHERE sales_order_id = $1`, [id]); } catch (e) {}
            // Delete Projects
            try { await this.orderRepo.manager.query(`DELETE FROM projects WHERE sales_order_id = $1`, [id]); } catch (e) {}
            // Delete Tasks
            try { await this.orderRepo.manager.query(`DELETE FROM tasks WHERE reference_code = $1 AND reference_type = 'SALES'`, [order.order_code]); } catch (e) {}
            // Delete Deliveries
            try { await this.orderRepo.manager.query(`DELETE FROM sales_deliveries WHERE order_id = $1`, [id]); } catch (e) {}
        }

        // Xóa đơn hàng
        await this.systemService.logAction('SALES', 'DELETE_QUOTE', `Deleted Quote ${order.order_code}`, null, null, order.order_code);
        try {
            return await this.orderRepo.delete(id);
        } catch (error: any) {
            throw new BadRequestException('Không thể xóa Báo giá. Vui lòng kiểm tra các dữ liệu liên kết (Dự án, Giao hàng, Lịch sử MXH...)');
        }
    }

    // --- BOD FOLLOW UP ---
    async updateBodFollowUp(id: number, bodFollowUpData: any) {
        const patch: Record<string, any> = {};
        if (bodFollowUpData && typeof bodFollowUpData === 'object' && !Array.isArray(bodFollowUpData)) {
            for (const [key, value] of Object.entries(bodFollowUpData)) {
                if (value !== undefined) {
                    patch[key] = value;
                }
            }
        }

        const isPlainObject = (value: unknown): value is Record<string, any> =>
            value !== null && typeof value === 'object' && !Array.isArray(value);

        const applyMerge = async (repo: Repository<SalesOrder>, useLock: boolean) => {
            const order = await repo.findOne({
                where: { id },
                ...(useLock ? { lock: { mode: 'pessimistic_write' as const } } : {}),
            });
            if (!order) throw new NotFoundException('Order not found');

            const rawExisting = order.bod_follow_up as unknown;
            let existing: Record<string, any> = {};
            if (rawExisting == null) {
                existing = {};
            } else if (typeof rawExisting === 'string') {
                let parsed: unknown;
                try {
                    parsed = JSON.parse(rawExisting);
                } catch {
                    throw new BadRequestException('Dữ liệu chăm sóc BOD cũ không đọc được, liên hệ quản trị');
                }
                if (!isPlainObject(parsed)) {
                    throw new BadRequestException('Dữ liệu chăm sóc BOD cũ không đọc được, liên hệ quản trị');
                }
                existing = parsed;
            } else if (isPlainObject(rawExisting)) {
                existing = rawExisting;
            }

            order.bod_follow_up = { ...existing, ...patch };
            return repo.save(order);
        };

        const transactionHost = this.dataSource ?? this.orderRepo?.manager;
        if (transactionHost && typeof transactionHost.transaction === 'function') {
            return transactionHost.transaction(async manager => {
                const orders = typeof manager?.getRepository === 'function'
                    ? manager.getRepository(SalesOrder)
                    : this.orderRepo;
                return applyMerge(orders, true);
            });
        }

        return applyMerge(this.orderRepo, false);
    }

    // --- DELETE ORDER (Only SO_PENDING or SO_CONFIRMED status allowed) ---
    async deleteOrder(id: number, cascade: boolean = false) {
        const transactionHost = this.dataSource ?? this.orderRepo.manager;
        return transactionHost.transaction(async manager => {
            const orders = manager.getRepository(SalesOrder);
            const order = await orders.findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
            if (!order) throw new NotFoundException('Order not found');

            if (![SalesOrderStatus.SO_PENDING, SalesOrderStatus.SO_CONFIRMED].includes(order.status)) {
                throw new BadRequestException('Chỉ có thể xóa đơn hàng ở trạng thái "Mới" hoặc "Đã xác nhận"');
            }

            const vouchers = manager.getRepository<Transaction>('Transaction');
            const effectiveVoucher = { status: 'COMPLETED' as const, type: In(['INCOME', 'EXPENSE']) };
            const payment = await vouchers.findOne({
                where: [
                    { ...effectiveVoucher, reference_code: order.order_code },
                    { ...effectiveVoucher, allocations: matchOrderAllocation([order.order_code]) },
                ],
            });
            if (payment) {
                throw new BadRequestException('Không thể xóa đơn hàng đã có phiếu thu hoặc phiếu chi có hiệu lực');
            }
            const drafts = await vouchers.find({
                where: [
                    { status: 'DRAFT', type: 'INCOME', reference_code: order.order_code },
                    { status: 'DRAFT', type: 'INCOME', allocations: matchOrderAllocation([order.order_code]) },
                ],
            });
            if (drafts?.some(isOrderReceipt)) {
                throw new BadRequestException('Đơn còn khoản thu chờ kế toán xác nhận hoặc bị trả lại. Xử lý khoản thu đó trước khi xoá đơn.');
            }

            const items = manager.getRepository(SalesOrderItem);
            order.items = await items.find({ where: { order_id: id }, relations: ['product'] });
            await this.releaseOrderBookings(order, manager);
            await releasePromotionUsageAndPersist(order, manager, this.promotionRepo);
            await items.delete({ order: { id } });

            const checklists = manager.getRepository(SalesChecklist);
            const checklist = await checklists.findOne({ where: { order_id: id } });
            if (checklist) {
                await manager.getRepository(SalesChecklistItem).delete({ checklist: { id: checklist.id } });
                await checklists.delete(checklist.id);
            }

            await manager.getRepository(SalesComment).delete({ order: { id } });

            if (cascade) {
                const cleanup: Array<[string, number | string]> = [
                    ['UPDATE social_orders SET sales_order_id = NULL WHERE sales_order_id = $1', id],
                    ['DELETE FROM projects WHERE sales_order_id = $1', id],
                    ["DELETE FROM tasks WHERE reference_code = $1 AND reference_type = 'SALES'", order.order_code],
                    ['DELETE FROM sales_deliveries WHERE order_id = $1', id],
                ];
                for (const [sql, value] of cleanup) {
                    try {
                        // A savepoint keeps optional cleanup failures from aborting the outer transaction.
                        await manager.transaction(nested => nested.query(sql, [value]));
                    } catch {
                        // The final delete still enforces foreign keys.
                    }
                }
            }

            let result;
            try {
                result = await orders.delete(id);
            } catch {
                throw new BadRequestException('Không thể xóa Đơn hàng. Vui lòng kiểm tra các dữ liệu liên kết (Dự án, Giao hàng, Lịch sử MXH...)');
            }
            await this.systemService.logAction(
                'SALES', 'DELETE_ORDER', `Deleted Order ${order.order_code}`, null, null, order.order_code,
                undefined, undefined, undefined, manager,
            );
            return result;
        });
    }
    async getQuoteByUuid(uuid: string) {
        let order: SalesOrder | null = null;
        try {
            order = await this.orderRepo.findOne({
                where: { uuid },
                relations: ['customer', 'customer.contacts', 'items', 'items.product', 'comments', 'deliveries', 'deliveries.items', 'assigned_to'],
                order: { items: { position: 'ASC' } }
            });
        } catch (err: any) {
            if (err?.code === '22P02' || String(err?.message).includes('invalid input syntax for type uuid')) {
                throw new NotFoundException('Quote not found');
            }
            throw err;
        }
        if (!order) throw new NotFoundException('Quote not found');

        // FIX: Ensure product relationship for items if missing (for legacy data)
        for (const item of order.items) {
            if (!item.product && item.sku) {
                item.product = await this.productsService.findOneBySku(item.sku);
            }
        }

        // Feature: Auto-populate description for COMBO products if empty
        if (order.items && order.items.length > 0) {
            await this.productsService.populateComboDescriptions(order.items);
            await this.attachOrderItemsAvailableStock(order.items);
        }

        // Filter out deleted and internal comments for Portal View:
        // Only comments that are not deleted AND (sender_type === 'CUSTOMER' || (comment_type === 'CUSTOMER' && is_visible))
        // And strip mentioned_user_ids
        if (order.comments) {
            order.comments = order.comments
                .filter(c => !c.deleted_at && (c.sender_type === 'CUSTOMER' || (c.comment_type === 'CUSTOMER' && c.is_visible)))
                .map(c => {
                    const { mentioned_user_ids, ...rest } = c;
                    return rest as SalesComment;
                });
        }

        // assigned_to: restore { id, full_name, phone, email } from HR employee profile (exactly 4 keys)
        if (order.assigned_to) {
            let phone: string | null = (order.assigned_to as any).phone || null;
            let email: string | null = (order.assigned_to as any).email || null;
            if (this.hrService) {
                try {
                    const emp = await this.hrService.findEmployeeByUserId(order.assigned_to.id);
                    if (emp) {
                        if (emp.phone) phone = emp.phone;
                        if (emp.user?.email) email = emp.user.email;
                    }
                } catch {
                    // Ignore if HR lookup fails
                }
            }
            order.assigned_to = {
                id: order.assigned_to.id,
                full_name: order.assigned_to.full_name,
                phone: phone || null,
                email: email || null,
            } as any;
        }

        // Sanitize customer object via allowlist DTO (strip internal CRM notes & credit metrics)
        if (order.customer) {
            order.customer = toSafeSalesCustomerDto(order.customer) as any;
        }

        // Fetch Payments manually and return safe DTOs only (no internal cash account, notes or attachments)
        const transactions = await findPortalOrderPayments(this.transRepo, order.order_code);
        const payments = transactions
            .map(t => ({ ...t, amount: getOrderAllocatedAmount(t, order.order_code) }))
            .filter(t => t.amount !== 0)
            .map(toSafePortalPaymentDto);

        const info = await this.calculatePaymentInfo(
            order.order_code,
            order.id,
            Number(order.total_amount || 0),
            Number(order.paid_amount || 0),
        );
        const { internal_note: _internalNote, ...publicOrder } = order as any;
        const publicItems = Array.isArray(order.items)
            ? order.items.map(({ internal_note: _itemInternalNote, ...item }: any) => item)
            : order.items;
        return {
            ...publicOrder,
            items: publicItems,
            paid_amount: info.paid_amount,
            payment_status: info.payment_status,
            remaining_amount: info.remaining_amount,
            payments,
            deposit_date: info.deposit_date,
        };
    }
    async customerAction(uuid: string, action: 'ACCEPT' | 'REJECT', metadata?: unknown, manager?: EntityManager) {
        const run = (tx: EntityManager) => this.transitionQuote({ uuid }, action === 'ACCEPT', tx, metadata);
        try {
            return await (manager ? run(manager) : (this.dataSource ?? this.orderRepo.manager).transaction(run));
        } catch (error) {
            if (error?.code === '22P02' && String(error.message).includes('uuid')) {
                throw new NotFoundException('Quote not found');
            }
            throw error;
        }
    }

    async updateViewLogs(id: number, logs: any) {
        await this.orderRepo.update(id, { portal_view_logs: logs });
    }
    async getDeliveryHistory(orderId: number) { return this.deliveryRepo.find({ where: { order_id: orderId }, relations: ['items'], order: { created_at: 'DESC' } }); }
    async getPaymentHistory(orderCode: string, actor?: ScopeActor | null, receiptsOnly = false) {
        const scope = actor !== undefined ? await this.ownerScope?.predicate(actor, 'order') : null;
        const rows = await this.transRepo.find({
            where: [
                { reference_code: orderCode },
                {
                    allocations: Raw(
                        (column) =>
                            "jsonb_path_query_array(" + column + ", '$[*].refCode') ?| CAST(:orderCodes AS text[])",
                        { orderCodes: [orderCode] },
                    ),
                },
            ],
            relations: ['cash_account'],
            order: { created_at: 'DESC' },
        });
        const actorId = scope?.parameters.salesOwnerScopeActorId;
        const history: any[] = scope
            ? (actorId && this.financeService ? await this.financeService.projectOrderTransactions(rows, orderCode, actorId) : [])
            : rows.map(row => ({
                ...row,
                allocated_amount: getOrderAllocatedAmount(row, orderCode),
                ...(row.cash_account ? { cash_account: toSafeCashAccountDto(row.cash_account) as any } : {}),
            }));
        if (!receiptsOnly) return history;
        return history.filter(row => row.type === 'INCOME' && !row.is_external_order &&
            (isOrderReceipt({ ...row, cod_tracking_code: null }) || String(row.reference_type || '').toUpperCase() === 'CUSTOMER_CREDIT_OFFSET'))
            .map(({ id, date, type, reference_type, created_at, status, allocated_amount, description, attachments, payment_return_reason, cod_tracking_code, payment_method, pos_shift_id }) => ({
                id, date, type, reference_type, reference_code: orderCode, created_at, status, amount: allocated_amount,
                allocated_amount, description, attachments, payment_return_reason, payment_method, pos_shift_id,
                ...(cod_tracking_code ? { is_cod_receipt: true } : {}),
            }));
    }

    async getPaymentSummary(orderCode: string) {
        const order = await this.orderRepo.findOne({ where: { order_code: orderCode } });
        if (!order) throw new NotFoundException('Order not found');
        const info = await this.calculatePaymentInfo(
            order.order_code,
            order.id,
            Number(order.total_amount || 0),
            Number(order.paid_amount || 0),
        );
        const totalAmount = Number(order.total_amount || 0);
        return {
            order_code: order.order_code,
            total_amount: totalAmount,
            ...info,
        };
    }
    /**
     * Hàng đổi có tính tiền phải lập đơn mới. Khi đơn đã có phiếu trả hàng kho đã nhận,
     * phần giao vượt số đặt chỉ được xuất nếu đánh dấu bảo hành miễn phí và không quá số khách đã trả.
     * Trả về phần vượt đã được cho phép (rỗng nếu không có).
     */
    private async checkFreeReplacement(
        manager: EntityManager | undefined,
        order: { id: number; order_code?: string; items?: { sku: string; quantity: number }[] },
        excludeDeliveryId: number | null,
        requested: { sku?: string; quantity?: number | string }[],
        isFree: boolean,
    ): Promise<ReplacementExcess[]> {
        const em = manager ?? this.deliveryRepo?.manager;
        if (!em?.getRepository) return [];
        const returned = await loadReturnedQuantities(em, order.id);
        if (!returned) return [];
        const orderLines = order.items ?? await em.getRepository(SalesOrderItem).find({ where: { order_id: order.id } });
        const others = await em.getRepository(SalesDelivery).find({
            where: { order_id: order.id },
            relations: ['items'],
        });
        const prior = others.filter(d => d.id !== excludeDeliveryId);
        const excess = computeReplacementExcess(orderLines, prior, requested);
        if (excess.length === 0) return [];
        if (!isFree) throw freeReplacementError();
        assertWithinReturned(excess, returned);
        return excess;
    }

    private async logFreeReplacement(order: { id: number; order_code?: string }, deliveryCode: string, excess: ReplacementExcess[], manager?: EntityManager) {
        await this.systemService.logAction(
            'SALES_ORDERS', 'FREE_REPLACEMENT_DELIVERY',
            `Xuất bảo hành miễn phí ${deliveryCode} (đơn ${order.order_code ?? order.id}): ${describeExcess(excess)}`,
            undefined, undefined, String(order.id),
            { new: { delivery: deliveryCode, excess } }, undefined, undefined, manager,
        );
    }

    async createDelivery(orderId: number, data: any) {
        const status = data.status === undefined ? 'PENDING_EXPORT' : data.status;
        if (!UNEXPORTED_DELIVERY_STATUSES.some(allowed => allowed === status)) {
            throw new BadRequestException('Trạng thái tạo phiếu phải là DRAFT hoặc PENDING_EXPORT');
        }

        const order = await this.orderRepo.findOne({ 
            where: { id: orderId }, 
            relations: ['items', 'items.product', 'items.product.components', 'items.product.components.child_product'] 
        });
        if (!order) throw new NotFoundException('Not found');

        // Fetch real stock from inventory
        const allStocks = await this.inventoryService.getAllStocks();
        const stockMap = new Map<number, number>();
        for (const s of allStocks) {
            if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                const key = Number(s.item_id);
                stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
            }
        }

        const isDraft = status === 'DRAFT';
        // --- Ràng buộc: CONFIRMED booking HOẶC tồn kho khả dụng đủ ---
        const errors: string[] = [];
        if (!isDraft) {
            // Gộp số lượng yêu cầu theo SKU để kiểm tổng xuất với tồn khả dụng (tránh qua mặt khi gửi nhiều dòng cùng SKU)
            const requestedBySku = new Map<string, number>();
            for (const reqItem of data.items || []) {
                const sku = reqItem.sku;
                requestedBySku.set(sku, (requestedBySku.get(sku) || 0) + Number(reqItem.quantity));
            }

            for (const [sku, totalRequestedQty] of requestedBySku.entries()) {
                const matchingOrderLines = (order.items || []).filter(i => i.sku === sku);
                if (matchingOrderLines.length === 0) continue;

                // Mọi dòng đơn của SKU đều đã duyệt booking → cho phép xuất (giữ nguyên hành vi đơn 1 dòng)
                if (matchingOrderLines.every(i => i.booking_status === BookingStatus.CONFIRMED)) {
                    continue;
                }

                // Trạng thái giữ kho / số đã giữ CONFIRMED tính trên tất cả dòng đơn cùng SKU
                const confirmedBookedQty = matchingOrderLines
                    .filter(i => i.booking_status === BookingStatus.CONFIRMED)
                    .reduce((sum, i) => sum + Number(i.booked_quantity ?? i.quantity ?? 0), 0);
                const needFromAvailable = Math.max(0, totalRequestedQty - confirmedBookedQty);
                if (needFromAvailable <= 0) {
                    continue;
                }

                // Phần chưa có booking CONFIRMED → kiểm tra tồn kho khả dụng
                const product = matchingOrderLines.find(i => i.product)?.product;
                if (!product) {
                    errors.push(`Sản phẩm ${sku}: không tìm thấy thông tin sản phẩm`);
                    continue;
                }

                let realStock = stockMap.get(product.id) || 0;
                let approvedBooking = Number(product.approved_booking_stock || 0);
                let availableStock = Math.max(0, realStock - approvedBooking);

                if (product.product_type === 'COMBO' && product.components && product.components.length > 0) {
                    let minAvailableStock = Infinity;
                    let minRealStock = Infinity;
                    let minApprovedBooking = Infinity;
                    for (const c of product.components) {
                        const childStock = c.child_product ? (stockMap.get(c.child_product.id) || 0) : 0;
                        const childApproved = Number(c.child_product?.approved_booking_stock || 0);
                        const childAvailable = Math.max(0, childStock - childApproved);
                        const possibleAvailable = Math.floor(childAvailable / Number(c.quantity));
                        const possibleReal = Math.floor(childStock / Number(c.quantity));
                        const possibleApproved = Math.floor(childApproved / Number(c.quantity));
                        if (possibleAvailable < minAvailableStock) minAvailableStock = possibleAvailable;
                        if (possibleReal < minRealStock) minRealStock = possibleReal;
                        if (possibleApproved < minApprovedBooking) minApprovedBooking = possibleApproved;
                    }
                    realStock = minRealStock === Infinity ? 0 : minRealStock;
                    approvedBooking = minApprovedBooking === Infinity ? 0 : minApprovedBooking;
                    availableStock = minAvailableStock === Infinity ? 0 : minAvailableStock;
                }

                if (availableStock < needFromAvailable) {
                    errors.push(`${sku}: TK khả dụng = ${availableStock} (Thực tế: ${realStock}, Đã duyệt booking: ${approvedBooking}), cần ${needFromAvailable}`);
                }
            }
        }

        if (errors.length > 0) {
            throw new BadRequestException(`Không thể xuất kho:\n${errors.join('\n')}`);
        }

        const isFreeReplacement = isFreeReplacementFlag(data.is_free_replacement);
        // Nháp không bị chặn, nhưng nếu đã đánh dấu bảo hành thì ghi vào phiếu để lúc duyệt còn biết.
        if (isDraft && isFreeReplacement) data.note = withFreeReplacementNote(data.note);

        let deliveryCode = data.code;
        const existingCode = await this.deliveryRepo.findOne({ where: { code: deliveryCode } });
        if (existingCode) {
            // Fix duplicate code issue if user clicks multiple times in the same minute
            deliveryCode = `${deliveryCode}-${Math.floor(Math.random() * 1000)}`;
        }

        try {
            const isGhtk = (data.shipping_carrier || '').toUpperCase().includes('GHTK') || data.shipping_provider === 'GHTK';
            const delivery = this.deliveryRepo.create({
                code: deliveryCode,
                order_id: orderId,
                delivery_date: data.date,
                note: data.note,
                delivery_address: data.delivery_address,
                contact_name: data.contact_name,
                contact_phone: data.contact_phone,
                sales_order: order,
                attachments: data.attachments || [],
                status,
                shipping_carrier: data.shipping_carrier || (isGhtk ? 'GHTK' : null),
                tracking_code: data.tracking_code || null,
                shipping_cost: data.shipping_cost !== undefined ? Number(data.shipping_cost) : 0,
                shipping_provider: data.shipping_provider || (isGhtk ? 'GHTK' : 'OTHER'),
                pick_money: data.pick_money !== undefined ? Number(data.pick_money) : 0,
                is_freeship: data.is_freeship !== undefined ? Number(data.is_freeship) : 1,
                weight_gram: data.weight_gram !== undefined ? Number(data.weight_gram) : 500,
                package_length: data.package_length !== undefined && data.package_length !== null ? Number(data.package_length) : null,
                package_width: data.package_width !== undefined && data.package_width !== null ? Number(data.package_width) : null,
                package_height: data.package_height !== undefined && data.package_height !== null ? Number(data.package_height) : null,
                package_count: data.package_count !== undefined && data.package_count !== null ? Number(data.package_count) : 1,
                packing_spec_name: data.packing_spec_name || null,
                shipping_status_id: data.shipping_status_id || null,
                shipping_status_text: data.shipping_status_text || null,
                shipping_metadata: data.shipping_metadata || null,
                shipping_legs: data.shipping_legs || [],
                delivery_notice: data.delivery_notice || null
            });

            // Ensure proper instantiation of SalesDeliveryItem to guarantee cascade insert
            if (data.items && Array.isArray(data.items)) {
                delivery.items = data.items.map((i: any) => {
                    return {
                        sku: i.sku,
                        quantity: Math.round(Number(i.quantity))
                    } as any;
                });
            }

            // Inventory deducts stock when the warehouse confirms the delivery.
            if (!this.dataSource) return await this.deliveryRepo.save(delivery);
            return await this.dataSource.transaction(async manager => {
                const locked = await manager.getRepository(SalesOrder).findOne({
                    where: { id: orderId },
                    lock: { mode: 'pessimistic_write' },
                });
                if (!locked || locked.status === SalesOrderStatus.CANCELLED) {
                    throw new BadRequestException('Đơn bán đã hủy hoặc không tồn tại');
                }
                // Kiểm sau khi khoá đơn: hai phiếu lập cùng lúc không cùng lọt qua hạn mức.
                const freeExcess = isDraft
                    ? []
                    : await this.checkFreeReplacement(manager, order, null, delivery.items || [], isFreeReplacement);
                if (freeExcess.length > 0) delivery.note = withFreeReplacementNote(delivery.note);
                const saved = await manager.getRepository(SalesDelivery).save(delivery);
                if (freeExcess.length > 0) await this.logFreeReplacement(order, saved.code, freeExcess, manager);
                return saved;
            });
        } catch (e) {
            if (e instanceof BadRequestException || isDeadlockError(e)) throw e;
            this.logger.error('Lỗi khi tạo phiếu xuất kho:', e.stack);
            throw new BadRequestException('Lỗi hệ thống khi tạo phiếu xuất kho: ' + e.message);
        }
    }

    private hasDeliveryItemsChanged(existingItems: any[], incomingItems: any[]): boolean {
        const normalize = (items: any[]) => {
            const map = new Map<string, number>();
            for (const item of items || []) {
                const qty = Math.round(Number(item?.quantity || 0));
                if (!item?.sku || qty <= 0) continue;
                map.set(item.sku, (map.get(item.sku) || 0) + qty);
            }
            return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
        };
        const current = normalize(existingItems);
        const next = normalize(incomingItems);
        if (current.length !== next.length) return true;
        return current.some(([sku, qty], idx) => next[idx][0] !== sku || next[idx][1] !== qty);
    }

    async updateDelivery(deliveryId: number, data: any) {
        return this.updateDeliveryFields(deliveryId, data);
    }

    async approveDelivery(deliveryId: number) {
        return this.updateDeliveryFields(deliveryId, {}, true);
    }

    private async updateDeliveryFields(deliveryId: number, data: any, approveDraft = false) {
        return this.deliveryRepo.manager.transaction(async manager => {
            const repo = manager.getRepository(SalesDelivery);
            const locked = await repo.findOne({
                where: { id: deliveryId },
                lock: { mode: 'pessimistic_write' },
            });
            if (!locked) throw new NotFoundException('Delivery not found');

            const delivery = await repo.findOne({
                where: { id: deliveryId },
                relations: ['items', 'sales_order']
            });
            if (!delivery) throw new NotFoundException('Delivery not found');

            const order = delivery.sales_order;
            if (!order) throw new NotFoundException('Đơn hàng không tồn tại');

            if (order.status === SalesOrderStatus.CANCELLED) {
                throw new BadRequestException('Không thể sửa phiếu giao hàng khi đơn hàng đã hủy');
            }
            if (order.status === SalesOrderStatus.COMPLETED) {
                throw new BadRequestException('Không thể sửa phiếu giao hàng khi đơn hàng đã hoàn thành');
            }
            if (order.status === SalesOrderStatus.QUOTATION) {
                throw new BadRequestException('Không thể sửa phiếu giao hàng khi đơn hàng đang ở trạng thái Báo giá');
            }

            const isExportedDelivery = isExportedDeliveryStatus(delivery.status);
            if (data.status !== undefined && data.status !== delivery.status) {
                throw new BadRequestException('Vui lòng dùng thao tác riêng để đổi trạng thái phiếu giao hàng.');
            }
            if (approveDraft && delivery.status !== 'DRAFT') {
                throw new BadRequestException('Chỉ được duyệt phiếu nháp sang trạng thái chờ xuất kho');
            }
            if (isExportedDelivery) {
                if (data.items !== undefined && this.hasDeliveryItemsChanged(delivery.items || [], data.items)) {
                    throw new BadRequestException('Không thể sửa danh sách sản phẩm khi phiếu giao hàng đã xuất kho');
                }
            }
            if (order.status === SalesOrderStatus.DELIVERED && data.items !== undefined && this.hasDeliveryItemsChanged(delivery.items || [], data.items)) {
                throw new BadRequestException('Không thể sửa danh sách sản phẩm khi đơn hàng đã giao đủ');
            }

            if (data.date !== undefined) delivery.delivery_date = data.date;
            const wasFreeReplacement = hasFreeReplacementNote(delivery.note);
            if (data.note !== undefined) delivery.note = data.note;
            if (data.delivery_address !== undefined) delivery.delivery_address = data.delivery_address;
            if (data.contact_name !== undefined) delivery.contact_name = data.contact_name;
            if (data.contact_phone !== undefined) delivery.contact_phone = data.contact_phone;
            if (data.attachments) delivery.attachments = data.attachments; // <--- Update Attachments
            if (data.shipping_carrier !== undefined) delivery.shipping_carrier = data.shipping_carrier;
            if (data.tracking_code !== undefined) delivery.tracking_code = data.tracking_code;
            if (data.shipping_cost !== undefined) delivery.shipping_cost = Number(data.shipping_cost);
            if (data.shipping_provider !== undefined) delivery.shipping_provider = data.shipping_provider;
            if (data.pick_money !== undefined) delivery.pick_money = Number(data.pick_money);
            if (data.is_freeship !== undefined) delivery.is_freeship = Number(data.is_freeship);
            if (data.weight_gram !== undefined) delivery.weight_gram = Number(data.weight_gram);
            if (data.package_length !== undefined) delivery.package_length = data.package_length !== null ? Number(data.package_length) : null;
            if (data.package_width !== undefined) delivery.package_width = data.package_width !== null ? Number(data.package_width) : null;
            if (data.package_height !== undefined) delivery.package_height = data.package_height !== null ? Number(data.package_height) : null;
            if (data.package_count !== undefined) delivery.package_count = Number(data.package_count) || 1;
            if (data.packing_spec_name !== undefined) delivery.packing_spec_name = data.packing_spec_name;
            if (data.shipping_status_id !== undefined) delivery.shipping_status_id = data.shipping_status_id;
            if (data.shipping_status_text !== undefined) delivery.shipping_status_text = data.shipping_status_text;
            if (data.shipping_metadata !== undefined) delivery.shipping_metadata = data.shipping_metadata;
            if (data.shipping_legs !== undefined) delivery.shipping_legs = data.shipping_legs;
            if (data.delivery_notice !== undefined) delivery.delivery_notice = data.delivery_notice;

            if (data.items && !isExportedDelivery && order.status !== SalesOrderStatus.DELIVERED) {
                // Delete old items
                await manager.delete('SalesDeliveryItem', { delivery: { id: deliveryId } });

                // Create new items
                // Note: Not adjusting inventory to avoid complex diff logic for now.
                // Assuming user is fixing data, or will handle inventory manually if needed.
                // Ideally, we should diff old vs new and adjustStock.
                delivery.items = data.items.map((i: any) => ({
                    sku: i.sku,
                    quantity: Math.round(Number(i.quantity)),
                    note: i.note
                }));
            }

            // Kiểm hàng đổi khi phiếu chưa xuất và là phiếu chính thức (hoặc đang duyệt từ nháp).
            // Chỉ sửa ghi chú thì phiếu bảo hành vẫn là phiếu bảo hành; sửa số lượng thì phải đánh dấu lại.
            const isFreeReplacement = isFreeReplacementFlag(data.is_free_replacement) || hasFreeReplacementNote(delivery.note)
                || (wasFreeReplacement && data.items === undefined);
            if (isFreeReplacement && delivery.status === 'DRAFT') delivery.note = withFreeReplacementNote(delivery.note);
            const becomesFormal = delivery.status === 'PENDING_EXPORT' || approveDraft;
            if (becomesFormal && !isExportedDelivery && (approveDraft || data.items !== undefined || data.note !== undefined)) {
                const freeExcess = await this.checkFreeReplacement(
                    manager, { id: order.id, order_code: order.order_code, items: order.items },
                    delivery.id, delivery.items || [], isFreeReplacement,
                );
                if (freeExcess.length > 0) {
                    delivery.note = withFreeReplacementNote(delivery.note);
                    await this.logFreeReplacement(order, delivery.code, freeExcess, manager);
                }
            }

            if (approveDraft) delivery.status = 'PENDING_EXPORT';
            return repo.save(delivery);
        });
    }

    // --- DELETE DELIVERY (S1 = A: block exported/completed deliveries; allow PENDING_EXPORT/DRAFT cleanup on CANCELLED SO) ---
    async deleteDelivery(deliveryId: number) {
        return this.deliveryRepo.manager.transaction(async manager => {
            const deliveries = manager.getRepository(SalesDelivery);
            let lockedPfos: any[] = [];
            if (this.dataSource) {
                const reference = await deliveries.findOne({ where: { id: deliveryId }, select: ['order_id'] });
                if (!reference) throw new NotFoundException('Phiếu xuất kho không tồn tại');

                // C7: Khoá theo thứ tự chuẩn: PFO (id ASC) -> SalesOrder -> SalesOrderItem (id ASC) -> SalesDelivery -> Product (id ASC)
                const pfoRepo = manager.getRepository<any>('ProductionFulfillmentOrder');
                if (pfoRepo && typeof pfoRepo.find === 'function') {
                    const pfoRefs = await pfoRepo.find({
                        where: { sales_order_id: reference.order_id },
                        select: ['id'],
                        order: { id: 'ASC' },
                    });
                    for (const pfoRef of pfoRefs || []) {
                        const lockedPfo = await pfoRepo.findOne({
                            where: { id: pfoRef.id },
                            lock: { mode: 'pessimistic_write' },
                        });
                        if (lockedPfo) lockedPfos.push(lockedPfo);
                    }
                }

                await manager.getRepository(SalesOrder).findOne({
                    where: { id: reference.order_id },
                    lock: { mode: 'pessimistic_write' },
                });

                const soItemRepo = manager.getRepository(SalesOrderItem);
                if (soItemRepo && typeof soItemRepo.find === 'function') {
                    await soItemRepo.find({
                        where: { order_id: reference.order_id },
                        order: { id: 'ASC' },
                        lock: { mode: 'pessimistic_write' },
                    });
                }

                await deliveries.findOne({
                    where: { id: deliveryId },
                    lock: { mode: 'pessimistic_write' },
                });
            }
            const delivery = await deliveries.findOne({
                where: { id: deliveryId },
                relations: ['items', 'sales_order', 'sales_order.items', 'sales_order.items.product', 'sales_order.pfos']
            });
            if (!delivery) throw new NotFoundException('Phiếu xuất kho không tồn tại');

            const order = delivery.sales_order;
            if (!order) throw new NotFoundException('Đơn hàng không tồn tại');

            // Block deletion for any exported/completed delivery regardless of SO status
            if (isExportedDeliveryStatus(delivery.status)) {
                throw new BadRequestException('Phiếu đã xuất kho — lập phiếu trả hàng');
            }

            // Block deletion if order is COMPLETED
            if (order.status === SalesOrderStatus.COMPLETED) {
                throw new BadRequestException('Không thể xóa phiếu xuất kho khi đơn hàng đã Hoàn thành');
            }

            // When SO is CANCELLED, only allow deleting unexported (PENDING_EXPORT / DRAFT) deliveries to clean up dangling bookings
            if (order.status === SalesOrderStatus.CANCELLED && !UNEXPORTED_DELIVERY_STATUSES.some(status => status === delivery.status)) {
                throw new BadRequestException('Chỉ được xóa phiếu ở trạng thái chờ xuất khi đơn hàng đã hủy');
            }

            if (delivery.status === 'PENDING_EXPORT') {
                const plannedReleases: Array<{ line: SalesOrderItem; releaseQty: number; components: Array<{ productId: number; qty: number }> }> = [];
                const sortedOrderItems = [...(order.items || [])].sort((a, b) => Number(a.id || 0) - Number(b.id || 0));
                const consumedPerLine = new Map<number, number>();

                for (const item of delivery.items || []) {
                    let remaining = Number(item.quantity);
                    for (const line of sortedOrderItems.filter(l => l.sku === item.sku)) {
                        if (remaining <= 0) break;
                        if (![BookingStatus.CONFIRMED, BookingStatus.TEMPORARY].includes(line.booking_status)) continue;
                        const alreadyPlanned = consumedPerLine.get(line.id) || 0;
                        const availableOnLine = Math.max(0, Number(line.booked_quantity || 0) - alreadyPlanned);
                        const released = Math.min(remaining, availableOnLine);
                        if (released <= 0) continue;

                        consumedPerLine.set(line.id, alreadyPlanned + released);
                        remaining -= released;

                        const componentsToRelease: Array<{ productId: number; qty: number }> = [];
                        const product = line.product || await this.productsService.findOneBySku(line.sku);
                        if (product) {
                            const components = product.product_type === 'COMBO'
                                ? (product.components?.length ? product.components : await this.productsService.getComboComponents(product.sku))
                                : [{ child_product: product, quantity: 1 }];
                            for (const component of components) {
                                if (!component.child_product) continue;
                                componentsToRelease.push({
                                    productId: Number(component.child_product.id),
                                    qty: released * Number(component.quantity),
                                });
                            }
                        }
                        plannedReleases.push({ line, releaseQty: released, components: componentsToRelease });
                    }
                }

                // Khoá master Product theo id ASC rồi giảm booking_stock theo cùng thứ tự (C7/N-03)
                const releases = plannedReleases.flatMap(pr => pr.components.map(c => ({
                    productId: c.productId,
                    quantity: c.qty,
                    isConfirmed: pr.line.booking_status === BookingStatus.CONFIRMED,
                }))).filter(r => Number.isSafeInteger(r.productId) && r.productId > 0);
                if (releases.length > 0) {
                    await this.lockProductsAscending(manager, releases.map(r => r.productId));
                    releases.sort((x, y) => x.productId - y.productId);
                    for (const release of releases) {
                        await this.decrementBooking(manager, release.productId, release.quantity, release.isConfirmed);
                    }
                }

                for (const pr of plannedReleases) {
                    const { line, releaseQty } = pr;
                    line.booked_quantity = Number(line.booked_quantity) - releaseQty;
                    if (line.booked_quantity === 0) {
                        line.booking_status = BookingStatus.NONE;
                        line.booking_expires_at = null;
                    }
                    await manager.save(SalesOrderItem, line);
                }
            }
            // MỚI: Invalidate MRP cache của plan (PFO đã được khoá từ đầu transaction)
            const pfoIdToClear = lockedPfos[0]?.id || order.pfos?.[0]?.id;
            if (pfoIdToClear) {
                await manager.update('ProductionFulfillmentOrder', pfoIdToClear, {
                    mrp_data: null,
                    outsourcing_data: null,
                    logistics_data: null
                });
            }

            // Delete delivery items first
            await manager.delete('SalesDeliveryItem', { delivery: { id: deliveryId } });

            // Delete delivery
            await deliveries.delete(deliveryId);

            return { success: true, message: 'Đã xóa phiếu xuất kho' };
        });
    }

    // --- BOOKING STOCK (TEMPORARY 5-DAY LOCK) ---
    async bookItems(orderId: number, items: { itemId: number, quantity: number }[]) {
        const execute = async (manager?: EntityManager) => {
            const ordersRepo = manager?.getRepository(SalesOrder) ?? this.orderRepo;
            if (manager) {
                const lockedOrder = await ordersRepo.findOne({ where: { id: orderId }, lock: { mode: 'pessimistic_write' } });
                if (!lockedOrder) throw new NotFoundException('Order not found');
            }
            const order = await ordersRepo.findOne({
                where: { id: orderId },
                relations: ['items', 'items.product', 'items.product.components', 'items.product.components.child_product'],
            });
            if (!order) throw new NotFoundException('Order not found');

            if (order.status === SalesOrderStatus.CANCELLED || order.status === SalesOrderStatus.COMPLETED) {
                throw new BadRequestException('Đơn hàng đã huỷ/hoàn thành, không thể giữ kho');
            }

            const errors = [];
            let bookedCount = 0;

            // If items not provided or empty, try to book ALL unbooked items
            const itemsToBook = (items && items.length > 0)
                ? items
                : order.items.map(i => ({ itemId: i.id, quantity: Number(i.quantity) - Number(i.booked_quantity || 0) })).filter(i => i.quantity > 0);

            const productIds = new Set<number>();
            const comboComponentsByItemId = new Map<number, any[]>();
            for (const reqItem of itemsToBook) {
                const orderItem = order.items.find(i => i.id === reqItem.itemId);
                const product = orderItem?.product;
                if (!orderItem || !product) continue;
                if (product.product_type === 'COMBO') {
                    const components = product.components?.length
                        ? product.components
                        : await this.productsService.getComboComponents(product.sku);
                    comboComponentsByItemId.set(orderItem.id, components);
                    for (const comp of components) {
                        if (comp.child_product?.id) productIds.add(comp.child_product.id);
                    }
                } else if (product.id) {
                    productIds.add(product.id);
                }
            }

            const lockedProducts = manager
                ? await this.lockProductsAscending(manager, productIds)
                : new Map<number, Product>();

            // Fetch real stock from inventory_stocks table (source of truth) inside transaction when available
            const allStocks = manager && typeof this.inventoryService.getProductStocks === 'function'
                ? await this.inventoryService.getProductStocks([...productIds], manager)
                : await this.inventoryService.getAllStocks();
            const stockMap = new Map<number, number>(); // productId -> total stock (excl KHO_MAU)
            for (const s of allStocks) {
                if (s.item_type === 'PRODUCT' && s.warehouse_code !== 'KHO_MAU') {
                    const key = Number(s.item_id);
                    stockMap.set(key, (stockMap.get(key) || 0) + Number(s.quantity));
                }
            }

            const itemRepo = manager?.getRepository(SalesOrderItem) ?? this.itemRepo;
            const effectiveBookingMap = new Map<number, number>();
            const getEffectiveBooking = (prod: Product): number => {
                const id = Number(prod.id);
                if (!effectiveBookingMap.has(id)) {
                    effectiveBookingMap.set(
                        id,
                        Math.max(Number(prod.booking_stock || 0), Number(prod.approved_booking_stock || 0)),
                    );
                }
                return effectiveBookingMap.get(id)!;
            };

            for (const reqItem of itemsToBook) {
                const orderItem = order.items.find(i => i.id === reqItem.itemId);
                if (!orderItem) continue;

                const product = orderItem.product;
                if (!product) continue;

                const requestedQty = Number(reqItem.quantity);
                if (requestedQty <= 0) continue;

                // Prevent over-booking
                const remainingToBook = Number(orderItem.quantity) - Number(orderItem.booked_quantity || 0);
                const qtyToBook = Math.min(requestedQty, remainingToBook);
                if (qtyToBook <= 0) continue;

                if (product.product_type === 'COMBO') {
                    const components = comboComponentsByItemId.get(orderItem.id) ?? [];
                    let canBookCombo = true;

                    // 1. Verify using real stock minus total booking (TEMPORARY + CONFIRMED) and prior lines in this request
                    const neededByChildId = new Map<number, number>();
                    for (const comp of components) {
                        const child = lockedProducts.get(comp.child_product?.id) ?? comp.child_product;
                        if (!child) continue;
                        const childId = Number(child.id);
                        const neededQty = qtyToBook * Number(comp.quantity);
                        const prevNeeded = neededByChildId.get(childId) || 0;
                        const realStock = stockMap.get(childId) || 0;
                        const available = realStock - getEffectiveBooking(child) - prevNeeded;
                        if (available < neededQty) {
                            canBookCombo = false;
                            errors.push(`Thành phần ${child.sku} của Combo ${product.sku} không đủ tồn kho. (Avail: ${available}, Need: ${neededQty})`);
                            break;
                        }
                        neededByChildId.set(childId, prevNeeded + neededQty);
                    }

                    if (canBookCombo) {
                        // 2. Lock stock atomically in ascending product ID order
                        const increments = components
                            .filter(comp => comp.child_product)
                            .map(comp => ({
                                id: comp.child_product.id,
                                child: lockedProducts.get(comp.child_product.id) ?? comp.child_product,
                                neededQty: qtyToBook * Number(comp.quantity),
                            }))
                            .sort((a, b) => a.id - b.id);
                        for (const inc of increments) {
                            effectiveBookingMap.set(Number(inc.id), getEffectiveBooking(inc.child) + inc.neededQty);
                            inc.child.booking_stock = Number(inc.child.booking_stock || 0) + inc.neededQty;
                            if (manager) {
                                await this.incrementBooking(manager, inc.id, inc.neededQty);
                            } else {
                                await this.productsService.update(inc.id, { booking_stock: inc.child.booking_stock });
                            }
                        }

                        orderItem.booked_quantity = Number(orderItem.booked_quantity || 0) + qtyToBook;
                        orderItem.booking_status = BookingStatus.TEMPORARY;
                        const expires = new Date();
                        expires.setDate(expires.getDate() + 5);
                        orderItem.booking_expires_at = expires;
                        await itemRepo.save(orderItem);
                        bookedCount++;
                    }
                } else {
                    // NORMAL PRODUCT - Use real stock from inventory minus total booking (TEMPORARY + CONFIRMED)
                    const lockedProduct = lockedProducts.get(product.id) ?? product;
                    const realStock = stockMap.get(product.id) || 0;
                    const available = realStock - getEffectiveBooking(lockedProduct);
                    if (available < qtyToBook) {
                        errors.push(`Sản phẩm ${product.sku} không đủ tồn kho. (Avail: ${available}, Need: ${qtyToBook})`);
                        continue;
                    }

                    effectiveBookingMap.set(Number(product.id), getEffectiveBooking(lockedProduct) + qtyToBook);
                    lockedProduct.booking_stock = Number(lockedProduct.booking_stock || 0) + qtyToBook;
                    if (manager) {
                        await this.incrementBooking(manager, product.id, qtyToBook);
                    } else {
                        await this.productsService.update(product.id, { booking_stock: lockedProduct.booking_stock });
                    }

                    orderItem.booked_quantity = Number(orderItem.booked_quantity || 0) + qtyToBook;
                    orderItem.booking_status = BookingStatus.TEMPORARY;
                    const expires = new Date();
                    expires.setDate(expires.getDate() + 5);
                    orderItem.booking_expires_at = expires;
                    await itemRepo.save(orderItem);
                    bookedCount++;
                }
            }

            if (errors.length > 0 && bookedCount === 0) {
                return { success: false, errors };
            }

            return { success: true, message: `Đã book thành công ${bookedCount} sản phẩm.`, errors: errors.length > 0 ? errors : undefined };
        };

        return this.dataSource?.transaction ? this.dataSource.transaction(execute) : execute();
    }

    // --- CRON JOB: AUTO EXPIRE BOOKINGS ---
    @Cron(CronExpression.EVERY_HOUR)
    async checkExpiredBookings() {
        const tenants = this.tenantRegistry
            ? await this.tenantRegistry.list()
            : [DEFAULT_TENANT_CONTEXT];

        for (const tenant of tenants) {
            try {
                await TenantContext.run(tenant, async () => {
                    if (this.entitlementProvider && !(await this.entitlementProvider.isEnabled(PackageKey.SALES))) {
                        this.logger.debug(`Package SALES is not enabled for tenant ${tenant.tenantId}, skipping checkExpiredBookings cron`);
                        return;
                    }

                    const now = new Date();
                    const expiryCriteria = {
                        booking_status: BookingStatus.TEMPORARY,
                        booking_expires_at: LessThan(now),
                    };
                    const candidates = await this.itemRepo.find({ where: expiryCriteria });
                    const transactionHost = this.dataSource ?? this.itemRepo.manager;

                    let expiredCount = 0;
                    for (const candidate of candidates) {
                        const expired = await transactionHost.transaction(async manager => {
                            const orderId = Number(candidate.order_id || candidate.order?.id);
                            if (Number.isSafeInteger(orderId) && orderId > 0) {
                                await manager.getRepository(SalesOrder).findOne({
                                    where: { id: orderId },
                                    lock: { mode: 'pessimistic_write' },
                                });
                            }

                            const items = manager.getRepository(SalesOrderItem);
                            const criteria = { id: candidate.id, ...expiryCriteria };
                            const item = await items.findOne({
                                where: criteria,
                                relations: ['product', 'product.components', 'product.components.child_product'],
                            });
                            if (!item) return false;

                            const { affected } = await items.update(criteria, {
                                booking_status: BookingStatus.EXPIRED,
                                booked_quantity: 0,
                                booking_expires_at: null,
                            });
                            if (!affected) return false;

                            const bookedQty = Number(item.booked_quantity || 0);
                            const product = item.product;
                            if (product && bookedQty > 0) {
                                const releases: Array<{ productId: number; quantity: number }> = [];
                                if (product.product_type === 'COMBO') {
                                    const components = product.components?.length
                                        ? product.components
                                        : await this.productsService.getComboComponents(product.sku);
                                    for (const component of components) {
                                        if (component.child_product) {
                                            releases.push({
                                                productId: component.child_product.id,
                                                quantity: bookedQty * Number(component.quantity),
                                            });
                                        }
                                    }
                                } else {
                                    releases.push({ productId: product.id, quantity: bookedQty });
                                }

                                releases.sort((a, b) => a.productId - b.productId);
                                await this.lockProductsAscending(manager, releases.map(release => release.productId));
                                for (const release of releases) {
                                    await this.decrementBooking(manager, release.productId, release.quantity, false);
                                }
                            }

                            return true;
                        });
                        if (expired) expiredCount++;
                    }

                    if (expiredCount > 0) {
                        this.logger.log(`[tenant=${tenant.tenantId}] Expired ${expiredCount} temporary bookings.`);
                    }
                });
            } catch {
                this.logger.error(`[tenant=${tenant.tenantId}] checkExpiredBookings failed`);
            }
        }
    }

    // --- DELIVERY EMAIL ---
    // Chính sách: chỉ gửi khi người dùng bấm Gửi sau khi đã xem trước nội dung; không có luồng gửi tự động.
    private async buildDeliveryEmail(deliveryId: number) {
        const delivery = await this.deliveryRepo.findOne({ where: { id: deliveryId }, relations: ['items', 'sales_order', 'sales_order.customer'] });
        if (!delivery) throw new NotFoundException('Delivery not found');

        const order = delivery.sales_order;
        const customer = order.customer;
        const customerEmail = customer?.email?.trim();
        if (!customerEmail) {
            throw new BadRequestException('Khách hàng chưa có email');
        }
        const companyConfig = await this.systemService?.getCompanyConfig?.();
        const brandName = resolveEmailBrandName(companyConfig?.COMPANY_NAME);
        const esc = escapeBrandHtml;

        // Template
        const itemsHtml = (delivery.items || []).map((i, idx) => `
            <tr>
                <td style="padding:8px;border:1px solid #ddd;text-align:center;">${idx + 1}</td>
                <td style="padding:8px;border:1px solid #ddd;">${esc(i.sku)}</td>
                <td style="padding:8px;border:1px solid #ddd;text-align:center;">${esc(i.quantity)}</td>
                <td style="padding:8px;border:1px solid #ddd;"></td> 
            </tr>
        `).join('');

        const base = await resolveTenantPublicAppUrl(this.tenantConfig, () => getPublicAppUrl());
        const portalLink = base && order.uuid ? new URL(`/portal/quote/${order.uuid}`, base) : null;

        const html = `
            <div style="font-family: Arial, sans-serif; color: #333;">
                <h2 style="color: #1890ff;">Thông Báo Giao Hàng</h2>
                <p>Kính gửi <b>${esc(customer ? customer.name : (order.customer_name || delivery.contact_name))}</b>,</p>
                <p>Đơn hàng <b>${esc(order.order_code)}</b> của quý khách đang được giao.</p>
                
                <div style="background: #f5f5f5; padding: 15px; border-radius: 5px; margin: 20px 0;">
                    <p><b>Mã Phiếu Xuất:</b> ${esc(delivery.code)}</p>
                    <p><b>Ngày Giao:</b> ${esc(new Date(delivery.delivery_date).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))}</p>
                    <p><b>Người Nhận:</b> ${esc(delivery.contact_name)} (${esc(delivery.contact_phone)})</p>
                    <p><b>Địa Chỉ:</b> ${esc(delivery.delivery_address)}</p>
                </div>

                <h3>Chi Tiết Giao Hàng:</h3>
                <table style="width:100%; border-collapse:collapse; margin-bottom: 20px;">
                    <thead>
                        <tr style="background:#eee;">
                            <th style="padding:8px;border:1px solid #ddd;">STT</th>
                            <th style="padding:8px;border:1px solid #ddd;">Sản Phẩm</th>
                            <th style="padding:8px;border:1px solid #ddd;">SL</th>
                            <th style="padding:8px;border:1px solid #ddd;">Ghi Chú</th>
                        </tr>
                    </thead>
                    <tbody>${itemsHtml}</tbody>
                </table>

                ${portalLink ? `
                <p>Quý khách có thể theo dõi tiến độ đơn hàng tại:</p>
                <a href="${esc(portalLink)}" style="display:inline-block;padding:10px 20px;background:#1890ff;color:#fff;text-decoration:none;border-radius:4px;">Xem Đơn Hàng Online</a>` : ''}
                
                <p style="margin-top:20px; font-size:12px; color:#999;">Cảm ơn quý khách đã tin tưởng ${esc(brandName)}.</p>
            </div>
        `;

        return {
            delivery,
            to: customerEmail,
            subject: stripEmailNewlines(`[${brandName}] Thông Báo Giao Hàng - ${delivery.code}`),
            html,
        };
    }

    async previewDeliveryEmail(deliveryId: number) {
        const { delivery, to, subject, html } = await this.buildDeliveryEmail(deliveryId);
        return { delivery_id: delivery.id, delivery_code: delivery.code, to, subject, html, email_sent: Boolean(delivery.email_sent) };
    }

    async sendDeliveryEmail(deliveryId: number) {
        const { delivery, to, subject, html } = await this.buildDeliveryEmail(deliveryId);
        const smtpConfig = await this.systemService.getSmtpConfig();

        if (!smtpConfig.SMTP_HOST || !smtpConfig.SMTP_USER) {
            throw new BadRequestException('Chưa cấu hình SMTP gửi email');
        }

        const nodemailer = require('nodemailer');
        const transporter = nodemailer.createTransport({
            host: smtpConfig.SMTP_HOST,
            port: Number(smtpConfig.SMTP_PORT) || 587,
            secure: smtpConfig.SMTP_SECURE === 'true',
            auth: { user: smtpConfig.SMTP_USER, pass: smtpConfig.SMTP_PASS }
        });

        try {
            await transporter.sendMail({
                from: `"${smtpConfig.SMTP_FROM_NAME}" <${smtpConfig.SMTP_FROM_EMAIL}>`,
                to,
                subject,
                html,
            });
        } catch (error) {
            const code = (error as { code?: unknown } | null)?.code;
            const safeCode = typeof code === 'string' && /^E[A-Z0-9]{1,31}$/.test(code) ? ` (${code})` : '';
            this.logger.warn(`Gửi email giao hàng thất bại cho phiếu ${delivery.code}${safeCode}`);
            throw new HttpException('Không thể gửi email thông báo giao hàng', HttpStatus.INTERNAL_SERVER_ERROR);
        }

        await this.deliveryRepo.update(delivery.id, { email_sent: true });
        return { ...delivery, email_sent: true };
    }

    // ========================================
    // === CHECKLIST MANAGEMENT METHODS ===
    // ========================================

    /**
     * Initialize checklist for an existing order
     */
    async initChecklist(orderId: number, initialStatus: unknown = SalesOrderStatus.QUOTATION): Promise<SalesChecklist> {
        return this.syncChecklistWithStatus(orderId, initialStatus);
    }

    /**
     * Get checklist with all items for an order
     */
    async getChecklist(orderId: number, manager?: EntityManager): Promise<any> {
        const checklists = manager?.getRepository(SalesChecklist) ?? this.checklistRepo;
        const checklist = await checklists.findOne({
            where: { order_id: orderId },
            relations: ['items'],
        });

        if (!checklist) {
            // Auto-create if not exists, respecting current Order Status
            const orders = manager?.getRepository(SalesOrder) ?? this.orderRepo;
            const order = await orders.findOne({ where: { id: orderId } });
            if (!order) throw new NotFoundException('Sales order not found');
            return this.applyChecklistStage(order.id, order.status, manager);
        }

        // Sort items by sort_order
        checklist.items = (checklist.items || []).sort((a, b) => a.sort_order - b.sort_order);

        // Calculate progress
        const total = checklist.items.length;
        const completed = checklist.items.filter(i => i.is_completed).length;

        return {
            ...checklist,
            progress: { total, completed, percent: total > 0 ? Math.round((completed / total) * 100) : 0 }
        };
    }

    /**
     * Toggle a checklist item (complete/uncomplete)
     */
    async toggleChecklistItem(orderId: number, itemId: number, completedBy: string): Promise<SalesChecklistItem> {
        const item = await this.findChecklistItem(orderId, itemId);

        item.is_completed = !item.is_completed;
        item.completed_at = item.is_completed ? new Date() : null;
        item.completed_by = item.is_completed ? completedBy : null;

        return this.checklistItemRepo.save(item);
    }

    /**
     * Add a custom task to the checklist
     */
    async addCustomChecklistItem(orderId: number, taskName: unknown, dueDate?: unknown): Promise<SalesChecklistItem> {
        await this.requireChecklistOrder(orderId);
        const name = typeof taskName === 'string' ? taskName.trim() : '';
        if (!name || Array.from(name).length > 255 || name.includes('\u0000')) {
            throw new BadRequestException('task_name must contain 1 to 255 characters');
        }
        let calendarDate: string | null = null;
        if (dueDate != null) {
            if (typeof dueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(dueDate) || dueDate.startsWith('0000-')
                || !isISO8601(dueDate, { strict: true }) || !Number.isFinite(Date.parse(dueDate))) {
                throw new BadRequestException('due_date must be a valid ISO 8601 date');
            }
            calendarDate = dueDate.slice(0, 10);
        }

        const checklist = await this.checklistRepo.findOne({ where: { order_id: orderId } });
        if (!checklist) throw new NotFoundException('Checklist not found');

        // Get max sort order
        const maxSort = await this.checklistItemRepo
            .createQueryBuilder('item')
            .select('MAX(item.sort_order)', 'max')
            .where('item.checklist_id = :id', { id: checklist.id })
            .getRawOne();

        const newItem = this.checklistItemRepo.create({
            checklist_id: checklist.id,
            task_code: 'CUSTOM_' + Date.now(),
            task_name: name,
            stage: 'CUSTOM',
            is_completed: false,
            due_date: calendarDate,
            sort_order: (maxSort?.max || 0) + 1,
        });

        return this.checklistItemRepo.save(newItem);
    }

    /**
     * Update checklist note for an item
     */
    async updateChecklistItemNote(orderId: number, itemId: number, note: string): Promise<SalesChecklistItem> {
        const item = await this.findChecklistItem(orderId, itemId);
        item.note = note;
        return this.checklistItemRepo.save(item);
    }

    /**
     * Add checklist items for a specific stage (internal helper)
     */
    private async addChecklistItemsForStage(checklistId: number, stage: string, items = this.checklistItemRepo): Promise<void> {
        const templates = CHECKLIST_TEMPLATES[stage];
        if (!templates || templates.length === 0) return;

        // Check which items already exist
        const existing = await items.find({ where: { checklist_id: checklistId } });
        const existingCodes = existing.map(e => e.task_code);

        const newItems = templates
            .filter(t => !existingCodes.includes(t.code))
            .map(t => items.create({
                checklist_id: checklistId,
                task_code: t.code,
                task_name: t.name,
                stage: stage,
                is_completed: false,
                sort_order: t.sort,
            }));

        if (newItems.length > 0) {
            await items.save(newItems);
        }
    }

    /**
     * Sync the checklist to a requested stage for an existing order
     */
    async syncChecklistWithStatus(orderId: number, newStatus: unknown): Promise<SalesChecklist> {
        await this.requireChecklistOrder(orderId);
        const stage = Object.values(SalesOrderStatus).find(status => status === newStatus);
        if (!stage) {
            throw new BadRequestException('Invalid sales order status');
        }
        return this.applyChecklistStage(orderId, stage);
    }

    private async applyChecklistStage(orderId: number, stage: SalesOrderStatus, manager?: EntityManager): Promise<SalesChecklist> {
        const checklists = manager?.getRepository(SalesChecklist) ?? this.checklistRepo;
        let checklist = await checklists.findOne({ where: { order_id: orderId } });
        if (!checklist) {
            checklist = await checklists.save(checklists.create({ order_id: orderId, items: [] }));
        }

        // Add items for new stage
        await this.addChecklistItemsForStage(checklist.id, stage, manager?.getRepository(SalesChecklistItem));

        return this.getChecklist(orderId, manager);
    }

    /**
     * Delete a custom checklist item
     */
    async deleteChecklistItem(orderId: number, itemId: number): Promise<void> {
        const item = await this.findChecklistItem(orderId, itemId);
        if (!item.task_code.startsWith('CUSTOM_')) {
            throw new Error('Cannot delete system-generated checklist items');
        }
        await this.checklistItemRepo.delete({ id: item.id, checklist_id: item.checklist_id });
    }

    private async requireChecklistOrder(orderId: number): Promise<void> {
        const order = await this.orderRepo.findOne({ where: { id: orderId }, select: { id: true } });
        if (!order) throw new NotFoundException('Sales order not found');
    }

    private async findChecklistItem(orderId: number, itemId: number): Promise<SalesChecklistItem> {
        const item = await this.checklistItemRepo.findOne({
            where: { id: itemId, checklist: { order_id: orderId } },
        });
        if (!item) throw new NotFoundException('Checklist item not found');
        return item;
    }

    // ===================== ANALYTICS DASHBOARD =====================

    private readonly FORECAST_WEIGHTS: Record<string, number> = {
        NEW: 0.05,
        CONTACTED: 0.10,
        QUALIFIED: 0.20,
        SAMPLE_APPROVED: 0.50,
        NEGOTIATION: 0.80,
        WON: 1.0,
    };

    async getAnalyticsDashboard(filters: {
        startDate?: string; endDate?: string;
        assignedToId?: number; productType?: string;
    }, actor?: ScopeActor | null) {
        const scope = await this.ownerScope?.predicate(actor, 'o');
        const ownerId = scope?.parameters.salesOwnerScopeActorId;
        if (scope && !ownerId) throw new ForbiddenException();
        const requestedOwner = filters.assignedToId;
        const assignedToId = ownerId && requestedOwner && ownerId !== requestedOwner
            ? -1 : ownerId ?? requestedOwner;
        const ownerScopeEnabled = Boolean(scope || await this.ownerScope?.isEnabled());
        const scopedFilter = ownerScopeEnabled ? assignedToId : undefined;
        const canViewFinance = await this.ownerScope?.canViewFinancialAnalytics(actor) ?? true;
        const todayStr = todayVN();
        const startBizDate = filters.startDate ? toBusinessDate(filters.startDate) : `${todayStr.slice(0, 7)}-01`;
        const endBizDate = filters.endDate ? toBusinessDate(filters.endDate) : todayStr;
        const { start } = dayBoundsVN(startBizDate);
        const { end } = dayBoundsVN(endBizDate);

        // Previous period (same duration)
        const durationMs = end.getTime() - start.getTime() + 1;
        const prevStart = new Date(start.getTime() - durationMs);
        const prevEnd = new Date(start.getTime() - 1);

        // === 1. KPI CARDS ===
        const kpiResult: any = await this.calculateKPIs(start, end, prevStart, prevEnd, assignedToId);
        const previousKpi = kpiResult && !Array.isArray(kpiResult) ? kpiResult.previousKpi : undefined;
        const kpi = kpiResult && !Array.isArray(kpiResult) && 'previousKpi' in kpiResult
            ? (({ previousKpi: _prev, ...rest }) => rest)(kpiResult)
            : kpiResult;

        // === 2. FUNNEL DATA (Lead Source) ===
        const funnelData = await this.calculateFunnelData(start, end, assignedToId);

        // === 3. VELOCITY DATA ===
        const velocityData = await this.calculateVelocityData(assignedToId);

        // === 4. SCORECARD DATA ===
        // Bảng điểm giữ cả team với cấp quản lý; người bị giới hạn owner scope chỉ xem của mình.
        const scorecardData = await this.calculateScorecardData(start, end, ownerId ? assignedToId : undefined);

        // === 5. FORECAST DATA ===
        // 12 tháng gần nhất tính 1 lần (2 truy vấn), dùng chung cho dự báo (3 tháng trước) và xu hướng.
        // Một mốc giờ `now` duy nhất cho danh sách tháng, dự báo và xu hướng (tránh lệch khi vượt biên 17:00Z cuối tháng).
        const analyticsNow = new Date();
        const netSalesByMonth = this.getNetSalesRevenueByMonth(this.trailingMonthKeys(analyticsNow), assignedToId);
        netSalesByMonth.catch(() => undefined);
        const forecastData = await this.calculateForecastData(assignedToId, netSalesByMonth, analyticsNow);

        // === 6. TOP PRODUCTS ===
        const topProducts = await this.calculateTopProductsData(start, end, assignedToId, filters.productType);

        // === 7. LOST DEAL ANALYSIS (grouped by lead_source) ===
        const lostReasons = await this.calculateLostReasonData(start, end, assignedToId);

        // === 8. ACCOUNTS RECEIVABLE AGING ===
        const accountsReceivable = canViewFinance
            ? await this.calculateAccountsReceivableData(scopedFilter)
            : undefined;

        // === 9. MONTHLY TREND (12 months) ===
        const monthlyTrend = await this.calculateMonthlyTrendData(assignedToId, netSalesByMonth, analyticsNow);

        // === 10. TOP CUSTOMERS ===
        const topCustomers = await this.calculateTopCustomersData(start, end, assignedToId, ownerId);

        // === 11. HIGH-VALUE LEADS TO WIN ===
        const highValueLeads = await this.calculateHighValueLeadsData(assignedToId);

        // === 12. TOP CATEGORIES ===
        const topCategories = await this.calculateTopCategoriesData(start, end, assignedToId, filters.productType);

        // === 13. REGION STATS (District & Province) ===
        const regionData = await this.calculateRegionData(start, end, assignedToId);

        return { kpi, ...(previousKpi !== undefined ? { previousKpi } : {}), funnelData, velocityData, scorecardData, forecastData, topProducts, lostReasons, ...(canViewFinance ? { accountsReceivable } : {}), monthlyTrend, topCustomers, highValueLeads, topCategories, regionData };
    }

    async getNetSalesRevenue(start: Date, end: Date, assignedToId?: number): Promise<number> {
        const query = this.orderRepo.createQueryBuilder('o').select([]);
        this.addNetSalesRevenue(query, start, end, assignedToId, 'total');
        return Number((await query.getRawOne())?.total ?? 0);
    }

    /**
     * Doanh thu thuần theo tháng giờ VN cho `monthKeys` (YYYY-MM): 1 câu SQL (doanh số +amount UNION ALL trả hàng -amount,
     * SUM theo tháng, cùng một snapshot) thay cho 1 truy vấn/tháng. Cùng quy tắc addNetSalesRevenue: loại báo giá/huỷ/đơn nội bộ,
     * trả hàng RECEIVED/COMPLETED của đơn hợp lệ (kể cả đơn bán ngoài kỳ), lọc người bán.
     */
    async getNetSalesRevenueByMonth(monthKeys: string[], assignedToId?: number): Promise<Map<string, number>> {
        const result = new Map<string, number>(monthKeys.map(key => [key, 0]));
        if (!monthKeys.length) return result;
        const params: Record<string, unknown> = {
            revenueExcludedStatuses: [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED],
            revenueReturnStatuses: ['RECEIVED', 'COMPLETED'],
            [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            ...(assignedToId !== undefined ? { revenueOwnerId: assignedToId } : {}),
        };
        const bucket = (column: string) => {
            const whens = monthKeys.map((key, i) => {
                const bounds = monthBoundsVN(key);
                params[`nsMonthStart${i}`] = bounds.start;
                params[`nsMonthEnd${i}`] = bounds.end;
                return `WHEN ${column} BETWEEN :nsMonthStart${i} AND :nsMonthEnd${i} THEN '${key}'`;
            });
            return `CASE ${whens.join(' ')} END`;
        };
        const orderBucket = bucket('o.order_date');
        const returnBucket = bucket('COALESCE(sr.received_at, sr.completed_at)');
        const allStart = params['nsMonthStart0'];
        const allEnd = params[`nsMonthEnd${monthKeys.length - 1}`];
        const scope = <Q extends SelectQueryBuilder<any>>(query: Q) => {
            query.andWhere('o.status NOT IN (:...revenueExcludedStatuses)')
                .andWhere(excludeInternalProductionSql('o'));
            if (assignedToId !== undefined) query.andWhere('o.assigned_to_id = :revenueOwnerId');
            return query;
        };

        const salesQuery = scope(this.orderRepo.createQueryBuilder('o')
            .select(orderBucket, 'ns_month')
            .addSelect('COALESCE(SUM(o.total_amount), 0)', 'amount')
            .where(`o.order_date BETWEEN :nsAllStart AND :nsAllEnd`))
            .groupBy('ns_month');
        const returnsQuery = scope(this.orderRepo.createQueryBuilder('o')
            .innerJoin('SalesReturn', 'sr', 'sr.sales_order_id = o.id')
            .select(returnBucket, 'ns_month')
            .addSelect('-COALESCE(SUM(sr.total_received_amount), 0)', 'amount')
            .where('sr.status IN (:...revenueReturnStatuses)')
            .andWhere('COALESCE(sr.received_at, sr.completed_at) BETWEEN :nsAllStart AND :nsAllEnd'))
            .groupBy('ns_month');

        // Giữ numeric trong SQL tới khi có doanh thu thuần từng tháng; chỉ đổi sang Number ở cuối.
        const rows = await this.orderRepo.manager.createQueryBuilder()
            .select('u.ns_month', 'ns_month')
            .addSelect('SUM(u.amount)', 'amount')
            .from(`(${salesQuery.getQuery()} UNION ALL ${returnsQuery.getQuery()})`, 'u')
            .groupBy('u.ns_month')
            .setParameters({ ...params, nsAllStart: allStart, nsAllEnd: allEnd })
            .getRawMany();
        for (const row of rows) if (row.ns_month && result.has(row.ns_month)) result.set(row.ns_month, Number(row.amount ?? 0));
        return result;
    }

    private addNetSalesRevenue<T extends ObjectLiteral>(
        query: SelectQueryBuilder<T>,
        start: Date,
        end: Date,
        assignedToId: number | undefined,
        revenueAlias: string,
        byItem = false,
    ) {
        const saleInPeriod = 'o.order_date BETWEEN :netSalesStart AND :netSalesEnd';
        if (byItem) {
            query.leftJoin(subquery => subquery
                .select('oi.order_id', 'order_id')
                .addSelect('COALESCE(SUM(oi.subtotal), 0)', 'items_subtotal')
                .from('SalesOrderItem', 'oi')
                .groupBy('oi.order_id'), 'order_totals', 'order_totals.order_id = o.id');
        }
        // Item rankings allocate post-adjustment order revenue (o.total_amount) proportionally by line subtotal,
        // and subtract line_total (including VAT/discount) for returns to align with order-level net revenue.
        const saleAmount = byItem
            ? 'CASE WHEN COALESCE(order_totals.items_subtotal, 0) > 0 THEN (o.total_amount * i.subtotal) / order_totals.items_subtotal ELSE 0 END'
            : 'o.total_amount';
        const returnKey = byItem ? 'ri.sales_order_item_id' : 'sr.sales_order_id';
        const returnAmount = byItem ? 'ri.line_total' : 'sr.total_received_amount';

        query.leftJoin(subquery => {
            const returns = subquery.select(returnKey, 'source_id')
                .addSelect(`SUM(${returnAmount})`, 'amount')
                .from('SalesReturn', 'sr')
                .where('sr.status IN (:...revenueReturnStatuses)')
                .andWhere('COALESCE(sr.received_at, sr.completed_at) BETWEEN :netSalesStart AND :netSalesEnd')
                .groupBy(returnKey);
            if (byItem) returns.innerJoin('SalesReturnItem', 'ri', 'ri.sales_return_id = sr.id');
            return returns;
        }, 'returned', `returned.source_id = ${byItem ? 'i.id' : 'o.id'}`)
            .addSelect(`COALESCE(SUM(CASE WHEN ${saleInPeriod} THEN ${saleAmount} ELSE 0 END), 0) - COALESCE(SUM(returned.amount), 0)`, revenueAlias)
            .where('o.status NOT IN (:...revenueExcludedStatuses)', {
                revenueExcludedStatuses: [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED],
                revenueReturnStatuses: ['RECEIVED', 'COMPLETED'],
                netSalesStart: start,
                netSalesEnd: end,
            })
            .andWhere(`(${saleInPeriod} OR returned.source_id IS NOT NULL)`)
            .andWhere(excludeInternalProductionSql('o'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            });
        if (assignedToId !== undefined) query.andWhere('o.assigned_to_id = :revenueOwnerId', { revenueOwnerId: assignedToId });
        return saleInPeriod;
    }

    private leadCohort(start: Date, end: Date, assignedToId?: number) {
        const query = this.customerRepo.createQueryBuilder('c')
            .where("(c.type = 'LEAD' OR c.lead_status IS NOT NULL)")
            .andWhere('c.created_at BETWEEN :start AND :end', { start, end });
        if (assignedToId) query.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
        return query;
    }

    private leadConversionQuery(start: Date, end: Date, assignedToId?: number) {
        // Keep leads without matching orders in the denominator. Owner filters the lead only; any order owner counts.
        const match = 'o.customer_id = c.id AND o.order_date BETWEEN :start AND :end'
            + " AND o.status NOT IN ('QUOTATION', 'CANCELLED')";
        return this.leadCohort(start, end, assignedToId)
            .leftJoin(SalesOrder, 'o', match)
            .select('COUNT(DISTINCT c.id)', 'total')
            .addSelect('COUNT(DISTINCT o.customer_id)', 'won');
    }

    private async calculateKPIs(
        start: Date, end: Date, prevStart: Date, prevEnd: Date, assignedToId?: number
    ) {
        const counts = await this.leadConversionQuery(start, end, assignedToId).getRawOne();
        const totalLeads = Number(counts.total);
        const wonLeads = Number(counts.won);
        const conversionRate = totalLeads > 0 ? Math.round((wonLeads / totalLeads) * 100) : null;

        // Khách chốt từ lead cũ: lead tạo trước kỳ có đơn hợp lệ đầu tiên trong kỳ (loại báo giá/huỷ/đơn nội bộ).
        const priorConvertedQuery = this.orderRepo.createQueryBuilder('o')
            .leftJoin(Customer, 'c', 'c.id = o.customer_id')
            .leftJoin(
                SalesOrder,
                'prior_o',
                `prior_o.customer_id = c.id AND prior_o.order_date < :priorOrderStart AND prior_o.status NOT IN ('QUOTATION', 'CANCELLED') AND ${excludeInternalProductionSql('prior_o')}`,
                { priorOrderStart: start, [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME },
            )
            .select('COUNT(DISTINCT c.id)', 'count')
            .where('o.status NOT IN (:...priorExcludedStatuses)', {
                priorExcludedStatuses: [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED],
            })
            .andWhere('o.customer_id IS NOT NULL')
            .andWhere('o.order_date BETWEEN :start AND :end', { start, end })
            .andWhere(excludeInternalProductionSql('o'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            })
            .andWhere("(c.type = 'LEAD' OR c.lead_status IS NOT NULL)")
            .andWhere('c.created_at < :priorLeadStart', { priorLeadStart: start })
            .andWhere('prior_o.id IS NULL');
        if (assignedToId) priorConvertedQuery.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
        const priorConvertedResult = await priorConvertedQuery.getRawOne();
        const convertedFromPriorLeads = Number(priorConvertedResult?.count || 0);

        // Pipeline Value (open leads)
        const pipelineQuery = this.customerRepo.createQueryBuilder('c')
            .select('COALESCE(SUM(c.potential_value), 0)', 'total')
            .where('c.type = :type', { type: 'LEAD' })
            .andWhere('c.created_at BETWEEN :start AND :end', { start, end })
            .andWhere('(c.lead_status IS NULL OR c.lead_status NOT IN (:...closed))', { closed: ['WON', 'LOST'] });
        if (assignedToId) pipelineQuery.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
        const pipelineResult = await pipelineQuery.getRawOne();
        const pipelineValue = Number(pipelineResult?.total || 0);

        // Expected Revenue (All quotes in timeframe)
        const expectedResult = await this.orderRepo.createQueryBuilder('o')
            .select('COALESCE(SUM(o.total_amount), 0)', 'total')
            .where('o.status = :status', { status: 'QUOTATION' })
            .andWhere('o.order_date BETWEEN :start AND :end', { start, end })
            .andWhere(excludeInternalProductionSql('o'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            });
        if (assignedToId) expectedResult.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
        const expectedRevenue = Number((await expectedResult.getRawOne())?.total || 0);

        const actualRevenue = await this.getNetSalesRevenue(start, end, assignedToId);

        // Paid Revenue (Sum of all completed SO receipts + credit offsets/reversals)
        const paidRevenue = await this.sumOrderPaidRevenueInRange(start, end, assignedToId);

        // Previous period for trends
        const prevCounts = await this.leadConversionQuery(prevStart, prevEnd, assignedToId).getRawOne();
        const prevLeads = Number(prevCounts?.total || 0);
        const prevWon = Number(prevCounts?.won || 0);
        const prevConversionRate = prevLeads > 0 ? Math.round((prevWon / prevLeads) * 100) : null;
        
        const prevPipelineQuery = this.customerRepo.createQueryBuilder('c')
            .select('COALESCE(SUM(c.potential_value), 0)', 'total')
            .where('c.type = :type', { type: 'LEAD' })
            .andWhere('c.created_at BETWEEN :start AND :end', { start: prevStart, end: prevEnd })
            .andWhere('(c.lead_status IS NULL OR c.lead_status NOT IN (:...closed))', { closed: ['WON', 'LOST'] });
        if (assignedToId) prevPipelineQuery.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
        const prevPipelineValue = Number((await prevPipelineQuery.getRawOne())?.total || 0);

        const prevActual = await this.getNetSalesRevenue(prevStart, prevEnd, assignedToId);

        const prevExpectedQuery = this.orderRepo.createQueryBuilder('o')
            .select('COALESCE(SUM(o.total_amount), 0)', 'total')
            .where('o.status = :status', { status: 'QUOTATION' })
            .andWhere('o.order_date BETWEEN :start AND :end', { start: prevStart, end: prevEnd })
            .andWhere(excludeInternalProductionSql('o'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            });
        if (assignedToId) prevExpectedQuery.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
        const prevExpected = Number((await prevExpectedQuery.getRawOne())?.total || 0);

        const prevPaid = await this.sumOrderPaidRevenueInRange(prevStart, prevEnd, assignedToId);

        const trendPercent = (current: number, prev: number) =>
            prev > 0 ? Math.round(((current - prev) / prev) * 100) : (current > 0 ? 100 : 0);

        // 4. Funnel Stages (cumulative from all leads in period, keeping converted customers)
        // Một câu SQL: COUNT(*) FILTER thay cho 4 COUNT riêng (cùng cohort, cùng phạm vi người bán).
        const stageRow = await this.leadCohort(start, end, assignedToId)
            .select([])
            .addSelect("COUNT(*) FILTER (WHERE c.lead_status IN ('CONTACTED', 'QUALIFIED', 'SAMPLE_APPROVED', 'NEGOTIATION', 'WON'))", 'contacted')
            .addSelect("COUNT(*) FILTER (WHERE c.lead_status IN ('QUALIFIED', 'SAMPLE_APPROVED', 'NEGOTIATION', 'WON'))", 'qualified')
            .addSelect("COUNT(*) FILTER (WHERE c.lead_status IN ('SAMPLE_APPROVED', 'NEGOTIATION', 'WON'))", 'sample_approved')
            .addSelect("COUNT(*) FILTER (WHERE c.lead_status IN ('NEGOTIATION', 'WON'))", 'negotiation')
            .getRawOne();

        const funnelStages = {
            new: totalLeads,
            contacted: Number(stageRow?.contacted ?? 0),
            qualified: Number(stageRow?.qualified ?? 0),
            sample_approved: Number(stageRow?.sample_approved ?? 0),
            negotiation: Number(stageRow?.negotiation ?? 0),
            won: wonLeads,
        };

        return {
            totalLeads,
            conversionRate,
            convertedFromPriorLeads,
            pipelineValue,
            expectedRevenue,
            actualRevenue,
            paidRevenue,
            funnelStages,
            trends: {
                leadsTrend: trendPercent(totalLeads, prevLeads),
                expectedTrend: trendPercent(expectedRevenue, prevExpected),
                actualTrend: trendPercent(actualRevenue, prevActual),
                paidTrend: trendPercent(paidRevenue, prevPaid),
                pipelineTrend: trendPercent(pipelineValue, prevPipelineValue),
            },
            previousKpi: {
                totalLeads: prevLeads,
                conversionRate: prevConversionRate,
                pipelineValue: prevPipelineValue,
                expectedRevenue: prevExpected,
                actualRevenue: prevActual,
                paidRevenue: prevPaid,
            },
        };
    }

    private async sumOrderPaidRevenueInRange(start: Date, end: Date, assignedToId?: number): Promise<number> {
        const monthlyCents = await this.loadPaidRevenueCentsByMonth(start, end, assignedToId);
        return [...monthlyCents.values()].reduce((sum, cents) => sum + cents, 0) / 100;
    }

    // Period cash flow can be negative even when the order's lifetime paid balance is positive.
    private async loadPaidRevenueCentsByMonth(start: Date, end: Date, assignedToId?: number) {
        const dateRange = { start: toBusinessDate(start), end: toBusinessDate(end) };
        const orders = await this.orderRepo.find({
            where: assignedToId ? { assigned_to_id: assignedToId } : {},
            select: ['order_code', 'status', 'customer_id', 'customer_name'],
        });
        const codes = [...new Set(orders
            .filter(o => o.order_code && o.status !== SalesOrderStatus.QUOTATION && o.status !== SalesOrderStatus.CANCELLED && !isInternalProductionOrder(o))
            .map(o => o.order_code))];
        const monthlyCents = new Map<string, number>();
        for (let offset = 0; offset < codes.length; offset += 1000) {
            const batch = codes.slice(offset, offset + 1000);
            const batchCodes = new Set(batch);
            const payments = await findOrderPayments(this.transRepo, batch, true, dateRange);
            for (const payment of payments) {
                // A split voucher can match multiple batches. Count only this batch's allocations.
                let cents = 0;
                for (const code of receiptCodes(payment)) {
                    if (batchCodes.has(code)) cents += orderPaymentCents(payment, code);
                }
                const month = payment.date.slice(0, 7);
                monthlyCents.set(month, (monthlyCents.get(month) ?? 0) + cents);
            }
        }
        return monthlyCents;
    }

    private normalizeLeadSource(source?: string | null): string {
        const trimmed = typeof source === 'string' ? source.trim() : '';
        return (KNOWN_LEAD_SOURCES as readonly string[]).includes(trimmed) ? trimmed : UNKNOWN_LEAD_SOURCE;
    }

    private async calculateFunnelData(start: Date, end: Date, assignedToId?: number) {
        const sources = [...KNOWN_LEAD_SOURCES, UNKNOWN_LEAD_SOURCE];
        const result = [];

        // 1. Fetch leads info grouped by source
        const leadsQuery = this.leadConversionQuery(start, end, assignedToId)
            .addSelect('c.lead_source', 'source')
            .addSelect("COUNT(DISTINCT CASE WHEN c.lead_status IN ('QUALIFIED', 'NEGOTIATION', 'WON', 'SAMPLE_APPROVED') THEN c.id END)", 'qualified');

        const leadsResult = await leadsQuery.groupBy('c.lead_source').getRawMany();
        const leadAgg = new Map<string, { total: number; qualified: number; won: number }>();
        for (const r of leadsResult) {
            const key = this.normalizeLeadSource(r.source);
            const cur = leadAgg.get(key) || { total: 0, qualified: 0, won: 0 };
            cur.total += Number(r.total || 0);
            cur.qualified += Number(r.qualified || 0);
            cur.won += Number(r.won || 0);
            leadAgg.set(key, cur);
        }

        // 2. Fetch avg order value grouped by source
        const avgQuery = this.orderRepo.createQueryBuilder('o')
            .select('c.lead_source', 'source')
            .addSelect('COALESCE(AVG(o.total_amount), 0)', 'avg')
            .addSelect('COALESCE(SUM(o.total_amount), 0)', 'sum')
            .addSelect('COUNT(o.id)', 'cnt')
            .innerJoin('o.customer', 'c')
            .where('o.status NOT IN (:...ex)', { ex: ['CANCELLED', 'QUOTATION'] })
            .andWhere('o.order_date BETWEEN :start AND :end', { start, end });
        if (assignedToId) avgQuery.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
        
        const avgResult = await avgQuery.groupBy('c.lead_source').getRawMany();
        const avgAgg = new Map<string, { sum: number; cnt: number; fallbackAvg: number }>();
        for (const r of avgResult) {
            const key = this.normalizeLeadSource(r.source);
            const cur = avgAgg.get(key) || { sum: 0, cnt: 0, fallbackAvg: 0 };
            const cnt = Number(r.cnt || 0);
            if (cnt > 0 && r.sum != null) {
                cur.sum += Number(r.sum);
                cur.cnt += cnt;
            } else if (r.avg != null) {
                cur.fallbackAvg = Number(r.avg);
            }
            avgAgg.set(key, cur);
        }

        for (const source of sources) {
            const lData = leadAgg.get(source);
            const leads = lData?.total ?? 0;
            if (leads === 0) continue;
            
            const qualified = lData?.qualified ?? 0;
            const won = lData?.won ?? 0;
            const orderAgg = avgAgg.get(source);
            const rawAvg = orderAgg ? (orderAgg.cnt > 0 ? orderAgg.sum / orderAgg.cnt : orderAgg.fallbackAvg) : 0;
            const avgOrderValue = Math.round(rawAvg);

            result.push({
                source,
                sourceLabel: this.getSourceLabel(source),
                leads,
                qualified,
                unqualified: leads - qualified,
                won,
                winRate: Math.round((won / leads) * 100),
                avgOrderValue,
            });
        }

        return result;
    }

    private getSourceLabel(source?: string | null): string {
        if (!source || !String(source).trim() || source === UNKNOWN_LEAD_SOURCE) {
            return UNKNOWN_LEAD_SOURCE_LABEL;
        }
        const labels: Record<string, string> = {
            OUTBOUND: 'Đi thị trường',
            REFERRAL: 'Khách cũ giới thiệu',
            FACEBOOK: 'Facebook/Ads',
            WEBSITE: 'Website',
            RETURNING_CUSTOMER: 'Khách hàng cũ',
            OTHER: 'Khác',
        };
        return labels[source] || source;
    }

    private async calculateVelocityData(assignedToId?: number) {
        const query = this.customerRepo.createQueryBuilder('c')
            .leftJoinAndSelect('c.assigned_to', 'u')
            .where('c.type = :type', { type: 'LEAD' })
            .andWhere('c.lead_status IN (:...statuses)', { statuses: ['QUALIFIED', 'SAMPLE_APPROVED', 'CONTACTED', 'NEGOTIATION'] });
        if (assignedToId) query.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });

        const leads = await query.getMany();
        const now = new Date();

        return leads.map(lead => {
            // Calculate days since last action from history
            const history = lead.history || [];
            const lastAction = history.length > 0 ? history[history.length - 1] : null;
            const lastActionDate = lastAction?.date ? new Date(lastAction.date) : lead.updated_at;
            const daysSinceLastAction = Math.floor((now.getTime() - lastActionDate.getTime()) / (1000 * 60 * 60 * 24));

            // Alert level
            let alertLevel = 'green';
            if (lead.lead_status === 'QUALIFIED' && daysSinceLastAction > 3) alertLevel = 'red';
            else if (lead.lead_status === 'SAMPLE_APPROVED' && daysSinceLastAction > 5) alertLevel = 'orange';
            else if (daysSinceLastAction > 7) alertLevel = 'orange';

            return {
                customerId: lead.id,
                customerName: lead.name,
                phone: lead.phone,
                status: lead.lead_status,
                leadSource: lead.lead_source,
                potentialValue: Number(lead.potential_value),
                daysSinceLastAction,
                lastActionDate: lastActionDate.toISOString(),
                assignedTo: lead.assigned_to?.full_name || lead.assigned_to?.username || 'Chưa phân công',
                assignedToId: lead.assigned_to_id,
                alertLevel,
            };
        }).sort((a, b) => b.daysSinceLastAction - a.daysSinceLastAction);
    }

    private async calculateScorecardData(start: Date, end: Date, assignedToId?: number) {
        // Get all sales users
        const users = await this.userRepo.find(assignedToId ? { where: { id: assignedToId } } : undefined);
        const salesUsers = [];

        // Pre-fetch all targets covering the filtered months (any month overlapping [start, end] counts in full)
        const startYm = toBusinessDate(start).slice(0, 7);
        const endYm = toBusinessDate(end).slice(0, 7);
        const periodMonths: Array<{ year: number; month: number }> = [];
        if (startYm <= endYm) {
            let [curYear, curMonth] = startYm.split('-').map(Number);
            const [endYear, endMonth] = endYm.split('-').map(Number);
            while (curYear < endYear || (curYear === endYear && curMonth <= endMonth)) {
                periodMonths.push({ year: curYear, month: curMonth });
                curMonth += 1;
                if (curMonth > 12) {
                    curMonth = 1;
                    curYear += 1;
                }
            }
        }
        const years = [...new Set(periodMonths.map(p => p.year))];
        const targets = years.length > 0
            ? await this.targetRepo.find({
                where: {
                    year: years.length === 1 ? years[0] : In(years),
                    ...(assignedToId ? { user_id: assignedToId } : {}),
                },
                order: { id: 'ASC' },
            })
            : [];
        const dedupedTargets = new Map<string, SalesTarget>();
        for (const t of targets) {
            const rowYear = t.year ?? periodMonths[0]?.year;
            const rowMonth = t.month ?? periodMonths[0]?.month;
            if (rowYear != null && rowMonth != null) {
                dedupedTargets.set(`${t.user_id}:${rowYear}:${rowMonth}`, t);
            }
        }
        const monthsByYear = new Map<number, number[]>();
        for (const { year, month } of periodMonths) {
            const list = monthsByYear.get(year) || [];
            list.push(month);
            monthsByYear.set(year, list);
        }
        const userHasMonthlyTargetInYear = new Set<string>();
        for (const key of dedupedTargets.keys()) {
            const [uidStr, yearStr, monthStr] = key.split(':');
            const m = Number(monthStr);
            if (m >= 1 && m <= 12) {
                userHasMonthlyTargetInYear.add(`${uidStr}:${yearStr}`);
            }
        }
        const targetMap = new Map<number, { target_revenue: number; target_leads: number; target_activities: number }>();
        const addTarget = (userId: number, row: SalesTarget) => {
            const cur = targetMap.get(userId) || { target_revenue: 0, target_leads: 0, target_activities: 0 };
            cur.target_revenue += Number(row.target_revenue || 0);
            cur.target_leads += Number(row.target_leads || 0);
            cur.target_activities += Number(row.target_activities || 0);
            targetMap.set(userId, cur);
        };
        const targetUserIds = new Set([...dedupedTargets.values()].map(t => t.user_id));
        for (const uid of targetUserIds) {
            for (const [year, monthsInYear] of monthsByYear.entries()) {
                if (userHasMonthlyTargetInYear.has(`${uid}:${year}`)) {
                    // Nếu đã có chỉ tiêu tháng (1..12) trong năm thì cộng các tháng trong kỳ, không cộng trùng month=0.
                    for (const month of monthsInYear) {
                        const row = dedupedTargets.get(`${uid}:${year}:${month}`);
                        if (row) addTarget(uid, row);
                    }
                } else if (monthsInYear.length === 12) {
                    // Chỉ dùng chỉ tiêu cả năm (month=0) khi chưa có chỉ tiêu tháng và kỳ lọc phủ đủ 12 tháng.
                    const annualRow = dedupedTargets.get(`${uid}:${year}:0`);
                    if (annualRow) addTarget(uid, annualRow);
                }
            }
        }

        // Aggregate actual revenue by user
        const revResultQuery = this.orderRepo.createQueryBuilder('o').select('o.assigned_to_id', 'uid');
        this.addNetSalesRevenue(revResultQuery, start, end, assignedToId, 'total');
        const revResult = await revResultQuery.andWhere('o.assigned_to_id IS NOT NULL')
            .groupBy('o.assigned_to_id').getRawMany();
        const revMap = new Map(revResult.map(r => [r.uid, Number(r.total)]));

        // Aggregate new leads by user (include leads converted to customer within period)
        const newLeadsResultQuery = this.leadCohort(start, end, assignedToId)
            .select('c.assigned_to_id', 'uid')
            .addSelect('COUNT(*)', 'count')
            .andWhere('c.assigned_to_id IS NOT NULL')
            .groupBy('c.assigned_to_id');
        const newLeadsResult = await newLeadsResultQuery.getRawMany();
        const newLeadsMap = new Map(newLeadsResult.map(r => [r.uid, Number(r.count)]));

        // Aggregate average days to close by user
        const closedOrdersQuery = this.orderRepo.createQueryBuilder('o')
            .where('o.status = :s', { s: 'COMPLETED' })
            .andWhere('o.order_date BETWEEN :start AND :end', { start, end })
            .andWhere('o.assigned_to_id IS NOT NULL')
            .andWhere(excludeInternalProductionSql('o'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            });
        if (assignedToId) closedOrdersQuery.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
        const closedOrders = await closedOrdersQuery.getMany();
        let deliveredAtMap = new Map<number, Date | string>();
        if (closedOrders.length > 0 && typeof this.deliveryRepo?.createQueryBuilder === 'function') {
            const deliveryRows = await this.deliveryRepo.createQueryBuilder('d')
                .select('d.order_id', 'orderId')
                .addSelect('MAX(COALESCE(d.delivery_date, d.created_at))', 'deliveredAt')
                .where('d.order_id IN (:...orderIds)', { orderIds: closedOrders.map(o => o.id) })
                .andWhere('d.status IN (:...exportedStatuses)', { exportedStatuses: [...EXPORTED_DELIVERY_STATUSES] })
                .groupBy('d.order_id')
                .getRawMany();
            deliveredAtMap = new Map(
                deliveryRows
                    .filter(r => r.deliveredAt != null)
                    .map(r => [Number(r.orderId), r.deliveredAt]),
            );
        }
        const closedDaysMap = new Map<number, { totalDays: number, count: number }>();
        for (const o of closedOrders) {
            if (!o.assigned_to_id) continue;
            const deliveredAt = deliveredAtMap.get(o.id);
            let days: number;
            if (deliveredAt != null) {
                const startBiz = Date.parse(toBusinessDate(o.order_date));
                const endBiz = Date.parse(toBusinessDate(deliveredAt));
                days = Math.max(0, Math.round((endBiz - startBiz) / 86_400_000));
            } else {
                const created = new Date(o.order_date).getTime();
                const updated = new Date(o.updated_at).getTime();
                days = Math.max(0, Math.floor((updated - created) / (1000 * 60 * 60 * 24)));
            }
            const stat = closedDaysMap.get(o.assigned_to_id) || { totalDays: 0, count: 0 };
            stat.totalDays += days;
            stat.count += 1;
            closedDaysMap.set(o.assigned_to_id, stat);
        }

        // Aggregate activities by user
        // GOLIVE-FIX19: chỉ lấy lead đã gán người phụ trách và chỉ 3 cột dùng tới (bỏ giải mã cột PII).
        const allLeads = await this.customerRepo.find({
            where: { type: 'LEAD' as any, assigned_to_id: assignedToId ? assignedToId : Not(IsNull()) },
            select: ['id', 'assigned_to_id', 'history'],
        });
        const activitiesMap = new Map<number, number>();
        for (const lead of allLeads) {
            if (!lead.assigned_to_id) continue;
            const h = lead.history || [];
            const count = h.filter((entry: any) => {
                const entryDate = new Date(entry.date);
                return entryDate >= start && entryDate <= end;
            }).length;
            if (count > 0) {
                activitiesMap.set(lead.assigned_to_id, (activitiesMap.get(lead.assigned_to_id) || 0) + count);
            }
        }

        for (const user of users) {
            const actualRevenue = revMap.get(user.id) || 0;
            const newLeads = newLeadsMap.get(user.id) || 0;
            const activities = activitiesMap.get(user.id) || 0;
            
            // Only include user if they have any activity, revenue, leads, or a target
            const target = targetMap.get(user.id);
            if (actualRevenue === 0 && newLeads === 0 && activities === 0 && !target) continue;

            let avgDaysToClose = 0;
            const closedStats = closedDaysMap.get(user.id);
            if (closedStats && closedStats.count > 0) {
                avgDaysToClose = Math.round(closedStats.totalDays / closedStats.count);
            }

            salesUsers.push({
                userId: user.id,
                userName: (user as any).full_name || (user as any).username,
                hasTarget: Boolean(target),
                targetRevenue: Number(target?.target_revenue || 0),
                targetLeads: target?.target_leads || 0,
                targetActivities: target?.target_activities || 0,
                actualRevenue,
                newLeads,
                avgDaysToClose,
                activities,
            });
        }

        return salesUsers;
    }

    private trailingMonthKeys(now: Date = new Date()): string[] {
        const currentMonth = new Date(todayVN(now).slice(0, 7) + '-01T00:00:00Z');
        return Array.from({ length: 12 }, (_, idx) => {
            const month = new Date(currentMonth);
            month.setUTCMonth(month.getUTCMonth() - (11 - idx));
            return month.toISOString().slice(0, 7);
        });
    }

    private async calculateForecastData(assignedToId?: number, netSalesByMonth?: Promise<Map<string, number>>, now: Date = new Date()) {
        const months = [];
        const currentMonth = new Date(todayVN(now).slice(0, 7) + '-01T00:00:00Z');

        const netByMonth = await (netSalesByMonth ?? this.getNetSalesRevenueByMonth(this.trailingMonthKeys(now), assignedToId));

        // Past 3 months actual
        for (let i = 3; i >= 1; i--) {
            const month = new Date(currentMonth);
            month.setUTCMonth(month.getUTCMonth() - i);
            const monthKey = month.toISOString().slice(0, 7);
            const actualRevenue = netByMonth.get(monthKey) ?? 0;

            months.push({
                month: monthKey,
                label: `T${month.getUTCMonth() + 1}`,
                actualRevenue,
                forecastRevenue: actualRevenue,
            });
        }

        // Current month (partial actual + forecast)
        const currentMonthKey = currentMonth.toISOString().slice(0, 7);
        const { start: currentMonthStart } = monthBoundsVN(currentMonthKey);
        const actualRevenue = await this.getNetSalesRevenue(currentMonthStart, now, assignedToId);

        // Forecast from open deals
        // GOLIVE-FIX19: loại lead WON/LOST trong SQL (giữ lead_status NULL như cũ), chỉ lấy cột cần tính.
        const openLeadScope = { type: 'LEAD' as any, ...(assignedToId ? { assigned_to_id: assignedToId } : {}) };
        const openLeads = await this.customerRepo.find({
            where: [
                { ...openLeadScope, lead_status: Not(In(['WON', 'LOST'])) },
                { ...openLeadScope, lead_status: IsNull() },
            ],
            select: ['id', 'lead_status', 'potential_value'],
        });
        const currentForecast = openLeads.reduce((sum, lead) => {
            if (lead.lead_status === 'WON' || lead.lead_status === 'LOST') return sum;
            const weight = this.FORECAST_WEIGHTS[lead.lead_status] || 0.05;
            return sum + Number(lead.potential_value || 0) * weight;
        }, 0);

        months.push({
            month: currentMonthKey,
            label: `T${currentMonth.getUTCMonth() + 1} (hiện tại)`,
            actualRevenue,
            forecastRevenue: actualRevenue + Math.round(currentForecast * FORECAST_PIPELINE_ALLOCATION.currentMonth),
        });

        // Next 2 months forecast
        for (let i = 1; i <= 2; i++) {
            const futureMonth = new Date(currentMonth);
            futureMonth.setUTCMonth(futureMonth.getUTCMonth() + i);
            // Phân bổ 1 lần: tháng hiện tại 50%, T+1 30%, T+2 20% (tổng 100%).
            const share = i === 1
                ? FORECAST_PIPELINE_ALLOCATION.nextMonth
                : FORECAST_PIPELINE_ALLOCATION.monthAfterNext;
            const monthForecast = currentForecast * share;

            months.push({
                month: futureMonth.toISOString().slice(0, 7),
                label: `T${futureMonth.getUTCMonth() + 1} (dự báo)`,
                actualRevenue: 0,
                forecastRevenue: Math.round(monthForecast),
            });
        }

        return months;
    }

    // ===================== NEW ANALYTICS: TOP PRODUCTS =====================
    private async calculateTopProductsData(start: Date, end: Date, assignedToId?: number, productType?: string) {
        try {
            const query = this.itemRepo.createQueryBuilder('i')
                .select('i.sku', 'sku')
                .addSelect('p.name', 'productName')
                .addSelect(TOP_PRODUCT_CATEGORY_EXPR, 'category')
                .innerJoin('i.order', 'o')
                .leftJoin('i.product', 'p')
                .leftJoin('p.category_link', 'cat');
            const salesInPeriod = this.addNetSalesRevenue(query, start, end, assignedToId, 'totalRevenue', true);
            const normalizedProductType = productType?.trim();
            if (normalizedProductType) {
                query.andWhere('p.product_type = :productType', { productType: normalizedProductType });
            }
            query.addSelect(`SUM(CASE WHEN ${salesInPeriod} THEN i.quantity ELSE 0 END)`, 'totalQuantity')
                .addSelect(`COUNT(DISTINCT CASE WHEN ${salesInPeriod} THEN i.order_id END)`, 'orderCount');
            query.groupBy('i.sku')
                .addGroupBy('p.name')
                .addGroupBy(TOP_PRODUCT_CATEGORY_EXPR)
                .orderBy('"totalRevenue"', 'DESC')
                .limit(10);
            const results = await query.getRawMany();
            return results.map(r => ({
                sku: r.sku,
                productName: r.productName || r.sku || 'Sản phẩm không xác định',
                // Sản phẩm chưa có danh mục: để trống (giao diện ẩn dòng phụ) thay vì chữ 'N/A'.
                category: r.category || '',
                totalQuantity: Number(r.totalQuantity || 0),
                totalRevenue: Math.round(Number(r.totalRevenue || 0) * 100) / 100,
                orderCount: Number(r.orderCount || 0),
            }));
        } catch (e) {
            console.error('Error calculating top products:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: TOP CATEGORIES =====================
    private async calculateTopCategoriesData(start: Date, end: Date, assignedToId?: number, productType?: string) {
        try {
            const query = this.itemRepo.createQueryBuilder('i')
                .select('cat.id', 'categoryId')
                .addSelect(TOP_CATEGORY_EXPR, 'category')
                .innerJoin('i.order', 'o')
                .leftJoin('i.product', 'p')
                .leftJoin('p.category_link', 'cat');
            const salesInPeriod = this.addNetSalesRevenue(query, start, end, assignedToId, 'totalRevenue', true);
            const normalizedProductType = productType?.trim();
            if (normalizedProductType) {
                query.andWhere('p.product_type = :productType', { productType: normalizedProductType });
            }
            query.addSelect(`SUM(CASE WHEN ${salesInPeriod} THEN i.quantity ELSE 0 END)`, 'totalQuantity')
                .addSelect(`COUNT(DISTINCT CASE WHEN ${salesInPeriod} THEN i.order_id END)`, 'orderCount');

            query.groupBy('cat.id')
                .addGroupBy(TOP_CATEGORY_EXPR)
                .orderBy('"totalRevenue"', 'DESC');
            const results = await query.getRawMany();
            const mapped = results.map(r => ({
                categoryId: r.categoryId != null ? Number(r.categoryId) : null,
                category: r.category || 'Chưa phân loại',
                totalQuantity: Number(r.totalQuantity || 0),
                totalRevenue: Math.round(Number(r.totalRevenue || 0) * 100) / 100,
                orderCount: Number(r.orderCount || 0),
            }));
            if (mapped.length <= 10) return mapped;

            const top10 = mapped.slice(0, 10);
            const tail = mapped.slice(10);
            const categoryKeyExpr = `CASE WHEN cat.id IS NOT NULL THEN CONCAT('id:', CAST(cat.id AS text)) ELSE CONCAT('legacy:', ${TOP_CATEGORY_EXPR}) END`;
            const topCategoryKeys = top10.map(r => (r.categoryId != null ? `id:${r.categoryId}` : `legacy:${r.category}`));
            // select([]) bỏ cột mặc định của alias i: truy vấn chỉ có hàm tổng hợp, không GROUP BY.
            const tailOrderQuery = this.itemRepo.createQueryBuilder('i')
                .select([])
                .innerJoin('i.order', 'o')
                .leftJoin('i.product', 'p')
                .leftJoin('p.category_link', 'cat');
            const tailSalesInPeriod = this.addNetSalesRevenue(tailOrderQuery, start, end, assignedToId, 'totalRevenue', true);
            if (normalizedProductType) {
                tailOrderQuery.andWhere('p.product_type = :productType', { productType: normalizedProductType });
            }
            tailOrderQuery
                .andWhere(`${categoryKeyExpr} NOT IN (:...topCategoryKeys)`, { topCategoryKeys })
                .addSelect(`COUNT(DISTINCT CASE WHEN ${tailSalesInPeriod} THEN i.order_id END)`, 'orderCount');
            const tailOrderRow = await tailOrderQuery.getRawOne();

            return [
                ...top10,
                {
                    categoryId: null,
                    category: 'Khác',
                    isOther: true,
                    totalQuantity: tail.reduce((s, r) => s + r.totalQuantity, 0),
                    totalRevenue: Math.round(tail.reduce((s, r) => s + r.totalRevenue, 0) * 100) / 100,
                    orderCount: Number(tailOrderRow?.orderCount || 0),
                },
            ];
        } catch (e) {
            console.error('Error calculating top categories:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: REGION STATS =====================
    private async calculateRegionData(start: Date, end: Date, assignedToId?: number) {
        try {
            const provinceExpr = "COALESCE(NULLIF(TRIM(c.province), ''), 'Chưa cập nhật')";
            const districtExpr = "COALESCE(NULLIF(TRIM(c.district), ''), 'Chưa cập nhật')";
            const query = this.orderRepo.createQueryBuilder('o')
                .select(provinceExpr, 'province')
                .addSelect(districtExpr, 'district')
                // LEFT JOIN: đơn bán lẻ không gắn khách vẫn vào "Chưa cập nhật" để tổng khớp KPI doanh số.
                .leftJoin('o.customer', 'c');
            const salesInPeriod = this.addNetSalesRevenue(query, start, end, assignedToId, 'totalRevenue');
            query.addSelect(`COUNT(DISTINCT CASE WHEN ${salesInPeriod} THEN c.id END)`, 'customerCount')
                .addSelect(`COUNT(CASE WHEN ${salesInPeriod} THEN o.id END)`, 'orderCount');

            query.groupBy(provinceExpr)
                .addGroupBy(districtExpr)
                .orderBy('"totalRevenue"', 'DESC');

            const results = await query.getRawMany();
            return results.map(r => ({
                province: r.province,
                district: r.district,
                totalRevenue: Number(r.totalRevenue || 0),
                customerCount: Number(r.customerCount || 0),
                orderCount: Number(r.orderCount || 0),
            }));
        } catch (e) {
            console.error('Error calculating region stats:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: LOST DEAL ANALYSIS =====================
    private async calculateLostReasonData(start: Date, end: Date, assignedToId?: number) {
        try {
            const sources = [...KNOWN_LEAD_SOURCES, UNKNOWN_LEAD_SOURCE];
            
            const statsQuery = this.customerRepo.createQueryBuilder('c')
                .select('c.lead_source', 'source')
                .addSelect(`SUM(CASE WHEN c.lead_status = 'LOST' THEN 1 ELSE 0 END)`, 'lostCount')
                .addSelect(`SUM(CASE WHEN c.lead_status = 'LOST' THEN COALESCE(c.potential_value, 0) ELSE 0 END)`, 'lostValue')
                .addSelect('COUNT(*)', 'totalCount')
                .where('c.type = :type', { type: 'LEAD' })
                .andWhere('c.updated_at BETWEEN :start AND :end', { start, end })
                .groupBy('c.lead_source');
            if (assignedToId) statsQuery.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
            const stats = await statsQuery.getRawMany();
            const statsAgg = new Map<string, { lostCount: number; lostValue: number; totalCount: number }>();
            for (const s of stats) {
                const key = this.normalizeLeadSource(s.source);
                const cur = statsAgg.get(key) || { lostCount: 0, lostValue: 0, totalCount: 0 };
                cur.lostCount += Number(s.lostCount || 0);
                cur.lostValue += Number(s.lostValue || 0);
                cur.totalCount += Number(s.totalCount || 0);
                statsAgg.set(key, cur);
            }

            const result = [];
            for (const source of sources) {
                const stat = statsAgg.get(source);
                if (!stat) continue;

                const lostCount = stat.lostCount;
                const lostValue = stat.lostValue;
                const totalCount = stat.totalCount;

                if (lostCount > 0) {
                    result.push({
                        source,
                        sourceLabel: this.getSourceLabel(source),
                        lostCount,
                        lostValue,
                        totalLeads: totalCount,
                        lostRate: totalCount > 0 ? Math.round((lostCount / totalCount) * 100) : 0,
                    });
                }
            }
            return result.sort((a, b) => b.lostValue - a.lostValue);
        } catch (e) {
            console.error('Error calculating lost reasons:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: ACCOUNTS RECEIVABLE AGING =====================
    private async calculateAccountsReceivableData(assignedToId?: number) {
        try {
            const ordersQuery = this.orderRepo.createQueryBuilder('o')
                .leftJoinAndSelect('o.customer', 'c')
                .where('o.status NOT IN (:...statuses)', { statuses: ['QUOTATION', 'CANCELLED'] })
                .andWhere(excludeInternalProductionSql('o'), {
                    [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
                })
                .orderBy('o.order_date', 'ASC');
            if (assignedToId) ordersQuery.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
            const orders = await ordersQuery.getMany();

            const balances = await loadOrderReceivables(
                orders,
                this.transRepo,
                resolveOrderReturnSummaryLoader(this.salesReturnService),
            );
            const now = new Date();
            const arData: any[] = [];

            for (const order of orders) {
                const { paidAmount, netAmount, remaining } = balances.get(order)!;
                if (remaining <= 0) continue;

                const orderDate = new Date(order.order_date);
                const daysPast = Math.floor((now.getTime() - orderDate.getTime()) / (1000 * 60 * 60 * 24));

                const agingBucket = agingBucketForDays(daysPast);

                arData.push({
                    orderCode: order.order_code,
                    customerName: order.customer?.name || 'Khách lẻ',
                    totalAmount: Number(order.total_amount),
                    paidAmount: paidAmount,
                    remainingAmount: remaining,
                    daysPast,
                    agingBucket,
                    orderDate: orderDate.toISOString(),
                    paymentStatus: paymentStatus(paidAmount, netAmount),
                });
            }

            // Công nợ đầu kỳ chuyển đổi: tuổi nợ tính từ ngày chuyển đổi
            const openingCustomerIds = assignedToId == null ? undefined : (await this.customerRepo.find({
                where: { assigned_to_id: assignedToId },
                select: ['id'],
            })).map(customer => customer.id);
            const openingOutstanding = await loadCustomerOpeningOutstanding(this.orderRepo?.manager, openingCustomerIds);
            const today = Date.parse(todayVN(now));
            for (const ob of openingOutstanding.values()) {
                if (!(ob.remaining_amount > 0)) continue;
                const asOf = new Date(ob.as_of_date);
                const daysPast = Math.max(0, (today - asOf.getTime()) / 86_400_000);
                arData.push({
                    orderCode: ob.code,
                    customerName: ob.customer_name || 'Khách hàng',
                    totalAmount: ob.amount,
                    paidAmount: ob.paid_amount,
                    remainingAmount: ob.remaining_amount,
                    daysPast,
                    agingBucket: agingBucketForDays(daysPast),
                    orderDate: asOf.toISOString(),
                    paymentStatus: ob.paid_amount > 0 ? 'PARTIAL_PAID' : 'UNPAID',
                    isOpeningBalance: true,
                });
            }
            arData.sort((a, b) => String(a.orderDate).localeCompare(String(b.orderDate)));

            // Summary by bucket
            const summary = {
                '0-30': { count: 0, total: 0 },
                '31-60': { count: 0, total: 0 },
                '61-90': { count: 0, total: 0 },
                '>90': { count: 0, total: 0 },
            };
            arData.forEach(ar => {
                const bucket = summary[ar.agingBucket as keyof typeof summary];
                if (bucket) { bucket.count++; bucket.total += ar.remainingAmount; }
            });

            return { details: arData.slice(0, 20), summary };
        } catch (e) {
            console.error('Error calculating AR:', e);
            return { details: [], summary: { '0-30': { count: 0, total: 0 }, '31-60': { count: 0, total: 0 }, '61-90': { count: 0, total: 0 }, '>90': { count: 0, total: 0 } } };
        }
    }

    // ===================== NEW ANALYTICS: MONTHLY TREND 12 MONTHS =====================
    private async calculateMonthlyTrendData(assignedToId?: number, netSalesByMonth?: Promise<Map<string, number>>, now: Date = new Date()) {
        try {
            const currentMonth = new Date(todayVN(now).slice(0, 7) + '-01T00:00:00Z');
            const firstMonth = new Date(currentMonth);
            firstMonth.setUTCMonth(firstMonth.getUTCMonth() - 11);
            const startDate = monthBoundsVN(firstMonth.toISOString().slice(0, 7)).start;
            const endDate = monthBoundsVN(currentMonth.toISOString().slice(0, 7)).end;

            const ordersQuery = this.orderRepo.createQueryBuilder('o')
                .select('o.order_date', 'date')
                .addSelect('o.status', 'status')
                .addSelect('o.total_amount', 'amount')
                .where('o.order_date BETWEEN :start AND :end', { start: startDate, end: endDate })
                .andWhere(excludeInternalProductionSql('o'), {
                    [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
                });
            if (assignedToId) ordersQuery.andWhere('o.assigned_to_id = :uid', { uid: assignedToId });
            const orders = await ordersQuery.getRawMany();

            const monthlyCents = await this.loadPaidRevenueCentsByMonth(startDate, endDate, assignedToId);
            const netByMonth = await (netSalesByMonth ?? this.getNetSalesRevenueByMonth(this.trailingMonthKeys(now), assignedToId));

            const months = [];
            for (let i = 11; i >= 0; i--) {
                const month = new Date(currentMonth);
                month.setUTCMonth(month.getUTCMonth() - i);
                const monthKey = month.toISOString().slice(0, 7);
                const period = monthBoundsVN(monthKey);
                const monthOrders = orders.filter(o => {
                    const date = toBusinessDate(o.date);
                    return date >= period.startDate && date <= period.endDate;
                });
                const actualRevenue = netByMonth.get(monthKey) ?? 0;

                const expectedRevenue = monthOrders
                    .filter(o => o.status === 'QUOTATION')
                    .reduce((sum, o) => sum + Number(o.amount || 0), 0);

                const orderCount = monthOrders
                    .filter(o => !['QUOTATION', 'CANCELLED'].includes(o.status)).length;

                const paidRevenue = (monthlyCents.get(monthKey) ?? 0) / 100;

                months.push({
                    month: monthKey,
                    label: `T${month.getUTCMonth() + 1}/${monthKey.slice(2, 4)}`,
                    actualRevenue,
                    expectedRevenue,
                    paidRevenue,
                    orderCount,
                });
            }
            return months;
        } catch (e) {
            console.error('Error calculating monthly trend:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: TOP CUSTOMERS =====================
    private async calculateTopCustomersData(start: Date, end: Date, assignedToId?: number, ownerId?: number) {
        try {
            const phone = ownerId ? 'CASE WHEN c.assigned_to_id = :customerOwnerId THEN c.phone END' : 'c.phone';
            const query = this.orderRepo.createQueryBuilder('o')
                .select('o.customer_id', 'customerId')
                .addSelect('c.name', 'customerName')
                .addSelect(phone, 'phone')
                .innerJoin('o.customer', 'c');
            const salesInPeriod = this.addNetSalesRevenue(query, start, end, assignedToId, 'totalRevenue');
            query.addSelect(`COUNT(CASE WHEN ${salesInPeriod} THEN o.id END)`, 'orderCount');

            if (ownerId) query.setParameter('customerOwnerId', ownerId);
            const results = await query
                .groupBy('o.customer_id')
                .addGroupBy('c.name')
                .addGroupBy(phone)
                .orderBy('"totalRevenue"', 'DESC')
                .limit(10)
                .getRawMany();

            if (results.length === 0) return [];

            const customerIds = results.map(r => r.customerId);
            const customerOrders = await this.orderRepo.find({
                where: { customer_id: In(customerIds), ...(assignedToId ? { assigned_to_id: assignedToId } : {}) },
                select: ['order_code', 'customer_id', 'status'],
            });
            const relevantOrders = customerOrders.filter(o => o.order_code && o.status !== SalesOrderStatus.QUOTATION && o.status !== SalesOrderStatus.CANCELLED);
            const orderCodes = relevantOrders.map(o => o.order_code);
            const customerByCode = new Map(relevantOrders.map(o => [o.order_code, o.customer_id]));
            const paidCents = new Map<number, number>();
            const receipts = orderCodes.length ? await findOrderPayments(this.transRepo, orderCodes, true, {
                start: toBusinessDate(start), end: toBusinessDate(end),
            }) : [];
            for (const receipt of receipts) {
                for (const code of receiptCodes(receipt)) {
                    const customerId = customerByCode.get(code);
                    if (customerId == null) continue;
                    paidCents.set(customerId, (paidCents.get(customerId) ?? 0) + orderPaymentCents(receipt, code));
                }
            }

            return results.map(r => ({
                customerId: r.customerId,
                customerName: r.customerName,
                phone: decryptRawPii(r.phone),
                totalRevenue: Number(r.totalRevenue || 0),
                orderCount: Number(r.orderCount || 0),
                paidAmount: (paidCents.get(r.customerId) ?? 0) / 100,
            }));
        } catch (e) {
            console.error('Error calculating top customers:', e);
            return [];
        }
    }

    // ===================== NEW ANALYTICS: HIGH VALUE LEADS TO WIN =====================
    private async calculateHighValueLeadsData(assignedToId?: number) {
        try {
            const query = this.customerRepo.createQueryBuilder('c')
                .leftJoinAndSelect('c.assigned_to', 'u')
                .where('c.type = :type', { type: 'LEAD' })
                .andWhere('(c.lead_status IS NULL OR c.lead_status NOT IN (:...closed))', { closed: ['WON', 'LOST'] })
                .andWhere('c.potential_value > :minValue', { minValue: 0 });
            if (assignedToId) query.andWhere('c.assigned_to_id = :uid', { uid: assignedToId });
            query.orderBy('c.potential_value', 'DESC').limit(15);

            const leads = await query.getMany();
            const now = new Date();

            return leads.map(lead => {
                const history = lead.history || [];
                const lastAction = history.length > 0 ? history[history.length - 1] : null;
                const lastActionDate = lastAction?.date ? new Date(lastAction.date) : lead.updated_at;
                const daysSinceLastAction = Math.floor((now.getTime() - new Date(lastActionDate).getTime()) / (1000 * 60 * 60 * 24));
                const weight = this.FORECAST_WEIGHTS[lead.lead_status] || 0.05;
                const weightedValue = Number(lead.potential_value || 0) * weight;

                // Priority score: higher = more urgent
                let priority: 'HOT' | 'WARM' | 'NORMAL' = 'NORMAL';
                if (Number(lead.potential_value) >= 100000000 || (daysSinceLastAction <= 3 && lead.lead_status === 'NEGOTIATION')) priority = 'HOT';
                else if (Number(lead.potential_value) >= 30000000 || lead.lead_status === 'QUALIFIED' || lead.lead_status === 'SAMPLE_APPROVED') priority = 'WARM';

                return {
                    id: lead.id,
                    name: lead.name,
                    phone: lead.phone,
                    status: lead.lead_status,
                    source: lead.lead_source,
                    sourceLabel: this.getSourceLabel(lead.lead_source),
                    potentialValue: Number(lead.potential_value),
                    weightedValue: Math.round(weightedValue),
                    assignedTo: lead.assigned_to?.full_name || lead.assigned_to?.username || 'Chưa gán',
                    assignedToId: lead.assigned_to_id,
                    daysSinceLastAction,
                    lastActionDate: lastActionDate ? new Date(lastActionDate).toISOString() : null,
                    priority,
                };
            });
        } catch (e) {
            console.error('Error calculating high value leads:', e);
            return [];
        }
    }

    // === PUSH REMINDER ===
    async sendPushReminder(data: { userId: number; customerName: string; message: string; senderId?: number; senderName?: string }) {
        await this.notificationsService.create({
            user_id: data.userId,
            title: `Nhắc nhở: ${data.customerName}`,
            message: data.message || `Hãy follow-up khách hàng ${data.customerName} ngay!`,
            type: 'WARNING',
            link: '/sales',
        });
        return { success: true };
    }

    // === SALES TARGETS CRUD ===
    async getTargets(year: number) {
        return this.targetRepo.find({ where: { year }, relations: ['user'], order: { id: 'DESC' } });
    }

    async upsertTarget(data: { user_id: number; year: number; month: number; target_revenue: number; target_leads?: number; target_activities?: number }) {
        const { user_id, year, month, target_revenue, target_leads, target_activities } = data ?? {};
        if (!Number.isSafeInteger(user_id) || user_id < 1 ||
            !Number.isInteger(year) || year < 1000 || year > 9999 ||
            !Number.isInteger(month) || month < 0 || month > 12) {
            throw new BadRequestException('Nhân viên hoặc kỳ chỉ tiêu không hợp lệ');
        }
        if (!Number.isFinite(target_revenue) || target_revenue < 0 || target_revenue > 9999999999999.99 ||
            [target_leads, target_activities].some(value => value !== undefined &&
                (!Number.isInteger(value) || value < 0 || value > 2147483647))) {
            throw new BadRequestException('Chỉ tiêu phải là số không âm và trong giới hạn cho phép');
        }

        return this.targetRepo.manager.transaction(async manager => {
            // The user row serializes writes even when this period has no target row yet.
            const user = await manager.getRepository(User).findOne({
                where: { id: user_id }, lock: { mode: 'pessimistic_write' },
            });
            if (!user) throw new BadRequestException('Nhân viên không tồn tại');

            const targets = manager.getRepository(SalesTarget);
            const key = { user_id, year, month };
            const existing = await targets.findOne({ where: key, order: { id: 'DESC' } });
            const target = existing ?? targets.create(key);
            target.target_revenue = target_revenue;
            if (target_leads !== undefined) target.target_leads = target_leads;
            if (target_activities !== undefined) target.target_activities = target_activities;
            return targets.save(target);
        });
    }

    // ============================================================
    // PROMOTIONS CRUD
    // ============================================================

    async getAllPromotions() {
        try {
            return await this.promotionRepo.find({ order: { created_at: 'DESC' } });
        } catch (error) {
            console.error('Promotions table may not exist:', error.message);
            return [];
        }
    }

    async getActivePromotions() {
        try {
            const today = todayVN();
            return await this.promotionRepo
                .createQueryBuilder('p')
                .where('p.is_active = :active', { active: true })
                .andWhere('p.start_date <= :today', { today })
                .andWhere('p.end_date >= :today', { today })
                .andWhere('(p.max_uses IS NULL OR p.used_count < p.max_uses)')
                .orderBy('p.created_at', 'DESC')
                .getMany();
        } catch (error) {
            console.error('Error fetching active promotions:', error.message);
            return [];
        }
    }

    async getActivePromotionsForCustomer(customerId: number) {
        try {
            const allActive = await this.getActivePromotions();
            // Filter: applicable_customer_ids is empty (=all) or contains customerId
            return allActive.filter(p => {
                const customerIds = p.applicable_customer_ids || [];
                return customerIds.length === 0 || customerIds.includes(customerId);
            });
        } catch (error) {
            console.error('Error fetching promotions for customer:', error.message);
            return [];
        }
    }

    async getActiveProductForPortal(identifier: { sku?: string; product_id?: number }) {
        let product: any = null;
        if (identifier.sku) {
            product = await this.productsService.findOneBySku(String(identifier.sku).trim());
        } else if (identifier.product_id !== undefined && identifier.product_id !== null) {
            const pid = Number(identifier.product_id);
            if (!Number.isInteger(pid) || pid <= 0) {
                throw new BadRequestException('product_id không hợp lệ');
            }
            product = await this.productsService.findOne(pid);
        }
        if (!product || product.is_active === false) {
            throw new BadRequestException('Sản phẩm không tồn tại hoặc đã ngừng kinh doanh');
        }
        return {
            id: product.id,
            sku: product.sku,
            name: product.name,
            base_price: Number(product.base_price),
        };
    }

    async getPromotionWithProducts(promotionId: number, customerId: number) {
        const promotion = await this.promotionRepo.findOne({ where: { id: promotionId } });
        if (!promotion) throw new NotFoundException('Promotion not found');

        // Verify customer is eligible
        const customerIds = promotion.applicable_customer_ids || [];
        if (customerIds.length > 0 && !customerIds.includes(customerId)) {
            throw new NotFoundException('Promotion not available for this customer');
        }

        // Check if promotion is active
        const toYmd = (d: Date | string) =>
            d instanceof Date ? toBusinessDate(d) : String(d).slice(0, 10);
        const today = todayVN();
        if (!promotion.is_active || toYmd(promotion.start_date) > today || toYmd(promotion.end_date) < today) {
            throw new NotFoundException('Promotion is no longer active');
        }

        if (
            promotion.max_uses !== null &&
            promotion.max_uses !== undefined &&
            Number(promotion.used_count || 0) >= Number(promotion.max_uses)
        ) {
            throw new BadRequestException('Chương trình khuyến mãi đã hết lượt sử dụng');
        }

        // If no applicable products, return empty products list
        const productIds = promotion.applicable_product_ids || [];
        if (productIds.length === 0) {
            return { promotion, products: [] };
        }

        // Fetch products
        const products = await this.productsService.findAll();
        const filtered = products
            .filter((p: any) => productIds.includes(p.id) && p.is_active)
            .map((p: any) => ({
                id: p.id,
                sku: p.sku,
                name: p.name,
                unit: p.unit,
                base_price: Number(p.base_price),
                image_url: p.image_url,
                category: p.category_link?.name || p.category || '',
                customer_description: p.customer_description || '',
                product_type: p.product_type || '',
            }));

        return { promotion, products: filtered };
    }

    async createPromotion(data: any) {
        try {
            const promotion = this.promotionRepo.create({
                name: data.name,
                description: data.description,
                discount_type: data.discount_type,
                discount_value: Number(data.discount_value) || 0,
                start_date: data.start_date,
                end_date: data.end_date,
                is_active: data.is_active !== undefined ? data.is_active : true,
                applicable_customer_ids: data.applicable_customer_ids || [],
                applicable_product_ids: data.applicable_product_ids || [],
                min_quantity: data.min_quantity || null,
                min_order_value: data.min_order_value || null,
                max_uses: data.max_uses || null,
                used_count: 0,
            });
            return await this.promotionRepo.save(promotion);
        } catch (error) {
            console.error('Error creating promotion:', error);
            throw error;
        }
    }

    async updatePromotion(id: number, data: any) {
        try {
            const promotion = await this.promotionRepo.findOne({ where: { id } });
            if (!promotion) throw new NotFoundException('Promotion not found');

            if (data.name !== undefined) promotion.name = data.name;
            if (data.description !== undefined) promotion.description = data.description;
            if (data.discount_type !== undefined) promotion.discount_type = data.discount_type;
            if (data.discount_value !== undefined) promotion.discount_value = Number(data.discount_value);
            if (data.start_date !== undefined) promotion.start_date = data.start_date;
            if (data.end_date !== undefined) promotion.end_date = data.end_date;
            if (data.is_active !== undefined) promotion.is_active = data.is_active;
            if (data.applicable_customer_ids !== undefined) promotion.applicable_customer_ids = data.applicable_customer_ids;
            if (data.applicable_product_ids !== undefined) promotion.applicable_product_ids = data.applicable_product_ids;
            if (data.min_quantity !== undefined) promotion.min_quantity = data.min_quantity;
            if (data.min_order_value !== undefined) promotion.min_order_value = data.min_order_value;
            if (data.max_uses !== undefined) promotion.max_uses = data.max_uses;

            return await this.promotionRepo.save(promotion);
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            console.error('Error updating promotion:', error);
            throw error;
        }
    }

    async deletePromotion(id: number) {
        try {
            const promotion = await this.promotionRepo.findOne({ where: { id } });
            if (!promotion) throw new NotFoundException('Promotion not found');
            await this.promotionRepo.delete(id);
            return { success: true, message: 'Xóa khuyến mãi thành công' };
        } catch (error) {
            if (error instanceof NotFoundException) throw error;
            console.error('Error deleting promotion:', error);
            throw error;
        }
    }

    // --- EASYINVOICE INTEGRATION ---
    formatVatDate(d?: any): string {
        if (!d) return '';
        const trimmed = String(d).trim();
        const ddmmyyyy = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (ddmmyyyy) {
            return `${ddmmyyyy[1].padStart(2, '0')}/${ddmmyyyy[2].padStart(2, '0')}/${ddmmyyyy[3]}`;
        }
        if (d instanceof Date || /T.*(?:Z|[+-]\d{2}:?\d{2})$/.test(trimmed)) {
            try {
                return toBusinessDate(d instanceof Date ? d : trimmed).split('-').reverse().join('/');
            } catch {
                return trimmed;
            }
        }
        const yyyymmdd = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
        if (yyyymmdd) {
            return `${yyyymmdd[3].padStart(2, '0')}/${yyyymmdd[2].padStart(2, '0')}/${yyyymmdd[1]}`;
        }
        return trimmed;
    }

    normalizeVatInvoices(data: any): VatInvoiceRecord[] {
        if (!data) return [];
        const rawList = Array.isArray(data) ? data : (typeof data === 'object' && data.ikey ? [data] : []);
        return rawList.map(item => ({
            ...item,
            issueDate: this.formatVatDate(item.issueDate || item.issuedAt),
        }));
    }

    async issueVatInvoice(orderId: number, dto?: { items?: any[] }) {
        try {
            const order = await this.orderRepo.findOne({
                where: { id: orderId },
                relations: ['items', 'items.product', 'customer']
            });
            if (!order) throw new NotFoundException('Order not found');
            if (order.status === SalesOrderStatus.CANCELLED) throw new BadRequestException('Không thể thao tác hóa đơn VAT của đơn đã hủy');
            if (!order.vat_company_name && !order.customer?.legal_name && !order.customer?.name) {
                throw new Error('Thiếu thông tin công ty xuất hóa đơn');
            }

            const existingInvoices = this.normalizeVatInvoices(order.vat_invoice_data);

            // Xác định Ikey mới:
            // Hóa đơn 1: {order_code}
            // Hóa đơn 2, 3...: {order_code}-2, {order_code}-3,...
            let newIkey = order.order_code;
            if (existingInvoices.length > 0) {
                let maxSuffix = 1;
                const baseCode = order.order_code;
                existingInvoices.forEach(inv => {
                    if (inv.ikey === baseCode) {
                        maxSuffix = Math.max(maxSuffix, 1);
                    } else if (inv.ikey && inv.ikey.startsWith(`${baseCode}-`)) {
                        const numStr = inv.ikey.substring(`${baseCode}-`.length);
                        const num = parseInt(numStr, 10);
                        if (!isNaN(num)) {
                            maxSuffix = Math.max(maxSuffix, num);
                        }
                    }
                });
                newIkey = `${baseCode}-${maxSuffix + 1}`;
            }

            // Dòng hoá đơn luôn lấy từ dòng đơn đã lưu (giá, thuế suất, tên hàng). Từ client chỉ nhận
            // dòng nào (id hoặc sku), số lượng và đơn vị tính; mọi trường tiền/thuế/chiết khấu client gửi bị bỏ qua.
            const orderItems = order.items || [];
            const requested = (dto?.items && dto.items.length > 0)
                ? dto.items
                : orderItems.map(oi => ({ id: oi.id, sku: oi.sku, quantity: oi.quantity }));
            const invoicedQtyByLine = new Map<SalesOrderItem, number>();
            const itemsToInvoice = requested.map((item: any) => {
                const matchedOrderItem = orderItems.find(oi => item?.id !== undefined && item?.id !== null && String(oi.id) === String(item.id))
                    || orderItems.find(oi => item?.sku && (oi.sku === item.sku || oi.product?.sku === item.sku));
                if (!matchedOrderItem) {
                    throw new EInvoiceValidationException(`Dòng hàng "${item?.sku ?? item?.id ?? ''}" không thuộc đơn ${order.order_code}`);
                }
                const quantity = Number(item?.quantity);
                if (!Number.isFinite(quantity) || quantity <= 0) {
                    throw new EInvoiceValidationException(`Số lượng xuất hoá đơn của ${matchedOrderItem.sku} phải lớn hơn 0`);
                }
                const orderQty = Number(matchedOrderItem.quantity) || 0;
                const totalQty = (invoicedQtyByLine.get(matchedOrderItem) || 0) + quantity;
                if (totalQty > orderQty + 1e-9) {
                    throw new EInvoiceValidationException(`Số lượng xuất hoá đơn của ${matchedOrderItem.sku} (${totalQty}) vượt số lượng trên đơn (${orderQty})`);
                }
                invoicedQtyByLine.set(matchedOrderItem, totalQty);
                const unit = (item?.unit && String(item.unit).trim()) || matchedOrderItem.product?.unit || 'Cái';
                return {
                    sku: matchedOrderItem.sku,
                    vat_content: matchedOrderItem.vat_content,
                    quantity,
                    unit_price: Number(matchedOrderItem.unit_price) || 0,
                    unit,
                    product: matchedOrderItem.product,
                };
            });

            // Xuất cả đơn khi chưa có hoá đơn còn hiệu lực (khác "đã huỷ") và các dòng chọn phủ đủ mọi dòng đơn
            // với đúng số lượng trên đơn: hoá đơn gồm chiết khấu tổng đơn và phí vận chuyển để khớp tổng đơn.
            // Hoá đơn từng phần (chọn bớt dòng/SL, hoặc đơn đã có hoá đơn) giữ cách cũ: chỉ có dòng hàng,
            // không có chiết khấu tổng đơn và phí vận chuyển.
            const cancelledInvoiceStatus = 5; // EasyInvoice
            const hasLiveInvoice = existingInvoices.some(inv => Number(inv.invoiceStatus ?? 0) !== cancelledInvoiceStatus);
            const coversWholeOrder = orderItems.length > 0 && orderItems.every(oi =>
                Math.abs((invoicedQtyByLine.get(oi) || 0) - (Number(oi.quantity) || 0)) < 1e-9);
            const includeOrderAdjustments = !hasLiveInvoice && coversWholeOrder;

            // Hoá đơn từng phần CUỐI: các hoá đơn trước còn hiệu lực (nháp tính là đã xuất; bỏ qua 5 = đã huỷ,
            // 3 = đã bị thay thế) cộng hoá đơn này phủ đủ số lượng từng dòng đơn thì bù để tổng bằng total_amount.
            // Bỏ qua (giữ cách cũ) nếu đơn chưa có total_amount hoặc hoá đơn trước thiếu grandTotal (chứng từ cũ).
            let finalPartial: { orderTotal: number; priorGrandTotal: number } | undefined;
            if (!includeOrderAdjustments && hasLiveInvoice && orderItems.length > 0
                && order.total_amount !== null && order.total_amount !== undefined && String(order.total_amount) !== '') {
                const priorLive = existingInvoices.filter(inv => ![3, 5].includes(Number(inv.invoiceStatus ?? 0)));
                const priorQty = new Map<string, number>();
                let priorOk = priorLive.length > 0;
                let priorGrandTotal = 0;
                for (const inv of priorLive) {
                    const g = Number(inv.grandTotal);
                    if (inv.grandTotal === undefined || inv.grandTotal === null || !Number.isFinite(g) || !Array.isArray(inv.items)) { priorOk = false; break; }
                    priorGrandTotal += g;
                    for (const it of inv.items) {
                        if ((it as any)?.kind && (it as any).kind !== 'GOODS') continue;
                        priorQty.set(String(it?.sku ?? ''), (priorQty.get(String(it?.sku ?? '')) || 0) + (Number(it?.quantity) || 0));
                    }
                }
                // So theo tổng từng SKU (hoá đơn đã lưu chỉ có SKU), để đơn có nhiều dòng trùng SKU không bị coi nhầm là đủ
                const remainingBySku = new Map<string, number>();
                for (const oi of orderItems) {
                    const sku = String(oi.sku ?? '');
                    remainingBySku.set(sku, (remainingBySku.get(sku) || 0) + (Number(oi.quantity) || 0) - (invoicedQtyByLine.get(oi) || 0));
                }
                const coversAfterPrior = priorOk && [...remainingBySku].every(([sku, left]) =>
                    Math.abs(left - (priorQty.get(sku) || 0)) < 1e-9);
                if (coversAfterPrior) finalPartial = { orderTotal: Number(order.total_amount), priorGrandTotal };
            }
            this.logger.log(`[EasyInvoice] Issuing draft for SO #${order.order_code}, ikey: ${newIkey}, items: ${itemsToInvoice?.length || 0}`);

            // Tạo hóa đơn nháp (Draft) trên EasyInvoice
            const draftResult = await this.easyInvoiceService.createDraftInvoice(order, itemsToInvoice, newIkey, {
                includeOrderAdjustments,
                finalPartial,
            });
            
            this.logger.log(`[EasyInvoice] Draft result: ${JSON.stringify(draftResult)}`);

            // Lưu thông tin Draft vào DB
            const issuedAt = new Date().toISOString();
            const newInvoiceRecord: VatInvoiceRecord = {
                ikey: newIkey,
                invoiceNo: '', // Chưa có số (Nháp)
                lookupCode: '',
                linkView: '',
                issueDate: this.formatVatDate(issuedAt),
                invoiceStatus: 0, // 0: Nháp
                pattern: draftResult.apiResult?.Pattern || '',
                serial: draftResult.apiResult?.Serial || '',
                issuedAt: issuedAt,
                totalAmount: draftResult.totalAmount,
                vatAmount: draftResult.vatAmount,
                grandTotal: draftResult.grandTotal,
                items: draftResult.items,
            };

            const updatedInvoices = [...existingInvoices, newInvoiceRecord];
            await this.orderRepo.update(order.id, {
                vat_invoice_data: updatedInvoices,
                ...(newInvoiceRecord.linkView ? { vat_invoice_link: newInvoiceRecord.linkView } : {}),
            } as Partial<SalesOrder>);
            
            this.systemService.logAction('SALES', 'CREATE_VAT_INVOICE_DRAFT', `Tạo hóa đơn VAT nháp (${newIkey}) cho SO ${order.order_code}`, null, 'System', String(order.id));

            return { 
                success: true, 
                message: 'Đã tạo hóa đơn nháp trên EasyInvoice', 
                data: updatedInvoices,
                newInvoice: newInvoiceRecord 
            };
        } catch (error: any) {
            if (error instanceof EInvoiceValidationException) throw error;
            this.logger.error(`[EasyInvoice] issueVatInvoice error for orderId=${orderId}: ${error.message}`, error.stack);
            return { success: false, message: error.message || 'Lỗi không xác định khi tạo hóa đơn nháp' };
        }
    }

    private async loadVatInvoices(orderId: number, ikey?: string) {
        const order = await this.orderRepo.findOne({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Không tìm thấy đơn hàng');

        const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
        if (ikey && !invoices.some(invoice => invoice.ikey === ikey)) {
            throw new NotFoundException(`Không tìm thấy hóa đơn với mã ikey: ${ikey}`);
        }
        return { order, invoices };
    }

    async getVatInvoiceStatus(orderId: number, ikey?: string) {
        const { invoices } = await this.loadVatInvoices(orderId, ikey);
        return { success: true, data: invoices };
    }

    async syncVatInvoiceStatus(orderId: number, ikey?: string) {
        const { order, invoices } = await this.loadVatInvoices(orderId, ikey);
        const keys = invoices.map(invoice => invoice.ikey).filter(Boolean);
        if (keys.length === 0) return { success: true, data: invoices };

        const infoByKey = new Map<string, any>();
        if (ikey) {
            infoByKey.set(ikey, await this.easyInvoiceService.getInvoiceInfo(ikey));
        } else {
            const results = await this.easyInvoiceService.getInvoicesInfo(keys);
            for (const info of results ?? []) infoByKey.set(info.Ikey, info);
        }

        const cancelled = order.status === SalesOrderStatus.CANCELLED;
        const cancelledInvoiceStatus = 5; // EasyInvoice
        const raw = order.vat_invoice_data;
        const stored = Array.isArray(raw) ? raw : [raw];
        const updated = stored.map(invoice => {
            const info = infoByKey.get(invoice.ikey);
            if (!info) return invoice;

            const status = Number.parseInt(info.InvoiceStatus, 10);
            if (cancelled) {
                return status === cancelledInvoiceStatus && invoice.invoiceStatus !== cancelledInvoiceStatus
                    ? { ...invoice, invoiceStatus: cancelledInvoiceStatus }
                    : invoice;
            }
            return {
                ...invoice,
                invoiceNo: info.No || invoice.invoiceNo,
                lookupCode: info.LookupCode || invoice.lookupCode,
                linkView: info.LinkView || invoice.linkView,
                issueDate: this.formatVatDate(info.IssueDate || info.ArisingDate) || invoice.issueDate,
                invoiceStatus: Number.isNaN(status) ? invoice.invoiceStatus : status,
                pattern: info.Pattern || invoice.pattern,
                serial: info.Serial || invoice.serial,
            };
        });
        const data = Array.isArray(raw) || !cancelled ? updated : updated[0];
        if (JSON.stringify(data) !== JSON.stringify(raw)) {
            const link = cancelled ? undefined : [...updated].reverse().find(invoice => invoice.linkView)?.linkView;
            const result = await this.orderRepo.createQueryBuilder()
                .update(SalesOrder)
                .set({ vat_invoice_data: () => 'CAST(:next AS jsonb)', ...(link ? { vat_invoice_link: link } : {}) })
                .setParameter('next', JSON.stringify(data))
                .where('id = :orderId AND status = :status', { orderId, status: order.status })
                .andWhere('vat_invoice_data = CAST(:previous AS jsonb)', { previous: JSON.stringify(raw) })
                .execute();
            if (!result.affected) {
                throw new ConflictException('Đơn hàng hoặc hóa đơn đã thay đổi. Vui lòng đồng bộ lại.');
            }
        }
        return { success: true, data: this.normalizeVatInvoices(data) };
    }

    async downloadEasyInvoicePdfRaw(ikey: string) {
        return this.easyInvoiceService.downloadInvoicePdf(ikey);
    }

    async previewVatInvoice(orderId: number, ikey?: string) {
        const order = await this.orderRepo.findOne({
            where: { id: orderId },
            relations: ['items', 'items.product', 'customer']
        });
        const invoices = this.normalizeVatInvoices(order?.vat_invoice_data);
        const target = ikey ? invoices.find(i => i.ikey === ikey) : invoices[invoices.length - 1];
        if (!target?.ikey) throw new Error('Hóa đơn chưa được tạo');

        const result = await this.easyInvoiceService.downloadInvoicePdf(target.ikey);
        return { success: true, data: result }; // Có thể trả về link/base64 tùy EasyInvoice return type
    }

    async sendVatInvoiceEmail(orderId: number, email: string, ikey?: string) {
        const order = await this.orderRepo.findOne({ 
            where: { id: orderId },
            relations: ['customer']
        });
        if (!order || !order.vat_invoice_data) {
            throw new Error('Chưa có thông tin hóa đơn');
        }
        if (order.status === SalesOrderStatus.CANCELLED) throw new BadRequestException('Không thể thao tác hóa đơn VAT của đơn đã hủy');

        const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
        if (invoices.length === 0) {
            throw new Error('Chưa có thông tin hóa đơn');
        }

        const targetInvoice = ikey 
            ? invoices.find(i => i.ikey === ikey) 
            : invoices[invoices.length - 1];

        if (!targetInvoice || !targetInvoice.ikey) {
            throw new Error(`Không tìm thấy hóa đơn ${ikey || ''}`);
        }

        // 1. Tải PDF Hóa Đơn
        const pdfBuffer = await this.downloadEasyInvoicePdfRaw(targetInvoice.ikey);
        const fileName = `Hoadon_${targetInvoice.ikey}.pdf`;

        // 2. Lấy cấu hình Email
        const config = await this.systemService.getEasyInvoiceConfig();
        const fromEmail = config.EASYINVOICE_EMAIL_FROM || undefined;
        const ccEmails = config.EASYINVOICE_EMAIL_CC || undefined;

        // 3. Tạo mẫu HTML (giống form EasyInvoice)
        const htmlContent = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: auto; padding: 20px; border: 1px solid #ddd; border-radius: 8px;">
                <h2 style="color: #0056b3; text-align: center;">THÔNG BÁO PHÁT HÀNH HÓA ĐƠN ĐIỆN TỬ</h2>
                <p>Kính gửi Quý Khách hàng: <strong>${order.vat_company_name || order.customer?.name || 'Quý khách'}</strong>,</p>
                <p>Chúng tôi xin trân trọng thông báo về việc phát hành Hóa đơn điện tử của Quý khách như sau:</p>
                <ul>
                    <li><strong>Mã tra cứu hóa đơn:</strong> ${targetInvoice.lookupCode || 'Chưa có (Bản nháp)'}</li>
                    <li><strong>Ký hiệu hóa đơn:</strong> ${targetInvoice.pattern || config.EASYINVOICE_PATTERN || ''} / ${targetInvoice.serial || config.EASYINVOICE_SERIAL || ''}</li>
                    <li><strong>Số hóa đơn:</strong> ${targetInvoice.invoiceNo || 'Chưa cấp số'}</li>
                    <li><strong>Ngày lập:</strong> ${this.formatVatDate(targetInvoice.issueDate || targetInvoice.issuedAt)}</li>
                </ul>
                <p>Quý khách vui lòng kiểm tra file PDF đính kèm để xem chi tiết hóa đơn.</p>
                ${targetInvoice.linkView ? `<p>Hoặc tra cứu trực tuyến tại: <a href="${targetInvoice.linkView}" target="_blank">${targetInvoice.linkView}</a></p>` : ''}
                <hr style="border: 0; border-top: 1px solid #eee; margin: 20px 0;" />
                <p style="font-size: 12px; color: #666; text-align: center;">
                    Đây là email tự động từ hệ thống ERP, vui lòng không trả lời thư này.
                </p>
            </div>
        `;

        // 4. Gửi qua hệ thống ERP4U
        const attachments = [{
            filename: fileName,
            content: pdfBuffer,
            contentType: 'application/pdf'
        }];

        const subject = `[Hóa Đơn Điện Tử] - Thông báo phát hành hóa đơn (${targetInvoice.ikey}) - ${order.vat_company_name || 'Khách hàng'}`;

        const isSent = await this.emailService.sendMail(
            email, 
            subject, 
            htmlContent, 
            attachments, 
            ccEmails, 
            fromEmail
        );

        if (!isSent) {
            throw new BadRequestException('Không gửi được hóa đơn đến người nhận. Vui lòng kiểm tra địa chỉ email và cấu hình SMTP trong Cài đặt hệ thống → Email.');
        }

        // 5. Ghi log hoạt động
        targetInvoice.lastEmailSentAt = new Date().toISOString();
        targetInvoice.lastEmailSentTo = email;
        await this.orderRepo.update(order.id, { vat_invoice_data: invoices });
        this.systemService.logAction('SALES', 'SEND_VAT_INVOICE_EMAIL', `Gửi email hóa đơn PDF (${targetInvoice.ikey}) cho khách hàng: ${email}`, null, 'System', String(orderId));

        return { success: true, message: 'Đã gửi email thông báo phát hành hóa đơn kèm PDF' };
    }

    async deleteDraftVatInvoice(orderId: number, ikey: string) {
        const order = await this.orderRepo.findOne({ where: { id: orderId } });
        if (!order || !order.vat_invoice_data) {
            throw new NotFoundException('Không tìm thấy thông tin hóa đơn');
        }
        if (order.status === SalesOrderStatus.CANCELLED) throw new BadRequestException('Không thể thao tác hóa đơn VAT của đơn đã hủy');

        const invoices = this.normalizeVatInvoices(order.vat_invoice_data);
        return this.removeDraftVatInvoice(order, invoices, ikey, this.orderRepo, { requireConfirmation: true });
    }

    private async removeDraftVatInvoice(
        order: SalesOrder,
        invoices: VatInvoiceRecord[],
        ikey: string,
        orders = this.orderRepo,
        { requireConfirmation = false } = {},
    ) {
        const invoiceIndex = invoices.findIndex(i => i.ikey === ikey);
        if (invoiceIndex === -1) {
            throw new NotFoundException(`Không tìm thấy hóa đơn với mã ikey: ${ikey}`);
        }

        const target = invoices[invoiceIndex];
        if (target.invoiceStatus !== 0) {
            throw new BadRequestException('Chỉ có thể xóa hóa đơn ở trạng thái Bản nháp (chưa ký số).');
        }

        try {
            await this.easyInvoiceService.removeDraftInvoice(target.ikey, target.pattern, target.serial);
        } catch (e: any) {
            this.logger.warn(`Could not remove draft from EasyInvoice server: ${e.message}`);
            if (requireConfirmation) {
                throw new HttpException(
                    'Chưa xoá được nháp bên EasyInvoice, vui lòng thử lại hoặc đồng bộ trạng thái',
                    HttpStatus.BAD_GATEWAY,
                );
            }
        }

        // Xóa khỏi danh sách hóa đơn của order
        invoices.splice(invoiceIndex, 1);
        const latestWithLink = [...invoices].reverse().find(i => i.linkView);
        order.vat_invoice_data = invoices;
        order.vat_invoice_link = latestWithLink?.linkView || '';
        await orders.update(order.id, {
            vat_invoice_data: invoices,
            vat_invoice_link: order.vat_invoice_link,
        } as Partial<SalesOrder>);
        this.systemService.logAction('SALES', 'DELETE_VAT_INVOICE_DRAFT', `Xóa hóa đơn VAT nháp (${ikey}) của SO ${order.order_code}`, null, 'System', String(order.id));

        return { success: true, message: 'Đã xóa hóa đơn nháp thành công', data: invoices };
    }

}
