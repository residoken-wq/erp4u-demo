import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { parseCsv } from './kh-manifest.mjs';

const HELP_DIR = 'frontend/src/data/help';
const INVENTORY_PATH = 'docs/knowledge-hub/article-inventory.csv';
const normalize = p => p.trim().replaceAll('\\', '/').replace(/^\.\//, '');

function git(root, args) {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function parseHunks(diffText) {
  const hunks = [];
  for (const line of diffText.split(/\r?\n/)) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!match) continue;
    hunks.push({
      oldStart: Number(match[1]),
      oldCount: match[2] === undefined ? 1 : Number(match[2]),
      newStart: Number(match[3]),
      newCount: match[4] === undefined ? 1 : Number(match[4]),
    });
  }
  return hunks;
}

export function remapLine(oldPath, oldLine, hunks, renamedTo = null) {
  let offset = 0;
  for (const { oldStart, oldCount, newCount } of hunks) {
    if (oldCount === 0) {
      if (oldLine > oldStart) offset += newCount;
    } else {
      if (oldLine >= oldStart && oldLine < oldStart + oldCount) {
        return { status: 'changed', path: renamedTo ?? oldPath, line: oldLine };
      }
      if (oldLine >= oldStart + oldCount) {
        offset += newCount - oldCount;
      }
    }
  }
  const newLine = oldLine + offset;
  const newPath = renamedTo ?? oldPath;
  const status = (newPath !== oldPath || newLine !== oldLine) ? 'moved' : 'unchanged';
  return { status, path: newPath, line: newLine };
}

export function tokenizeTs(source) {
  const regex = /\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g;
  const tokens = [];
  for (const match of source.matchAll(regex)) {
    tokens.push({ text: match[0], start: match.index, end: match.index + match[0].length });
  }
  return tokens;
}

