import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Optional,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { CostVisible, DEFAULT_COST_KEYS } from '../auth/cost-visibility';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AnyPerm,
  Perm,
  RequireAnyPermission,
  RequirePermission,
} from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { PackageKey } from '../common/packages/package.registry';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { sanitizeBookingForUser } from '../products/booking-visibility.helper';
import {
  CancelPurchaseReturnDto,
  ConfirmPurchaseReturnStockDto,
  ConvertPurchaseReturnToDebtOffsetDto,
  CreatePurchaseReturnDto,
  SettlePurchaseReturnDto,
  UpdatePurchaseReturnDto,
} from './dto/purchase-return.dto';
import { PurchaseReturnsService } from './purchase-returns.service';
import { extractClientRequestId } from '../common/utils/client-request-id.util';

@Controller('inventory/purchase-returns')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({
  modules: ['PURCHASE', 'INVENTORY', 'FINANCE'],
  keys: [...DEFAULT_COST_KEYS],
  purchaseKeys: [
    'cost_per_unit',
    'cost_price',
    'unit_price',
    'subtotal',
    'total_goods_amount',
    'total_amount',
    'shipping_fee_refund',
    'pre_vat_goods_amount',
    'vat_amount',
    'refund_amount',
    'debt_reduced_amount',
    'price',
  ],
})
export class PurchaseReturnsController {
  constructor(
    private readonly service: PurchaseReturnsService,
    @Optional() private readonly permCacheService?: PermissionCacheService,
    @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
  ) {}

  private sanitizeBooking<T>(req: any, data: T): Promise<T> {
    return sanitizeBookingForUser(req?.user, data, this.entitlements, this.permCacheService);
  }

