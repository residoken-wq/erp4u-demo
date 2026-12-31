import { assertAnyPermission } from '../auth/rbac-assert.helper';
import { PermAction } from '../auth/permission-catalog';
import { PermissionCacheService } from '../auth/permission-cache.service';
import { Public } from '../auth/public.decorator';
import { Controller, Get, Post, Patch, Req, Put, Delete, Body, Param, ParseIntPipe, Query, UseGuards, NotFoundException, BadRequestException, Optional } from '@nestjs/common';
import { SystemService } from './system.service';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions.guard';
import { RequirePermission, Perm, AnyPerm, AuthOnly } from '../auth/permissions.decorator';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { isSecretConfigKey } from '../common/tenancy/tenant-config.service';

/** Khoá cấu hình có API riêng (kiểm tra khoá/quy tắc nghiệp vụ), không ghi qua POST /system/config. */
const PROTECTED_CONFIG_KEYS = ['OPENING_BALANCE_CONVERSION_DATE', 'OPENING_BALANCE_CONVERSION_LOCKED'];

const PUBLIC_CONFIG_KEYS = new Set([
    'ALLOW_NEGATIVE_STOCK_POS',
    'POS_SHIFT_REQUIRED',
]);

type ConfigReadPerm = { module: string; action: PermAction };
const SALES_VIEW: ConfigReadPerm = { module: 'SALES', action: 'view' };
const PRODUCT_VIEW: ConfigReadPerm = { module: 'PRODUCT', action: 'view' };
const HR_VIEW: ConfigReadPerm = { module: 'HR', action: 'view' };
const FINANCE_VIEW: ConfigReadPerm = { module: 'FINANCE', action: 'view' };
const COST_FORMULA_VIEW: ConfigReadPerm = { module: 'COST_FORMULA', action: 'view' };
const SYSTEM_VIEW: ConfigReadPerm = { module: 'SYSTEM', action: 'view' };

/**
 * Quyền đọc theo từng key cho GET /system/config/:key.
 * Key nằm trong PUBLIC_CONFIG_KEYS chỉ cần đăng nhập; key không có ở đây cần SYSTEM:view.
 * SYSTEM:view luôn được chấp nhận thêm cho các key bên dưới.
 */
export const CONFIG_KEY_READ_PERMS: Record<string, ConfigReadPerm[]> = {
    QUOTE_TERMS_LIST: [SALES_VIEW],
    QUOTE_DEFAULT_TERMS: [SALES_VIEW],
    QUOTE_DEFAULT_NOTE: [SALES_VIEW],
    ORDER_TERMS_LIST: [SALES_VIEW],
    ORDER_DEFAULT_TERMS: [SALES_VIEW],
    ORDER_DEFAULT_NOTE: [SALES_VIEW],
    DELIVERY_NOTICE_TEMPLATES: [SALES_VIEW],
    SALES_SHARED_DRIVE_LINK: [SALES_VIEW, PRODUCT_VIEW],
    HR_CANDIDATE_EMAIL_ENABLED: [HR_VIEW],
    HR_LEAVE_CARRYOVER_ENABLED: [HR_VIEW],
    HR_LEAVE_CARRYOVER_MAX_DAYS: [HR_VIEW],
    PAYMENT_VOUCHER_CIRCULAR: [FINANCE_VIEW],
    COST_FORMULA_VAT_MODE: [COST_FORMULA_VIEW],
};

export function getConfigReadPerms(key: string): ConfigReadPerm[] | null {
    if (PUBLIC_CONFIG_KEYS.has(key)) return null;
    const perms = Object.prototype.hasOwnProperty.call(CONFIG_KEY_READ_PERMS, key) ? CONFIG_KEY_READ_PERMS[key] : [];
    return [...perms, SYSTEM_VIEW];
}

const INT_RE = /^\d+$/;

