jest.mock('sanitize-html', () => jest.fn((s: string) => s));

import { InventorySamplesService } from '../inventory-samples.service';
import { SampleTransactionStatus, SampleTransactionType } from '../sample-transaction.entity';

describe('TEST-COV11: InventorySamplesService.confirmTransaction (hành vi hiện tại)', () => {
  function setup(initialTx: any) {
    let txRecord = { ...initialTx };

    const txRepo = {
      findOne: jest.fn(async ({ where }: any) => {
        if (Number(where?.id) !== Number(txRecord.id)) return null;
        return { ...txRecord, items: txRecord.items.map((it: any) => ({ ...it })) };
      }),
      save: jest.fn(async (nextTx: any) => {
        txRecord = { ...txRecord, ...nextTx };
        return txRecord;
      }),
    };

    const itemRepo = {};
    const stockRepo = {};
    const inventoryService = {
      adjustStock: jest.fn(async () => ({ id: 1 })),
    };

    const service = new InventorySamplesService(
      txRepo as any,
      itemRepo as any,
      stockRepo as any,
      inventoryService as any,
    );

    return {
      service,
      txRepo,
      inventoryService,
      getTx: () => txRecord,
    };
  }

  it('xác nhận phiếu xuất mẫu gọi adjustStock ở KHO_MAU mà không bọc transaction hay kiểm tồn KHO_MAU', async () => {
    const { service, inventoryService, getTx } = setup({
      id: 1,
      code: 'XHM-TEST-01',
      type: SampleTransactionType.EXPORT,
      status: SampleTransactionStatus.DRAFT,
      note: 'Xuất mẫu Khách hàng Test 01',
      items: [{ id: 11, product_id: 101, quantity: 5 }],
    });

    const res = await service.confirmTransaction(1);

    expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
    expect(inventoryService.adjustStock).toHaveBeenCalledWith(
      SampleTransactionType.EXPORT,
      'PRODUCT',
      101,
      5,
      'XHM-TEST-01',
      'Xuất mẫu Khách hàng Test 01',
      'KHO_MAU',
      'System',
      undefined,
    );
    expect(res.transaction.status).toBe(SampleTransactionStatus.COMPLETED);
    expect(getTx().status).toBe(SampleTransactionStatus.COMPLETED);
  });

  it('hai lần gọi confirmTransaction đồng thời cùng đọc thấy DRAFT thì cả hai đều gọi adjustStock (trừ/cộng tồn 2 lần)', async () => {
    const { service, txRepo, inventoryService } = setup({
      id: 2,
      code: 'XHM-TEST-02',
      type: SampleTransactionType.EXPORT,
      status: SampleTransactionStatus.DRAFT,
      note: 'Test double confirm',
      items: [{ id: 21, product_id: 102, quantity: 3 }],
    });

    // Mô phỏng 2 request cùng đọc trạng thái DRAFT trước khi bên nào kịp save COMPLETED
    let releaseReads!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseReads = resolve;
    });
    let readCount = 0;
    txRepo.findOne.mockImplementation(async () => {
      readCount += 1;
      if (readCount === 2) {
        releaseReads();
      } else {
        await barrier;
      }
      return {
        id: 2,
        code: 'XHM-TEST-02',
        type: SampleTransactionType.EXPORT,
        status: SampleTransactionStatus.DRAFT,
        note: 'Test double confirm',
        items: [{ id: 21, product_id: 102, quantity: 3 }],
      };
    });

    await Promise.all([service.confirmTransaction(2), service.confirmTransaction(2)]);

    expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
    expect(txRepo.save).toHaveBeenCalledTimes(2);
  });

  it('khi lỗi xảy ra ở dòng thứ 2 trong lúc lặp, dòng 1 đã gọi adjustStock riêng lẻ và phiếu vẫn ở trạng thái DRAFT', async () => {
    const { service, inventoryService, txRepo, getTx } = setup({
      id: 3,
      code: 'XHM-TEST-03',
      type: SampleTransactionType.EXPORT,
      status: SampleTransactionStatus.DRAFT,
      note: 'Lỗi giữa phiếu',
      items: [
        { id: 31, product_id: 103, quantity: 2 },
        { id: 32, product_id: 104, quantity: 4 },
      ],
    });

    inventoryService.adjustStock
      .mockResolvedValueOnce({ id: 1 })
      .mockRejectedValueOnce(new Error('DB timeout dòng 2'));

    await expect(service.confirmTransaction(3)).rejects.toThrow('DB timeout dòng 2');

    expect(inventoryService.adjustStock).toHaveBeenCalledTimes(2);
    expect(txRepo.save).not.toHaveBeenCalled();
    expect(getTx().status).toBe(SampleTransactionStatus.DRAFT);
  });

  it.skip('BUG: confirmTransaction phải khóa đầu phiếu và chạy toàn bộ các dòng + cập nhật trạng thái trong 1 transaction để tránh xác nhận 2 lần hoặc ghi dở dang', async () => {
    const { service, inventoryService } = setup({
      id: 2,
      code: 'XHM-TEST-02',
      type: SampleTransactionType.EXPORT,
      status: SampleTransactionStatus.DRAFT,
      items: [{ id: 21, product_id: 102, quantity: 3 }],
    });

    await Promise.all([service.confirmTransaction(2), service.confirmTransaction(2)]);
    expect(inventoryService.adjustStock).toHaveBeenCalledTimes(1);
  });

  it.skip('BUG: confirmTransaction nhánh EXPORT phải chặn khi tồn kho KHO_MAU không đủ thay vì để âm', async () => {
    const { service } = setup({
      id: 4,
      code: 'XHM-TEST-04',
      type: SampleTransactionType.EXPORT,
      status: SampleTransactionStatus.DRAFT,
      items: [{ id: 41, product_id: 105, quantity: 10 }],
    });

    await expect(service.confirmTransaction(4)).rejects.toThrow(/Không đủ tồn kho/);
  });
});
