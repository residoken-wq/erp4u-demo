import { SystemModule } from '../system/system.module';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LookupsController } from './lookups.controller';
import { LookupsService } from './lookups.service';
import { User } from '../users/entities/user.entity';
import { Product } from '../products/product.entity';
import { Customer } from '../customers/customer.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { Employee } from '../hr/entities/employee.entity';
import { Category } from '../categories/category.entity';
import { Material } from '../materials/material.entity';
import { Project } from '../projects/entities/project.entity';
import { Task } from '../tasks/task.entity';
import { CashAccount } from '../finance/entities/cash-account.entity';
import { Warehouse } from '../inventory/entities/warehouse.entity';
import { SalesOrder } from '../sales/sales-order.entity';
import { UserGroup } from '../users/entities/user-group.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { Process } from '../processes/process.entity';
import { ProductionFulfillmentOrder } from '../planning/pfo.entity';

@Module({
  imports: [
    SystemModule,
    TypeOrmModule.forFeature([
      User,
      Product,
      Customer,
      Supplier,
      Employee,
      Category,
      Material,
      Project,
      Task,
      CashAccount,
      Warehouse,
      SalesOrder,
      UserGroup,
      PurchaseOrder,
      Process,
      ProductionFulfillmentOrder,
    ]),
  ],
  controllers: [LookupsController],
  providers: [LookupsService],
  exports: [LookupsService],
})
export class LookupsModule {}
