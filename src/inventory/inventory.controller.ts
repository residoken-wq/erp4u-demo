import type { Response } from 'express';
import { RequireSalesOwnerScope } from '../system/sales-owner-scope.guard';
import { Controller, Res, Post, Get, Body, Param, ParseIntPipe, Put, Delete, Query, UsePipes, ValidationPipe, UseGuards, Req, BadRequestException, Optional, Inject, forwardRef } from '@nestjs/common';
import { InventoryAdjustmentRequestsService } from './inventory-adjustment-requests.service';
import { InventoryService } from './inventory.service';
import { WarehousesService } from './warehouses.service';
import { CreateInventoryDto } from './create-inventory.dto';
import { ConvertBtpDto, TransferInventoryDto } from './dto/transfer-inventory.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, RequireAnyPermission, Perm, AnyPerm } from '../auth/permissions.decorator';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible, DEFAULT_COST_KEYS } from '../auth/cost-visibility';
import { SalesReturnService, SALES_RETURN_ALL_STATUSES } from '../sales/sales-return.service';
import { ReceiveSalesReturnDto } from '../sales/dto/sales-return.dto';
import { extractClientRequestId } from '../common/utils/client-request-id.util';
import { businessDateStartVN } from '../common/business-date';
import type { HistoryPageQuery, HistoryTransactionType } from './inventory.service';

const INVENTORY_RETURN_COST_KEYS = [
  ...DEFAULT_COST_KEYS,
  'allocated_cost_total',
  'reversed_cost_total',
  'remaining_cost_total',
  'total_allocated_cost',
  'total_reversed_cost',
  'reversed_cost_amount',
  'sold_unit_cost',
  'component_unit_cost',
];

// F1 (FIX-V0317): phiếu nhập theo PO lồng đơn giá mua (return_snapshot.unit_price, purchase_order.items[].unit_price,
// subtotal/total_amount/payable_amount suy ra được đơn giá). Ẩn với người thiếu quyền giá mua/giá vốn.
const GOODS_RECEIPT_COST_OPTIONS = {
  modules: ['INVENTORY', 'FINANCE'],
  keys: [...DEFAULT_COST_KEYS],
  purchaseKeys: ['unit_price', 'subtotal', 'actual_subtotal', 'total_amount', 'paid_amount', 'payable_amount', 'child_payable_amount', 'price', 'cost_per_unit', 'cost_price'],
};

const PENDING_PAGE_INT_RE = /^\d+$/;

export function parsePendingPageQuery(raw: {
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
  if (!PENDING_PAGE_INT_RE.test(pageStr) || Number(pageStr) < 1 || !Number.isSafeInteger(Number(pageStr))) {
    throw new BadRequestException('page phải là số nguyên >= 1');
  }
  let limit = 20;
  if (raw.limit !== undefined) {
    const limStr = str(raw.limit, 'limit');
    if (!PENDING_PAGE_INT_RE.test(limStr) || Number(limStr) < 1 || Number(limStr) > 100) {
      throw new BadRequestException('limit phải là số nguyên từ 1 đến 100');
    }
    limit = Number(limStr);
  }
  let q = '';
  if (raw.q !== undefined) {
    q = str(raw.q, 'q');
    if (q.length > 200) throw new BadRequestException('q tối đa 200 ký tự');
  }
  return { page: Number(pageStr), limit, q };
}

const HISTORY_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HISTORY_TYPES = new Set<HistoryTransactionType>(['IMPORT', 'EXPORT', 'OPENING']);

function parseHistoryDateParam(raw: unknown, field: 'from' | 'to'): string | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || !HISTORY_DATE_RE.test(raw)) {
    throw new BadRequestException(`${field} phải có định dạng YYYY-MM-DD`);
  }
  try {
    businessDateStartVN(raw);
  } catch {
    throw new BadRequestException(`${field} không phải ngày hợp lệ`);
  }
  return raw;
}

