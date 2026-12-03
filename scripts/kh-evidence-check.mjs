import { readFileSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadArticles } from './kh-manifest.mjs';

function inside(root, path) {
  const name = relative(root, path);
  return name && !isAbsolute(name) && !/^\.\.(?:[\\/]|$)/.test(name);
}

export function checkEvidence(root, articles) {
  root = realpathSync.native(root);
  const files = new Map();
  return articles.map(({ id, evidence = [] }) => {
    const errors = [];
    for (const reference of evidence) {
      const match = /^([^:]+):([1-9]\d*)$/.exec(reference);
      if (!match) {
        errors.push(`${reference}: expected path:positive-line`);
        continue;
      }
      const [, path, line] = match;
      const absolute = resolve(root, path);
      if (isAbsolute(path) || !inside(root, absolute)) {
        errors.push(`${reference}: expected a worktree-relative path`);
        continue;
      }
      if (!files.has(absolute)) {
        try {
          const target = realpathSync.native(absolute);
          if (!inside(root, target)) throw new Error('target is outside the worktree');
          if (!statSync(target).isFile()) throw new Error('target is not a file');
          const source = readFileSync(target, 'utf8');
          files.set(absolute, source ? source.replace(/(?:\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length : 0);
        } catch (error) {
          files.set(absolute, error.code ?? error.message);
        }
      }
      const result = files.get(absolute);
      if (typeof result === 'string') errors.push(`${reference}: ${result}`);
      else if (Number(line) > result) errors.push(`${reference}: file has ${result} lines`);
    }
    return { id, total: evidence.length, errors };
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const results = checkEvidence(root, loadArticles(root, { includeEvidence: true }));
  let invalid = 0;
  let total = 0;
  for (const { id, total: count, errors } of results) {
    console.log(`${id}: ${count - errors.length}/${count} valid`);
    for (const error of errors) console.log(`  ${error}`);
    invalid += errors.length;
    total += count;
  }
  console.log(`KH evidence: ${results.length} articles, ${total - invalid}/${total} valid, ${invalid} errors.`);
  if (invalid) process.exitCode = 1;
}
