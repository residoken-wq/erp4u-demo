import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const prefixes = 'GS COR SAL INV PRD FIN HR DES PJT MKT WEB AI ADM GLO BP FAQ ROLE IND'.split(' ');
const statuses = ['draft', 'review', 'approved', 'không trạng thái'];
const exclusions = ['unsupported', 'cloud-only', 'deferred'];
const pilots = ['GS-001', 'SAL-006', 'PRD-001'];
const docs = 'docs/knowledge-hub';

export function parseCsv(source, onInvalidRow) {
  source = source.replace(/^\uFEFF/, '');
  const fieldPattern = /("(?:[^"]|"")*"|[^",\r\n]*)(,|\r?\n|$)/y;
  const records = [];
  let row = [];
  while (fieldPattern.lastIndex < source.length || row.length) {
    const match = fieldPattern.exec(source);
    if (!match) throw new Error('Trường CSV không hợp lệ');
    const [, field, separator] = match;
    row.push(field.startsWith('"') ? field.slice(1, -1).replaceAll('""', '"') : field);
    if (separator !== ',') {
      records.push(row);
      row = [];
    }
  }
  const header = records.shift();
  if (!header || new Set(header).size !== header.length) throw new Error('Tiêu đề CSV không hợp lệ');
  return records.flatMap((row, index) => {
    if (row.length !== header.length) {
      if (!onInvalidRow) throw new Error(`Dòng CSV ${index + 2}: ${row.length} cột, cần ${header.length}`);
      onInvalidRow(index + 2);
      return [];
    }
    return [Object.fromEntries(header.map((name, index) => [name, row[index]]))];
  });
}

