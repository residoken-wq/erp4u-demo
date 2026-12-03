import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { ACTION_COLUMN } from '../../../../src/auth/permission-catalog.ts';
import { PackageKey } from '../../config/packages.ts';
import { HELP_TOPICS } from '../../data/help/helpTopicsData.ts';
import { KNOWLEDGE_MEDIA_LIST } from '../../data/help/knowledgeMediaData.ts';
import type { HelpTopic } from '../../data/help/types.ts';
import { resolveHelpTopic, searchHelpTopics, searchKnowledgeMedia, type HelpSearchContext } from '../helpSearch.ts';

// Resolve the backend's extensionless import when loading the real templates in Node.
const templateUrl = new URL('../../../../src/auth/default-group-templates.ts', import.meta.url);
const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
        return nextResolve(
            context.parentURL === templateUrl.href && specifier === './permission-catalog'
                ? './permission-catalog.ts'
                : specifier,
            context
        );
    },
});
const { DEFAULT_GROUP_TEMPLATES } = await import('../../../../src/auth/default-group-templates.ts')
    .finally(() => hooks.deregister());

const allPackages = Object.values(PackageKey);
function contextFor(role: string, packages = allPackages): HelpSearchContext {
    const group = DEFAULT_GROUP_TEMPLATES.find(template => template.name === role);
    assert.ok(group, 'Unknown QA role: ' + role);
    return { isPackageEnabled: pkg => packages.includes(pkg), user: { permissions: group.permissions } };
}

const csv = readFileSync(new URL('../../../../docs/knowledge-hub/qa/search-queries.csv', import.meta.url), 'utf8');
const [header, ...lines] = csv.trimEnd().split(/\r?\n/);
assert.equal(header, 'query,expected_id,top_n,notes');
const cases = lines.map(line => {
    const fields = line.split(',');
    assert.equal(fields.length, 4, line);
    const [query, expectedId, limit, notes] = fields;
    const topN = Number(limit);
    assert.ok(query.trim() && Number.isInteger(topN) && topN > 0, line);
    const role = notes.split(' · ')[0];
    const context = contextFor(role);
    return { query, expectedId, topN, role, context };
});

test('Vietnamese QA queries rank real articles in the expected top N', () => {
    const rankedCases = cases.filter(row => row.expectedId);
    assert.ok(rankedCases.length >= 60);
    const misses: string[] = [];
    for (const { query, expectedId, topN, context } of rankedCases) {
        assert.ok(HELP_TOPICS.some(topic => topic.id === expectedId), expectedId);
        const ids = searchHelpTopics(HELP_TOPICS, query, context).map(topic => topic.id);
        if (!ids.slice(0, topN).includes(expectedId)) {
            const rank = ids.indexOf(expectedId) + 1;
            misses.push(`${JSON.stringify(query)} → ${expectedId} (top ${topN}, rank ${rank || 'absent'}): ${ids.slice(0, topN).join(', ')}`);
        }
    }
    assert.equal(misses.length, 0, `${rankedCases.length - misses.length}/${rankedCases.length} matched\n${misses.join('\n')}`);
});

test('Vietnamese spelling variants return the same ordered results', () => {
    assert.equal(cases.length % 2, 0, 'Every QA query must have a comparison row');
    const accentPairs = cases.filter((_, index) => index % 2 === 0)
        .map((row, index) => {
            const variant = cases[index * 2 + 1];
            assert.equal(variant.role, row.role, variant.query);
            assert.equal(variant.expectedId, row.expectedId, variant.query);
            return [row.query, variant.query, row.context] as const;
        });
    const variants = [
        ...accentPairs,
        ['hoá đơn VAT', 'hóa đơn VAT', contextFor('Kế toán')],
        ['tạo đơn bán', 'tạo don bán', contextFor('Kinh doanh')],
        ['tạo đơn bán', '  TẠO   ĐƠN  BÁN  ', contextFor('Kinh doanh')],
    ] as const;
    for (const [query, variant, context] of variants) {
        const ids = (value: string) => searchHelpTopics(HELP_TOPICS, value, context).map(topic => topic.id);
        assert.deepEqual(ids(variant), ids(query), JSON.stringify([query, variant]));
    }
});

