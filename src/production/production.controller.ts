import { Perm } from '../auth/permissions.decorator';
import { Controller, Post, Get, Put, Delete, Body, Param, Query, Req, BadRequestException, ForbiddenException, Optional } from '@nestjs/common';
import { ProductionService, CreateConsumptionDto, CompleteProductionOrderDto, CancelProductionOrderDto } from './production.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';
import { PermissionCacheService } from '../auth/permission-cache.service';

@Controller('production')
@RequiresPackage(PackageKey.PRODUCTION)
@CostVisible({
  modules: ['PRODUCTION', 'PURCHASE', 'FINANCE'],
  purchaseKeys: ['unit_price'],
})
export class ProductionController {
  constructor(
    private readonly productionService: ProductionService,
    @Optional() private readonly permissionCacheService?: PermissionCacheService,
  ) {}

  private extractActor(req?: any) {
    return {
      id: req?.user?.userId || req?.user?.id || null,
      name: req?.user?.full_name || req?.user?.username || 'System',
    };
  }

  private async assertInventoryViewIfRequested(includeStock: boolean, req?: any) {
    if (!includeStock) return;
    if (!this.permissionCacheService) {
      throw new ForbiddenException('Không thể xác minh quyền INVENTORY:view để đọc tồn kho');
    }
    const groupId = req?.user?.groupId ?? req?.user?.group_id;
    const allowed = await this.permissionCacheService.hasAny(groupId, [
      { module: 'INVENTORY', action: 'view' },
    ]);
    if (!allowed) {
      throw new ForbiddenException('Bạn không có quyền xem tồn kho (INVENTORY:view)');
    }
  }

  @Perm('PRODUCTION', 'create')
  @Post('orders')
  createWorkOrder(@Body() body: any) {
    return this.productionService.createOrder(body);
  }

