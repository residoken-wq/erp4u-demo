import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import { matchesOwner, SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import { AnyPerm, Perm, RequireAnyPermission, RequirePermission } from '../auth/permissions.decorator';
import { Public } from '../auth/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PermissionCacheService } from '../auth/permission-cache.service';
// Shipping Controller - Logistics & Deliveries Management
import { Controller, Post, Get, Body, Param, Query, Req, Res, UseGuards, Optional, HttpException, HttpCode, BadRequestException, NotFoundException, Headers, Logger, UnauthorizedException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, In } from 'typeorm';
import { GhtkService, GhtkFeeDto } from './carriers/ghtk.service';
import { LalamoveService, LalamoveQuotationDto, LalamovePushOrderOptions, LALAMOVE_VIETNAM_VEHICLES } from './carriers/lalamove.service';
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { Transaction } from '../finance/transaction.entity';
import { FinanceService } from '../finance/finance.service';
import { loadOrderReceivables, orderReceivable, OrderReceivableResult, resolveOrderReturnSummaryLoader, resolveSalesReturnService } from '../finance/order-receivable';
import { Response } from 'express';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';
import { RateLimit, RateLimitGuard } from '../common/security/rate-limit';
import { webhookTokenMatches } from './webhook-token';

export const DELIVERIES_LIST_LIMIT = 500;

export interface DeliveriesSummary {
    total_count: number;
    ghtk_count: number;
    lalamove_count: number;
    other_count: number;
    total_shipping_cost: number;
    total_pick_money: number;
}

/** GHTK ghi mã -1 khi huỷ; Lalamove ghi tên trạng thái. */
const CARRIER_CANCELLED_SQL = "(d.shipping_status_id = -1 OR UPPER(COALESCE(d.shipping_status_text, '')) IN ('CANCELED', 'CANCELLED', 'REJECTED', 'EXPIRED'))";

@Controller('shipping')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['SALES', 'INVENTORY', 'FINANCE'] })
export class ShippingController {
    private readonly logger = new Logger(ShippingController.name);

    constructor(
        private readonly ghtkService: GhtkService,
        private readonly lalamoveService: LalamoveService,
        private readonly financeService: FinanceService,
        @InjectRepository(SalesDelivery)
        private readonly deliveryRepo: Repository<SalesDelivery>,
        @InjectRepository(Transaction)
        private readonly transRepo: Repository<Transaction>,
        @Optional()
        private readonly permCache?: PermissionCacheService,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
        @Optional() private readonly moduleRef?: ModuleRef,
    ) {}

    private async canViewFinance(req?: any): Promise<boolean> {
        const groupId = req?.user?.groupId ?? req?.user?.group_id;
        if (!groupId || !this.permCache) return false;
        return this.permCache.hasAny(groupId, [{ module: 'FINANCE', action: 'view' }]);
    }

    // ==========================================
    // QUẢN LÝ TẬP TRUNG DANH SÁCH VẬN ĐƠN
    // ==========================================

