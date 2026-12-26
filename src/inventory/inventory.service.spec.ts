import { In, IsNull } from 'typeorm';
import { POStatus, POType } from '../purchasing/entities/purchase-order.entity';
import { GoodsIssueStatus, GoodsIssueType } from './entities/goods-issue.entity';
import { InventoryService } from './inventory.service';

describe('InventoryService.getAllStocks', () => {
  const stockRepo = { find: jest.fn(), manager: { query: jest.fn() } };
  const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
    stockRepo,
  });

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('restricts the database lookup and enriches the selected BTP product', async () => {
    const stock = { item_id: 7, item_type: 'PRODUCT', warehouse_code: 'KHO_BTP' };
    stockRepo.find.mockResolvedValue([stock]);
    stockRepo.manager.query.mockResolvedValue([
      { semi_finished_products: [{ product_id: 7, btp_name: 'BTP Demo' }] },
    ]);
    await expect(service.getAllStocks([7, 9], 'PRODUCT')).resolves.toEqual([
      { ...stock, btp_name: 'BTP Demo' },
    ]);
    expect(stockRepo.find).toHaveBeenCalledWith({ where: { item_id: In([7, 9]), item_type: 'PRODUCT' } });
  });

  it('looks up names once for three BTP stocks and preserves PO and item precedence', async () => {
    const stocks = [1, 2, 3].map(item_id => ({
      item_id,
      item_type: 'PRODUCT',
      warehouse_code: 'KHO_BTP',
    }));
    stockRepo.find.mockResolvedValue(stocks);
    stockRepo.manager.query.mockResolvedValue([
      { semi_finished_products: JSON.stringify([
        { product_id: '1', btp_name: 'BTP Demo 01' },
        { product_id: 1, btp_name: 'Duplicate item' },
        { product_id: 2, btp_name: '' },
        { product_id: 2, btp_name: 'Duplicate after empty name' },
      ]) },
      { semi_finished_products: '[invalid JSON' },
      { semi_finished_products: [
        { product_id: 1, btp_name: 'Older PO' },
        { product_id: 2, btp_name: 'BTP Demo 02' },
        { product_id: 3, btp_name: 'BTP Demo 03' },
      ] },
    ]);
    const expected = stocks.map((stock, index) => ({
      ...stock,
      btp_name: `BTP Demo 0${index + 1}`,
    }));

    await expect(service.getAllStocks()).resolves.toEqual(expected);
    expect(stockRepo.manager.query).toHaveBeenCalledTimes(1);
    expect(stockRepo.manager.query).toHaveBeenCalledWith(expect.stringMatching(/ORDER BY id DESC\s+LIMIT 10/));
  });

  it('skips the lookup when no stock is a BTP product', async () => {
    const stocks = [
      { item_id: 1, item_type: 'MATERIAL', warehouse_code: 'KHO_BTP' },
      { item_id: 2, item_type: 'PRODUCT', warehouse_code: 'KHO_TP' },
    ];
    stockRepo.find.mockResolvedValue(stocks);

    await expect(service.getAllStocks()).resolves.toBe(stocks);
    expect(stockRepo.find).toHaveBeenCalledWith();
    expect(stockRepo.manager.query).not.toHaveBeenCalled();
  });
});

