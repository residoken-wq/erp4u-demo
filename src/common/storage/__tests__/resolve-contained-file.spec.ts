import * as fs from 'fs';
import * as path from 'path';
import { resolveContainedFile } from '../resolve-contained-file';

describe('Canonical file resolution', () => {
    afterEach(() => jest.restoreAllMocks());

    it('returns the canonical path and metadata of a regular file within the root', async () => {
        const canonicalRoot = path.resolve('uploads');
        const canonicalFile = path.join(canonicalRoot, 'demo.png');
        const stat = { isFile: () => true } as fs.Stats;
        jest.spyOn(fs.promises, 'realpath').mockResolvedValueOnce(canonicalRoot).mockResolvedValueOnce(canonicalFile);
        jest.spyOn(fs.promises, 'stat').mockResolvedValue(stat);
        await expect(resolveContainedFile(canonicalRoot, 'demo.png')).resolves.toEqual({ path: canonicalFile, stat });
    });

    it('returns an empty result for a canonical path outside the configured root', async () => {
        const canonicalRoot = path.resolve('uploads');
        jest.spyOn(fs.promises, 'realpath')
            .mockResolvedValueOnce(canonicalRoot)
            .mockResolvedValueOnce(path.resolve('other', 'demo.png'));
        const stat = jest.spyOn(fs.promises, 'stat');
        await expect(resolveContainedFile(canonicalRoot, 'demo.png')).resolves.toBeNull();
        expect(stat).not.toHaveBeenCalled();
    });
});
