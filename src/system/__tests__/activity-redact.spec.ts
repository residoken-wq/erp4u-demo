import * as crypto from 'crypto';
import { DataSource } from 'typeorm';
import { ActivitySubscriber } from '../subscribers/activity.subscriber';
import { ActivityLog } from '../entities/activity-log.entity';
import { REDACTED_VALUE, redactSensitive } from '../subscribers/redact-sensitive';

describe('redactSensitive', () => {
    it('redacts flat sensitive fields case-insensitively while preserving non-sensitive fields', () => {
        const fakeToken = crypto.randomBytes(12).toString('hex');
        const fakeSecret = crypto.randomBytes(12).toString('hex');
        const fakePassword = crypto.randomBytes(8).toString('hex');

        const input = {
            id: 1,
            full_name: 'Nhân viên Test 01',
            department: 'Kỹ thuật',
            password: fakePassword,
            portal_token: fakeToken,
            CLIENT_SECRET: fakeSecret,
            Phone: '0900000000',
            mobile: '0900000001',
            EMAIL: 'test01@example.com',
            address: 'Số 1 Đường Demo, Hà Nội',
            cccd: '001099000001',
            cmnd: '012345678',
            id_number: 'ID-0001',
            identity_card: '001099000002',
            tax_code: '8000000001',
            account_number: '190000000001',
            bank_account_name: 'Nhân viên Test 01',
            base_salary: 15000000,
            gross_income: 18000000,
            net_salary: 14500000,
            bhxh_employee: 1200000,
            bhyt_employee: 225000,
            bhtn_employee: 150000,
            allowance_meal: 730000,
            bonus: 1000000,
            other_deductions: 0,
            deductions: 50000,
        };

        const output = redactSensitive(input);

        expect(output.id).toBe(1);
        expect(output.full_name).toBe('Nhân viên Test 01');
        expect(output.department).toBe('Kỹ thuật');

        expect(output.password).toBe(REDACTED_VALUE);
        expect(output.portal_token).toBe(REDACTED_VALUE);
        expect(output.CLIENT_SECRET).toBe(REDACTED_VALUE);
        expect(output.Phone).toBe(REDACTED_VALUE);
        expect(output.mobile).toBe(REDACTED_VALUE);
        expect(output.EMAIL).toBe(REDACTED_VALUE);
        expect(output.address).toBe(REDACTED_VALUE);
        expect(output.cccd).toBe(REDACTED_VALUE);
        expect(output.cmnd).toBe(REDACTED_VALUE);
        expect(output.id_number).toBe(REDACTED_VALUE);
        expect(output.identity_card).toBe(REDACTED_VALUE);
        expect(output.tax_code).toBe(REDACTED_VALUE);
        expect(output.account_number).toBe(REDACTED_VALUE);
        expect(output.bank_account_name).toBe(REDACTED_VALUE);
        expect(output.base_salary).toBe(REDACTED_VALUE);
        expect(output.gross_income).toBe(REDACTED_VALUE);
        expect(output.net_salary).toBe(REDACTED_VALUE);
        expect(output.bhxh_employee).toBe(REDACTED_VALUE);
        expect(output.bhyt_employee).toBe(REDACTED_VALUE);
        expect(output.bhtn_employee).toBe(REDACTED_VALUE);
        expect(output.allowance_meal).toBe(REDACTED_VALUE);
        expect(output.bonus).toBe(REDACTED_VALUE);
        expect(output.other_deductions).toBe(REDACTED_VALUE);
        expect(output.deductions).toBe(REDACTED_VALUE);
    });

    it('redacts nested objects and arrays while keeping non-sensitive metadata', () => {
        const createdAt = new Date('2026-01-15T00:00:00.000Z');
        const input = {
            old: {
                phone: '0900000000',
                status: 'ACTIVE',
                vat_tax_code: '0100000001',
                email_sent: false,
            },
            new: {
                phone: '0900000002',
                status: 'ACTIVE',
                vat_tax_code: '0100000001',
                email_sent: true,
                contacts: [
                    { name: 'Liên hệ Demo 01', email: 'test01@example.com', role: 'HR' },
                    { name: 'Liên hệ Demo 02', mobile: '0900000003', role: 'Ops' },
                ],
                created_at: createdAt,
            },
        };

        const output = redactSensitive(input);

        expect(output.old).toEqual({
            phone: REDACTED_VALUE,
            status: 'ACTIVE',
            vat_tax_code: '0100000001',
            email_sent: false,
        });
        expect(output.new.contacts).toEqual([
            { name: 'Liên hệ Demo 01', email: REDACTED_VALUE, role: 'HR' },
            { name: 'Liên hệ Demo 02', mobile: REDACTED_VALUE, role: 'Ops' },
        ]);
        expect(output.new.phone).toBe(REDACTED_VALUE);
        expect(output.new.status).toBe('ACTIVE');
        expect(output.new.vat_tax_code).toBe('0100000001');
        expect(output.new.email_sent).toBe(true);
        expect(output.new.created_at).toEqual(createdAt);
    });

    it('redacts sensitive fields inside JSON string such as extra_info', () => {
        const fakeToken = crypto.randomBytes(8).toString('hex');
        const input = {
            full_name: 'Nhân viên Test 01',
            extra_info: JSON.stringify({
                cccd: '001099000001',
                address: 'Số 2 Đường Demo',
                tax_code: '8000000002',
                access_token: fakeToken,
                position_applied: 'Kế toán',
            }),
            note_text: 'Ghi chú bình thường {không phải json}',
        };

        const output = redactSensitive(input);
        const parsedExtra = JSON.parse(output.extra_info);

        expect(parsedExtra).toEqual({
            cccd: REDACTED_VALUE,
            address: REDACTED_VALUE,
            tax_code: REDACTED_VALUE,
            access_token: REDACTED_VALUE,
            position_applied: 'Kế toán',
        });
        expect(output.full_name).toBe('Nhân viên Test 01');
        expect(output.note_text).toBe('Ghi chú bình thường {không phải json}');
    });

    it('does not mutate the original object, nested objects, or arrays', () => {
        const input = {
            full_name: 'Nhân viên Test 01',
            phone: '0900000000',
            nested: {
                email: 'test01@example.com',
                items: [{ address: 'Số 3 Đường Demo', code: 'A1' }],
            },
            extra_info: '{"cccd":"001099000001","skill":"Excel"}',
        };
        const snapshot = JSON.parse(JSON.stringify(input));

        const output = redactSensitive(input);

        expect(output).not.toBe(input);
        expect(output.nested).not.toBe(input.nested);
        expect(output.nested.items).not.toBe(input.nested.items);
        expect(input).toEqual(snapshot);
    });

    it('preserves null and undefined sensitive values without throwing', () => {
        expect(redactSensitive(null)).toBeNull();
        expect(redactSensitive(undefined)).toBeUndefined();
        expect(redactSensitive({ phone: null, email: undefined, bonus: 0 })).toEqual({
            phone: null,
            email: undefined,
            bonus: REDACTED_VALUE,
        });
    });
});

