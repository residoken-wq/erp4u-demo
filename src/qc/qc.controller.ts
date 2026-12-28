import { Perm } from '../auth/permissions.decorator';
import { Controller, Get, Post, Put, Delete, Param, Body, Query, ParseIntPipe, Req, ValidationPipe } from '@nestjs/common';
import { QCService } from './qc.service';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';
import { extractClientRequestId } from '../common/utils/client-request-id.util';
import { QcReceiptInspectionsService } from './qc-receipt-inspections.service';
import { ConfirmQcInspectionDto, CreateQcInspectionFromReceiptDto, QcReceiptOptionsQuery, SaveQcInspectionResultsDto } from './qc.dto';

const qcBody = new ValidationPipe({ transform: true, whitelist: true });

@Controller('qc')
@RequiresPackage(PackageKey.PRODUCTION)
@CostVisible({ modules: ['PRODUCTION', 'PURCHASE', 'FINANCE'] })
export class QCController {
  constructor(
    private readonly qcService: QCService,
    private readonly receiptInspections: QcReceiptInspectionsService,
  ) { }

  // --- CRUD ---
  @Perm('PRODUCTION', 'create')
  @Post()
  create(@Body() body: any) {
    return this.qcService.createInspection(body);
  }

  @Perm('PRODUCTION', 'view')
  @Get()
  getAll(
    @Query('type') type?: string,
    @Query('status') status?: string,
    @Query('supplier_id') supplierId?: string,
    @Query('po_id') poId?: string,
    @Query('limit_mode') limitMode?: string
  ) {
    const query: any = {};
    if (type) query.type = type;
    if (status) query.status = status;
    if (supplierId) query.supplier_id = Number(supplierId);
    if (poId) query.po_id = Number(poId);
    if (limitMode === '1' || limitMode === 'true') query.limit_mode = true;
    return this.qcService.getAll(query);
  }

  @Perm('PRODUCTION', 'view')
  @Get('summary')
  getSummary() {
    return this.qcService.getQCSummary();
  }

  @Perm('PRODUCTION', 'view')
  @Get('supplier/:id/report')
  getSupplierReport(@Param('id') id: string) {
    return this.qcService.getSupplierQualityReport(Number(id));
  }

  @Perm('PRODUCTION', 'view')
  @Get('receipt-options')
  receiptOptions(@Query(qcBody) { search }: QcReceiptOptionsQuery) {
    return this.receiptInspections.receiptOptions(search);
  }

  @Perm('PRODUCTION', 'view')
  @Get(':id')
  async getDetail(@Param('id') id: string) {
    const inspection = await this.qcService.getDetail(Number(id));
    return inspection.goods_receipt_id != null ? this.receiptInspections.detail(inspection) : inspection;
  }

  @Perm('PRODUCTION', 'create')
  @Post('inspections/from-receipt')
  createFromReceipt(@Body(qcBody) data: CreateQcInspectionFromReceiptDto, @Req() request: any) {
    return this.receiptInspections.createFromReceipt(data, extractClientRequestId(data, request));
  }

  @Perm('PRODUCTION', 'create')
  @Put('inspections/:id/lines/:lineId/results')
  saveResults(
    @Param('id', ParseIntPipe) id: number,
    @Param('lineId', ParseIntPipe) lineId: number,
    @Body(qcBody) data: SaveQcInspectionResultsDto,
  ) {
    return this.receiptInspections.saveResults(id, lineId, data);
  }

  @Perm('PRODUCTION', 'update')
  @Post('inspections/:id/confirm')
  confirm(
    @Param('id', ParseIntPipe) id: number,
    @Body(qcBody) data: ConfirmQcInspectionDto,
    @Req() request: any,
  ) {
    return this.receiptInspections.confirm(id, data, request.user?.userId ?? request.user?.id);
  }

  @Perm('PRODUCTION', 'update')
  @Post('inspections/:id/create-return-draft')
  createReturnDraft(@Param('id', ParseIntPipe) id: number, @Req() request: any) {
    return this.receiptInspections.createReturnDraft(id, request.user);
  }

  // --- WORKFLOW ---
  @Perm('PRODUCTION', 'create')
  @Post(':id/start')
  start(@Param('id') id: string) {
    return this.qcService.startInspection(Number(id));
  }

  @Perm('PRODUCTION', 'create')
  @Post(':id/complete')
  complete(@Param('id') id: string, @Body() body: any) {
    return this.qcService.completeInspection(Number(id), body);
  }

  // --- DEFECTS ---
  @Perm('PRODUCTION', 'create')
  @Post(':id/defects')
  addDefect(@Param('id') id: string, @Body() body: any) {
    return this.qcService.addDefect(Number(id), body);
  }

  @Perm('PRODUCTION', 'delete')
  @Delete(':id/defects/:defectId')
  removeDefect(@Param('id') id: string, @Param('defectId') defectId: string) {
    return this.qcService.removeDefect(Number(id), Number(defectId));
  }

  @Perm('PRODUCTION', 'delete')
  @Delete(':id')
  deleteInspection(@Param('id') id: string) {
    return this.qcService.deleteInspection(Number(id));
  }
}
