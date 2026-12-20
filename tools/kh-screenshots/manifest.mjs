import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../../', import.meta.url));
const help = 'frontend/src/data/help';
export const manifestPath = new URL('manifest.json', import.meta.url);
const marker = /^([ \t]*)\/\/ TODO\(KH-014 screenshot\):\s*(\S+)\s+—\s*(.+?)\s*$/u;
const filename = /^[a-z0-9][a-z0-9-]*\.(png|webp)$/i;

export function isConcreteRoute(route) {
    return /^\/(?!\/)[\w./~%+-]*(?:\?[\w.%+/-]+=[\w.%+/-]+(?:&[\w.%+/-]+=[\w.%+/-]+)*)?(?:#[\w-]+)?$/.test(route)
        && !route.includes('...') && !/%(?:2f|5c|3a|7b|7d|3c|3e|24|2a|5b|5d)/i.test(route);
}

export function scanSource(path, text) {
    const lines = text.split(/\r?\n/);
    const entries = [];
    let articleId;
    let stepsIndent;
    let stepIndex;
    let pending;
    for (const [index, line] of lines.entries()) {
        const id = line.match(/^\s*id:\s*(['"])([^'"]+)\1,/);
        if (id) articleId = id[2];
        const steps = line.match(/^([ \t]*)steps:\s*\[\s*$/);
        if (steps) {
            stepsIndent = steps[1];
            stepIndex = -1;
        }
        if (stepsIndent !== undefined && line.startsWith(stepsIndent + ']')) stepsIndent = undefined;

        const opening = line.match(/^([ \t]*)\{(?:\s*$|\s*[a-zA-Z0-9_]+\s*:)/);
        if (stepsIndent !== undefined && opening && opening[1].length === stepsIndent.length + 4) {
            stepIndex++;
        }
        if (pending) {
            if (!opening || opening[1] !== pending.indent) {
                throw new Error(`Cần object bước ngay sau TODO tại ${pending.entry.source}`);
            }
            pending.entry.stepIndex = stepIndex;
            entries.push({ ...pending, openLine: index });
            pending = undefined;
        }

        if (!/^\s*\/\/ TODO\(KH-014 screenshot\)/.test(line)) continue;
        const match = line.match(marker);
        const source = `${path}:${index + 1}`;
        if (!match || !filename.test(match[2]) || !articleId || stepsIndent === undefined
            || match[1].length !== stepsIndent.length + 4) {
            throw new Error(`TODO ảnh không hợp lệ tại ${source}`);
        }
        const [, indent, file, detail] = match;
        const comma = detail.indexOf(',');
        const route = (comma < 0 ? detail : detail.slice(0, comma)).trim();
        const note = comma < 0 ? '' : detail.slice(comma + 1).trim();
        const entry = { file, articleId, stepIndex: null, route, note, source };
        if (!isConcreteRoute(route)) entry.skip = 'route-param';
        pending = { entry, indent, todoLine: index };
    }
    if (pending) throw new Error(`Thiếu object bước tại ${pending.entry.source}`);
    return entries;
}

export async function readSources(repo = root) {
    const articles = await readdir(resolve(repo, help, 'articles'), { withFileTypes: true });
    const paths = [`${help}/helpTopicsData.ts`, ...articles
        .filter(file => file.isFile() && file.name.endsWith('.ts'))
        .map(file => `${help}/articles/${file.name}`).sort()];
    const seen = new Set();
    const sources = [];
    for (const path of paths) {
        const text = await readFile(resolve(repo, path), 'utf8');
        const matches = scanSource(path, text);
        for (const { entry } of matches) {
            const key = entry.file.toLowerCase();
            if (seen.has(key)) throw new Error(`Tên ảnh trùng: ${entry.file} (${entry.source})`);
            seen.add(key);
        }
        sources.push({ path, text, matches });
    }
    return sources;
}

export async function generateManifest() {
    const sources = await readSources();
    const entries = sources.flatMap(source => source.matches.map(match => match.entry));
    await writeFile(manifestPath, JSON.stringify(entries, null, 2) + '\n');
    console.log(`Manifest: ${entries.length} mục, ${entries.filter(entry => entry.skip).length} skip (route-param).`);
    return entries;
}

/**
 * Extract lightweight article metadata (id, category, audience, permissions, deepLink, steps)
 * from TypeScript help sources without executing TS or bundling the app.
 */
export function scanArticleMetadata(path, text) {
    const lines = text.split(/\r?\n/);
    const articles = [];
    let current = null;
    let articleIndent = null;
    let stepsIndent = null;

    const parseJsonish = raw => {
        try {
            const normalized = raw
                .replace(/PackageKey\.([A-Z0-9_]+)/g, '"$1"')
                .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
                .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_, s) => JSON.stringify(s))
                .replace(/,(\s*[}\]])/g, '$1');
            return JSON.parse(normalized);
        } catch {
            return null;
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const idMatch = line.match(/^([ \t]*)id:\s*(['"])([^'"]+)\2,/);
        if (idMatch && (!current || idMatch[1].length === articleIndent?.length)) {
            if (current) articles.push(current);
            articleIndent = idMatch[1];
            current = {
                id: idMatch[3],
                sourceFile: path,
                category: undefined,
                audience: [],
                permissions: [],
                deepLink: undefined,
                stepCount: 0,
                steps: [],
            };
            stepsIndent = null;
            continue;
        }
        if (!current) continue;

        if (stepsIndent === null) {
            const cat = line.match(/^\s*category:\s*(['"])([^'"]+)\1,/);
            if (cat) current.category = cat[2];

            const dl = line.match(/^\s*deepLink:\s*(\{.*\}),?\s*$/);
            if (dl) {
                const parsed = parseJsonish(dl[1]);
                if (parsed?.path) current.deepLink = parsed;
            }

            for (const field of ['audience', 'permissions']) {
                const fieldMatch = line.match(new RegExp(`^\\s*${field}:\\s*(.*)$`));
                if (fieldMatch) {
                    let buf = fieldMatch[1].trim();
                    let j = i;
                    while (!buf.endsWith('],') && !buf.endsWith(']') && j + 1 < lines.length) {
                        j++;
                        buf += ' ' + lines[j].trim();
                    }
                    buf = buf.replace(/,\s*$/, '');
                    const parsed = parseJsonish(buf);
                    if (Array.isArray(parsed)) current[field] = parsed;
                    i = j;
                    break;
                }
            }

            const stepsOpen = line.match(/^([ \t]*)steps:\s*\[\s*$/);
            if (stepsOpen) {
                stepsIndent = stepsOpen[1];
            }
        } else {
            if (line.startsWith(stepsIndent + ']')) {
                stepsIndent = null;
                continue;
            }
            const opening = line.match(/^([ \t]*)\{(?:\s*$|\s*[a-zA-Z0-9_]+\s*:)/);
            if (opening && opening[1].length === stepsIndent.length + 4) {
                current.stepCount++;
                current.steps.push({ stepIndex: current.stepCount - 1, openLine: i });
            }
        }
    }
    if (current) articles.push(current);
    return articles;
}

export async function readAllArticleMetadata(repo = root) {
    const articlesDir = resolve(repo, help, 'articles');
    const entries = await readdir(articlesDir, { withFileTypes: true });
    const paths = [`${help}/helpTopicsData.ts`, ...entries
        .filter(file => file.isFile() && file.name.endsWith('.ts'))
        .map(file => `${help}/articles/${file.name}`).sort()];
    const map = new Map();
    for (const path of paths) {
        const text = await readFile(resolve(repo, path), 'utf8');
        for (const meta of scanArticleMetadata(path, text)) {
            map.set(meta.id, meta);
        }
    }
    return map;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    await generateManifest();
}