  @Perm('PRODUCTION', 'view')
  @Get('orders')
  getAllWorkOrders(
    @Query('pfo_id') pfoIdRaw?: string,
    @Query('lite') liteRaw?: string,
  ) {
    let pfoId: number | undefined;
    if (pfoIdRaw !== undefined && pfoIdRaw !== '') {
      const parsed = Number(pfoIdRaw);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException('pfo_id không hợp lệ');
      }
      pfoId = parsed;
    }
    const lite = liteRaw === '1' || liteRaw === 'true';
    if (pfoId !== undefined && lite) {
      return this.productionService.getAllOrders({ pfoId, lite: true });
    }
    if (pfoId !== undefined) {
      return this.productionService.getAllOrders({ pfoId });
    }
    if (lite) {
      return this.productionService.getAllOrders({ lite: true });
    }
    return this.productionService.getAllOrders();
  }

  @Perm('PRODUCTION', 'view')
  @Get('orders/:id')
  getOrderDetail(@Param('id') id: number) {
    return this.productionService.getOrderById(Number(id));
  }

  @Perm('PRODUCTION', 'create')
  @Post('orders/:id/start')
  startWorkOrder(@Param('id') id: number, @Req() req?: any) {
    return this.productionService.startProduction(Number(id), this.extractActor(req));
  }

  @Perm('PRODUCTION', 'view')
  @Get('orders/:id/consumptions')
  async getOrderConsumptions(
    @Param('id') id: number,
    @Query('include_stock') includeStock?: string,
    @Req() req?: any,
  ) {
    const wantsStock = includeStock === 'true';
    await this.assertInventoryViewIfRequested(wantsStock, req);
    return this.productionService.getOrderConsumptions(Number(id), {
      includeStock: wantsStock,
    });
  }

  @Perm('PRODUCTION', 'create')
  @Post('orders/:id/consumptions')
  recordOrderConsumption(
    @Param('id') id: number,
    @Body() body: CreateConsumptionDto,
    @Req() req?: any,
  ) {
    const headerKey = req?.headers?.['x-idempotency-key'];
    const payload: CreateConsumptionDto = {
      ...(body || { items: [] }),
      idempotency_key: body?.idempotency_key || (typeof headerKey === 'string' ? headerKey : null),
    };
    return this.productionService.recordConsumption(
      Number(id),
      payload,
      this.extractActor(req),
    );
  }

  @Perm('PRODUCTION', 'view')
  @Get('orders/:id/completion-preview')
  getOrderCompletionPreview(@Param('id') id: number) {
    return this.productionService.getCompletionPreview(Number(id));
  }

  @Perm('PRODUCTION', 'create')
  @Post('orders/:id/complete')
  completeWorkOrder(
    @Param('id') id: number,
    @Body() body?: CompleteProductionOrderDto,
    @Req() req?: any,
  ) {
    const headerKey = req?.headers?.['x-idempotency-key'];
    const payload: CompleteProductionOrderDto = {
      ...(body || {}),
      idempotency_key: body?.idempotency_key || (typeof headerKey === 'string' ? headerKey : null),
    };
    return this.productionService.finishProduction(
      Number(id),
      payload,
      this.extractActor(req),
    );
  }

  @Perm('PRODUCTION', 'update')
  @Post('orders/:id/cancel')
  cancelOrder(@Param('id') id: number, @Body() body: CancelProductionOrderDto, @Req() req?: any) {
    return this.productionService.cancelProduction(Number(id), body, this.extractActor(req));
  }

  // --- WorkOrder APIs ---
  @Perm('PRODUCTION', 'view')
  @Get('work-orders/plan/:pfoId')
  getWorkOrdersByPlan(@Param('pfoId') pfoId: number) {
    return this.productionService.getWorkOrdersByPlan(pfoId);
  }

  @Perm('PRODUCTION', 'view')
  @Get('work-orders/:id')
  getWorkOrderDetail(@Param('id') id: number) {
    return this.productionService.getWorkOrderDetail(id);
  }

  @Perm('PRODUCTION', 'update')
  @Put('steps/:stepId/status')
  updateStepStatus(@Param('stepId') stepId: number, @Body() body: any) {
    return this.productionService.updateStepStatus(stepId, body.status, body);
  }

  @Perm('PRODUCTION', 'delete')
  @Delete('steps/:stepId')
  deleteStep(@Param('stepId') stepId: number) {
    return this.productionService.deleteStep(stepId);
  }

  // =============================================
  // --- OUTSOURCING ASSIGNMENT (Multi-Supplier) ---
  // =============================================

  @Perm('PRODUCTION', 'create')
  @Post('assignments')
  createAssignment(@Body() body: any) {
    return this.productionService.createAssignment(body);
  }

  @Perm('PRODUCTION', 'view')
  @Get('assignments')
  getAssignments(
    @Query('pfo_id') pfoId?: string,
    @Query('supplier_id') supplierId?: string,
    @Query('step_id') stepId?: string,
    @Query('summary') summary?: string
  ) {
    const query: any = {};
    if (pfoId) query.pfo_id = Number(pfoId);
    if (supplierId) query.supplier_id = Number(supplierId);
    if (stepId) query.step_id = Number(stepId);
    if (summary === '1' || summary === 'true') query.summary = true;
    return this.productionService.getAssignments(query);
  }

  @Perm('PRODUCTION', 'view')
  @Get('assignments/:id')
  getAssignmentDetail(@Param('id') id: string) {
    return this.productionService.getAssignmentDetail(Number(id));
  }

  @Perm('PRODUCTION', 'update')
  @Put('assignments/:id')
  updateAssignment(@Param('id') id: string, @Body() body: any) {
    return this.productionService.updateAssignment(Number(id), body);
  }

  @Perm('PRODUCTION', 'update')
  @Post('assignments/:id/status')
  transitionAssignment(@Param('id') id: string, @Body('status') status: Parameters<ProductionService['transitionAssignment']>[1]) {
    return this.productionService.transitionAssignment(Number(id), status);
  }

  @Perm('PRODUCTION', 'delete')
  @Delete('assignments/:id')
  deleteAssignment(@Param('id') id: string) {
    return this.productionService.deleteAssignment(Number(id));
  }
}
