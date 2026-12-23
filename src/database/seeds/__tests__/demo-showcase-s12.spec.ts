import { Customer } from '../../../customers/customer.entity';
import { CashAccount } from '../../../finance/entities/cash-account.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Product } from '../../../products/product.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { demoScenarios } from '../demo-scenarios/registry';
import {
  ensureCash, ensureDraftPayment, ensureRetail, S12_CASH, S12_CODES, S12_CUSTOMER, S12_RETAIL_PRODUCTS, S12_STOCK,
} from '../demo-scenarios/showcase-s12';

function makeCtx(existing: { products?: string[]; stock?: boolean; customer?: boolean; cash?: any } = {}) {
  const repos = new Map<unknown, any>();
  const repo = (entity: unknown) => {
    if (!repos.has(entity)) {
      repos.set(entity, {
        existsBy: jest.fn(async () => entity === Customer ? !!existing.customer : !!existing.stock),
        findOneBy: jest.fn(async (where: any) => {
          if (entity === Product && existing.products?.includes(where.sku)) return { id: 1, sku: where.sku };
          if (entity === CashAccount) return existing.cash ?? null;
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
  const manager = { getRepository: repo, transaction: jest.fn(async (cb: any) => cb(tx)) };
  return { ctx: { manager, customers, inventory, cashAccounts, now: new Date('2026-12-23T03:00:00Z') } as any, repo, customers, inventory, cashAccounts };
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
});
