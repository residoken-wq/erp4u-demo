import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { matchPath } from 'react-router-dom';
import { ACTION_COLUMN, PERMISSION_MODULES } from '../../../../../src/auth/permission-catalog.ts';
import { PackageKey } from '../../../config/packages.ts';
import { HELP_TOPICS } from '../helpTopicsData.ts';
import { CHANGELOG_DATA } from '../changelogData.ts';
import { KNOWLEDGE_MEDIA_LIST } from '../knowledgeMediaData.ts';
import { getHelpArticleRequest, helpArticlePath, resolveHelpTopic, searchHelpTopics } from '../../../utils/helpSearch.ts';
import { getHelpSectionAnchor, getHelpSections } from '../../../utils/helpToc.ts';

test('Knowledge Hub search finds warehouse setup and opening stock guides', () => {
    const context = {
        isPackageEnabled: (pkg: PackageKey) => pkg === PackageKey.INVENTORY,
        user: { permissions: [{ module_code: 'INVENTORY', can_view: true }] },
    };
    for (const query of ['tồn đầu kỳ', 'ton dau ky']) {
        const results = searchHelpTopics(HELP_TOPICS, query, context).map(article => article.id);
        assert.ok(results.includes('INV-004') && results.includes('FAQ-043'), query);
    }
    assert.ok(searchHelpTopics(HELP_TOPICS, 'danh mục kho', context).some(article => article.id === 'INV-001'));
});

const ids = new Set(HELP_TOPICS.map(topic => topic.id));

test('Knowledge Hub finds INV-023 for supplier returns and material returns', () => {
    const context = { isPackageEnabled: (pkg: PackageKey) => pkg === PackageKey.INVENTORY };
    for (const query of ['trả hàng nhà cung cấp', 'tra hang nha cung cap', 'hoàn NPL', 'hoan NPL']) {
        const results = searchHelpTopics(HELP_TOPICS, query, context);
        assert.ok(results.slice(0, 3).some(topic => topic.id === 'INV-023'), query);
    }
});
const packages = new Set(Object.values(PackageKey));
const permissionModules = new Set(PERMISSION_MODULES.map(module => module.code));
const permissionActions = new Set(Object.keys(ACTION_COLUMN));
const types = new Set(['howto', 'tutorial', 'reference', 'explanation', 'process', 'troubleshooting']);
const statuses = new Set(['draft', 'review', 'approved']);

test('Knowledge Hub search finds the production consumption and completion guides', () => {
    const context = {
        isPackageEnabled: (key: PackageKey) => key === PackageKey.PRODUCTION,
        user: { permissions: [{ module_code: 'PRODUCTION', can_view: true }] },
    };
    for (const [query, id] of [['tiêu hao', 'PRD-019'], ['hoàn tất lệnh', 'PRD-028']]) {
        assert.ok(searchHelpTopics(HELP_TOPICS, query, context).some(topic => topic.id === id), query);
    }
});
test('Knowledge Hub search finds the PFO QC and SO confirmation guides', () => {
    const context = {
        isPackageEnabled: (pkg: PackageKey) => pkg === PackageKey.PRODUCTION || pkg === PackageKey.SALES,
        user: { permissions: [
            { module_code: 'PRODUCTION', can_view: true, can_create: true },
            { module_code: 'SALES', can_view: true, can_update: true },
        ] },
    };
    for (const [query, id] of [
        ['qc đầu mẫu', 'PRD-023'],
        ['kiểm tra giữa công đoạn', 'PRD-024'],
        ['xác nhận đơn', 'SAL-008'],
    ]) {
        assert.ok(searchHelpTopics(HELP_TOPICS, query, context).some(topic => topic.id === id), query);
    }
});
const fullAccess = {
    isPackageEnabled: () => true,
    user: { permissions: PERMISSION_MODULES.map(({ code: module_code }) => ({
        module_code, can_view: true, can_create: true, can_update: true, can_delete: true,
    })) },
};
const helpRoute = '/help/:articleId?';
const appSource = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');

