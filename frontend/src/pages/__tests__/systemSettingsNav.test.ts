import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const source = readFileSync(fileURLToPath(new URL('../SystemSettingsPage.tsx', import.meta.url)), 'utf8');

const groupTitles = [
    'Doanh nghiệp & thương hiệu',
    'Bán hàng & chứng từ',
    'Vận hành, kho & giao hàng',
    'Thông báo khách hàng',
    'Trợ lý AI & cảnh báo',
    'Tích hợp & bảo mật',
];

const sectionKeys = [
    'company', 'print_branding', 'sales-owner-scope', 'contracts', 'terms', 'delivery_notice',
    'easyinvoice', 'operations', 'cost_formula', 'shipping', 'email', 'zns',
    'chatbot', 'alerts', 'ai_voice', 'dashboard_layout', 'api_keys',
];

test('trang cài đặt hệ thống có đủ nhóm điều hướng', () => {
    for (const title of groupTitles) assert.ok(source.includes(`title: '${title}'`), title);
});

test('mọi mục cài đặt cũ vẫn còn khoá để deep-link ?tab=', () => {
    for (const key of sectionKeys) assert.ok(source.includes(`sec('${key}'`), key);
    assert.ok(source.includes('?tab='));
});

test('có điều hướng riêng cho mobile (Select) và desktop (Menu)', () => {
    assert.ok(source.includes('settings-nav-select'));
    assert.ok(source.includes('settings-nav'));
});
