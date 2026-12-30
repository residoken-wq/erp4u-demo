import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Transaction } from './transaction.entity';
import { TransactionCategory } from './transaction-category.entity';
import { CashAccount } from './entities/cash-account.entity';
import { AccountingPeriod } from './entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from './entities/accounting-period-reconciliation.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { FinanceService } from './finance.service';
import { FinanceController } from './finance.controller';
import { CashFlowService } from './cash-flow.service';
import { CashFlowController } from './cash-flow.controller';
import { CashAccountsService } from './cash-accounts.service';
import { CashAccountsController } from './cash-accounts.controller';
import { AccountingPeriodService } from './accounting-periods.service';
import { AccountingPeriodsController } from './accounting-periods.controller';
import { Customer } from '../customers/customer.entity';
import { CustomerCredit } from '../customers/customer-credit.entity';
import { SalesModule } from '../sales/sales.module';
import { SalesOrder } from '../sales/sales-order.entity';
import { SalesDelivery } from '../sales/sales-delivery.entity';
import { PurchasingModule } from '../purchasing/purchasing.module';
import { InventoryModule } from '../inventory/inventory.module';
import { SuppliersModule } from '../suppliers/suppliers.module';
import { SystemModule } from '../system/system.module';
import { AuthModule } from '../auth/auth.module';
import { ProductsModule } from '../products/products.module';
import { CustomersModule } from '../customers/customers.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Transaction,
      TransactionCategory,
      CashAccount,
      AccountingPeriod,
      AccountingPeriodReconciliation,
      Customer,
      CustomerCredit,
      ActivityLog,
      SalesOrder,
      SalesDelivery,
    ]),
    forwardRef(() => SalesModule),
    forwardRef(() => PurchasingModule),
    forwardRef(() => InventoryModule),
    forwardRef(() => SuppliersModule),
    forwardRef(() => CustomersModule),
    forwardRef(() => SystemModule), // For CashFlowService to access config
    forwardRef(() => ProductsModule),
    AuthModule,
  ],
  controllers: [
    FinanceController,
    CashFlowController,
    CashAccountsController,
    AccountingPeriodsController,
  ],
  providers: [
    FinanceService,
    CashFlowService,
    CashAccountsService,
    AccountingPeriodService,
  ],
  exports: [
    FinanceService,
    CashFlowService,
    CashAccountsService,
    AccountingPeriodService,
  ],
})
export class FinanceModule { }