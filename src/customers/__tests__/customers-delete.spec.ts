jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { NotFoundException } from '@nestjs/common';
import { CustomersService } from '../customers.service';

describe('CustomersService remove (TEST-COV10)', () => {
  let service: CustomersService;
  let mockCustomerRepo: any;

  beforeEach(() => {
    mockCustomerRepo = {
      findOne: jest.fn(),
      remove: jest.fn(async (entity) => entity),
    };

    service = new CustomersService(
      mockCustomerRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('ném NotFoundException khi khách hàng không tồn tại', async () => {
    mockCustomerRepo.findOne.mockResolvedValue(null);

    await expect(service.remove(999)).rejects.toThrow(NotFoundException);
    expect(mockCustomerRepo.remove).not.toHaveBeenCalled();
  });

  it('cho phép xóa khách hàng khi chưa có đơn hàng hay ràng buộc chặn', async () => {
    const customer = {
      id: 1,
      code: 'KH-TEST-01',
      name: 'Khách hàng Test 01',
      email: 'khach-test-01@example.com',
      phone: '0900000001',
      debt: 0,
    };
    mockCustomerRepo.findOne.mockResolvedValue(customer);

    const res = await service.remove(1);

    expect(mockCustomerRepo.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      relations: ['parent', 'children', 'contacts'],
    });
    expect(mockCustomerRepo.remove).toHaveBeenCalledWith(customer);
    expect(res).toEqual(customer);
  });

  it('hiện tại vẫn gọi remove dù khách hàng có công nợ (không kiểm công nợ ở service)', async () => {
    const customerWithDebt = {
      id: 2,
      code: 'KH-TEST-02',
      name: 'Khách hàng Test 02',
      email: 'khach-test-02@example.com',
      phone: '0900000002',
      debt: 500000,
    };
    mockCustomerRepo.findOne.mockResolvedValue(customerWithDebt);

    const res = await service.remove(2);

    expect(mockCustomerRepo.remove).toHaveBeenCalledWith(customerWithDebt);
    expect(res).toEqual(customerWithDebt);
  });

  it.skip('BUG: phải chặn xóa khách hàng khi còn công nợ hoặc credit dư và hướng dẫn ngừng sử dụng', () => {});

  it.skip('BUG: phải thực hiện kiểm tra phụ thuộc, xóa khách hàng và ghi audit log gắn actor trong cùng transaction', () => {});
});
