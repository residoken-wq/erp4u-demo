import { AnyPerm, Perm, RequireAnyPermission, RequirePermission } from '../auth/permissions.decorator';
import { Public } from '../auth/public.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { BadRequestException, Controller, Post, Get, Put, Delete, Body, Param, Query, ParseIntPipe, UseGuards, Req, HttpCode } from '@nestjs/common';
import { POStatus } from './entities/purchase-order.entity';
import { PurchasingService } from './purchasing.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';
import { extractClientRequestId } from '../common/utils/client-request-id.util';

import { RateLimit, RateLimitGuard } from '../common/security/rate-limit';
import { parseSupplierAction } from './supplier-action.dto';
import { parsePurchasingPageQuery } from './purchasing-page.util';

export { parsePurchasingPageQuery };

@Controller('purchasing')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({
  modules: ['PURCHASE', 'INVENTORY', 'FINANCE'],
  purchaseKeys: ['cost_per_unit', 'cost_price', 'unit_price', 'price'],
})
export class PurchasingController {
  constructor(private readonly s: PurchasingService) { }

  @Perm('PURCHASE', 'update')
  @Post(':id/portal-link')
  renewPortalLink(@Param('id', ParseIntPipe) id: number) {
    return this.s.renewPortalLink(id);
  }

  @Perm('PURCHASE', 'update')
  @Post(':id/qc-extra')
  addQcExtra(@Param('id', ParseIntPipe) id: number, @Body() body: { item_id: number; count: number }) {
    return this.s.addQcExtra(id, body?.item_id, body?.count);
  }

  @Perm('PURCHASE', 'create')
  @Post()
  create(@Body() b: any) { return this.s.createPO(b); }

  @Perm('PURCHASE', 'view')
  @Get()
  findAll(
    @Query('lite') lite?: string,
    @Query('status') status?: string,
    @Query('supplier_id') supplierId?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
    @Query('type') type?: string,
    @Query('hide_delivered') hideDelivered?: string,
    @Query('date_from') dateFrom?: string,
    @Query('date_to') dateTo?: string,
    @Query('supplier_groups') supplierGroups?: string,
    @Query('btp') btp?: string,
    @Query('projection') projection?: string,
  ) {
    const paging = parsePurchasingPageQuery({
      page,
      page_size: pageSize,
      q,
      sort,
      status,
      supplier_id: supplierId,
      type,
      hide_delivered: hideDelivered,
      date_from: dateFrom,
      date_to: dateTo,
      lite,
      supplier_groups: supplierGroups,
    });
    if (paging) {
      return this.s.findPage(paging);
    }
    const statuses = status ? String(status).split(',').map((x) => x.trim()).filter(Boolean) : undefined;
    let sid: number | undefined;
    if (supplierId !== undefined && supplierId !== '') {
      if (!/^\d+$/.test(String(supplierId))) throw new BadRequestException('supplier_id không hợp lệ');
      sid = parseInt(String(supplierId), 10);
    }
    const isLite = lite === '1' || lite === 'true';
    return this.s.getAllPOs({
      lite: isLite, status: statuses, supplier_id: sid,
      ...(isLite && btp === '1' ? { btp: true } : {}),
      ...(isLite && (projection === 'qc' || projection === 'design' || projection === 'dashboard') ? { projection } : {}),
    });
  }

  @Perm('PURCHASE', 'view')
  @Get('requirements') getRequirements() { return this.s.getPendingRequirements(); }

  // --- MỚI: Pooled PO APIs ---
  // --- MỚI: Pooled PO APIs ---
  @Perm('PURCHASE', 'view')
  @Get('available-for-pooling') getAvailableForPooling(@Query('type') type: any) { return this.s.getAvailableForPooling(type); }
  @Perm('PURCHASE', 'delete')
  @Delete('pooled/all') clearPooled() { return this.s.clearPooledPOs(); }
  @Perm('PURCHASE', 'create')
  @Post('create-pooled') createPooled(@Body() b: any) { return this.s.createPooledPO(b); }
  @Perm('PURCHASE', 'view')
  @Get('pooled/:id/aggregate') getPooledAggregate(@Param('id') id: number) {
    return this.s.getPooledAggregate(id);
  }
  // ----------------------------

  @Perm('PURCHASE', 'view')
  @Get(':id')
  findOne(@Param('id') id: number) {
    return this.s.getPODetail(id);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':id/payment-history')
  getPaymentHistory(@Param('id') id: number) { return this.s.getPOPaymentHistory(id); }

  @Perm('PURCHASE', 'view')
  @Get(':id/reversal-balance')
  getReversalBalance(@Param('id', ParseIntPipe) id: number) {
    return this.s.getPurchaseReversalBalance(id);
  }