    private applyDeliveriesFilters(
        qb: ReturnType<Repository<SalesDelivery>['createQueryBuilder']>,
        scope: { sql: string; parameters: Record<string, any> } | null | undefined,
        filters: {
            carrier?: string;
            status?: string;
            search?: string;
            startDate?: string;
            endDate?: string;
        },
    ) {
        if (scope) qb.andWhere(scope.sql, scope.parameters);

        const { carrier, status, search, startDate, endDate } = filters;

        // Carrier filter
        if (carrier && carrier !== 'ALL') {
            const upper = carrier.toUpperCase();
            if (upper === 'GHTK') {
                qb.andWhere("(UPPER(d.shipping_carrier) LIKE '%GHTK%' OR UPPER(d.shipping_provider) = 'GHTK')");
            } else if (upper === 'LALAMOVE') {
                qb.andWhere("(UPPER(d.shipping_carrier) LIKE '%LALAMOVE%' OR UPPER(d.shipping_provider) = 'LALAMOVE')");
            } else if (upper === 'OTHER') {
                qb.andWhere("(UPPER(COALESCE(d.shipping_carrier, '')) NOT LIKE '%GHTK%' AND UPPER(COALESCE(d.shipping_carrier, '')) NOT LIKE '%LALAMOVE%' AND (d.shipping_provider IS NULL OR d.shipping_provider = 'OTHER'))");
            } else {
                qb.andWhere("UPPER(d.shipping_carrier) LIKE :carrier", { carrier: `%${upper}%` });
            }
        }

        // Status filter
        if (status && status !== 'ALL') {
            qb.andWhere('d.status = :status', { status });
        }

        // Date range filter
        if (startDate) {
            qb.andWhere('d.delivery_date >= :startDate', { startDate });
        }
        if (endDate) {
            qb.andWhere('d.delivery_date <= :endDate', { endDate });
        }

        // Search filter
        if (search && search.trim()) {
            const term = `%${search.trim().toLowerCase()}%`;
            qb.andWhere(
                '(LOWER(so.order_code) LIKE :term OR LOWER(d.code) LIKE :term OR LOWER(COALESCE(d.tracking_code, \'\')) LIKE :term OR LOWER(COALESCE(customer.name, \'\')) LIKE :term OR LOWER(COALESCE(so.customer_name, \'\')) LIKE :term OR LOWER(COALESCE(d.contact_name, \'\')) LIKE :term OR LOWER(COALESCE(d.contact_phone, \'\')) LIKE :term)',
                { term }
            );
        }
    }

    private buildDeliveryDetailQuery() {
        return this.deliveryRepo.createQueryBuilder('d')
            .leftJoinAndSelect('d.sales_order', 'so')
            .leftJoinAndSelect('so.customer', 'customer')
            .leftJoinAndSelect('so.items', 'so_items')
            .leftJoinAndSelect('so_items.product', 'product')
            .leftJoinAndSelect('d.items', 'items');
    }

