import { INTERNAL_PRODUCTION_CUSTOMER_NAME, isInternalProductionOrder } from '../internal-production-order';

describe('isInternalProductionOrder', () => {
    it('nhận đơn sản xuất nội bộ: không khách + tên quy ước', () => {
        expect(isInternalProductionOrder({ customer: null, customer_name: INTERNAL_PRODUCTION_CUSTOMER_NAME })).toBe(true);
        expect(isInternalProductionOrder({ customer_id: null, customer_name: ` ${INTERNAL_PRODUCTION_CUSTOMER_NAME} ` })).toBe(true);
    });
    it('không nhận đơn có khách, kể cả trùng tên', () => {
        expect(isInternalProductionOrder({ customer: { id: 5 }, customer_name: INTERNAL_PRODUCTION_CUSTOMER_NAME })).toBe(false);
        expect(isInternalProductionOrder({ customer_id: 5, customer_name: INTERNAL_PRODUCTION_CUSTOMER_NAME })).toBe(false);
    });
    it('không nhận đơn khách lẻ/khác tên hoặc rỗng', () => {
        expect(isInternalProductionOrder({ customer: null, customer_name: 'Khách lẻ' })).toBe(false);
        expect(isInternalProductionOrder(null)).toBe(false);
    });
});
