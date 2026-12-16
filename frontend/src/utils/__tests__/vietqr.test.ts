import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getVietQRBankCode } from '../vietqr.ts';

describe('getVietQRBankCode', () => {
    it('returns null when bankName is empty, null, or undefined (no ACB default)', () => {
        assert.equal(getVietQRBankCode(null), null);
        assert.equal(getVietQRBankCode(undefined), null);
        assert.equal(getVietQRBankCode(''), null);
        assert.equal(getVietQRBankCode('   '), null);
    });

    it('maps known Vietnamese bank names, aliases, and unaccented variants', () => {
        assert.equal(getVietQRBankCode('Ngân hàng Á Châu'), 'ACB');
        assert.equal(getVietQRBankCode('Ngân hàng Ngoại thương Việt Nam'), 'VCB');
        assert.equal(getVietQRBankCode('techcombank - chi nhanh hcm'), 'TCB');
        assert.equal(getVietQRBankCode('Ngân hàng Quân đội'), 'MB');
        assert.equal(getVietQRBankCode('VietinBank (CTG)'), 'ICB');
        assert.equal(getVietQRBankCode('Agribank - Nông nghiệp'), 'VBA');
    });

    it('returns null for bank names it cannot recognise', () => {
        assert.equal(getVietQRBankCode('HSBC - Chi nhánh Hà Nội'), null);
        assert.equal(getVietQRBankCode('Citibank - Chi nhánh Hà Nội'), null);
        assert.equal(getVietQRBankCode('Ngân hàng XYZ - Chi nhánh 1'), null);
        assert.equal(getVietQRBankCode('ngân hàng lạ - chi nhánh 1'), null);
    });
});