export function parseSystemLogsPageQuery(raw: { page?: string; limit?: string }): { page: number; limit: number } | null {
    if (raw.page === undefined) return null;
    if (typeof raw.page !== 'string' || !INT_RE.test(raw.page) || Number(raw.page) < 1 || !Number.isSafeInteger(Number(raw.page))) {
        throw new BadRequestException('page phải là số nguyên >= 1');
    }
    let limit = 20;
    if (raw.limit !== undefined) {
        if (typeof raw.limit !== 'string' || !INT_RE.test(raw.limit) || Number(raw.limit) < 1 || Number(raw.limit) > 100) {
            throw new BadRequestException('limit phải là số nguyên từ 1 đến 100');
        }
        limit = Number(raw.limit);
    }
    return { page: Number(raw.page), limit };
}

@Controller('system')
@CorePackage()
export class SystemController {
    constructor(private readonly s: SystemService, @Optional() private readonly permCache?: PermissionCacheService) { }

    @AnyPerm(['SYSTEM', 'view'], ['SYSTEM', 'update'])
    @Get('setup-checklist')
    getSetupChecklist() {
        return this.s.getSetupChecklist();
    }

    @Perm('SYSTEM', 'update')
    @Patch('setup-checklist/:step')
    saveSetupConfirmation(@Param('step') step: string, @Body('done') done: unknown, @Req() req: { user: { id: number } }) {
        return this.s.saveSetupConfirmation(step, done, req.user.id);
    }

    @Perm('SYSTEM', 'view')
    @Get('smtp')
    getSmtpConfig() {
        return this.s.getSmtpConfig();
    }

    @Perm('SYSTEM', 'update')
    @Post('smtp')
    saveSmtpConfig(@Body() body: any) {
        return this.s.saveSmtpConfig(body);
    }

    @Perm('SYSTEM', 'create')
    @Post('smtp/test')
    testSmtp(@Body() body: { email: string }) {
        return this.s.testSmtpConnection(body.email);
    }

    @Public()
    @Get('company')
    getCompanyConfig() {
        return this.s.getPublicCompanyConfig();
    }

    @AuthOnly()
    @Get('company/internal')
    getInternalCompanyConfig() {
        return this.s.getCompanyConfig();
    }

    @Perm('SYSTEM', 'update')
    @Post('company')
    saveCompanyConfig(@Body() body: any) {
        return this.s.saveCompanyConfig(body);
    }

    @AuthOnly()
    @Get('seller-info')
    getSellerInfo() {
        return this.s.getSellerInfo();
    }

    // --- EASYINVOICE CONFIG ---
    @Perm('SYSTEM', 'view')
    @Get('easyinvoice')
    getEasyInvoiceConfig() {
        return this.s.getEasyInvoiceConfig();
    }

    @Perm('SYSTEM', 'update')
    @Post('easyinvoice')
    saveEasyInvoiceConfig(@Body() body: any) {
        return this.s.saveEasyInvoiceConfig(body);
    }

    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermission('USERS', 'can_view')
    @Perm('USERS', 'view')
    @Get('logs')
    getLogs(@Query('limit') limit?: string, @Query('page') page?: string) {
        const paging = parseSystemLogsPageQuery({ page, limit });
        if (paging) {
            return this.s.getLogs(paging.limit, paging.page);
        }
        const parsedLimit = limit ? Math.min(Math.max(parseInt(limit, 10) || 5, 1), 100) : 100;
        return this.s.getLogs(parsedLimit);
    }

    // --- API TOKENS ---
    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermission('USERS', 'can_view')
    @Perm('USERS', 'view')
    @Get('api-tokens')
    getApiTokens() {
        return this.s.listApiTokens();
    }

    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermission('USERS', 'can_create')
    @Perm('USERS', 'create')
    @Post('api-tokens')
    createApiToken(@Body() body: { name: string; permissions: string[] }) {
        return this.s.generateApiToken(body.name, body.permissions);
    }

