import * as fs from 'fs';
import * as path from 'path';

export async function resolveContainedFile(base: string, name: string, subdirectory?: string) {
    try {
        const canonicalBase = await fs.promises.realpath(base);
        const root = subdirectory ? path.join(canonicalBase, subdirectory) : canonicalBase;
        const target = await fs.promises.realpath(path.join(root, name));
        const relative = path.relative(root, target);
        if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) {
            return null;
        }
        const stat = await fs.promises.stat(target);
        return stat.isFile() ? { path: target, stat } : null;
    } catch (error) {
        if (['ENOENT', 'ENOTDIR', 'ELOOP'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
        throw error;
    }
}
