import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  ValidationPipe,
} from '@nestjs/common';
import {
  CostVisible,
  DEFAULT_COST_KEYS,
} from '../auth/cost-visibility';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import {
  AnyPerm,
  Perm,
  RequireAnyPermission,
  RequirePermission,
} from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { PackageKey } from '../common/packages/package.registry';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { ConfirmPosReturnDto, PosReturnPreviewDto } from './dto/pos-return-preview.dto';
import {
  ApproveSalesReturnDto,
  CancelSalesReturnDto,
  CreateSalesReturnDto,
  RejectSalesReturnDto,
  UpdateSalesReturnDto,
} from './dto/sales-return.dto';
import { SalesReturnService } from './sales-return.service';

export const RETURN_COST_KEYS = [
  ...DEFAULT_COST_KEYS,
  'allocated_cost_total',
  'reversed_cost_total',
  'remaining_cost_total',
  'total_allocated_cost',
  'total_reversed_cost',
  'reversed_cost_amount',
  'sold_unit_cost',
  'component_unit_cost',
];

@Controller('sales')
@RequiresPackage(PackageKey.SALES)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['SALES', 'FINANCE'], keys: RETURN_COST_KEYS })
export class SalesReturnController {
  constructor(private readonly returnService: SalesReturnService) {}

  @Perm('POS_RETURN', 'create')
  @RequirePermission('POS_RETURN', 'can_create')
  @Get('pos/returns/lookup')
  lookupPosReturn(@Query('receipt') receipt: string, @Req() req: any) {
    return this.returnService.lookupPosReturn(receipt, req.user);
  }

  @Perm('POS_RETURN', 'create')
  @RequirePermission('POS_RETURN', 'can_create')
  @Get('pos-returns/pending')
  pendingPosReturns(@Query('request_key') requestKey: string | undefined, @Req() req: any) {
    return this.returnService.pendingPosReturns(req.user, requestKey);
  }

  @Perm('POS_RETURN', 'create')
  @RequirePermission('POS_RETURN', 'can_create')
  @Post('pos/returns/preview')
  previewPosReturn(@Body(new ValidationPipe({ transform: true })) body: PosReturnPreviewDto, @Req() req: any) {
    return this.returnService.previewPosReturn(body, req.user);
  }

  @Perm('POS_RETURN', 'create')
  @RequirePermission('POS_RETURN', 'can_create')
  @Post('pos/returns')
  confirmPosReturn(
    @Body(new ValidationPipe({ transform: true })) body: ConfirmPosReturnDto,
    @Req() req: any,
  ) {
    return this.returnService.confirmPosReturn(body, req.user);
  }

  // Static routes first so they match before SalesController's @Get(':idOrCode')
  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get('returns')
  listAllReturns(
    @Query('status') status?: string,
    @Query('sales_order_id') salesOrderId?: string,
    @Query('search') search?: string,
    @Req() req?: any,
  ) {
    return this.returnService.listAll({
      status,
      sales_order_id: salesOrderId ? Number(salesOrderId) : undefined,
      search,
    }, req?.user ?? null);
  }

  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get('returns/:id')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  getReturnById(@Param('id', ParseIntPipe) id: number) {
    return this.returnService.getDetail(id);
  }

  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get('returns/:id/accounting')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  getReturnAccountingSummary(@Param('id', ParseIntPipe) id: number) {
    return this.returnService.getAccountingSummary(id);
  }

  // Order-scoped return routes
  @AnyPerm(['SALES', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(['SALES', 'can_view'], ['FINANCE', 'can_view'])
  @Get(':soId/reversal-balance')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  getOrderReversalBalance(@Param('soId', ParseIntPipe) soId: number) {
    return this.returnService.getSalesReversalBalance(soId);
  }
  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get(':soId/returnable')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  getReturnableForOrder(@Param('soId', ParseIntPipe) soId: number) {
    return this.returnService.getReturnableForOrder(soId);
  }

  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get(':soId/returns')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  listReturnsByOrder(@Param('soId', ParseIntPipe) soId: number) {
    return this.returnService.listByOrder(soId);
  }

  @AnyPerm(['SALES', 'view'], ['INVENTORY', 'view'], ['FINANCE', 'view'])
  @RequireAnyPermission(
    ['SALES', 'can_view'],
    ['INVENTORY', 'can_view'],
    ['FINANCE', 'can_view'],
  )
  @Get(':soId/returns/:id')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  getOrderReturnDetail(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.returnService.getDetail(id, soId);
  }

  @Perm('SALES', 'create')
  @RequirePermission('SALES', 'can_create')
  @Post(':soId/returns')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  createDraft(
    @Param('soId', ParseIntPipe) soId: number,
    @Body() body: CreateSalesReturnDto,
    @Req() req: any,
  ) {
    const requestKey =
      (req.headers?.['x-client-request-id'] as string) || body.request_key;
    return this.returnService.createDraft(
      soId,
      { ...body, request_key: requestKey },
      req.user,
    );
  }

  @Perm('SALES', 'update')
  @RequirePermission('SALES', 'can_update')
  @Patch(':soId/returns/:id')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  updateDraft(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateSalesReturnDto,
    @Req() req: any,
  ) {
    return this.returnService.updateDraft(soId, id, body, req.user);
  }

  @Perm('SALES', 'delete')
  @RequirePermission('SALES', 'can_delete')
  @Delete(':soId/returns/:id')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  deleteDraft(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ) {
    return this.returnService.deleteDraft(soId, id, req.user);
  }

  @Perm('SALES', 'update')
  @RequirePermission('SALES', 'can_update')
  @Post(':soId/returns/:id/submit')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  submitReturn(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Req() req: any,
  ) {
    return this.returnService.submitReturn(soId, id, req.user);
  }

  @Perm('SALES', 'update')
  @RequirePermission('SALES', 'can_update')
  @Post(':soId/returns/:id/approve')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  approveReturn(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ApproveSalesReturnDto,
    @Req() req: any,
  ) {
    return this.returnService.approveReturn(soId, id, body || {}, req.user);
  }

  @Perm('SALES', 'update')
  @RequirePermission('SALES', 'can_update')
  @Post(':soId/returns/:id/reject')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  rejectReturn(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: RejectSalesReturnDto,
    @Req() req: any,
  ) {
    return this.returnService.rejectReturn(soId, id, body, req.user);
  }

  @Perm('SALES', 'update')
  @RequirePermission('SALES', 'can_update')
  @Post(':soId/returns/:id/cancel')
  @RequireSalesOwnerScope({ resource: 'order', param: 'soId' })
  cancelReturn(
    @Param('soId', ParseIntPipe) soId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: CancelSalesReturnDto,
    @Req() req: any,
  ) {
    return this.returnService.cancelReturn(soId, id, body, req.user);
  }
}
