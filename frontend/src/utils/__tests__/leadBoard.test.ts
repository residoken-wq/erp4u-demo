import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupLeads, leadIdleDays, leadSourceLabel } from '../leadBoard.ts';

test('empty board retains the six CRM stages in order', () => {
    const { columns } = groupLeads([]);
    assert.deepEqual(columns.map(c => c.status), ['NEW', 'CONTACTED', 'QUALIFIED', 'NEGOTIATION', 'WON', 'LOST']);
    assert.ok(columns.every(c => !c.items.length && c.total === 0));
});

test('keeps list order, defaults missing status to NEW and totals numeric strings per stage', () => {
    const leads = [
        { lead_status: 'WON', potential_value: '120000' },
        { lead_status: null, potential_value: 400 },
        { lead_status: 'WON', potential_value: 500 },
        { lead_status: 'NEW', potential_value: 'invalid' },
        { lead_status: 'UNKNOWN', potential_value: 100 },
    ];
    const { columns, ungrouped } = groupLeads(leads);
    assert.deepEqual(columns[0].items, [leads[1], leads[3]]);
    assert.equal(columns[0].total, 400);
    assert.deepEqual(columns[4].items, [leads[0], leads[2]]);
    assert.equal(columns[4].total, 120500);
    assert.equal(ungrouped, 1);
});

test('Idle uses whole days from the last history entry or updated_at', () => {
    const now = Date.parse('2026-12-10T12:00Z');
    const updated_at = '2026-12-09T13:00Z';
    assert.equal(leadIdleDays({ history: [{ date: updated_at }, { date: '2026-12-07T11:00Z' }], updated_at }, now), 3);
    assert.equal(leadIdleDays({ history: [], updated_at }, now), 0);
    assert.equal(leadIdleDays({}, now), null);
});

test('future history and update dates never produce negative idle days', () => {
    const now = Date.parse('2026-12-10T12:00Z');
    const future = '2026-12-11T13:00Z';
    assert.equal(leadIdleDays({ updated_at: future }, now), 0);
    assert.equal(leadIdleDays({ history: [{ date: future }] }, now), 0);
});

test('leadSourceLabel returns consistent labels for known, OTHER, unknown and empty sources', () => {
    assert.equal(leadSourceLabel(null), 'Chưa rõ nguồn');
    assert.equal(leadSourceLabel(undefined), 'Chưa rõ nguồn');
    assert.equal(leadSourceLabel(''), 'Chưa rõ nguồn');
    assert.equal(leadSourceLabel('   '), 'Chưa rõ nguồn');
    assert.equal(leadSourceLabel('OTHER'), 'Khác');
    assert.equal(leadSourceLabel('OUTBOUND'), 'Đi thị trường (Outbound)');
    assert.equal(leadSourceLabel('REFERRAL'), 'Khách cũ giới thiệu (Referral)');
    assert.equal(leadSourceLabel('RETURNING_CUSTOMER'), 'Khách hàng cũ');
    assert.equal(leadSourceLabel('FACEBOOK'), 'Facebook / Ads');
    assert.equal(leadSourceLabel('WEBSITE'), 'Website');
    assert.equal(leadSourceLabel('  PARTNER  '), 'PARTNER');
});
