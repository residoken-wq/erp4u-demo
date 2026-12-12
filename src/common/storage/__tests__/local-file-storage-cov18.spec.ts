import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { TenantContext } from '../../tenancy/tenant-context';
import { LocalFileStorage } from '../local-file-storage.service';

describe('LocalFileStorage (cov18 edge & rejection cases)', () => {
  let tmpDir: string;
  let storage: LocalFileStorage;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'erp4u-cov18-storage-'));
    storage = new LocalFileStorage({ baseDir: tmpDir, publicPrefix: '/uploads/' });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
  });

  it('constructs with default options when no options token is provided', () => {
    const defaultStorage = new LocalFileStorage();
    expect(defaultStorage.url('test.txt')).toBe('/uploads/test.txt');
  });

  it('formats url() for default and non-default tenants', async () => {
    expect(storage.url('docs/sample.pdf')).toBe('/uploads/docs/sample.pdf');

    const tenantUrl = await TenantContext.run(
      { tenantId: 'tenant_test01', schema: 'tenant_test01' },
      () => storage.url('docs/sample.pdf'),
    );
    expect(tenantUrl).toBe('/uploads/tenant_test01/docs/sample.pdf');
  });

  it('checks exists() for files, missing paths, and directories', async () => {
    expect(await storage.exists('missing.txt')).toBe(false);

    await storage.put('folder/hello.txt', Buffer.from('ok'));
    expect(await storage.exists('folder/hello.txt')).toBe(true);
    expect(await storage.exists('folder')).toBe(false);
  });

  it('delete() returns false for directories, ENOENT, and ENOTDIR, and rethrows other errors', async () => {
    await storage.put('dir-item/file.txt', Buffer.from('data'));
    expect(await storage.delete('dir-item')).toBe(false);
    expect(await storage.delete('missing-file.txt')).toBe(false);
    expect(await storage.delete('dir-item/file.txt/child.txt')).toBe(false);

    const err = Object.assign(new Error('Permission denied'), { code: 'EACCES' });
    jest.spyOn(fs.promises, 'stat').mockRejectedValueOnce(err);
    await expect(storage.delete('dir-item/file.txt')).rejects.toThrow('Permission denied');
  });

  it('list() handles prefixes, whitespace, non-file entries, ENOENT, and rejects traversal segments', async () => {
    await storage.put('sub/nested/a.txt', Buffer.from('1234'));
    await fs.promises.mkdir(path.join(tmpDir, 'sub', 'nested', 'inner-dir'), { recursive: true });

    const listed = await storage.list('\\sub\\nested\\');
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      key: 'sub/nested/a.txt',
      name: 'a.txt',
      url: '/uploads/sub/nested/a.txt',
      size: 4,
    });

    const blankPrefix = await storage.list('   ');
    expect(blankPrefix).toEqual([]);

    const missingDir = await storage.list('does-not-exist');
    expect(missingDir).toEqual([]);

    await expect(storage.list('sub/../secret')).rejects.toThrow(/Invalid list prefix/);
    await expect(storage.list('.')).rejects.toThrow(/Invalid list prefix/);

    // Pointing list() at a file produces ENOTDIR which must be rethrown
    await expect(storage.list('sub/nested/a.txt')).rejects.toThrow();
  });

  it('resolveSafePath rejects paths escaping baseDir', () => {
    expect(() => (storage as any).resolveSafePath('../escape.txt')).toThrow(
      /escapes base directory/i,
    );
  });
});
