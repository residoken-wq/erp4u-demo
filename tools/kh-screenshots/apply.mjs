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

function stepBody(lines, openLine, indent) {
    if (/^\s*\{.+\},?\s*$/.test(lines[openLine])) return lines[openLine];
    for (let i = openLine + 1; i < lines.length; i++) {
        if (lines[i].trimEnd() === indent + '},') return lines.slice(openLine, i + 1).join('\n');
    }
}

function readStepNumber(body) {
    const explicit = body.match(/[{,]\s*stepNumber\s*:\s*(\d+)\b/)?.[1];
    const title = body.match(/[{,]\s*title\s*:\s*['"]\s*([^'"]*)/)?.[1];
    const number = explicit ?? title?.match(/^Bước\s+(\d+)\b/iu)?.[1] ?? title?.match(/^(\d+)[.)]/)?.[1];
    return number ? Number(number) : undefined;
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
        const number = file.match(/-step-(\d+)-vi\.(?:png|webp)$/i)?.[1];
        extraByArticle.get(item.articleId).set(Number(number ?? item.stepNumber ?? item.stepIndex + 1), file);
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

        // Báo cáo có thể dùng chỉ số khác vị trí thực khi bài có bước dẫn nhập.
        const todoLines = new Set(matches.map(match => match.openLine));
        const imageKey = file => file.replace(/\.(png|webp)$/i, '');
        const reserved = new Set(matches.map(({ entry }) => imageKey(entry.file)));
        for (const match of text.matchAll(/\bimage\s*:\s*['"]\/help\/screenshots\/([^'"]+)['"]/g)) {
            reserved.add(imageKey(match[1]));
        }
        for (const { entry, indent, todoLine, openLine } of matches) {
            const file = resolveImageFile(entry.file, images);
            if (!file) continue;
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
                if (todoLines.has(step.openLine)) continue;
                const lineText = lines[step.openLine];
                const indent = lineText.match(/^([ \t]*)\{/)?.[1] ?? '';
                const body = stepBody(lines, step.openLine, indent);
                if (!body) continue;
                const file = stepMap.get(readStepNumber(body));
                if (!file || reserved.has(imageKey(file)) || /[{,]\s*image\s*:/.test(body)) continue;
                reserved.add(imageKey(file));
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
            const body = stepBody(lines, op.openLine, op.indent);
            if (!body) throw new Error(`Không tìm thấy cuối bước tại ${op.source}`);
            if (/[{,]\s*image\s*:/.test(body)) {
                const existing = body.match(/[{,]\s*image\s*:\s*['"]([^'"]+)['"]/)?.[1];
                if (existing !== `/help/screenshots/${op.file}`) {
                    if (op.todoLine !== null) throw new Error(`Bước đã có ảnh khác tại ${op.source}`);
                    continue;
                }
                if (op.todoLine === null) continue;
            } else if (body.includes('\n')) {
                lines.splice(op.openLine + 1, 0, op.indent + '    ' + expected);
            } else {
                lines[op.openLine] = body.replace(/^(\s*)\{\s*/, `$1{ ${expected} `);
            }
            if (op.todoLine !== null) lines.splice(op.todoLine, 1);
            fileModified = true;
            count++;
        }
        if (fileModified) changes.push({ path, text: lines.join(eol) });
    }

    for (const change of changes) await writeFile(resolve(repo, change.path), change.text);
    return count;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    console.log(`Đã gắn ${await applyScreenshots()} ảnh.`);
}
