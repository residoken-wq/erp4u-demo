import { AuthOnly, Perm, AnyPerm } from '../auth/permissions.decorator';
import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { catalogActorFromRequest, catalogReasonFrom, parseIncludeInactive } from '../common/utils/catalog-delete.util';
import { MaterialsService } from './materials.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';

@Controller('materials')
@RequiresPackage(PackageKey.INVENTORY)
@CostVisible({
  modules: ['PURCHASE', 'INVENTORY', 'FINANCE'],
  purchaseKeys: ['cost_per_unit', 'cost_price'],
})
export class MaterialsController {
  constructor(private readonly materialsService: MaterialsService) {}

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get()
  findAll(@Query('include_inactive') includeInactive?: string) {
    return this.materialsService.findAll({ includeInactive: parseIncludeInactive(includeInactive) });
  }

  @Perm('INVENTORY', 'create')
  @Post()
  create(@Body() body: any) { return this.materialsService.create(body); }

  @Perm('INVENTORY', 'update')
  @Put(':id')
  update(@Param('id') id: number, @Body() body: any) { return this.materialsService.update(id, body); }

  @Perm('INVENTORY', 'delete')
  @Delete(':id')
  remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.materialsService.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }

  @Perm('INVENTORY', 'update')
  @Post(':id/deactivate')
  deactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.materialsService.setActive(id, false, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('INVENTORY', 'update')
  @Post(':id/reactivate')
  reactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.materialsService.setActive(id, true, catalogActorFromRequest(req), catalogReasonFrom(b));
  }
}
