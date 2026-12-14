import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { AnyPerm, Perm, RequireAnyPermission, RequirePermission } from '../auth/permissions.decorator';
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
  @Get('conversion-date')
  conversionDate() {
    return this.s.getConversionSetting();
  }

  @Perm('SYSTEM', 'update')
  @RequirePermission('SYSTEM', 'can_update')
  @Put('conversion-date')
  setConversionDate(@Body() body: any) {
    return this.s.setConversionDate(body?.date);
  }

  @Perm('SYSTEM', 'update')
  @RequirePermission('SYSTEM', 'can_update')
  @Post('conversion-date/lock')
  lockConversionDate(@Req() req: any) {
    return this.s.lockConversionDate(req?.user?.username || null);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('opening-balances')
  list() {
    return this.s.list();
  }

  @AnyPerm(['FINANCE', 'create'], ['FINANCE', 'update'])
  @RequireAnyPermission(['FINANCE', 'can_create'], ['FINANCE', 'can_update'])
  @Put('opening-balances/:customerId')
  upsert(@Param('customerId', ParseIntPipe) customerId: number, @Body() body: any, @Req() req: any) {
    const requestKey =
      body?.request_key || body?.requestKey || (req?.headers?.['x-client-request-id'] as string) || null;
    const operation = body?.operation;
    if (operation !== undefined && operation !== 'create' && operation !== 'update') {
      throw new BadRequestException('Thao tác khoản đầu kỳ không hợp lệ');
    }
    return this.s.upsert(
      customerId,
      {
        amount: body?.amount, as_of_date: body?.as_of_date, document: body?.document, note: body?.note,
        confirm_no_overlap: body?.confirm_no_overlap,
      },
      { actor: req?.user?.username || null, groupId: req?.user?.groupId ?? null, requestKey, operation },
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