export function parseArticleBlocks(source, filePath) {
  const tokens = tokenizeTs(source).filter(t => !t.text.startsWith('//') && !t.text.startsWith('/*'));
  const lineStarts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') lineStarts.push(i + 1);
  }
  const lineOf = offset => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= offset) lo = mid + 1;
      else hi = mid - 1;
    }
    return hi + 1;
  };

  const articles = [];
  const stack = [];
  let article = null;
  let readingEvidence = false;
  let readingVerifiedAt = false;
  let verifiedAtKey = null;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const next = tokens[i + 1];

    if (tok.text === '[' || tok.text === '{' || tok.text === '(') {
      if (tok.text === '{' && stack.length === 1 && stack[0] === '[') {
        article = {
          filePath,
          startLine: lineOf(tok.start),
          id: null,
          verifiedAt: null,
          evidence: [],
        };
      }
      stack.push(tok.text);
      continue;
    }

    if (tok.text === ']' || tok.text === '}' || tok.text === ')') {
      if (tok.text === ']' && readingEvidence && stack.length === 3) {
        readingEvidence = false;
      }
      if (tok.text === '}' && readingVerifiedAt && stack.length === 3) {
        readingVerifiedAt = false;
        verifiedAtKey = null;
      }
      stack.pop();
      if (tok.text === '}' && stack.length === 1 && article) {
        if (article.id) articles.push(article);
        article = null;
      }
      continue;
    }

    if (!article) continue;

    if (stack.length === 2 && next?.text === ':') {
      const val = tokens[i + 2];
      if (tok.text === 'id' && val && /^(['"])[\s\S]*\1$/.test(val.text)) {
        article.id = val.text.slice(1, -1);
      } else if (tok.text === 'evidence' && val?.text === '[') {
        readingEvidence = true;
      } else if (tok.text === 'verifiedAt' && val?.text === '{') {
        readingVerifiedAt = true;
        article.verifiedAt = { sha: null, shaSpan: null, date: null, dateSpan: null };
      }
    } else if (readingEvidence && stack.length === 3 && tok.text !== ',') {
      if (/^(['"])[\s\S]*\1$/.test(tok.text)) {
        article.evidence.push({
          ref: tok.text.slice(1, -1),
          innerStart: tok.start + 1,
          innerEnd: tok.end - 1,
        });
      }
    } else if (readingVerifiedAt && stack.length === 3) {
      const key = /^(['"])(sha|date)\1$/.test(tok.text) ? tok.text.slice(1, -1) : tok.text;
      if ((key === 'sha' || key === 'date') && next?.text === ':') {
        verifiedAtKey = key;
      } else if (verifiedAtKey && /^(['"])[\s\S]*\1$/.test(tok.text)) {
        article.verifiedAt[verifiedAtKey] = tok.text.slice(1, -1);
        article.verifiedAt[`${verifiedAtKey}Span`] = { start: tok.start + 1, end: tok.end - 1 };
        verifiedAtKey = null;
      }
    }
  }
  return articles;
}

export function createGitResolver(root, target = 'HEAD') {
  const nameStatusCache = new Map();
  const hunksCache = new Map();

  function getNameStatus(baseSha) {
    if (!nameStatusCache.has(baseSha)) {
      const added = new Set();
      const deleted = new Set();
      const renames = new Map();
      const out = git(root, ['diff', '--name-status', '-M90%', baseSha, target]);
      for (const line of out.split(/\r?\n/)) {
        if (!line) continue;
        const parts = line.split('\t');
        if (parts[0] === 'A' && parts[1]) {
          added.add(normalize(parts[1]));
        } else if (parts[0] === 'D' && parts[1]) {
          deleted.add(normalize(parts[1]));
        } else if (/^R\d+$/.test(parts[0]) && parts[1] && parts[2]) {
          renames.set(normalize(parts[1]), normalize(parts[2]));
        }
      }
      nameStatusCache.set(baseSha, { added, deleted, renames });
    }
    return nameStatusCache.get(baseSha);
  }

  function getHunks(baseSha, oldPath, newPath) {
    const key = `${baseSha}\0${oldPath}\0${newPath}`;
    if (!hunksCache.has(key)) {
      const args = oldPath === newPath
        ? ['diff', '-U0', baseSha, target, '--', oldPath]
        : ['diff', '-U0', '-M90%', baseSha, target, '--', oldPath, newPath];
      const diffText = git(root, args);
      hunksCache.set(key, parseHunks(diffText));
    }
    return hunksCache.get(key);
  }

  return function resolveEvidence(baseSha, reference) {
    const match = /^([^:]+):([1-9]\d*)$/.exec(reference);
    if (!match) return { status: 'gone', oldRef: reference, newRef: reference, reason: 'malformed' };
    const oldPath = normalize(match[1]);
    const oldLine = Number(match[2]);
    if (!baseSha) return { status: 'unchanged', oldRef: reference, newRef: reference };

    const { added, deleted, renames } = getNameStatus(baseSha);
    if (added.has(oldPath)) {
      return { status: 'unchanged', oldRef: reference, newRef: reference, path: oldPath, line: oldLine };
    }
    if (deleted.has(oldPath)) {
      return { status: 'gone', oldRef: reference, newRef: reference, path: oldPath, line: oldLine };
    }
    const newPath = renames.get(oldPath) ?? oldPath;
    if (!existsSync(resolve(root, newPath))) {
      return { status: 'gone', oldRef: reference, newRef: reference, path: oldPath, line: oldLine };
    }
    const hunks = getHunks(baseSha, oldPath, newPath);
    const remapped = remapLine(oldPath, oldLine, hunks, newPath);
    return {
      status: remapped.status,
      oldRef: reference,
      newRef: `${remapped.path}:${remapped.line}`,
      path: remapped.path,
      line: remapped.line,
    };
  };
}

function formatCsv(rows, headers) {
  const esc = v => `"${String(v ?? '').replaceAll('"', '""')}"`;
  return [
    headers.map(esc).join(','),
    ...rows.map(row => headers.map(h => esc(row[h])).join(',')),
  ].join('\n') + '\n';
}

export function runRemap({ root, write = false, target = 'HEAD', date = new Date().toISOString().slice(0, 10) }) {
  const headSha = git(root, ['rev-parse', '--short=7', target]).trim();
  const resolveEvidence = createGitResolver(root, target);

  const helpFiles = [
    `${HELP_DIR}/helpTopicsData.ts`,
    ...readdirSync(resolve(root, HELP_DIR, 'articles'))
      .filter(f => f.endsWith('.ts'))
      .sort()
      .map(f => `${HELP_DIR}/articles/${f}`),
  ];

  const stats = { unchanged: 0, moved: 0, changed: 0, gone: 0 };
  const verifiedArticles = [];
  const unresolved = [];
  const articleMeta = new Map();

  for (const relPath of helpFiles) {
    const absPath = resolve(root, relPath);
    const source = readFileSync(absPath, 'utf8');
    const articles = parseArticleBlocks(source, relPath);
    const edits = [];

    for (const article of articles) {
      const baseSha = article.verifiedAt?.sha ?? null;
      const oldSha = baseSha;
      let hasIssue = false;

      for (const item of article.evidence) {
        const res = resolveEvidence(baseSha, item.ref);
        stats[res.status]++;
        if (res.status === 'changed' || res.status === 'gone') {
          hasIssue = true;
          unresolved.push({ id: article.id, file: relPath, status: res.status, ref: item.ref, sha: baseSha });
        } else if (res.newRef !== item.ref) {
          edits.push({ start: item.innerStart, end: item.innerEnd, text: res.newRef });
        }
      }

      if (!hasIssue && article.verifiedAt?.shaSpan && article.verifiedAt?.dateSpan) {
        verifiedArticles.push(article.id);
        if (article.verifiedAt.sha !== headSha) {
          edits.push({ start: article.verifiedAt.shaSpan.start, end: article.verifiedAt.shaSpan.end, text: headSha });
        }
        if (article.verifiedAt.date !== date) {
          edits.push({ start: article.verifiedAt.dateSpan.start, end: article.verifiedAt.dateSpan.end, text: date });
        }
      }

      articleMeta.set(article.id, { filePath: relPath, startLine: article.startLine, oldSha });
    }

    if (write && edits.length > 0) {
      edits.sort((a, b) => b.start - a.start);
      let updated = source;
      for (const { start, end, text } of edits) {
        updated = updated.slice(0, start) + text + updated.slice(end);
      }
      writeFileSync(absPath, updated, 'utf8');
    }
  }

  let csvUpdated = 0;
  const csvAbs = resolve(root, INVENTORY_PATH);
  if (write && existsSync(csvAbs)) {
    const rawCsv = readFileSync(csvAbs, 'utf8');
    const eol = rawCsv.includes('\r\n') ? '\r\n' : '\n';
    const headerLine = rawCsv.replace(/^\uFEFF/, '').split(/\r?\n/, 1)[0];
    const headerNames = headerLine.split(',').map(h => h.replace(/^"|"$/g, '').replaceAll('""', '"'));
    const rows = parseCsv(rawCsv);
    for (const row of rows) {
      const meta = articleMeta.get(row.id);
      const src = row.source_evidence;
      if (!src) continue;
      if (src.startsWith(`${HELP_DIR}/`) && meta) {
        const expected = `${meta.filePath}:${meta.startLine}`;
        if (src !== expected) {
          row.source_evidence = expected;
          csvUpdated++;
        }
      } else if (meta?.oldSha) {
        const res = resolveEvidence(meta.oldSha, src);
        if ((res.status === 'moved' || res.status === 'unchanged') && res.newRef !== src) {
          row.source_evidence = res.newRef;
          csvUpdated++;
        }
      }
    }
    if (csvUpdated > 0) {
      writeFileSync(csvAbs, formatCsv(rows, headerNames), 'utf8');
    }
  }

  return { headSha, date, stats, verifiedArticles, unresolved, csvUpdated };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      write: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      root: { type: 'string' },
      target: { type: 'string', default: 'HEAD' },
      date: { type: 'string' },
    },
  });
  const root = values.root ? resolve(values.root) : fileURLToPath(new URL('../', import.meta.url));
  const result = runRemap({
    root,
    write: values.write,
    target: values.target,
    date: values.date ?? new Date().toISOString().slice(0, 10),
  });
  if (values.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const { unchanged, moved, changed, gone } = result.stats;
    const total = unchanged + moved + changed + gone;
    console.log(`KH evidence remap (${result.headSha}): ${total} total — unchanged: ${unchanged}, moved: ${moved}, changed: ${changed}, gone: ${gone}`);
    if (values.write) {
      console.log(`Updated ${result.verifiedArticles.length} articles verifiedAt, ${result.csvUpdated} CSV rows.`);
    }
  }
}
