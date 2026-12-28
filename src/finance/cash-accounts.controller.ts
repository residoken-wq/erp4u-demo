import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Optional,
  Post,
  Put,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CashAccountsService } from './cash-accounts.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Perm, RequirePermission } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';

@Controller('finance/cash-accounts')
@RequiresPackage(PackageKey.FINANCE)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['FINANCE'] })
export class CashAccountsController {
  constructor(
    private readonly service: CashAccountsService,
    @Optional() private readonly ownerScope?: SalesOwnerScopeService,
  ) {}

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get()
  findAll(
    @Query('includeInactive') includeInactive?: string,
    @Query('includeSystem') includeSystem?: string,
    @Query('type') type?: string,
    @Query('q') q?: string,
  ) {
    return this.service.findAll({
      includeInactive: includeInactive === 'true',
      includeSystem: includeSystem === 'false' ? false : true,
      type,
      q,
    });
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('defaults')
  getDefaults() {
    return this.service.getDefaults();
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Put('defaults')
  updateDefaults(@Body() body: any, @Req() req: any) {
    return this.service.updateDefaults(body, req.user);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('ledger')
  async getLedger(
    @Query('accountId') accountId?: string,
    @Query('month') month?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeUnclassified') includeUnclassified?: string,
    @Req() req?: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.getLedger({
      accountId: accountId ? Number(accountId) : undefined,
      month,
      dateFrom,
      dateTo,
      includeUnclassified: includeUnclassified === 'false' ? false : true,
    });
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('ledger/export')
  async exportLedgerCsv(
    @Res() res: Response,
    @Query('accountId') accountId?: string,
    @Query('month') month?: string,
    @Query('dateFrom') dateFrom?: string,
    @Query('dateTo') dateTo?: string,
    @Query('includeUnclassified') includeUnclassified?: string,
    @Req() req?: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    const { filename, csv } = await this.service.exportLedgerCsv({
      accountId: accountId ? Number(accountId) : undefined,
      month,
      dateFrom,
      dateTo,
      includeUnclassified: includeUnclassified === 'false' ? false : true,
    });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('unclassified')
  async getUnclassified(
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('month') month?: string,
    @Query('search') search?: string,
    @Req() req?: any,
    @Query('count_only') countOnly?: string,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    const query = { type, status, month, search };
    return countOnly === '1'
      ? this.service.countUnclassifiedTransactions(query)
      : this.service.getUnclassifiedTransactions(query);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('allocation-logs')
  async getAllocationLogs(@Query('limit') limit?: string, @Req() req?: any) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.getAllocationLogs(limit ? Number(limit) : 50);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('allocate')
  async allocateTransactions(@Body() body: any, @Req() req: any) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.allocateTransactions(body, req.user);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.service.findOneSafe(Number(id));
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post()
  create(@Body() body: any, @Req() req: any) {
    return this.service.create(body, req.user);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Put(':id')
  update(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.service.update(Number(id), body, req.user);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post(':id/set-default')
  setDefault(@Param('id') id: string, @Req() req: any) {
    return this.service.setDefault(Number(id), req.user);
  }

  @Perm('FINANCE', 'delete')
  @RequirePermission('FINANCE', 'can_delete')
  @Delete(':id')
  remove(@Param('id') id: string, @Req() req: any) {
    return this.service.remove(Number(id), req.user);
  }
}
