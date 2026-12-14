import { Module, forwardRef } from '@nestjs/common';
import { InventoryAdjustmentRequest } from './entities/inventory-adjustment-request.entity';
import { InventoryAdjustmentRequestsService } from './inventory-adjustment-requests.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { StockHistory } from './stock-history.entity';
import { InventoryStock } from './inventory-stock.entity';
import { GoodsReceipt } from './entities/goods-receipt.entity'; // <--- Import
import { GoodsReceiptItem } from './entities/goods-receipt-item.entity'; // <--- Import
import { InventoryService } from './inventory.service';
import { InventoryController } from './inventory.controller';
import { Product } from '../products/product.entity';
import { Material } from '../materials/material.entity';
import { Supplier } from '../suppliers/supplier.entity';
import { PurchaseOrder } from '../purchasing/entities/purchase-order.entity';
import { PurchaseOrderItem } from '../purchasing/entities/purchase-order-item.entity';
import { SalesDelivery } from '../sales/sales-delivery.entity'; // <--- Import SalesDelivery
import { ShippingCarrier } from './entities/shipping-carrier.entity'; // <--- Import ShippingCarrier
import { ProductsModule } from '../products/products.module'; // <--- Import ProductsModule for Combos
import { SampleTransaction } from './samples/sample-transaction.entity';
import { SampleTransactionItem } from './samples/sample-transaction-item.entity';
import { InventorySamplesService } from './samples/inventory-samples.service';
import { InventorySamplesController } from './samples/inventory-samples.controller';
import { GoodsIssue } from './entities/goods-issue.entity';
import { GoodsIssueItem } from './entities/goods-issue-item.entity';
import { ProductionOrderReceiptAllocation } from './entities/production-order-receipt-allocation.entity';
import { ProductionOrderIssueAllocation } from './entities/production-order-issue-allocation.entity';
import { SupplierStock } from './entities/supplier-stock.entity';
import { SupplierTransaction } from './entities/supplier-transaction.entity';
import { PurchaseReturn } from './entities/purchase-return.entity';
import { PurchaseReturnItem } from './entities/purchase-return-item.entity';
import { PurchaseReturnDebtAllocation } from './entities/purchase-return-debt-allocation.entity';
import { PurchaseReturnsService } from './purchase-returns.service';
import { PurchaseReturnsController } from './purchase-returns.controller';
import { SystemModule } from '../system/system.module';
import { Warehouse } from './entities/warehouse.entity';
import { InventoryVoucher } from './entities/inventory-voucher.entity';
import { InventoryVoucherItem } from './entities/inventory-voucher-item.entity';
import { WarehousesService } from './warehouses.service';
import { WarehousesController } from './warehouses.controller';
import { InventoryVouchersService } from './inventory-vouchers.service';
import { InventoryVouchersController } from './inventory-vouchers.controller';
import { InventoryPolicyService } from './inventory-policy.service';
import { AuthModule } from '../auth/auth.module';
import { Category } from '../categories/category.entity';
import { CostFormulaDefinition } from './cost-formula/entities/cost-formula-definition.entity';
import { CostFormulaVersion } from './cost-formula/entities/cost-formula-version.entity';
import { CostFormulasService } from './cost-formula/cost-formulas.service';
import { CostFormulasController } from './cost-formula/cost-formulas.controller';

@Module({
  imports: [
    // Đăng ký đủ 4 Entity mà Service cần dùng
    TypeOrmModule.forFeature([
      StockHistory,
      InventoryStock,
      Product,
      Material,
      GoodsReceipt, // <--- New
      GoodsReceiptItem, // <--- New
      Supplier,
      PurchaseOrder,
      PurchaseOrderItem,
      SalesDelivery, // <--- Register SalesDelivery
      ShippingCarrier, // <--- Register ShippingCarrier
      SampleTransaction,
      SampleTransactionItem,
      GoodsIssue,          // <--- MỚI: Phiếu xuất kho
      GoodsIssueItem,      // <--- MỚI: Chi tiết xuất kho
      ProductionOrderReceiptAllocation,
      ProductionOrderIssueAllocation,
      SupplierStock,
      SupplierTransaction,
      PurchaseReturn,
      PurchaseReturnItem,
      PurchaseReturnDebtAllocation,
      Warehouse,
      InventoryVoucher,
      InventoryVoucherItem,
      Category,
      CostFormulaDefinition,
      CostFormulaVersion,
      InventoryAdjustmentRequest,
    ]),
    ProductsModule, // <--- Register ProductsModule
    AuthModule,
    SystemModule,
    forwardRef(() => import('../finance/finance.module').then(m => m.FinanceModule)),
    forwardRef(() => import('../planning/planning.module').then(m => m.PlanningModule)),
    forwardRef(() => import('../sales/sales.module').then(m => m.SalesModule))
  ],
  controllers: [
    InventoryController,
    InventorySamplesController,
    PurchaseReturnsController,
    WarehousesController,
    InventoryVouchersController,
    CostFormulasController,
  ],
  providers: [
    InventoryService,
    InventorySamplesService,
    PurchaseReturnsService,
    WarehousesService,
    InventoryVouchersService,
    InventoryPolicyService,
    CostFormulasService,
    InventoryAdjustmentRequestsService,
  ],
  exports: [
    InventoryService,
    InventorySamplesService,
    PurchaseReturnsService,
    WarehousesService,
    InventoryVouchersService,
    InventoryPolicyService,
    CostFormulasService,
  ],
})
export class InventoryModule { }