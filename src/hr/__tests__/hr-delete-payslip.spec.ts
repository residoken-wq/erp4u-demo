import { ConflictException } from '@nestjs/common';
import { HrService } from '../hr.service';

describe('HrService deletePayslip (TEST-COV10)', () => {
  let service: HrService;
  let mockPayslipRepo: any;

  const makeRepo = () => ({
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (data) => ({ id: data.id || 1, ...data })),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
    delete: jest.fn().mockResolvedValue({ affected: 1 }),
  });

  beforeEach(() => {
    mockPayslipRepo = makeRepo();
    mockPayslipRepo.manager = {
      transaction: (callback: any) => callback({ getRepository: () => mockPayslipRepo }),
    };

    service = new HrService(
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      mockPayslipRepo,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      makeRepo() as any,
      { get: jest.fn() } as any,
      undefined,
      { sendMail: jest.fn().mockResolvedValue(true) } as any,
    );
  });

  it('chặn xóa phiếu lương đã thanh toán (is_paid = true)', async () => {
    mockPayslipRepo.findOne.mockResolvedValue({
      id: 10,
      employee_id: 1,
      is_paid: true,
    });

    await expect(service.deletePayslip(10)).rejects.toThrow(ConflictException);
    expect(mockPayslipRepo.findOne).toHaveBeenCalledWith({ where: { id: 10 }, lock: { mode: 'pessimistic_write' } });
    expect(mockPayslipRepo.delete).not.toHaveBeenCalled();
  });

  it('cho phép xóa phiếu lương chưa thanh toán (is_paid = false)', async () => {
    mockPayslipRepo.findOne.mockResolvedValue({
      id: 11,
      employee_id: 2,
      is_paid: false,
    });

    const res = await service.deletePayslip(11);

    expect(mockPayslipRepo.delete).toHaveBeenCalledWith(11);
    expect(res).toEqual({ affected: 1 });
  });

  it('hiện tại vẫn gọi delete theo ID khi phiếu lương không tồn tại (affected: 0)', async () => {
    mockPayslipRepo.findOne.mockResolvedValue(null);
    mockPayslipRepo.delete.mockResolvedValue({ affected: 0 });

    const res = await service.deletePayslip(999);

    expect(mockPayslipRepo.delete).toHaveBeenCalledWith(999);
    expect(res).toEqual({ affected: 0 });
  });

  it.skip('BUG: phải xóa có điều kiện is_paid = false trong transaction để tránh race condition với cập nhật đã thanh toán', () => {});

  it.skip('BUG: phải ném NotFoundException khi phiếu lương không tồn tại và ghi audit log gắn actor khi xóa', () => {});
});
