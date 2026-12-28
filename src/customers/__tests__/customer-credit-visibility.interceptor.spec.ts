import { ExecutionContext, StreamableFile } from '@nestjs/common';
import { PassThrough } from 'node:stream';
import { defer, firstValueFrom, of } from 'rxjs';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { Customer } from '../customer.entity';
import { CustomerCreditVisibilityInterceptor } from '../customer-credit-visibility.interceptor';
import { CustomersController } from '../customers.controller';

function customer() {
  return Object.assign(new Customer(), { credit_balance: 10, current_debt: 20, credit_limit: 30 });
}

describe('CustomerCreditVisibilityInterceptor', () => {
  const hasAny = jest.fn();
  const permissions = { hasAny } as unknown as PermissionCacheService;
  const interceptor = new CustomerCreditVisibilityInterceptor(permissions);
  const request = () => ({ method: 'GET', user: { groupId: 7 } });
  const context = (req: object, type = 'http') => ({
    getType: () => type,
    switchToHttp: () => ({ getRequest: () => req }),
  } as ExecutionContext);

  async function run(data: unknown, req: object = request(), type = 'http') {
    return firstValueFrom(await interceptor.intercept(context(req, type), { handle: () => of(data) }));
  }

  beforeEach(() => hasAny.mockReset().mockResolvedValue(false));

  it.each(['GET', 'POST', 'PUT', 'PATCH'])('filters nested items once per %s', async method => {
    const customers = [customer(), customer(), customer()];
    const data = { items: [
      { order: { customer: customers[0] } },
      { pfo: { order: { customer: customers[1] } } },
      { po: { pfo: { order: { customer: customers[2] } } } },
    ] };
    expect(await run(data, { method, user: { group_id: 7 } })).toBe(data);
    expect(hasAny).toHaveBeenCalledTimes(1);
    expect(hasAny).toHaveBeenCalledWith(7, [{ module: 'FINANCE', action: 'view' }]);
    for (const row of customers) {
      expect(row).not.toHaveProperty('credit_balance');
      expect(row).toMatchObject({ current_debt: 20, credit_limit: 30 });
    }
  });

  it('handles cyclic parent and child relations without a group', async () => {
    const parent = customer();
    const child = customer();
    parent.children = [child];
    child.parent = parent;
    await run([child, parent], { method: 'GET', user: {} });
    expect(hasAny).not.toHaveBeenCalled();
    expect(parent).not.toHaveProperty('credit_balance');
    expect(child).not.toHaveProperty('credit_balance');
  });

  it.each([false, true])('shares the finance decision with findOne (allowed=%s)', async allowed => {
    hasAny.mockResolvedValue(allowed);
    const req = request();
    const row = customer();
    row.children = [customer()];
    const controller = new CustomersController({ findOne: async () => row } as any, permissions);
    const result = await firstValueFrom(await interceptor.intercept(context(req), {
      handle: () => defer(() => controller.findOne(1, req)),
    }));
    expect(hasAny).toHaveBeenCalledTimes(1);
    expect(result).toHaveProperty('children');
    expect(Object.hasOwnProperty.call(result, 'credit_balance')).toBe(allowed);
    expect('credit_balance' in row.children[0]).toBe(allowed);
  });

  it('does not traverse authorized responses', async () => {
    hasAny.mockResolvedValue(true);
    const data = { customer: customer(), get unused() { throw new Error('unexpected traversal'); } };
    expect(await run(data)).toBe(data);
    expect(data.customer.credit_balance).toBe(10);
  });

  it('preserves supplier and plain object balances', async () => {
    class Supplier { credit_balance = 40; }
    const rows = [new Supplier(), { credit_balance: 40 }];
    await run(rows);
    for (const row of rows) expect(row.credit_balance).toBe(40);
  });

  it('skips binary, date and stream contents', async () => {
    for (const value of [Buffer.alloc(1), new Date(), new PassThrough(), new StreamableFile(Buffer.alloc(1))]) {
      const row = Object.assign(value, { customer: customer() });
      await run(row);
      expect(row.customer.credit_balance).toBe(10);
    }
  });

  it.each([null, undefined, false, 0, 'ok'])('passes through %p', async value => {
    expect(await run(value)).toBe(value);
  });

  it('ignores anonymous, DELETE and non-HTTP requests', async () => {
    const row = customer();
    await run(row, { method: 'GET' });
    await run(row, { ...request(), method: 'DELETE' });
    await run(row, request(), 'rpc');
    expect(hasAny).not.toHaveBeenCalled();
    expect(row.credit_balance).toBe(10);
  });
});
