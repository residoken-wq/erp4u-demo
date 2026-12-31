import { BadRequestException, Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { AuthOnly } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { LookupsService } from './lookups.service';
import { parseOrderCodes } from '../common/order-codes';

@Controller('lookups')
@CorePackage()
@UseGuards(JwtAuthGuard)
@AuthOnly()
export class LookupsController {
  constructor(private readonly lookupsService: LookupsService) {}

  @Get('users')
  getUsers(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getUsers(q, limit ? Number(limit) : undefined);
  }

  @Get('products')
  getProducts(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('ids') ids?: string,
  ) {
    return this.lookupsService.getProducts(
      q,
      limit ? Number(limit) : undefined,
      this.parseProductIds(ids),
    );
  }

  @Get('customers')
  getCustomers(@Query('q') q?: string, @Query('limit') limit?: string, @Req() req?: any) {
    return this.lookupsService.getCustomers(q, limit ? Number(limit) : undefined, req?.user ?? null);
  }

  @Get('suppliers')
  getSuppliers(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('type') type?: string,
  ) {
    return this.lookupsService.getSuppliers(q, limit ? Number(limit) : undefined, type);
  }

  @Get('warehouses')
  getWarehouses(
    @Query('q') q?: string,
    @Query('limit') limit?: string,
    @Query('includeInactive') includeInactive?: string,
    @Query('includeSample') includeSample?: string,
  ) {
    return this.lookupsService.getWarehouses(
      q,
      limit ? Number(limit) : undefined,
      includeInactive === 'true',
      includeSample === 'true',
    );
  }

  @Get('employees')
  getEmployees(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getEmployees(q, limit ? Number(limit) : undefined);
  }

  @Get('categories')
  getCategories(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getCategories(q, limit ? Number(limit) : undefined);
  }

  @Get('materials')
  getMaterials(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getMaterials(q, limit ? Number(limit) : undefined);
  }

  @Get('projects')
  getProjects(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getProjects(q, limit ? Number(limit) : undefined);
  }

  @Get('project-tasks')
  getProjectTasks(
    @Query('project_id') projectId?: string,
    @Query('q') q?: string,
    @Query('limit') limit?: string,
  ) {
    if (!projectId || !projectId.trim() || isNaN(Number(projectId)) || Number(projectId) <= 0) {
      throw new BadRequestException('project_id là bắt buộc');
    }
    return this.lookupsService.getProjectTasks(
      Number(projectId),
      q,
      limit ? Number(limit) : undefined,
    );
  }

  @Get('cash-accounts')
  getCashAccounts(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getCashAccounts(q, limit ? Number(limit) : undefined);
  }

  @Get('sales-orders')
  getSalesOrders(@Query('q') q?: string, @Query('limit') limit?: string, @Req() req?: any,
    @Query('codes') codes?: unknown) {
    if (codes !== undefined) {
      return this.lookupsService.getSalesOrders(undefined, undefined, req?.user ?? null, parseOrderCodes(codes, 200));
    }
    return this.lookupsService.getSalesOrders(q, this.parseMinimalLookupLimit(q, limit), req?.user ?? null);
  }

  @Get('user-groups')
  getUserGroups(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getUserGroups(q, this.parseMinimalLookupLimit(q, limit));
  }

  @Get('purchase-orders')
  getPurchaseOrders(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getPurchaseOrders(q, this.parseMinimalLookupLimit(q, limit));
  }

  @Get('processes')
  getProcesses(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getProcesses(q, this.parseMinimalLookupLimit(q, limit));
  }

  @Get('pfos')
  getPfos(@Query('q') q?: string, @Query('limit') limit?: string) {
    return this.lookupsService.getPfos(q, this.parseMinimalLookupLimit(q, limit));
  }

  private parseMinimalLookupLimit(q?: string, limit?: string): number | undefined {
    if (q !== undefined && typeof q !== 'string') {
      throw new BadRequestException('q phải là chuỗi');
    }
    if (limit === undefined) return undefined;

    const value = Number(limit);
    if (typeof limit !== 'string' || !/^\d+$/.test(limit) || !Number.isSafeInteger(value) || value < 1) {
      throw new BadRequestException('limit phải là số nguyên dương');
    }
    return value;
  }

  private parseProductIds(ids?: string): number[] | undefined {
    if (ids === undefined) return undefined;
    if (typeof ids !== 'string' || !ids.trim()) {
      throw new BadRequestException('ids phải là danh sách số nguyên dương cách nhau bởi dấu phẩy');
    }

    const parts = ids.split(',');
    if (parts.length > 200) {
      throw new BadRequestException('ids tối đa 200 phần tử');
    }

    const parsed: number[] = [];
    for (const part of parts) {
      const trimmed = part.trim();
      const num = Number(trimmed);
      if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(num) || num < 1) {
        throw new BadRequestException('ids phải gồm các số nguyên dương');
      }
      parsed.push(num);
    }

    return Array.from(new Set(parsed));
  }
}
