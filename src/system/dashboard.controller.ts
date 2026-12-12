import { SalesOwnerScopeService } from './sales-owner-scope.service';
import { Perm } from '../auth/permissions.decorator';
import { Controller, Get, Req, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In, Not } from 'typeorm';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import { InventoryStock } from '../inventory/inventory-stock.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../inventory/entities/goods-receipt.entity';
import { PurchaseOrder, POStatus } from '../purchasing/entities/purchase-order.entity';
import { CorePackage } from '../common/packages/requires-package.decorator';
import { dayBoundsVN, monthBoundsVN, todayVN } from '../common/business-date';

@Controller('system/dashboard')
@CorePackage()
export class DashboardController {
    constructor(
        @InjectRepository(SalesOrder) private orderRepo: Repository<SalesOrder>,
        @InjectRepository(InventoryStock) private stockRepo: Repository<InventoryStock>,
        @InjectRepository(GoodsReceipt) private receiptRepo: Repository<GoodsReceipt>,
        @InjectRepository(PurchaseOrder) private poRepo: Repository<PurchaseOrder>,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
    ) { }

    @Perm('DASHBOARD', 'view')
    @Get('stats')
    async getStats(@Req() req?: any) {
        const scope = await this.ownerScope?.predicate(req?.user, 'order');
        const owner = scope ? { assigned_to_id: scope.parameters.salesOwnerScopeActorId ?? -1 } : {};
        // 1. Sales Stats
        const todayStr = todayVN();
        const { start: todayStart, end: todayEnd } = dayBoundsVN(todayStr);
        const { start: startOfMonth } = monthBoundsVN(todayStr.slice(0, 7));

        const excludedStatuses = [SalesOrderStatus.QUOTATION, SalesOrderStatus.CANCELLED];

        const ordersToday = await this.orderRepo.count({
            where: {
                ...owner,
                order_date: Between(todayStart, todayEnd),
                status: Not(In(excludedStatuses)),
            }
        });

        const revenueQuery = this.orderRepo.createQueryBuilder('order')
            .select('SUM(order.total_amount)', 'total')
            .where('order.order_date >= :start', { start: startOfMonth })
            .andWhere('order.status NOT IN (:...excludedStatuses)', { excludedStatuses });
        if (scope) revenueQuery.andWhere(scope.sql, scope.parameters);
        const revenueMonth = await revenueQuery.getRawOne();

        const packingOrders = await this.orderRepo.count({ where: { ...owner, status: SalesOrderStatus.IN_PRODUCTION } });

        // 2. Inventory Stats
        const lowStockItems = await this.stockRepo.count({
            where: { quantity: 0 } // Simple logic for now, ideally quantity < min_stock
        });

        const pendingReceipts = await this.receiptRepo.count({
            where: { status: GoodsReceiptStatus.DRAFT }
        });

        // 3. Purchasing Stats
        const pendingPO = await this.poRepo.count({
            where: { status: POStatus.SENT } // Adjust status key if needed
        });

        return {
            sales: {
                ordersToday,
                revenueMonth: Number(revenueMonth?.total || 0),
                packingOrders
            },
            inventory: {
                lowStockItems,
                pendingReceipts
            },
            purchasing: {
                pendingPO
            }
        };
    }
}
