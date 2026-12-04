import { readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';

const root = process.cwd();
const docs = 'docs/knowledge-hub/';
const read = path => readFileSync(resolve(root, path), 'utf8').replace(/^\uFEFF/, '');

function readCsv(name) {
  const content = read(docs + name);
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const character = content[i];
    if (character === '"' && quoted && content[i + 1] === '"') {
      value += '"';
      i++;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && character === ',') {
      row.push(value);
      value = '';
    } else if (!quoted && character === '\n') {
      rows.push([...row, value.replace(/\r$/, '')]);
      row = [];
      value = '';
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error(name + ' has an unterminated field');
  if (row.length || value) rows.push([...row, value]);
  const header = rows.shift();
  if (!header || new Set(header).size !== header.length) throw new Error(name + ' has an invalid header');
  return rows.map((columns, index) => {
    if (columns.length !== header.length) throw new Error(name + ' has invalid columns at row ' + (index + 2));
    return Object.fromEntries(header.map((field, i) => [field, columns[i]]));
  });
}

function assertInside(base, path, evidence) {
  const fromBase = relative(base, path);
  if (!fromBase || isAbsolute(fromBase) || /^\.\.(?:[\\/]|$)/.test(fromBase)) {
    throw new Error('Evidence is outside the worktree: ' + evidence);
  }
}

function validate() {
  const registry = JSON.parse(read(docs + 'feature-registry.json'));
  if (!Array.isArray(registry)) throw new Error('Expected a feature registry array');
  const featureIds = new Set();
  const fileLengths = new Map();
  let references = 0;
  for (const { feature_id: id, source_evidence: evidence } of registry) {
    if (typeof id !== 'string' || !id || featureIds.has(id)) throw new Error('Invalid or duplicate feature_id: ' + id);
    featureIds.add(id);
    if (!Array.isArray(evidence)) throw new Error('Expected source_evidence array for ' + id);
    for (const reference of evidence) {
      const match = typeof reference === 'string' && /^([^:]+):([1-9]\d*)$/.exec(reference);
      if (!match || isAbsolute(match[1])) throw new Error('Expected relative path:line for ' + id + ': ' + reference);
      const [, path, line] = match;
      const absolutePath = resolve(root, path);
      assertInside(root, absolutePath, reference);
      if (!fileLengths.has(path)) {
        // realpathSync.native avoids Node's ancestor-by-ancestor JS resolution on Windows.
        assertInside(realpathSync.native(root), realpathSync.native(absolutePath), reference);
        const source = read(path);
        fileLengths.set(path, source ? source.replace(/\r?\n$/, '').split(/\r?\n/).length : 0);
      }
      if (Number(line) > fileLengths.get(path)) throw new Error('Evidence line is out of range: ' + reference);
      references++;
    }
  }

  const inventory = readCsv('article-inventory.csv');
  const articleIds = new Set(inventory.map(row => row.id));
  if (articleIds.size !== inventory.length || articleIds.has('') || articleIds.has(undefined)) {
    throw new Error('Invalid or duplicate article ID');
  }
  const coverage = readCsv('coverage-matrix.csv');
  for (const row of coverage) {
    for (const field of ['article_ids', 'accepted_article_ids', 'feature_ids']) {
      if (typeof row[field] !== 'string') throw new Error('Missing coverage column: ' + field);
      const knownIds = field === 'feature_ids' ? featureIds : articleIds;
      for (const id of row[field].split(';').filter(Boolean)) {
        if (!knownIds.has(id)) throw new Error('Unknown ID ' + id + ' in ' + row.candidate_id);
      }
    }
  }
  console.log('KH validation: ' + featureIds.size + ' features, ' + references + ' source references, '
    + articleIds.size + ' articles, ' + coverage.length + ' coverage rows.');
}

try {
  validate();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