test('Knowledge Hub search finds stocktake and production order instructions', () => {
    const context = {
        isPackageEnabled: () => true,
        user: {
            permissions: ['INVENTORY', 'PRODUCTION'].map(module_code => ({
                module_code, can_view: true, can_create: true, can_update: true,
            })),
        },
    };
    for (const [query, articleId] of [
        ['kiểm kê', 'INV-021'],
        ['kiem ke', 'INV-021'],
        ['tạo lệnh sản xuất', 'PRD-015'],
    ]) {
        const results = searchHelpTopics(HELP_TOPICS, query, context);
        assert.ok(results.some(({ id }) => id === articleId), query);
    }
});

const routes = new Set(Array.from(appSource.matchAll(/\bpath="([^"]+)"/g), match => match[1]).flatMap(route => {
    // Route có tham số tuỳ chọn ở cuối (vd "/help/:articleId?") cũng khớp đường dẫn không có tham số đó
    const optional = route.match(/^(.*)\/:[^/]+\?$/);
    return optional ? [route, optional[1] || '/'] : [route];
}));

test('Finance help matches common cash ledger, period lock and credit queries', () => {
    const context = {
        isPackageEnabled: (pkg: PackageKey) => pkg === PackageKey.FINANCE,
        user: { permissions: [{ module_code: 'FINANCE', can_view: true }] },
    };
    const queries = [
        { query: 'sổ quỹ', expected: ['FIN-002', 'FAQ-050'] },
        { query: 'khoá kỳ', expected: ['FIN-022', 'FAQ-049'] },
        { query: 'khoa ky', expected: ['FIN-022', 'FAQ-049'] },
        { query: 'cấn trừ', expected: ['FIN-010'] },
    ];
    for (const { query, expected } of queries) {
        const matches = searchHelpTopics(HELP_TOPICS, query, context).map(({ id }) => id);
        for (const id of expected) {
            assert.ok(matches.includes(id), `${query}: missing ${id}`);
        }
    }
});

test('Knowledge Hub articles have unique IDs and legacy aliases', () => {
    assert.equal(ids.size, HELP_TOPICS.length, 'Duplicate article ID');
    const identifiers = new Set(ids);
    for (const { id, legacyId } of HELP_TOPICS) {
        assert.ok(id.trim(), 'Empty article ID');
        if (legacyId !== undefined) {
            assert.ok(legacyId.trim() && !identifiers.has(legacyId), 'Invalid or duplicate alias: ' + legacyId);
            identifiers.add(legacyId);
        }
    }
});

test('The app help route redirects all legacy path and query URLs to the canonical article', () => {
    assert.match(appSource, /<Route path="\/help\/:articleId\?"[^\n]*<HelpPage\b/);
    for (const { id, legacyId } of HELP_TOPICS) {
        const canonical = helpArticlePath(id);
        const urls = [`/help?article=${encodeURIComponent(id)}`];
        if (legacyId) urls.push(helpArticlePath(legacyId), `/help?article=${encodeURIComponent(legacyId)}`);
        for (const url of [...urls, canonical]) {
            const { pathname, search, hash } = new URL(url + '#help-step-1', 'https://example.com');
            const match = matchPath(helpRoute, pathname);
            assert.ok(match, url);
            const request = getHelpArticleRequest(HELP_TOPICS, match.params.articleId, search, hash, fullAccess);
            assert.equal(request.topic?.id, id, url);
            assert.equal(request.redirect, url === canonical ? undefined : canonical + hash, url);
        }
    }
});

