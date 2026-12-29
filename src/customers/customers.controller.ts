import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import { BadRequestException, Controller, Get, Post, Put, Delete, Body, Param, Query, Req, UseGuards, Optional, Inject } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CustomerType } from './customer.entity';
import { CUSTOMER_FINANCE_VIEW } from './customer-credit-visibility.interceptor';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, Perm } from '../auth/permissions.decorator';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../common/packages/entitlement-provider.interface';
import { sanitizeBookingForUser } from '../products/booking-visibility.helper';
import { catalogActorFromRequest, catalogReasonFrom, parseIncludeInactive } from '../common/utils/catalog-delete.util';

const INT_RE = /^\d+$/;

/** Kiểm tham số phân trang của GET /customers; trả null khi không có `page` (giữ hành vi cũ). */
export function parseCustomerPageQuery(raw: {
  page?: string; page_size?: string; q?: string; sort?: string;
  limit?: string; compact?: string; lite?: string;
}): { page: number; pageSize: number; q: string; sort: 'id:asc' | 'id:desc' } | null {
  if (raw.page === undefined) return null;
  if (raw.limit !== undefined || raw.compact !== undefined || raw.lite !== undefined) {
    throw new BadRequestException('page không dùng chung với lite/compact/limit');
  }
  const str = (v: unknown, name: string): string => {
    if (typeof v !== 'string') throw new BadRequestException(`${name} không hợp lệ`);
    return v;
  };
  const pageStr = str(raw.page, 'page');
  if (!INT_RE.test(pageStr) || Number(pageStr) < 1 || !Number.isSafeInteger(Number(pageStr))) {
    throw new BadRequestException('page phải là số nguyên >= 1');
  }
  let pageSize = 20;
  if (raw.page_size !== undefined) {
    const ps = str(raw.page_size, 'page_size');
    if (!INT_RE.test(ps) || Number(ps) < 1 || Number(ps) > 100) {
      throw new BadRequestException('page_size phải là số nguyên từ 1 đến 100');
    }
    pageSize = Number(ps);
  }
  let sort: 'id:asc' | 'id:desc' = 'id:desc';
  if (raw.sort !== undefined) {
    if (raw.sort !== 'id:asc' && raw.sort !== 'id:desc') throw new BadRequestException('sort chỉ nhận id:asc hoặc id:desc');
    sort = raw.sort;
  }
  let q = '';
  if (raw.q !== undefined) {
    q = str(raw.q, 'q');
    if (q.length > 200) throw new BadRequestException('q tối đa 200 ký tự');
  }
  return { page: Number(pageStr), pageSize, q, sort };
}

