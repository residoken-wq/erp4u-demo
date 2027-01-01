import { MaterialsService } from '../materials.service';

describe('MaterialsService min_stock', () => {
  function build() {
    const repo: any = {
      save: jest.fn(async (d: any) => d),
      update: jest.fn(async () => undefined),
      findOne: jest.fn(async () => ({ id: 1 })),
    };
    return { repo, service: new MaterialsService(repo) };
  }

  it('tạo: chuỗi rỗng thành null, giữ 0', async () => {
    const { repo, service } = build();
    await service.create({ code: 'NPL-DEMO-1', name: 'Vải Demo', unit: 'm', min_stock: '' as any });
    expect(repo.save.mock.calls[0][0].min_stock).toBeNull();
    await service.create({ code: 'NPL-DEMO-2', name: 'Chỉ Demo', unit: 'cuộn', min_stock: 0 });
    expect(repo.save.mock.calls[1][0].min_stock).toBe(0);
  });

  it('cập nhật: ghi min_stock, giá trị sai bị từ chối trước khi ghi', async () => {
    const { repo, service } = build();
    await service.update(1, { min_stock: '4.5' as any });
    expect(repo.update).toHaveBeenCalledWith(1, { min_stock: 4.5 });
    await expect(service.update(1, { min_stock: -2 as any })).rejects.toMatchObject({ status: 400 });
    await expect(service.create({ min_stock: 'abc' as any })).rejects.toMatchObject({ status: 400 });
    expect(repo.update).toHaveBeenCalledTimes(1);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
