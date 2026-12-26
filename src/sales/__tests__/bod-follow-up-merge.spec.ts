jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder } from '../sales-order.entity';

function createServiceWithOrderStore(initialOrder: Partial<SalesOrder> | null, withTransaction = true) {
  let dbOrder: Partial<SalesOrder> | null = initialOrder ? { ...initialOrder } : null;

  const repo = {
    findOne: jest.fn(async (opts: any) => {
      if (!dbOrder || opts?.where?.id !== dbOrder.id) return null;
      return {
        ...dbOrder,
        bod_follow_up: dbOrder.bod_follow_up ? { ...dbOrder.bod_follow_up } : dbOrder.bod_follow_up,
      };
    }),
    save: jest.fn(async (entity: any) => {
      dbOrder = {
        ...entity,
        bod_follow_up: entity.bod_follow_up ? { ...entity.bod_follow_up } : entity.bod_follow_up,
      };
      return dbOrder;
    }),
  };

  const manager: any = withTransaction
    ? {
        getRepository: jest.fn((entity: any) => (entity === SalesOrder || entity?.name === 'SalesOrder' ? repo : {})),
        transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(manager)),
      }
    : undefined;

  const mockOrderRepo: any = {
    ...repo,
    manager,
  };

  const service = new SalesService(
    mockOrderRepo,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  );

  return { service, repo, manager, getStored: () => dbOrder };
}

describe('SalesService.updateBodFollowUp merge & concurrency safety', () => {
  it('gộp hai lần cập nhật khác trường trong giao dịch có khóa pessimistic_write mà không mất dữ liệu nhau', async () => {
    const { service, repo, manager, getStored } = createServiceWithOrderStore({
      id: 42,
      bod_follow_up: { design_note: 'Đã chốt mẫu' },
    });

    // User B (Sale) cập nhật cột Chăm sóc
    await service.updateBodFollowUp(42, {
      care_note: 'Đã gọi khách',
      next_action: 'Xác nhận lịch giao',
      due_date: '2026-12-30',
      blocker: 'Chờ duyệt vận chuyển',
    });

    // User A (Kế toán) chưa reload trang chỉ gửi patch cột Công nợ
    const result = await service.updateBodFollowUp(42, {
      debt_note: 'Đã nhắc thanh toán đợt 2',
    });

    expect(manager.transaction).toHaveBeenCalledTimes(2);
    expect(repo.findOne).toHaveBeenNthCalledWith(1, {
      where: { id: 42 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(repo.findOne).toHaveBeenNthCalledWith(2, {
      where: { id: 42 },
      lock: { mode: 'pessimistic_write' },
    });

    const expectedFollowUp = {
      design_note: 'Đã chốt mẫu',
      care_note: 'Đã gọi khách',
      next_action: 'Xác nhận lịch giao',
      due_date: '2026-12-30',
      blocker: 'Chờ duyệt vận chuyển',
      debt_note: 'Đã nhắc thanh toán đợt 2',
    };
    expect(result.bod_follow_up).toEqual(expectedFollowUp);
    expect(getStored()?.bod_follow_up).toEqual(expectedFollowUp);
  });

  it('cho phép xóa trường bằng null/chuỗi rỗng và bỏ qua undefined mà không làm mất trường khác', async () => {
    const { service } = createServiceWithOrderStore({
      id: 7,
      bod_follow_up: {
        next_action: 'Gọi lại',
        due_date: '2026-12-30',
        debt_note: 'Còn 50%',
      },
    });

    const updated = await service.updateBodFollowUp(7, {
      next_action: '',
      due_date: null,
      debt_note: undefined,
    });

    expect(updated.bod_follow_up).toEqual({
      next_action: '',
      due_date: null,
      debt_note: 'Còn 50%',
    });
  });

  it('xử lý an toàn khi bod_follow_up ban đầu null và fallback khi repo không hỗ trợ transaction', async () => {
    const { service, repo } = createServiceWithOrderStore({ id: 9, bod_follow_up: null }, false);

    const updated = await service.updateBodFollowUp(9, { other_note: 'Ghi chú mới' });

    expect(repo.findOne).toHaveBeenCalledWith({ where: { id: 9 } });
    expect(updated.bod_follow_up).toEqual({ other_note: 'Ghi chú mới' });
  });

  it('ném NotFoundException khi không tìm thấy đơn hàng', async () => {
    const { service, repo } = createServiceWithOrderStore(null);

    await expect(service.updateBodFollowUp(999, { debt_note: 'Test' })).rejects.toThrow(NotFoundException);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