    private async enrichDeliveries(
        deliveries: SalesDelivery[],
        scope: { sql: string; parameters: Record<string, any> } | null | undefined,
        allowFinance: boolean,
    ) {
        if (deliveries.length === 0) return [];

        // Load sibling deliveries for each order
        const orderIds = Array.from(new Set(deliveries.map(d => d.order_id).filter(Boolean)));
        const siblingMap: Record<number, any[]> = {};
        if (orderIds.length > 0) {
            const allSiblings = await this.deliveryRepo.find({
                where: { order_id: In(orderIds) },
                relations: ['items'],
                order: { delivery_date: 'ASC', id: 'ASC' }
            });

            for (const sib of allSiblings) {
                if (!siblingMap[sib.order_id]) {
                    siblingMap[sib.order_id] = [];
                }
                siblingMap[sib.order_id].push({
                    id: sib.id,
                    code: sib.code,
                    delivery_date: sib.delivery_date,
                    status: sib.status,
                    shipping_carrier: sib.shipping_carrier,
                    tracking_code: sib.tracking_code,
                    shipping_cost: Number(sib.shipping_cost) || 0,
                    items_count: sib.items?.length || 0,
                    total_quantity: (sib.items || []).reduce((acc, it) => acc + (Number(it.quantity) || 0), 0),
                    pick_money: Number(sib.pick_money) || 0,
                    shipping_status_text: sib.shipping_status_text
                });
            }
        }

        // Lookup payment vouchers (Phiếu chi) for these deliveries only for FINANCE:view
        const deliveryCodes = deliveries.map(d => d.code).filter(Boolean);
        const expenseMap: Record<string, { id: number; status: string; amount: number }> = {};
        if (allowFinance && deliveryCodes.length > 0) {
            const expenses = await this.transRepo.find({
                where: {
                    reference_code: In(deliveryCodes.flatMap(code => [code, 'SHIPPING-' + code])),
                    type: 'EXPENSE'
                }
            });
            for (const exp of expenses) {
                const code = deliveryCodes.includes(exp.reference_code) ? exp.reference_code : exp.reference_code.slice('SHIPPING-'.length);
                if (expenseMap[code] && exp.status === 'DRAFT') continue;
                expenseMap[code] = {
                    id: exp.id,
                    status: exp.is_accounting ? 'COMPLETED' : exp.status,
                    amount: Number(exp.amount) || 0
                };
            }
        }

        let orderBalances = new Map<SalesDelivery['sales_order'], OrderReceivableResult>();
        if (allowFinance && this.transRepo) {
            const uniqueOrders = Array.from(
                new Set(deliveries.map(d => d.sales_order).filter((so): so is SalesDelivery['sales_order'] => Boolean(so?.order_code))),
            );
            if (uniqueOrders.length > 0) {
                orderBalances = await loadOrderReceivables(
                    uniqueOrders,
                    this.transRepo,
                    resolveOrderReturnSummaryLoader(resolveSalesReturnService(this.moduleRef)),
                );
            }
        }

        // Format and enrich each delivery
        return deliveries.map(d => {
            const so = d.sales_order;
            const customer = so?.customer;
            const showCustomerDetails = customer && matchesOwner(scope ?? null, customer);
            const rec = so ? orderBalances.get(so) : undefined;
            const orderTotalAmount = Number(so?.total_amount) || 0;
            const orderPaidAmount = rec ? rec.paidAmount : (Number(so?.paid_amount) || 0);
            const orderNetAmount = rec ? rec.netAmount : orderTotalAmount;
            const orderRemainingAmount = rec
                ? rec.remaining
                : orderReceivable(orderTotalAmount, orderPaidAmount).remaining;

            // Map delivery items with product info from sales_order.items
            const mappedItems = (d.items || []).map(di => {
                const matchedSoItem = so?.items?.find(soi => soi.sku === di.sku);
                return {
                    id: di.id,
                    sku: di.sku,
                    quantity: Number(di.quantity) || 0,
                    product_name: matchedSoItem?.product?.name || (matchedSoItem as any)?.vat_content || di.sku,
                    unit: matchedSoItem?.product?.unit || 'Bộ',
                    unit_price: Number(matchedSoItem?.unit_price) || 0,
                    order_quantity: Number(matchedSoItem?.quantity) || 0
                };
            });

            const allOrderDeliveries = siblingMap[d.order_id] || [];
            const otherDeliveries = allOrderDeliveries.filter(x => x.id !== d.id);

            const expInfo = expenseMap[d.code];
            const hasShippingCost = Number(d.shipping_cost) > 0;
            const expenseStatus = expInfo ? expInfo.status : (hasShippingCost && d.is_freeship ? 'UNCREATED' : 'NONE');

            return {
                id: d.id,
                code: d.code,
                order_id: d.order_id,
                order_code: so?.order_code || '',
                customer_id: scope && !showCustomerDetails ? undefined : customer?.id || so?.customer_id,
                customer_name: customer?.name || so?.customer_name || 'Quý khách',
                customer_phone: d.contact_phone || (showCustomerDetails ? customer.phone : null) || so?.receiver_phone || so?.contact_phone || '',
                customer_address: d.delivery_address || (showCustomerDetails ? customer.address : null) || so?.shipping_address || '',
                contact_name: d.contact_name || so?.receiver_name || customer?.name || '',
                contact_phone: d.contact_phone || so?.receiver_phone || (showCustomerDetails ? customer.phone : null) || '',
                delivery_date: d.delivery_date,
                created_at: d.created_at,
                status: d.status,
                email_sent: d.email_sent,
                note: d.note,
                attachments: d.attachments,
                shipping_carrier: d.shipping_carrier || 'Chành xe / Nội bộ',
                shipping_provider: d.shipping_provider,
                tracking_code: d.tracking_code || '',
                shipping_cost: Number(d.shipping_cost) || 0,
                pick_money: Number(d.pick_money) || 0,
                is_freeship: d.is_freeship,
                weight_gram: d.weight_gram,
                package_count: d.package_count || 1,
                package_length: d.package_length,
                package_width: d.package_width,
                package_height: d.package_height,
                packing_spec_name: d.packing_spec_name,
                shipping_status_id: d.shipping_status_id,
                shipping_status_text: d.shipping_status_text,
                shipping_metadata: d.shipping_metadata,
                shipping_legs: d.shipping_legs,
                delivery_notice: d.delivery_notice,
                ...(allowFinance ? {
                    expense_id: expInfo?.id || null,
                    expense_status: expenseStatus,
                    order_paid_amount: orderPaidAmount,
                    order_net_amount: orderNetAmount,
                    order_remaining_amount: orderRemainingAmount,
                } : {}),
                order_status: so?.status,
                order_total_amount: orderTotalAmount,
                items: mappedItems,
                sibling_deliveries: otherDeliveries,
                all_order_deliveries: allOrderDeliveries,
            };
        });
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['INVENTORY', 'can_view'])
    @Get('deliveries')
    async getAllDeliveries(
        @Query('carrier') carrier?: string,
        @Query('status') status?: string,
        @Query('search') search?: string,
        @Query('startDate') startDate?: string,
        @Query('endDate') endDate?: string,
        @Req() req?: any,
        @Query('limit_mode') limitMode?: string,
    ) {
        const scope = await this.ownerScope?.predicate(req?.user, 'so');
        const filters = { carrier, status, search, startDate, endDate };
        const isLimitMode = limitMode === '1' || limitMode === 'true';

        if (isLimitMode) {
            const summaryQb = this.deliveryRepo.createQueryBuilder('d')
                .leftJoin('d.sales_order', 'so')
                .leftJoin('so.customer', 'customer');
            this.applyDeliveriesFilters(summaryQb, scope, filters);
            const rawSummary = await summaryQb
                .select('COUNT(d.id)', 'total_count')
                .addSelect(
                    "COUNT(CASE WHEN UPPER(COALESCE(d.shipping_carrier, '')) LIKE '%GHTK%' OR d.shipping_provider = 'GHTK' THEN 1 END)",
                    'ghtk_count',
                )
                .addSelect(
                    "COUNT(CASE WHEN UPPER(COALESCE(d.shipping_carrier, '')) LIKE '%LALAMOVE%' OR d.shipping_provider = 'LALAMOVE' THEN 1 END)",
                    'lalamove_count',
                )
                .addSelect(
                    "COUNT(CASE WHEN UPPER(COALESCE(d.shipping_carrier, '')) NOT LIKE '%GHTK%' AND UPPER(COALESCE(d.shipping_carrier, '')) NOT LIKE '%LALAMOVE%' THEN 1 END)",
                    'other_count',
                )
                // Vận đơn đã huỷ vẫn nằm trong danh sách nhưng không còn cước phải trả hay tiền thu hộ.
                .addSelect(`COALESCE(SUM(CASE WHEN ${CARRIER_CANCELLED_SQL} THEN 0 ELSE COALESCE(d.shipping_cost, 0) END), 0)`, 'total_shipping_cost')
                .addSelect(`COALESCE(SUM(CASE WHEN ${CARRIER_CANCELLED_SQL} THEN 0 ELSE COALESCE(d.pick_money, 0) END), 0)`, 'total_pick_money')
                .getRawOne();

            const summary: DeliveriesSummary = {
                total_count: Number(rawSummary?.total_count) || 0,
                ghtk_count: Number(rawSummary?.ghtk_count) || 0,
                lalamove_count: Number(rawSummary?.lalamove_count) || 0,
                other_count: Number(rawSummary?.other_count) || 0,
                total_shipping_cost: Number(rawSummary?.total_shipping_cost) || 0,
                total_pick_money: Number(rawSummary?.total_pick_money) || 0,
            };

            const idQb = this.deliveryRepo.createQueryBuilder('d')
                .leftJoin('d.sales_order', 'so')
                .leftJoin('so.customer', 'customer');
            this.applyDeliveriesFilters(idQb, scope, filters);
            const idRows = await idQb
                .select('d.id', 'id')
                // Cùng thứ tự với bản đủ: ngày giao, rồi thời gian tạo, rồi id.
                .orderBy('d.delivery_date', 'DESC')
                .addOrderBy('d.created_at', 'DESC')
                .addOrderBy('d.id', 'DESC')
                .limit(DELIVERIES_LIST_LIMIT + 1)
                .getRawMany();

            const truncated = idRows.length > DELIVERIES_LIST_LIMIT;
            const pageIds = (truncated ? idRows.slice(0, DELIVERIES_LIST_LIMIT) : idRows)
                .map((row: any) => Number(row.id))
                .filter(Boolean);

            let deliveries: SalesDelivery[] = [];
            if (pageIds.length > 0) {
                const detailQb = this.buildDeliveryDetailQuery()
                    .where('d.id IN (:...pageIds)', { pageIds });
                // Áp lại phạm vi + bộ lọc khi đọc chi tiết (như bản đủ), phòng dữ liệu đổi giữa hai lần đọc.
                this.applyDeliveriesFilters(detailQb, scope, filters);
                deliveries = await detailQb
                    .orderBy('d.delivery_date', 'DESC')
                    .addOrderBy('d.created_at', 'DESC')
                    .addOrderBy('d.id', 'DESC')
                    .getMany();
            }

            const allowFinance = await this.canViewFinance(req);
            const items = await this.enrichDeliveries(deliveries, scope, allowFinance);
            return {
                items,
                truncated,
                limit: DELIVERIES_LIST_LIMIT,
                summary,
            };
        }

        const qb = this.buildDeliveryDetailQuery();
        this.applyDeliveriesFilters(qb, scope, filters);

        qb.orderBy('d.delivery_date', 'DESC')
          .addOrderBy('d.created_at', 'DESC')
          .addOrderBy('d.id', 'DESC');

        const deliveries = await qb.getMany();
        const allowFinance = await this.canViewFinance(req);
        const enriched = await this.enrichDeliveries(deliveries, scope, allowFinance);

        // Compute summary statistics
        const stats: DeliveriesSummary = {
            total_count: enriched.length,
            ghtk_count: enriched.filter(d => (d.shipping_carrier || '').toUpperCase().includes('GHTK') || d.shipping_provider === 'GHTK').length,
            lalamove_count: enriched.filter(d => (d.shipping_carrier || '').toUpperCase().includes('LALAMOVE') || d.shipping_provider === 'LALAMOVE').length,
            other_count: enriched.filter(d => !(d.shipping_carrier || '').toUpperCase().includes('GHTK') && !(d.shipping_carrier || '').toUpperCase().includes('LALAMOVE')).length,
            total_shipping_cost: enriched.reduce((sum, d) => sum + (Number(d.shipping_cost) || 0), 0),
            total_pick_money: enriched.reduce((sum, d) => sum + (Number(d.pick_money) || 0), 0)
        };

        return {
            data: enriched,
            stats
        };
    }

