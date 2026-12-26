import { NotFoundException } from '@nestjs/common';
import { portalDesignStatus } from '../portal-design-status';
import { PublicController } from '../public.controller';

describe('portalDesignStatus', () => {
    it('ghi nhận duyệt mẫu', () => {
        expect(portalDesignStatus('ACCEPT')).toBe('CUSTOMER_APPROVED');
    });

    it('trả mẫu về bước thiết kế khi khách yêu cầu sửa', () => {
        expect(portalDesignStatus('REJECT')).toBe('DESIGNING');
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
