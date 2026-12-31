import { Public } from '../auth/public.decorator';
import { BadRequestException, Controller, Post, Get, Body, Param, HttpException, HttpStatus, Headers, Query, Req, UseGuards, Logger, Optional, Inject, ServiceUnavailableException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository, MoreThan } from 'typeorm';
import { findPortalCustomerId } from '../customers/customer-email-lookup';
import { Customer } from '../customers/customer.entity';
import { CustomerContact } from '../customers/customer-contact.entity';
import { PortalOtp } from './entities/portal-otp.entity';
import { PortalSession } from './entities/portal-session.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { EmailService } from '../common/services/email.service';
import { SalesService } from '../sales/sales.service';
import { SystemConfig } from '../system/system-config.entity';
import * as crypto from 'crypto';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { RateLimit, RateLimitGuard, RateLimitService } from '../common/security/rate-limit';
import { WEBSITE_SERVICE, WebsiteWizardConfigBridge } from '../common/extension-points';
import {
    CustomOrderPricingResult,
    MAX_CUSTOM_ORDER_QUANTITY,
    resolveCustomOrderPricing,
    validateCustomOrderQuantity,
} from './custom-order-price.util';
import {
    MAX_PORTAL_ITEMS, PortalCustomOrderDto, PortalPromotionOrderDto, PortalReorderDto, PortalRequestOtpDto, PortalVerifyOtpDto,
    portalLenientPipe, portalWritePipe,
} from './portal-write.dto';
import { runPortalWrite } from './portal-write-request';
import { getPortalSessionTtlMs } from '../common/security/session-ttl.util';
import { toBusinessDate, todayVN, businessDateStartVN, businessFilterEndVN } from '../common/business-date';
import { escapeBrandHtml, resolveEmailBrandName, stripEmailNewlines } from '../common/utils/company-brand.util';
import { paymentStatus } from '../finance/order-payment';

type PortalPromotion = Awaited<ReturnType<SalesService['getPromotionWithProducts']>>['promotion'];

function publicPromotion(p: PortalPromotion) {
    return {
        id: p.id,
        name: p.name,
        description: p.description,
        discount_type: p.discount_type,
        discount_value: p.discount_value,
        start_date: p.start_date,
        end_date: p.end_date,
        min_quantity: p.min_quantity,
        min_order_value: p.min_order_value,
    };
}

export const PORTAL_ORDERS_PAGE_SIZE = 20;
export const PORTAL_ACTIVE_ORDER_STATUSES = [
    'SO_PENDING',
    'SO_CONFIRMED',
    'DEPOSITED',
    'SAMPLE_APPROVED',
    'IN_PRODUCTION',
    'PLANNED',
    'MANUFACTURING_COMPLETED',
] as const;

export function parsePortalOrdersOffset(raw?: string): number {
    if (raw === undefined) return 0;
    if (typeof raw !== 'string' || !/^\d+$/.test(raw)) {
        throw new BadRequestException('orders_offset phải là số nguyên >= 0');
    }
    const offset = Number(raw);
    if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new BadRequestException('orders_offset phải là số nguyên >= 0');
    }
    return offset;
}

@Controller('public/portal')
@UseGuards(RateLimitGuard)
export class PortalController {
    private readonly logger = new Logger(PortalController.name);

    /** Chỉ log tên thao tác + mã lỗi DB + mã tương quan; không log đối tượng lỗi (QueryFailedError chứa tham số INSERT/mã phiên). */
    private logFailure(operation: string, error: unknown): void {
        const code = (error as { code?: unknown })?.code;
        const safeCode = typeof code === 'string' || typeof code === 'number' ? String(code).slice(0, 32) : 'n/a';
        const correlationId = crypto.randomBytes(4).toString('hex');
        this.logger.error(`Portal operation failed: ${operation} (code=${safeCode}, ref=${correlationId})`);
    }

    constructor(
        @InjectRepository(Customer)
        private readonly customerRepo: Repository<Customer>,
        @InjectRepository(CustomerContact)
        private readonly contactRepo: Repository<CustomerContact>,
        @InjectRepository(PortalOtp)
        private readonly otpRepo: Repository<PortalOtp>,
        @InjectRepository(PortalSession)
        private readonly sessionRepo: Repository<PortalSession>,
        @InjectRepository(SalesOrder)
        private readonly salesOrderRepo: Repository<SalesOrder>,
        @InjectRepository(SystemConfig)
        private readonly configRepo: Repository<SystemConfig>,
        private readonly emailService: EmailService,
        private readonly salesService: SalesService,
        private readonly rateLimitService: RateLimitService,
        @Optional()
        @Inject(WEBSITE_SERVICE)
        private readonly websiteService?: WebsiteWizardConfigBridge,
    ) { }

