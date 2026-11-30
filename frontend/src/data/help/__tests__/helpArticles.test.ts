import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ACTION_COLUMN, PERMISSION_MODULES } from '../../../../../src/auth/permission-catalog.ts';
import { PackageKey } from '../../../config/packages.ts';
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
