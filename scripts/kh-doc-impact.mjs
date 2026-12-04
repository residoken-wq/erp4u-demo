import { readFileSync, readdirSync } from 'node:fs';
import { parseArgs } from 'node:util';

const help = 'frontend/src/data/help/';
const topics = help + 'helpTopicsData.ts';
const articlesDir = help + 'articles/';
const quoted = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g;
const normalize = path => path.trim().replaceAll('\\', '/').replace(/^\.\//, '');

function articleField(block, field, indent) {
  const value = new RegExp('^' + indent + field + ':[ \\t]*(.*)', 'm').exec(block)?.[1];
  const match = value?.matchAll(quoted).next().value;
  return (match?.[1] ?? match?.[2])?.replace(/\\(['"\\])/g, '$1');
}

function diffPath(value) {
  const path = value.trim();
  if (path.startsWith('"') && path.endsWith('"')) {
    // Git quotes unusual paths and may encode UTF-8 bytes as octal escapes.
    const bytes = path.slice(1, -1).replace(/\\([0-7]{3}|["\\abfnrtv])|[^\\]+/g, (part, escape) => {
      if (!escape) return Buffer.from(part).toString('latin1');
      if (escape.length === 3) return String.fromCharCode(Number.parseInt(escape, 8));
      return { a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v' }[escape] ?? escape;
    });
    return Buffer.from(bytes, 'latin1').toString('utf8');
  }
  return path;
}

function readDiff(diff) {
  const changed = new Map();
  for (const section of diff.split(/^diff --git /m).slice(1)) {
    const [header, ...hunks] = section.split(/^(?=@@ )/m);
    const oldPath = /^--- (.+)$/m.exec(header)?.[1];
    const newPath = /^\+\+\+ (.+)$/m.exec(header)?.[1];
    const renamedFrom = /^rename from (.+)$/m.exec(header)?.[1];
    const renamedTo = /^rename to (.+)$/m.exec(header)?.[1];
    const samePath = /^(?:"a\/(.+)" "b\/\1"|a\/(.+) b\/\2)\r?\n/.exec(header);
    const fallback = samePath && (samePath[1] ? `"a/${samePath[1]}"` : 'a/' + samePath[2]);
    const paths = renamedFrom && renamedTo
      ? [diffPath(renamedFrom), diffPath(renamedTo)]
      : [oldPath, newPath, fallback].filter(path => path && path !== '/dev/null')
        .map(path => diffPath(path).slice(2));
    const ranges = hunks.flatMap(hunk => {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(hunk);
      if (!match) return [];
      const [, oldStart, oldCount = '1', newStart, newCount = '1'] = match;
      return [[+oldStart, +oldCount], [+newStart, +newCount]]
        .filter(([, count]) => count > 0)
        .map(([start, count]) => [start, start + count - 1]);
    });
    const wholeFile = Boolean(renamedFrom || newPath === '/dev/null' ||
      /^deleted file mode /m.test(header) || !ranges.length);
    for (const path of new Set(paths.map(normalize))) {
      const previous = changed.get(path);
      changed.set(path, {
        wholeFile: wholeFile || previous?.wholeFile,
        ranges: [...(previous?.ranges ?? []), ...ranges],
      });
    }
  }
  return changed;
}

function findImpactedArticles(source, changed, window) {
  const matches = [...source.matchAll(/^([ \t]+)id:[ \t]*['"]([^'"\r\n]+)['"]/gm)];
  return matches.flatMap((match, index) => {
    const [, indent, id] = match;
    const block = source.slice(match.index, matches[index + 1]?.index);
    const evidence = new RegExp('^' + indent + 'evidence:[ \\t]*\\[([^\\]]*)\\]', 'm').exec(block)?.[1];
    if (!evidence) return [];

    const files = new Set();
    for (const [, single, double] of evidence.matchAll(quoted)) {
      const reference = (single ?? double).trim();
      const location = /:(\d+)(?:[-–](\d+))?$/.exec(reference);
      const path = normalize(location ? reference.slice(0, location.index) : reference);
      const change = changed.get(path);
      if (!change || path.startsWith('erp4u-cloud/')) continue;
      if (location && !change.wholeFile) {
        const start = Number(location[1]);
        const end = Number(location[2] ?? location[1]);
        if (!change.ranges.some(([first, last]) => first <= end + window && last >= start - window)) continue;
      }
      files.add(path + (location?.[0] ?? ''));
    }
    return files.size ? [{
      id,
      title: articleField(block, 'title', indent) ?? id,
      status: articleField(block, 'status', indent) ?? 'không rõ',
      files: [...files],
    }] : [];
  });
}

function hasWaiver(body) {
  return body.split(/\r?\n/).some(line => {
    const reason = /^[ \t]*docs-impact:[ \t]*none[ \t]+—[ \t]*(.*)$/.exec(line)?.[1].trim();
    return reason && [...reason].length >= 10;
  });
}

function main() {
  const { values } = parseArgs({
    options: {
      files: { type: 'string' },
      body: { type: 'string' },
      diff: { type: 'string' },
      window: { type: 'string', default: '5' },
    },
  });
  const window = Number(values.window);
  if (!/^\d+$/.test(values.window) || !Number.isSafeInteger(window)) {
    throw new Error('--window phải là số nguyên không âm');
  }
  const changed = values.diff === undefined
    ? new Map(readFileSync(values.files ?? 0, 'utf8').split(/\r?\n/).map(normalize).filter(Boolean)
      .map(path => [path, { wholeFile: true }]))
    : readDiff(readFileSync(values.diff, 'utf8'));
  const body = values.body === undefined ? '' : readFileSync(values.body, 'utf8');
  const sources = [topics, ...readdirSync(articlesDir).filter(file => file.endsWith('.ts')).sort()
    .map(file => articlesDir + file)];
  const affectedSources = sources.map(source => ({
    source,
    articles: findImpactedArticles(readFileSync(source, 'utf8'), changed, window),
  })).filter(({ articles }) => articles.length);
  const impacted = affectedSources.flatMap(({ articles }) => articles);

  if (!impacted.length) {
    console.log('OK: Không có bài hướng dẫn bị ảnh hưởng.');
    return;
  }

  console.log(impacted.length + ' bài hướng dẫn có thể bị ảnh hưởng:');
  for (const { id, title, status, files } of impacted) {
    console.log('- ' + id + ' — ' + title + ' (' + status + '): ' + files.join(', '));
  }

  if (hasWaiver(body)) {
    console.log('OK: Mô tả PR có lý do miễn kiểm tra hợp lệ.');
  } else if (affectedSources.every(({ source }) => changed.has(source))) {
    console.log('OK: PR đã sửa các file chứa bài hướng dẫn bị ảnh hưởng.');
  } else {
    console.log('Hãy rà soát các bài trên và cập nhật bài hoặc ghi lý do miễn kiểm tra trong mô tả PR.');
    process.exitCode = 1;
  }
}

main();
