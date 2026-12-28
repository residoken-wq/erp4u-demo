import { In, Not } from 'typeorm';
import { EXPORTED_DELIVERY_STATUSES } from '../sales/delivery-status';
import { InventoryController } from './inventory.controller';
import { InventoryService } from './inventory.service';

describe('Inventory issue list limits', () => {
  function setup() {
    const deliveryRepo = { find: jest.fn() };
    const goodsIssueRepo = { find: jest.fn(), count: jest.fn() };
    const service = Object.assign(Object.create(InventoryService.prototype), { deliveryRepo, goodsIssueRepo });
    return { api: new InventoryController(service), deliveryRepo, goodsIssueRepo };
  }

  const rows = (size: number) => Array.from({ length: size }, (_, i) => ({ id: size - i }));
  const filters = { po_id: 7, supplier_id: 8 };
  const exported = { status: In(EXPORTED_DELIVERY_STATUSES) };

  it('keeps unbounded arrays, scope and creation order without limit_mode', async () => {
    const { api, deliveryRepo, goodsIssueRepo } = setup();
    const records = rows(501);
    deliveryRepo.find.mockResolvedValue(records);
    goodsIssueRepo.find.mockResolvedValue(records);
    expect(await api.getCompletedDeliveries()).toBe(records);
    expect(await api.getGoodsIssues('7', '8')).toBe(records);
    expect(deliveryRepo.find.mock.calls[0][0]).toEqual({
      where: exported, relations: expect.any(Array), order: { created_at: 'DESC' },
    });
    expect(goodsIssueRepo.find.mock.calls[0][0]).toEqual({
      where: filters, relations: expect.any(Array), order: { created_at: 'DESC' },
    });
    expect(goodsIssueRepo.count).not.toHaveBeenCalled();
  });

  it.each([500, 501])('limits %i exported deliveries with stable ordering', async size => {
    const { api, deliveryRepo } = setup();
    const records = rows(size);
    deliveryRepo.find.mockResolvedValue(records);
    expect(await api.getCompletedDeliveries('1')).toEqual({
      items: records.slice(0, 500), limit: 500, truncated: size > 500,
    });
    expect(deliveryRepo.find).toHaveBeenCalledWith(expect.objectContaining({
      where: exported, take: 501, order: { delivery_date: 'DESC', id: 'DESC' },
    }));
  });

  it.each([499, 500])('keeps an old draft ahead of %i other filtered issues', async size => {
    const { api, goodsIssueRepo } = setup();
    const draft = { id: 0, status: 'DRAFT' };
    const others = rows(size);
    goodsIssueRepo.find.mockResolvedValueOnce([draft]).mockResolvedValueOnce(others);
    goodsIssueRepo.count.mockResolvedValue(1);
    expect(await api.getGoodsIssues('7', '8', '1')).toEqual({
      items: [draft, ...others.slice(0, 499)], draft_count: 1, truncated: size === 500, limit: 500,
    });
    const where = { ...filters, status: 'DRAFT' };
    const order = { updated_at: 'DESC', id: 'DESC' };
    expect(goodsIssueRepo.count).toHaveBeenCalledWith({ where });
    expect(goodsIssueRepo.find).toHaveBeenNthCalledWith(1, expect.objectContaining({ where, order, take: 501 }));
    expect(goodsIssueRepo.find).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: { ...filters, status: Not('DRAFT') }, order, take: 501,
    }));
  });

  it('counts all filtered drafts even when the first 501 are drafts', async () => {
    const { api, goodsIssueRepo } = setup();
    const drafts = rows(501);
    goodsIssueRepo.find.mockResolvedValue(drafts);
    goodsIssueRepo.count.mockResolvedValue(640);
    expect(await api.getGoodsIssues('7', '8', '1')).toEqual({
      items: drafts.slice(0, 500), draft_count: 640, truncated: true, limit: 500,
    });
    expect(goodsIssueRepo.find).toHaveBeenCalledTimes(1);
    expect(goodsIssueRepo.count).toHaveBeenCalledWith({ where: { ...filters, status: 'DRAFT' } });
  });

  it('keeps one row when a draft is confirmed between the two reads', async () => {
    const { api, goodsIssueRepo } = setup();
    const draft = { id: 5, status: 'DRAFT' };
    const confirmed = { id: 5, status: 'CONFIRMED' };
    const other = { id: 9, status: 'CONFIRMED' };
    goodsIssueRepo.find.mockResolvedValueOnce([draft]).mockResolvedValueOnce([confirmed, other]);
    goodsIssueRepo.count.mockResolvedValue(1);
    const res: any = await api.getGoodsIssues('7', '8', '1');
    expect(res.items.map((r: any) => r.id)).toEqual([5, 9]);
    expect(res.truncated).toBe(false);
  });

  it('still detects truncation at 501 distinct ids when a draft reappears as confirmed', async () => {
    const { api, goodsIssueRepo } = setup();
    const draft = { id: 0, status: 'DRAFT' };
    const others = [{ id: 0, status: 'CONFIRMED' }, ...rows(500)];
    goodsIssueRepo.find.mockResolvedValueOnce([draft]).mockResolvedValueOnce(others);
    goodsIssueRepo.count.mockResolvedValue(1);
    const res: any = await api.getGoodsIssues('7', '8', '1');
    expect(res.items).toHaveLength(500);
    expect(res.truncated).toBe(true);
    expect(goodsIssueRepo.find).toHaveBeenNthCalledWith(2, expect.objectContaining({ take: 501 }));
  });
});
