import { SystemService } from './system.service';

describe('SystemService API key scopes', () => {
  it('returns 400 before persisting a key with an unknown scope', async () => {
    const apiTokenRepo = { create: jest.fn(), save: jest.fn() };
    const service = new SystemService(undefined, apiTokenRepo as never, undefined, undefined, undefined, undefined, undefined);

    await expect(service.generateApiToken('Demo integration', ['demo:unknown']))
      .rejects.toMatchObject({ status: 400 });
    expect(apiTokenRepo.create).not.toHaveBeenCalled();
    expect(apiTokenRepo.save).not.toHaveBeenCalled();
  });
});