export function parseHistoryQuery(raw: {
  page?: string;
  limit?: string;
  q?: string;
  type?: string;
  warehouse?: string;
  from?: string;
  to?: string;
}): HistoryPageQuery | null {
  let type: HistoryTransactionType | undefined;
  if (raw.type !== undefined) {
    if (typeof raw.type !== 'string' || !HISTORY_TYPES.has(raw.type as HistoryTransactionType)) {
      throw new BadRequestException('type phải là IMPORT, EXPORT hoặc OPENING');
    }
    type = raw.type as HistoryTransactionType;
  }

  let warehouse: string | undefined;
  if (raw.warehouse !== undefined) {
    if (typeof raw.warehouse !== 'string' || !raw.warehouse.trim() || raw.warehouse.trim().length > 64) {
      throw new BadRequestException('warehouse phải là mã kho hợp lệ');
    }
    warehouse = raw.warehouse.trim();
  }

  const from = parseHistoryDateParam(raw.from, 'from');
  const to = parseHistoryDateParam(raw.to, 'to');
  if (from && to && from > to) {
    throw new BadRequestException('from không được lớn hơn to');
  }

  const paging = parsePendingPageQuery({ page: raw.page, limit: raw.limit, q: raw.q });
  if (!paging) return null;

  return {
    ...paging,
    ...(type ? { type } : {}),
    ...(warehouse ? { warehouse } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };
}

@Controller('inventory')
@RequiresPackage(PackageKey.INVENTORY)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['INVENTORY', 'FINANCE'] })
export class InventoryController {
  constructor(
    private readonly inventoryService: InventoryService,
    @Optional()
    @Inject(forwardRef(() => SalesReturnService))
    private readonly salesReturnService?: SalesReturnService,
    @Optional() private readonly warehousesService?: WarehousesService,
    @Optional() private readonly adjustmentRequests?: InventoryAdjustmentRequestsService,
  ) { }

  @Perm('INVENTORY', 'view')
  @Get('history')
  @RequirePermission('INVENTORY', 'can_view')
  async getHistory(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
    @Query('type') type?: string,
    @Query('warehouse') warehouse?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const query = parseHistoryQuery({ page, limit, q, type, warehouse, from, to });
    if (query) return this.inventoryService.getHistory(query);
    return this.inventoryService.getHistory();
  }

  // API lấy chi tiết tồn kho (để Frontend map vào bảng)
  @Perm('INVENTORY', 'view')
  @Get('stocks')
  @RequirePermission('INVENTORY', 'can_view')
  async getStocks(
    @Query('item_ids') ids?: string,
    @Query('item_type') itemType?: string,
  ) {
    if (ids === undefined && itemType === undefined) return this.inventoryService.getAllStocks();
    let itemIds: number[] | undefined;
    if (ids !== undefined) {
      const parts = typeof ids === 'string' ? ids.split(',') : [];
      if (parts.length > 200) {
        throw new BadRequestException('item_ids chỉ được chứa tối đa 200 mã');
      }
      if (!parts.length || parts.some(id => !/^\d+$/.test(id) || Number(id) < 1 || Number(id) > 2147483647)) {
        throw new BadRequestException('item_ids phải là các số nguyên dương hợp lệ, phân cách bằng dấu phẩy');
      }
      itemIds = parts.map(Number);
    }
    if (itemType === undefined) return this.inventoryService.getAllStocks(itemIds, undefined);
    if (itemType === 'PRODUCT' || itemType === 'MATERIAL') {
      return this.inventoryService.getAllStocks(itemIds, itemType);
    }
    throw new BadRequestException('item_type phải là PRODUCT hoặc MATERIAL');
  }

  // Mặt hàng hết hoặc sắp hết (so với min_stock); total khớp inventory.lowStockItems của dashboard.
  @Perm('INVENTORY', 'view')
  @Get('low-stock')
  @RequirePermission('INVENTORY', 'can_view')
  async getLowStock(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    const parsePositive = (raw: string | undefined, name: string, def: number, max: number) => {
      if (raw === undefined || raw === '') return def;
      if (!/^\d+$/.test(String(raw)) || Number(raw) < 1 || Number(raw) > max) {
        throw new BadRequestException(`${name} phải là số nguyên từ 1 đến ${max}`);
      }
      return Number(raw);
    };
    return this.inventoryService.getLowStock({
      page: parsePositive(page, 'page', 1, 1000000),
      limit: parsePositive(limit, 'limit', 20, 100),
      search: typeof search === 'string' ? search : undefined,
    });
  }

