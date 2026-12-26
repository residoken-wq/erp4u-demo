jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { BadRequestException, NotFoundException } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder } from '../sales-order.entity';

function cloneFollowUp(value: any) {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return { ...value };
  }
  return value;
}

function createServiceWithOrderStore(initialOrder: Partial<SalesOrder> | null, withTransaction = true) {
  let dbOrder: Partial<SalesOrder> | null = initialOrder ? { ...initialOrder } : null;

  const createRepoMock = () => ({
    findOne: jest.fn(async (opts: any) => {
      if (!dbOrder || opts?.where?.id !== dbOrder.id) return null;
      return {
        ...dbOrder,
        bod_follow_up: cloneFollowUp(dbOrder.bod_follow_up),
      };
    }),
    save: jest.fn(async (entity: any) => {
      dbOrder = {
        ...entity,
        bod_follow_up: cloneFollowUp(entity.bod_follow_up),
      };
      return dbOrder;
    }),
  });

  const txRepo = createRepoMock();
  const outerRepo = createRepoMock();

  const manager: any = withTransaction
    ? {
        getRepository: jest.fn((entity: any) => (entity === SalesOrder || entity?.name === 'SalesOrder' ? txRepo : {})),
        transaction: jest.fn(async (cb: (mgr: any) => Promise<any>) => cb(manager)),
      }
    : undefined;

  const mockOrderRepo: any = {
    ...outerRepo,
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

  return { service, repo: txRepo, txRepo, outerRepo, manager, getStored: () => dbOrder };
}

describe('SalesService.updateBodFollowUp merge & concurrency safety', () => {
  it('gộp hai lần cập nhật khác trường trong giao dịch có khóa pessimistic_write mà không mất dữ liệu nhau', async () => {
    const { service, txRepo, outerRepo, manager, getStored } = createServiceWithOrderStore({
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
    expect(txRepo.findOne).toHaveBeenNthCalledWith(1, {
      where: { id: 42 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(txRepo.findOne).toHaveBeenNthCalledWith(2, {
      where: { id: 42 },
      lock: { mode: 'pessimistic_write' },
    });
    expect(txRepo.save).toHaveBeenCalledTimes(2);
    expect(outerRepo.save).not.toHaveBeenCalled();
    expect(outerRepo.findOne).not.toHaveBeenCalled();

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

  it('giải mã bod_follow_up dạng chuỗi JSON hợp lệ một lần và gộp giữ nguyên ghi chú cũ', async () => {
    const { service, txRepo, outerRepo, getStored } = createServiceWithOrderStore({
      id: 18,
      bod_follow_up: JSON.stringify({ design_note: 'Ghi chú thiết kế cũ' }) as any,
    });

    const updated = await service.updateBodFollowUp(18, { debt_note: 'Đã thu 50%' });

    expect(txRepo.save).toHaveBeenCalledTimes(1);
    expect(outerRepo.save).not.toHaveBeenCalled();
    expect(updated.bod_follow_up).toEqual({
      design_note: 'Ghi chú thiết kế cũ',
      debt_note: 'Đã thu 50%',
    });
    expect(getStored()?.bod_follow_up).toEqual(updated.bod_follow_up);
  });

  it.each([
    '{broken-json',
    '""',
    '"chuỗi mã hóa hai lần hoặc plain string"',
    '[1,2,3]',
    'null',
    '123',
  ])('ném BadRequestException 400 và không save khi bod_follow_up chuỗi không hợp lệ (%s)', async rawValue => {
    const { service, txRepo, outerRepo, getStored } = createServiceWithOrderStore({
      id: 19,
      bod_follow_up: rawValue as any,
    });

    await expect(service.updateBodFollowUp(19, { debt_note: 'Test' })).rejects.toThrow(
      new BadRequestException('Dữ liệu chăm sóc BOD cũ không đọc được, liên hệ quản trị'),
    );
    expect(txRepo.save).not.toHaveBeenCalled();
    expect(outerRepo.save).not.toHaveBeenCalled();
    expect(getStored()?.bod_follow_up).toBe(rawValue);
  });

  it('cho phép xóa trường bằng null/chuỗi rỗng và bỏ qua undefined mà không làm mất trường khác', async () => {
    const { service, outerRepo } = createServiceWithOrderStore({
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

    expect(outerRepo.save).not.toHaveBeenCalled();
    expect(updated.bod_follow_up).toEqual({
      next_action: '',
      due_date: null,
      debt_note: 'Còn 50%',
    });
  });

  it('xử lý an toàn khi bod_follow_up ban đầu null và fallback khi repo không hỗ trợ transaction', async () => {
    const { service, outerRepo } = createServiceWithOrderStore({ id: 9, bod_follow_up: null }, false);

    const updated = await service.updateBodFollowUp(9, { other_note: 'Ghi chú mới' });

    expect(outerRepo.findOne).toHaveBeenCalledWith({ where: { id: 9 } });
    expect(outerRepo.save).toHaveBeenCalledTimes(1);
    expect(updated.bod_follow_up).toEqual({ other_note: 'Ghi chú mới' });
  });

  it('ném NotFoundException khi không tìm thấy đơn hàng', async () => {
    const { service, txRepo, outerRepo } = createServiceWithOrderStore(null);

    await expect(service.updateBodFollowUp(999, { debt_note: 'Test' })).rejects.toThrow(NotFoundException);
    expect(txRepo.save).not.toHaveBeenCalled();
    expect(outerRepo.save).not.toHaveBeenCalled();
  });
});
