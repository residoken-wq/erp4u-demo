import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const source = readFileSync(resolve(root, 'components/finance/CashFlowDashboard.tsx'), 'utf8');

test('CashFlowDashboard loads chart and alerts?include=sources (2 GETs instead of 5) with existing error handling', () => {
    const apiGets = source.match(/api\.get\(/g) ?? [];
    assert.equal(apiGets.length, 2);

    assert.match(source, /api\.get\(`\/finance\/cash-flow\/chart\?days=\$\{chartDays\}`\)/);
    assert.match(source, /api\.get\('\/finance\/cash-flow\/alerts\?include=sources'\)/);

    for (const legacyPath of ['/finance/cash-flow/summary', '/finance/cash-flow/receivables', '/finance/cash-flow/payables']) {
        assert.equal(source.includes(legacyPath), false, `Did not expect separate call to ${legacyPath}`);
    }

    assert.match(source, /setSummary\(alertSourcesRes\.data\.summary\)/);
    assert.match(source, /setReceivables\(alertSourcesRes\.data\.receivables\)/);
    assert.match(source, /setPayables\(alertSourcesRes\.data\.payables\)/);
    assert.match(source, /setAlerts\(alertSourcesRes\.data\.alerts\)/);
    assert.match(source, /catch \(e\) \{\s*console\.error\('Error fetching cash flow data:', e\);/);
});
