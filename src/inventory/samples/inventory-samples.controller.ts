import { Perm } from '../../auth/permissions.decorator';
import { Controller, Get, Post, Body, Param, Put, Delete, Query, Req, Optional, Inject } from '@nestjs/common';
import { InventorySamplesService } from './inventory-samples.service';
import { SampleTransactionType } from './sample-transaction.entity';
import { RequiresPackage } from '../../common/packages/requires-package.decorator';
import { PackageKey } from '../../common/packages/package.registry';
import { CostVisible } from '../../auth/cost-visibility';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { ENTITLEMENT_PROVIDER, EntitlementProvider } from '../../common/packages/entitlement-provider.interface';
import { sanitizeBookingForUser } from '../../products/booking-visibility.helper';

@Controller('inventory/samples')
@RequiresPackage(PackageKey.INVENTORY)
@CostVisible({ modules: ['INVENTORY', 'FINANCE'] })
export class InventorySamplesController {
    constructor(
        private readonly samplesService: InventorySamplesService,
        @Optional() private readonly permCacheService?: PermissionCacheService,
        @Optional() @Inject(ENTITLEMENT_PROVIDER) private readonly entitlements?: EntitlementProvider,
    ) {}

    private sanitizeBooking<T>(req: any, data: T): Promise<T> {
        return sanitizeBookingForUser(req?.user, data, this.entitlements, this.permCacheService);
    }

    @Perm('INVENTORY', 'view')
    @Get('transactions')
    async getTransactions(
        @Query('from') from?: string,
        @Query('to') to?: string,
        @Req() req?: any,
    ) {
        const normalizedFrom = from?.trim() || undefined;
        const normalizedTo = to?.trim() || undefined;
        const data = (normalizedFrom !== undefined || normalizedTo !== undefined)
            ? await this.samplesService.getTransactions({
                from: normalizedFrom,
                to: normalizedTo,
            })
            : await this.samplesService.getTransactions();
        return this.sanitizeBooking(req, data);
    }

    @Perm('INVENTORY', 'create')
    @Post('transactions')
    async createTransaction(@Body() body: {
        type: SampleTransactionType;
        reference_type?: string;
        reference_id?: number;
        customer_id?: number;
        deposit_amount?: number;
        note?: string;
        created_by?: string;
        receiver_name?: string;
        receiver_phone?: string;
        receiver_address?: string;
        items: { product_id: number; quantity: number; note?: string }[];
    }, @Req() req?: any) {
        return this.sanitizeBooking(req, await this.samplesService.createTransaction(body));
    }

    @Perm('INVENTORY', 'update')
    @Put('transactions/:id')
    async updateTransaction(@Param('id') id: string, @Body() body: {
        type?: SampleTransactionType;
        reference_type?: string;
        reference_id?: number;
        customer_id?: number;
        deposit_amount?: number;
        note?: string;
        receiver_name?: string;
        receiver_phone?: string;
        receiver_address?: string;
        items?: { product_id: number; quantity: number; note?: string }[];
    }, @Req() req?: any) {
        return this.sanitizeBooking(req, await this.samplesService.updateTransaction(Number(id), body));
    }

    @Perm('INVENTORY', 'view')
    @Get('transactions/:id')
    async getTransaction(@Param('id') id: string, @Req() req?: any) {
        return this.sanitizeBooking(req, await this.samplesService.getTransaction(Number(id)));
    }

    @Perm('INVENTORY', 'create')
    @Post('transactions/:id/confirm')
    async confirmTransaction(@Param('id') id: string, @Req() req?: any) {
        return this.sanitizeBooking(req, await this.samplesService.confirmTransaction(Number(id)));
    }

    @Perm('INVENTORY', 'delete')
    @Delete('transactions/:id')
    async deleteTransaction(@Param('id') id: string) {
        return this.samplesService.deleteTransaction(Number(id));
    }

    @Perm('INVENTORY', 'view')
    @Get('stocks')
    async getStocks() {
        return this.samplesService.getSampleStocks();
    }
}
