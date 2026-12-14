import { ConflictException, NotFoundException } from '@nestjs/common';
import { SuppliersService } from '../suppliers.service';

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

describe('SuppliersService remove / setActive (DEL-SOFT)', () => {
  const supplier = { id: 10, code: 'NCC-TEST-01', name: 'NCC Test 01', is_active: true };

  function build(row: any, counts: Record<string, number> = {}) {
    const h = makeCatalogRepo(row, counts);
    const service = new SuppliersService(h.repo, {} as any, {} as any, {} as any, {} as any);
    return { ...h, service };
  }

  it('ném NotFoundException khi nhà cung cấp không tồn tại', async () => {
    const { service, repo } = build(null);
    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('xoá cứng khi chưa phát sinh chứng từ và ghi nhật ký người xoá', async () => {
    const { service, repo, logRepo, countRepos } = build({ ...supplier });

    const res = await service.remove(10, actor, 'Tạo trùng');

    expect(countRepos.PurchaseOrder.count).toHaveBeenCalledWith({ where: { supplier_id: 10 } });
    expect(countRepos.SupplierStock.count).toHaveBeenCalledWith({ where: { supplier_id: 10 } });
    expect(repo.delete).toHaveBeenCalledWith(10);
    expect(res).toEqual({ deleted: true, id: 10 });
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id: 7,
        action: 'DELETE',
        module: 'PURCHASE',
        entity_id: '10',
        description: 'Xoá Nhà cung cấp NCC-TEST-01. Lý do: Tạo trùng',
      }),
    );
  });

  it.each([
    ['PurchaseOrder', 'đơn mua hàng'],
    ['Transaction', 'phiếu thu/chi'],
    ['SupplierTransaction', 'giao dịch công nợ NCC'],
    ['SupplierStock', 'tồn gửi NCC'],
  ])('trả 409 khi đã có %s', async (entity, label) => {
    const { service, repo, logRepo } = build({ ...supplier }, { [entity]: 2 });

    const err: any = await service.remove(10).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({ code: 'CATALOG_IN_USE' });
    expect(err.message).toContain(label);
    expect(err.message).toContain('Ngừng sử dụng');
    expect(repo.delete).not.toHaveBeenCalled();
    expect(logRepo.save).not.toHaveBeenCalled();
  });

  it('ngừng sử dụng cập nhật is_active=false và ghi nhật ký', async () => {
    const { service, repo, logRepo } = build({ ...supplier });

    const res = await service.setActive(10, false, actor, 'Ngừng hợp tác');

    expect(repo.update).toHaveBeenCalledWith(10, { is_active: false });
    expect(res.is_active).toBe(false);
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'DEACTIVATE', entity_id: '10', details: { reason: 'Ngừng hợp tác' } }),
    );
  });

  it('kích hoạt lại bản ghi đang ngừng dùng', async () => {
    const { service, repo, logRepo } = build({ ...supplier, is_active: false });

    await service.setActive(10, true, actor);

    expect(repo.update).toHaveBeenCalledWith(10, { is_active: true });
    expect(logRepo.save).toHaveBeenCalledWith(expect.objectContaining({ action: 'REACTIVATE' }));
  });
});