describe('ActivitySubscriber redaction integration', () => {
    it('redacts sensitive fields in details on afterInsert and afterUpdate while keeping changed field names', async () => {
        const fakeDataSource = { subscribers: [] } as unknown as DataSource;
        const subscriber = new ActivitySubscriber(fakeDataSource);
        const save = jest.fn().mockResolvedValue({});
        const manager = {
            getRepository: jest.fn((entity) => (entity === ActivityLog ? { save } : null)),
        };

        await subscriber.afterInsert({
            metadata: { targetName: 'Employee', tableName: 'employees' },
            manager,
            entity: {
                id: 10,
                full_name: 'Nhân viên Test 01',
                phone: '0900000000',
                address: 'Số 10 Đường Demo',
                base_salary: 12000000,
                department: 'Sản xuất',
            },
        } as any);

        expect(save).toHaveBeenCalledTimes(1);
        expect(save.mock.calls[0][0].details).toEqual({
            new: {
                id: 10,
                full_name: 'Nhân viên Test 01',
                phone: REDACTED_VALUE,
                address: REDACTED_VALUE,
                base_salary: REDACTED_VALUE,
                department: 'Sản xuất',
            },
        });

        await subscriber.afterUpdate({
            metadata: { targetName: 'Candidate', tableName: 'candidates' },
            manager,
            databaseEntity: {
                id: 22,
                full_name: 'Nhân viên Test 01',
                email: 'test01@example.com',
                extra_info: '{"cccd":"001099000001","source":"Web"}',
            },
            entity: {
                id: 22,
                full_name: 'Nhân viên Test 01',
                email: 'test02@example.com',
                extra_info: '{"cccd":"001099000099","source":"Web"}',
            },
            updatedColumns: [{ propertyName: 'email' }, { propertyName: 'extra_info' }],
        } as any);

        expect(save).toHaveBeenCalledTimes(2);
        const updatePayload = save.mock.calls[1][0];
        expect(updatePayload.description).toBe('Updated candidates #22: email, extra_info');
        expect(updatePayload.details.old.email).toBe(REDACTED_VALUE);
        expect(updatePayload.details.new.email).toBe(REDACTED_VALUE);
        expect(JSON.parse(updatePayload.details.old.extra_info)).toEqual({
            cccd: REDACTED_VALUE,
            source: 'Web',
        });
        expect(JSON.parse(updatePayload.details.new.extra_info)).toEqual({
            cccd: REDACTED_VALUE,
            source: 'Web',
        });
    });
});
