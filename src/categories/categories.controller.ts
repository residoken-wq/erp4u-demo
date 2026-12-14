import { AuthOnly, Perm } from '../auth/permissions.decorator';
import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req } from '@nestjs/common';
import { catalogActorFromRequest, catalogReasonFrom } from '../common/utils/catalog-delete.util';
import { CategoriesService } from './categories.service';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { CostVisible } from '../auth/cost-visibility';

@Controller('categories')
@CorePackage()
@CostVisible({ modules: ['PRODUCT', 'SALES', 'FINANCE'], keys: ['profit_margin'] })
export class CategoriesController {
  constructor(private readonly s: CategoriesService) {}

  @Perm('PRODUCT', 'view')
  @Get() findAll() { return this.s.findAll(); }
  @Perm('PRODUCT', 'view')
  @Get(':id') findOne(@Param('id') id: number) { return this.s.findOne(id); }
  @Perm('PRODUCT', 'create')
  @Post() create(@Body() b: any) { return this.s.create(b); }
  @Perm('PRODUCT', 'update')
  @Post(':id/sync-size') syncSize(@Param('id') id: number) { return this.s.syncSize(id); }
  @Perm('PRODUCT', 'update')
  @Put(':id') update(@Param('id') id: number, @Body() b: any) { return this.s.update(id, b); }
  @Perm('PRODUCT', 'delete')
  @Delete(':id') remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.s.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }
}