  private parsePositiveQuantity(raw: unknown): number {
    const qty = typeof raw === 'number' ? raw : Number(raw);
    if (
      raw === null ||
      raw === undefined ||
      typeof raw === 'boolean' ||
      (typeof raw === 'string' && raw.trim() === '') ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      throw new BadRequestException('Số lượng phải lớn hơn 0');
    }
    return qty;
  }

  @Perm('INVENTORY', 'create')
  @Post('adjust')
  @RequirePermission('INVENTORY', 'can_create')
  @UsePipes(new ValidationPipe())
  async adjust(@Body() dto: CreateInventoryDto, @Req() req: any) {
    const qty = this.parsePositiveQuantity(dto?.quantity);
    if (this.warehousesService) {
      const wh = await this.warehousesService.assertActiveWarehouse(dto.warehouse);
      this.warehousesService.assertWarehouseAllowsItemType(wh, dto.itemType);
    }
    const actorName = req.user?.full_name || req.user?.username || 'System';
    const clientRequestId = extractClientRequestId(dto, req);
    if (this.adjustmentRequests) {
      return this.adjustmentRequests.adjust(
        {
          type: dto.type,
          itemType: dto.itemType,
          itemId: dto.itemId,
          quantity: qty,
          warehouse: dto.warehouse,
          ref: dto.ref,
          note: dto.note,
          reason: dto.reason,
        },
        { id: req.user?.id ?? null, name: actorName },
        { clientRequestId, rejectCombo: true },
      );
    }

    return this.inventoryService.adjustStock(
      dto.type,
      dto.itemType,
      dto.itemId,
      qty,
      dto.ref,
      dto.note,
      dto.warehouse,
      actorName,
      undefined,
      clientRequestId,
      { rejectCombo: true },
    );
  }

  // --- PHIẾU ĐIỀU CHỈNH TỒN CHỜ DUYỆT ---
  @Perm('INVENTORY', 'view')
  @Get('adjustment-requests')
  @RequirePermission('INVENTORY', 'can_view')
  async listAdjustmentRequests(@Query('status') status?: string, @Query('count_only') countOnly?: string, @Res({ passthrough: true }) res?: Response) {
    const markTruncated = () => res?.setHeader('X-Truncated', '1');
    if (!this.adjustmentRequests) return countOnly === '1' ? { count: 0 } : [];
    return countOnly === '1' ? this.adjustmentRequests.count(status) : this.adjustmentRequests.list(status, markTruncated);
  }

  @Perm('INVENTORY', 'view')
  @Get('adjustment-requests/settings')
  @RequirePermission('INVENTORY', 'can_view')
  async adjustmentApprovalSettings() {
    return { require_approval: this.adjustmentRequests ? await this.adjustmentRequests.isApprovalRequired() : false };
  }

  // Duyệt/từ chối dùng quyền riêng INVENTORY_ADJ_APPROVE, không theo cài đặt bật/tắt duyệt
  @Perm('INVENTORY_ADJ_APPROVE', 'update')
  @Post('adjustment-requests/:id/approve')
  @RequirePermission('INVENTORY_ADJ_APPROVE', 'can_update')
  async approveAdjustmentRequest(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    if (!this.adjustmentRequests) throw new BadRequestException('Chức năng duyệt điều chỉnh tồn chưa sẵn sàng');
    return this.adjustmentRequests.approve(
      id,
      { id: req.user?.id ?? null, name: req.user?.full_name || req.user?.username || 'System' },
      body?.note,
    );
  }

  // Duyệt/từ chối dùng quyền riêng INVENTORY_ADJ_APPROVE, không theo cài đặt bật/tắt duyệt
  @Perm('INVENTORY_ADJ_APPROVE', 'update')
  @Post('adjustment-requests/:id/reject')
  @RequirePermission('INVENTORY_ADJ_APPROVE', 'can_update')
  async rejectAdjustmentRequest(@Param('id', ParseIntPipe) id: number, @Body() body: any, @Req() req: any) {
    if (!this.adjustmentRequests) throw new BadRequestException('Chức năng duyệt điều chỉnh tồn chưa sẵn sàng');
    return this.adjustmentRequests.reject(
      id,
      { id: req.user?.id ?? null, name: req.user?.full_name || req.user?.username || 'System' },
      body?.reason,
    );
  }

