import { BadRequestException } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { DEFAULT_TENANT_CONTEXT, TenantContext } from '../../tenancy/tenant-context';
import { handleProxyImage } from '../proxy-image.util';

jest.mock('fs', () => ({
  ...jest.requireActual('fs'),
  existsSync: jest.fn(),
  realpathSync: jest.fn(),
  statSync: jest.fn(),
  createReadStream: jest.fn(),
}));

describe('tenant upload proxy', () => {
  const a = { tenantId: 'alpha', schema: 'schema_a' };
  const b = { tenantId: 'beta', schema: 'schema_b' };
  const pipe = jest.fn();
  const read = (ctx: TenantContext, key: string) =>
    TenantContext.run(ctx, () => handleProxyImage('/uploads/' + key, { setHeader: jest.fn() } as any));

  beforeEach(() => {
    jest.clearAllMocks();
    (fs.existsSync as jest.Mock).mockReturnValue(true);
    (fs.realpathSync as unknown as jest.Mock).mockImplementation(p => p);
    (fs.statSync as jest.Mock).mockReturnValue({ isFile: () => true, size: 50 });
    (fs.createReadStream as jest.Mock).mockReturnValue({ pipe });
  });

  it('keeps flat branding, product and B2B images accessible to their owner', async () => {
    for (const name of ['logo.png', 'banner.jpg', 'product.webp', '_b2b/item.jpg']) {
      await read(DEFAULT_TENANT_CONTEXT, name);
      await read(a, 'alpha/' + name);
      await read(b, 'beta/' + name);
    }
    expect(pipe).toHaveBeenCalledTimes(12);
  });

  it('rejects foreign, unscoped and protected paths before lookup', async () => {
    for (const key of ['beta/x.jpg', 'alpha2/x.jpg', 'x.jpg', 'alpha/_originals/x.jpg',
      'alpha/%5ForIgInAls.%20/x.jpg', 'alpha/%255Foriginals/x.jpg',
      'alpha/_originals/../x.jpg', 'alpha\\nested\\_originals\\x.jpg']) {
      await expect(read(a, key)).rejects.toThrow(BadRequestException);
    }
    await expect(read(DEFAULT_TENANT_CONTEXT, 'alpha/x.jpg')).rejects.toThrow(BadRequestException);
    expect(fs.existsSync).not.toHaveBeenCalled();
  });

  it.each(['beta/x.jpg', 'alpha/_originals/x.jpg', 'alpha/private/x.jpg'])(
    'blocks a canonical target at %s', async target => {
      const base = path.resolve('uploads');
      (fs.realpathSync as unknown as jest.Mock).mockReturnValueOnce(base)
        .mockReturnValueOnce(path.join(base, target));
      await expect(read(a, 'alpha/x.jpg')).rejects.toThrow(BadRequestException);
      expect(pipe).not.toHaveBeenCalled();
    });
});