    // ==========================================
    // CẤU HÌNH GHTK
    // ==========================================

    @Perm('SYSTEM', 'view')
    @Get('config')
    async getConfig() {
        const cfg = await this.ghtkService.getConfig();
        return {
            webhookTokenConfigured: !!(await this.ghtkService.getWebhookToken()),
            apiUrl: cfg.apiUrl,
            isConfigured: !!cfg.token,
            isSandbox: cfg.isSandbox,
            partnerCode: cfg.partnerCode || '',
            maskedToken: cfg.token ? `${cfg.token.slice(0, 6)}...${cfg.token.slice(-4)}` : '',
            hasToken: !!cfg.token,
            defaultPickAddressId: cfg.defaultPickAddressId || '',
            defaultPickOption: cfg.defaultPickOption || 'cod',
        };
    }

    @Perm('SYSTEM', 'update')
    @Post('config')
    @RequirePermission('SYSTEM', 'can_update')
    async saveConfig(@Body() body: Parameters<GhtkService['saveConfig']>[0]) {
        return this.ghtkService.saveConfig(body);
    }

    @Perm('SYSTEM', 'update')
    @Post('test-connection')
    @RequirePermission('SYSTEM', 'can_update')
    async testConnection(@Body() body: any) {
        return this.ghtkService.testConnection(body);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['INVENTORY', 'can_view'])
    @Post('ghtk/parse-address')
    async parseAddress(@Body('address') address: string) {
        return this.ghtkService.parseAddress(address);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('ghtk/pick-addresses')
    async getPickAddresses() {
        return this.ghtkService.getPickAddresses();
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['INVENTORY', 'can_view'])
    @Post('ghtk/estimate-fee')
    async estimateFee(@Body() body: GhtkFeeDto) {
        return this.ghtkService.calculateFee(body);
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @Post('delivery/:deliveryId/push-ghtk')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async pushDeliveryToGhtk(
        @Param('deliveryId') deliveryId: string,
        @Body() options: any,
    ) {
        return this.ghtkService.pushDeliveryToGhtk(Number(deliveryId), options);
    }

    @AnyPerm(['SALES', 'update'], ['INVENTORY', 'update'])
    @RequireAnyPermission(['SALES', 'can_update'], ['INVENTORY', 'can_update'])
    @Post('delivery/:deliveryId/cancel-ghtk')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async cancelGhtkOrder(@Param('deliveryId') deliveryId: string) {
        return this.ghtkService.cancelGhtkOrder(Number(deliveryId));
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/tracking')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async getTracking(@Param('deliveryId') deliveryId: string) {
        return this.ghtkService.getTracking(Number(deliveryId));
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/label')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async getLabelUrl(
        @Param('deliveryId') deliveryId: string,
        @Query('pageSize') pageSize: string = 'A6',
        @Query('format') format: string,
        @Res() res: Response,
    ) {
        const id = Number(deliveryId);
        const reqAccept = (res.req?.headers?.accept || '').toLowerCase();
        const wantsJson = (format === 'json') || (reqAccept.includes('application/json') && format !== 'pdf' && format !== 'stream');

        // Nếu client gọi API dạng JSON (tương thích ngược với frontend cũ gọi api.get() đợi { url: ... })
        if (wantsJson) {
            const url = await this.ghtkService.getLabelUrl(id, pageSize);
            return res.json({ url });
        }

        // Nếu mở trực tiếp trong tab trình duyệt, stream file PDF ra tab
        return this.streamLabelPdf(id, pageSize, res);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/print-label')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async printLabel(
        @Param('deliveryId') deliveryId: string,
        @Query('pageSize') pageSize: string = 'A6',
        @Res() res: Response,
    ) {
        return this.streamLabelPdf(Number(deliveryId), pageSize, res);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/label-pdf')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async printLabelPdf(
        @Param('deliveryId') deliveryId: string,
        @Query('pageSize') pageSize: string = 'A6',
        @Res() res: Response,
    ) {
        return this.streamLabelPdf(Number(deliveryId), pageSize, res);
    }

    private async streamLabelPdf(deliveryId: number, pageSize: string, res: Response) {
        try {
            const file = await this.ghtkService.getLabelBuffer(deliveryId, pageSize || 'A6');
            res.setHeader('Content-Type', file.contentType);
            if (!file.isHtml) {
                res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
            }
            res.setHeader('Content-Length', file.buffer.length);
            return res.send(file.buffer);
        } catch (err: any) {
            const msg = err.message || 'Không thể tải nhãn in từ hãng GHTK';
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            return res.status(err instanceof HttpException ? err.getStatus() : 200).send(this.ghtkService.renderErrorHtml(String(deliveryId), msg));
        }
    }

    @Public()
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'shipping:webhook:ghtk:ip', maxGetter: () => 300, windowMsGetter: () => 60000 })
    @Post('webhook/ghtk')
    @HttpCode(200)
    async handleGhtkWebhook(
        @Body() body: any,
        @Headers('x-webhook-token') headerToken?: string,
        @Query('token') queryToken?: string,
    ) {
        const expected = await this.ghtkService.getWebhookToken();
        if (!webhookTokenMatches(expected, headerToken ?? queryToken)) {
            this.logger.warn('Rejected GHTK callback authentication');
            throw new UnauthorizedException();
        }
        return this.ghtkService.handleWebhook(body);
    }

