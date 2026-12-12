import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, UseGuards, Optional } from '@nestjs/common';
import { CustomersService } from './customers.service';
import { CustomerType } from './customer.entity';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, Perm } from '../auth/permissions.decorator';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { catalogActorFromRequest, catalogReasonFrom, parseIncludeInactive } from '../common/utils/catalog-delete.util';

@Controller('customers')
@CorePackage()
@UseGuards(JwtAuthGuard, PermissionsGuard)
export class CustomersController {
  constructor(
    private readonly s: CustomersService,
    @Optional() private readonly permCache?: PermissionCacheService,
  ) { }

  private async canViewFinance(req?: any): Promise<boolean> {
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
    const created = await this.s.create(b);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(created as any, allowFinance);
  }
  @Perm('SALES', 'view') @Get() @RequirePermission('SALES', 'can_view') async findAll(
    @Query('type') type?: CustomerType,
    @Query('limit') limit?: string,
    @Query('compact') compact?: string,
    @Req() req?: any,
    @Query('include_inactive') includeInactive?: string,
  ) {
    const rows = await this.s.findAll({
      type,
      limit: limit ? parseInt(limit, 10) : undefined,
      compact: compact === 'true',
      includeInactive: parseIncludeInactive(includeInactive),
    });
    const allowFinance = await this.canViewFinance(req);
    return Array.isArray(rows) ? rows.map((row) => this.stripCreditBalance(row, allowFinance)) : rows;
  }
  @Perm('SALES', 'view')
  @Get('check-duplicate')
  @RequirePermission('SALES', 'can_view')
  checkDuplicate(@Query('phone') phone?: string, @Query('email') email?: string, @Query('excludeId') excludeId?: number) {
    return this.s.checkDuplicate({ phone, email, excludeId: excludeId ? Number(excludeId) : undefined });
  }

  @Perm('SALES', 'view') @Get(':id') @RequirePermission('SALES', 'can_view') async findOne(@Param('id') id: number, @Req() req?: any) {
    const customer = await this.s.findOne(id);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(customer as any, allowFinance);
  }
  @Perm('SALES', 'update') @Put(':id') @RequirePermission('SALES', 'can_update') async update(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    const updated = await this.s.update(id, b);
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(updated as any, allowFinance);
  }
  @Perm('SALES', 'delete') @Delete(':id') @RequirePermission('SALES', 'can_delete') remove(@Param('id') id: number, @Req() req?: any, @Body() b?: any, @Query() q?: any) {
    return this.s.remove(id, catalogActorFromRequest(req), catalogReasonFrom(b, q));
  }

  @Perm('SALES', 'update')
  @Post(':id/deactivate')
  @RequirePermission('SALES', 'can_update')
  deactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.s.setActive(id, false, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('SALES', 'update')
  @Post(':id/reactivate')
  @RequirePermission('SALES', 'can_update')
  reactivate(@Param('id') id: number, @Body() b: any, @Req() req?: any) {
    return this.s.setActive(id, true, catalogActorFromRequest(req), catalogReasonFrom(b));
  }

  @Perm('SALES', 'update')
  @Post(':id/convert-to-customer')
  @RequirePermission('SALES', 'can_update')
  async convertToCustomer(@Param('id') id: number, @Req() req?: any) {
    const converted = await this.s.convertToCustomer(Number(id));
    const allowFinance = await this.canViewFinance(req);
    return this.stripCreditBalance(converted as any, allowFinance);
  }

  @Perm('SALES', 'update')
  @Post(':id/impersonate')
  @RequirePermission('SALES', 'can_update')
  async impersonate(@Param('id') id: number) {
    return this.s.impersonate(id);
  }


  @Perm('SALES', 'create')
  @Post(':id/follow')
  addHistory(@Param('id') id: number, @Body('note') note: string) {
    return this.s.addHistory(id, note);
  }

  @Perm('SALES', 'view')
  @Get(':id/orders')
  getOrders(@Param('id') id: number) {
    return this.s.getOrders(id);
  }

  @Perm('SALES', 'update')
  @Put(':id/bod-follow-up')
  updateBodFollowUp(@Param('id') id: number, @Body() b: any) {
    return this.s.updateBodFollowUp(id, b);
  }

  // --- LEAD CARE: COMMENTS ---
  @Perm('SALES', 'view')
  @Get(':id/comments')
  getComments(@Param('id') id: number) {
    return this.s.getComments(id);
  }

  @Perm('SALES', 'create')
  @Post(':id/comment')
  addComment(@Param('id') id: number, @Body() body: any) {
    return this.s.addComment(id, body.content, body.sender, body.name, body.comment_type, body.mentioned_user_ids);
  }

  // --- CUSTOMER CREDIT ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get(':id/credits')
  getCredits(@Param('id') id: number) {
    return this.s.getCreditHistory(id);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post(':id/credits')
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
  async getPortrait360(@Param('id') id: number, @Req() req?: any) {
    const data = await this.s.getPortrait360Data(id);
    const allowFinance = await this.canViewFinance(req);
    if (!allowFinance && data?.customer) {
      return {
        ...data,
        customer: this.stripCreditBalance(data.customer, false),
      };
    }
    return data;
  }

  @Perm('SALES', 'update')
  @Put(':id/portrait-notes')
  updatePortraitNotes(@Param('id') id: number, @Body('notes') notes: string) {
    return this.s.updatePortraitNotes(id, notes || '');
  }
}