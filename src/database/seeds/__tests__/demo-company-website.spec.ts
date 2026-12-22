import { DEMO_COMPANY_WEBSITE, ensureCompanyWebsite } from '../demo-scenarios/showcase';

function ctxWith(existing: { key: string; value: string; description?: string } | null) {
  const repo = { findOneBy: jest.fn().mockResolvedValue(existing), save: jest.fn() };
  return { repo, ctx: { manager: { getRepository: jest.fn().mockReturnValue(repo) } } as any };
}

describe('S11 ensureCompanyWebsite', () => {
  it('điền website mẫu khi demo chưa có khoá COMPANY_WEBSITE', async () => {
    const { repo, ctx } = ctxWith(null);
    await expect(ensureCompanyWebsite(ctx)).resolves.toBe(true);
    expect(repo.save).toHaveBeenCalledWith({ key: 'COMPANY_WEBSITE', value: DEMO_COMPANY_WEBSITE, description: 'Website' });
  });

  it('điền website mẫu khi giá trị đang rỗng', async () => {
    const { repo, ctx } = ctxWith({ key: 'COMPANY_WEBSITE', value: '  ', description: 'Website' });
    await expect(ensureCompanyWebsite(ctx)).resolves.toBe(true);
    expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({ value: 'https://www.example.com' }));
  });

  it('không ghi đè website đã khai báo', async () => {
    const { repo, ctx } = ctxWith({ key: 'COMPANY_WEBSITE', value: 'https://shop.example.com' });
    await expect(ensureCompanyWebsite(ctx)).resolves.toBe(false);
    expect(repo.save).not.toHaveBeenCalled();
  });
});
