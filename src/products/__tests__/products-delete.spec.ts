import { ProductsService } from '../products.service';

describe('ProductsService remove (TEST-COV10)', () => {
  let service: ProductsService;
  let mockProductRepo: any;

  beforeEach(() => {
    mockProductRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    service = new ProductsService(
      mockProductRepo,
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
  });

  it('xóa cứng sản phẩm theo id trực tiếp qua productRepo.delete', async () => {
    const res = await service.remove(15);

    expect(mockProductRepo.delete).toHaveBeenCalledWith(15);
    expect(res).toEqual({ affected: 1 });
  });

  it('hiện tại trả về { affected: 0 } khi sản phẩm không tồn tại mà không ném NotFoundException', async () => {
    mockProductRepo.delete.mockResolvedValue({ affected: 0 });

    const res = await service.remove(999);

    expect(mockProductRepo.delete).toHaveBeenCalledWith(999);
    expect(res).toEqual({ affected: 0 });
  });

  it('truyền lỗi FK từ repository nếu sản phẩm còn dòng đơn bán hoặc phân bổ xuất', async () => {
    mockProductRepo.delete.mockRejectedValue(new Error('RESTRICT sales_order_items'));

    await expect(service.remove(16)).rejects.toThrow('RESTRICT sales_order_items');
  });

  it.skip('BUG: phải chặn xóa sản phẩm còn tồn kho hoặc đã phát sinh chứng từ/lịch sử theo SKU và chuyển sang ngừng sử dụng', () => {});

  it.skip('BUG: phải kiểm tra tồn tại và ghi audit log gắn actor khi xóa sản phẩm', () => {});
});
