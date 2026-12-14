import { ConflictException, NotFoundException } from '@nestjs/common';
import { MaterialsService } from '../materials.service';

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

describe('MaterialsService remove / setActive / findAll (DEL-SOFT)', () => {
  const material = { id: 5, code: 'NPL-TEST-01', name: 'Vải Test 01', is_active: true };

  function build(row: any, counts: Record<string, number> = {}) {
    const h = makeCatalogRepo(row, counts);
    return { ...h, service: new MaterialsService(h.repo) };
  }

  it('ném NotFoundException khi vật tư không tồn tại', async () => {
    const { service, repo } = build(null);
    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('xoá cứng khi chưa phát sinh chứng từ', async () => {
    const { service, repo, countRepos, logRepo } = build({ ...material });

    await expect(service.remove(5, actor)).resolves.toEqual({ deleted: true, id: 5 });
    expect(countRepos.InventoryStock.count).toHaveBeenCalledWith({ where: { item_type: 'MATERIAL', item_id: 5 } });
    expect(countRepos.BOM.count).toHaveBeenCalledWith({ where: { material_id: 5 } });
    expect(repo.delete).toHaveBeenCalledWith(5);
    expect(logRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'DELETE', module: 'INVENTORY' }));
  });

  it.each([
    ['StockHistory', 'lịch sử tồn kho'],
    ['PurchaseOrderItem', 'đơn mua hàng'],
    ['BOM', 'định mức (BOM)'],
  ])('trả 409 khi đã có %s', async (entity, label) => {
    const { service, repo } = build({ ...material }, { [entity]: 1 });
    const err: any = await service.remove(5).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toContain(label);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('liệt kê mặc định ẩn vật tư ngừng dùng, include_inactive thì hiện tất cả', async () => {
    const { service, repo } = build(null);

    await service.findAll();
    expect(repo.find).toHaveBeenLastCalledWith({ where: { is_active: true }, order: { id: 'DESC' } });

    await service.findAll({ includeInactive: true });
    expect(repo.find).toHaveBeenLastCalledWith({ where: {}, order: { id: 'DESC' } });
  });
});
