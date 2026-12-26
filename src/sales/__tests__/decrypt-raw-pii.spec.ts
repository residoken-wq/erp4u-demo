import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { decryptRawPii } from '../sales.service';

describe('decryptRawPii (BOD Top khách hàng)', () => {
    const t = new EncryptionTransformer();

    it('giải mã SĐT đã mã hoá lấy từ truy vấn thô', () => {
        const cipher = t.to('0900000001') as string;
        expect(cipher).toMatch(/^[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]+$/);
        expect(decryptRawPii(cipher)).toBe('0900000001');
    });

    it('giữ nguyên dữ liệu cũ chưa mã hoá', () => {
        expect(decryptRawPii('0900000002')).toBe('0900000002');
    });

    it('không trả chuỗi mã hoá khi giải mã thất bại', () => {
        const fake = `${'a'.repeat(24)}:${'b'.repeat(32)}:${'c'.repeat(20)}`;
        expect(decryptRawPii(fake)).toBe('');
    });

    it('rỗng hoặc không phải chuỗi thì trả chuỗi rỗng', () => {
        expect(decryptRawPii(null)).toBe('');
        expect(decryptRawPii(undefined)).toBe('');
        expect(decryptRawPii(123)).toBe('');
    });
});
