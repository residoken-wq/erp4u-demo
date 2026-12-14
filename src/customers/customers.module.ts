import { FinanceModule } from '../finance/finance.module';
import { Module, forwardRef } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Customer } from './customer.entity';
import { CustomerContact } from './customer-contact.entity';
import { CustomerComment } from './customer-comment.entity';
import { CustomerCredit } from './customer-credit.entity';
import { CustomerOpeningBalance } from './customer-opening-balance.entity';
import { CustomerOpeningBalancesService } from './customer-opening-balances.service';
import { CustomerOpeningBalancesController } from './customer-opening-balances.controller';
import { CustomersController } from './customers.controller';
import { CustomersService } from './customers.service';

import { Transaction } from '../finance/transaction.entity';
import { AuthModule } from '../auth/auth.module';
import { PortalSession } from '../public/entities/portal-session.entity';
import { SalesModule } from '../sales/sales.module';
import { SystemModule } from '../system/system.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Customer, CustomerContact, CustomerComment, CustomerCredit, CustomerOpeningBalance, Transaction, PortalSession]),
    AuthModule,
    forwardRef(() => FinanceModule),
    forwardRef(() => SalesModule),
    forwardRef(() => SystemModule),
  ],
  controllers: [CustomersController, CustomerOpeningBalancesController],
  providers: [CustomersService, CustomerOpeningBalancesService],
  exports: [CustomersService, CustomerOpeningBalancesService],
})
export class CustomersModule { }