  @AnyPerm(
    ['INVENTORY', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['FINANCE', 'view'],
  )
  @RequireAnyPermission(
    ['INVENTORY', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get()
  async listAll(
    @Req() req: any,
    @Query('return_type') returnType?: string,
    @Query('status') status?: string,
    @Query('po_id') poId?: string,
    @Query('supplier_id') supplierId?: string,
    @Query('goods_issue_id') goodsIssueId?: string,
    @Query('search') search?: string,
    @Query('count_only') countOnly?: string,
  ) {
    const filters = {
      return_type: returnType,
      outsourcing_only: this.isProductionOnly(req),
      status,
      po_id: poId ? Number(poId) : undefined,
      supplier_id: supplierId ? Number(supplierId) : undefined,
      goods_issue_id: goodsIssueId ? Number(goodsIssueId) : undefined,
      search,
    };
    if (countOnly === '1') return this.service.countAll(filters);
    return this.sanitizeBooking(req, await this.service.listAll(filters));
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['INVENTORY', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get('returnable/po/:poId')
  getReturnableForPo(@Param('poId', ParseIntPipe) poId: number) {
    return this.service.getReturnableForPo(poId);
  }

  @AnyPerm(
    ['INVENTORY', 'view'],
    ['PRODUCTION', 'view'],
    ['PURCHASE', 'view'],
    ['FINANCE', 'view'],
  )
  @RequireAnyPermission(
    ['INVENTORY', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get('returnable/goods-issue/:issueId')
  getReturnableForGoodsIssue(@Param('issueId', ParseIntPipe) issueId: number) {
    return this.service.getReturnableForGoodsIssue(issueId);
  }

  @AnyPerm(
    ['FINANCE', 'view'],
    ['PURCHASE', 'view'],
    ['INVENTORY', 'view'],
  )
  @RequireAnyPermission(
    ['FINANCE', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['INVENTORY', 'can_view'],
  )
  @Get(':id/settlement-summary')
  getSettlementSummary(@Param('id', ParseIntPipe) id: number) {
    return this.service.getSettlementSummary(id);
  }

  @AnyPerm(
    ['INVENTORY', 'view'],
    ['PURCHASE', 'view'],
    ['PRODUCTION', 'view'],
    ['FINANCE', 'view'],
  )
  @RequireAnyPermission(
    ['INVENTORY', 'can_view'],
    ['PURCHASE', 'can_view'],
    ['PRODUCTION', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get(':id')
  async getDetail(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.sanitizeBooking(req, await this.service.getDetail(id, this.isProductionOnly(req)));
  }

  private isProductionOnly(req: any) {
    const matches = req.matchedModulePermissions || [];
    return matches.length > 0 && matches.every(permission => permission.moduleCode === 'PRODUCTION');
  }

  @AnyPerm(
    ['PURCHASE', 'create'],
    ['INVENTORY', 'create'],
    ['PRODUCTION', 'create'],
  )
  @RequireAnyPermission(
    ['PURCHASE', 'can_create'],
    ['INVENTORY', 'can_create'],
    ['PRODUCTION', 'can_create'],
  )
  @Post()
  async createDraft(@Body() body: CreatePurchaseReturnDto, @Req() req: any) {
    return this.sanitizeBooking(req, await this.service.createDraft(
      { ...body, client_request_id: extractClientRequestId(body, req) },
      req.user,
    ));
  }

  @AnyPerm(
    ['PURCHASE', 'update'],
    ['INVENTORY', 'update'],
    ['PRODUCTION', 'update'],
  )
  @RequireAnyPermission(
    ['PURCHASE', 'can_update'],
    ['INVENTORY', 'can_update'],
    ['PRODUCTION', 'can_update'],
  )
  @Put(':id')
  async updateDraft(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdatePurchaseReturnDto,
    @Req() req?: any,
  ) {
    return this.sanitizeBooking(req, await this.service.updateDraft(id, body));
  }

  @AnyPerm(
    ['PURCHASE', 'update'],
    ['INVENTORY', 'create'],
    ['PRODUCTION', 'update'],
  )
  @RequireAnyPermission(
    ['PURCHASE', 'can_update'],
    ['INVENTORY', 'can_create'],
    ['PRODUCTION', 'can_update'],
  )
  @Post(':id/submit')
  async submitReturn(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.sanitizeBooking(req, await this.service.submitReturn(id, req.user));
  }

  @Perm('INVENTORY', 'create')
  @RequirePermission('INVENTORY', 'can_create')
  @Post(':id/confirm-stock')
  async confirmStock(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ConfirmPurchaseReturnStockDto,
    @Req() req: any,
  ) {
    const confirmKey =
      (req.headers?.['x-client-request-id'] as string) ||
      body?.confirm_request_key;
    return this.sanitizeBooking(req, await this.service.confirmStock(
      id,
      { ...(body || {}), confirm_request_key: confirmKey },
      req.user,
    ));
  }

  @AnyPerm(['FINANCE', 'create'], ['FINANCE', 'update'])
  @RequireAnyPermission(['FINANCE', 'can_create'], ['FINANCE', 'can_update'])
  @Post(':id/settle')
  async settleReturn(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SettlePurchaseReturnDto,
    @Req() req: any,
  ) {
    const requestKey =
      (req?.headers?.['x-client-request-id'] as string) ||
      body?.request_key ||
      body?.client_request_id;
    return this.sanitizeBooking(req, await this.service.settleReturn(
      id,
      { ...(body || {}), request_key: requestKey },
      req?.user,
    ));
  }

  @AnyPerm(['FINANCE', 'create'], ['FINANCE', 'update'])
  @RequireAnyPermission(['FINANCE', 'can_create'], ['FINANCE', 'can_update'])
  @Post(':id/convert-to-debt-offset')
  async convertToDebtOffset(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ConvertPurchaseReturnToDebtOffsetDto,
    @Req() req: any,
  ) {
    return this.sanitizeBooking(req, await this.service.convertRefundToDebtOffset(id, body || {}, req?.user));
  }

  @AnyPerm(
    ['PURCHASE', 'update'],
    ['INVENTORY', 'delete'],
    ['PRODUCTION', 'update'],
  )
  @RequireAnyPermission(
    ['PURCHASE', 'can_update'],
    ['INVENTORY', 'can_delete'],
    ['PRODUCTION', 'can_update'],
  )
  @Post(':id/cancel')
  async cancelReturn(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CancelPurchaseReturnDto,
    @Req() req: any,
  ) {
    return this.sanitizeBooking(req, await this.service.cancelReturn(id, body || {}, req.user));
  }

  @AnyPerm(
    ['PURCHASE', 'delete'],
    ['INVENTORY', 'delete'],
    ['PRODUCTION', 'delete'],
  )
  @RequireAnyPermission(
    ['PURCHASE', 'can_delete'],
    ['INVENTORY', 'can_delete'],
    ['PRODUCTION', 'can_delete'],
  )
  @Delete(':id')
  deleteDraft(@Param('id', ParseIntPipe) id: number) {
    return this.service.deleteDraft(id);
  }
}
