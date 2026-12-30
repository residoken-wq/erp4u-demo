import { EntityManager } from 'typeorm';
import { decryptRawPii } from '../common/encryption/encryption.transformer';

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
