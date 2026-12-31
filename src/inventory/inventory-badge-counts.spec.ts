import { GUARDS_METADATA } from '@nestjs/common/constants';
import { PERMISSION_KEY, RBAC_KEY } from '../auth/permissions.decorator';
import { PermissionsGuard } from '../auth/permissions.guard';
import { InventoryAdjustmentRequestsService } from './inventory-adjustment-requests.service';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

describe('Inventory badge counts', () => {
  const receiptRepo = { find: jest.fn(), countBy: jest.fn() };
  const deliveryRepo = { find: jest.fn(), countBy: jest.fn() };
  const goodsIssueRepo = { find: jest.fn(), count: jest.fn() };
  const stockRepo = { find: jest.fn() };
  const repo = {
    find: jest.fn(), countBy: jest.fn(),
    manager: { getRepository: jest.fn(() => stockRepo) },
  };
  const inventory = Object.assign(Object.create(InventoryService.prototype), { receiptRepo, deliveryRepo, goodsIssueRepo });
  const adjustments = Object.assign(Object.create(InventoryAdjustmentRequestsService.prototype), { repo });
  const controller = new InventoryController(inventory, undefined, undefined, adjustments);

  beforeEach(() => jest.clearAllMocks());

  it.each(['getPendingGoodsReceipts', 'getPendingDeliveries', 'listAdjustmentRequests', 'getGoodsIssues'] as const)(
    '%s keeps the inventory view permission on the shared list/count handler',
    method => {
      expect(Reflect.getMetadata(GUARDS_METADATA, InventoryController)).toContain(PermissionsGuard);
      expect(Reflect.getMetadata(RBAC_KEY, controller[method])).toEqual({
        tier: 'PERM', any: [{ module: 'INVENTORY', action: 'view' }],
      });
      if (method === 'listAdjustmentRequests') {
        expect(Reflect.getMetadata(PERMISSION_KEY, controller[method])).toEqual({
          moduleCode: 'INVENTORY', action: 'can_view',
        });
      }
    },
  );

  it.each([
    { method: 'getPendingGoodsReceipts', repository: receiptRepo, status: 'DRAFT' },
    { method: 'getPendingDeliveries', repository: deliveryRepo, status: 'PENDING_EXPORT' },
  ] as const)('$method counts only matching documents and loads items only for the list', async ({
    method, repository, status,
  }) => {
    const rows = [{ id: 1, status, items: [{}, {}] }];
    repository.countBy.mockResolvedValue(1);
    repository.find.mockResolvedValue(rows);
    await expect(controller[method]('1')).resolves.toEqual({ count: 1 });
    expect(repository.countBy).toHaveBeenCalledWith({ status });
    expect(repository.find).not.toHaveBeenCalled();

    await expect(controller[method]()).resolves.toEqual(rows);
    expect(repository.find).toHaveBeenCalledWith({
      where: { status }, relations: expect.arrayContaining(['items']), order: { created_at: 'DESC' },
    });
    expect(repository.countBy).toHaveBeenCalledTimes(1);
  });

  it.each([500, 501])('signals truncation only above 500 rows (%i)', async (count) => {
    const rows = Array.from({ length: count }, (_, id) => ({ id }));
    const res = { setHeader: jest.fn() } as any;
    repo.find.mockResolvedValue(rows);
    const result = await controller.listAdjustmentRequests(undefined, undefined, res);
    expect(repo.find).toHaveBeenCalledWith(expect.objectContaining({ take: 501 }));
    expect(result).toHaveLength(500);
    expect(Array.isArray(result) && result[499].id).toBe(499);
    if (count > 500) expect(res.setHeader).toHaveBeenCalledWith('X-Truncated', '1');
    else expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('counts all pending adjustments before the list limit without looking up stock', async () => {
    repo.countBy.mockResolvedValue(601);
    await expect(controller.listAdjustmentRequests('PENDING', '1')).resolves.toEqual({ count: 601 });
    expect(repo.countBy).toHaveBeenCalledWith({ status: 'PENDING' });
    expect(repo.find).not.toHaveBeenCalled();
    expect(repo.manager.getRepository).not.toHaveBeenCalled();

    const row = { status: 'PENDING', warehouse_code: 'DEMO', item_type: 'PRODUCT', item_id: 1, stock_at_request: 3 };
    repo.find.mockResolvedValue([row]);
    stockRepo.find.mockResolvedValue([{ ...row, quantity: 4 }]);
    await expect(controller.listAdjustmentRequests('PENDING')).resolves.toEqual([
      { ...row, current_stock: 4, stock_changed_since_request: true },
    ]);
    expect(repo.find).toHaveBeenCalledWith({ where: { status: 'PENDING' }, order: { id: 'DESC' }, take: 501 });
  });

  it('keeps the unfiltered adjustment list and the optional service fallback', async () => {
    repo.find.mockResolvedValue([]);
    await expect(controller.listAdjustmentRequests()).resolves.toEqual([]);
    expect(repo.find).toHaveBeenCalledWith({ where: {}, order: { id: 'DESC' }, take: 501 });
    const withoutAdjustments = new InventoryController(inventory);
    await expect(withoutAdjustments.listAdjustmentRequests()).resolves.toEqual([]);
    await expect(withoutAdjustments.listAdjustmentRequests('PENDING', '1')).resolves.toEqual({ count: 0 });
  });

  it('counts DRAFT goods issues with matching filters when count_only=1 and leaves list branch intact', async () => {
    goodsIssueRepo.count.mockResolvedValueOnce(7).mockResolvedValueOnce(2);
    await expect(controller.getGoodsIssues(undefined, undefined, undefined, '1')).resolves.toEqual({ count: 7 });
    expect(goodsIssueRepo.count).toHaveBeenNthCalledWith(1, { where: { status: 'DRAFT' } });
    expect(goodsIssueRepo.find).not.toHaveBeenCalled();

    await expect(controller.getGoodsIssues('12', '34', '1', '1')).resolves.toEqual({ count: 2 });
    expect(goodsIssueRepo.count).toHaveBeenNthCalledWith(2, {
      where: { po_id: 12, supplier_id: 34, status: 'DRAFT' },
    });
    expect(goodsIssueRepo.find).not.toHaveBeenCalled();

    const rows = [{ id: 1, status: 'DRAFT' }];
    goodsIssueRepo.find.mockResolvedValueOnce(rows);
    await expect(controller.getGoodsIssues('12', '34')).resolves.toBe(rows);
    expect(goodsIssueRepo.find).toHaveBeenCalledWith({
      where: { po_id: 12, supplier_id: 34 },
      relations: expect.any(Array),
      order: { created_at: 'DESC' },
    });
  });
});