test('The real article steps produce ordered, unique TOC targets and resolve legacy fragments', () => {
    const anchors = new Set<string>();
    for (const topic of HELP_TOPICS) {
        const sections = getHelpSections(topic);
        assert.deepEqual(sections.map(({ step }) => step), topic.steps ?? [], topic.id);
        for (const [index, { anchor }] of sections.entries()) {
            assert.ok(!anchors.has(anchor), 'Duplicate anchor: ' + anchor);
            anchors.add(anchor);
            assert.equal(getHelpSectionAnchor(topic, '#' + encodeURIComponent(anchor)), anchor);
            assert.equal(getHelpSectionAnchor(topic, '#help-step-' + (index + 1)), anchor);
        }
        assert.equal(getHelpSectionAnchor(topic, '#help-step-' + (sections.length + 1)), undefined);
    }
    assert.ok(anchors.size > 0);
});

function assertConcreteRoute(url: string, id: string) {
    const { pathname, search, hash } = new URL(url, 'https://example.com');
    assert.ok(url.startsWith('/') && !url.startsWith('//') && !pathname.split('/').some(segment => /^[:*]/.test(segment)),
        id + ': expected concrete route ' + url);
    assert.ok(Array.from(routes).some(route => route !== '*' && matchPath(route, pathname)),
        id + ': unknown route ' + url);
    const help = matchPath(helpRoute, pathname);
    if (help) {
        const request = getHelpArticleRequest(HELP_TOPICS, help.params.articleId, search, hash, fullAccess);
        assert.ok(request.requestedId === null || request.topic, id + ': unknown article in ' + url);
    }
}

