import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProductsService } from '../products.service';

/** Repo giả: manager.getRepository trả repo đếm tham chiếu theo tên entity + ActivityLog. */
function makeCatalogRepo(row: any, counts: Record<string, number> = {}) {
  const logRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };
  const countRepos: Record<string, { count: jest.Mock }> = {};
  const repo: any = {
    target: 'CatalogTarget',
    findOne: jest.fn().mockResolvedValue(row),
    find: jest.fn().mockResolvedValue([]),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const manager: any = {
    getRepository: jest.fn((name: string) => {
      if (name === 'ActivityLog') return logRepo;
      if (name === 'CatalogTarget') return repo;
      if (!countRepos[name]) countRepos[name] = { count: jest.fn().mockResolvedValue(counts[name] ?? 0) };
      return countRepos[name];
    }),
  };
  manager.transaction = jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager));
  repo.manager = manager;
  return { repo, manager, logRepo, countRepos };
}

const actor = { id: 7, username: 'user.test01', full_name: 'Người dùng Test 01' };

describe('ProductsService remove / setActive (DEL-SOFT)', () => {
  const product = { id: 15, sku: 'SP-TEST-01', name: 'Sản phẩm Test 01', is_active: true };

  function build(row: any, counts: Record<string, number> = {}) {
    const h = makeCatalogRepo(row, counts);
    const others = Array.from({ length: 9 }, () => ({}) as any);
    const service = new (ProductsService as any)(h.repo, ...others) as ProductsService;
    return { ...h, service };
  }

  it('ném NotFoundException khi sản phẩm không tồn tại', async () => {
    const { service, repo } = build(null);
    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('xoá cứng khi chưa phát sinh chứng từ và ghi nhật ký', async () => {
    const { service, repo, logRepo, countRepos } = build({ ...product });

    const res = await service.remove(15, actor);

    expect(countRepos.StockHistory.count).toHaveBeenCalledWith({ where: { item_type: 'PRODUCT', item_id: 15 } });
    expect(countRepos.ProductComponent.count).toHaveBeenCalledWith({ where: { child_product: { id: 15 } } });
    expect(repo.delete).toHaveBeenCalledWith(15);
    expect(res).toEqual({ deleted: true, id: 15 });
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DELETE', module: 'PRODUCT', entity_id: '15', details: expect.objectContaining({ snapshot: { sku: 'SP-TEST-01' } }) }),
    );
  });

  it.each([
    ['SalesOrderItem', 'đơn bán/báo giá'],
    ['InventoryStock', 'tồn kho'],
    ['StockHistory', 'lịch sử tồn kho'],
    ['ProductComponent', 'thành phần combo'],
  ])('trả 409 khi đã có %s', async (entity, label) => {
    const { service, repo } = build({ ...product }, { [entity]: 1 });

    const err: any = await service.remove(15).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain(label);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('ngừng sử dụng không ghi nhật ký lại khi đã ngừng', async () => {
    const { service, repo, logRepo } = build({ ...product, is_active: false });

    const res = await service.setActive(15, false, actor);

    expect(repo.update).not.toHaveBeenCalled();
    expect(logRepo.save).not.toHaveBeenCalled();
    expect(res.is_active).toBe(false);
  });
});
