import assert from 'node:assert/strict';
import test from 'node:test';
import { PackageKey } from '../../config/packages.ts';
import type { HelpTopic } from '../../data/help/types';
import { getRelatedHelpTopics, resolveHelpTopic, searchHelpTopics } from '../helpSearch.ts';

function topic(id: string, fields: Partial<HelpTopic> = {}): HelpTopic {
    return {
        id, title: id, category: 'ALL', categoryName: 'Bắt đầu',
        tags: [], summary: '', estimatedReadTime: '', updatedAt: '',
        ...fields
    } as HelpTopic;
}

const publicContext = { isPackageEnabled: () => false };
const order = topic('create-order', {
    title: 'Đơn bán hàng',
    legacyId: 'old-order',
    steps: [{ title: 'Đặt lịch', description: 'Xác nhận giao hàng' }]
});

test('matches Vietnamese accents, whitespace and step text with AND semantics', () => {
    for (const query of ['don ban hang', '  ĐƠN   BÁN HÀNG  ', 'dat', 'ban xac nhan', 'giao lich']) {
        assert.deepEqual(searchHelpTopics([order], query, publicContext), [order], query);
    }
    assert.deepEqual(searchHelpTopics([order], 'ban kho', publicContext), []);
});

test('searches table headings and cells as step text', () => {
    const article = topic('roles', { steps: [{
        title: 'Vai trò', description: 'Điều kiện',
        table: { columns: ['Thao tác', 'Quyền'], rows: [['Ghi', 'Tạo đơn']] }
    }] });
    assert.deepEqual(searchHelpTopics([article], 'quyen tao don', publicContext), [article]);
});

test('ranks title, tags and ID, summary, then steps', () => {
    const step = topic('step', { steps: [{ title: 'Đơn', description: '' }] });
    const summary = topic('summary', { summary: 'đơn' });
    const tagged = topic('tagged', { tags: ['Đơn'] });
    const identified = topic('don', { title: 'Mã tra cứu' });
    assert.deepEqual(
        searchHelpTopics([step, summary, tagged, identified, order], 'don', publicContext),
        [order, tagged, identified, summary, step]
    );
});

const packaged = topic('packaged', { packages: [PackageKey.INVENTORY, PackageKey.SALES] });
const permitted = topic('permitted', {
    permissions: [{ module: 'PRODUCT', action: 'view' }, { module: 'SALES', action: 'update' }]
});
const draft = topic('draft', { type: 'howto', status: 'draft', packages: [], permissions: [],
    related: [], evidence: [], audience: [], verifiedAt: { sha: '', date: '' } });
const review = topic('review', { type: 'howto', status: 'review', packages: [], permissions: [],
    related: [], evidence: [], audience: [], verifiedAt: { sha: '', date: '' } });
const topics = [order, packaged, permitted, draft, review];

test('empty search filters disabled packages, missing permissions and drafts', () => {
    assert.deepEqual(searchHelpTopics(topics, '  ', publicContext), [order, review]);
    assert.deepEqual(searchHelpTopics(topics, 'permitted', publicContext), []);
    const ctx = {
        isPackageEnabled: (pkg: PackageKey) => pkg === PackageKey.SALES,
        user: { permissions: [{ module_code: 'SALES', can_update: 1 }] }
    };
    assert.deepEqual(searchHelpTopics(topics, '', ctx), [order, packaged, permitted, review]);
    const admin = { ...ctx, user: { permissions: [...ctx.user.permissions, { module_code: 'SYSTEM', can_update: true }] } };
    assert.deepEqual(searchHelpTopics(topics, '', admin), topics);
});

test('resolves canonical and legacy IDs and filters inaccessible related links', () => {
    const reference = topic('reference', {
        related: ['old-order', 'packaged', 'absent'],
        relatedTopics: ['create-order', 'permitted', 'draft', 'review', 'reference']
    });
    assert.equal(resolveHelpTopic(topics, 'create-order', publicContext), order);
    assert.equal(resolveHelpTopic(topics, 'old-order', publicContext), order);
    for (const id of ['absent', 'packaged', 'permitted', 'draft']) {
        assert.equal(resolveHelpTopic(topics, id, publicContext), undefined);
    }
    assert.deepEqual(getRelatedHelpTopics(reference, [...topics, reference], publicContext), [order, review]);
});

test('alternative permission module (orModule) grants visibility for the same action', () => {
    const design = topic('design', { packages: [], permissions: [{ module: 'PRODUCT', orModule: 'PRODUCTION', action: 'update' }] });
    const ctx = (module_code: string, can_update: boolean) =>
        ({ isPackageEnabled: () => true, user: { permissions: [{ module_code, can_update }] } });
    assert.deepEqual(searchHelpTopics([design], '', ctx('PRODUCTION', true) as never), [design]);
    assert.deepEqual(searchHelpTopics([design], '', ctx('PRODUCT', true) as never), [design]);
    assert.deepEqual(searchHelpTopics([design], '', ctx('PRODUCTION', false) as never), []);
    assert.deepEqual(searchHelpTopics([design], '', ctx('SALES', true) as never), []);
});
