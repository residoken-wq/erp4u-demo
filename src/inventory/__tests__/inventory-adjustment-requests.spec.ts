import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { InventoryAdjustmentRequestsService } from '../inventory-adjustment-requests.service';

function createHarness(flag: string | null) {
  const rows: any[] = [];
  let nextId = 1;
  const repo: any = {
    create: jest.fn((d: any) => ({ ...d })),
    save: jest.fn(async (e: any) => {
      if (!e.id) {
        e.id = nextId++;
        rows.push(e);
        return e;
      }
      const i = rows.findIndex((r) => r.id === e.id);
      rows[i] = { ...rows[i], ...e };
      return rows[i];
    }),
    find: jest.fn(async ({ where }: any) => rows.filter((r) => !where?.status || r.status === where.status)),
    findOne: jest.fn(async ({ where }: any) => rows.find((r) => r.id === where.id) ?? null),
  };
  const manager: any = { getRepository: () => repo };
  repo.manager = { transaction: jest.fn(async (cb: any) => cb(manager)) };
  const inventoryService: any = { adjustStock: jest.fn().mockResolvedValue({ ok: true }) };
  const systemService: any = { getValue: jest.fn().mockResolvedValue(flag) };
  const service = new InventoryAdjustmentRequestsService(repo, inventoryService, systemService);
  return { service, rows, inventoryService, manager };
}

const input = { type: 'EXPORT' as const, itemType: 'MATERIAL' as const, itemId: 5, quantity: 3, warehouse: 'KHO_NPL', note: 'Kiểm đếm', ref: 'REF-TEST' };

describe('InventoryAdjustmentRequestsService (duyệt điều chỉnh tồn)', () => {
  it('mặc định TẮT: ghi tồn ngay như cũ, không tạo phiếu', async () => {
    const { service, rows, inventoryService } = createHarness(null);
    await service.adjust(input, { id: 1, name: 'Kho Test 01' });
    expect(rows).toHaveLength(0);
    expect(inventoryService.adjustStock).toHaveBeenCalledWith('EXPORT', 'MATERIAL', 5, 3, 'REF-TEST', 'Kiểm đếm', 'KHO_NPL', 'Kho Test 01');
  });

  it('BẬT: bắt buộc lý do, tạo phiếu PENDING và chưa ghi tồn', async () => {
    const { service, rows, inventoryService } = createHarness('true');
    await expect(service.adjust(input, { id: 1, name: 'Kho Test 01' })).rejects.toBeInstanceOf(BadRequestException);
    const res: any = await service.adjust({ ...input, reason: 'Hàng hỏng do ẩm' }, { id: 1, name: 'Kho Test 01' });
    expect(res.pending_approval).toBe(true);
    expect(rows[0]).toMatchObject({ status: 'PENDING', reason: 'Hàng hỏng do ẩm', requested_by_user_id: 1, quantity: 3 });
    expect(inventoryService.adjustStock).not.toHaveBeenCalled();
  });

  it('duyệt: người khác duyệt thì ghi tồn trong transaction, mã phiếu làm tham chiếu; không duyệt lại được', async () => {
    const { service, rows, inventoryService, manager } = createHarness('true');
    await service.adjust({ ...input, reason: 'Hàng hỏng do ẩm' }, { id: 1, name: 'Kho Test 01' });

    await expect(service.approve(rows[0].id, { id: 1, name: 'Kho Test 01' })).rejects.toBeInstanceOf(ForbiddenException);

    const approved = await service.approve(rows[0].id, { id: 2, name: 'Quản lý kho Test 01' }, 'OK');
    expect(approved.status).toBe('APPROVED');
    expect(approved.decided_by).toBe('Quản lý kho Test 01');
    expect(inventoryService.adjustStock).toHaveBeenCalledWith(
      'EXPORT', 'MATERIAL', 5, 3, rows[0].code, 'Kiểm đếm | Lý do: Hàng hỏng do ẩm', 'KHO_NPL', 'Quản lý kho Test 01', manager,
    );
    await expect(service.approve(rows[0].id, { id: 3, name: 'Khác' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('từ chối: bắt buộc lý do, không ghi tồn', async () => {
    const { service, rows, inventoryService } = createHarness('1');
    await service.adjust({ ...input, reason: 'Sai lệch kiểm đếm' }, { id: 1, name: 'Kho Test 01' });
    await expect(service.reject(rows[0].id, { id: 2, name: 'QL' }, '')).rejects.toBeInstanceOf(BadRequestException);
    const rejected = await service.reject(rows[0].id, { id: 2, name: 'QL' }, 'Cần kiểm lại');
    expect(rejected.status).toBe('REJECTED');
    expect(rejected.decision_note).toBe('Cần kiểm lại');
    expect(inventoryService.adjustStock).not.toHaveBeenCalled();
  });
});
