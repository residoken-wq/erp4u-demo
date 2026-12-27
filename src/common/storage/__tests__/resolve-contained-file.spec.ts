import * as fs from 'fs';
import * as path from 'path';
import { resolveContainedFile } from '../resolve-contained-file';

describe('Canonical file resolution', () => {
    afterEach(() => jest.restoreAllMocks());

    it.each([0, 1, 2])('rejects a symlink at path component %i even inside the root', async index => {
        const root = path.resolve('uploads');
        jest.spyOn(fs.promises, 'realpath').mockResolvedValue(root);
        let component = 0;
        const lstat = jest.spyOn(fs.promises, 'lstat').mockImplementation(async () =>
            ({ isSymbolicLink: () => component++ === index } as fs.Stats));
        await expect(resolveContainedFile(root, 'nested/demo.png', 'tenant_a')).resolves.toBeNull();
        expect(lstat).toHaveBeenCalledTimes(index + 1);
    });

    it('returns the canonical path and metadata of a regular file within the root', async () => {
        jest.spyOn(fs.promises, 'lstat').mockResolvedValue({ isSymbolicLink: () => false } as fs.Stats);
        const canonicalRoot = path.resolve('uploads');
        const canonicalFile = path.join(canonicalRoot, 'demo.png');
        const stat = { isFile: () => true } as fs.Stats;
        jest.spyOn(fs.promises, 'realpath').mockResolvedValueOnce(canonicalRoot).mockResolvedValueOnce(canonicalFile);
        jest.spyOn(fs.promises, 'stat').mockResolvedValue(stat);
        await expect(resolveContainedFile(canonicalRoot, 'demo.png')).resolves.toEqual({ path: canonicalFile, stat });
    });

    it('returns an empty result for a canonical path outside the configured root', async () => {
        jest.spyOn(fs.promises, 'lstat').mockResolvedValue({ isSymbolicLink: () => false } as fs.Stats);
        const canonicalRoot = path.resolve('uploads');
        jest.spyOn(fs.promises, 'realpath')
            .mockResolvedValueOnce(canonicalRoot)
            .mockResolvedValueOnce(path.resolve('other', 'demo.png'));
        const stat = jest.spyOn(fs.promises, 'stat');
        await expect(resolveContainedFile(canonicalRoot, 'demo.png')).resolves.toBeNull();
        expect(stat).not.toHaveBeenCalled();
    });
});
