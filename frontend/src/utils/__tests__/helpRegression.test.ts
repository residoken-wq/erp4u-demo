import assert from 'node:assert/strict';
import test from 'node:test';
import { matchPath } from 'react-router-dom';
import { HELP_TOPICS } from '../../data/help/helpTopicsData.ts';
import { getContextHelp } from '../helpContext.ts';
import { searchHelpTopics } from '../helpSearch.ts';

// Exercise all articles, including restricted packages and drafts.
const modules = new Set(['SYSTEM', ...HELP_TOPICS.flatMap(
    topic => (topic.permissions ?? []).map(permission => permission.module)
)]);
const context = {
    isPackageEnabled: () => true,
    user: {
        permissions: Array.from(modules, module_code => ({
            module_code, can_view: true, can_create: true, can_update: true, can_delete: true,
        })),
    },
};

function pathname(path: string): string {
    return path.replace(/(:[^/]+)\?(?=\/|$)/g, '$1').split(/[?#]/, 1)[0];
}

test('Help deep links and contextual suggestions agree across the catalog', () => {
    const articlesByPath = new Map<string, Set<string>>();
    for (const { id, deepLink } of HELP_TOPICS) {
        if (!deepLink) continue;
        const path = pathname(deepLink.path).replace(/:[^/]+|\*/g, '123');
        const linkedIds = articlesByPath.get(path) ?? new Set<string>();
        linkedIds.add(id);
        articlesByPath.set(path, linkedIds);
    }

    const violations: string[] = [];
    for (const [path, linkedIds] of articlesByPath) {
        const suggestions = getContextHelp(path, HELP_TOPICS, context, Infinity);
        const suggestedIds = new Set(suggestions.map(topic => topic.id));
        for (const id of linkedIds) {
            if (!suggestedIds.has(id)) violations.push(`${id}: missing from context at ${path}`);
        }
        for (const { id, deepLink } of suggestions) {
            if (!deepLink || !matchPath(pathname(deepLink.path), path)) {
                violations.push(`${id}: unexpected context suggestion at ${path}`);
            }
        }
    }
    assert.equal(violations.length, 0, violations.join('\n'));
});

test('Every Help article can be found by its unaccented title', () => {
    const missingIds = HELP_TOPICS.filter(({ id, title }) => {
        const query = title.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd');
        return !searchHelpTopics(HELP_TOPICS, query, context).some(topic => topic.id === id);
    }).map(({ id }) => id);
    assert.deepEqual(missingIds, []);
});

function* stringsIn(value: unknown, field: string): Generator<[field: string, content: string]> {
    if (typeof value === 'string') {
        yield [field, value];
    } else if (value !== null && typeof value === 'object') {
        for (const [key, child] of Object.entries(value)) {
            yield* stringsIn(child, field ? `${field}.${key}` : key);
        }
    }
}

test('Help articles contain only permitted sample contact data and no secret-like strings', () => {
    const violations: string[] = [];
    for (const article of HELP_TOPICS) {
        for (const [field, content] of stringsIn(article, '')) {
            const emails = content.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi) ?? [];
            const phones = Array.from(content.matchAll(/(?<![\p{L}\d])(?:\+?84|0)(?:[ .()-]?\d){9,10}(?![\p{L}\d])/gu));
            if (/AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|-----BEGIN/.test(content)) {
                violations.push(`${article.id} ${field}: secret-like string`);
            }
            if (emails.some(email => !email.toLowerCase().endsWith('@example.com'))) {
                violations.push(`${article.id} ${field}: email outside example.com`);
            }
            const hasNonDemoPhone = phones.some(({ 0: phone, index }) => {
                // An explicitly labelled account number can have the same shape as a phone number.
                const prefix = content.slice(0, index);
                return !/(?:\bSTK|số tài khoản)[ \t]*:[ \t]*$/iu.test(prefix)
                    && !/^09000000\d{2}$/.test(phone.replace(/\D/g, ''));
            });
            if (hasNonDemoPhone) {
                violations.push(`${article.id} ${field}: phone outside 09000000xx`);
            }
        }
    }
    assert.equal(violations.length, 0, violations.join('\n'));
});
