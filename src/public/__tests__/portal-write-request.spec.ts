import { BadRequestException, ConflictException } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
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
        const { host, manager } = makeTransactionHost();
        const customerAction = jest.fn().mockResolvedValue({ status: 'SO_PENDING', total_cost: 100 });
        const controller = new PublicController({ manager: host } as any, { customerAction } as any, null, null, undefined, null);
        const req = { headers: {} };
        const result = await controller.portalQuoteAction('demo', { action: 'ACCEPT' }, req, 'demo-key');
        await expect(controller.portalQuoteAction('demo', { action: 'ACCEPT', client_request_id: 'demo-key' }, req))
            .resolves.toEqual(result);
        expect(result).toEqual({ status: 'SO_PENDING' });
        expect(customerAction).toHaveBeenCalledTimes(1);
        expect(customerAction).toHaveBeenCalledWith('demo', 'ACCEPT', expect.any(Object), manager);
    });

    it('runs portalQuoteAction inside transaction and passes manager to design hooks even without idempotency key', async () => {
        const { host, manager } = makeTransactionHost();
        const txSpy = jest.spyOn(host, 'transaction');
        const getDesignOrderByUuid = jest.fn().mockResolvedValue({ id: 77 });
        const updateDesignOrderStatus = jest.fn().mockResolvedValue({ id: 77, status: 'DEMO_APPROVED' });
        const controller = new PublicController(
            { manager: host } as any,
            {} as any,
            null,
            null,
            { getDesignOrderByUuid, updateDesignOrderStatus } as any,
            null,
        );

        const res = await controller.portalQuoteAction('demo-uuid', { action: 'ACCEPT' }, { headers: {} });

        expect(res).toEqual({ id: 77, status: 'DEMO_APPROVED' });
        expect(txSpy).toHaveBeenCalledTimes(1);
        expect(getDesignOrderByUuid).toHaveBeenCalledWith('demo-uuid', manager);
        expect(updateDesignOrderStatus).toHaveBeenCalledWith(77, 'DEMO_APPROVED', manager);
    });
});
