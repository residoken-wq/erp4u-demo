import { BadRequestException, ConflictException, HttpStatus } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { EncryptionTransformer } from '../../common/encryption/encryption.transformer';
import { PublicController } from '../public.controller';
import { PortalWriteRequest } from '../entities/portal-write-request.entity';
import { runPortalWrite } from '../portal-write-request';

function makeTransactionHost() {
    const records = new Map<string, PortalWriteRequest>();
    const requests = {
        findOneBy: jest.fn(async ({ key_hash }) => records.get(key_hash) ?? null),
        insert: jest.fn(async (row: PortalWriteRequest) => { records.set(row.key_hash, row); }),
    };
    const query = jest.fn();
    const manager = {
        connection: { options: { type: 'postgres' } },
        query,
        getRepository: (entity: unknown) => {
            expect(entity).toBe(PortalWriteRequest);
            return requests;
        },
    } as unknown as EntityManager;
    const host = { transaction: (callback: (tx: EntityManager) => Promise<unknown>) => callback(manager) };
    return { host: host as EntityManager, manager, requests, query };
}

describe('Portal write idempotency', () => {
    it('locks before lookup and replays across header and body with the same transaction scope', async () => {
        const { host, manager, requests, query } = makeTransactionHost();
        const write = jest.fn().mockResolvedValue({ order_code: 'BG-DEMO-01' });
        const scope = ['promotion', 1, 42];
        const payload = { note: 'Demo', items: [{ sku: 'DEMO', quantity: 1 }] };
        const first = await runPortalWrite(host, scope, { ...payload, client_request_id: 'demo-body' }, 'demo-key', write);
        const retry = await runPortalWrite(host, scope, {
            client_request_id: 'demo-key', items: [{ quantity: 1, sku: 'DEMO' }], note: 'Demo',
        }, undefined, write);

        expect(retry).toEqual(first);
        expect(write).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(manager);
        expect(query).toHaveBeenCalledWith(expect.stringContaining('pg_advisory_xact_lock'), [17, expect.any(String)]);
        expect(query.mock.invocationCallOrder[0]).toBeLessThan(requests.findOneBy.mock.invocationCallOrder[0]);
        expect(requests.insert).toHaveBeenCalledTimes(1);

        await expect(runPortalWrite(host, scope, { ...payload, client_request_id: 'demo-key', note: 'Khác' }, undefined, write))
            .rejects.toThrow(ConflictException);
        await runPortalWrite(host, ['promotion', 2, 42], { ...payload, client_request_id: 'demo-key' }, undefined, write);
        expect(write).toHaveBeenCalledTimes(2);
    });

    it('allows retry after a failed write and rejects a malformed key before writing', async () => {
        const { host, requests } = makeTransactionHost();
        const write = jest.fn().mockRejectedValueOnce(new Error('Demo failed')).mockResolvedValue({ success: true });
        const body = { client_request_id: 'demo-key' };
        await expect(runPortalWrite(host, ['reorder', 1], body, 'invalid key', write)).rejects.toThrow(BadRequestException);
        expect(write).not.toHaveBeenCalled();
        await expect(runPortalWrite(host, ['reorder', 1], body, undefined, write)).rejects.toThrow('Demo failed');
        expect(requests.insert).not.toHaveBeenCalled();
        await expect(runPortalWrite(host, ['reorder', 1], body, undefined, write)).resolves.toEqual({ success: true });
    });

    it('runs inside transaction and passes manager when idempotency key is absent and transactionHost is present', async () => {
        const { host, manager, requests, query } = makeTransactionHost();
        const txSpy = jest.spyOn(host, 'transaction');
        const write = jest.fn().mockResolvedValue({ ok: true });

        const body: { note: string; client_request_id?: string } = { note: 'Demo' };
        const result = await runPortalWrite(host, ['quote-action', 'demo'], body, undefined, write);

        expect(result).toEqual({ ok: true });
        expect(txSpy).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(manager);
        expect(query).not.toHaveBeenCalled();
        expect(requests.findOneBy).not.toHaveBeenCalled();
        expect(requests.insert).not.toHaveBeenCalled();
    });

    it('calls write() directly when both idempotency key and transactionHost are absent', async () => {
        const write = jest.fn().mockResolvedValue({ ok: true });

        const body: { note: string; client_request_id?: string } = { note: 'Demo' };
        const result = await runPortalWrite(undefined, ['quote-action', 'demo'], body, undefined, write);

        expect(result).toEqual({ ok: true });
        expect(write).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith();
    });

    it('replays the public quote action response without rerunning the sales transition', async () => {
        const { host, manager, requests } = makeTransactionHost();
        manager.findOne = jest.fn(async (entity: unknown) => {
            if (entity === 'SalesOrder') return { id: 1, customer_id: 12 };
            if (entity === 'Customer') return { id: 12, phone: '0900000001', contacts: [] };
            return null;
        }) as any;
        const assigned_to = { full_name: 'Nhân viên Test 01', phone: '0900000000', email: 'nv.test@example.com' };
        const customerAction = jest.fn().mockResolvedValue({ status: 'SO_PENDING', total_cost: 100, assigned_to });
        const controller = new PublicController({ manager: host } as any, { customerAction } as any, null, null, undefined, null);
        const req = { headers: {} };
        const result = await controller.portalQuoteAction('demo', { action: 'ACCEPT', verification: '0900000001' }, req, 'demo-key');
        // Simulate a response cached before the public contact fields were restricted.
        requests.insert.mock.calls[0][0].response = { ...result, assigned_to };
        await expect(controller.portalQuoteAction('demo', { action: 'ACCEPT', verification: '0900000001', client_request_id: 'demo-key' }, req))
            .resolves.toEqual(result);
        expect(result).toEqual({ status: 'SO_PENDING', assigned_to: { full_name: assigned_to.full_name } });
        expect(customerAction).toHaveBeenCalledTimes(1);
        expect(customerAction).toHaveBeenCalledWith('demo', 'ACCEPT', expect.any(Object), manager);
    });

    it('requires staff confirmation when no sales contact exists but still allows REJECT', async () => {
        const { host, manager } = makeTransactionHost();
        const customer = { id: 12, phone: null, email: ' ', contacts: [{ phone: '', email: null }] };
        manager.findOne = jest.fn(async (entity: unknown) =>
            entity === 'SalesOrder' ? { id: 1, customer_id: 12 } : customer) as any;
        const customerAction = jest.fn().mockResolvedValue({ status: 'CANCELLED' });
        const controller = new PublicController({ manager: host } as any, { customerAction } as any, null, null, undefined, null);
        for (const verification of [undefined, '0900000001']) {
            await expect(controller.portalQuoteAction('demo', { action: 'ACCEPT', verification }, { headers: {} }))
                .rejects.toMatchObject({
                    status: HttpStatus.BAD_REQUEST,
                    response: {
                        code: 'CONTACT_REQUIRED',
                        message: 'Vui lòng liên hệ nhân viên phụ trách để xác nhận báo giá.',
                    },
                });
        }
        expect(customerAction).not.toHaveBeenCalled();
        await expect(controller.portalQuoteAction('demo', { action: 'REJECT' }, { headers: {} }))
            .resolves.toEqual({ status: 'CANCELLED' });
        expect(customerAction).toHaveBeenCalledTimes(1);
    });

    it('rejects sales quote ACCEPT with missing or wrong verification without calling customerAction, and allows retry', async () => {
        const { host, manager } = makeTransactionHost();
        manager.findOne = jest.fn(async (entity: unknown) => {
            if (entity === 'SalesOrder') return { id: 1, customer_id: 12 };
            if (entity === 'Customer') {
                return {
                    id: 12,
                    phone: '0900000001',
                    email: 'sales@example.com',
                    contacts: [{ id: 1, phone: '0900000002', email: 'contact@example.com' }],
                };
            }
            return null;
        }) as any;
        const customerAction = jest.fn().mockResolvedValue({ status: 'SO_PENDING' });
        const controller = new PublicController({ manager: host } as any, { customerAction } as any, null, null, undefined, null);
        const accept = (verification?: string) => controller.portalQuoteAction(
            'demo', { action: 'ACCEPT', verification }, { headers: {} }, 'sales-retry',
        );

        for (const value of [undefined, '', '   ', '---', '0900000009', 'other@example.com']) {
            await expect(accept(value)).rejects.toMatchObject({
                status: HttpStatus.BAD_REQUEST,
                message: expect.stringContaining('Không xác thực được thông tin'),
            });
        }
        expect(customerAction).not.toHaveBeenCalled();

        await expect(accept(' +84 900-000-001 ')).resolves.toEqual({ status: 'SO_PENDING' });
        expect(customerAction).toHaveBeenCalledTimes(1);
    });

    it('accepts sales quote across phone formats, email case, customer contacts, and encrypted PII; REJECT skips verification', async () => {
        const transformer = new EncryptionTransformer();
        const { host, manager } = makeTransactionHost();
        manager.findOne = jest.fn(async (entity: unknown) => {
            if (entity === 'SalesOrder') return { id: 2, customer_id: 22 };
            if (entity === 'Customer') {
                return {
                    id: 22,
                    phone: transformer.to('0900000001'),
                    email: transformer.to('Owner@Example.com'),
                    contacts: [
                        { id: 3, phone: transformer.to('+84 900 000 003'), email: transformer.to('Buyer@Example.com') },
                    ],
                };
            }
            return null;
        }) as any;
        const customerAction = jest.fn().mockImplementation((_uuid, action) =>
            Promise.resolve({ status: action === 'ACCEPT' ? 'SO_PENDING' : 'CANCELLED' }),
        );
        const controller = new PublicController({ manager: host } as any, { customerAction } as any, null, null, undefined, null);

        for (const verification of ['0900000001', '+84 900-000-001', '0900.000.001', '84900000001', '0900000003', '  buyer@EXAMPLE.com ']) {
            await expect(controller.portalQuoteAction('demo-2', { action: 'ACCEPT', verification }, { headers: {} }))
                .resolves.toEqual({ status: 'SO_PENDING' });
        }
        expect(customerAction).toHaveBeenCalledTimes(6);

        await expect(controller.portalQuoteAction('demo-2', { action: 'REJECT' }, { headers: {} }))
            .resolves.toEqual({ status: 'CANCELLED' });
        expect(customerAction).toHaveBeenLastCalledWith('demo-2', 'REJECT', expect.any(Object), manager);
    });

    it('checks design contact on the server and allows retry after an incorrect answer', async () => {
        const { host, manager } = makeTransactionHost();
        (manager as any).createQueryBuilder = () => { const q: any = {}; q.update = () => q; q.set = () => q; q.where = () => q; q.execute = async () => ({ affected: 1 }); return q; };
        manager.findOne = jest.fn().mockResolvedValue({ contacts: [{ email: 'demo@example.com' }] });
        const designs = {
            getDesignOrderByUuid: jest.fn().mockResolvedValue({ id: 77, customer_id: 12, status: 'DEMO_SENT' }),
            updateDesignOrderStatus: jest.fn(),
        };
        const controller = new PublicController({ manager: host } as any, null, null, null, designs as any, null);
        const accept = (verification?: string) => controller.portalQuoteAction(
            'demo', { action: 'ACCEPT', verification }, { headers: {} }, 'retry',
        );
        for (const value of [undefined, ' ', '---', '0900000002', 'other@example.com']) {
            await expect(accept(value)).rejects.toThrow('Không xác thực được thông tin');
        }
        expect(designs.updateDesignOrderStatus).not.toHaveBeenCalled();
        await expect(accept('  DEMO@Example.com ')).resolves.toEqual({ id: 77, status: 'CUSTOMER_APPROVED' });
        expect(designs.updateDesignOrderStatus).toHaveBeenCalledTimes(1);
    });

    it('runs portalQuoteAction inside transaction and passes manager to design hooks even without idempotency key', async () => {
        const { host, manager } = makeTransactionHost();
        const txSpy = jest.spyOn(host, 'transaction');
        const getDesignOrderByUuid = jest.fn().mockResolvedValue({ id: 77, customer_id: 12, status: 'CUSTOMER_REVIEWING' });
        (manager as any).createQueryBuilder = () => { const q: any = {}; q.update = () => q; q.set = () => q; q.where = () => q; q.execute = async () => ({ affected: 1 }); return q; };
        manager.findOne = jest.fn().mockResolvedValue({ id: 12, phone: '0900000001' });
        const updateDesignOrderStatus = jest.fn().mockResolvedValue({ id: 77, status: 'CUSTOMER_APPROVED', contact_phone: '0900000001' });
        const controller = new PublicController(
            { manager: host } as any,
            {} as any,
            null,
            null,
            { getDesignOrderByUuid, updateDesignOrderStatus } as any,
            null,
        );

        const res = await controller.portalQuoteAction('demo-uuid', { action: 'ACCEPT', verification: '+84 900-000-001' }, { headers: {} });

        expect(res).toEqual({ id: 77, status: 'CUSTOMER_APPROVED' });
        expect(txSpy).toHaveBeenCalledTimes(1);
        expect(manager.findOne).toHaveBeenCalledWith('Customer', expect.objectContaining({ where: { id: 12 } }));
        expect(getDesignOrderByUuid).toHaveBeenCalledWith('demo-uuid', manager);
        expect(updateDesignOrderStatus).toHaveBeenCalledWith(77, 'CUSTOMER_APPROVED', manager);
    });
});