describe('InventoryService.linkGoodsIssueToPo', () => {
  const issue = { id: 12, type: GoodsIssueType.OUTSOURCING, supplier_id: 7, pfo_id: 8, po_id: null };
  const po = { id: 34, type: POType.OUTSOURCING, supplier_id: 7, pfo_id: 8, status: POStatus.CONFIRMED };
  const goodsIssueRepo = { findOne: jest.fn(), save: jest.fn(), manager: { findOne: jest.fn() } };
  const poRepo = { findOne: jest.fn() };
  const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
    goodsIssueRepo,
    poRepo,
  });

  beforeEach(() => {
    jest.resetAllMocks();
    goodsIssueRepo.findOne.mockResolvedValue({ ...issue });
    goodsIssueRepo.save.mockImplementation(async (record) => record);
    goodsIssueRepo.manager.findOne.mockResolvedValue({ id: 8, status: 'IN_PRODUCTION' });
    poRepo.findOne.mockResolvedValue(po);
  });

  it('returns 404 when the goods issue is missing', async () => {
    goodsIssueRepo.findOne.mockResolvedValue(null);
    await expect(service.linkGoodsIssueToPo(12, 34)).rejects.toMatchObject({ status: 404 });
    expect(goodsIssueRepo.save).not.toHaveBeenCalled();
  });

  it('returns 404 when the requested purchase order is missing', async () => {
    poRepo.findOne.mockResolvedValue(null);
    await expect(service.linkGoodsIssueToPo(12, 34)).rejects.toMatchObject({ status: 404 });
    expect(poRepo.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 34 } }));
    expect(goodsIssueRepo.save).not.toHaveBeenCalled();
  });

  it('rejects a missing body ID before querying purchase orders', async () => {
    await expect(service.linkGoodsIssueToPo(12, undefined)).rejects.toMatchObject({ status: 404 });
    expect(poRepo.findOne).not.toHaveBeenCalled();
    expect(goodsIssueRepo.save).not.toHaveBeenCalled();
  });

  it.each([
    { status: POStatus.CANCELLED },
    { supplier_id: 9 },
    { pfo_id: 9 },
    { type: POType.MATERIAL },
    { type: POType.POOLED, child_pos: [{ ...po, pfo_id: 9 }] },
  ])('rejects an incompatible PO (%j)', async (overrides) => {
    poRepo.findOne.mockResolvedValue({ ...po, ...overrides });
    await expect(service.linkGoodsIssueToPo(12, 34)).rejects.toMatchObject({ status: 400 });
    expect(goodsIssueRepo.save).not.toHaveBeenCalled();
  });

  it('links the goods issue to a compatible PO', async () => {
    const linkedIssue = { ...issue, po_id: 34 };
    await expect(service.linkGoodsIssueToPo(12, 34)).resolves.toEqual(linkedIssue);
    expect(goodsIssueRepo.save).toHaveBeenCalledWith(linkedIssue);
  });

  it('links to a pooled PO whose outsourcing child item covers the PFO', async () => {
    poRepo.findOne.mockResolvedValue({
      ...po,
      type: POType.POOLED,
      pfo_id: null,
      child_pos: [{ ...po, id: 35, pfo_id: null, items: [{ pfo_id: 8 }] }],
    });
    await expect(service.linkGoodsIssueToPo(12, 34)).resolves.toMatchObject({ po_id: 34 });
  });
});

describe('InventoryService.getUnlinkedIssues', () => {
  const goodsIssueRepo = { find: jest.fn() };
  const service: InventoryService = Object.assign(Object.create(InventoryService.prototype), {
    goodsIssueRepo,
  });

  const expectedBaseWhere = {
    pfo_id: 8,
    po_id: IsNull(),
    type: GoodsIssueType.OUTSOURCING,
    status: In([GoodsIssueStatus.DRAFT, GoodsIssueStatus.CONFIRMED]),
  };

  beforeEach(() => {
    jest.resetAllMocks();
    goodsIssueRepo.find.mockResolvedValue([]);
  });

  it('queries all unlinked outsourcing issues for the PFO when supplierId is omitted', async () => {
    const rows = [{ id: 1, supplier_id: 7 }, { id: 2, supplier_id: 9 }, { id: 3, supplier_id: null }];
    goodsIssueRepo.find.mockResolvedValue(rows);

    await expect(service.getUnlinkedIssues(8)).resolves.toEqual(rows);
    expect(goodsIssueRepo.find).toHaveBeenCalledWith({
      where: expectedBaseWhere,
      relations: ['items', 'items.material', 'supplier'],
      order: { created_at: 'DESC' },
    });
  });

  it('filters by supplier_id = supplierId OR supplier_id IS NULL when supplierId is provided', async () => {
    const rows = [{ id: 1, supplier_id: 7, supplier: { id: 7, name: 'NCC Demo 01' } }, { id: 3, supplier_id: null }];
    goodsIssueRepo.find.mockResolvedValue(rows);

    await expect(service.getUnlinkedIssues(8, 7)).resolves.toEqual(rows);
    expect(goodsIssueRepo.find).toHaveBeenCalledWith({
      where: [
        { ...expectedBaseWhere, supplier_id: 7 },
        { ...expectedBaseWhere, supplier_id: IsNull() },
      ],
      relations: ['items', 'items.material', 'supplier'],
      order: { created_at: 'DESC' },
    });
  });

  it.each([0, -1, 1.5, NaN])('rejects invalid supplierId (%s) with 400', async (badSupplierId) => {
    await expect(service.getUnlinkedIssues(8, badSupplierId)).rejects.toMatchObject({ status: 400 });
    expect(goodsIssueRepo.find).not.toHaveBeenCalled();
  });
});
