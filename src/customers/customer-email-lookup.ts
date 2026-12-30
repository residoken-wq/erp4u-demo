import { EntityManager } from 'typeorm';
import { decryptRawPii } from '../common/encryption/encryption.transformer';

function primaryEmails(manager: EntityManager) {
    return manager.createQueryBuilder()
        .select(['c.id AS id', 'c.email AS email'])
        .from('customers', 'c')
        .where('c.email IS NOT NULL')
        .orderBy('c.id', 'ASC');
}

function readEmail(value: string) {
    return decryptRawPii(value).trim().toLowerCase();
}

export async function findCustomerIdsByEmail(manager: EntityManager, normalizedEmail: string, excludeId?: number) {
    if (!normalizedEmail) return [];
    const query = primaryEmails(manager);
    if (excludeId != null) query.andWhere('c.id != :id', { id: excludeId });
    const rows = await query.getRawMany<{ id: number; email: string }>();
    return rows.filter(row => readEmail(row.email) === normalizedEmail).map(row => row.id);
}

export async function loadCustomerEmailIndex(manager: EntityManager) {
    const rows = await primaryEmails(manager).addSelect('c.code', 'code')
        .getRawMany<{ id: number; email: string; code: string }>();
    const index = new Map<string, Map<number, string>>();
    function add(email: string, id: number, code: string) {
        if (!index.has(email)) index.set(email, new Map());
        index.get(email)!.set(id, code);
    }
    for (const row of rows) {
        const email = readEmail(row.email);
        if (email) add(email, row.id, row.code);
    }
    return {
        duplicateCode(email: string, excludeId?: number) {
            for (const [id, code] of index.get(email) ?? []) {
                if (id !== excludeId) return code;
            }
            return null;
        },
        record(id: number, code: string, previous: string | null, email: string) {
            if (previous) index.get(previous)?.delete(id);
            add(email, id, code);
        },
    };
}

/** Xoá phiên và mã đăng nhập cổng của khách khi email của khách bị thay hoặc khách ngừng dùng. */
export async function revokePortalAuth(manager: EntityManager, customerId: number) {
    for (const entity of ['PortalSession', 'PortalOtp']) {
        await manager.getRepository<any>(entity).delete({ customer_id: customerId });
    }
}

export async function findPortalCustomerId(manager: EntityManager, normalizedEmail: string): Promise<number | null> {
    if (!normalizedEmail) return null;
    const matches = (email: string) => decryptRawPii(email).trim().toLowerCase() === normalizedEmail;

    const customers = await manager.createQueryBuilder()
        .select(['c.id AS id', 'c.email AS email', 'c.is_active AS is_active'])
        .from('customers', 'c')
        .where('c.email IS NOT NULL')
        .orderBy('c.id', 'ASC')
        .getRawMany<{ id: number; email: string; is_active: boolean | null }>();
    const primary = customers.find(c => c.is_active !== false && matches(c.email));
    if (primary) return primary.id;

    const contacts = await manager.createQueryBuilder()
        .select(['cc.customer_id AS customer_id', 'cc.email AS email'])
        .from('customer_contacts', 'cc')
        .innerJoin('customers', 'c', 'c.id = cc.customer_id AND c.is_active IS NOT FALSE')
        .where('cc.email IS NOT NULL')
        .orderBy('cc.customer_id', 'ASC')
        .getRawMany<{ customer_id: number; email: string }>();
    return contacts.find(c => matches(c.email))?.customer_id ?? null;
}
