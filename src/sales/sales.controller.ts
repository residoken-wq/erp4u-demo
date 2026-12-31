import { todayVN } from '../common/business-date';
import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import { Controller, Post, Get, Put, Delete, Body, Param, ParseIntPipe, Query, Req, UseGuards, Optional, Inject, Res, HttpCode, ForbiddenException, BadRequestException } from '@nestjs/common';
import { Response } from 'express';
import { SalesService } from './sales.service';
import { parseSalesPageQuery } from './sales-page';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, RequireAnyPermission, Perm, AnyPerm } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { getRequestClientIp } from '../common/utils/client-ip.util';
import { hasPermission } from '../auth/rbac-assert.helper';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { CostVisible } from '../auth/cost-visibility';
import { PosCheckoutDto } from './dto/pos-checkout.dto';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { canSeeBooking, stripBookingFields } from '../products/booking-visibility.helper';

@Controller('sales')
@RequiresPackage(PackageKey.SALES)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['SALES', 'FINANCE'] })
export class SalesController {
    constructor(
        private readonly s: SalesService,
        @Optional() private readonly permCache?: PermissionCacheService,
        @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
    ) { }

    private async sanitizeBooking<T>(req: any, data: T): Promise<T> {
        if (!data) return data;
        return (await canSeeBooking(req?.user, this.entitlements, this.permCache)) ? data : stripBookingFields(data);
    }

    // ============================================================
    // 1. CÁC API TĨNH (STATIC ROUTES) - ĐẶT LÊN ĐẦU ĐỂ TRÁNH CONFLICT
    // ============================================================

    @Perm('SALES', 'create')
    @Post('pos/checkout')
    @RequirePermission('SALES', 'can_create')
    posCheckout(@Body() body: PosCheckoutDto, @Req() req: any) {
        const clientRequestId = (req.headers['x-client-request-id'] as string) || body.client_request_id;
        return this.s.posCheckout(body, req.user, clientRequestId);
    }

    @Perm('SALES', 'create')
    @Post('price-lists')
    @RequirePermission('SALES', 'can_create')
    createPriceList(@Body() body: any) { return this.s.createPriceList(body); }

    @Perm('SALES', 'view')
    @Get('price-lists')
    @RequirePermission('SALES', 'can_view')
    getAllPriceLists() { return this.s.getAllPriceLists(); }

    @Perm('SALES', 'create')
    @Post('price-lists/:id/rules')
    @RequirePermission('SALES', 'can_create')
    createRule(@Param('id') id: number, @Body() body: any) { return this.s.createPriceListRule(id, body); }

    @Perm('SALES', 'view')
    @Get('price-lists/:id/rules')
    getRules(@Param('id') id: number) { return this.s.getPriceListRules(id); }

    @Perm('SALES', 'view')
    @Get('validate-price')
    async validatePrice(@Query('sku') sku: string, @Query('unitPrice') unitPrice: number, @Query('userId') userId: number) {
        return this.s.validatePriceAgainstPriceList(sku, Number(unitPrice), Number(userId));
    }

    @Perm('SALES', 'view')
    @Get('samples/all')
    getAllSamples(@Req() req?: any) { return this.s.getAllSamples(req?.user ?? null); }

    // --- ĐƠN LỖI HIỆU ỨNG SAU TẠO (checklist/nhật ký/thông báo) ---
    @Perm('SALES', 'view')
    @Get('post-create/attention')
    @RequirePermission('SALES', 'can_view')
    listPostCreateAttention(@Req() req?: any) {
        return this.s.listPostCreateAttentionOrders(req?.user ?? null);
    }

    @Perm('SALES', 'update')
    @Post(':id/post-create/retry')
    @HttpCode(200)
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_update')
    retryPostCreate(@Param('id', ParseIntPipe) id: number) {
        return this.s.retryPostCreateOrderEffects(id);
    }

