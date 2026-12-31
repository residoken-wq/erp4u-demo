import { SalesOwnerScopeService } from './sales-owner-scope.service';
import { Perm } from '../auth/permissions.decorator';
import { Controller, Get, Req, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';
import { SalesService } from '../sales/sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales/sales-order.entity';
import {
    INTERNAL_PRODUCTION_CUSTOMER_NAME,
    INTERNAL_PRODUCTION_CUSTOMER_PARAM,
    excludeInternalProductionSql,
} from '../sales/internal-production-order';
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
        // SalesService lấy lười qua ModuleRef: SystemModule không import SalesModule (tránh vòng phụ thuộc).
        private readonly moduleRef: ModuleRef,
        @Optional() private readonly ownerScope?: SalesOwnerScopeService,
    ) { }

    // Phương thức (không dùng getter): công cụ quét route đọc thuộc tính trên prototype sẽ kích hoạt getter.
    private salesService(): SalesService {
        const ref: any = this.moduleRef;
        if (ref?.getNetSalesRevenue) return ref as SalesService; // test truyền thẳng service
        return ref.get(SalesService, { strict: false });
    }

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

        const ordersTodayQb = this.orderRepo.createQueryBuilder('order')
            .where('order.order_date BETWEEN :todayStart AND :todayEnd', { todayStart, todayEnd })
            .andWhere('order.status NOT IN (:...excludedStatuses)', { excludedStatuses })
            .andWhere(excludeInternalProductionSql('order'), {
                [INTERNAL_PRODUCTION_CUSTOMER_PARAM]: INTERNAL_PRODUCTION_CUSTOMER_NAME,
            });
        if (scope) {
            ordersTodayQb.andWhere('order.assigned_to_id = :ownerId', { ownerId: owner.assigned_to_id });
        }
        const ordersToday = await ordersTodayQb.getCount();

        const revenueMonth = await this.salesService().getNetSalesRevenue(
            startOfMonth, todayEnd, scope ? owner.assigned_to_id : undefined,
        );

        const packingOrders = await this.orderRepo.count({ where: { ...owner, status: SalesOrderStatus.IN_PRODUCTION } });

        // 2. Inventory Stats
        // Mặt hàng hết tồn: cộng mọi kho theo mặt hàng, tính cả tồn âm (hệ thống chưa có mức tồn tối thiểu).
        const outOfStock = await this.stockRepo.createQueryBuilder('stock')
            .select('COUNT(*) OVER()', 'count')
            .groupBy('stock.item_type').addGroupBy('stock.item_id')
            .having('SUM(stock.quantity) <= 0')
            .limit(1)
            .getRawOne();
        const lowStockItems = Number(outOfStock?.count) || 0;

        const pendingReceipts = await this.receiptRepo.count({
            where: { status: GoodsReceiptStatus.DRAFT }
        });

        // 3. Purchasing Stats
        const pendingPO = await this.poRepo.count({
            // Đơn gộp tính là một đơn; đơn con không đếm riêng vì có thể còn ở trạng thái nháp.
            where: {
                status: In([POStatus.SENT, POStatus.CONFIRMED, POStatus.ORDERED, POStatus.PARTIAL_DELIVERED]),
                parent_po_id: IsNull(),
            },
        });

        return {
            sales: {
                ordersToday,
                revenueMonth,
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
