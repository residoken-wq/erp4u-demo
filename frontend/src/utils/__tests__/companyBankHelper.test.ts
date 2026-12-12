import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildVietQRImageSrc, getCompanyBankInfo, generateVietQRUrl, roundVietQRAmount } from '../companyBankHelper.ts';

describe('companyBankHelper - getCompanyBankInfo', () => {
  it('returns full bank info when config is properly set', () => {
    const config = {
      COMPANY_NAME: 'CONIX ERP4U',
      COMPANY_TAX_CODE: '0312345678',
      COMPANY_BANK_NAME: 'Ngân hàng TMCP Ngoại Thương Việt Nam (Vietcombank)',
      COMPANY_BANK_ACCOUNT: '1234567890',
      COMPANY_BANK_HOLDER: 'CONIX VIET NAM',
    };

    const res = getCompanyBankInfo(config);
    assert.equal(res.hasBankInfo, true);
    assert.equal(res.bankAccount, '1234567890');
    assert.equal(res.bankHolder, 'CONIX VIET NAM');
    assert.equal(res.bankCode, 'VCB');
    assert.equal(res.hasTaxCode, true);
    assert.equal(res.taxCode, '0312345678');
    assert.equal(res.companyName, 'CONIX ERP4U');
  });

  it('returns hasBankInfo=false and nulls when config is missing or empty', () => {
    const res = getCompanyBankInfo({});
    assert.equal(res.hasBankInfo, false);
    assert.equal(res.bankAccount, null);
    assert.equal(res.bankHolder, null);
    assert.equal(res.hasTaxCode, false);
    assert.equal(res.taxCode, null);
    assert.equal(res.reminderMessage, 'Chưa cấu hình thông tin ngân hàng');
  });

  it('rejects fake placeholder values', () => {
    const fakeZero = '0'.repeat(10);
    const fakeHolder = ['CTY', 'TNHH', 'SAN', 'XUAT', 'MAU'].join(' ');
    const config = {
      COMPANY_TAX_CODE: fakeZero,
      COMPANY_BANK_NAME: 'ACB',
      COMPANY_BANK_ACCOUNT: fakeZero,
      COMPANY_BANK_HOLDER: fakeHolder,
    };

    const res = getCompanyBankInfo(config);
    assert.equal(res.hasBankInfo, false);
    assert.equal(res.bankAccount, null);
    assert.equal(res.hasTaxCode, false);
    assert.equal(res.taxCode, null);
  });
});

describe('companyBankHelper - generateVietQRUrl', () => {
  it('generates correct VietQR URL with encoded parameters when config is valid', () => {
    const bankConfig = {
      bankName: 'ACB - Chi nhánh TP.HCM',
      bankAccount: '987654321',
      bankHolder: 'CONIX ERP4U J.S.C',
    };

    const url = generateVietQRUrl(bankConfig, {
      amount: 1500000,
      orderCode: 'SO-2611-0001',
    });

    assert.ok(url);
    // QR sinh tại chỗ (SVG data URL), không gọi img.vietqr.io
    assert.ok(url.startsWith('data:image/svg+xml;charset=utf-8,'));
    assert.ok(!url.includes('vietqr.io'));
    const expected = buildVietQRImageSrc('ACB', '987654321', { amount: 1500000, addInfo: 'SO-2611-0001' });
    assert.equal(url, expected);
  });

  it('returns null when bankAccount is missing or invalid', () => {
    const fakeZero = '0'.repeat(10);
    assert.equal(generateVietQRUrl(null), null);
    assert.equal(generateVietQRUrl({ bankName: 'ACB', bankAccount: '' }), null);
    assert.equal(generateVietQRUrl({ bankName: 'ACB', bankAccount: fakeZero }), null);
    assert.equal(generateVietQRUrl({ bankAccount: '123456' }), null);
  });

  it('rounds QR amount to nearest integer VND instead of flooring (#18)', () => {
    assert.equal(roundVietQRAmount(100000.6), 100001);
    assert.equal(roundVietQRAmount(100000.4), 100000);
    assert.equal(roundVietQRAmount(-50), 0);
    assert.equal(roundVietQRAmount(NaN), 0);

    const url = generateVietQRUrl(
      { bankName: 'ACB', bankAccount: '987654321', bankHolder: 'CONIX ERP4U' },
      { amount: 100000.6, orderCode: 'SO-2612-0001' },
    );
    assert.ok(url);
    assert.equal(url, buildVietQRImageSrc('ACB', '987654321', { amount: 100001, addInfo: 'SO-2612-0001' }));
  });
});

describe('companyBankHelper - buildVietQRImageSrc', () => {
  it('returns null for an unknown bank code or empty account', () => {
    assert.equal(buildVietQRImageSrc('XYZ', '987654321'), null);
    assert.equal(buildVietQRImageSrc('ACB', ''), null);
    assert.equal(buildVietQRImageSrc(null, '987654321'), null);
  });
});
