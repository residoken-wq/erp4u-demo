import { MaterialsService } from '../materials.service';

describe('MaterialsService remove (TEST-COV10)', () => {
  let service: MaterialsService;
  let mockMaterialRepo: any;

  beforeEach(() => {
    mockMaterialRepo = {
      delete: jest.fn().mockResolvedValue({ affected: 1 }),
    };

    service = new MaterialsService(mockMaterialRepo);
  });

  it('xóa cứng vật tư theo id trực tiếp qua materialRepo.delete', async () => {
    const res = await service.remove(8);

    expect(mockMaterialRepo.delete).toHaveBeenCalledWith(8);
    expect(res).toEqual({ affected: 1 });
  });

  it('hiện tại trả về { affected: 0 } khi vật tư không tồn tại mà không ném NotFoundException', async () => {
    mockMaterialRepo.delete.mockResolvedValue({ affected: 0 });

    const res = await service.remove(999);

    expect(mockMaterialRepo.delete).toHaveBeenCalledWith(999);
    expect(res).toEqual({ affected: 0 });
  });

  it('truyền lỗi FK từ repository nếu vật tư đang được tham chiếu ở PO hoặc phiếu nhập/xuất', async () => {
    mockMaterialRepo.delete.mockRejectedValue(new Error('FK purchase_order_items'));

    await expect(service.remove(9)).rejects.toThrow('FK purchase_order_items');
  });

  it.skip('BUG: phải chặn xóa vật tư còn tồn kho hoặc đã phát sinh giao dịch/chứng từ và chuyển sang ngừng sử dụng', () => {});

  it.skip('BUG: phải kiểm tra tồn tại và ghi audit log gắn actor khi xóa vật tư', () => {});
});
