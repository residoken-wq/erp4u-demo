import { ForbiddenException } from '@nestjs/common';
import { paymentAccess, prepareReceipt } from './payment-access';
import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import { isLedgerMonthKey } from './ledger-window.util';
import { Controller, Get, Post, Put, Delete, Body, Param, ParseIntPipe, Query, Req, UseGuards, Optional, Inject, forwardRef, BadRequestException } from '@nestjs/common';
import { FinanceService } from './finance.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { AnyPerm, Perm, RequireAnyPermission, RequirePermission } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible, DEFAULT_COST_KEYS } from '../auth/cost-visibility';
import { SalesReturnService } from '../sales/sales-return.service';
import { extractClientRequestId } from '../common/utils/client-request-id.util';
import { HandleSalesReturnVatDto, SettleSalesReturnDto } from '../sales/dto/sales-return.dto';
import { isStocktakeReferenceType } from './cash-account.utils';

/** Bỏ các trường chỉ hệ thống được ghi (vd mã vận đơn COD do webhook ghi) và trường nội bộ có tiền tố "_" khỏi body người dùng. */
export function stripSystemOnlyTransactionFields(body: any) {
  if (!body || typeof body !== 'object') return body;
  const { cod_tracking_code: _codTrackingCode, payment_return_reason: _reason, ...rest } = body;
  return Object.fromEntries(Object.entries(rest).filter(([key]) => !key.startsWith('_')));
}

const FINANCE_COST_KEYS = [...DEFAULT_COST_KEYS, 'total_reversed_cost', 'reversed_cost_amount', 'reversed_cogs'];

@Controller('finance')
@RequiresPackage(PackageKey.FINANCE)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({
  modules: ['FINANCE'],
  keys: FINANCE_COST_KEYS,
  redactCostFields: (record) => {
    if (!isStocktakeReferenceType(record.reference_type)) return;
    delete record.amount;
    if (Array.isArray(record.allocations)) {
      for (const allocation of record.allocations) {
        if (!allocation || typeof allocation !== 'object') continue;
        delete allocation.unit_cost;
        delete allocation.value;
      }
    }
  },
})
export class FinanceController {
  constructor(
    private readonly s: FinanceService,
    @Optional()
    @Inject(forwardRef(() => SalesReturnService))
    private readonly salesReturnService?: SalesReturnService,
  ) { }

