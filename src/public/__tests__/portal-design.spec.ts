import { ConflictException, NotFoundException } from '@nestjs/common';
import { canPortalRespondToDesign, assertPortalDesignRespondable, portalDesignStatus } from '../portal-design-status';
import { PublicController } from '../public.controller';

describe('portalDesignStatus', () => {
    it('ghi nhận duyệt mẫu', () => {
        expect(portalDesignStatus('ACCEPT')).toBe('CUSTOMER_APPROVED');
    });

    it('trả mẫu về bước thiết kế khi khách yêu cầu sửa', () => {
        expect(portalDesignStatus('REJECT')).toBe('DESIGNING');
    });
});

describe('canPortalRespondToDesign', () => {
    it.each(['DEMO_SENT', 'CUSTOMER_REVIEWING'])('cho phép khi %s', status => {
        expect(canPortalRespondToDesign(status)).toBe(true);
        expect(() => assertPortalDesignRespondable(status)).not.toThrow();
    });
    it.each(['INFO_COLLECTED', 'DESIGN_ASSIGNED', 'DESIGNING', 'CUSTOMER_APPROVED', 'SENT_TO_PRINT', 'PRINTING', 'PRINT_DONE', 'DELIVERED', 'CANCELLED', '', null, undefined])(
        'từ chối (409) khi %p', status => {
            expect(canPortalRespondToDesign(status as any)).toBe(false);
            expect(() => assertPortalDesignRespondable(status as any)).toThrow(ConflictException);
        });
});

describe('portalQuoteAction đơn thiết kế', () => {
    const run = (design: any, affected = 1, action: 'ACCEPT' | 'REJECT' = 'REJECT') => {
        const q: any = {}; q.update = () => q; q.set = () => q; q.where = () => q; q.execute = async () => ({ affected });
        const manager: any = { createQueryBuilder: () => q, query: jest.fn(), connection: { options: { type: 'postgres' } } };
        const host = { transaction: (cb: any) => cb(manager) };
        const updateDesignOrderStatus = jest.fn();
        const controller = new PublicController(
            { manager: host } as any, null, null, null, { getDesignOrderByUuid: async () => design, updateDesignOrderStatus } as any, null,
        );
        return { updateDesignOrderStatus, call: () => (controller as any).portalQuoteAction('demo', { action }, { headers: {} }) , manager };
    };

    it('409 và không gọi cập nhật khi đơn đã duyệt', async () => {
        const { call, updateDesignOrderStatus } = run({ id: 1, status: 'CUSTOMER_APPROVED' });
        await expect(call()).rejects.toThrow(ConflictException);
        expect(updateDesignOrderStatus).not.toHaveBeenCalled();
    });

    it('409 khi UPDATE có điều kiện không đổi dòng nào (gửi đồng thời)', async () => {
        const { call, updateDesignOrderStatus } = run({ id: 1, status: 'DEMO_SENT' }, 0);
        await expect(call()).rejects.toThrow(ConflictException);
        expect(updateDesignOrderStatus).not.toHaveBeenCalled();
    });

    it('REJECT khi đang chờ duyệt: về DESIGNING', async () => {
        const { call, updateDesignOrderStatus } = run({ id: 1, status: 'CUSTOMER_REVIEWING' });
        await expect(call()).resolves.toEqual({ id: 1, status: 'DESIGNING' });
        expect(updateDesignOrderStatus).toHaveBeenCalledWith(1, 'DESIGNING', expect.anything());
    });
});

describe('getPortalQuote', () => {
    const getQuoteByUuid = jest.fn();
    const getDesignOrderByUuid = jest.fn();
    const updateViewLogs = jest.fn();
    const controller = new PublicController(
        { findOne: jest.fn() } as any,
        { getQuoteByUuid, updateViewLogs } as any,
        { getCompanyConfig: jest.fn() } as any,
        null, { getDesignOrderByUuid } as any, null,
    );
    const get = () => controller.getPortalQuote('demo', { headers: {} });

    beforeEach(() => { jest.clearAllMocks(); });

    it('tìm đơn thiết kế khi không có báo giá và không ghi log vào đơn bán trùng ID', async () => {
        getQuoteByUuid.mockRejectedValueOnce(new NotFoundException());
        getDesignOrderByUuid.mockResolvedValueOnce({
            id: 7, code: 'TK-01', contact_phone: '0900000001', customer: { email: 'demo@example.com' },
        });
        const result = await get();
        expect(getDesignOrderByUuid).toHaveBeenCalledWith('demo');
        expect(result).toMatchObject({ is_design_order: true, order_code: 'TK-01' });
        expect(result).not.toHaveProperty('contact_phone');
        expect(result).not.toHaveProperty('customer.email');
        expect(updateViewLogs).not.toHaveBeenCalled();
    });

    it('trả 404 khi cả hai đều không có', async () => {
        getQuoteByUuid.mockRejectedValueOnce(new NotFoundException());
        getDesignOrderByUuid.mockResolvedValueOnce(null);
        await expect(get()).rejects.toThrow(NotFoundException);
        expect(getDesignOrderByUuid).toHaveBeenCalledWith('demo');
    });

    it('giữ nguyên lỗi khác của dịch vụ bán hàng', async () => {
        const error = new Error('Demo');
        getQuoteByUuid.mockRejectedValueOnce(error);
        await expect(get()).rejects.toBe(error);
        expect(getDesignOrderByUuid).not.toHaveBeenCalled();
    });
});