    // --- ANALYTICS DASHBOARD ---
    @Perm('SALES', 'view')
    @Get('analytics')
    @RequirePermission('SALES', 'can_view')
    async getAnalytics(@Query() query: any, @Req() req: any) {
        const includeReceivables = await hasPermission(req?.user, this.permCache, 'FINANCE', 'view');
        const analytics = await this.s.getAnalyticsDashboard({
            startDate: query.startDate,
            endDate: query.endDate,
            assignedToId: query.assignedToId ? Number(query.assignedToId) : undefined,
            productType: query.productType,
        }, req?.user ?? null);
        if (includeReceivables) return analytics;
        const { accountsReceivable, ...visibleAnalytics } = analytics;
        return visibleAnalytics;
    }

    @Perm('SALES', 'update')
    @Post('analytics/push-reminder')
    @RequirePermission('SALES', 'can_update')
    pushReminder(@Body() body: any) {
        return this.s.sendPushReminder(body);
    }

    // --- SALES TARGETS ---
    @Perm('SALES', 'view')
    @Get('targets')
    @RequirePermission('SALES', 'can_view')
    getTargets(@Query('year') year: number) {
        return this.s.getTargets(Number(year) || Number(todayVN().slice(0, 4)));
    }

    @Perm('SALES', 'update')
    @Post('targets')
    @RequirePermission('SALES', 'can_update')
    upsertTarget(@Body() body: any) {
        return this.s.upsertTarget(body);
    }

    // --- PROMOTIONS ---
    @Perm('SALES', 'view')
    @Get('promotions')
    getAllPromotions() { return this.s.getAllPromotions(); }

    @Perm('SALES', 'view')
    @Get('promotions/active')
    getActivePromotions() { return this.s.getActivePromotions(); }

    @Perm('SALES', 'view')
    @Get('promotions/for-customer/:customerId')
    @RequireSalesOwnerScope({ resource: 'customer', param: 'customerId' })
    getPromotionsForCustomer(@Param('customerId') customerId: number) {
        return this.s.getActivePromotionsForCustomer(Number(customerId));
    }

    @Perm('SALES', 'create')
    @Post('promotions')
    @RequirePermission('SALES', 'can_create')
    createPromotion(@Body() body: any) { return this.s.createPromotion(body); }

    @Perm('SALES', 'update')
    @Put('promotions/:id')
    @RequirePermission('SALES', 'can_update')
    updatePromotion(@Param('id') id: number, @Body() body: any) {
        return this.s.updatePromotion(Number(id), body);
    }

    @Perm('SALES', 'delete')
    @Delete('promotions/:id')
    @RequirePermission('SALES', 'can_delete')
    deletePromotion(@Param('id') id: number) {
        return this.s.deletePromotion(Number(id));
    }

    // ============================================================
    // 2. CÁC API CON (SUB-RESOURCES)
    // ============================================================

    @Perm('SALES', 'view')
    @Get(':id/comments')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    getComments(@Param('id') id: number, @Req() req: any) { return this.s.getComments(id, req.user); }

    @Perm('SALES', 'create')
    @Post(':id/comment')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    addComment(@Param('id') id: number, @Body() body: any, @Req() req: any) {
        return this.s.addStaffComment(Number(id), body, req.user);
    }

