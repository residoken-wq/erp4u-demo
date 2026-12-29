import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { companyBrand, companyContactLine } from '../companyBrandHelper.ts';
import { buildPOPrintHtml } from '../printPurchasingTemplate.ts';

describe('companyBrandHelper', () => {
  it('returns empty strings when tenant has no company config', () => {
    assert.deepEqual(companyBrand(null), { name: '', address: '', phone: '', email: '' });
    assert.equal(companyContactLine(undefined), '');
    assert.equal(companyContactLine({ COMPANY_NAME: 'Công ty Demo 01' }), '');
  });

  it('builds contact line only from configured parts', () => {
    assert.equal(companyContactLine({ COMPANY_PHONE: '0900000001' }), 'Hotline: 0900000001');
    assert.equal(
      companyContactLine({ COMPANY_ADDRESS: 'Địa chỉ Demo 01', COMPANY_PHONE: ' 0900000001 ' }),
      'Địa chỉ: Địa chỉ Demo 01 • Hotline: 0900000001',
    );
  });

  it('purchase print shows no placeholder brand/address when unconfigured', () => {
    const html = buildPOPrintHtml({ po_code: 'PO-01', items: [] }, [], 'STANDARD', true, {});
    assert.ok(!html.includes('ERP4U'));
    assert.ok(!html.includes('123 ABC'));
    const set = buildPOPrintHtml({ po_code: 'PO-01', items: [] }, [], 'STANDARD', true, {
      COMPANY_NAME: 'Công ty Demo 01', COMPANY_ADDRESS: 'Địa chỉ Demo 01',
    });
    assert.ok(set.includes('Công ty Demo 01'));
    assert.ok(set.includes('Đ/C: Địa chỉ Demo 01'));
  });
});
