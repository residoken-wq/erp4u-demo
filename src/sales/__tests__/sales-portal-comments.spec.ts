import { SalesService } from '../sales.service';

it('strips private src and href before saving a customer portal comment', async () => {
  const save = jest.fn(async value => ({ ...value, id: 1 }));
  const service = Object.assign(Object.create(SalesService.prototype), {
    orderRepo: { findOne: async () => ({ id: 1 }) },
    commentRepo: { count: async () => 0, create: (value: unknown) => value, save },
  });
  for (const content of [
    '<img src="/api/files/m.sales/x.png">',
    '<a href="https://example.com/api/files/m.sales/demo.pdf">Demo</a>',
  ]) {
    const result = await service.portalAddComment('demo', { content, name: 'Demo' });
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ content: result.content }));
    expect(result.content).not.toMatch(/src=|href=|api\/files/);
  }
});
