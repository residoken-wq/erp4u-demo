import { SalesOwnerScopeService } from '../system/sales-owner-scope.service';
import {
  Body,
  Controller,
  Get,
  Param,
  Optional,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccountingPeriodService } from './accounting-periods.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Perm, RequirePermission } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';

@Controller('finance/periods')
@RequiresPackage(PackageKey.FINANCE)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['FINANCE'] })
export class AccountingPeriodsController {
  constructor(
    private readonly service: AccountingPeriodService,
    @Optional() private readonly ownerScope?: SalesOwnerScopeService,
  ) {}

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get()
  async listPeriods(@Query('year') year?: string, @Req() req?: any) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.listPeriods(year ? Number(year) : undefined);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('audit-logs')
  async getAllAuditLogs(
    @Query('periodKey') periodKey?: string,
    @Query('limit') limit?: string,
    @Req() req?: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.getAuditLogs(
      periodKey,
      limit ? Number(limit) : 50,
    );
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':periodKey')
  async getPeriodDetail(@Param('periodKey') periodKey: string, @Req() req?: any) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.getPeriodDetail(periodKey);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Put(':periodKey/reconciliation')
  async saveReconciliation(
    @Param('periodKey') periodKey: string,
    @Body()
    body: {
      items: Array<{
        cash_account_id: number;
        actual_closing_balance?: number | null;
        note?: string | null;
      }>;
    },
    @Req() req: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.saveReconciliation(periodKey, body, req.user);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post(':periodKey/lock')
  async lockPeriod(
    @Param('periodKey') periodKey: string,
    @Body() body: { note?: string },
    @Req() req: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.lockPeriod(periodKey, body, req.user);
  }

  @Perm('FINANCE', 'delete')
  @RequirePermission('FINANCE', 'can_delete')
  @Post(':periodKey/reopen')
  async reopenPeriod(
    @Param('periodKey') periodKey: string,
    @Body() body: { reason?: string },
    @Req() req: any,
  ) {
    await this.ownerScope?.requireAll(req?.user);
    return this.service.reopenPeriod(periodKey, body, req.user);
  }
}
