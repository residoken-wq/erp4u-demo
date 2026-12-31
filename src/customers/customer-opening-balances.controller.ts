import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { AnyPerm, Perm, RequireAnyPermission, RequirePermission } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { CustomerOpeningBalancesService } from './customer-opening-balances.service';

const INT_RE = /^\d+$/;

/** Kiểm tham số phân trang của GET /customer-debts/opening-balances; trả null khi không có `page`. */
export function parseOpeningBalancePageQuery(raw: {
  page?: string;
  limit?: string;
  q?: string;
}): { page: number; limit: number; q: string } | null {
  if (raw.page === undefined) return null;
  const str = (v: unknown, name: string): string => {
    if (typeof v !== 'string') throw new BadRequestException(`${name} không hợp lệ`);
    return v;
  };
  const pageStr = str(raw.page, 'page');
  const page = Number(pageStr);
  if (!INT_RE.test(pageStr) || page < 1 || !Number.isSafeInteger(page)) {
    throw new BadRequestException('page phải là số nguyên >= 1');
  }
  let limit = 20;
  if (raw.limit !== undefined) {
    const limitStr = str(raw.limit, 'limit');
    const parsedLimit = Number(limitStr);
    if (!INT_RE.test(limitStr) || parsedLimit < 1 || parsedLimit > 100) {
      throw new BadRequestException('limit phải là số nguyên từ 1 đến 100');
    }
    limit = parsedLimit;
  }
  if (!Number.isSafeInteger((page - 1) * limit)) {
    throw new BadRequestException('page vượt giới hạn');
  }
  let q = '';
  if (raw.q !== undefined) {
    q = str(raw.q, 'q');
    if (q.length > 200) throw new BadRequestException('q tối đa 200 ký tự');
  }
  return { page, limit, q };
}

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
  async list(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    const paging = parseOpeningBalancePageQuery({ page, limit, q });
    if (paging) return this.s.listPage(paging);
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