  // API Reset tồn kho (Dành cho Dev/Admin)
  @Perm('INVENTORY', 'delete')
  @Post('reset')
  @RequirePermission('INVENTORY', 'can_delete')
  async reset() {
    return this.inventoryService.resetAllStocks();
  }

  // API Chuyển kho
  @Perm('INVENTORY', 'create')
  @Post('transfer')
  @UsePipes(new ValidationPipe())
  async transfer(@Body() body: TransferInventoryDto, @Req() req: any) {
    if (body?.itemType !== 'PRODUCT' && body?.itemType !== 'MATERIAL') {
      throw new BadRequestException('itemType phải là PRODUCT hoặc MATERIAL');
    }
    const qty = this.parsePositiveQuantity(body?.quantity);
    const fromWh = typeof body?.fromWh === 'string' ? body.fromWh.trim() : '';
    const toWh = typeof body?.toWh === 'string' ? body.toWh.trim() : '';
    if (!fromWh || !toWh) {
      throw new BadRequestException('Vui lòng chọn đủ 2 kho');
    }
    if (fromWh === toWh) {
      throw new BadRequestException('Kho đi và kho đến phải khác nhau');
    }
    if (this.warehousesService) {
      await this.warehousesService.assertActiveWarehouse(fromWh);
      const toWhRecord = await this.warehousesService.assertActiveWarehouse(toWh);
      this.warehousesService.assertWarehouseAllowsItemType(toWhRecord, body.itemType);
    }
    return this.inventoryService.transferStock(
      body.itemType, body.itemId, qty,
      fromWh, toWh, body.note ?? '',
      req.user?.full_name || req.user?.username || 'System',
      extractClientRequestId(body, req),
    );
  }

  // API Chuyển đổi BTP
  @Perm('INVENTORY', 'create')
  @Post('convert-btp')
  @UsePipes(new ValidationPipe())
  async convertBtp(@Body() body: ConvertBtpDto, @Req() req: any) {
    return this.inventoryService.convertBtp(
      body.sourceSku, body.targetSku, body.quantity,
      req.user?.full_name || req.user?.username || 'System',
      extractClientRequestId(body, req),
    );
  }

  // --- GOODS RECEIPT API ---
  @CostVisible(GOODS_RECEIPT_COST_OPTIONS)
  @Perm('INVENTORY', 'create')
  @Post('goods-receipt/draft')
  async createDraft(@Body() body: any) {
    return this.inventoryService.createDraftReceipt(body);
  }
  @CostVisible(GOODS_RECEIPT_COST_OPTIONS)
  @Perm('INVENTORY', 'view')
  @Get('goods-receipt/pending')
  async getPendingGoodsReceipts(
    @Query('count_only') countOnly?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    if (countOnly === '1') return this.inventoryService.countPendingReceipts();
    const paging = parsePendingPageQuery({ page, limit, q });
    if (paging) return this.inventoryService.getPendingReceipts(paging);
    return this.inventoryService.getPendingReceipts();
  }
  @CostVisible(GOODS_RECEIPT_COST_OPTIONS)
  @RequireAnyPermission(['INVENTORY', 'can_view'], ['PURCHASE', 'can_view'])
  @AnyPerm(['INVENTORY', 'view'], ['PURCHASE', 'view'])
  @Get('goods-receipt/po/:poId')
  getReceiptsByPo(@Param('poId') poId: number) { return this.inventoryService.getReceiptsByPo(poId); }

  @CostVisible(GOODS_RECEIPT_COST_OPTIONS)
  @Perm('INVENTORY', 'create')
  @Post('goods-receipt/:id/confirm')
  async confirm(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.inventoryService.confirmReceipt(Number(id), body, 'KHO_NPL', req.user?.full_name || req.user?.username || 'System');
  }

  @Perm('INVENTORY', 'delete')
  @Delete('goods-receipt/:id')
  async deleteReceipt(@Param('id') id: string) {
    return this.inventoryService.deleteDraftReceipt(Number(id));
  }