test('Media search hides thumbnails and paths linked to inaccessible articles', () => {
    const search = (query: string, context: HelpSearchContext) => searchKnowledgeMedia(
        KNOWLEDGE_MEDIA_LIST, query, 'ALL', id => !!resolveHelpTopic(HELP_TOPICS, id, context)
    );
    assert.deepEqual(search('', contextFor('Quản trị')), KNOWLEDGE_MEDIA_LIST);
    const video = KNOWLEDGE_MEDIA_LIST.find(item => item.id === 'video-easyinvoice');
    assert.ok(video?.thumbnailUrl && video.deepLink);
    assert.ok(search('easyinvoice', contextFor('Kế toán')).includes(video));

    for (const denied of [contextFor('Kho'), contextFor('Kế toán', [PackageKey.CORE])]) {
        for (const query of ['', 'easyinvoice']) {
            assert.ok(search(query, denied).every(item =>
                item.id !== video.id && item.thumbnailUrl !== video.thumbnailUrl
                && item.deepLink?.path !== video.deepLink?.path
            ), query);
        }
    }
});

test('Every default role sees only articles allowed by its action grants and packages', () => {
    for (const { name, permissions } of DEFAULT_GROUP_TEMPLATES) {
        for (const packages of [allPackages, [PackageKey.CORE], []]) {
            const context = contextFor(name, packages);
            const eligible = HELP_TOPICS.filter(topic =>
                (!topic.packages?.length || topic.packages.some(pkg => packages.includes(pkg)))
                && (!topic.permissions?.length || topic.permissions.some(({ module, action }) =>
                    permissions.some(grant => grant.module_code === module && grant[ACTION_COLUMN[action]])
                ))
                && (topic.status !== 'draft' || permissions.some(grant => grant.module_code === 'SYSTEM' && grant.can_update))
            );
            assert.deepEqual(searchHelpTopics(HELP_TOPICS, '', context), eligible, `${name}/${packages.join('+')}`);
            const eligibleIds = new Set(eligible.map(topic => topic.id));
            for (const { query } of cases) {
                const results = searchHelpTopics(HELP_TOPICS, query, context);
                assert.ok(results.every(topic => eligibleIds.has(topic.id)), `${name}/${packages.join('+')}: ${query}`);
            }
        }
    }
});

test('Restricted articles do not expose their image through search or article links', () => {
    const source = HELP_TOPICS.find(topic => topic.id === 'INV-019');
    assert.ok(source);
    const image = '/help-assets/qa-only/inv-019.png';
    // The current catalog has no step images. Attach a unique fixture to a real restricted article.
    const article: HelpTopic = {
        ...source,
        steps: [...(source.steps ?? []), { title: 'Ảnh minh họa', description: 'Ảnh mẫu QA', image }],
    };
    const topics = HELP_TOPICS.map(topic => topic.id === article.id ? article : topic);
    const allowed = contextFor('Kho');
    assert.ok(searchHelpTopics(topics, article.title, allowed).includes(article));
    assert.ok(resolveHelpTopic(topics, article.id, allowed)?.steps?.some(step => step.image === image));

    for (const denied of [contextFor('Kinh doanh'), contextFor('Kho', [PackageKey.CORE])]) {
        for (const query of ['', article.title, article.id, image]) {
            const results = searchHelpTopics(topics, query, denied);
            assert.ok(!results.some(topic => topic.id === article.id || topic.steps?.some(step => step.image === image)), query);
        }
        for (const id of [article.id, article.legacyId].filter(id => id !== undefined)) {
            assert.equal(resolveHelpTopic(topics, id, denied), undefined, id);
        }
    }
});
