import assert from 'node:assert/strict';
import test from 'node:test';
import { PackageKey } from '../../config/packages.ts';
import type { HelpTopic } from '../../data/help/types';
import { getContextHelp } from '../helpContext.ts';

function topic(id: string, path = '/orders', fields: Partial<HelpTopic> = {}): HelpTopic {
    return {
        id, title: id, category: 'ALL', categoryName: '', tags: [],
        summary: '', estimatedReadTime: '', updatedAt: '', deepLink: { label: id, path },
        ...fields,
    } as HelpTopic;
}

const ctx = { isPackageEnabled: () => false };

test('matches complete static and parameterized paths and ignores query and hash', () => {
    const list = topic('list', '/orders?tab=open#list');
    const detail = topic('detail', '/orders/:id');
    const noLink = topic('no-link', '/orders', { deepLink: undefined });
    const topics = [list, detail, noLink];
    assert.deepEqual(getContextHelp('/orders?tab=all#top', topics, ctx), [list]);
    assert.deepEqual(getContextHelp('/orders/123#overview', topics, ctx), [detail]);
    assert.deepEqual(getContextHelp('/orders/123/edit', topics, ctx), []);
    assert.deepEqual(getContextHelp('/inventory', topics, ctx), []);
});

test('ranks by type and ID before taking the first five', () => {
    const topics = [
        topic('a-legacy'), topic('a-reference', '/orders', { type: 'reference' }),
        topic('a-troubleshooting', '/orders', { type: 'troubleshooting' }),
        topic('z-process', '/orders', { type: 'process' }),
        topic('z-howto', '/orders', { type: 'howto' }),
        topic('a-process', '/orders', { type: 'process' }),
        topic('a-howto', '/orders', { type: 'howto' }),
    ];
    assert.deepEqual(getContextHelp('/orders', topics, ctx).map(({ id }) => id),
        ['a-howto', 'z-howto', 'a-process', 'z-process', 'a-troubleshooting']);
});

test('filters by enabled package, permissions and draft visibility', () => {
    const basic = topic('basic');
    const packaged = topic('packaged', '/orders', { packages: [PackageKey.SALES] });
    const permitted = topic('permitted', '/orders', { permissions: [{ module: 'SALES', action: 'view' }] });
    const draft = topic('draft', '/orders', {
        type: 'howto', status: 'draft', packages: [], permissions: [], audience: [], evidence: [],
        related: [], verifiedAt: { sha: '', date: '' },
    });
    const topics = [basic, packaged, permitted, draft];
    assert.deepEqual(getContextHelp('/orders', topics, ctx), [basic]);

    const isPackageEnabled = (pkg: PackageKey) => pkg === PackageKey.SALES;
    const sales = { module_code: 'SALES', can_view: true };
    assert.deepEqual(getContextHelp('/orders', topics, { isPackageEnabled, user: { permissions: [sales] } }),
        [basic, packaged, permitted]);
    const system = { module_code: 'SYSTEM', can_update: true };
    assert.deepEqual(getContextHelp('/orders', topics, { isPackageEnabled, user: { permissions: [sales, system] } }),
        [draft, basic, packaged, permitted]);
});