  @AnyPerm(['PURCHASE', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(['PURCHASE', 'can_view'], ['FINANCE', 'can_view'])
  @Get(':id/payment-summary')
  getPaymentSummary(@Param('id') id: number) { return this.s.getPOPaymentSummary(Number(id)); }

  @Perm('PURCHASE', 'update')
  @Put(':id')
  update(@Param('id') id: number, @Body() b: any) { return this.s.updatePO(id, b); }

  @Perm('PURCHASE', 'update')
  @RequirePermission('PURCHASE', 'can_update')
  @Post(':id/status')
  @HttpCode(200)
  transition(@Param('id', ParseIntPipe) id: number, @Body('status') status: POStatus) {
    return this.s.transitionPO(id, status);
  }

  @Perm('PURCHASE', 'update')
  @RequirePermission('PURCHASE', 'can_update')
  @Post(':id/close-short')
  @HttpCode(200)
  closeShort(@Param('id', ParseIntPipe) id: number, @Body('reason') reason: string, @Req() req: any) {
    return this.s.closeShortPO(id, reason, req.user);
  }

  @Perm('DOC_STATUS_REVERT', 'update')
  @RequirePermission('DOC_STATUS_REVERT', 'can_update')
  @Post(':id/revert-to-draft')
  @HttpCode(200)
  revertToDraft(@Param('id', ParseIntPipe) id: number, @Body('reason') reason: string, @Req() req: any) {
    return this.s.revertPOToDraft(id, reason, req.user);
  }

  // --- FIX: THÊM DELETE ---
  @Perm('PURCHASE', 'delete')
  @RequirePermission('PURCHASE', 'can_delete')
  @Post('batch-delete')
  batchDelete(@Body('ids') ids: number[]) {
    return this.s.batchDelete(ids);
  }

  @Perm('PURCHASE', 'delete')
  @Delete(':id')
  remove(@Param('id') id: number) {
    return this.s.remove(id);
  }
  // ------------------------

  // --- MỚI: API THEO DÕI NPL GIA CÔNG ---
  @Perm('PURCHASE', 'view')
  @Get(':id/outsourcing-materials')
  getOutsourcingMaterials(@Param('id') id: number) {
    return this.s.getOutsourcingMaterials(id);
  }
  // -------------------------------------

  @Perm('PURCHASE', 'create')
  @Post(':id/receive')
  receive(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req?: any) {
    return this.s.createGoodsReceipt(id, { ...body, client_request_id: extractClientRequestId(body, req) });
  }

  @Perm('PURCHASE', 'update')
  @Post(':id/goods-receipt-draft')
  createGoodsReceiptDraft(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: Parameters<PurchasingService['createGoodsReceiptDraft']>[1],
  ) {
    return this.s.createGoodsReceiptDraft(id, body);
  }

  @Public()
  @CostVisible({ keys: ['cost_price', 'profit_margin', 'total_cost'] })
  @UseGuards(RateLimitGuard)
  @RateLimit({ prefix: 'purchasing:portal-view:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
  @Get('portal/:uuid')
  getPortal(@Param('uuid') uuid: string) { return this.s.getByUuid(uuid); }

  @Public()
  @CostVisible({ keys: ['cost_price', 'profit_margin', 'total_cost'] })
  @UseGuards(RateLimitGuard)
  @RateLimit({ prefix: 'purchasing:portal-action:ip', maxGetter: () => 60, windowMsGetter: () => 60000 })
  @Post('portal/:uuid/action')
  portalAction(@Param('uuid') uuid: string, @Body() body: unknown) { return this.s.supplierAction(uuid, parseSupplierAction(body)); }

  // --- SUPPLIER PORTAL ---
  @Public()
  @CostVisible({ keys: ['cost_price', 'profit_margin', 'total_cost'] })
  @UseGuards(RateLimitGuard)
  @RateLimit({ prefix: 'purchasing:supplier-portal-view:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
  @Get('supplier-portal/:uuid')
  getSupplierPortal(@Param('uuid') uuid: string) { return this.s.getSupplierPortalData(uuid); }

  @Public()
  @CostVisible({ keys: ['cost_price', 'profit_margin', 'total_cost'] })
  @UseGuards(RateLimitGuard)
  @RateLimit({ prefix: 'purchasing:supplier-portal-view:ip', maxGetter: () => 120, windowMsGetter: () => 60000 })
  @Get('supplier-portal/:uuid/outsourcing-materials/:poId')
  getSupplierPortalOutsourcingMaterials(
    @Param('uuid') uuid: string,
    @Param('poId', ParseIntPipe) poId: number,
  ) {
    return this.s.getSupplierPortalOutsourcingMaterials(uuid, poId);
  }


}
