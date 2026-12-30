import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseWebsiteOrderNote, smartParseVietnameseAddress } from '../orderNoteParser.ts';

describe('orderNoteParser', () => {
    it('parses standard website order note with COD and customer details', () => {
        const note = [
            '📦 ĐƠN HÀNG TỪ WEBSITE',
            '─────────────────────────',
            '👤 Tên người mua: Khách hàng Test 01',
            '📞 Số điện thoại: 0900 000 001',
            '📧 Email: test01@example.com',
            '📍 Địa chỉ giao hàng: 123 Lê Lợi, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
            '💳 Phương thức thanh toán: COD (Thanh toán khi nhận hàng)',
            '📝 Ghi chú: Giao giờ hành chính',
        ].join('\n');

        const parsed = parseWebsiteOrderNote(note, { total_amount: 500000, paid_amount: 100000 });
        assert.equal(parsed.isWebsiteOrder, true);
        assert.equal(parsed.receiverName, 'Khách hàng Test 01');
        assert.equal(parsed.receiverPhone, '0900000001');
        assert.equal(parsed.receiverEmail, 'test01@example.com');
        assert.equal(parsed.paymentMethod, 'COD');
        assert.equal(parsed.isCod, true);
        assert.equal(parsed.suggestedCodAmount, 400000);
        assert.equal(parsed.deliveryNote, 'Giao giờ hành chính');
        assert.equal(parsed.addressParts?.province, 'Hồ Chí Minh');
        assert.equal(parsed.addressParts?.district, 'Quận 1');
        assert.equal(parsed.addressParts?.ward, 'Phường Bến Nghé');
    });

    it('parses bank transfer note and calculates COD from items fallback as 0', () => {
        const note = [
            'erp4u-website',
            'Tên người mua: Khách hàng Test 02',
            'SĐT: 0900000002',
            'Địa chỉ: 45 Nguyễn Huệ, TP. Đà Nẵng',
            'Thanh toán: Chuyển khoản ngân hàng',
        ].join('\n');

        const parsed = parseWebsiteOrderNote(note, {
            items: [{ unit_price: 200000, quantity: 2 }],
        });
        assert.equal(parsed.isWebsiteOrder, true);
        assert.equal(parsed.paymentMethod, 'BANK_TRANSFER');
        assert.equal(parsed.isCod, false);
        assert.equal(parsed.suggestedCodAmount, 0);
        assert.equal(parsed.addressParts?.province, 'Đà Nẵng');
    });

    it('handles malformed or plain notes and empty inputs safely', () => {
        const empty = parseWebsiteOrderNote('');
        assert.equal(empty.isWebsiteOrder, false);
        assert.equal(empty.receiverName, '');
        assert.equal(empty.receiverPhone, '');
        assert.equal(empty.paymentMethod, 'OTHER');
        assert.equal(empty.suggestedCodAmount, 0);

        const malformed = parseWebsiteOrderNote('Khách dặn giao sau 18h, không gọi chuông', {
            customer_name: 'Khách lẻ',
            receiver_phone: '0900000003',
            shipping_address: '99 Đường Demo, Cần Thơ',
        });
        assert.equal(malformed.isWebsiteOrder, false);
        assert.equal(malformed.receiverName, '');
        assert.equal(malformed.receiverPhone, '0900000003');
        assert.equal(malformed.deliveryNote, 'Khách dặn giao sau 18h, không gọi chuông');
        assert.equal(malformed.addressParts?.province, 'Cần Thơ');
    });

    it('returns 0 suggestedCodAmount when a COD order is already fully paid', () => {
        const note = '📦 ĐƠN HÀNG TỪ WEBSITE\nThanh toán: COD';
        const parsed = parseWebsiteOrderNote(note, { total_amount: 500000, paid_amount: 500000 });
        assert.equal(parsed.suggestedCodAmount, 0);
    });

    it('uses server remaining_amount and net_order_amount for suggestedCodAmount when returned', () => {
        const note = 'Thanh toán: COD';
        assert.equal(
            parseWebsiteOrderNote(note, { total_amount: 1000000, paid_amount: 600000, remaining_amount: 0 }).suggestedCodAmount,
            0,
        );
        assert.equal(
            parseWebsiteOrderNote(note, { total_amount: 1000000, net_order_amount: 700000, paid_amount: 500000 }).suggestedCodAmount,
            200000,
        );
    });

    it('parses comma-separated Vietnamese addresses and empty strings', () => {
        assert.deepEqual(smartParseVietnameseAddress(''), {
            province: '',
            district: '',
            ward: '',
            hamlet: 'Khác',
            street: '',
        });

        const fourParts = smartParseVietnameseAddress('Số 10, Xã Tân Hiệp, Huyện Hóc Môn, TPHCM');
        assert.equal(fourParts.province, 'Hồ Chí Minh');
        assert.equal(fourParts.district, 'Huyện Hóc Môn');
        assert.equal(fourParts.ward, 'Xã Tân Hiệp');
        assert.equal(fourParts.street, 'Số 10');

        const provWithWard = smartParseVietnameseAddress('12 Trần Phú, Phường 1, Vũng Tàu');
        assert.equal(provWithWard.province, 'Bà Rịa - Vũng Tàu');
        assert.equal(provWithWard.ward, 'Phường 1');
        assert.equal(provWithWard.district, 'TP. Vũng Tàu');
    });

    it('parses unpunctuated Vietnamese addresses without commas', () => {
        const noComma = smartParseVietnameseAddress('Số 10 Ấp 2 Xã Tân Hiệp Huyện Hóc Môn TPHCM');
        assert.equal(noComma.province, 'Hồ Chí Minh');
        assert.equal(noComma.district, 'Huyện Hóc Môn');
        assert.equal(noComma.ward, 'Xã Tân Hiệp');
        assert.equal(noComma.hamlet, 'Ấp 2');
        assert.equal(noComma.street, 'Số 10');
    });

    it('parses abbreviated ward and district prefixes like "P.", "TT.", and "TX."', () => {
        const res = smartParseVietnameseAddress('123 Lê Lợi, P. Bến Nghé, Quận 1, TP. Hồ Chí Minh');
        assert.equal(res.ward, 'P. Bến Nghé');
        assert.equal(res.district, 'Quận 1');
        assert.equal(res.street, '123 Lê Lợi');

        const townRes = smartParseVietnameseAddress('45 Quốc lộ 1, TT. Bến Lức Huyện Bến Lức Long An');
        assert.equal(townRes.province, 'Long An');
        assert.equal(townRes.district, 'Huyện Bến Lức');
        assert.equal(townRes.ward, 'TT. Bến Lức');
        assert.equal(townRes.street, '45 Quốc lộ 1');
    });
});
