import { AnyPerm, AuthOnly, RequireAnyPermission } from '../auth/permissions.decorator';
import { Controller, Get, Post, Body, Param, Put, Delete, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { SuppliersService } from './suppliers.service';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { CostVisible } from '../auth/cost-visibility';

@Controller('suppliers')
@CorePackage()
@CostVisible({
  modules: ['PURCHASE', 'INVENTORY', 'FINANCE'],
  purchaseKeys: ['cost_per_unit', 'cost_price', 'price'],
})
export class SuppliersController {
  constructor(private readonly s: SuppliersService) { }

  // --- CRUD NHÀ CUNG CẤP ---

  @AnyPerm(['INVENTORY', 'create'], ['PURCHASE', 'create'])
  @Post()
  async create(@Body() b: any) {
    return await this.s.create(b); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get()
  async findAll() {
    return await this.s.findAll(); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get(':id')
  async findOne(@Param('id') id: number) {
    return await this.s.findOne(id); // Dùng await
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
  async update(@Param('id') id: number, @Body() b: any) {
    return await this.s.update(id, b); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'delete'], ['PURCHASE', 'delete'])
  @Delete(':id')
  async remove(@Param('id') id: number) {
    return await this.s.remove(id); // Dùng await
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
  async addSupplierPrice(@Body() b: any) {
    return await this.s.addSupplierPrice(b); // Dùng await
  }

  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @RequireAnyPermission(['INVENTORY', 'can_view'], ['PURCHASE', 'can_view'])
  @UseGuards(JwtAuthGuard, PermissionsGuard)
  @Post('check-price')
  async checkPrice(@Body() b: any) {
    return await this.s.checkPrice(b.supplierId, b.processId); // Dùng await
  }
}