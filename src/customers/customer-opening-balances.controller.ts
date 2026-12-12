import { Body, Controller, Delete, Get, Param, ParseIntPipe, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Perm, RequirePermission } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { CustomerOpeningBalancesService } from './customer-opening-balances.service';

/** Công nợ khách: số dư đầu kỳ chuyển đổi và sổ chi tiết công nợ. */
@Controller('customer-debts')
@CorePackage()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CustomerOpeningBalancesController {
  constructor(private readonly s: CustomerOpeningBalancesService) {}

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('opening-balances')
  list() {
    return this.s.list();
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Put('opening-balances/:customerId')
  upsert(@Param('customerId', ParseIntPipe) customerId: number, @Body() body: any, @Req() req: any) {
    const requestKey =
      body?.request_key || body?.requestKey || (req?.headers?.['x-client-request-id'] as string) || null;
    return this.s.upsert(
      customerId,
      { amount: body?.amount, as_of_date: body?.as_of_date, document: body?.document, note: body?.note },
      { actor: req?.user?.username || null, requestKey },
    );
  }

  @Perm('FINANCE', 'delete')
  @RequirePermission('FINANCE', 'can_delete')
  @Delete('opening-balances/:customerId')
  remove(@Param('customerId', ParseIntPipe) customerId: number) {
    return this.s.remove(customerId);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':customerId/ledger')
  ledger(
    @Param('customerId', ParseIntPipe) customerId: number,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.s.getLedger(customerId, from, to);
  }
}