test('Knowledge Hub article metadata, related IDs and routes are valid', () => {
    for (const article of HELP_TOPICS) {
        const { id, status, type, audience, evidence, verifiedAt, related, deepLink } = article;
        if (status !== undefined) {
            assert.ok(statuses.has(status), id + ': invalid status');
            assert.ok(type && types.has(type), id + ': missing or invalid type');
            assert.ok(article.packages?.length, id + ': missing packages');
            assert.ok(Array.isArray(article.permissions), id + ': missing permissions');
            assert.ok(audience?.length && audience.every(role => role.trim()), id + ': missing audience');
            assert.match(verifiedAt?.sha ?? '', /^[a-f0-9]{7,40}$/i, id + ': invalid verified SHA');
            assert.match(verifiedAt?.date ?? '', /^\d{4}-\d{2}-\d{2}$/, id + ': invalid verified date');
            assert.ok(evidence?.length, id + ': missing evidence');
            assert.ok(Array.isArray(related), id + ': missing related');
        }
        for (const reference of evidence ?? []) {
            assert.match(reference, /^[^:]+:[1-9]\d*$/, id + ': invalid evidence reference');
        }
        for (const key of article.packages ?? []) {
            assert.ok(packages.has(key), id + ': unknown package ' + key);
        }
        for (const { module, orModule, action } of article.permissions ?? []) {
            assert.ok(permissionModules.has(module), id + ': unknown permission module ' + module);
            if (orModule !== undefined) {
                assert.ok(permissionModules.has(orModule), id + ': unknown alternative permission module ' + orModule);
                assert.notEqual(orModule, module, id + ': duplicate permission module');
            }
            assert.ok(permissionActions.has(action), id + ': unknown permission action ' + action);
        }
        for (const link of related ?? []) {
            assert.ok(ids.has(link), id + ': unknown related article ' + link);
        }
        for (const link of article.relatedTopics ?? []) {
            assert.ok(resolveHelpTopic(HELP_TOPICS, link, fullAccess), id + ': unknown related article ' + link);
        }
        if (deepLink) {
            const path = deepLink.path.replace(/(:[^/]+)\?(?=\/|$)/g, '$1').split(/[?#]/, 1)[0];
            if (path.split('/').some(segment => /^[:*]/.test(segment))) {
                assert.ok(routes.has(path) || routes.has(deepLink.path), id + ': unknown route ' + deepLink.path);
                assert.ok(deepLink.fallbackPath, id + ': parameterized route requires a concrete fallback');
            } else {
                assertConcreteRoute(deepLink.path, id);
            }
            if (deepLink.fallbackPath) assertConcreteRoute(deepLink.fallbackPath, id);
        }
    }
});

test('Media and changelog links point to existing articles and concrete routes', () => {
    for (const { id, topicId, deepLink } of KNOWLEDGE_MEDIA_LIST) {
        if (topicId) assert.ok(resolveHelpTopic(HELP_TOPICS, topicId, fullAccess), id + ': unknown article ' + topicId);
        if (deepLink) assertConcreteRoute(deepLink.path, id);
    }
    for (const { id, modules } of CHANGELOG_DATA) {
        for (const { deepLink } of modules) {
            if (deepLink) assertConcreteRoute(deepLink.path, id);
        }
    }
});

function readKnowledgeCsv(filename: string) {
    const source = readFileSync(new URL('../../../../../docs/knowledge-hub/' + filename, import.meta.url), 'utf8');
    // Quoted fields may contain commas and line breaks. A doubled quote encodes one quote.
    const field = /(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/y;
    const records: { line: number; cells: string[] }[] = [];
    let line = 1;
    while (field.lastIndex < source.length) {
        const record = { line, cells: [] as string[] };
        let delimiter: string;
        do {
            const match = field.exec(source);
            assert.ok(match, filename + ':' + line + ': malformed CSV field');
            record.cells.push(match[1]?.replace(/""/g, '"') ?? match[2]);
            delimiter = match[3];
            line += (match[0].match(/\n/g) ?? []).length;
        } while (delimiter === ',');
        records.push(record);
    }

    const [header, ...rows] = records;
    assert.ok(header, filename + ': missing header');
    const seenIds = new Set<string>();
    for (const { line, cells } of rows) {
        const location = filename + ':' + line;
        assert.equal(cells.length, header.cells.length, location + ': wrong number of columns');
        const id = cells[0].trim();
        assert.ok(id, location + ': empty ID');
        assert.ok(!seenIds.has(id), location + ': duplicate ID ' + id);
        seenIds.add(id);
    }
    return { header: header.cells, rows, seenIds };
}

test('Knowledge Hub inventory covers articles with editorial status', t => {
    const { seenIds } = readKnowledgeCsv('article-inventory.csv');
    const missing = HELP_TOPICS.filter(({ id, status }) => status && !seenIds.has(id));
    for (const { id, status } of missing) {
        if (status === 'draft') t.diagnostic('Inventory is missing draft article ' + id);
    }
    assert.deepEqual(
        missing.filter(({ status }) => status === 'review' || status === 'approved').map(({ id }) => id),
        [],
        'Inventory is missing review or approved articles',
    );
});

test('Knowledge Hub coverage matrix has valid gap statuses and article references', () => {
    const { header, rows } = readKnowledgeCsv('coverage-matrix.csv');
    const gapStatusColumn = header.indexOf('gap_status');
    const articleIdsColumn = header.indexOf('article_ids');
    assert.ok(gapStatusColumn >= 0 && articleIdsColumn >= 0, 'Coverage matrix is missing required columns');
    const gapStatuses = new Set([
        'existing-unverified', 'cloud-only', 'unsupported', 'review', 'missing', 'unsupported-or-unknown', 'deferred-p1', 'deferred-p2',
    ]);
    const articleIdentifiers = new Set(HELP_TOPICS.flatMap(({ id, legacyId }) => legacyId ? [id, legacyId] : [id]));
    const errors: string[] = [];
    for (const { cells } of rows) {
        const gapStatus = cells[gapStatusColumn];
        if (!gapStatuses.has(gapStatus)) errors.push(cells[0] + ': invalid gap_status ' + gapStatus);
        if (!cells[articleIdsColumn].trim()) continue;
        for (const articleId of cells[articleIdsColumn].split(';').map(id => id.trim())) {
            if (!articleIdentifiers.has(articleId)) errors.push(cells[0] + ': unknown article ID ' + articleId);
        }
    }
    assert.deepEqual(errors, []);
});
