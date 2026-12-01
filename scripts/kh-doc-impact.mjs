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

function findImpactedArticles(source, changed) {
  const matches = [...source.matchAll(/^([ \t]+)id:[ \t]*['"]([^'"\r\n]+)['"]/gm)];
  return matches.flatMap((match, index) => {
    const [, indent, id] = match;
    const block = source.slice(match.index, matches[index + 1]?.index);
    const evidence = new RegExp('^' + indent + 'evidence:[ \\t]*\\[([^\\]]*)\\]', 'm').exec(block)?.[1];
    if (!evidence) return [];

    const paths = [...evidence.matchAll(quoted)].map(([, single, double]) =>
      normalize((single ?? double).replace(/:\d+(?:[-–]\d+)?$/, '')),
    );
    const files = [...new Set(paths.filter(path => !path.startsWith('erp4u-cloud/') && changed.has(path)))];
    return files.length ? [{
      id,
      title: articleField(block, 'title', indent) ?? id,
      status: articleField(block, 'status', indent) ?? 'không rõ',
      files,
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
    options: { files: { type: 'string' }, body: { type: 'string' } },
  });
  const changed = new Set(readFileSync(values.files ?? 0, 'utf8').split(/\r?\n/).map(normalize).filter(Boolean));
  const body = values.body === undefined ? '' : readFileSync(values.body, 'utf8');
  const sources = [topics, ...readdirSync(articlesDir).filter(file => file.endsWith('.ts')).sort()
    .map(file => articlesDir + file)];
  const affectedSources = sources.map(source => ({
    source,
    articles: findImpactedArticles(readFileSync(source, 'utf8'), changed),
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
