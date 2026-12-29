import { AnyPerm, AuthOnly, RequireAnyPermission } from '../auth/permissions.decorator';
import { Controller, Get, Post, Body, Param, Put, Patch, Delete, Query, Req, UseGuards, Optional, Inject } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { catalogActorFromRequest, catalogReasonFrom, parseIncludeInactive } from '../common/utils/catalog-delete.util';
import { SuppliersService } from './suppliers.service';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { CostVisible } from '../auth/cost-visibility';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { sanitizeBookingForUser } from '../products/booking-visibility.helper';

@Controller('suppliers')
@CorePackage()
@CostVisible({
  modules: ['PURCHASE', 'INVENTORY', 'FINANCE'],
  purchaseKeys: ['cost_per_unit', 'cost_price', 'price'],
})
export class SuppliersController {
  constructor(
    private readonly s: SuppliersService,
    @Optional() private readonly permCacheService?: PermissionCacheService,
    @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
  ) { }

  // --- CRUD NHÀ CUNG CẤP ---

  @AnyPerm(['INVENTORY', 'create'], ['PURCHASE', 'create'])
  @Post()
  async create(@Body() b: any) {
    return await this.s.create(b); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get()
  async findAll(
    @Query('include_inactive') includeInactive?: string,
    @Query('types') types?: string | string[],
    @Query('lite') lite?: string,
  ) {
    return this.s.findAll({ includeInactive: parseIncludeInactive(includeInactive), types, lite: lite === '1' });
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get(':id')
  async findOne(@Param('id') id: number, @Req() req?: any) {
    return sanitizeBookingForUser(req?.user, await this.s.findOne(id), this.entitlements, this.permCacheService);
  }

  // --- MỚI: LẤY LỊCH SỬ GIAO DỊCH ---
  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get(':id/transactions')
  async getTransactions(@Param('id') id: number) {
    return await this.s.getTransactions(id);
  }
  // ----------------------------------

  @AnyPerm(['INVENTORY', 'update'], ['PURCHASE', 'update'])
  @Put(':id')
  async update(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return sanitizeBookingForUser(req?.user, await this.s.update(id, b), this.entitlements, this.permCacheService);
  }

  @AnyPerm(['INVENTORY', 'delete'], ['PURCHASE', 'delete'])
  @Delete(':id')
  async remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return await this.s.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }

  @AnyPerm(['INVENTORY', 'update'], ['PURCHASE', 'update'])
  @Post(':id/deactivate')
  async deactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return await this.s.setActive(id, false, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @AnyPerm(['INVENTORY', 'update'], ['PURCHASE', 'update'])
  @Post(':id/reactivate')
  async reactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return await this.s.setActive(id, true, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  // --- QUẢN LÝ BẢNG GIÁ NPL ---

  @AnyPerm(['INVENTORY', 'create'], ['PURCHASE', 'create'])
  @Post(':id/material-price')
  async addPrice(@Param('id') id: number, @Body() b: any) {
    return await this.s.addMaterialPrice(id, b); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'delete'], ['PURCHASE', 'delete'])
  @Delete('material-price/:id')
  async removePrice(@Param('id') id: number) {
    return await this.s.deleteMaterialPrice(id); // Dùng await
  }

  // --- QUẢN LÝ BẢNG GIÁ CHUNG (ManufacturersPage.tsx) ---
  @AnyPerm(['INVENTORY', 'create'], ['PURCHASE', 'create'])
  @Post('price')
  async addSupplierPrice(@Body() b: any, @Req() req?: any) {
    return await this.s.addSupplierPrice(b, req?.user); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'update'], ['PURCHASE', 'update'])
  @Patch(':supplierId/routings/:routingId')
  async updateRouting(@Param('supplierId') supplierId: number, @Param('routingId') routingId: number, @Body() b: any) {
    return await this.s.updateSupplierRouting(supplierId, routingId, b);
  }

  @AnyPerm(['INVENTORY', 'update'], ['PURCHASE', 'update'])
  @Delete(':supplierId/routings/:routingId')
  async removeRouting(@Param('supplierId') supplierId: number, @Param('routingId') routingId: number, @Req() req?: any) {
    return await this.s.removeSupplierRouting(supplierId, routingId, req?.user);
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @RequireAnyPermission(['INVENTORY', 'can_view'], ['PURCHASE', 'can_view'])
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Post('check-price')
  async checkPrice(@Body() b: any) {
    return await this.s.checkPrice(b.supplierId, b.processId); // Dùng await
  }
}
