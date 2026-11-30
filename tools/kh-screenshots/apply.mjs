import { readdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources, root } from './manifest.mjs';

export const screenshotDir = 'frontend/public/help/screenshots';

export async function applyScreenshots(repo = root) {
    const sources = await readSources(repo);
    const files = await readdir(resolve(repo, screenshotDir), { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    const images = new Set(files.filter(file => file.isFile()).map(file => file.name));
    const changes = [];
    let count = 0;
    for (const { path, text, matches } of sources) {
        if (!matches.some(({ entry }) => images.has(entry.file))) continue;
        const eol = text.includes('\r\n') ? '\r\n' : '\n';
        const lines = text.split(eol);
        for (const { entry, indent, todoLine, openLine } of matches.reverse()) {
            if (!images.has(entry.file)) continue;
            const closing = lines.findIndex((line, index) =>
                index > openLine && line.trimEnd() === indent + '},');
            if (closing === -1) throw new Error(`Không tìm thấy cuối bước tại ${entry.source}`);
            const expected = `image: '/help/screenshots/${entry.file}',`;
            const existing = lines.slice(openLine + 1, closing).find(line =>
                line.startsWith(indent + '    ') && /^image\s*:/.test(line.slice(indent.length + 4)));
            if (existing && existing.trim() !== expected) {
                throw new Error(`Bước đã có ảnh khác tại ${entry.source}`);
            }
            if (!existing) lines.splice(openLine + 1, 0, indent + '    ' + expected);
            lines.splice(todoLine, 1);
            count++;
        }
        changes.push({ path, text: lines.join(eol) });
    }
    for (const change of changes) await writeFile(resolve(repo, change.path), change.text);
    return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    console.log(`Đã gắn ${await applyScreenshots()} ảnh.`);
}
