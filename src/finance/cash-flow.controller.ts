import { Perm, RequirePermission } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { Controller, Get, Query, Req, UseGuards } from '@nestjs/common';
import { CashFlowService } from './cash-flow.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RequiresPackage } from '../common/packages/requires-package.decorator';
import { PackageKey } from '../common/packages/package.registry';
import { CostVisible } from '../auth/cost-visibility';

@Controller('finance/cash-flow')
@RequiresPackage(PackageKey.FINANCE)
@UseGuards(JwtAuthGuard, PermissionsGuard)
@CostVisible({ modules: ['FINANCE'] })
export class CashFlowController {
    constructor(private readonly cashFlowService: CashFlowService) { }

    /**
     * GET /finance/cash-flow/summary
     * Lấy tổng quan dòng tiền: Quỹ hiện tại, Thu/Chi hôm nay, Dự báo 7 ngày
     */
    @Perm('FINANCE', 'view')
    @RequirePermission('FINANCE', 'can_view')
    @Get('summary')
    async getSummary(@Req() req?: any) {
        return this.cashFlowService.getCashFlowSummary(req?.user ?? null);
    }

    /**
     * GET /finance/cash-flow/chart?days=30
     * Lấy dữ liệu biểu đồ dòng tiền theo ngày
     */
    @Perm('FINANCE', 'view')
    @RequirePermission('FINANCE', 'can_view')
    @Get('chart')
    async getChart(@Query('days') days?: string, @Req() req?: any) {
        const numDays = days ? parseInt(days, 10) : 30;
        return this.cashFlowService.getCashFlowChart(numDays, req?.user ?? null);
    }

    /**
     * GET /finance/cash-flow/receivables
     * Lấy danh sách công nợ phải thu từ khách hàng
     */
    @Perm('FINANCE', 'view')
    @RequirePermission('FINANCE', 'can_view')
    @Get('receivables')
    async getReceivables(@Req() req?: any) {
        return this.cashFlowService.getReceivables(req?.user ?? null);
    }

    /**
     * GET /finance/cash-flow/payables
     * Lấy danh sách công nợ phải trả cho NCC
     */
    @Perm('FINANCE', 'view')
    @RequirePermission('FINANCE', 'can_view')
    @Get('payables')
    async getPayables() {
        return this.cashFlowService.getPayables();
    }

    /**
     * GET /finance/cash-flow/alerts
     * Lấy danh sách cảnh báo tài chính (include=sources trả kèm summary, receivables, payables)
     */
    @Perm('FINANCE', 'view')
    @RequirePermission('FINANCE', 'can_view')
    @Get('alerts')
    async getAlerts(@Query('include') include?: string, @Req() req?: any) {
        const actor = req?.user ?? null;
        if (include === 'sources') {
            return this.cashFlowService.getAlertsWithSources(actor);
        }
        if (include === 'totals') {
            return this.cashFlowService.getAlertsWithTotals(actor);
        }
        return this.cashFlowService.getAlerts(actor);
    }
}
