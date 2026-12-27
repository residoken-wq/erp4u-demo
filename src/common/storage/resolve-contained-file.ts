import * as fs from 'fs';
import * as path from 'path';

// Check the original path before realpath can hide an alias inside the same root.
export async function hasSymlink(base: string, target: string): Promise<boolean> {
    const relative = path.relative(base, target);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) return true;
    let current = base;
    for (const part of relative.split(path.sep).filter(Boolean)) {
        current = path.join(current, part);
        try {
            if ((await fs.promises.lstat(current)).isSymbolicLink()) return true;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
            throw error;
        }
    }
    return false;
}

export async function resolveContainedFile(base: string, name: string, subdirectory?: string) {
    try {
        const canonicalBase = await fs.promises.realpath(base);
        const root = subdirectory ? path.join(canonicalBase, subdirectory) : canonicalBase;
        const candidate = path.join(root, name);
        if (await hasSymlink(canonicalBase, candidate)) return null;
        const target = await fs.promises.realpath(candidate);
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