    @UseGuards(JwtAuthGuard, PermissionsGuard)
    @RequirePermission('USERS', 'can_delete')
    @Perm('USERS', 'delete')
    @Delete('api-tokens/:id')
    revokeApiToken(@Param('id') id: number) {
        return this.s.revokeApiToken(id);
    }

    @AuthOnly()
    @UseGuards(JwtAuthGuard)
    @Get('config/:key')
    async getConfig(@Param('key') key: string, @Req() req?: any) {
        if (isSecretConfigKey(key)) {
            throw new NotFoundException('Configuration not found');
        }
        const perms = getConfigReadPerms(key);
        if (perms) {
            await assertAnyPermission(
                req?.user,
                this.permCache,
                perms,
                `Cần một trong các quyền: ${perms.map((p) => `${p.module}:${p.action}`).join(', ')}`,
            );
        }
        const val = await this.s.getValue(key);
        return { key, value: val };
    }

    @Perm('SYSTEM', 'update')
    @Get('sales-owner-scope/audit')
    getSalesOwnerAssignmentAudit() {
        return this.s.getSalesOwnerAssignmentAudit();
    }

    @Perm('SYSTEM', 'update')
    @Post('config')
    saveConfig(@Body() body: { key: string; value: string; description?: string }) {
        if (PROTECTED_CONFIG_KEYS.includes(String(body?.key ?? '').trim())) {
            throw new BadRequestException('Cấu hình này chỉ được thay đổi qua chức năng riêng');
        }
        return this.s.setValue(body.key, body.value, body.description);
    }

    // --- CONTRACT TEMPLATES ---
    @AnyPerm(['SYSTEM', 'view'], ['SALES', 'view'])
    @Get('templates')
    getTemplates(@Query('lite') lite?: string) { return this.s.getTemplates(lite === '1'); }

    @AnyPerm(['SYSTEM', 'view'], ['SALES', 'view'])
    @Get('templates/:id')
    getTemplate(@Param('id', ParseIntPipe) id: number) { return this.s.getTemplate(id); }

    @Perm('SYSTEM', 'update')
    @Post('templates')
    saveTemplate(@Body() body: any) { return this.s.saveTemplate(body); }

    @Perm('SYSTEM', 'delete')
    @Delete('templates/:id')
    deleteTemplate(@Param('id') id: number) { return this.s.deleteTemplate(id); }

    // --- EMAIL TEMPLATES ---
    @Perm('SYSTEM', 'view')
    @Get('email-templates')
    getEmailTemplates() { return this.s.getEmailTemplates(); }

    @Perm('SYSTEM', 'update')
    @Post('email-templates')
    saveEmailTemplate(@Body() body: any) { return this.s.saveEmailTemplate(body); }

    @Perm('SYSTEM', 'delete')
    @Delete('email-templates/:id')
    deleteEmailTemplate(@Param('id') id: number) { return this.s.deleteEmailTemplate(id); }

    // --- HOME PAGE CONFIG ---
    @Perm('CMS', 'view')
    @Get('home-config')
    getHomeConfig() { return this.s.getHomeConfig(); }

    @Perm('CMS', 'update')
    @Post('home-config')
    saveHomeConfig(@Body() body: any) { return this.s.saveHomeConfig(body); }

    // --- ABOUT ERP4U PAGE CONFIG ---
    @Perm('CMS', 'view')
    @Get('about-config')
    getAboutConfig() { return this.s.getAboutConfig(); }

    @Perm('CMS', 'update')
    @Post('about-config')
    saveAboutConfig(@Body() body: any) { return this.s.saveAboutConfig(body); }

    // --- SO PROJECT TEMPLATE ---
    @Perm('SYSTEM', 'view')
    @Get('so-project-template')
    getSOProjectTemplate() { return this.s.getSOProjectTemplate(); }

    @Perm('SYSTEM', 'update')
    @Post('so-project-template')
    saveSOProjectTemplate(@Body() body: any) { return this.s.saveSOProjectTemplate(body); }
}
