import {
  Body,
  Controller,
  Get,
  Param,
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
  constructor(private readonly service: AccountingPeriodService) {}

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get()
  listPeriods(@Query('year') year?: string) {
    return this.service.listPeriods(year ? Number(year) : undefined);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('audit-logs')
  getAllAuditLogs(
    @Query('periodKey') periodKey?: string,
    @Query('limit') limit?: string,
  ) {
    return this.service.getAuditLogs(
      periodKey,
      limit ? Number(limit) : 50,
    );
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':periodKey')
  getPeriodDetail(@Param('periodKey') periodKey: string) {
    return this.service.getPeriodDetail(periodKey);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Put(':periodKey/reconciliation')
  saveReconciliation(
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
    return this.service.saveReconciliation(periodKey, body, req.user);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post(':periodKey/lock')
  lockPeriod(
    @Param('periodKey') periodKey: string,
    @Body() body: { note?: string },
    @Req() req: any,
  ) {
    return this.service.lockPeriod(periodKey, body, req.user);
  }

  @Perm('FINANCE', 'delete')
  @RequirePermission('FINANCE', 'can_delete')
  @Post(':periodKey/reopen')
  reopenPeriod(
    @Param('periodKey') periodKey: string,
    @Body() body: { reason?: string },
    @Req() req: any,
  ) {
    return this.service.reopenPeriod(periodKey, body, req.user);
  }
}
