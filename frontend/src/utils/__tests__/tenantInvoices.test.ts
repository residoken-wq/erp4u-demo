import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatInvoiceAmount, invoiceStatusInfo, shouldShowInvoices } from '../tenantInvoices.ts';

test('status labels are Vietnamese, unknown falls back to raw', () => {
  assert.equal(invoiceStatusInfo('open').text, 'Chờ thanh toán');
  assert.equal(invoiceStatusInfo('paid').text, 'Đã thanh toán');
  assert.equal(invoiceStatusInfo('void').text, 'Đã huỷ');
  assert.equal(invoiceStatusInfo('x').text, 'x');
});

test('amount formatting', () => {
  assert.equal(formatInvoiceAmount(1500000, 'VND'), '1.500.000 ₫');
  assert.equal(formatInvoiceAmount(0, ''), '0 ₫');
  assert.equal(formatInvoiceAmount(25, 'usd'), '25 USD');
});

test('hidden when empty or no permission', () => {
  assert.equal(shouldShowInvoices(true, []), false);
  assert.equal(shouldShowInvoices(false, [{}]), false);
  assert.equal(shouldShowInvoices(true, null), false);
  assert.equal(shouldShowInvoices(true, [{}]), true);
});