  @Perm('FINANCE', 'view') @Get('summary') @RequirePermission('FINANCE', 'can_view') getSummary(@Req() req?: any, @Query('month') month?: string) {
    if (month !== undefined && !isLedgerMonthKey(month)) throw new BadRequestException('Tháng phải có định dạng YYYY-MM');
    return this.s.getSummary(req?.user ?? null, month);
  }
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
    @Req() req?: any,
    @Query('view') view?: string,
  ) {
    if (view !== undefined && view !== 'list') throw new BadRequestException('view phải là list');
    return this.s.getAllTransactions(month, type, status, accountId, req?.user ?? null, view);
  }
  @Perm('FINANCE', 'create') @Post('transactions') @RequireAnyPermission(['FINANCE', 'can_create'])
  createTransaction(@Body() b: any, @Req() req?: any) {
    return this.s.createTransaction(stripSystemOnlyTransactionFields(b), undefined, req?.user ?? null, extractClientRequestId(b, req), paymentAccess(req));
  }
  @AnyPerm(['FINANCE', 'update'], ['SALES', 'update']) @Put('transactions/:id') @RequireAnyPermission(['FINANCE', 'can_update'], ['SALES', 'can_update']) async updateTransaction(@Param('id', ParseIntPipe) id: number, @Body() b: any, @Req() req?: any) {
    return this.s.updateTransaction(id, stripSystemOnlyTransactionFields(b), req?.user ?? null, paymentAccess(req));
  }
  @AnyPerm(['FINANCE', 'delete'], ['SALES', 'update']) @Delete('transactions/:id') @RequireAnyPermission(['FINANCE', 'can_delete'], ['SALES', 'can_update']) async deleteTransaction(@Param('id', ParseIntPipe) id: number, @Req() req?: any) {
    return this.s.deleteTransaction(id, req?.user ?? null, paymentAccess(req));
  }
  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('opening-balances/:id/receipts')
  createOpeningReceipt(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    return this.s.recordOpeningReceipt(id, body, extractClientRequestId(body, req), req?.user ?? null);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('transactions/:id/account')
  accountTransaction(@Param('id') id: string, @Body() body: Parameters<FinanceService['accountTransaction']>[1], @Req() req?: any) {
    return this.s.accountTransaction(Number(id), body, req?.user ?? null);
  }

  @Perm('FINANCE', 'update')
  @Put('transactions/:id/approve')
  @RequireAnyPermission(['FINANCE', 'can_update'])
  async approveTransaction(
    @Param('id') id: string,
    @Body() body: Parameters<FinanceService['approveTransaction']>[1],
    @Req() req?: any,
  ) {
    return this.s.approveTransaction(Number(id), body, req?.user ?? null, paymentAccess(req));
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Put('transactions/:id/return')
  returnPayment(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    return this.s.returnPayment(id, body?.reason, req.user);
  }

  @Perm('FINANCE', 'create')
  @Post('delivery-expense/batch')
  @RequirePermission('FINANCE', 'can_create')
  createBatchDeliveryExpense(
    @Body() body: { deliveryIds: number[]; note?: string; partnerName?: string; date?: string; cash_account_id?: number },
    @Req() req?: any,
  ) {
    return this.s.createBatchDeliveryExpense(body?.deliveryIds || [], body, req?.user ?? null);
  }

  @Perm('FINANCE', 'create')
  @Post('delivery-expense/:deliveryId')
  @RequirePermission('FINANCE', 'can_create')
  createDeliveryExpense(
    @Param('deliveryId') deliveryId: string,
    @Body() body?: any,
    @Req() req?: any,
  ) {
    return this.s.createOrUpdateDeliveryShippingExpense(Number(deliveryId), body, req?.user ?? null);
  }

  // --- MỚI: BÁO CÁO TÀI CHÍNH ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('report')
  getReport(@Query('month') month: string, @Query('year') year: string, @Req() req?: any) {
    return this.s.getFinancialReport(month, year, req?.user ?? null);
  }
  
  @Perm('FINANCE', 'view')
  @Get('so-profit')
  @RequirePermission('FINANCE', 'can_view')
  @CostVisible({ modules: ['FINANCE'], keys: [...FINANCE_COST_KEYS, 'real_expense', 'expense_transactions'] })
  getSOProfit(@Query('month') month: string, @Req() req?: any) {
    return this.s.getSOProfitList(month, req?.user ?? null);
  }
  // -----------------------------

  // --- MỚI: API LỊCH SỬ THANH TOÁN CỦA 1 ĐƠN HÀNG ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('history/:refCode')
  getHistory(@Param('refCode') refCode: string, @Req() req?: any) {
    return this.s.getTransactionsByRef(refCode, req?.user ?? null);
  }
  // --------------------------------------------------

  @AnyPerm(['SALES', 'create'], ['SALES', 'update'], ['FINANCE', 'create'])
  @RequireAnyPermission(['SALES', 'can_create'], ['SALES', 'can_update'], ['FINANCE', 'can_create'])
  @Post('payment')
  createPayment(@Body() b: Parameters<FinanceService['createPayment']>[0], @Req() req?: any) {
    const rights = paymentAccess(req);
    if ((b.type || 'INCOME') === 'INCOME') {
      b = prepareReceipt(b, rights);
      if (!String(b.refCode ?? '').trim() && !b.allocations?.length) throw new BadRequestException('Cần chọn đơn bán');
      if (b.status === 'DRAFT' && rights.salesWrite) b = { ...b, allow_overpayment: true };
    } else if (!rights.financeCreate) throw new ForbiddenException('Cần quyền tạo phiếu tài chính');
    return this.s.createPayment(b, extractClientRequestId(b, req), req?.user ?? null, rights);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('suppliers/:id/debt-adjustment')
  adjustSupplierDebt(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    return this.s.postSupplierBalanceEntry(id, body, req.user);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('suppliers/:id/apply-credit')
  applySupplierCredit(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    return this.s.postSupplierBalanceEntry(id, body, req.user, true);
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('payment/po')
  createPOPayment(@Body() b: any, @Req() req?: any) {
    // b includes: amount, poCode, note, date, vatCode, vatUrl
    return this.s.createPOPayment(b, extractClientRequestId(b, req));
  }

  @Perm('FINANCE', 'create')
  @RequirePermission('FINANCE', 'can_create')
  @Post('payment/bulk-po')
  createBulkPOPayment(@Body() b: any, @Req() req?: any) {
    return this.s.createBulkPoPayment(b, extractClientRequestId(b, req));
  }

  // --- FIX DATA ENDPOINT ---
  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('payment/fix-mapping')
  fixMapping() {
    return this.s.mapOldTransactions();
  }

  // --- SALES RETURN ACCOUNTING & VAT ---
  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('sales-returns')
  listSalesReturnsForFinance(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Req() req?: any,
    @Query('count_only') countOnly?: string,
    @Query('limit_mode') limitMode?: string,
  ) {
    if (!this.salesReturnService) {
      throw new BadRequestException('SalesReturnService chưa sẵn sàng');
    }
    const actor = req?.user ?? null;
    if (limitMode === '1' && countOnly !== '1') {
      return this.salesReturnService.listForFinanceLimited({ status, search }, actor);
    }
    return countOnly === '1'
      ? this.salesReturnService.countForFinance({ status, search }, actor)
      : this.salesReturnService.listForFinance({ status, search }, actor);
  }

  @Perm('FINANCE', 'view')
  @RequirePermission('FINANCE', 'can_view')
  @Get('sales-returns/:id/settlement-summary')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  getSalesReturnSettlementSummary(@Param('id', ParseIntPipe) id: number) {
    if (!this.salesReturnService) {
      throw new BadRequestException('SalesReturnService chưa sẵn sàng');
    }
    return this.salesReturnService.getAccountingSummary(id);
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('sales-returns/:id/settle')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  settleSalesReturn(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SettleSalesReturnDto,
    @Req() req: any,
  ) {
    if (!this.salesReturnService) {
      throw new BadRequestException('SalesReturnService chưa sẵn sàng');
    }
    const requestKey =
      (req?.headers?.['x-client-request-id'] as string) || body?.request_key;
    return this.salesReturnService.settleReturn(
      id,
      { ...body, request_key: requestKey },
      req?.user,
    );
  }

  @Perm('FINANCE', 'update')
  @RequirePermission('FINANCE', 'can_update')
  @Post('sales-returns/:id/vat')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  handleSalesReturnVat(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: HandleSalesReturnVatDto,
    @Req() req: any,
  ) {
    if (!this.salesReturnService) {
      throw new BadRequestException('SalesReturnService chưa sẵn sàng');
    }
    return this.salesReturnService.handleReturnVat(id, body, req?.user);
  }

  // --- FIN-010: CẤN TRỪ SỐ DƯ CREDIT KHÁCH HÀNG VÀO SO & ĐẢO BÚT TOÁN BÙ ---
  // Kinh doanh xem số dư Credit của khách mình phụ trách khi mở đơn (30/12/2026); cấn trừ vẫn cần FINANCE.
  @AnyPerm(['FINANCE', 'view'], ['SALES', 'view'])
  @Get('credit-offsets/customer/:customerId')
  @RequireSalesOwnerScope({ resource: 'customer', param: 'customerId' })
  @RequireAnyPermission(['FINANCE', 'can_view'], ['SALES', 'can_view'])
  getCustomerCreditSummary(
    @Param('customerId') customerId: string,
    @Query('orderCode') orderCode?: string,
    @Req() req?: any,
  ) {
    return this.s.getCustomerCreditSummary(Number(customerId), orderCode, req?.user ?? null);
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