    @Perm('SALES', 'update')
    @Put('comment/:id')
    @RequireSalesOwnerScope({ resource: 'comment', param: 'id' })
    updateComment(@Param('id') id: number, @Body() body: any, @Req() req: any) {
        return this.s.updateStaffComment(Number(id), body?.content, req.user);
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post('comment/:id/toggle')
    @RequireSalesOwnerScope({ resource: 'comment', param: 'id' })
    toggleComment(@Param('id') id: number, @Req() req: any) {
        return this.s.toggleCommentVisibility(Number(id), req.user);
    }

    @Perm('SALES', 'delete')
    @Delete('comment/:id')
    @RequireSalesOwnerScope({ resource: 'comment', param: 'id' })
    softDeleteComment(@Param('id') id: number, @Req() req: any) {
        return this.s.softDeleteStaffComment(Number(id), req.user);
    }

    @Perm('SALES', 'view')
    @Get(':id/activities')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    getActivities(@Param('id') id: number) {
        return this.s.getActivities(id);
    }

    @Perm('SALES', 'view')
    @Get(':id/deliveries')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    getDeliveries(@Param('id') id: number) { return this.s.getDeliveryHistory(id); }

    @Perm('SALES', 'create')
    @Post(':id/delivery')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    createDelivery(@Param('id') id: number, @Body() b: any) { return this.s.createDelivery(id, b); }

    @Perm('SALES', 'update')
    @Put('delivery/:deliveryId')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    updateDelivery(@Param('deliveryId') deliveryId: number, @Body() b: any) { return this.s.updateDelivery(deliveryId, b); }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post('delivery/:deliveryId/approve')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    approveDelivery(@Param('deliveryId', ParseIntPipe) id: number) { return this.s.approveDelivery(id); }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Get('delivery/:deliveryId/email/preview')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    previewDeliveryEmail(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
        return this.s.previewDeliveryEmail(deliveryId);
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post('delivery/:deliveryId/email')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    sendDeliveryEmail(@Param('deliveryId', ParseIntPipe) deliveryId: number) {
        return this.s.sendDeliveryEmail(deliveryId);
    }

    @AnyPerm(['SALES', 'view'], ['FINANCE', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['FINANCE', 'can_view'])
    @Get(':code/payments')
    @RequireSalesOwnerScope({ resource: 'order', param: 'code', lookup: 'code' })
    getPayments(@Param('code') code: string, @Req() req?: any) { return this.s.getPaymentHistory(code, req?.user ?? null, !req?.hasGroupPermission?.('FINANCE', 'can_view')); }

    @AnyPerm(['SALES', 'view'], ['FINANCE', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['FINANCE', 'can_view'])
    @Get(':code/payment-history')
    @RequireSalesOwnerScope({ resource: 'order', param: 'code', lookup: 'code' })
    getPaymentHistory(@Param('code') code: string, @Req() req?: any) { return this.s.getPaymentHistory(code, req?.user ?? null, !req?.hasGroupPermission?.('FINANCE', 'can_view')); }

    @AnyPerm(['SALES', 'view'], ['FINANCE', 'view'])
    @RequireAnyPermission(['SALES', 'can_view'], ['FINANCE', 'can_view'])
    @Get(':code/payment-summary')
    @RequireSalesOwnerScope({ resource: 'order', param: 'code', lookup: 'code' })
    getPaymentSummary(@Param('code') code: string) { return this.s.getPaymentSummary(code); }

    // --- EASYINVOICE APIS ---
    @AnyPerm(['SALES', 'update'], ['FINANCE', 'update'])
    @Post(':id/issue-vat-invoice')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequireAnyPermission(['SALES', 'can_update'], ['FINANCE', 'can_update'])
    issueVatInvoice(@Param('id') id: number, @Body() body?: { items?: any[] }) {
        return this.s.issueVatInvoice(Number(id), body);
    }

    @Perm('SALES', 'view')
    @Get(':id/vat-invoice-status')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_view')
    getVatInvoiceStatus(@Param('id') id: number, @Query('ikey') ikey?: string) {
        return this.s.getVatInvoiceStatus(Number(id), ikey);
    }

    @AnyPerm(['SALES', 'update'], ['FINANCE', 'update'])
    @Post(':id/vat-invoice-status/sync')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequireAnyPermission(['SALES', 'can_update'], ['FINANCE', 'can_update'])
    syncVatInvoiceStatus(@Param('id') id: number, @Query('ikey') ikey?: string) {
        return this.s.syncVatInvoiceStatus(Number(id), ikey);
    }

    @Perm('SALES', 'view')
    @Get(':id/vat-invoice-preview')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_view')
    previewVatInvoice(@Param('id') id: number, @Query('ikey') ikey?: string) {
        return this.s.previewVatInvoice(Number(id), ikey);
    }

    @AnyPerm(['SALES', 'update'], ['FINANCE', 'update'])
    @Post(':id/vat-invoice-email')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequireAnyPermission(['SALES', 'can_update'], ['FINANCE', 'can_update'])
    sendVatInvoiceEmail(@Param('id') id: number, @Body() body: { email: string; ikey?: string }) {
        return this.s.sendVatInvoiceEmail(Number(id), body.email, body.ikey);
    }

    @AnyPerm(['SALES', 'delete'], ['FINANCE', 'delete'])
    @Delete(':id/vat-invoice/:ikey')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequireAnyPermission(['SALES', 'can_delete'], ['FINANCE', 'can_delete'])
    deleteDraftVatInvoice(@Param('id') id: number, @Param('ikey') ikey: string) {
        return this.s.deleteDraftVatInvoice(Number(id), ikey);
    }

    @AnyPerm(['SALES', 'view'], ['FINANCE', 'view'])
    @Get(':id/easyinvoice-pdf')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequireAnyPermission(['SALES', 'can_view'], ['FINANCE', 'can_view'])
    async downloadEasyInvoicePdf(@Param('id') id: number, @Query('ikey') ikey: string, @Res() res: Response) {
        try {
            const order = await this.s.findOne(Number(id));
            if (!order || !order.vat_invoice_data) {
                return res.status(404).send('Không tìm thấy hóa đơn hoặc chưa tạo Hóa đơn nháp.');
            }

            const invoices = this.s.normalizeVatInvoices(order.vat_invoice_data);
            const targetInvoice = ikey ? invoices.find(i => i.ikey === ikey) : invoices[invoices.length - 1];

            if (!targetInvoice || !targetInvoice.ikey) {
                return res.status(404).send('Không tìm thấy hóa đơn cần tải.');
            }
            
            const pdfBuffer = await this.s.downloadEasyInvoicePdfRaw(targetInvoice.ikey);
            
            res.set({
                'Content-Type': 'application/pdf',
                'Content-Disposition': `inline; filename="hoadon_${targetInvoice.ikey}.pdf"`,
                'Content-Length': pdfBuffer.length,
            });
            
            res.send(pdfBuffer);
        } catch (error: any) {
            return res.status(500).send(`Lỗi tải Hóa đơn: ${error.message}`);
        }
    }


    // Portal APIs
    @Perm('SALES', 'view')
    @Get('portal/:uuid') async getPortal(@Param('uuid') uuid: string, @Req() req?: any) {
        return this.sanitizeBooking(req, await this.s.getQuoteByUuid(uuid));
    }
    @Perm('SALES', 'update')
    @Post('portal/:uuid/action')
    customerAction(@Param('uuid') uuid: string, @Body() body: any, @Req() req: any) {
        const ip = getRequestClientIp(req) || undefined;
        const userAgent = req.headers['user-agent'];
        const metadata = { ip, userAgent };
        return this.s.customerAction(uuid, body.action, metadata);
    }

    // ============================================================
    // 3. API ĐƠN HÀNG (DYNAMIC ROUTES)
    // ============================================================

    @Perm('SALES', 'create')
    @Post()
    @RequirePermission('SALES', 'can_create')
    create(@Body() b: any, @Req() req?: any) { return this.s.createOrder(b, req?.user ?? null); }

    @Perm('SALES', 'view')
    @Get()
    @RequirePermission('SALES', 'can_view')
    findAll(@Req() req?: any, @Query('lite') lite?: string, @Query('status') status?: string,
        @Query() query?: Record<string, unknown>, @Query('view') view?: string) {
        const paging = parseSalesPageQuery(query ?? {});
        if (paging) return this.s.findPage(paging, req?.user ?? null);
        const rawView = view !== undefined ? view : query?.view;
        if (rawView !== undefined) {
            if (rawView !== 'crm' && rawView !== 'inbox') throw new BadRequestException('view không hợp lệ');
            if (lite !== undefined || status !== undefined || query?.lite !== undefined || query?.status !== undefined) {
                throw new BadRequestException(`view=${rawView} không dùng chung với lite hoặc status`);
            }
            if (rawView === 'inbox') return this.s.findInboxView(req?.user ?? null);
            return this.s.findCrmView(req?.user ?? null);
        }
        const statuses = status ? String(status).split(',').map((x) => x.trim()).filter(Boolean) : undefined;
        const isLite = lite === '1' || lite === 'true';
        if (!isLite && !statuses) {
            return this.s.findAll(req?.user ?? null);
        }
        return this.s.findAll(req?.user ?? null, { lite: isLite, status: statuses });
    }

    // --- QUAN TRỌNG: FIX LỖI 500 ---
    // Dùng chung 1 API để tìm theo ID hoặc CODE
    @Perm('SALES', 'view')
    @Get(':idOrCode')
    @RequireSalesOwnerScope({ resource: 'order', param: 'idOrCode', lookup: 'idOrCode' })
    async findOne(@Param('idOrCode') idOrCode: string, @Req() req?: any) {
        console.log('--- GET /sales/:idOrCode ---', idOrCode); // Debug
        return this.sanitizeBooking(req, await this.s.findOne(idOrCode, req?.user ?? null));
    }

    // --- QUAN TRỌNG: FIX LỖI 404 CANNOT PUT ---
    @Perm('SALES', 'update')
    @Put(':id')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id', reassign: true })
    @RequirePermission('SALES', 'can_update')
    update(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
        return this.s.update(Number(id), b, req?.user ?? null);
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/confirm')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    confirmOrder(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
        return this.s.confirmOrder(id, req.user);
    }
    // ------------------------------------------

    @Perm('SALES', 'create')
    @Post(':id/convert')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    convert(@Param('id') id: number, @Body('accepted') accepted: boolean) { return this.s.convertQuoteToSo(id, accepted); }

    // --- BOD FOLLOW UP ---
    @Perm('SALES', 'update')
    @Put(':id/bod-follow-up')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    updateBodFollowUp(@Param('id') id: number, @Body() body: any) {
        return this.s.updateBodFollowUp(Number(id), body);
    }

    @Perm('SALES', 'update')
    @Put('quote/:id')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id', reassign: true })
    updateQuote(@Param('id') id: number, @Body() b: any, @Req() req?: any) { return this.s.updateQuote(id, b, req?.user ?? null); }

    @Perm('SALES', 'delete')
    @Delete('quote/:id')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    deleteQuote(@Param('id') id: number, @Query('cascade') cascade?: boolean) { 
        return this.s.deleteQuote(id, String(cascade) === 'true'); 
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/approve-samples')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    approveSamples(@Param('id') id: number) { return this.s.approveAllSamples(id); }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/mark-deposited')
    @HttpCode(200)
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    markOrderDeposited(@Param('id', ParseIntPipe) id: number) { return this.s.markOrderDeposited(id); }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/production-sample-approval')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    setProductionSampleApproval(@Param('id', ParseIntPipe) id: number, @Body('approved') approved: boolean) {
        return this.s.setProductionSampleApproval(id, approved);
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/start-production')
    @HttpCode(200)
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    startOrderProduction(@Param('id', ParseIntPipe) id: number) { return this.s.startOrderProduction(id); }

    @Perm('DOC_STATUS_REVERT', 'update')
    @RequirePermission('DOC_STATUS_REVERT', 'can_update')
    @Post(':id/revert-deposit')
    @HttpCode(200)
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    revertOrderDeposit(@Param('id', ParseIntPipe) id: number, @Body('reason') reason: string, @Req() req: any) {
        return this.s.revertOrderDeposit(id, reason, req.user);
    }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/complete')
    @HttpCode(200)
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    complete(@Param('id') id: number) { return this.s.completeOrder(id); }

    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Post(':id/cancel')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    cancel(@Param('id') id: number, @Body('reason') reason: string) { return this.s.cancelOrder(id, reason); }

    // --- LƯU HỢP ĐỒNG (+ VERSION) TRONG MỘT GIAO DỊCH ---
    @Perm('SALES', 'update')
    @RequirePermission('SALES', 'can_update')
    @Put(':id/contract')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    async saveContract(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req: any) {
        if (b?.create_version === true && !(await hasPermission(req?.user, this.permCache, 'SALES', 'create'))) {
            throw new ForbiddenException('Bạn không có quyền tạo version mới');
        }
        return this.s.saveContract(id, b, req?.user ?? null);
    }

    // --- REVISIONS ---
    @Perm('SALES', 'create')
    @Post(':id/revision')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    createRevision(@Param('id') id: number, @Body() body: any, @Req() req: any) {
        return this.s.createRevision(id, req?.user?.id ?? body?.userId, req?.user?.username ?? body?.username);
    }

    @Perm('SALES', 'view')
    @Get(':id/revisions')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    getRevisions(@Param('id') id: number) { return this.s.getRevisions(id); }

    @Perm('SALES', 'delete')
    @Delete('delivery/:deliveryId')
    @RequireSalesOwnerScope({ resource: 'delivery', param: 'deliveryId' })
    deleteDelivery(@Param('deliveryId') deliveryId: number) {
        return this.s.deleteDelivery(deliveryId);
    }

    // --- DELETE ORDER (Only SO_PENDING or SO_CONFIRMED status allowed) ---
    @Perm('SALES', 'delete')
    @Delete(':id')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_delete')
    deleteOrder(@Param('id') id: number, @Query('cascade') cascade?: boolean) {
        return this.s.deleteOrder(Number(id), String(cascade) === 'true');
    }

    // --- BOOK ITEMS ---
    @Perm('SALES', 'create')
    @Post(':id/book-items')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    bookItems(@Param('id') id: number, @Body() body: any) {
        return this.s.bookItems(Number(id), body.items || []);
    }


    // ============================================================
    // 4. CHECKLIST APIS
    // ============================================================

    @Perm('SALES', 'view')
    @Get(':id/checklist')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    getChecklist(@Param('id') id: number) { return this.s.getChecklist(id); }

    @Perm('SALES', 'update')
    @Post(':id/checklist/init')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_update')
    initChecklist(@Param('id', ParseIntPipe) id: number, @Body('status') status: unknown) {
        return this.s.initChecklist(id, status);
    }

    @Perm('SALES', 'update')
    @Post(':id/checklist/toggle/:itemId')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_update')
    toggleChecklistItem(
        @Param('id', ParseIntPipe) id: number,
        @Param('itemId', ParseIntPipe) itemId: number,
        @Req() req: any,
    ) {
        return this.s.toggleChecklistItem(id, itemId, req.user.username);
    }

    @Perm('SALES', 'update')
    @Post(':id/checklist/add')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_update')
    addChecklistItem(@Param('id', ParseIntPipe) id: number, @Body() body: any) {
        return this.s.addCustomChecklistItem(id, body?.task_name, body?.due_date);
    }

    @Perm('SALES', 'update')
    @Put(':id/checklist/:itemId/note')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    updateChecklistNote(
        @Param('id', ParseIntPipe) id: number,
        @Param('itemId', ParseIntPipe) itemId: number,
        @Body() body: any,
    ) {
        return this.s.updateChecklistItemNote(id, itemId, body.note);
    }

    @Perm('SALES', 'delete')
    @Delete(':id/checklist/:itemId')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    deleteChecklistItem(@Param('id', ParseIntPipe) id: number, @Param('itemId', ParseIntPipe) itemId: number) {
        return this.s.deleteChecklistItem(id, itemId);
    }

    @Perm('SALES', 'update')
    @Post(':id/checklist/sync')
    @RequireSalesOwnerScope({ resource: 'order', param: 'id' })
    @RequirePermission('SALES', 'can_update')
    syncChecklist(@Param('id', ParseIntPipe) id: number, @Body('status') status: unknown) {
        return this.s.syncChecklistWithStatus(id, status);
    }
}
