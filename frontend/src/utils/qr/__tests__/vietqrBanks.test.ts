import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { NAPAS_BANK_BIN, VIETQR_BANKS, getVietQRBankCode, resolveVietQRBank } from '../vietqrBanks.ts';
import { getVietQRBankCode as legacyGetCode } from '../../vietqr.ts';
import { getVietQRBankCode as helperGetCode, buildVietQRImageSrc, generateVietQRUrl } from '../../companyBankHelper.ts';
import { buildVietQRPayload, parseTlv } from '../vietqr.ts';

const binOf = (name: string) => resolveVietQRBank(name)?.bin ?? null;

describe('vietqrBanks - single resolver', () => {
  it('legacy import paths use the same resolver', () => {
    assert.equal(legacyGetCode, getVietQRBankCode);
    assert.equal(helperGetCode, getVietQRBankCode);
  });

  it('table has unique codes and unique 6-digit BINs', () => {
    const codes = VIETQR_BANKS.map(b => b.code);
    const bins = VIETQR_BANKS.map(b => b.bin);
    assert.equal(new Set(codes).size, codes.length);
    assert.equal(new Set(bins).size, bins.length);
    for (const b of bins) assert.match(b, /^970\d{3}$/);
    assert.equal(NAPAS_BANK_BIN.VCB, '970436');
  });

  it('resolves common banks to distinct correct entries', () => {
    const cases: Array<[string, string, string]> = [
      ['Sacombank', 'STB', '970403'],
      ['Ngân hàng TMCP Sài Gòn Thương Tín (Sacombank)', 'STB', '970403'],
      ['PVcomBank', 'PVCB', '970412'],
      ['Ngân hàng TMCP Đại Chúng Việt Nam', 'PVCB', '970412'],
      ['Eximbank', 'EIB', '970431'],
      ['Ngân hàng TMCP Xuất Nhập Khẩu Việt Nam', 'EIB', '970431'],
      ['SeABank', 'SEAB', '970440'],
      ['SeABank - Ngân hàng TMCP Đông Nam Á', 'SEAB', '970440'],
      ['Ngân hàng TMCP Đông Nam Á', 'SEAB', '970440'],
      ['Nam A Bank', 'NAB', '970428'],
      ['Ngân hàng TMCP Nam Á', 'NAB', '970428'],
      ['MB', 'MB', '970422'],
      ['MB Bank - chi nhánh Hà Nội', 'MB', '970422'],
      ['MBBank', 'MB', '970422'],
      ['ACB', 'ACB', '970416'],
      ['ACB - Chi nhánh Sài Gòn', 'ACB', '970416'],
      ['Vietcombank', 'VCB', '970436'],
      ['BIDV', 'BIDV', '970418'],
      ['VietinBank', 'ICB', '970415'],
      ['Techcombank', 'TCB', '970407'],
      ['VPBank', 'VPB', '970432'],
      ['Ngân hàng TMCP Việt Nam Thịnh Vượng', 'VPB', '970432'],
      ['Saigonbank - Sài Gòn Công Thương', 'SGB', '970400'],
      ['Ngân hàng TMCP Sài Gòn - Hà Nội', 'SHB', '970443'],
    ];
    for (const [name, code, bin] of cases) {
      assert.equal(getVietQRBankCode(name), code, name);
      assert.equal(binOf(name), bin, name);
    }
    const required = ['Sacombank', 'PVcomBank', 'Eximbank', 'SeABank', 'Nam A Bank', 'MB', 'ACB', 'Vietcombank', 'BIDV', 'VietinBank', 'Techcombank', 'VPBank'];
    const resolved = required.map(n => getVietQRBankCode(n));
    assert.equal(new Set(resolved).size, required.length);
  });

  it('separates BVBank (Viet Capital / Ban Viet) from BaoViet Bank', () => {
    assert.equal(binOf('BVBank'), '970454');
    assert.equal(binOf('Ngân hàng TMCP Bản Việt'), '970454');
    assert.equal(binOf('Viet Capital Bank'), '970454');
    assert.equal(binOf('BaoViet Bank'), '970438');
    assert.equal(binOf('Ngân hàng TMCP Bảo Việt'), '970438');
    assert.notEqual(getVietQRBankCode('BVBank'), getVietQRBankCode('BaoViet Bank'));
  });

  it('accepts exact code or BIN input', () => {
    assert.equal(getVietQRBankCode('stb'), 'STB');
    assert.equal(getVietQRBankCode('970403'), 'STB');
    assert.equal(getVietQRBankCode('BIN 970431 - Eximbank'), 'EIB');
  });

  it('does not match short codes inside other words', () => {
    assert.equal(getVietQRBankCode('Ngân hàng Lambda'), null);
    assert.equal(getVietQRBankCode('Shinhan Bank'), 'SHBVN');
  });
});

describe('companyBankHelper - QR guards', () => {
  it('returns null (no QR) when bank name is empty or unknown', () => {
    assert.equal(generateVietQRUrl({ bankName: '', bankAccount: '0000000001', bankHolder: 'CONG TY TEST' }), null);
    assert.equal(generateVietQRUrl({ bankName: 'Ngân hàng Test', bankAccount: '0000000001', bankHolder: 'CONG TY TEST' }), null);
  });

  it('strips spaces, dots and dashes from account numbers', () => {
    const plain = buildVietQRImageSrc('VCB', '0000000001');
    assert.ok(plain);
    for (const raw of ['000-000-0001', '000 000 0001', '00.0000-0001', '000.000.0001']) {
      assert.ok(buildVietQRImageSrc('VCB', raw) === plain, raw);
    }
  });

  it('returns null when amount exceeds the 13-digit limit or is not a safe integer', () => {
    assert.ok(buildVietQRImageSrc('VCB', '0000000001', { amount: 9_999_999_999_999 }));
    assert.equal(buildVietQRImageSrc('VCB', '0000000001', { amount: 10_000_000_000_000 }), null);
    assert.equal(buildVietQRImageSrc('VCB', '0000000001', { amount: 1e21 }), null);
    assert.throws(() => buildVietQRPayload({ bankBin: '970436', accountNumber: '0000000001', amount: 1e13 }));
    const tags = parseTlv(buildVietQRPayload({ bankBin: '970436', accountNumber: '0000000001', amount: 9_999_999_999_999 }));
    assert.equal(tags.find(t => t.id === '54')?.value, '9999999999999');
  });
});
