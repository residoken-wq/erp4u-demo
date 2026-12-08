import { UserContextService } from '../user-context.service';

describe('UserContextService', () => {
  it('returns undefined when called outside runWithUser', () => {
    expect(UserContextService.getUser()).toBeUndefined();
  });

  it('provides user context within synchronous callback and clears afterwards', () => {
    const demoUser = { id: 101, username: 'demo-user-01', email: 'user01@example.com' };
    let captured: any;

    UserContextService.runWithUser(demoUser, () => {
      captured = UserContextService.getUser();
    });

    expect(captured).toEqual(demoUser);
    expect(UserContextService.getUser()).toBeUndefined();
  });

  it('isolates nested user contexts across async boundaries', async () => {
    const outer = { id: 1, username: 'outer-demo' };
    const inner = { id: 2, username: 'inner-demo' };

    await new Promise<void>((resolve) => {
      UserContextService.runWithUser(outer, async () => {
        expect(UserContextService.getUser()).toEqual(outer);

        await new Promise<void>((resolveInner) => {
          UserContextService.runWithUser(inner, async () => {
            await Promise.resolve();
            expect(UserContextService.getUser()).toEqual(inner);
            resolveInner();
          });
        });

        expect(UserContextService.getUser()).toEqual(outer);
        resolve();
      });
    });

    expect(UserContextService.getUser()).toBeUndefined();
  });
});
