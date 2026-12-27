import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bodSource = readFileSync(resolve(root, 'pages/BodDashboard.tsx'), 'utf8');
const strategySource = readFileSync(resolve(root, 'pages/SalesStrategyDashboard.tsx'), 'utf8');

test('BodDashboard fetches /sales/analytics once and reads previousKpi from backend response', () => {
    const analyticsCalls = bodSource.match(/api\.get\(['"]\/sales\/analytics['"]/g) ?? [];
    assert.equal(analyticsCalls.length, 1);
    assert.match(bodSource, /setData\(analyticsRes\.data\)/);
    assert.match(bodSource, /const previous = data\?\.previousKpi;/);
});

test('BodDashboard renders prior lead conversion line, 50/30/20 forecast note, and keeps SL Bán without ĐVT in TopCategories', () => {
    assert.match(bodSource, /c\.key === 'conversionRate'/);
    assert.match(bodSource, /priorLeadConversionLine\(/);
    assert.match(bodSource, /50%.*30%.*20%/);
    assert.match(bodSource, /other-bucket/);

    const topCategoriesMatch = bodSource.match(/const TopCategories = \(\) => \{[\s\S]*?\n    \};/);
    assert.ok(topCategoriesMatch, 'TopCategories block should exist');
    assert.match(topCategoriesMatch[0], /SL Bán/);
    assert.doesNotMatch(topCategoriesMatch[0], /ĐVT/);
});

test('SalesStrategyDashboard remains compatible with analytics response shape', () => {
    assert.match(strategySource, /api\.get\(['"]\/sales\/analytics['"]/);
    for (const key of ['kpi', 'funnelData', 'velocityData', 'scorecardData', 'forecastData', 'lostReasons', 'topProducts', 'highValueLeads']) {
        assert.ok(strategySource.includes(`data?.${key}`), `Expected SalesStrategyDashboard to read data?.${key}`);
    }
});
