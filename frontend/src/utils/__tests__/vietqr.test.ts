import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getVietQRBankCode } from '../vietqr.ts';

describe('getVietQRBankCode', () => {
    it('defaults to ACB when bankName is empty, null, or undefined', () => {
        assert.equal(getVietQRBankCode(null), 'ACB');
        assert.equal(getVietQRBankCode(undefined), 'ACB');
        assert.equal(getVietQRBankCode(''), 'ACB');
    });

    it('maps known Vietnamese bank names, aliases, and unaccented variants', () => {
        assert.equal(getVietQRBankCode('Ngân hàng Á Châu'), 'ACB');
        assert.equal(getVietQRBankCode('Ngân hàng Ngoại thương Việt Nam'), 'VCB');
        assert.equal(getVietQRBankCode('techcombank - chi nhanh hcm'), 'TCB');
        assert.equal(getVietQRBankCode('Ngân hàng Quân đội'), 'MB');
        assert.equal(getVietQRBankCode('VietinBank (CTG)'), 'ICB');
        assert.equal(getVietQRBankCode('Agribank - Nông nghiệp'), 'VBA');
    });

    it('falls back cleanly for bank names not in BANK_MAP', () => {
        assert.equal(getVietQRBankCode('HSBC - Chi nhánh Hà Nội'), 'HSBC');
        assert.equal(getVietQRBankCode('Citibank - Chi nhánh Hà Nội'), 'Citibank');
        assert.equal(getVietQRBankCode('Ngân hàng XYZ - Chi nhánh 1'), 'XYZ');
        assert.equal(getVietQRBankCode('ngân hàng lạ - chi nhánh 1'), 'ngân hàng lạ');
    });
});
