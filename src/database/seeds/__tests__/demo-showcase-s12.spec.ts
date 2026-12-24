import { BOM } from '../../../bom/bom.entity';
import { Customer } from '../../../customers/customer.entity';
import { CashAccount } from '../../../finance/entities/cash-account.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { Warehouse } from '../../../inventory/entities/warehouse.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { PfoMilestone, PfoMilestoneType } from '../../../planning/pfo-milestone.entity';
import { ProductionFulfillmentOrder } from '../../../planning/pfo.entity';
import { Process } from '../../../processes/process.entity';
import { ProductRouting } from '../../../products/product-routing.entity';
import { Product } from '../../../products/product.entity';
import { POStatus, POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { Supplier, SupplierType } from '../../../suppliers/supplier.entity';
import { User } from '../../../users/entities/user.entity';
import { demoScenarios } from '../demo-scenarios/registry';
import {
  ensureCash, ensureDraftPayment, ensureOutsourcingUnissued, ensureRetail, S12_CASH, S12_CODES, S12_CUSTOMER, S12_RETAIL_PRODUCTS, S12_STOCK,
} from '../demo-scenarios/showcase-s12';

function makeCtx(existing: {
  products?: string[];
  stock?: boolean;
  customer?: boolean;
  cash?: any;
  gcOrder?: any;
  gcPfo?: any;
  gcMilestone?: boolean;
  gcPo?: any;
} = {}) {
  const repos = new Map<unknown, any>();
  const repo = (entity: unknown) => {
    if (!repos.has(entity)) {
      repos.set(entity, {
        existsBy: jest.fn(async (where: any) => {
          if (entity === Customer) return !!existing.customer;
          if (entity === PfoMilestone) return !!existing.gcMilestone;
          if (entity === BOM || entity === ProductRouting) return true;
          if (entity === Supplier || entity === Material) return true;
          return !!existing.stock;
        }),
        findOneBy: jest.fn(async (where: any) => {
          if (entity === Customer && where?.code) return { id: Number(String(where.code).slice(-2)) || 1, code: where.code, name: `Khách hàng Test ${String(where.code).slice(-2)}` };
          if (entity === Warehouse) return { id: 1, code: where.code, is_active: true, is_system: true, allowed_types: ['PRODUCT', 'MATERIAL'] };
          if (entity === Material) return { id: 11, code: where.code };
          if (entity === Supplier) return { id: 12, code: where.code, name: 'Nhà cung cấp Test 04', type: SupplierType.PROCESSING };
          if (entity === Process) return { id: 13, code: where.code, name: 'Công đoạn May Test 04' };
          if (entity === User) return { id: 14, username: where.username, is_active: false };
          if (entity === Product && (existing.products?.includes(where.sku) || where.sku === 'DEMO-S04-SP')) {
            return { id: 1, sku: where.sku };
          }
          if (entity === CashAccount) return existing.cash ?? { id: 1, is_active: true, type: 'CASH' };
          if (entity === SalesOrder && where?.order_code === S12_CODES.gcSo) return existing.gcOrder ?? null;
          if (entity === ProductionFulfillmentOrder && where?.code === S12_CODES.gcPfo) return existing.gcPfo ?? null;
          if (entity === PurchaseOrder && where?.pfo_id !== undefined) return existing.gcPo ?? null;
          return null;
        }),
        save: jest.fn(async (row: any) => ({ id: 5, ...row })),
      });
    }
    return repos.get(entity);
  };
  const tx = { getRepository: repo };
  const customers = { create: jest.fn() };
  const inventory = { adjustStock: jest.fn() };
  const cashAccounts = { create: jest.fn() };
  const sales = {
    createOrder: jest.fn(async (dto: any) => ({ id: 21, order_code: dto.order_code, note: dto.note, order_date: dto.order_date })),
    confirmOrder: jest.fn(async () => ({})),
  };
  const demand = {
    generatePfo: jest.fn(async (dto: any) => ({ id: 31, code: dto.code, sales_order_id: 21 })),
  };
  const sourcing = {
    updateProcessRouting: jest.fn(async () => ({ milestones: [{ id: 41 }] })),
    generatePos: jest.fn(async () => {
      existing.gcPo = { id: 51, po_code: 'PO-GC-PFO31-V12-1234567', type: POType.OUTSOURCING, status: POStatus.DRAFT };
    }),
  };
  const purchasing = {
    updatePO: jest.fn(async () => ({})),
    transitionPO: jest.fn(async () => ({})),
  };
  const finance = {
    createPayment: jest.fn(async () => ({})),
    resolveAccountingDate: jest.fn(async (desired: string) => ({ date: desired })),
  };
  const manager = { getRepository: repo, transaction: jest.fn(async (cb: any) => cb(tx)) };
  return {
    ctx: { manager, customers, inventory, cashAccounts, sales, demand, sourcing, purchasing, finance, now: new Date('2026-12-23T03:00:00Z') } as any,
    repo, customers, inventory, cashAccounts, sales, demand, sourcing, purchasing,
  };
}

describe('S12 dữ liệu video nhóm B', () => {
  it('đăng ký kịch bản S12 trước S08 opt-in và chỉ dùng mã/khách giả', () => {
    expect(demoScenarios.find(s => s.code === 'S12')).toBeDefined();
    expect(S12_CUSTOMER.email).toMatch(/@example\.com$/);
    expect(S12_CUSTOMER.phone).toMatch(/^0900000\d{3}$/);
    expect(S12_CUSTOMER.name).toMatch(/^Khách hàng Test/);
    for (const sku of S12_RETAIL_PRODUCTS.map(p => p.sku)) expect(sku).toMatch(/^DEMO-S12-SP-\d{2}$/);
    for (const code of Object.values(S12_CODES)) expect(code).toMatch(/^DEMO-S12/);
    expect(S12_RETAIL_PRODUCTS).toHaveLength(2);
    expect(S12_CASH.balance).toBeGreaterThan(0);
  });

  it('tạo 2 SP bán lẻ có tồn, khách nội bộ và quỹ có số dư', async () => {
    const t = makeCtx();
    t.repo(CashAccount).findOneBy.mockImplementation(async (where: any) =>
      where?.code === S12_CASH.code ? null : { id: 1, is_active: true, type: 'CASH' },
    );
    await expect(ensureRetail(t.ctx)).resolves.toBe(true);
    expect(t.customers.create).toHaveBeenCalledWith(expect.objectContaining({ code: S12_CUSTOMER.code }));
    expect(t.repo(Product).save).toHaveBeenCalledTimes(2);
    expect(t.inventory.adjustStock).toHaveBeenCalledTimes(2);
    expect(t.inventory.adjustStock).toHaveBeenCalledWith('OPENING', 'PRODUCT', 5, S12_STOCK,
      expect.stringMatching(/^DEMO-S12-OPEN-/), expect.any(String), 'KHO_TP', expect.any(String), expect.anything());
    await expect(ensureCash(t.ctx)).resolves.toBe(true);
    expect(t.cashAccounts.create).toHaveBeenCalledWith(expect.objectContaining({
      code: S12_CASH.code, type: 'CASH', initial_balance: S12_CASH.balance,
    }));
  });

  it('chạy lần 2 không nhân đôi', async () => {
    const t = makeCtx({
      customer: true, stock: true, products: S12_RETAIL_PRODUCTS.map(p => p.sku),
      cash: { is_active: true, type: 'CASH' },
    });
    await expect(ensureRetail(t.ctx)).resolves.toBe(false);
    expect(t.customers.create).not.toHaveBeenCalled();
    expect(t.inventory.adjustStock).not.toHaveBeenCalled();
    expect(t.repo(Product).save).not.toHaveBeenCalled();
    await expect(ensureCash(t.ctx)).resolves.toBe(false);
    expect(t.cashAccounts.create).not.toHaveBeenCalled();
    expect(StockHistory).toBeDefined();
  });

  it('báo lỗi khi mã bị dùng cho chứng từ khác, bỏ qua khi phiếu nháp đã có', async () => {
    const clash = makeCtx();
    clash.repo(SalesOrder).findOneBy.mockResolvedValue({ id: 1, note: 'khác' });
    await expect(ensureDraftPayment(clash.ctx)).rejects.toThrow('đã được sử dụng');

    const done = makeCtx();
    done.repo(SalesOrder).findOneBy.mockResolvedValue({ id: 1, note: 'DEMO-S12' });
    done.repo(Transaction).existsBy.mockResolvedValue(true);
    await expect(ensureDraftPayment(done.ctx)).resolves.toBe(false);
  });

  it('tạo PO gia công chưa xuất NPL gắn Khách hàng Test 06 và idempotent khi chạy lại', async () => {
    const t = makeCtx();
    await expect(ensureOutsourcingUnissued(t.ctx)).resolves.toBe(true);
    expect(t.sales.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      order_code: S12_CODES.gcSo,
      customer_id: 6,
      customer_name: 'Khách hàng Test 06',
    }));
    expect(t.demand.generatePfo).toHaveBeenCalledWith(expect.objectContaining({
      orderCode: S12_CODES.gcSo,
      code: S12_CODES.gcPfo,
    }));
    expect(t.sourcing.generatePos).toHaveBeenCalledWith(31);
    expect(t.purchasing.updatePO).toHaveBeenCalledWith(51, { note: 'DEMO-S12' });
    expect(t.purchasing.transitionPO).toHaveBeenCalledWith(51, POStatus.CONFIRMED);

    const rerun = makeCtx({
      gcOrder: { id: 21, order_code: S12_CODES.gcSo, note: 'DEMO-S12', order_date: '2026-12-21' },
      gcPfo: { id: 31, code: S12_CODES.gcPfo, sales_order_id: 21 },
      gcMilestone: true,
      gcPo: { id: 51, po_code: 'PO-GC-PFO31-V12-1234567', type: POType.OUTSOURCING, status: POStatus.CONFIRMED },
    });
    await expect(ensureOutsourcingUnissued(rerun.ctx)).resolves.toBe(false);
    expect(rerun.sales.createOrder).not.toHaveBeenCalled();
    expect(rerun.demand.generatePfo).not.toHaveBeenCalled();
    expect(rerun.sourcing.generatePos).not.toHaveBeenCalled();
    expect(rerun.purchasing.transitionPO).not.toHaveBeenCalled();
    expect(rerun.repo(PurchaseOrder).findOneBy).toHaveBeenCalledWith({
      pfo_id: 31, supplier_id: 12, type: POType.OUTSOURCING,
    });
  });

  it('báo lỗi khi mã SO hoặc PFO gia công bị dùng cho chứng từ khác', async () => {
    const clashSo = makeCtx({ gcOrder: { id: 21, order_code: S12_CODES.gcSo, note: 'khác' } });
    await expect(ensureOutsourcingUnissued(clashSo.ctx)).rejects.toThrow('đã được sử dụng');

    const clashPfo = makeCtx({
      gcOrder: { id: 21, order_code: S12_CODES.gcSo, note: 'DEMO-S12' },
      gcPfo: { id: 99, code: S12_CODES.gcPfo, sales_order_id: 999 },
    });
    await expect(ensureOutsourcingUnissued(clashPfo.ctx)).rejects.toThrow('đã được sử dụng');
  });
});
