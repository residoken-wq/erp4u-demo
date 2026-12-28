import {
  Body,
  Controller,
  Delete,
  Get,
  Optional,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Perm, RequirePermission } from '../auth/permissions.decorator';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible, DEFAULT_COST_KEYS } from '../auth/cost-visibility';
import {
  CreateInventoryVoucherDto,
  InventoryVouchersService,
  ReverseInventoryVoucherDto,
  UpdateInventoryVoucherDto,
  UpdateVoucherCountsDto,
  VoucherItemInput,
} from './inventory-vouchers.service';

@Controller('inventory/vouchers')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({
  modules: ['INVENTORY', 'FINANCE'],
  keys: [...DEFAULT_COST_KEYS, 'unit_cost', 'total_value', 'line_value', 'variance_value'],
})
export class InventoryVouchersController {
  constructor(
    private readonly vouchersService: InventoryVouchersService,
    @Optional() private readonly permCacheService?: PermissionCacheService,
  ) {}

  private async buildActor(req: any) {
    const canViewCost = this.permCacheService
      ? await this.permCacheService.canViewCostPrice(req?.user, ['INVENTORY', 'FINANCE'])
      : false;
    return {
      id: req?.user?.userId || req?.user?.id || null,
      name: req?.user?.full_name || req?.user?.username || 'System',
      can_view_cost: canViewCost,
    };
  }

  @Perm('INVENTORY', 'view')
  @Get()
  @RequirePermission('INVENTORY', 'can_view')
  async list(
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('warehouse_code') warehouseCode?: string,
    @Query('limit_mode') limitMode?: string,
  ) {
    const filters = {
      type,
      status,
      warehouse_code: warehouseCode,
    };
    if (limitMode === '1') {
      return this.vouchersService.listLimited(filters);
    }
    return this.vouchersService.list(filters);
  }

  @Perm('INVENTORY', 'create')
  @Post('preview')
  @RequirePermission('INVENTORY', 'can_create')
  async previewDraft(
    @Body() body: { warehouse_code: string; items: VoucherItemInput[] },
  ) {
    return this.vouchersService.previewDraftPayload(body);
  }

  @Perm('INVENTORY', 'view')
  @Get(':id')
  @RequirePermission('INVENTORY', 'can_view')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return this.vouchersService.getById(id);
  }

  @Perm('INVENTORY', 'view')
  @Get(':id/preview')
  @RequirePermission('INVENTORY', 'can_view')
  async previewSaved(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.vouchersService.previewSavedVoucher(id, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'create')
  @Post()
  @RequirePermission('INVENTORY', 'can_create')
  async create(@Body() dto: CreateInventoryVoucherDto, @Req() req: any) {
    return this.vouchersService.create(dto, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'update')
  @Put(':id')
  @RequirePermission('INVENTORY', 'can_update')
  async updatePut(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInventoryVoucherDto,
    @Req() req: any,
  ) {
    return this.vouchersService.update(id, dto, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'update')
  @Patch(':id')
  @RequirePermission('INVENTORY', 'can_update')
  async updatePatch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInventoryVoucherDto,
    @Req() req: any,
  ) {
    return this.vouchersService.update(id, dto, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'update')
  @Patch(':id/counts')
  @RequirePermission('INVENTORY', 'can_update')
  async updateCounts(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateVoucherCountsDto,
    @Req() req: any,
  ) {
    return this.vouchersService.updateCounts(id, dto, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'update')
  @Post(':id/resnapshot')
  @RequirePermission('INVENTORY', 'can_update')
  async resnapshot(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { only_changed?: boolean },
    @Req() req: any,
  ) {
    return this.vouchersService.resnapshot(
      id,
      { only_changed: body?.only_changed },
      await this.buildActor(req),
    );
  }

  @Perm('INVENTORY', 'update')
  @Post(':id/post')
  @RequirePermission('INVENTORY', 'can_update')
  async post(@Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.vouchersService.post(id, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'update')
  @Post(':id/reverse')
  @RequirePermission('INVENTORY', 'can_update')
  async reverse(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReverseInventoryVoucherDto,
    @Req() req: any,
  ) {
    return this.vouchersService.reverse(id, body || {}, await this.buildActor(req));
  }

  @Perm('INVENTORY', 'delete')
  @Delete(':id')
  @RequirePermission('INVENTORY', 'can_delete')
  async remove(@Param('id', ParseIntPipe) id: number) {
    return this.vouchersService.deleteDraft(id);
  }
}
