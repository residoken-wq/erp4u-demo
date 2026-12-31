import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { buildReceivablesWorkbook } from '../receivablesExport.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const source = readFileSync(resolve(root, 'components/finance/CashFlowDashboard.tsx'), 'utf8');

test('CashFlowDashboard loads chart and alerts?include=totals on screen and include=sources only on export/print', () => {
    const apiGets = source.match(/api\.get\(/g) ?? [];
    assert.equal(apiGets.length, 3);

    assert.match(source, /api\.get\(`\/finance\/cash-flow\/chart\?days=\$\{chartDays\}`\)/);
    assert.match(source, /api\.get\('\/finance\/cash-flow\/alerts\?include=totals'\)/);
    assert.match(source, /const res = await api\.get\('\/finance\/cash-flow\/alerts\?include=sources'\)/);
    assert.match(source, /REFRESH_INTERVAL = 300000/);
    assert.match(source, /if \(!document\.hidden\) fetchData\(\)/);
    assert.match(source, /disabled=\{!hasDebtors \|\| exporting !== null\}/);
    assert.match(source, /Không tải được chi tiết công nợ từng đơn/);

    for (const legacyPath of ['/finance/cash-flow/summary', '/finance/cash-flow/receivables', '/finance/cash-flow/payables']) {
        assert.equal(source.includes(legacyPath), false, `Did not expect separate call to ${legacyPath}`);
    }

    assert.match(source, /setSummary\(alertSourcesRes\.data\.summary\)/);
    assert.match(source, /setReceivables\(alertSourcesRes\.data\.receivables\)/);
    assert.match(source, /setPayables\(alertSourcesRes\.data\.payables\)/);
    assert.match(source, /setAlerts\(alertSourcesRes\.data\.alerts\)/);
    assert.match(source, /catch \(e\) \{\s*console\.error\('Error fetching cash flow data:', e\);/);
});

test('buildReceivablesWorkbook formats money columns with #,##0 and appends total row summing the listed rows', () => {
    const workbook = buildReceivablesWorkbook(
        ExcelJS,
        [
            ['=Khách hàng Demo 01', 'SO-001', 1500000, 500000],
            ['Khách hàng Demo 02', 'SO-002', 2000000, 1250000],
        ],
    );

    const sheet = workbook.getWorksheet('Công nợ phải thu');
    assert.ok(sheet);
    assert.equal(sheet.getColumn(3).numFmt, '#,##0');
    assert.equal(sheet.getColumn(4).numFmt, '#,##0');

    const row1 = sheet.getRow(2);
    assert.equal(row1.getCell(1).value, "'=Khách hàng Demo 01");
    assert.equal(row1.getCell(3).value, 1500000);
    assert.equal(row1.getCell(3).numFmt, '#,##0');
    assert.equal(row1.getCell(4).value, 500000);
    assert.equal(row1.getCell(4).numFmt, '#,##0');

    const totalRow = sheet.getRow(4);
    assert.equal(totalRow.getCell(1).value, 'Tổng cộng');
    assert.equal(totalRow.getCell(3).value, 3500000);
    assert.equal(totalRow.getCell(3).numFmt, '#,##0');
    assert.equal(totalRow.getCell(4).value, 1750000);
    assert.equal(totalRow.getCell(4).numFmt, '#,##0');
    assert.equal(totalRow.font?.bold, true);
});