  // --- EXPORT CONFIRMATION API ---
  @Perm('INVENTORY', 'view')
  @Get('deliveries/pending')
  async getPendingDeliveries(
    @Query('count_only') countOnly?: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('q') q?: string,
  ) {
    if (countOnly === '1') return this.inventoryService.countPendingDeliveries();
    const paging = parsePendingPageQuery({ page, limit, q });
    if (paging) return this.inventoryService.getPendingDeliveries(paging);
    return this.inventoryService.getPendingDeliveries();
  }

  @Perm('INVENTORY', 'view')
  @Get('deliveries/completed')
  async getCompletedDeliveries(@Query('limit_mode') limitMode?: string) {
    return this.inventoryService.getCompletedDeliveries(limitMode === '1');
  }

  @Perm('INVENTORY', 'create')
  @Post('deliveries/:id/confirm')
  async confirmDelivery(
    @Param('id') id: string,
    @Body('warehouse') warehouse: string,
    @Req() req: any,
    @Body('is_free_replacement') isFreeReplacement?: boolean,
  ) {
    return this.inventoryService.confirmStockExport(Number(id), warehouse, req.user?.full_name || req.user?.username || 'System', { isFreeReplacement: isFreeReplacement === true });
  }

  // --- SHIPPING CARRIERS API ---
  @Perm('INVENTORY', 'view')
  @Get('shipping-carriers')
  async getShippingCarriers() {
    return this.inventoryService.getAllShippingCarriers();
  }

  @Perm('INVENTORY', 'create')
  @Post('shipping-carriers')
  async createShippingCarrier(@Body() body: any) {
    return this.inventoryService.createShippingCarrier(body);
  }

  @Perm('INVENTORY', 'update')
  @Put('shipping-carriers/:id')
  async updateShippingCarrier(@Param('id') id: string, @Body() body: any) {
    return this.inventoryService.updateShippingCarrier(Number(id), body);
  }

  @Perm('INVENTORY', 'delete')
  @Delete('shipping-carriers/:id')
  async deleteShippingCarrier(@Param('id') id: string) {
    return this.inventoryService.deleteShippingCarrier(Number(id));
  }

  // ===========================================
  // --- GOODS ISSUE (PHIẾU XUẤT KHO) API ---
  // ===========================================

  @Perm('INVENTORY', 'create')
  @Post('goods-issue')
  @RequirePermission('INVENTORY', 'can_create')
  async createGoodsIssue(@Body() body: any, @Req() req: any) {
    return this.inventoryService.createGoodsIssue(body, req);
  }

  @Perm('INVENTORY', 'update')
  @Put('goods-issue/:id')
  @RequirePermission('INVENTORY', 'can_update')
  async updateGoodsIssue(@Param('id') id: string, @Body() body: any) {
    return this.inventoryService.updateGoodsIssue(Number(id), body);
  }

  @Perm('INVENTORY', 'view')
  @Get('goods-issue/unlinked/:pfoId')
  async getUnlinkedIssues(
    @Param('pfoId') pfoId: string,
    @Query('supplierId') supplierId?: string,
  ) {
    let parsedSupplierId: number | undefined;
    if (supplierId !== undefined) {
      if (typeof supplierId !== 'string') {
        throw new BadRequestException('supplierId phải là số nguyên dương');
      }
      const trimmed = supplierId.trim();
      const parsed = Number(trimmed);
      if (!/^\d+$/.test(trimmed) || !Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new BadRequestException('supplierId phải là số nguyên dương');
      }
      parsedSupplierId = parsed;
    }
    return this.inventoryService.getUnlinkedIssues(Number(pfoId), parsedSupplierId);
  }

  @Perm('INVENTORY', 'create')
  @Post('goods-issue/:id/link-po')
  async linkGoodsIssueToPo(@Param('id') id: string, @Body('po_id') poId: number) {
    return this.inventoryService.linkGoodsIssueToPo(Number(id), poId);
  }

  @Perm('INVENTORY', 'view')
  @Get('goods-issue')
  async getGoodsIssues(
    @Query('po_id') poId?: string,
    @Query('supplier_id') supplierId?: string,
    @Query('limit_mode') limitMode?: string,
    @Query('count_only') countOnly?: string,
  ) {
    const query: any = {};
    if (poId) query.po_id = Number(poId);
    if (supplierId) query.supplier_id = Number(supplierId);
    if (countOnly === '1') return this.inventoryService.countDraftGoodsIssues(query);
    return this.inventoryService.getGoodsIssues(query, limitMode === '1');
  }

