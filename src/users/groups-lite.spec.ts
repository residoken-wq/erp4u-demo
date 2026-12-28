import { RBAC_KEY } from '../auth/permissions.decorator';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

it('keeps USERS:view and selects only id and name for lite groups', async () => {
  expect(Reflect.getMetadata(RBAC_KEY, UsersController.prototype.getGroups)).toEqual({
    tier: 'PERM', any: [{ module: 'USERS', action: 'view' }],
  });
  const group = { id: 1, name: 'Demo', permissions: [{ can_view: true }] };
  const find = jest.fn(({ select, relations }) => {
    if (relations) return [group];
    return [Object.fromEntries(select.map(field => [field, group[field]]))];
  });
  const service = Object.assign(Object.create(UsersService.prototype), { groupRepo: { find } });
  const hasAny = jest.fn().mockResolvedValue(true);
  const controller = new UsersController(service, { hasAny } as any);
  const req = { user: { groupId: 1 } };
  expect(await controller.getGroups(req)).toEqual([group]);
  expect(await controller.getGroups(req, '1')).toEqual([{ id: 1, name: 'Demo' }]);
  expect(find).toHaveBeenLastCalledWith({ select: ['id', 'name'], order: { id: 'ASC' }, loadEagerRelations: false });
  hasAny.mockResolvedValue(false);
  await expect(controller.getGroups(req, '1')).rejects.toMatchObject({ status: 403 });
  expect(find).toHaveBeenCalledTimes(2);
});