    // ==========================================
    // CẤU HÌNH & TÍCH HỢP LALAMOVE API v3
    // ==========================================

    @Perm('SYSTEM', 'view')
    @Get('lalamove/config')
    async getLalamoveConfig() {
        const cfg = await this.lalamoveService.getConfig();
        return {
            webhookTokenConfigured: !!(await this.lalamoveService.getWebhookToken()),
            apiUrl: cfg.apiUrl,
            isConfigured: !!(cfg.apiKey && cfg.apiSecret),
            isSandbox: cfg.isSandbox,
            market: cfg.market,
            hasApiKey: !!cfg.apiKey,
            hasApiSecret: !!cfg.apiSecret,
            maskedApiKey: cfg.apiKey ? `${cfg.apiKey.slice(0, 6)}...${cfg.apiKey.slice(-4)}` : '',
            maskedApiSecret: cfg.apiSecret ? `${cfg.apiSecret.slice(0, 4)}...${cfg.apiSecret.slice(-4)}` : '',
            defaultPickAddress: cfg.defaultPickAddress,
            defaultPickLat: cfg.defaultPickLat,
            defaultPickLng: cfg.defaultPickLng,
            defaultSenderName: cfg.defaultSenderName,
            defaultSenderPhone: cfg.defaultSenderPhone,
            supportedVehicles: LALAMOVE_VIETNAM_VEHICLES,
        };
    }

