import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSources, root, scanArticleMetadata } from './manifest.mjs';

export const screenshotDir = 'frontend/public/help/screenshots';
const defaultReportPath = new URL('capture-report.json', import.meta.url);

export function resolveImageFile(file, images) {
    if (images.has(file)) return file;
    const alternate = file.replace(/\.(png|webp)$/i, ext =>
        ext.toLowerCase() === '.png' ? '.webp' : '.png');
    return images.has(alternate) ? alternate : undefined;
}

async function loadExtraStepImages(repo, options) {
    if (Array.isArray(options?.extraSteps)) return options.extraSteps;
    if (repo !== root || options?.ignoreReport) return [];
    const reportFile = fileURLToPath(defaultReportPath);
    if (!existsSync(reportFile)) return [];
    try {
        const report = JSON.parse(await readFile(reportFile, 'utf8'));
        if (!Array.isArray(report)) return [];
        const extras = [];
        for (const row of report) {
            if (row?.status !== 'ok' || !row.articleId || !Array.isArray(row.capturedSteps)) continue;
            for (const step of row.capturedSteps) {
                if (step?.status === 'ok' && Number.isInteger(step.stepIndex) && step.file) {
                    extras.push({
                        articleId: row.articleId,
                        stepIndex: step.stepIndex,
                        file: step.file,
                    });
                }
            }
        }
        return extras;
    } catch {
        return [];
    }
}

export async function applyScreenshots(repo = root, options = {}) {
    const sources = await readSources(repo);
    const files = await readdir(resolve(repo, screenshotDir), { withFileTypes: true }).catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
    });
    const images = new Set(files.filter(file => file.isFile()).map(file => file.name));
    const extras = await loadExtraStepImages(repo, options);
    const extraByArticle = new Map();
    for (const item of extras) {
        const file = resolveImageFile(item.file, images);
        if (!file) continue;
        if (!extraByArticle.has(item.articleId)) extraByArticle.set(item.articleId, new Map());
        extraByArticle.get(item.articleId).set(item.stepIndex, file);
    }

    const changes = [];
    let count = 0;

    for (const { path, text, matches } of sources) {
        const hasTodoMatch = matches.some(({ entry }) => resolveImageFile(entry.file, images));
        const articlesMeta = scanArticleMetadata(path, text);
        const hasExtraMatch = articlesMeta.some(meta => extraByArticle.has(meta.id));
        if (!hasTodoMatch && !hasExtraMatch) continue;

        const eol = text.includes('\r\n') ? '\r\n' : '\n';
        const lines = text.split(eol);
        const ops = [];

        const matchedStepKeys = new Set();
        for (const { entry, indent, todoLine, openLine } of matches) {
            const file = resolveImageFile(entry.file, images);
            if (!file) continue;
            matchedStepKeys.add(`${entry.articleId}#${entry.stepIndex}`);
            ops.push({
                openLine,
                indent,
                todoLine,
                file,
                source: entry.source,
            });
        }

        for (const meta of articlesMeta) {
            const stepMap = extraByArticle.get(meta.id);
            if (!stepMap) continue;
            for (const step of meta.steps) {
                const file = stepMap.get(step.stepIndex);
                if (!file || matchedStepKeys.has(`${meta.id}#${step.stepIndex}`)) continue;
                const lineText = lines[step.openLine];
                const indent = lineText.match(/^([ \t]*)\{/)?.[1] ?? '';
                ops.push({
                    openLine: step.openLine,
                    indent,
                    todoLine: null,
                    file,
                    source: `${path}:${step.openLine + 1}`,
                });
            }
        }

        ops.sort((a, b) => b.openLine - a.openLine);

        let fileModified = false;
        for (const op of ops) {
            const expected = `image: '/help/screenshots/${op.file}',`;
            const openText = lines[op.openLine];
            if (/^\s*\{.+\},\s*$/.test(openText)) {
                // Bước viết trên một dòng: { title: "...", description: "..." },
                const existingImage = openText.match(/[{,]\s*image\s*:\s*['"]([^'"]+)['"]/)?.[1];
                const expectedPath = `/help/screenshots/${op.file}`;
                if (existingImage && existingImage !== expectedPath) {
                    throw new Error(`Bước đã có ảnh khác tại ${op.source}`);
                }
                if (!existingImage) {
                    lines[op.openLine] = openText.replace(/^(\s*)\{\s*/, `$1{ ${expected} `);
                    fileModified = true;
                    count++;
                }
                if (op.todoLine !== null) {
                    lines.splice(op.todoLine, 1);
                    fileModified = true;
                    if (existingImage) count++;
                }
                continue;
            }
            const closing = lines.findIndex((line, index) =>
                index > op.openLine && line.trimEnd() === op.indent + '},');
            if (closing === -1) throw new Error(`Không tìm thấy cuối bước tại ${op.source}`);
            const existing = lines.slice(op.openLine + 1, closing).find(line =>
                line.startsWith(op.indent + '    ') && /^image\s*:/.test(line.slice(op.indent.length + 4)));
            if (existing && existing.trim() !== expected) {
                throw new Error(`Bước đã có ảnh khác tại ${op.source}`);
            }
            if (!existing) {
                lines.splice(op.openLine + 1, 0, op.indent + '    ' + expected);
                fileModified = true;
                count++;
            }
            if (op.todoLine !== null) {
                lines.splice(op.todoLine, 1);
                fileModified = true;
                if (existing) count++;
            }
        }
        if (fileModified) changes.push({ path, text: lines.join(eol) });
    }

    for (const change of changes) await writeFile(resolve(repo, change.path), change.text);
    return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    console.log(`Đã gắn ${await applyScreenshots()} ảnh.`);
}