  @Perm('INVENTORY', 'view')
  @Get('goods-issue/:id')
  async getGoodsIssueDetail(@Param('id') id: string) {
    return this.inventoryService.getGoodsIssueDetail(Number(id));
  }

  @Perm('INVENTORY', 'create')
  @Post('goods-issue/:id/confirm')
  async confirmGoodsIssue(@Param('id') id: string, @Body() body: any, @Req() req: any) {
    return this.inventoryService.confirmGoodsIssue(Number(id), req.user?.full_name || req.user?.username || 'System', body);
  }

  @Perm('INVENTORY', 'create')
  @Post('goods-issue/:id/delivered')
  async markGoodsIssueDelivered(@Param('id') id: string) {
    return this.inventoryService.markGoodsIssueDelivered(Number(id));
  }

  @Perm('INVENTORY', 'delete')
  @Delete('goods-issue/:id')
  @RequirePermission('INVENTORY', 'can_delete')
  async deleteGoodsIssue(@Param('id') id: string) {
    return this.inventoryService.deleteGoodsIssue(Number(id));
  }

  // ===========================================
  // --- SUPPLIER STOCKS ---
  // ===========================================

  @Perm('INVENTORY', 'view')
  @Get('supplier-stocks/all')
  async getAllSupplierStocks() {
    return this.inventoryService.getAllSupplierStocks();
  }

  @Perm('INVENTORY', 'view')
  @Get('supplier-stocks/:supplierId')
  async getSupplierStocks(
    @Param('supplierId', ParseIntPipe) supplierId: number,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string
  ) {
    return this.inventoryService.getSupplierStocks(supplierId, startDate, endDate);
  }

  // ===========================================
  // --- SALES RETURNS (NHẬP LẠI HÀNG KHÁCH TRẢ) ---
  // ===========================================

  @Perm('INVENTORY', 'view')
  @RequirePermission('INVENTORY', 'can_view')
  @CostVisible({ modules: ['INVENTORY', 'FINANCE'], keys: INVENTORY_RETURN_COST_KEYS })
  @Get('sales-returns')
  async listSalesReturns(
    @Query('status') status?: string,
    @Query('search') search?: string,
    @Req() req?: any,
    @Query('count_only') countOnly?: string,
    @Query('limit_mode') limitMode?: string,
    @Query('statuses') statusesRaw?: string,
  ) {
    let statuses: string[] | undefined;
    if (statusesRaw !== undefined && statusesRaw !== '') {
      statuses = String(statusesRaw).split(',').map((x) => x.trim()).filter(Boolean);
      const bad = statuses.filter((x) => !SALES_RETURN_ALL_STATUSES.includes(x as any));
      if (bad.length || !statuses.length) throw new BadRequestException('statuses chứa giá trị không hợp lệ');
    }
    if (!this.salesReturnService) {
      if (countOnly === '1') return { count: 0 };
      return limitMode === '1' ? { items: [], total: 0, limit: 500, truncated: false } : [];
    }
    if (limitMode === '1' && countOnly !== '1') return this.salesReturnService.listAllLimited({ status, search, statuses }, req?.user ?? null);
    if (countOnly === '1') return this.salesReturnService.countAll({ status, search, statuses }, req?.user ?? null);
    return this.salesReturnService.listAll({ status, search, statuses }, req?.user ?? null);
  }

  @Perm('INVENTORY', 'update')
  @RequirePermission('INVENTORY', 'can_update')
  @CostVisible({ modules: ['INVENTORY', 'FINANCE'], keys: INVENTORY_RETURN_COST_KEYS })
  @Post('sales-returns/:id/receive')
  @RequireSalesOwnerScope({ resource: 'return', param: 'id' })
  async receiveSalesReturn(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReceiveSalesReturnDto,
    @Req() req: any,
  ) {
    if (!this.salesReturnService) {
      throw new BadRequestException('SalesReturnService chưa sẵn sàng');
    }
    const receiveKey =
      (req.headers?.['x-client-request-id'] as string) || body?.receive_request_key;
    return this.salesReturnService.receiveReturn(
      id,
      { ...body, receive_request_key: receiveKey },
      req.user,
    );
  }
}
