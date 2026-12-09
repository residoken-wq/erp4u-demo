import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectsModule } from '../projects/projects.module';
import { SalesOrder } from './sales-order.entity';
import { SalesOrderItem } from './sales-order-item.entity';
import { ProductSample } from './product-sample.entity';
import { SalesDelivery } from './sales-delivery.entity';
import { SalesDeliveryItem } from './sales-delivery-item.entity';
import { SalesComment } from './sales-comment.entity';
import { SalesChecklist } from './sales-checklist.entity';
import { SalesChecklistItem } from './sales-checklist-item.entity';
import { Transaction } from '../finance/transaction.entity';


// Price List Entities
import { PriceList } from './pricelist/price-list.entity';
import { PriceListRule } from './pricelist/price-list-rule.entity';

// User Entity
import { User } from '../users/entities/user.entity';

import { HttpModule } from '@nestjs/axios';
import { SalesController } from './sales.controller';
import { SalesService } from './sales.service';
import { EasyInvoiceService } from './easyinvoice.service';
import { ProductsModule } from '../products/products.module';
import { InventoryModule } from '../inventory/inventory.module';
import { CustomersModule } from '../customers/customers.module';
import { FinanceModule } from '../finance/finance.module';
import { SystemModule } from '../system/system.module';
import { SalesOrderVersion } from './sales-order-version.entity';
import { SalesTarget } from './sales-target.entity';
import { Promotion } from './promotion.entity';
import { SalesIssueAllocation } from './sales-issue-allocation.entity';
import { SalesReturnStockLine } from './sales-return-stock-line.entity';
import { SalesReturn } from './sales-return.entity';
import { SalesReturnItem } from './sales-return-item.entity';
import { SalesReturnSettlement } from './sales-return-settlement.entity';
import { SalesReturnVatLink } from './sales-return-vat-link.entity';
import { SalesReturnSourceService } from './sales-return-source.service';
import { SalesReturnService } from './sales-return.service';
import { SalesReturnController } from './sales-return.controller';
import { PosShift } from './pos-shifts/pos-shift.entity';
import { PosShiftCashMovement } from './pos-shifts/pos-shift-cash-movement.entity';
import { PosShiftsService } from './pos-shifts/pos-shifts.service';
import { PosShiftsController } from './pos-shifts/pos-shifts.controller';
import { CashAccount } from '../finance/entities/cash-account.entity';
import { Product } from '../products/product.entity';
import { ProductComponent } from '../products/product-component.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { Customer } from '../customers/customer.entity';
import { AuthModule } from '../auth/auth.module';
import { HrModule } from '../hr/hr.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SalesOrder,
      SalesOrderVersion,
      SalesOrderItem,
      ProductSample,
      SalesDelivery,
      SalesDeliveryItem,
      SalesComment,
      SalesChecklist,
      SalesChecklistItem,
      Transaction,
      PriceList,
      PriceListRule,
      User,
      SalesTarget,
      Customer,
      Promotion,
      SalesIssueAllocation,
      SalesReturnStockLine,
      SalesReturn,
      SalesReturnItem,
      SalesReturnSettlement,
      SalesReturnVatLink,
      PosShift,
      PosShiftCashMovement,
      CashAccount,
      Product,
      ProductComponent,
    ]),
    ProductsModule,
    forwardRef(() => InventoryModule),
    CustomersModule,
    SystemModule,
    NotificationsModule,
    ProjectsModule,
    forwardRef(() => FinanceModule),
    forwardRef(() => HrModule),
    AuthModule,
    HttpModule
  ],
  controllers: [SalesReturnController, PosShiftsController, SalesController],
  providers: [SalesService, EasyInvoiceService, SalesReturnSourceService, SalesReturnService, PosShiftsService],
  exports: [SalesService, EasyInvoiceService, SalesReturnSourceService, SalesReturnService, PosShiftsService],
})
export class SalesModule { }