// Read literal HelpTopic arrays without importing TypeScript or executing article text.
export function parseArticles(source, { includeEvidence = false } = {}) {
  const tokens = [...source.matchAll(/\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|[\w$]+|[^\s]/g)]
    .map(([token]) => token);
  const articles = [];
  const stack = [];
  let article;
  let readingEvidence = false;
  for (const [index, token] of tokens.entries()) {
    if (token.startsWith('//') || token.startsWith('/*')) {
      if (article) article.missingScreenshots += [...token.matchAll(/TODO\(KH-014 screenshot\)/g)].length;
      continue;
    }
    const next = tokens[index + 1];
    if (includeEvidence && article && stack.length === 2 && token === 'evidence' && next === ':') {
      if (tokens[index + 2] !== '[') throw new Error('Expected literal evidence array');
      article.evidence = [];
      readingEvidence = true;
    } else if (readingEvidence && stack.length === 3) {
      if (token === ']') readingEvidence = false;
      else if (token !== ',') {
        if (!/^(['"])[\s\S]*\1$/.test(token)) throw new Error('Expected literal evidence reference');
        article.evidence.push(token.slice(1, -1));
      }
    }
    if (article && next === ':') {
      const literal = tokens[index + 2];
      const value = /^(['"`])[\s\S]*\1$/.test(literal ?? '') ? literal.slice(1, -1) : '';
      if (stack.length === 2 && (token === 'id' || token === 'status')) article[token] = value;
      if (token === 'image' && value) article.hasImage = true;
    }
    if (['[', '{', '('].includes(token)) {
      if (token === '{' && stack.length === 1 && stack[0] === '[') {
        article = { status: '', missingScreenshots: 0, hasImage: false };
      }
      stack.push(token);
    }
    if ([']', '}', ')'].includes(token)) {
      stack.pop();
      if (token === '}' && stack.length === 1 && article) {
        if (article.id) articles.push(article);
        article = undefined;
      }
    }
  }
  return articles;
}

export function buildManifest(articles, coverage, inventory, { date, sha }) {
  const byId = new Map(articles.map(article => [article.id, article]));
  if (byId.size !== articles.length) throw new Error('ID bài viết bị trùng');
  if (!articles.length) throw new Error('Không tìm thấy bài viết');
  const inventoryIds = new Set(inventory.map(row => row.id));
  const byPrefix = Object.fromEntries([...prefixes, 'khác'].map(prefix =>
    [prefix, Object.fromEntries(statuses.map(status => [status, 0]))]));
  for (const { id, status } of articles) {
    const prefix = /^([A-Z]+)-/.exec(id)?.[1];
    byPrefix[prefixes.includes(prefix) ? prefix : 'khác'][statuses.includes(status) ? status : statuses[3]]++;
  }
  const countImages = items => ({
    missing: items.reduce((total, article) => total + article.missingScreenshots, 0),
    articlesWithImage: items.filter(article => article.hasImage).length,
  });
  const mappedIds = row => [...new Set([row.article_ids, row.accepted_article_ids]
    .flatMap(ids => ids?.split(';') ?? []).map(id => id.trim()).filter(Boolean))];
  const phases = {};
  const gates = {
    G1: {
      articles: pilots.filter(id => byId.has(id)).length,
      approved: pilots.filter(id => byId.get(id)?.status === 'approved').length,
      pending: pilots.filter(id => byId.get(id)?.status !== 'approved'),
      ...countImages(pilots.map(id => byId.get(id)).filter(Boolean)),
    },
  };
  for (const phase of ['P0', 'P1', 'P2']) {
    const rows = coverage.filter(row => row.priority === phase);
    const included = rows.filter(row => !exclusions.includes(row.gap_status));
    const covered = included.filter(row => mappedIds(row)
      .some(id => ['review', 'approved'].includes(byId.get(id)?.status))).length;
    phases[phase] = {
      covered,
      total: included.length,
      percentage: included.length ? Number((100 * covered / included.length).toFixed(2)) : null,
      excluded: Object.fromEntries(exclusions.map(reason =>
        [reason, rows.filter(row => row.gap_status === reason).map(row => row.candidate_id)])),
      unknown: included.filter(row => row.gap_status.includes('unknown')).map(row => row.candidate_id),
    };
    if (phase === 'P2') continue;
    const ids = new Set(included.flatMap(mappedIds));
    const items = [...ids].map(id => byId.get(id)).filter(Boolean);
    gates[phase === 'P0' ? 'KH-027' : 'KH-036'] = {
      articles: items.length,
      approved: items.filter(article => article.status === 'approved').length,
      pending: included.filter(row => !mappedIds(row).some(id => byId.get(id)?.status === 'approved'))
        .map(row => row.candidate_id),
      ...countImages(items),
    };
  }
  return {
    date, sha, totalArticles: articles.length, byPrefix, phases, screenshots: countImages(articles), gates,
    inventory: {
      total: inventory.length,
      invalidRows: [],
      sourceOnly: articles.map(article => article.id).filter(id => !inventoryIds.has(id)),
      inventoryOnly: [...inventoryIds].filter(id => !byId.has(id)),
    },
  };
}

export function renderMarkdown(manifest) {
  const { date, sha, totalArticles, byPrefix, phases, screenshots, gates, inventory } = manifest;
  const list = ids => ids.length ? ids.join(', ') : 'Không có';
  return [
    '# Bản kê phát hành Knowledge Hub',
    '',
    `- Ngày (UTC): ${date}`,
    `- SHA: ${sha ?? 'Chưa cung cấp'}`,
    `- Tổng số bài: ${totalArticles}`,
    `- Ảnh còn thiếu: ${screenshots.missing}`,
    `- Bài có trường image: ${screenshots.articlesWithImage}`,
    '',
    '## Số bài theo tiền tố và trạng thái',
    '',
    `| Tiền tố | ${statuses.join(' | ')} |`,
    '| --- | ---: | ---: | ---: | ---: |',
    ...Object.entries(byPrefix).map(([prefix, counts]) => `| ${prefix} | ${Object.values(counts).join(' | ')} |`),
    '',
    '## Độ phủ ứng viên',
    '',
    'Một ứng viên trong phạm vi được tính phủ khi ít nhất một bài được ánh xạ có trạng thái review hoặc approved trong mã nguồn.',
    '',
    '| Phase | Đã phủ | Trong phạm vi | Tỷ lệ |',
    '| --- | ---: | ---: | ---: |',
    ...Object.entries(phases).map(([phase, { covered, total, percentage }]) =>
      `| ${phase} | ${covered} | ${total} | ${percentage === null ? '—' : percentage + '%'} |`),
    '',
    '### Ứng viên loại khỏi mẫu số',
    '',
    ...Object.entries(phases).flatMap(([phase, { excluded }]) => Object.entries(excluded)
      .map(([reason, ids]) => `- ${phase} · ${reason} (${ids.length}): ${list(ids)}`)),
    '',
    '### Ứng viên chưa xác định, vẫn tính trong mẫu số',
    '',
    ...Object.entries(phases).map(([phase, { unknown }]) => `- ${phase} (${unknown.length}): ${list(unknown)}`),
    '',
    '## Điều kiện còn thiếu cho từng gate',
    '',
    ...Object.entries(gates).flatMap(([gate, item]) => [
      `### ${gate}`,
      '',
      `- ${item.articles} bài trong mã nguồn, ${item.approved} bài approved, thiếu ${item.missing} ảnh.`,
      gate === 'G1'
        ? `- ${item.pending.length} bài pilot chưa approved: ${list(item.pending)}.`
        : `- ${item.pending.length} ứng viên chưa có bài approved: ${list(item.pending)}.`,
      '',
    ]),
    'G1 còn cần bằng chứng nghiệm thu nền tảng và pilot. KH-027 cần phê duyệt các ngoại lệ P0. KH-036 cần bằng chứng xác minh các tính năng trong phạm vi và quyết định của Owner cho các mục hoãn.',
    '',
    '## Đối chiếu danh mục',
    '',
    `- Số bản ghi hợp lệ trong article-inventory.csv: ${inventory.total}`,
    `- Bản ghi sai số cột đã bỏ qua: ${list(inventory.invalidRows)}`,
    `- Chỉ có trong mã nguồn (${inventory.sourceOnly.length}): ${list(inventory.sourceOnly)}`,
    `- Chỉ có trong danh mục (${inventory.inventoryOnly.length}): ${list(inventory.inventoryOnly)}`,
    '',
  ].join('\n');
}

export function loadArticles(root, options) {
  const help = 'frontend/src/data/help';
  const read = path => readFileSync(resolve(root, path), 'utf8');
  const files = [`${help}/helpTopicsData.ts`, ...readdirSync(resolve(root, help, 'articles'))
    .filter(name => name.endsWith('.ts')).sort().map(name => `${help}/articles/${name}`)];
  return files.flatMap(file => parseArticles(read(file), options));
}

export function loadManifest(root, metadata) {
  const read = path => readFileSync(resolve(root, path), 'utf8');
  const invalidRows = [];
  const inventory = parseCsv(read(`${docs}/article-inventory.csv`), row => invalidRows.push(row));
  const manifest = buildManifest(loadArticles(root),
    parseCsv(read(`${docs}/coverage-matrix.csv`)), inventory, metadata);
  manifest.inventory.invalidRows = invalidRows;
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { sha: { type: 'string' }, json: { type: 'boolean' } } });
  if (values.sha !== undefined && !/^[a-f\d]{7,64}$/i.test(values.sha)) {
    throw new Error('--sha phải là SHA dạng hex (7–64 ký tự)');
  }
  const root = fileURLToPath(new URL('../', import.meta.url));
  const manifest = loadManifest(root, { date: new Date().toISOString().slice(0, 10), sha: values.sha ?? null });
  if (values.json) {
    console.log(JSON.stringify(manifest, null, 2));
  } else {
    writeFileSync(resolve(root, docs, 'RELEASE-MANIFEST.md'), renderMarkdown(manifest));
  }
}
