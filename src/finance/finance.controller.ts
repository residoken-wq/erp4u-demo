import { Controller, Get, Post, Put, Delete, Body, Param, Query, Req, UseGuards } from '@nestjs/common';
import { FinanceService } from './finance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, Perm } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';

@Controller('finance')
@RequiresPackage(PackageKey.FINANCE)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['FINANCE'] })
export class FinanceController {
  constructor(private readonly s: FinanceService) { }

  @Perm('FINANCE', 'view') @Get('summary') @RequirePermission('FINANCE', 'can_view') getSummary() { return this.s.getSummary(); }
  @Perm('FINANCE', 'view') @Get('categories') @RequirePermission('FINANCE', 'can_view') getCategories() { return this.s.getCategories(); }
  @Perm('FINANCE', 'create') @Post('categories') @RequirePermission('FINANCE', 'can_create') createCategory(@Body() b: any) { return this.s.createCategory(b); }
  @Perm('FINANCE', 'update') @Put('categories/:id') @RequirePermission('FINANCE', 'can_update') updateCategory(@Param('id') id: number, @Body() b: any) { return this.s.updateCategory(id, b); }
  @Perm('FINANCE', 'delete') @Delete('categories/:id') @RequirePermission('FINANCE', 'can_delete') deleteCategory(@Param('id') id: number) { return this.s.deleteCategory(id); }

  @Perm('FINANCE', 'view')
  @Get('transactions')
  @RequirePermission('FINANCE', 'can_view')
  getTransactions(
    @Query('month') month?: string,
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('accountId') accountId?: string,
  ) {
    return this.s.getAllTransactions(month, type, status, accountId);
  }
  @Perm('FINANCE', 'create') @Post('transactions') @RequirePermission('FINANCE', 'can_create') createTransaction(@Body() b: any) { return this.s.createTransaction(b); }
  @Perm('FINANCE', 'update') @Put('transactions/:id') @RequirePermission('FINANCE', 'can_update') updateTransaction(@Param('id') id: number, @Body() b: any) { return this.s.updateTransaction(id, b); }
  @Perm('FINANCE', 'delete') @Delete('transactions/:id') @RequirePermission('FINANCE', 'can_delete') deleteTransaction(@Param('id') id: number) { return this.s.deleteTransaction(id); }

  @Perm('FINANCE', 'update')
  @Put('transactions/:id/approve')
  @RequirePermission('FINANCE', 'can_update')
  approveTransaction(
    @Param('id') id: string,
    @Body() body: { paymentMethod?: string; date?: string; note?: string; accountingInvoiceCode?: string; cash_account_id?: number },
  ) {
    return this.s.approveTransaction(Number(id), body);
  }

  @Perm('FINANCE', 'create')
  @Post('delivery-expense/batch')
  @RequirePermission('FINANCE', 'can_create')
  createBatchDeliveryExpense(
    @Body() body: { deliveryIds: number[]; note?: string; partnerName?: string; date?: string; cash_account_id?: number },
  ) {
    return this.s.createBatchDeliveryExpense(body?.deliveryIds || [], body);
  }

  @Perm('FINANCE', 'create')
  @Post('delivery-expense/:deliveryId')
  @RequirePermission('FINANCE', 'can_create')
  createDeliveryExpense(
    @Param('deliveryId') deliveryId: string,
    @Body() body?: any,
  ) {
    return this.s.createOrUpdateDeliveryShippingExpense(Number(deliveryId), body);
  }

  // --- MỚI: BÁO CÁO TÀI CHÍNH ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('report')
  getReport(@Query('month') month: string, @Query('year') year: string) {
    return this.s.getFinancialReport(month, year);
  }
  
  @Perm('FINANCE', 'view')
  @Get('so-profit')
  @RequirePermission('FINANCE', 'can_view')
  getSOProfit(@Query('month') month: string) {
    return this.s.getSOProfitList(month);
  }
  // -----------------------------

  // --- MỚI: API LỊCH SỬ THANH TOÁN CỦA 1 ĐƠN HÀNG ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('history/:refCode')
  getHistory(@Param('refCode') refCode: string) {
    return this.s.getTransactionsByRef(refCode);
  }
  // --------------------------------------------------

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('payment') createPayment(@Body() b: any) { return this.s.createPayment(b); }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('payment/po')
  createPOPayment(@Body() b: any) {
    // b includes: amount, poCode, note, date, vatCode, vatUrl
    return this.s.createPOPayment(b);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('payment/bulk-po')
  createBulkPOPayment(@Body() b: any) {
    return this.s.createBulkPoPayment(b);
  }

  // --- FIX DATA ENDPOINT ---
  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('payment/fix-mapping')
  fixMapping() {
    return this.s.mapOldTransactions();
  }

  // --- FIN-010: CẤN TRỪ SỐ DƯ CREDIT KHÁCH HÀNG VÀO SO & ĐẢO BÚT TOÁN BÙ ---
  @Perm('FINANCE', 'view')
  @Get('credit-offsets/customer/:customerId')
  @RequirePermission('FINANCE', 'can_view')
  getCustomerCreditSummary(
    @Param('customerId') customerId: string,
    @Query('orderCode') orderCode?: string,
  ) {
    return this.s.getCustomerCreditSummary(Number(customerId), orderCode);
  }

  @Perm('FINANCE', 'create')
  @Post('credit-offsets')
  @RequirePermission('FINANCE', 'can_create')
  applyCreditOffset(@Body() body: any, @Req() req: any) {
    const idempotencyKey =
      body?.idempotency_key ||
      body?.idempotencyKey ||
      (req?.headers?.['x-client-request-id'] as string) ||
      undefined;
    return this.s.applyCreditOffset({ ...body, idempotencyKey }, req?.user);
  }

  @Perm('FINANCE', 'update')
  @Post('credit-offsets/by-transaction/:transactionId/reverse')
  @RequirePermission('FINANCE', 'can_update')
  reverseCreditOffsetByTransaction(
    @Param('transactionId') transactionId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const idempotencyKey =
      body?.idempotency_key ||
      body?.idempotencyKey ||
      (req?.headers?.['x-client-request-id'] as string) ||
      undefined;
    return this.s.reverseCreditOffsetByTransaction(
      Number(transactionId),
      { ...body, idempotencyKey },
      req?.user,
    );
  }

  @Perm('FINANCE', 'update')
  @Post('credit-offsets/:creditId/reverse')
  @RequirePermission('FINANCE', 'can_update')
  reverseCreditOffset(
    @Param('creditId') creditId: string,
    @Body() body: any,
    @Req() req: any,
  ) {
    const idempotencyKey =
      body?.idempotency_key ||
      body?.idempotencyKey ||
      (req?.headers?.['x-client-request-id'] as string) ||
      undefined;
    return this.s.reverseCreditOffset(
      Number(creditId),
      { ...body, idempotencyKey },
      req?.user,
    );
  }
}