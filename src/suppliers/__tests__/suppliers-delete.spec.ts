import { SuppliersService } from '../suppliers.service';

describe('SuppliersService remove (TEST-COV10)', () => {
  let service: SuppliersService;
  let mockSupplierRepo: any;

  beforeEach(() => {
    mockSupplierRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    service = new SuppliersService(
      mockSupplierRepo,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
    );
  });

  it('xóa cứng nhà cung cấp theo id và trả về { deleted: true }', async () => {
    const res = await service.remove(10);

    expect(mockSupplierRepo.delete).toHaveBeenCalledWith(10);
    expect(res).toEqual({ deleted: true });
  });

  it('hiện tại vẫn trả về { deleted: true } ngay cả khi nhà cung cấp không tồn tại', async () => {
    mockSupplierRepo.delete.mockResolvedValue({ affected: 0 });

    const res = await service.remove(999);

    expect(mockSupplierRepo.delete).toHaveBeenCalledWith(999);
    expect(res).toEqual({ deleted: true });
  });

  it('truyền lỗi FK từ repository nếu nhà cung cấp còn đơn mua hàng liên kết', async () => {
    mockSupplierRepo.delete.mockRejectedValue(new Error('FK purchase_orders'));

    await expect(service.remove(11)).rejects.toThrow('FK purchase_orders');
  });

  it.skip('BUG: phải chặn xóa nhà cung cấp khi còn công nợ, tồn gửi NCC hoặc lịch sử giao dịch thay vì xóa cứng', () => {});

  it.skip('BUG: phải kiểm tra tồn tại, trả lỗi nghiệp vụ rõ ràng và ghi audit log gắn actor khi xóa nhà cung cấp', () => {});
});
