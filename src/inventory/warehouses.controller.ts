import {
  Body,
  Controller,
  Delete,
  Get,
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
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';
import { catalogActorFromRequest, catalogReasonFrom } from '../common/utils/catalog-delete.util';
import {
  CreateWarehouseDto,
  UpdateWarehouseDto,
  WarehousesService,
} from './warehouses.service';

@Controller('inventory/warehouses')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['INVENTORY', 'FINANCE'] })
export class WarehousesController {
  constructor(private readonly warehousesService: WarehousesService) {}

  @Perm('INVENTORY', 'view')
  @Get()
  @RequirePermission('INVENTORY', 'can_view')
  async list(
    @Query('activeOnly') activeOnly?: string,
    @Query('includeSample') includeSample?: string,
    @Query('q') q?: string,
  ) {
    return this.warehousesService.list({
      activeOnly: activeOnly === 'true',
      includeSample: includeSample === 'false' ? false : undefined,
      q,
    });
  }

  @Perm('INVENTORY', 'view')
  @Get(':id')
  @RequirePermission('INVENTORY', 'can_view')
  async findOne(@Param('id', ParseIntPipe) id: number) {
    return this.warehousesService.findOne(id);
  }

  @Perm('INVENTORY', 'create')
  @Post()
  @RequirePermission('INVENTORY', 'can_create')
  async create(@Body() dto: CreateWarehouseDto, @Req() req: any) {
    const actor = req.user?.full_name || req.user?.username || 'System';
    return this.warehousesService.create(dto, actor);
  }

  @Perm('INVENTORY', 'update')
  @Put(':id')
  @RequirePermission('INVENTORY', 'can_update')
  async updatePut(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateWarehouseDto,
    @Req() req: any,
  ) {
    const actor = req.user?.full_name || req.user?.username || 'System';
    return this.warehousesService.update(id, dto, actor, catalogActorFromRequest(req));
  }

  @Perm('INVENTORY', 'update')
  @Patch(':id')
  @RequirePermission('INVENTORY', 'can_update')
  async updatePatch(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateWarehouseDto,
    @Req() req: any,
  ) {
    const actor = req.user?.full_name || req.user?.username || 'System';
    return this.warehousesService.update(id, dto, actor, catalogActorFromRequest(req));
  }

  @Perm('INVENTORY', 'delete')
  @Delete(':id')
  @RequirePermission('INVENTORY', 'can_delete')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.warehousesService.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }
}