    // ============================================================
    // HELPER: Generate slug from customer name + ID
    // ============================================================
    private generateSlug(name: string, id: number): string {
        const slug = name
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '') // Remove Vietnamese diacritics
            .replace(/đ/g, 'd').replace(/Đ/g, 'd')
            .replace(/[^a-z0-9\s-]/g, '')
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .trim();
        return `${slug}-${id}`;
    }

    // ============================================================
    // HELPER: Validate portal token from Authorization header
    // ============================================================
    private async validateSession(authHeader: string | undefined): Promise<PortalSession> {
        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);
        }
        const token = authHeader.replace('Bearer ', '');
        const session = await this.sessionRepo.findOne({
            where: { token, expires_at: MoreThan(new Date()) }
        });
        if (!session) {
            throw new HttpException('Phiên đăng nhập không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
        }
        const customer = await this.customerRepo.findOne({
            where: { id: session.customer_id },
            select: ['id', 'is_active'],
        });
        if (!customer || customer.is_active === false) {
            throw new HttpException('Phiên đăng nhập không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
        }
        return session;
    }

    private customerHasEmail(customer: Customer, contacts: CustomerContact[], normalizedEmail: string): boolean {
        const matches = (email?: string | null) => email?.trim().toLowerCase() === normalizedEmail;
        return matches(customer.email) || contacts.some(contact => matches(contact.email));
    }

    // ============================================================
    // 1. REQUEST OTP
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @Post('request-otp')
    async requestOtp(
        @Body(portalLenientPipe) body: PortalRequestOtpDto,
        @Req() req: any
    ) {
        const rawIdentifier = body?.email || body?.phone || body?.identifier;
        const identifier = this.rateLimitService.normalizeIdentifier(rawIdentifier);
        const ip = this.rateLimitService.getClientIp(req);

        // 1. IP rate limit: default 20 / 15 mins
        const ipKey = this.rateLimitService.buildKey('portal_otp:ip', ip);
        await this.rateLimitService.consume(
            ipKey,
            this.rateLimitService.getPortalOtpIpWindowMs(),
            this.rateLimitService.getPortalOtpIpMax()
        );

        // 2. Identifier (phone/email) rate limit: default 5 / 15 mins
        if (identifier) {
            const idKey = this.rateLimitService.buildKey('portal_otp:id', identifier);
            await this.rateLimitService.consume(
                idKey,
                this.rateLimitService.getPortalOtpIdentifierWindowMs(),
                this.rateLimitService.getPortalOtpIdentifierMax()
            );
        }

        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email) {
            throw new HttpException('Email không được bỏ trống', HttpStatus.BAD_REQUEST);
        }
        if (email.length > 255 || !email.includes('@')) {
            throw new HttpException('Email không hợp lệ', HttpStatus.BAD_REQUEST);
        }

        const customerId = await findPortalCustomerId(this.customerRepo.manager, email);
        const customer = customerId === null ? null : await this.customerRepo.findOne({ where: { id: customerId } });

        if (customer && customer.is_active !== false) {
            // Generate 6-digit OTP
            const otpCode = String(crypto.randomInt(100000, 1000000));
            const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

            try {
                const companyCfg = await this.configRepo?.findOne?.({ where: { key: 'COMPANY_NAME' } });
                const brandName = resolveEmailBrandName(companyCfg?.value);
                const escapedBrand = escapeBrandHtml(brandName);

                // Send OTP email
                const htmlContent = `
            <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 460px; margin: 0 auto; padding: 30px; background: #fff;">
                <div style="text-align: center; margin-bottom: 24px;">
                    <h1 style="color: #23A7D3; font-size: 24px; margin: 0;">${escapedBrand}</h1>
                    <p style="color: #888; font-size: 13px; margin-top: 4px;">Cổng Đối Tác B2B</p>
                </div>
                <div style="background: linear-gradient(135deg, #f0f9ff 0%, #e0f2fe 100%); border-radius: 12px; padding: 24px; text-align: center; margin-bottom: 20px;">
                    <p style="color: #555; margin: 0 0 12px;">Mã xác thực đăng nhập của bạn:</p>
                    <div style="font-size: 36px; font-weight: 800; letter-spacing: 8px; color: #23A7D3; font-family: monospace; padding: 12px; background: #fff; border-radius: 8px; display: inline-block; min-width: 200px;">
                        ${otpCode}
                    </div>
                    <p style="color: #999; font-size: 12px; margin-top: 12px;">Mã hết hạn sau 5 phút</p>
                </div>
                <p style="color: #666; font-size: 13px; line-height: 1.5;">
                    Xin chào <strong>${escapeBrandHtml(customer.name)}</strong>,<br/>
                    Vui lòng nhập mã trên vào trang đăng nhập để truy cập Cổng Đối Tác.<br/>
                    Nếu bạn không yêu cầu mã này, vui lòng bỏ qua email.
                </p>
                <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
                <p style="color: #aaa; font-size: 11px; text-align: center;">
                    © ${todayVN().slice(0, 4)} ${escapedBrand}
                </p>
            </div>
        `;

                const sent = await this.emailService.sendPortalOtp(
                    email,
                    stripEmailNewlines(`[${brandName}] Mã xác thực đăng nhập Cổng Đối Tác`),
                    htmlContent
                );
                if (!sent) throw new Error('OTP delivery failed');
                await this.otpRepo.save(this.otpRepo.create({
                    email,
                    otp_code: otpCode,
                    customer_id: customer.id,
                    is_used: false,
                    expires_at: expiresAt,
                }));
            } catch {
                this.logger.warn('Không thể hoàn tất yêu cầu gửi OTP portal');
                throw new ServiceUnavailableException('Hiện không thể gửi mã OTP. Vui lòng thử lại sau.');
            }
        }

        return {
            success: true,
            message: 'Mã OTP đã được gửi đến email của bạn',
        };
    }

    // ============================================================
    // 2. VERIFY OTP
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:verify-otp:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('verify-otp')
    async verifyOtp(@Body(portalLenientPipe) body: PortalVerifyOtpDto) {
        const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
        const otpCode = typeof body?.otp_code === 'string' ? body.otp_code.trim() : '';

        if (!email || !otpCode) {
            throw new HttpException('Email và mã OTP không được bỏ trống', HttpStatus.BAD_REQUEST);
        }

        // Find latest active OTP for this email
        try {
            const activeOtp = await this.otpRepo.findOne({
                where: {
                    email,
                    is_used: false,
                    expires_at: MoreThan(new Date()),
                },
                order: { created_at: 'DESC' }
            });

            if (!activeOtp) {
                throw new HttpException('Mã OTP không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
            }

            // Check if OTP code matches
            const suppliedCode = Buffer.from(otpCode);
            const storedCode = Buffer.from(activeOtp.otp_code);
            if (suppliedCode.length !== storedCode.length || !crypto.timingSafeEqual(suppliedCode, storedCode)) {
                const failKey = this.rateLimitService.buildKey('portal_otp_fail', String(activeOtp.id));
                const maxFails = this.rateLimitService.getPortalOtpVerifyMax();
                const record = await this.rateLimitService.recordFailure(failKey, 15 * 60 * 1000);

                if (record.count >= maxFails) {
                    // Invalidate OTP immediately upon reaching max failed attempts
                    activeOtp.is_used = true;
                    if (typeof this.otpRepo.update === 'function') {
                        await this.otpRepo.update({ id: activeOtp.id, is_used: false }, { is_used: true });
                    } else {
                        await this.otpRepo.save(activeOtp);
                    }
                    throw new HttpException(
                        'Mã OTP đã bị vô hiệu do nhập sai quá 5 lần. Vui lòng yêu cầu mã mới.',
                        HttpStatus.UNAUTHORIZED,
                    );
                }

                throw new HttpException('Mã OTP không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
            }

            // Mark OTP as used atomically
            let updateSuccess = true;
            if (typeof this.otpRepo.update === 'function') {
                const consumed = await this.otpRepo.update(
                    {
                        id: activeOtp.id,
                        is_used: false,
                        expires_at: MoreThan(new Date()),
                    },
                    {
                        is_used: true,
                    }
                );
                updateSuccess = consumed?.affected === 1;
            } else {
                activeOtp.is_used = true;
                await this.otpRepo.save(activeOtp);
            }

            if (!updateSuccess) {
                throw new HttpException('Mã OTP không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
            }
            activeOtp.is_used = true;

            return await this.customerRepo.manager.transaction(async manager => {
                const customers = manager.getRepository(Customer);
                const sessions = manager.getRepository(PortalSession);
                const customer = await customers.findOne({
                    where: { id: activeOtp.customer_id },
                    lock: { mode: 'pessimistic_write' },
                });
                if (!customer) {
                    throw new HttpException('Khách hàng không tồn tại', HttpStatus.NOT_FOUND);
                }
                const contacts = await manager.getRepository(CustomerContact).find({
                    select: { email: true },
                    where: { customer: { id: customer.id } },
                });
                if (customer.is_active === false || !this.customerHasEmail(customer, contacts, email)) {
                    throw new HttpException('Mã OTP không hợp lệ hoặc đã hết hạn', HttpStatus.UNAUTHORIZED);
                }

                // Generate portal session token
                const token = crypto.randomUUID() + '-' + crypto.randomBytes(16).toString('hex');
                const slug = this.generateSlug(customer.name, customer.id);
                const ttlMs = getPortalSessionTtlMs((msg) => this.logger.warn(msg));
                const expiresAt = new Date(Date.now() + ttlMs);

                const session = sessions.create({
                    customer_id: customer.id,
                    token,
                    slug,
                    expires_at: expiresAt,
                });
                await sessions.save(session);

                return {
                    success: true,
                    token,
                    slug,
                    customer: {
                        id: customer.id,
                        name: customer.name,
                        code: customer.code,
                        email: customer.email,
                        phone: customer.phone,
                    },
                };
            });
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('verifying OTP', error);
            throw new HttpException('Lỗi server khi xác thực OTP', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // ============================================================
    // 3. DASHBOARD DATA
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:dashboard:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
    @Get('dashboard/:slug')
    async getDashboard(
        @Param('slug') slug: string,
        @Headers('authorization') authHeader: string,
        @Query('orders_offset') ordersOffsetRaw?: string,
    ) {
        const session = await this.validateSession(authHeader);

        // Verify slug matches session
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp với phiên đăng nhập', HttpStatus.FORBIDDEN);
        }

        const ordersOffset = parsePortalOrdersOffset(ordersOffsetRaw);

        try {
            const customer = await this.customerRepo.findOne({
                where: { id: session.customer_id },
                select: ['id', 'name', 'code', 'email', 'phone', 'address'],
            });

            if (!customer) {
                throw new HttpException('Không tìm thấy khách hàng', HttpStatus.NOT_FOUND);
            }

            const statsRow = await this.salesOrderRepo
                .createQueryBuilder('o')
                .select('COUNT(o.id)', 'total_orders')
                .addSelect(
                    'COALESCE(SUM(CASE WHEN o.status <> :cancelledStatus THEN o.total_amount ELSE 0 END), 0)',
                    'total_revenue',
                )
                // So sánh dạng text: danh sách có trạng thái mà enum PostgreSQL chưa khai báo.
                .addSelect(
                    'COALESCE(SUM(CASE WHEN o.status::text IN (:...activeStatuses) THEN 1 ELSE 0 END), 0)',
                    'active_orders',
                )
                .where('o.customer_id = :customerId', { customerId: customer.id })
                .setParameters({
                    cancelledStatus: 'CANCELLED',
                    activeStatuses: [...PORTAL_ACTIVE_ORDER_STATUSES],
                })
                .getRawOne();

            // Fetch paged orders for this customer
            const fetchedOrders = await this.salesOrderRepo.find({
                where: { customer_id: customer.id },
                relations: ['items', 'items.product', 'assigned_to'],
                order: { order_date: 'DESC', id: 'DESC' },
                skip: ordersOffset,
                take: PORTAL_ORDERS_PAGE_SIZE + 1,
            });
            const ordersHasMore = fetchedOrders.length > PORTAL_ORDERS_PAGE_SIZE;
            const orders = ordersHasMore ? fetchedOrders.slice(0, PORTAL_ORDERS_PAGE_SIZE) : fetchedOrders;

            // Fetch active promotions for this customer
            let promotions: PortalPromotion[] = [];
            try {
                promotions = await this.salesService.getActivePromotionsForCustomer(customer.id);
            } catch (e) {
                // Promotions table may not exist yet
                console.warn('Could not fetch promotions:', e.message);
            }

            const totalOrders = Number(statsRow?.total_orders ?? 0);
            const totalRevenue = Number(statsRow?.total_revenue ?? 0);
            const activeOrders = Number(statsRow?.active_orders ?? 0);

            const watermarkConfig = await this.configRepo.findOne({ where: { key: 'PORTAL_WATERMARK_IMAGE' } });
            const supportPhone = await this.configRepo.findOne({ where: { key: 'COMPANY_PHONE' } });
            const supportEmail = await this.configRepo.findOne({ where: { key: 'COMPANY_EMAIL' } });

            const receivables = orders.length > 0 ? await this.salesService.getOrderReceivableDetailsMap(orders) : new Map();

            return {
                customer: {
                    id: customer.id,
                    name: customer.name,
                    code: customer.code,
                    email: customer.email,
                    phone: customer.phone,
                    address: customer.address,
                },
                stats: {
                    total_orders: totalOrders,
                    total_revenue: totalRevenue,
                    active_orders: activeOrders,
                },
                orders: orders.map(o => {
                    const rec = receivables.get(o)!;
                    return {
                        id: o.id,
                        uuid: o.uuid,
                        order_code: o.order_code,
                        status: o.status,
                        total_amount: Number(o.total_amount || 0),
                        net_order_amount: rec.netAmount,
                        returned_amount: rec.returnedAmount,
                        paid_amount: rec.paidAmount,
                        remaining_amount: rec.remaining,
                        payment_status: paymentStatus(rec.paidAmount, rec.netAmount, rec.basePaidAmount),
                        payment_note: o.payment_note,
                        discount_amount: Number(o.discount_amount || 0),
                        order_date: o.order_date,
                        delivery_date: o.delivery_date,
                        shipping_address: o.shipping_address,
                        receiver_name: o.receiver_name,
                        receiver_phone: o.receiver_phone,
                        shipping_carrier: o.shipping_carrier,
                        tracking_code: o.tracking_code,
                        shipping_fee: Number(o.shipping_fee || 0),
                        assigned_to: o.assigned_to ? { full_name: o.assigned_to.full_name } : null,
                        items: (o.items || []).map(i => ({
                            sku: i.sku,
                            product_name: i.product?.name || i.sku,
                            quantity: Number(i.quantity),
                            unit_price: Number(i.unit_price),
                            subtotal: Number(i.subtotal),
                            image_url: i.image_url || i.product?.image_url,
                            customer_description: i.product?.customer_description || '',
                            product_type: i.product?.product_type || '',
                            vat_content: i.vat_content || '',
                        })),
                    };
                }),
                orders_has_more: ordersHasMore,
                promotions: promotions.map(publicPromotion),
                watermark_image: watermarkConfig?.value || '',
                // Chỉ trả sau khi khách đã xác thực OTP; /system/company công khai không có SĐT/email.
                support: { phone: supportPhone?.value || '', email: supportEmail?.value || '' },
            };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('fetching dashboard', error);
            throw new HttpException('Lỗi server khi tải dữ liệu dashboard', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // ============================================================
    // 4. REORDER (Create new Quotation from old order)
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:reorder:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('reorder/:slug')
    async reorder(
        @Param('slug') slug: string,
        @Headers('authorization') authHeader: string,
        @Body(portalWritePipe) body: PortalReorderDto,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        const session = await this.validateSession(authHeader);
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp', HttpStatus.FORBIDDEN);
        }

        const orderId = Number(body?.order_id);
        if (!Number.isInteger(orderId) || orderId <= 0) {
            throw new BadRequestException('order_id không hợp lệ');
        }

        return runPortalWrite(
            this.salesOrderRepo.manager, ['reorder', session.customer_id], body, requestKey,
            manager => this.executeReorder(session, orderId, body, manager),
        );
    }

    private async executeReorder(session: PortalSession, orderId: number, body: PortalReorderDto, manager?: EntityManager) {
        const orders = manager?.getRepository(SalesOrder) ?? this.salesOrderRepo;
        const customers = manager?.getRepository(Customer) ?? this.customerRepo;
        try {
            // Fetch original order
            const originalOrder = await orders.findOne({
                where: { id: orderId, customer_id: session.customer_id },
                relations: ['items', 'customer'],
            });

            if (!originalOrder) {
                throw new HttpException('Không tìm thấy đơn hàng gốc', HttpStatus.NOT_FOUND);
            }

            const originalItems = originalOrder.items || [];
            let items: Array<{ sku: string; quantity: number }>;

            if (body.items !== undefined) {
                if (!Array.isArray(body.items) || body.items.length === 0) {
                    throw new BadRequestException('Vui lòng chọn ít nhất 1 sản phẩm');
                }
                items = body.items.map(reqItem => {
                    const qty = Number(reqItem?.quantity);
                    if (!Number.isFinite(qty) || qty <= 0) {
                        throw new BadRequestException('Số lượng sản phẩm phải lớn hơn 0');
                    }
                    const reqSku = typeof reqItem?.sku === 'string' ? reqItem.sku.trim() : '';
                    const reqProductId = reqItem?.product_id !== undefined && reqItem?.product_id !== null
                        ? Number(reqItem.product_id)
                        : null;

                    const origItem = originalItems.find(i =>
                        (reqSku && i.sku === reqSku) ||
                        (reqProductId !== null && Number.isInteger(reqProductId) && Number(i.product_id ?? i.product?.id) === reqProductId),
                    );
                    if (!origItem) {
                        throw new BadRequestException('Sản phẩm không thuộc đơn hàng gốc');
                    }

                    return {
                        sku: origItem.sku,
                        quantity: qty,
                    };
                });
            } else {
                if (originalItems.length === 0) {
                    throw new BadRequestException('Đơn hàng gốc không có sản phẩm');
                }
                items = originalItems.map(i => ({
                    sku: i.sku,
                    quantity: Number(i.quantity),
                }));
            }

            if (items.length > MAX_PORTAL_ITEMS || items.some(item =>
                !Number.isFinite(item.quantity) || item.quantity <= 0 || item.quantity > MAX_CUSTOM_ORDER_QUANTITY,
            )) {
                throw new BadRequestException('Số dòng hoặc số lượng sản phẩm vượt giới hạn cho phép');
            }

            const noteText = typeof body?.note === 'string' ? body.note.trim() : '';

            // SalesService prices the quotation from the current product catalog.
            const newQuotation = await this.salesService.createOrder({
                customer_id: originalOrder.customer_id,
                customer_name: originalOrder.customer?.name || originalOrder.customer_name,
                items,
                is_quotation: true,
                vat_rate: 0,
                shipping_fee: 0,
                discount_rate: 0,
                discount_amount: 0,
                note: noteText ? `Đặt lại từ đơn ${originalOrder.order_code} (Portal B2B)\nKhách ghi chú: ${noteText}` : `Đặt lại từ đơn ${originalOrder.order_code} (Portal B2B)`,
                order_source: 'B2B_PORTAL',
            }, undefined, manager);

            // Update lead history
            if (originalOrder.customer) {
                const customer = await customers.findOne({
                    where: { id: originalOrder.customer_id },
                    ...(manager ? { lock: { mode: 'pessimistic_write' } } : {}),
                });
                if (customer && customer.is_active !== false) {
                    const history = customer.history || [];
                    history.push({
                        action: 'REORDER_FROM_PORTAL',
                        timestamp: new Date(),
                        data: {
                            original_order: originalOrder.order_code,
                            new_order: newQuotation.order_code,
                        },
                    });
                    customer.history = history;
                    await customers.save(customer);
                }
            }

            return {
                success: true,
                message: 'Báo giá mới đã được tạo thành công. Đội ngũ Sales sẽ liên hệ xác nhận.',
                order_code: newQuotation.order_code,
            };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('creating reorder', error);
            throw new HttpException('Lỗi khi tạo báo giá mới', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // ============================================================
    // 5. VALIDATE TOKEN (for frontend to check if session is valid)
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:validate-token:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Get('validate-token')
    async validateToken(@Headers('authorization') authHeader: string) {
        const session = await this.validateSession(authHeader);
        const customer = await this.customerRepo.findOne({ where: { id: session.customer_id } });
        return {
            valid: true,
            slug: session.slug,
            customer: customer ? {
                id: customer.id,
                name: customer.name,
                code: customer.code,
            } : null,
        };
    }

    // ============================================================
    // 6. PROMOTION DETAIL (Products list for a promotion)
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:promotion-view:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
    @Get('promotion/:slug/:id')
    async getPromotionDetail(
        @Param('slug') slug: string,
        @Param('id') id: string,
        @Headers('authorization') authHeader: string,
    ) {
        const session = await this.validateSession(authHeader);
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp', HttpStatus.FORBIDDEN);
        }

        try {
            const { promotion, products } = await this.salesService.getPromotionWithProducts(
                Number(id),
                session.customer_id,
            );
            return { promotion: publicPromotion(promotion), products };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            throw new HttpException('Lỗi tải chi tiết khuyến mãi', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // ============================================================
    // 7. ORDER FROM PROMOTION
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:promotion-order:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('promotion/:slug/:id/order')
    async orderFromPromotion(
        @Param('slug') slug: string,
        @Param('id') id: string,
        @Headers('authorization') authHeader: string,
        @Body(portalWritePipe) body: PortalPromotionOrderDto,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        const session = await this.validateSession(authHeader);
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp', HttpStatus.FORBIDDEN);
        }

        const promotionId = Number(id);
        if (!Number.isInteger(promotionId) || promotionId <= 0) {
            throw new BadRequestException('ID khuyến mãi không hợp lệ');
        }

        if (!Array.isArray(body?.items) || body.items.length === 0) {
            throw new BadRequestException('Vui lòng chọn ít nhất 1 sản phẩm');
        }

        for (const item of body.items) {
            const qty = Number(item?.quantity);
            if (!Number.isFinite(qty) || qty <= 0) {
                throw new BadRequestException('Số lượng sản phẩm phải lớn hơn 0');
            }
            const hasSku = typeof item?.sku === 'string' && item.sku.trim().length > 0;
            const hasProductId = item?.product_id !== undefined && item?.product_id !== null && Number.isInteger(Number(item.product_id)) && Number(item.product_id) > 0;
            if (!hasSku && !hasProductId) {
                throw new BadRequestException('Thiếu thông tin sản phẩm (sku hoặc product_id)');
            }
        }

        return runPortalWrite(
            this.salesOrderRepo.manager, ['promotion', session.customer_id, promotionId], body, requestKey,
            manager => this.executePromotionOrder(session, promotionId, body, manager),
        );
    }

    private async executePromotionOrder(session: PortalSession, promotionId: number, body: PortalPromotionOrderDto, manager?: EntityManager) {
        const customers = manager?.getRepository(Customer) ?? this.customerRepo;
        try {
            // Verify promotion exists, is active, within dates, under max_uses, and eligible for this customer
            const { promotion, products } = await this.salesService.getPromotionWithProducts(
                promotionId,
                session.customer_id,
            );

            const toYmd = (d: Date | string) =>
                d instanceof Date ? toBusinessDate(d) : String(d).slice(0, 10);
            const today = todayVN();
            if (!promotion.is_active || toYmd(promotion.start_date) > today || toYmd(promotion.end_date) < today) {
                throw new BadRequestException('Chương trình khuyến mãi đã hết hạn hoặc không còn hiệu lực');
            }

            if (
                promotion.max_uses !== null &&
                promotion.max_uses !== undefined &&
                Number(promotion.used_count || 0) >= Number(promotion.max_uses)
            ) {
                throw new BadRequestException('Chương trình khuyến mãi đã hết lượt sử dụng');
            }

            const applicableProductIds = Array.isArray(promotion.applicable_product_ids)
                ? promotion.applicable_product_ids.map(Number)
                : [];

            const resolvedItems: Array<{ sku: string; quantity: number; unit_price: number }> = [];
            for (const reqItem of body.items) {
                const qty = Number(reqItem.quantity);
                const reqSku = typeof reqItem.sku === 'string' ? reqItem.sku.trim() : '';
                const reqProductId = reqItem.product_id !== undefined && reqItem.product_id !== null
                    ? Number(reqItem.product_id)
                    : null;

                if (applicableProductIds.length > 0) {
                    const matched = (products || []).find((p: any) =>
                        (reqSku && p.sku === reqSku) ||
                        (reqProductId !== null && Number(p.id) === reqProductId),
                    );
                    if (!matched) {
                        throw new BadRequestException('Sản phẩm không thuộc chương trình khuyến mãi hoặc đã ngừng kinh doanh');
                    }
                    resolvedItems.push({
                        sku: matched.sku,
                        quantity: qty,
                        unit_price: Number(matched.base_price),
                    });
                } else {
                    const prod = await this.salesService.getActiveProductForPortal({
                        sku: reqSku || undefined,
                        product_id: reqProductId ?? undefined,
                    });
                    resolvedItems.push({
                        sku: prod.sku,
                        quantity: qty,
                        unit_price: Number(prod.base_price),
                    });
                }
            }

            const totalQty = resolvedItems.reduce((sum, item) => sum + item.quantity, 0);
            const itemsSubtotal = Math.round(
                resolvedItems.reduce((sum, item) => sum + item.quantity * item.unit_price, 0),
            );

            if (promotion.min_quantity && totalQty < Number(promotion.min_quantity)) {
                throw new BadRequestException(`Số lượng tối thiểu để áp dụng khuyến mãi là ${promotion.min_quantity}`);
            }

            if (promotion.min_order_value && itemsSubtotal < Number(promotion.min_order_value)) {
                throw new BadRequestException(`Giá trị đơn hàng tối thiểu để áp dụng khuyến mãi là ${Number(promotion.min_order_value)}`);
            }

            // Calculate discount strictly from promotion config
            let discountRate = 0;
            let discountAmount = 0;
            if (promotion.discount_type === 'PERCENTAGE') {
                discountRate = Number(promotion.discount_value) || 0;
            } else if (promotion.discount_type === 'FIXED_AMOUNT') {
                discountAmount = Math.min(itemsSubtotal, Number(promotion.discount_value) || 0);
            }

            const noteText = typeof body?.note === 'string' ? body.note.trim() : '';
            const fullNote = noteText
                ? `Đặt hàng từ chương trình KM: ${promotion.name} (Portal B2B)\nKhách ghi chú: ${noteText}`
                : `Đặt hàng từ chương trình KM: ${promotion.name} (Portal B2B)`;

            // Create quotation and increment used_count atomically in transaction
            const customer = await customers.findOne({ where: { id: session.customer_id } });
            const newOrder = await this.salesService.createOrderFromPromotion(promotion.id, {
                customer_id: session.customer_id,
                customer_name: customer?.name || '',
                items: resolvedItems,
                is_quotation: true,
                discount_rate: discountRate,
                discount_amount: discountAmount,
                vat_rate: 0,
                shipping_fee: 0,
                note: fullNote,
                order_source: 'B2B_PORTAL_PROMO',
            }, manager);

            const historyCustomer = manager && customer
                ? await customers.findOne({ where: { id: customer.id }, lock: { mode: 'pessimistic_write' } })
                : customer;
            if (historyCustomer) {
                const history = historyCustomer.history || [];
                history.push({
                    action: 'ORDER_FROM_PROMOTION',
                    timestamp: new Date(),
                    data: {
                        promotion_name: promotion.name,
                        order_code: newOrder.order_code,
                    },
                });
                historyCustomer.history = history;
                await customers.save(historyCustomer);
            }

            return {
                success: true,
                message: `Báo giá ${newOrder.order_code} đã được tạo thành công từ chương trình khuyến mãi "${promotion.name}". Đội ngũ Sales sẽ liên hệ xác nhận.`,
                order_code: newOrder.order_code,
            };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('creating promotion order', error);
            throw new HttpException('Lỗi khi tạo đơn hàng từ khuyến mãi', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }
    // ============================================================
    // 8. PRODUCT STATS (For customer to check their inventory/purchases)
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:product-stats:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
    @Get('product-stats/:slug')
    async getProductStats(
        @Param('slug') slug: string,
        @Headers('authorization') authHeader: string,
        @Query('fromDate') fromDate?: string,
        @Query('toDate') toDate?: string,
    ) {
        const session = await this.validateSession(authHeader);
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp', HttpStatus.FORBIDDEN);
        }

        try {
            const qb = this.salesOrderRepo.createQueryBuilder('order')
                .leftJoinAndSelect('order.items', 'item')
                .leftJoinAndSelect('item.product', 'product')
                .where('order.customer_id = :customerId', { customerId: session.customer_id })
                .andWhere('order.status != :status', { status: 'CANCELLED' });

            if (fromDate) {
                qb.andWhere('order.order_date >= :fromDate', { fromDate: businessDateStartVN(fromDate) });
            }
            if (toDate) {
                const { operator, bound } = businessFilterEndVN(toDate);
                qb.andWhere(`order.order_date ${operator} :toDate`, { toDate: bound });
            }

            const orders = await qb.getMany();

            const productStats: Record<string, { sku: string, name: string, unit: string, image_url: string, total_quantity: number, total_value: number }> = {};

            orders.forEach(order => {
                if (order.items) {
                    order.items.forEach(item => {
                        const sku = item.sku;
                        if (!productStats[sku]) {
                            productStats[sku] = {
                                sku: sku,
                                name: item.product?.name || sku,
                                unit: item.product?.unit || 'Cái',
                                image_url: item.image_url || item.product?.image_url || '',
                                total_quantity: 0,
                                total_value: 0,
                            };
                        }
                        productStats[sku].total_quantity += Number(item.quantity) || 0;
                        productStats[sku].total_value += Number(item.subtotal) || 0;
                    });
                }
            });

            return {
                success: true,
                data: Object.values(productStats).sort((a, b) => b.total_quantity - a.total_quantity)
            };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('fetching product stats', error);
            throw new HttpException('Lỗi server khi tải thống kê sản phẩm', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    // ============================================================
    // 9. CUSTOM ORDER FROM PORTAL B2B
    // ============================================================
    @Public()
    @RequiresPackage(PackageKey.SALES)
    @RateLimit({ prefix: 'portal:custom-order:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
    @Post('custom-order/:slug')
    async createCustomOrder(
        @Param('slug') slug: string,
        @Headers('authorization') authHeader: string,
        @Body(portalWritePipe) body: PortalCustomOrderDto,
        @Headers('idempotency-key') requestKey?: string,
    ) {
        const session = await this.validateSession(authHeader);
        if (session.slug !== slug) {
            throw new HttpException('Slug không khớp', HttpStatus.FORBIDDEN);
        }

        const qty = Number(body?.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
            throw new BadRequestException('Số lượng sản phẩm phải lớn hơn 0');
        }

        validateCustomOrderQuantity(qty);

        return runPortalWrite(
            this.salesOrderRepo.manager, ['custom-order', session.customer_id], body, requestKey,
            manager => this.executeCustomOrder(session, qty, body, manager),
        );
    }

    private async executeCustomOrder(session: PortalSession, qty: number, body: PortalCustomOrderDto, manager?: EntityManager) {
        const customers = manager?.getRepository(Customer) ?? this.customerRepo;
        try {
            let pricing: CustomOrderPricingResult | undefined;
            if (typeof this.websiteService?.getWizardProducts === 'function') {
                try {
                    const config = await this.websiteService.getWizardProducts();
                    pricing = resolveCustomOrderPricing(
                        config,
                        body.category_id ?? body.category ?? '',
                        body.subcategory_id ?? body.subcategory ?? '',
                        body.selections ?? [],
                        qty,
                    );
                } catch {
                    this.logger.warn('Unable to price custom order from wizard configuration');
                }
            }
            const unitPrice = pricing?.unitPrice ?? 0;
            const serverTotalPrice = Math.round(unitPrice * qty);
            if (pricing && body.total_price != null) {
                const clientTotalPrice = Number(body.total_price);
                if (!Number.isFinite(clientTotalPrice) || Math.round(clientTotalPrice) !== serverTotalPrice) {
                    this.logger.warn(
                        `Custom order total_price mismatch for slug=${session.slug} customer_id=${session.customer_id}`,
                    );
                }
            }
            const customer = await customers.findOne({ where: { id: session.customer_id } });

            // Build description from selections (ignore any client price/modifier)
            const selections = Array.isArray(body?.selections) ? body.selections : [];
            const descLines = pricing
                ? pricing.resolvedSelections.map(s => `- ${s.stepLabel}: ${s.optionName}`)
                : selections.map(s => `- ${String(s?.step_label || s?.step_id || '')}: ${String(s?.option_name || s?.option_id || '')}`);
            const category = pricing?.matchedCategory.name ?? String(body.category || body.category_id || '').trim();
            const subcategory = pricing?.matchedSubcategory.name ?? String(body.subcategory || body.subcategory_id || '').trim();
            const clientNote = typeof body?.notes === 'string'
                ? body.notes.trim()
                : (typeof body?.note === 'string' ? body.note.trim() : '');
            const fullNote = `ĐẶT HÀNG TỰ THIẾT KẾ (B2B PORTAL)\nDanh mục: ${category} > ${subcategory}\nCấu hình:\n${descLines.join('\n')}\n\nGhi chú khách: ${clientNote || 'Không có'}`;

            // A zero-priced quotation awaits staff pricing.
            const newOrder = await this.salesService.createOrder({
                customer_id: session.customer_id,
                customer_name: customer?.name || '',
                items: [{
                    sku: 'CUSTOM-B2B',
                    quantity: qty,
                    unit_price: unitPrice,
                }],
                is_quotation: true,
                vat_rate: 0,
                shipping_fee: 0,
                discount_rate: 0,
                discount_amount: 0,
                note: fullNote,
                order_source: 'B2B_PORTAL_CUSTOM',
            }, undefined, manager);

            const historyCustomer = manager && customer
                ? await customers.findOne({ where: { id: customer.id }, lock: { mode: 'pessimistic_write' } })
                : customer;
            if (historyCustomer) {
                const history = historyCustomer.history || [];
                history.push({
                    action: 'CUSTOM_ORDER_FROM_PORTAL',
                    timestamp: new Date(),
                    data: {
                        product: subcategory,
                        order_code: newOrder.order_code,
                    },
                });
                historyCustomer.history = history;
                await customers.save(historyCustomer);
            }

            const resolvedTotalAmount = Number(newOrder?.total_amount ?? serverTotalPrice);

            return {
                success: true,
                message: `Yêu cầu báo giá tự thiết kế (${newOrder.order_code}) đã được tạo thành công. Đội ngũ Sales sẽ liên hệ xác nhận.`,
                order_code: newOrder.order_code,
                unit_price: unitPrice,
                total_amount: resolvedTotalAmount,
            };
        } catch (error) {
            if (error instanceof HttpException) throw error;
            this.logFailure('creating custom order', error);
            throw new HttpException('Lỗi khi tạo báo giá tự thiết kế', HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }
}
