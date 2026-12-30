import { PublicController } from '../public.controller';
import { findPortalOrderPayments, toSafePortalPaymentDto } from '../../finance/order-payment';

describe('Portal public API & DRAFT payments (RCP-RULES #1)', () => {
    it('findPortalOrderPayments keeps non-returned DRAFTs and hides returned DRAFTs', async () => {
        const repo: any = {
            find: jest.fn().mockResolvedValue([
                { id: 1, status: 'COMPLETED', type: 'INCOME', reference_type: 'SALES', amount: 200000, is_external_order: false },
                { id: 2, status: 'DRAFT', type: 'INCOME', reference_type: 'SALES', amount: 150000, payment_return_reason: null, is_external_order: false },
                { id: 3, status: 'DRAFT', type: 'INCOME', reference_type: 'SALES', amount: 100000, payment_return_reason: 'Sai số tiền', is_external_order: false },
                { id: 4, status: 'DRAFT', type: 'INCOME', reference_type: 'SALES', amount: 50000, payment_return_reason: '   ', is_external_order: false },
            ]),
        };

        const rows = await findPortalOrderPayments(repo, 'SO-DEMO-01');
        expect(rows.map((r) => r.id)).toEqual([1, 2, 4]);
    });

    it('getPortalQuote hides returned DRAFTs and strips internal fields from public payments', async () => {
        const quote = {
            id: 10,
            uuid: '00000000-0000-4000-8000-000000000010',
            order_code: 'SO-DEMO-10',
            status: 'SO_CONFIRMED',
            total_amount: 1000000,
            paid_amount: 200000,
            payments: [
                {
                    id: 11,
                    date: '2026-12-20',
                    created_at: new Date('2026-12-20T01:00:00Z'),
                    type: 'INCOME' as const,
                    status: 'COMPLETED' as const,
                    amount: 200000,
                    description: '[ĐẶT CỌC] Thu nội bộ',
                    cash_account_id: 2,
                    cash_account: { id: 2, name: 'Quỹ tiền mặt' },
                    created_by: 'nhanvien.demo',
                    payment_return_reason: null,
                },
                {
                    id: 12,
                    date: '2026-12-21',
                    created_at: new Date('2026-12-21T01:00:00Z'),
                    type: 'INCOME' as const,
                    status: 'DRAFT' as const,
                    amount: 300000,
                    description: 'Chờ kế toán duyệt',
                    cash_account_id: 3,
                    created_by: 'sale.demo',
                    payment_return_reason: null,
                },
                {
                    id: 13,
                    date: '2026-12-22',
                    created_at: new Date('2026-12-22T01:00:00Z'),
                    type: 'INCOME' as const,
                    status: 'DRAFT' as const,
                    amount: 100000,
                    payment_return_reason: 'Chưa thấy tiền về',
                    cash_account_id: 3,
                    created_by: 'sale.demo',
                },
            ],
        };

        const configRepo: any = { findOne: jest.fn().mockResolvedValue(null) };
        const salesService: any = {
            getQuoteByUuid: jest.fn().mockResolvedValue(quote),
            updateViewLogs: jest.fn().mockResolvedValue(undefined),
        };
        const systemService: any = { getCompanyConfig: jest.fn().mockResolvedValue({}) };
        const demoModeService: any = { isDemoMode: jest.fn().mockReturnValue(false) };

        const controller = new PublicController(
            configRepo,
            salesService,
            systemService,
            {} as any,
            undefined,
            demoModeService,
        );

        const res = await controller.getPortalQuote(quote.uuid, { headers: {}, ip: '127.0.0.1' });
        expect(res.payments).toHaveLength(2);
        expect(res.payments.map((p: any) => p.id)).toEqual([11, 12]);
        for (const p of res.payments) {
            expect(Object.keys(p).sort()).toEqual([
                'amount',
                'created_at',
                'date',
                'id',
                'payment_kind',
                'status',
                'type',
            ]);
            expect(p.payment_return_reason).toBeUndefined();
            expect(p.cash_account).toBeUndefined();
            expect(p.cash_account_id).toBeUndefined();
            expect(p.created_by).toBeUndefined();
            expect(p.description).toBeUndefined();
        }
        expect(toSafePortalPaymentDto(quote.payments[1] as any).status).toBe('DRAFT');
    });
});
