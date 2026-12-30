jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { ConflictException, NotFoundException } from '@nestjs/common';
import { CustomersService } from '../customers.service';

/** Repo giả: manager.getRepository trả repo đếm tham chiếu theo tên entity + ActivityLog. */
function makeCatalogRepo(row: any, counts: Record<string, number> = {}) {
  const logRepo = { create: jest.fn((x: any) => x), save: jest.fn(async (x: any) => x) };
  const countRepos: Record<string, { count: jest.Mock; delete: jest.Mock }> = {};
  const openingRepo = { findOne: jest.fn().mockResolvedValue(null) };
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
      if (name === 'CustomerOpeningBalance') return openingRepo;
      if (!countRepos[name]) countRepos[name] = { count: jest.fn().mockResolvedValue(counts[name] ?? 0), delete: jest.fn() };
      return countRepos[name];
    }),
  };
  manager.transaction = jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager));
  repo.manager = manager;
  return { repo, manager, logRepo, countRepos, openingRepo };
}

const actor = { id: 7, username: 'user.test01', full_name: 'Người dùng Test 01' };

describe('CustomersService remove / setActive (DEL-SOFT)', () => {
  const customer = {
    id: 1,
    code: 'KH-TEST-01',
    name: 'Khách hàng Test 01',
    email: 'khach-test-01@example.com',
    type: 'RETAIL',
    is_active: true,
  };

  function build(row: any, counts: Record<string, number> = {}) {
    const h = makeCatalogRepo(row, counts);
    const service = new CustomersService(h.repo, {} as any, {} as any, {} as any, {} as any, {} as any);
    return { ...h, service };
  }

  it('ném NotFoundException khi khách hàng không tồn tại', async () => {
    const { service, repo } = build(null);
    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('cho phép xoá khách hàng chưa phát sinh chứng từ và ghi nhật ký người xoá', async () => {
    const { service, repo, logRepo, countRepos } = build({ ...customer });

    const res = await service.remove(1, actor, 'Nhập nhầm');

    expect(countRepos.SalesOrder.count).toHaveBeenCalledWith({ where: { customer_id: 1 } });
    expect(countRepos.Customer.count).toHaveBeenCalledWith({ where: { parent: { id: 1 } } });
    expect(repo.delete).toHaveBeenCalledWith(1);
    expect(res).toEqual({ deleted: true, id: 1 });
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: 7, username: 'user.test01', action: 'DELETE', module: 'SALES', entity_id: '1' }),
    );
  });

  it.each([
    ['SalesOrder', 'đơn bán/báo giá'],
    ['CustomerCredit', 'công nợ/credit'],
    ['SalesReturn', 'phiếu trả hàng'],
    ['Customer', 'chi nhánh/khách hàng con'],
  ])('trả 409 khi đã có %s', async (entity, label) => {
    const { service, repo } = build({ ...customer }, { [entity]: 3 });

    const err: any = await service.remove(1).catch((e) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect(err.message).toBe(
      `Khách hàng KH-TEST-01 đã phát sinh ${label} nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.`,
    );
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('chặn xoá (409) và nêu mã khoản khi khách đã có công nợ đầu kỳ', async () => {
    const { service, repo, openingRepo } = build(customer);
    openingRepo.findOne.mockResolvedValue({ id: 9, code: 'DK-TEST-0001' });

    const error = await service.remove(customer.id).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ConflictException);
    expect(error).toHaveProperty('message', expect.stringContaining('DK-TEST-0001'));
    expect(repo.delete).not.toHaveBeenCalled();
  });

  it('ngừng sử dụng khách hàng và ghi lý do', async () => {
    const { service, repo, logRepo, countRepos } = build({ ...customer });

    await service.setActive(1, false, actor, 'Khách ngừng giao dịch');

    expect(countRepos.PortalSession.delete).toHaveBeenCalledWith({ customer_id: 1 });
    expect(countRepos.PortalOtp.delete).toHaveBeenCalledWith({ customer_id: 1 });
    expect(repo.update).toHaveBeenCalledWith(1, { is_active: false });
    expect(logRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'DEACTIVATE',
        description: 'Ngừng sử dụng khách hàng KH-TEST-01. Lý do: Khách ngừng giao dịch',
      }),
    );
  });
});
