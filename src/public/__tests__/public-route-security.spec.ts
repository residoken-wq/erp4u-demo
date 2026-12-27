import { HttpStatus } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { IS_PUBLIC_KEY } from '../../auth/public.decorator';
import { RBAC_KEY } from '../../auth/permissions.decorator';
import { RATE_LIMIT_KEY } from '../../common/security/rate-limit/rate-limit.guard';
import { SystemController } from '../../system/system.controller';
import { PublicController } from '../public.controller';
import { PortalController } from '../portal.controller';

describe('public route security', () => {
    const reflector = new Reflector();

    it('requires authentication for generic configuration reads', () => {
        const handler = SystemController.prototype.getConfig;
        expect(reflector.get(IS_PUBLIC_KEY, handler)).toBeUndefined();
        expect(reflector.get(RBAC_KEY, handler)).toEqual({ tier: 'AUTH' });
        expect(reflector.get(GUARDS_METADATA, handler)).toContain(JwtAuthGuard);
    });

    it('blocks secret configuration keys before fetching their values', async () => {
        const getValue = jest.fn();
        const controller = new SystemController({ getValue } as any);
        await expect(controller.getConfig('DEMO_API_KEY')).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
        expect(getValue).not.toHaveBeenCalled();
    });

    it('sets rate limits on quote mutations', () => {
        const handlers = PublicController.prototype;
        for (const handler of [handlers.portalQuoteAction, handlers.portalAddComment, handlers.portalDeleteComment]) {
            expect(reflector.get(RATE_LIMIT_KEY, handler)).toHaveProperty('prefix');
        }
    });

    it('sets rate limits on portal order writes and OTP verification', () => {
        const handlers = PortalController.prototype;
        for (const handler of [handlers.reorder, handlers.orderFromPromotion, handlers.createCustomOrder, handlers.verifyOtp]) {
            expect(reflector.get(RATE_LIMIT_KEY, handler)).toHaveProperty('prefix');
        }
    });

    it('only passes application fields to candidate creation', async () => {
        const createCandidate = jest.fn().mockResolvedValue({ portal_token: 'demo' });
        const controller = new PublicController(null, null, null, { createCandidate } as any, undefined, null);
        await controller.applyJob({
            name: 'Demo', email: 'demo@example.com', job_post_id: '1', id: 42, status: 'HIRED',
        } as any);
        expect(createCandidate).toHaveBeenCalledWith(expect.objectContaining({
            name: 'Demo', email: 'demo@example.com', job_post_id: 1,
        }), undefined);
        expect(createCandidate.mock.calls[0][0]).not.toHaveProperty('id');
        expect(createCandidate.mock.calls[0][0]).not.toHaveProperty('status');
    });

    it('rejects invalid quote actions before invoking a write', async () => {
        const customerAction = jest.fn();
        const controller = new PublicController(null, { customerAction } as any, null, null, undefined, null);
        await expect(controller.portalQuoteAction('demo', { action: 'UNKNOWN' } as any, {}))
            .rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
        expect(customerAction).not.toHaveBeenCalled();
    });

    it('omits internal quote fields from the action response', async () => {
        const customerAction = jest.fn().mockResolvedValue({
            status: 'SO_PENDING',
            note: 'Ghi chú gửi khách',
            internal_note: 'Ghi chú nội bộ',
            total_cost: 15,
            portal_view_logs: [],
            items: [{ sku: 'DEMO', internal_note: 'internal', product: { name: 'Demo', cost_price: 15 } }],
        });
        const manager: any = {
            transaction: jest.fn((cb: any) => cb(manager)),
            findOne: jest.fn(async (entity: string) => {
                if (entity === 'SalesOrder') return { id: 1, customer_id: 12 };
                if (entity === 'Customer') return { id: 12, phone: '0900000001', contacts: [] };
                return null;
            }),
        };
        const controller = new PublicController({ manager } as any, { customerAction } as any, null, null, undefined, null);
        const result = await controller.portalQuoteAction('demo', { action: 'ACCEPT', verification: '0900000001' }, { headers: {} });
        expect(result).toEqual({
            status: 'SO_PENDING',
            note: 'Ghi chú gửi khách',
            items: [{ sku: 'DEMO', product: { name: 'Demo' } }],
        });
        expect(result).not.toHaveProperty('internal_note');
    });

    it('omits internal_note from getPortalQuote response while keeping customer note', async () => {
        const getQuoteByUuid = jest.fn().mockResolvedValue({
            id: 1,
            uuid: 'demo',
            order_code: 'BG-DEMO-01',
            status: 'QUOTATION',
            note: 'Ghi chú gửi khách',
            internal_note: 'Ghi chú nội bộ',
            items: [{ sku: 'DEMO', internal_note: 'internal', product: { name: 'Demo', cost_price: 15 } }],
        });
        const controller = new PublicController(
            { findOne: jest.fn().mockResolvedValue(null) } as any,
            { getQuoteByUuid, updateViewLogs: jest.fn() } as any,
            { getCompanyConfig: jest.fn().mockResolvedValue({}) } as any,
            null,
            undefined,
            null,
        );
        const result: any = await controller.getPortalQuote('demo', { headers: {}, socket: {} });
        expect(result.note).toBe('Ghi chú gửi khách');
        expect(result.has_verification_contact).toBe(false);
        expect(result).not.toHaveProperty('internal_note');
        expect(result.items[0]).not.toHaveProperty('internal_note');
    });

    it('omits customer and contact phone/email from getPortalQuote and portalQuoteAction responses while keeping VAT display fields and order receiver_phone', async () => {
        const customerPayload = {
            id: 12,
            code: 'KH-001',
            name: 'Công ty Demo 01',
            phone: '0900000001',
            email: 'owner@example.com',
            address: '123 Đường Demo',
            legal_name: 'Công ty TNHH Demo 01',
            legal_address: '456 Đường Pháp Lý',
            tax_code: '0101234567',
            einvoice_email: 'einvoice@example.com',
            contacts: [
                { id: 1, full_name: 'Người nhận Demo', job_title: 'Mua hàng', phone: '0900000002', email: 'buyer@example.com' },
            ],
        };
        const getQuoteByUuid = jest.fn().mockResolvedValue({
            id: 1,
            uuid: 'demo',
            order_code: 'BG-DEMO-01',
            status: 'QUOTATION',
            receiver_phone: '0900000099',
            contact_phone: '0900000088',
            customer: customerPayload,
            items: [],
        });
        const customerAction = jest.fn().mockResolvedValue({
            id: 1,
            uuid: 'demo',
            status: 'SO_PENDING',
            receiver_phone: '0900000099',
            customer: customerPayload,
            items: [],
        });
        const manager: any = {
            transaction: jest.fn((cb: any) => cb(manager)),
            findOne: jest.fn(async (entity: string) => {
                if (entity === 'SalesOrder') return { id: 1, customer_id: 12 };
                if (entity === 'Customer') return { id: 12, phone: '0900000001', contacts: [] };
                return null;
            }),
        };
        const controller = new PublicController(
            { findOne: jest.fn().mockResolvedValue(null), manager } as any,
            { getQuoteByUuid, updateViewLogs: jest.fn(), customerAction } as any,
            { getCompanyConfig: jest.fn().mockResolvedValue({}) } as any,
            null,
            undefined,
            null,
        );

        const quoteRes: any = await controller.getPortalQuote('demo', { headers: {}, socket: {} });
        expect(quoteRes.has_verification_contact).toBe(true);
        expect(quoteRes.customer).toEqual({
            name: 'Công ty Demo 01',
            address: '123 Đường Demo',
            legal_name: 'Công ty TNHH Demo 01',
            legal_address: '456 Đường Pháp Lý',
            tax_code: '0101234567',
            einvoice_email: 'einvoice@example.com',
            contacts: [{ full_name: 'Người nhận Demo' }],
        });
        expect(quoteRes.customer).not.toHaveProperty('phone');
        expect(quoteRes.customer).not.toHaveProperty('email');
        expect(quoteRes.customer).not.toHaveProperty('id');
        expect(quoteRes.customer).not.toHaveProperty('code');
        expect(quoteRes.customer.contacts[0]).not.toHaveProperty('phone');
        expect(quoteRes.customer.contacts[0]).not.toHaveProperty('email');
        expect(quoteRes.customer.contacts[0]).not.toHaveProperty('id');
        expect(quoteRes.customer.contacts[0]).not.toHaveProperty('job_title');
        expect(quoteRes.receiver_phone).toBe('0900000099');
        expect(quoteRes.contact_phone).toBe('0900000088');

        const actionRes: any = await controller.portalQuoteAction(
            'demo',
            { action: 'ACCEPT', verification: '0900000001' },
            { headers: {} },
        );
        expect(actionRes.customer).toEqual(quoteRes.customer);
        expect(actionRes.customer).not.toHaveProperty('phone');
        expect(actionRes.customer).not.toHaveProperty('email');
        expect(actionRes.customer.contacts[0]).not.toHaveProperty('phone');
        expect(actionRes.customer.contacts[0]).not.toHaveProperty('email');
    });

    it('omits customer phone/email and contact_phone on design order getPortalQuote', async () => {
        const controller = new PublicController(
            { findOne: jest.fn().mockResolvedValue(null) } as any,
            { getQuoteByUuid: jest.fn().mockResolvedValue(null), updateViewLogs: jest.fn() } as any,
            { getCompanyConfig: jest.fn().mockResolvedValue({}) } as any,
            null,
            {
                getDesignOrderByUuid: jest.fn().mockResolvedValue({
                    id: 77,
                    code: 'TK-001',
                    school_name: 'Trường Demo 01',
                    contact_phone: '0900000001',
                    product_type: 'Áo lớp',
                    quantity: 50,
                    created_at: new Date('2026-12-01T00:00:00Z'),
                    customer: {
                        name: 'Trường Demo 01',
                        phone: '0900000001',
                        email: 'school@example.com',
                        contacts: [{ full_name: 'Thầy Demo', phone: '0900000002', email: 'teacher@example.com' }],
                    },
                }),
            } as any,
            null,
        );

        const res: any = await controller.getPortalQuote('design-uuid', { headers: {}, socket: {} });
        expect(res.is_design_order).toBe(true);
        expect(res.customer).toEqual({ name: 'Trường Demo 01' });
        expect(res).not.toHaveProperty('contact_phone');
        expect(res.customer).not.toHaveProperty('phone');
        expect(res.customer).not.toHaveProperty('email');
        expect(res.customer).not.toHaveProperty('contacts');
    });
});
