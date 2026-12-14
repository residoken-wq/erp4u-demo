import { createHash, createHmac } from 'crypto';
import { getEncryptionKey } from '../common/security/secrets';

let phoneHashKey: Buffer | undefined;

export function normalizeCustomerPhone(phone?: string | null): string | null {
    if (!phone) return null;
    let p = String(phone).replace(/[\s.\-()]/g, '').trim();
    if (!p) return null;
    if (p.startsWith('+84')) {
        p = '0' + p.slice(3);
    } else if (p.startsWith('84') && p.length >= 11) {
        p = '0' + p.slice(2);
    }
    return p;
}

export function customerPhoneHash(phone?: string | null): string | null {
    const normalized = normalizeCustomerPhone(phone);
    if (normalized === null) return null;

    phoneHashKey ??= createHash('sha256').update('customer-phone-hash:' + getEncryptionKey()).digest();
    return createHmac('sha256', phoneHashKey).update(normalized).digest('hex');
}
