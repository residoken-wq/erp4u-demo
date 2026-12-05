import { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SystemService } from '../system/system.service';
import { ApiKeyGuard } from './api-key.guard';
import { API_KEY_SCOPES, ApiScopes } from './api-scopes.decorator';

class DemoController {
  @ApiScopes(API_KEY_SCOPES.ORDERS_READ, API_KEY_SCOPES.INVENTORY_READ)
  scoped() {}

  unscoped() {}
}

describe('ApiKeyGuard scopes', () => {
  const validateApiToken = jest.fn();
  const guard = new ApiKeyGuard({ validateApiToken } as unknown as SystemService, new Reflector());

  function makeContext(handler: keyof DemoController, permissions: string[]) {
    validateApiToken.mockResolvedValue({ id: 1, name: 'Demo integration', permissions });
    const request = { headers: { 'x-api-key': 'fake-demo-key' }, user: undefined };
    const context = {
      getHandler: () => DemoController.prototype[handler],
      getClass: () => DemoController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { context, request };
  }

  it.each([API_KEY_SCOPES.INVENTORY_READ, API_KEY_SCOPES.FULL_ACCESS])(
    'accepts a key with %s',
    async (scope) => {
      const { context, request } = makeContext('scoped', [scope]);
      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(request.user).toMatchObject({ is_bot: true, permissions: [scope] });
    },
  );

  it.each([[API_KEY_SCOPES.MRP_READ], []].map((permissions) => ({ permissions })))(
    'returns 403 for a key with $permissions',
    async ({ permissions }) => {
      const { context } = makeContext('scoped', permissions);
      await expect(guard.canActivate(context)).rejects.toMatchObject({ status: 403 });
    },
  );

  it('accepts a key without scopes on a route without scope metadata', async () => {
    const { context } = makeContext('unscoped', []);
    await expect(guard.canActivate(context)).resolves.toBe(true);
  });
});
