import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  HelpArticleRecord,
  HelpContentDocument,
  KnowledgeVideoRecord,
} from '../../src/help/help-content.types.ts';
import type { HelpTopic, KnowledgeVideoItem } from '../src/data/help/types.ts';
import { HELP_TOPICS } from '../src/data/help/helpTopicsData.ts';
import { KNOWLEDGE_MEDIA_LIST } from '../src/data/help/knowledgeMediaData.ts';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '../..');
const srcDirUrl = new URL('../../src/', import.meta.url).href;

// Allow importing backend CommonJS-style extensionless relative TS modules in Node ESM.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(srcDirUrl) &&
      specifier.startsWith('.') &&
      !/\.(?:ts|tsx|js|mjs|cjs|json)$/i.test(specifier)
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});

const { HELP_CONTENT_SCHEMA_VERSION } = await import(
  '../../src/help/help-content.types.ts'
);
const { validateHelpArticle, validateKnowledgeVideo } = await import(
  '../../src/help/help-content.validation.ts'
);
hooks.deregister();

function isReactElementLike(value: Record<string, unknown>): boolean {
  if ('$$typeof' in value) return true;
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) return true;
  return false;
}

export function findNonSerializableValues(
  value: unknown,
  path: string,
  errors: string[],
): void {
  if (value === null || value === undefined) return;
  const type = typeof value;
  if (type === 'string' || type === 'boolean') return;
  if (type === 'number') {
    if (!Number.isFinite(value)) {
      errors.push(`${path}: số không hợp lệ (${String(value)})`);
    }
    return;
  }
  if (type === 'function') {
    errors.push(`${path}: chứa hàm (function), không thể tuần tự hoá JSON`);
    return;
  }
  if (type === 'symbol' || type === 'bigint') {
    errors.push(`${path}: chứa kiểu ${type}, không thể tuần tự hoá JSON`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      findNonSerializableValues(item, `${path}[${index}]`, errors);
    });
    return;
  }
  if (type === 'object') {
    const obj = value as Record<string, unknown>;
    if (isReactElementLike(obj)) {
      errors.push(
        `${path}: chứa ReactNode/đối tượng không phải plain JSON, không thể tuần tự hoá`,
      );
      return;
    }
    for (const key of Object.keys(obj)) {
      findNonSerializableValues(obj[key], `${path}.${key}`, errors);
    }
    for (const sym of Object.getOwnPropertySymbols(obj)) {
      errors.push(
        `${path}[${String(sym)}]: chứa Symbol (có thể là ReactNode), không thể tuần tự hoá`,
      );
    }
  }
}

export function buildHelpContentDocument(
  topics: readonly HelpTopic[],
  videos: readonly KnowledgeVideoItem[],
  generatedFrom: string,
): { document?: HelpContentDocument; errors: string[] } {
  const errors: string[] = [];

  const articles: HelpArticleRecord[] = topics.map((topic) => {
    const { contentRenderer: _ignored, ...rest } = topic;
    for (const [idx, step] of (rest.steps ?? []).entries()) {
      if (typeof step.description !== 'string') {
        errors.push(
          `${topic.id}.steps[${idx}].description: ReactNode hoặc giá trị không phải chuỗi string`,
        );
      }
    }
    findNonSerializableValues(rest, topic.id, errors);
    return rest as unknown as HelpArticleRecord;
  });

  const exportedVideos: KnowledgeVideoRecord[] = videos.map((video) => {
    findNonSerializableValues(video, video.id, errors);
    return video as unknown as KnowledgeVideoRecord;
  });

  const knownIds = new Set<string>(
    articles.flatMap((a) => (a.legacyId ? [a.id, a.legacyId] : [a.id])),
  );

  for (const article of articles) {
    for (const err of validateHelpArticle(article, { knownIds })) {
      errors.push(`[validateHelpArticle ${article.id}] ${err}`);
    }
  }

  for (const video of exportedVideos) {
    for (const err of validateKnowledgeVideo(video, { knownIds })) {
      errors.push(`[validateKnowledgeVideo ${video.id}] ${err}`);
    }
  }

  if (errors.length > 0) {
    return { errors };
  }

  return {
    document: {
      schemaVersion: HELP_CONTENT_SCHEMA_VERSION,
      generatedFrom,
      articles,
      videos: exportedVideos,
    },
    errors: [],
  };
}

function resolveGeneratedFrom(): string {
  const pkgPath = resolve(repoRoot, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: string };
  return pkg.version || '0.0.0';
}

function main() {
  const outArgIndex = process.argv.indexOf('--out');
  const outPath =
    outArgIndex >= 0 && process.argv[outArgIndex + 1]
      ? resolve(process.cwd(), process.argv[outArgIndex + 1])
      : resolve(repoRoot, 'src/help/assets/help-content.json');

  const generatedFrom = resolveGeneratedFrom();
  const { document, errors } = buildHelpContentDocument(
    HELP_TOPICS,
    KNOWLEDGE_MEDIA_LIST,
    generatedFrom,
  );

  if (errors.length > 0 || !document) {
    console.error(
      `[export-help-content] Thất bại với ${errors.length} lỗi:`,
    );
    for (const err of errors) {
      console.error(`  - ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  const json = JSON.stringify(document, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (!existsSync(outPath) || readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n') !== json) {
      console.error('[export-help-content] Bundle thiếu hoặc khác mã nguồn, chạy npm run help:export rồi commit.');
      process.exitCode = 1;
    } else {
      console.log('[export-help-content] Bundle khớp mã nguồn.');
    }
    return;
  }

  const outDir = dirname(outPath);
  if (!existsSync(outDir)) {
    mkdirSync(outDir, { recursive: true });
  }
  writeFileSync(outPath, json, 'utf8');
  console.log(
    `[export-help-content] Xuất thành công ${document.articles.length} bài viết, ${document.videos.length} video -> ${outPath} (generatedFrom=${document.generatedFrom})`,
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main();
}
