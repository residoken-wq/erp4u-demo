import { EntityManager } from 'typeorm';
import { CustomersService } from '../../../customers/customers.service';
import { Customer, CustomerType } from '../../../customers/customer.entity';
import { CashAccountsService } from '../../../finance/cash-accounts.service';
import { CashAccount } from '../../../finance/entities/cash-account.entity';
import { Warehouse, WarehouseType } from '../../../inventory/entities/warehouse.entity';
import { InventoryService } from '../../../inventory/inventory.service';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { Product } from '../../../products/product.entity';
import { Supplier } from '../../../suppliers/supplier.entity';
import { User } from '../../../users/entities/user.entity';

export const DEMO_WAREHOUSE = 'KHO_TP';
export const OPENING_QUANTITY = 50;
export const UNIT_PRICE = 100_000;
export const productSku = (number: number) => `DEMO-TEST-SP-${suffix(number)}`;
const suffix = (number: number) => String(number).padStart(2, '0');

export interface FixtureServices {
  manager: EntityManager;
  customers: CustomersService;
  inventory: InventoryService;
  cashAccounts: CashAccountsService;
}

export async function ensureFixtures({ manager, customers, inventory, cashAccounts }: FixtureServices) {
  const customerRepo = manager.getRepository(Customer);
  const demoCustomers = new Map<number, Customer>();
  for (let i = 1; i <= 10; i++) {
    const code = `DEMO-TEST-KH-${suffix(i)}`;
    const customer = await customerRepo.findOneBy({ code }) ?? await customers.create({
      code,
      name: `Khách hàng Test ${suffix(i)}`,
      type: i === 1 ? CustomerType.LEAD : CustomerType.CUSTOMER,
      ...(i === 1 ? { lead_status: 'NEW', lead_source: 'OTHER' } : {}),
      email: `customer-test-${suffix(i)}@example.com`,
      phone: `0900000${String(i).padStart(3, '0')}`,
    });
    demoCustomers.set(i, customer);
  }

  return {
    customers: demoCustomers,
    ...await manager.transaction(async tx => {
      const warehouses = tx.getRepository(Warehouse);
      const warehouse = await warehouses.findOneBy({ code: DEMO_WAREHOUSE }) ?? await warehouses.save({
        code: DEMO_WAREHOUSE, name: 'Kho Thành Phẩm', is_system: true,
        allowed_types: ['PRODUCT'], type: WarehouseType.FINISHED_GOODS, sort_order: 1,
      });
      if (!warehouse.is_active || !warehouse.is_system || !warehouse.allowed_types.includes('PRODUCT')) {
        throw new Error(`Kho ${DEMO_WAREHOUSE} không sẵn sàng cho thành phẩm.`);
      }

      const suppliers = tx.getRepository(Supplier);
      const materials = tx.getRepository(Material);
      const products = tx.getRepository(Product);
      const history = tx.getRepository(StockHistory);
      for (let i = 1; i <= 5; i++) {
        const n = suffix(i);
        const supplierCode = `DEMO-TEST-NCC-${n}`;
        if (!await suppliers.existsBy({ code: supplierCode })) {
          await suppliers.save({
            code: supplierCode, name: `Nhà cung cấp Test ${n}`, email: `supplier-test-${n}@example.com`,
            phone: `09000001${n}`,
          });
        }
        const materialCode = `DEMO-TEST-NPL-${n}`;
        if (!await materials.existsBy({ code: materialCode })) {
          await materials.save({ code: materialCode, name: `Nguyên phụ liệu Test ${n}`, unit: 'cái' });
        }

        const sku = productSku(i);
        const product = await products.findOneBy({ sku }) ?? await products.save({
          sku, name: `Sản phẩm Test ${n}`, product_type: 'STANDARD', unit: 'cái',
          base_price: UNIT_PRICE, cost_price: 40_000,
        });
        const reference_code = `DEMO-TEST-OPEN-${n}`;
        if (!await history.existsBy({ item_type: 'PRODUCT', item_id: product.id, type: 'OPENING', reference_code })) {
          await inventory.adjustStock('OPENING', 'PRODUCT', product.id, OPENING_QUANTITY,
            reference_code, 'Tồn đầu dữ liệu Test', DEMO_WAREHOUSE, 'Nhân viên Kho Test', tx);
        }
      }

      const users = tx.getRepository(User);
      const username = 'demo-scenarios-sales-test';
      const salesActor = await users.findOneBy({ username }) ?? await users.save({
        username, full_name: 'Nhân viên Bán hàng Test', is_active: false, password: '!disabled',
      });
      if (salesActor.is_active) throw new Error('Tài khoản thao tác Test phải ở trạng thái vô hiệu hóa.');
      return { salesActor };
    }),
    accountId: await ensureCashAccount(manager, cashAccounts),
  };
}

export async function ensureCashAccount(manager: EntityManager, cashAccounts: CashAccountsService): Promise<number> {
  const code = 'DEMO-TEST-CASH';
  const account = await manager.getRepository(CashAccount).findOneBy({ code })
    ?? await cashAccounts.create({ code, name: 'Quỹ tiền mặt Test', type: 'CASH' });
  if (!account.is_active || account.type !== 'CASH') throw new Error(`Quỹ ${code} không sẵn sàng.`);
  return account.id;
}