@Controller('customers')
@CorePackage()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CustomersController {
  constructor(
    private readonly s: CustomersService,
    @Optional() private readonly permCache?: PermissionCacheService,
    @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
  ) { }

  private async canViewFinance(req?: any): Promise<boolean> {
    if (req?.[CUSTOMER_FINANCE_VIEW] !== undefined) return req[CUSTOMER_FINANCE_VIEW];
    const groupId = req?.user?.groupId ?? req?.user?.group_id;
    if (!groupId || !this.permCache) return false;
    return this.permCache.hasAny(groupId, [{ module: 'FINANCE', action: 'view' }]);
  }

  private stripCreditBalance<T extends Record<string, any>>(customer: T | null | undefined, allowFinance: boolean): T | null | undefined {
    if (!customer || allowFinance) return customer;
    const { credit_balance: _stripped, ...rest } = customer;
    return rest as T;
  }

  @Perm('SALES', 'create') @Post() @RequirePermission('SALES', 'can_create') async create(@Body() b: any, @Req() req?: any) {
    const created = await this.s.create(b, req?.user ?? null);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(created as any, allowFinance);
  }
  @Perm('SALES', 'view') @Get() @RequirePermission('SALES', 'can_view') async findAll(
    @Query('type') type?: CustomerType,
    @Query('limit') limit?: string,
    @Query('compact') compact?: string,
    @Req() req?: any,
    @Query('include_inactive') includeInactive?: string,
    @Query('lite') lite?: string,
    @Query('page') page?: string,
    @Query('page_size') pageSize?: string,
    @Query('q') q?: string,
    @Query('sort') sort?: string,
  ) {
    const paging = parseCustomerPageQuery({ page, page_size: pageSize, q, sort, limit, compact, lite });
    if (paging) {
      const result = await this.s.findPage({
        page: paging.page, pageSize: paging.pageSize, q: paging.q, sort: paging.sort,
        type, includeInactive: parseIncludeInactive(includeInactive),
      }, req?.user ?? null);
      const allowFin = await this.canViewFinance(req);
      return { items: result.items.map((row) => this.stripCreditBalance(row, allowFin)), total: result.total };
    }
    const isLite = lite === '1' || lite === 'true';
    const rows = await this.s.findAll({
      type,
      limit: limit ? parseInt(limit, 10) : undefined,
      compact: compact === 'true',
      includeInactive: parseIncludeInactive(includeInactive),
      lite: isLite,
    }, req?.user ?? null);
    if (isLite) {
      // Áp bản nhẹ cả khi đi kèm compact=true (nhánh compact trả sớm trong service).
      return Array.isArray(rows) ? rows.map((row) => this.s.toLiteCustomer(row as any)) : rows;
    }
    const allowFinance = await this.canViewFinance(req);
    return Array.isArray(rows) ? rows.map((row) => this.stripCreditBalance(row, allowFinance)) : rows;
  }
  @Perm('SALES', 'view')
  @Get('check-duplicate')
  @RequirePermission('SALES', 'can_view')
  checkDuplicate(@Query('phone') phone?: string, @Query('email') email?: string, @Query('excludeId') excludeId?: number, @Req() req?: any) {
    return this.s.checkDuplicate({ phone, email, excludeId: excludeId ? Number(excludeId) : undefined }, req?.user ?? null);
  }

  @Perm('SALES', 'view')
  @Get(':id')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_view')
  async findOne(@Param('id') id: number, @Req() req?: any) {
    const customer = await this.s.findOne(id, req?.user ?? null);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(customer as any, allowFinance);
  }
  @Perm('SALES', 'update')
  @Put(':id')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id', reassign: true })
  @RequirePermission('SALES', 'can_update')
  async update(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    const updated = await this.s.update(id, b, req?.user ?? null);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(updated as any, allowFinance);
  }
  @Perm('SALES', 'delete')
  @Delete(':id')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_delete')
  remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.s.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }

  @Perm('SALES', 'update')
  @Post(':id/deactivate')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_update')
  deactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.s.setActive(id, false, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('SALES', 'update')
  @Post(':id/reactivate')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_update')
  reactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.s.setActive(id, true, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('SALES', 'update')
  @Post(':id/convert-to-customer')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_update')
  async convertToCustomer(@Param('id') id: number, @Req() req?: any) {
    const converted = await this.s.convertToCustomer(Number(id));
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(converted as any, allowFinance);
  }

  @Perm('SALES', 'update')
  @Post(':id/impersonate')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  @RequirePermission('SALES', 'can_update')
  async impersonate(@Param('id') id: number) {
    return this.s.impersonate(id);
  }


  @Perm('SALES', 'create')
  @Post(':id/follow')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  addHistory(@Param('id') id: number, @Body('note') note: string) {
    return this.s.addHistory(id, note);
  }

  @Perm('SALES', 'view')
  @Get(':id/orders')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  async getOrders(@Param('id') id: number, @Req() req?: any) {
    const orders = await this.s.getOrders(id, req?.user ?? null);
    return sanitizeBookingForUser(req?.user, orders, this.entitlements, this.permCache);
  }

  @Perm('SALES', 'update')
  @Put(':id/bod-follow-up')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  updateBodFollowUp(@Param('id') id: number, @Body() b: any) {
    return this.s.updateBodFollowUp(id, b);
  }

  // --- LEAD CARE: COMMENTS ---
  @Perm('SALES', 'view')
  @Get(':id/comments')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  getComments(@Param('id') id: number, @Req() req: any) {
    return this.s.getComments(id, req.user);
  }

  @Perm('SALES', 'create')
  @Post(':id/comment')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  addComment(@Param('id') id: number, @Body() body: any) {
    return this.s.addComment(id, body.content, body.sender, body.name, body.comment_type, body.mentioned_user_ids);
  }

  // --- CUSTOMER CREDIT ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':id/credits')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  getCredits(@Param('id') id: number, @Req() req: any) {
    return this.s.getCreditHistory(id, req.user);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post(':id/credits')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  addCredit(@Param('id') id: number, @Body() body: any, @Req() req: any) {
    const idempotencyKey =
      body?.idempotency_key ||
      body?.idempotencyKey ||
      (req?.headers?.['x-client-request-id'] as string) ||
      undefined;
    return this.s.addCredit(id, body.amount, body.type, body.note, body.reference_code, {
      salesOrderId: body?.sales_order_id ? Number(body.sales_order_id) : undefined,
      idempotencyKey,
      createdBy: req?.user?.username || undefined,
    });
  }

  // --- CUSTOMER 360 PORTRAIT ---
  @Perm('SALES', 'view')
  @Get(':id/portrait-360')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  async getPortrait360(@Param('id') id: number, @Req() req?: any) {
    const data = await this.s.getPortrait360Data(id, req?.user ?? null);
    const allowFinance = await this.canViewFinance(req);
    const scopedData = !allowFinance && data?.customer
      ? {
        ...data,
        customer: this.stripCreditBalance(data.customer, false),
      }
      : data;
    return sanitizeBookingForUser(req?.user, scopedData, this.entitlements, this.permCache);
  }

  @Perm('SALES', 'update')
  @Put(':id/portrait-notes')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'id' })
  updatePortraitNotes(@Param('id') id: number, @Body('notes') notes: string) {
    return this.s.updatePortraitNotes(id, notes || '');
  }
}
