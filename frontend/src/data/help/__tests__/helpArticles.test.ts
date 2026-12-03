import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTION_COLUMN, PERMISSION_MODULES } from '../../../../../src/auth/permission-catalog.ts';
import { PackageKey } from '../../../config/packages.ts';
import { searchHelpTopics } from '../../../utils/helpSearch.ts';
import { HELP_TOPICS } from '../helpTopicsData.ts';

const ids = new Set(HELP_TOPICS.map(topic => topic.id));
const packages = new Set(Object.values(PackageKey));
const permissionModules = new Set(PERMISSION_MODULES.map(module => module.code));
const permissionActions = new Set(Object.keys(ACTION_COLUMN));
const types = new Set(['howto', 'tutorial', 'reference', 'explanation', 'process', 'troubleshooting']);
const statuses = new Set(['draft', 'review', 'approved']);
const appSource = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');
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
        for (const { module, action } of article.permissions ?? []) {
            assert.ok(permissionModules.has(module), id + ': unknown permission module ' + module);
            assert.ok(permissionActions.has(action), id + ': unknown permission action ' + action);
        }
        for (const link of related ?? []) {
            assert.ok(ids.has(link), id + ': unknown related article ' + link);
        }
        if (deepLink) {
            const path = deepLink.path.split(/[?#]/, 1)[0];
            assert.ok(routes.has(path), id + ': unknown route ' + deepLink.path);
            if (path.split('/').some(segment => segment.startsWith(':'))) {
                const fallback = deepLink.fallbackPath?.split(/[?#]/, 1)[0];
                assert.ok(fallback && routes.has(fallback) && !fallback.split('/').some(segment => segment.startsWith(':')),
                    id + ': parameterized route requires a concrete fallback');
            }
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
