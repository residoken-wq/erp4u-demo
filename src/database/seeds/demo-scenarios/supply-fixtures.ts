import { BOM } from '../../../bom/bom.entity';
import { Warehouse, WarehouseType } from '../../../inventory/entities/warehouse.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { Process } from '../../../processes/process.entity';
import { ProductRouting } from '../../../products/product-routing.entity';
import { Product } from '../../../products/product.entity';
import { Supplier, SupplierType } from '../../../suppliers/supplier.entity';
import { FixtureServices, UNIT_PRICE } from './fixtures';

export const MATERIAL_WAREHOUSE = 'KHO_NPL';
export const SEMI_FINISHED_WAREHOUSE = 'KHO_BTP';
export const productionSku = (code: string) => `DEMO-${code}-SP`;
export const WAREHOUSE_ACTOR = 'Nhân viên Kho Test';

export async function ensureSupplyFixtures(ctx: FixtureServices, code: 'S03' | 'S04' | 'S05' | 'S07') {
  return ctx.manager.transaction(async tx => {
    const processing = code === 'S04';
    const number = code.slice(1);
    const marker = `DEMO-${code}`;
    const warehouses = tx.getRepository(Warehouse);
    for (const [warehouseCode, type, name, itemType] of [
      [MATERIAL_WAREHOUSE, WarehouseType.RAW_MATERIAL, 'Kho Nguyên phụ liệu', 'MATERIAL'],
      [SEMI_FINISHED_WAREHOUSE, WarehouseType.SEMI_FINISHED, 'Kho Bán thành phẩm', 'PRODUCT'],
    ] as const) {
      if (warehouseCode === SEMI_FINISHED_WAREHOUSE && !processing) continue;
      const warehouse = await warehouses.findOneBy({ code: warehouseCode }) ?? await warehouses.save({
        code: warehouseCode, type, name, is_system: true, allowed_types: [itemType],
      });
      if (!warehouse.is_active || !warehouse.allowed_types.includes(itemType)) {
        throw new Error(`Kho ${warehouseCode} không sẵn sàng.`);
      }
    }

    const materials = tx.getRepository(Material);
    const materialKey = { code: `${marker}-NPL` };
    const material = await materials.findOneBy(materialKey) ?? await materials.save({
      ...materialKey, name: `Nguyên phụ liệu sản xuất Test ${number}`, unit: 'cái',
    });
    const suppliers = tx.getRepository(Supplier);
    const supplierKey = { code: `${marker}-NCC` };
    const supplierType = processing ? SupplierType.PROCESSING : SupplierType.MATERIAL;
    const supplier = code === 'S03' ? undefined :
      await suppliers.findOneBy(supplierKey) ?? await suppliers.save({
        ...supplierKey, name: `Nhà cung cấp Test ${number}`, type: supplierType,
        email: `supplier-scn-${number}@example.com`,
      });
    if (supplier && supplier.type !== supplierType) throw new Error(`Sai loại NCC ${supplier.code}.`);
    if (code === 'S05' || code === 'S07') return { material, supplier };

    const products = tx.getRepository(Product);
    const productKey = { sku: productionSku(code) };
    const product = await products.findOneBy(productKey) ?? await products.save({
      ...productKey, name: `${processing ? 'Bán thành phẩm' : 'Sản phẩm sản xuất'} Test ${number}`,
      unit: 'cái', product_type: 'STANDARD', base_price: UNIT_PRICE, cost_price: 40_000,
    });
    const bom = tx.getRepository(BOM);
    const bomKey = { product_id: product.id, material_id: material.id };
    if (!await bom.existsBy(bomKey)) await bom.save({ ...bomKey, quantity: 2 });

    const processes = tx.getRepository(Process);
    const processKey = { code: `${marker}-STEP` };
    const process = await processes.findOneBy(processKey) ?? await processes.save({
      ...processKey, name: `Công đoạn May Test ${number}`, unit: 'cái',
    });
    const routings = tx.getRepository(ProductRouting);
    const routingKey = { product_id: product.id, process_id: process.id };
    if (!await routings.existsBy(routingKey)) {
      await routings.save({ ...routingKey, step_name: process.name, supplier_id: supplier?.id, is_required: true });
    }

    const reference = `${marker}-OPEN-NPL`;
    if (!await tx.getRepository(StockHistory).existsBy({
      item_type: 'MATERIAL', item_id: material.id, type: 'OPENING', reference_code: reference,
    })) {
      await ctx.inventory.adjustStock('OPENING', 'MATERIAL', material.id, 20, reference,
        'Tồn đầu dữ liệu Test', MATERIAL_WAREHOUSE, WAREHOUSE_ACTOR, tx);
    }
    return { material, supplier, product, process };
  });
}
