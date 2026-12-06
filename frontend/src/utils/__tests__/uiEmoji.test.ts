import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Counts for files owned by PRs #199 and #200 use their post-change contents.
// Each count is a maximum. Lower it when removing an approved occurrence.
const allowlist = [
    { file: 'App.tsx', count: 1, reason: 'Legal copyright symbol' },
    { file: 'components/crm/CustomerPortrait360Tab.tsx', count: 4, reason: 'HTML templates used to prefill and save customer notes' },
    { file: 'components/QuotationTemplate.tsx', count: 5, reason: 'Printed quotation for customers' },
    { file: 'components/sales/SalesDeliveries.tsx', count: 1, reason: 'External-link arrow' },
    { file: 'data/help/articles/admin.ts', count: 4, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/core.ts', count: 6, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/faq.ts', count: 4, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/inventory.ts', count: 5, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/processes.ts', count: 2, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/production.ts', count: 9, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/sales.ts', count: 6, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/articles/website.ts', count: 1, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/changelogData.ts', count: 8, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/helpTopicsData.ts', count: 5, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'data/help/knowledgeMediaData.ts', count: 8, reason: 'Knowledge Hub help content is maintained separately' },
    { file: 'pages/CrmPage.tsx', count: 1, reason: 'Follow-up note sent to the API' },
    { file: 'pages/PortalDashboardPage.tsx', count: 1, reason: 'Legal copyright symbol' },
    { file: 'pages/PortalLoginPage.tsx', count: 1, reason: 'Legal copyright symbol' },
    { file: 'pages/SalesStrategyDashboard.tsx', count: 1, reason: 'Notification message sent to the API' },
    { file: 'utils/deliveryNoticeHelper.ts', count: 5, reason: 'Customer-facing delivery notice' },
    { file: 'utils/orderNoteParser.ts', count: 14, reason: 'Website order-note format and parsing' },
    { file: 'utils/printPaymentRequest.ts', count: 1, reason: 'Print and PDF template' },
];

function* sourceFiles(directory: string): Generator<string> {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory() && entry.name !== '__tests__') {
            yield* sourceFiles(path);
        } else if (entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(?:test|spec)\.tsx?$/.test(entry.name)) {
            yield path;
        }
    }
}

test('Frontend source stays within the approved emoji counts', () => {
    const root = fileURLToPath(new URL('../../', import.meta.url));
    const approved = new Map(allowlist.map(entry => [entry.file, entry]));
    const violations: string[] = [];

    for (const path of sourceFiles(root)) {
        const file = relative(root, path).split(sep).join('/');
        const lines = readFileSync(path, 'utf8').split(/\r?\n/);
        const locations = lines.flatMap((line, index) =>
            Array.from(line.matchAll(/\p{Extended_Pictographic}/gu), match =>
                `${file}:${index + 1}:${match.index + 1} ${match[0]}`
            )
        );
        const entry = approved.get(file);
        const limit = entry?.count ?? 0;
        if (locations.length > limit) {
            const reason = entry ? ` (${entry.reason})` : '';
            violations.push(`${file}: found ${locations.length}, allowed ${limit}${reason}\n${locations.join('\n')}`);
        }
    }

    assert.equal(violations.length, 0, violations.sort().join('\n\n'));
});