    @Perm('SYSTEM', 'update')
    @Post('lalamove/config')
    @RequirePermission('SYSTEM', 'can_update')
    async saveLalamoveConfig(@Body() body: Parameters<LalamoveService['saveConfig']>[0]) {
        return this.lalamoveService.saveConfig(body);
    }

    @Perm('SYSTEM', 'update')
    @Post('lalamove/test-connection')
    @RequirePermission('SYSTEM', 'can_update')
    async testLalamoveConnection(@Body() body: any) {
        return this.lalamoveService.testConnection(body);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('lalamove/vehicles')
    getLalamoveVehicles() {
        return LALAMOVE_VIETNAM_VEHICLES;
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['INVENTORY', 'can_view'])
    @Post('lalamove/geocode')
    async geocodeLalamoveAddress(@Body('address') address: string) {
        return this.lalamoveService.geocodeAddressDetailed(address);
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @RequireAnyPermission(['SALES', 'can_create'], ['INVENTORY', 'can_create'])
    @Post('lalamove/quotation')
    async getLalamoveQuotation(@Body() body: LalamoveQuotationDto) {
        return this.lalamoveService.getQuotation(body);
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @RequireAnyPermission(['SALES', 'can_create'], ['INVENTORY', 'can_create'])
    @Post('lalamove/estimate-fee')
    async estimateLalamoveFee(@Body() body: any) {
        return this.lalamoveService.estimateFee(body);
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @Post('delivery/:deliveryId/push-lalamove')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async pushDeliveryToLalamove(
        @Param('deliveryId') deliveryId: string,
        @Body() options: LalamovePushOrderOptions,
    ) {
        return this.lalamoveService.pushDeliveryToLalamove(Number(deliveryId), options);
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @Post('delivery/:deliveryId/sync-lalamove')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async syncLalamoveStatus(@Param('deliveryId') deliveryId: string) {
        return this.lalamoveService.syncDeliveryStatus(Number(deliveryId));
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @Post('delivery/:deliveryId/sync-carrier')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async syncCarrierStatus(@Param('deliveryId') deliveryId: string) {
        const id = Number(deliveryId);
        const delivery = await this.deliveryRepo.findOne({ where: { id } });
        if (!delivery) {
            return { success: false, message: `Không tìm thấy phiếu xuất kho #${deliveryId}` };
        }

        const isGhtk = (delivery.shipping_carrier || '').toUpperCase().includes('GHTK') || delivery.shipping_provider === 'GHTK';
        const isLalamove = (delivery.shipping_carrier || '').toUpperCase().includes('LALAMOVE') || delivery.shipping_provider === 'LALAMOVE';

        if (isLalamove) {
            return this.lalamoveService.syncDeliveryStatus(id);
        } else if (isGhtk) {
            return this.ghtkService.syncDeliveryStatus(id);
        } else {
            return {
                success: true,
                message: `Đơn vị vận chuyển "${delivery.shipping_carrier || 'Nội bộ'}": Trạng thái phiếu hiện tại là ${delivery.status}`,
                status: delivery.shipping_status_text || delivery.status
            };
        }
    }

    @Perm('FINANCE', 'create')
    @RequirePermission('FINANCE', 'can_create')
    @Post('delivery/:deliveryId/create-expense')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async createDeliveryExpense(
        @Param('deliveryId') deliveryId: string,
        @Body() body?: any,
    ) {
        return this.financeService.createOrUpdateDeliveryShippingExpense(Number(deliveryId), body);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/lalamove-order/:orderId')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async getLalamoveOrderDetails(
        @Param('deliveryId') deliveryId: string,
        @Param('orderId') orderId: string,
    ) {
        const delivery = await this.getDeliveryForLalamoveDetails(deliveryId);
        const trackingCode = this.getLalamoveTrackingCode(delivery);
        if (!trackingCode || trackingCode !== orderId) {
            throw new NotFoundException('Không tìm thấy đơn Lalamove trên phiếu giao');
        }
        return this.lalamoveService.getOrderDetails(trackingCode);
    }

    @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'])
    @Get('delivery/:deliveryId/lalamove-driver/:driverId')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async getLalamoveDriverDetails(
        @Param('deliveryId') deliveryId: string,
        @Param('driverId') driverId: string,
    ) {
        const delivery = await this.getDeliveryForLalamoveDetails(deliveryId);
        const trackingCode = this.getLalamoveTrackingCode(delivery);
        if (!trackingCode) {
            throw new BadRequestException('Phiếu giao chưa có mã vận đơn Lalamove');
        }
        return this.lalamoveService.getDriverDetails(trackingCode, driverId);
    }

    private async getDeliveryForLalamoveDetails(deliveryId: string) {
        const id = Number(deliveryId);
        const delivery = Number.isSafeInteger(id) && id > 0
            ? await this.deliveryRepo.findOne({ where: { id } })
            : null;
        if (!delivery) {
            throw new NotFoundException('Không tìm thấy phiếu giao');
        }
        const soStatus = delivery.sales_order?.status
            ?? (delivery.order_id && this.deliveryRepo.manager
                ? (await this.deliveryRepo.manager.findOne<any>('SalesOrder', { where: { id: delivery.order_id } }))?.status
                : undefined);
        if (soStatus === 'CANCELLED') {
            throw new BadRequestException('Đơn bán đã hủy.');
        }
        return delivery;
    }

    private getLalamoveTrackingCode(delivery: SalesDelivery) {
        const isLalamove = delivery.shipping_provider === 'LALAMOVE'
            || (delivery.shipping_carrier || '').toUpperCase().includes('LALAMOVE');
        return isLalamove ? delivery.tracking_code : undefined;
    }

    @AnyPerm(['SALES', 'create'], ['INVENTORY', 'create'])
    @Post('delivery/:deliveryId/lalamove-priority-fee')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async addLalamovePriorityFee(
        @Param('deliveryId') deliveryId: string,
        @Body('priorityFee') priorityFee: number,
    ) {
        return this.lalamoveService.addPriorityFee(Number(deliveryId), Number(priorityFee));
    }

    @AnyPerm(['SALES', 'update'], ['INVENTORY', 'update'])
    @RequireAnyPermission(['SALES', 'can_update'], ['INVENTORY', 'can_update'])
    @Post('delivery/:deliveryId/cancel-lalamove')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    async cancelLalamoveOrder(@Param('deliveryId') deliveryId: string) {
        return this.lalamoveService.cancelOrder(Number(deliveryId));
    }

    @Public()
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'shipping:webhook:lalamove:ip', maxGetter: () => 300, windowMsGetter: () => 60000 })
    @Get('webhook/lalamove')
    @HttpCode(200)
    async verifyLalamoveWebhook() {
        return { success: true, message: 'Lalamove Webhook endpoint is active' };
    }

    @Public()
    @UseGuards(RateLimitGuard)
    @RateLimit({ prefix: 'shipping:webhook:lalamove:ip', maxGetter: () => 300, windowMsGetter: () => 60000 })
    @Post('webhook/lalamove')
    @HttpCode(200)
    async handleLalamoveWebhook(
        @Body() body: any,
        @Headers('x-webhook-token') headerToken?: string,
        @Query('token') queryToken?: string,
    ) {
        const expected = await this.lalamoveService.getWebhookToken();
        if (!webhookTokenMatches(expected, headerToken ?? queryToken)) {
            this.logger.warn('Rejected Lalamove callback authentication');
            throw new UnauthorizedException();
        }
        return this.lalamoveService.handleWebhook(body);
    }
}
