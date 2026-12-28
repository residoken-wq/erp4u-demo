import { PERMISSION_KEY, RBAC_KEY } from '../auth/permissions.decorator';
import { SalesReturnService } from '../sales/sales-return.service';
import { InventoryController } from './inventory.controller';
import { PurchaseReturnsController } from './purchase-returns.controller';
import { PurchaseReturnsService } from './purchase-returns.service';

describe('inventory return counts', () => {
  it('keeps the list permissions for both response shapes', () => {
    const purchase = PurchaseReturnsController.prototype.listAll;
    const sales = InventoryController.prototype.listSalesReturns;
    const modules = ['INVENTORY', 'PURCHASE', 'PRODUCTION', 'FINANCE'];
    expect(Reflect.getMetadata(RBAC_KEY, purchase)).toEqual({
      tier: 'PERM', any: modules.map(module => ({ module, action: 'view' })),
    });
    expect(Reflect.getMetadata(PERMISSION_KEY, purchase)).toEqual({
      any: modules.map(moduleCode => ({ moduleCode, action: 'can_view' })),
    });
    expect(Reflect.getMetadata(RBAC_KEY, sales)).toEqual({
      tier: 'PERM', any: [{ module: 'INVENTORY', action: 'view' }],
    });
    expect(Reflect.getMetadata(PERMISSION_KEY, sales)).toEqual({ moduleCode: 'INVENTORY', action: 'can_view' });
  });

  it('counts only pending outsourcing returns for production', async () => {
    const outsourcing = 'OUTSOURCING_MATERIAL_RETURN';
    const rows = [
      { status: 'PENDING_STOCK', return_type: outsourcing },
      { status: 'PENDING_STOCK', return_type: 'OTHER' },
      { status: 'DRAFT', return_type: outsourcing },
    ];
    const select = ({ where }) => rows.filter(row =>
      Object.entries(where).every(([key, value]) => row[key] === value));
    const repo = { find: jest.fn(select), count: jest.fn(options => select(options).length) };
    const service = Object.assign(Object.create(PurchaseReturnsService.prototype), { returnRepo: repo });
    const controller = new PurchaseReturnsController(service);
    const req = { matchedModulePermissions: [{ moduleCode: 'PRODUCTION' }] };
    const list = await controller.listAll(req, undefined, 'PENDING_STOCK');
    if (!Array.isArray(list)) throw new Error('Expected the default list response');
    expect(list).toEqual([rows[0]]);
    const count = (type?: string) => controller.listAll(req, type, 'PENDING_STOCK', undefined, undefined, undefined, undefined, '1');
    expect(await count()).toEqual({ count: list.length });
    expect(await count('OTHER')).toEqual({ count: 0 });
    expect(repo.find).toHaveBeenCalledTimes(1);
    expect(repo.count).toHaveBeenCalledTimes(1);
  });

  it('applies the same sales owner and status before counting without items', async () => {
    const rows = [
      { status: 'APPROVED', ownerId: 1 },
      { status: 'APPROVED', ownerId: 2 },
      { status: 'DRAFT', ownerId: 1 },
    ];
    const joinItems = jest.fn().mockReturnThis();
    const createQueryBuilder = () => {
      let selected = rows;
      return {
        leftJoinAndSelect: joinItems, orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(), innerJoin: jest.fn().mockReturnThis(),
        andWhere(sql: string, params: any) {
          if (sql === 'sr.status = :status') selected = selected.filter(r => r.status === params.status);
          if (sql === 'owner.user_id = :ownerId') selected = selected.filter(r => r.ownerId === params.ownerId);
          return this;
        },
        getMany: () => selected, getCount: () => selected.length,
      };
    };
    const predicate = jest.fn(actor => ({ sql: 'owner.user_id = :ownerId', parameters: { ownerId: actor.id } }));
    const salesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
      returnRepo: { createQueryBuilder }, ownerScope: { predicate }, enrichReturnsWithAccountingData: rows => rows,
    });
    const controller = Object.assign(Object.create(InventoryController.prototype), { salesReturnService });
    const req = { user: { id: 1 } };
    const list = await controller.listSalesReturns('APPROVED', undefined, req);
    expect(list).toEqual([rows[0]]);
    expect(await controller.listSalesReturns('APPROVED', undefined, req, '1')).toEqual({ count: list.length });
    expect(predicate).toHaveBeenCalledTimes(2);
    expect(joinItems).toHaveBeenCalledTimes(1);
  });
});
