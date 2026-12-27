import {
    INTERNAL_PRODUCTION_CUSTOMER_NAME,
    INTERNAL_PRODUCTION_CUSTOMER_PARAM,
    excludeInternalProductionSql,
    isInternalProductionOrder,
} from '../internal-production-order';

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

describe('excludeInternalProductionSql', () => {
    it('trả về mệnh đề NOT cho QueryBuilder với tham số đặt tên', () => {
        expect(excludeInternalProductionSql('o')).toBe(
            `NOT (o.customer_id IS NULL AND TRIM(COALESCE(o.customer_name, '')) = :${INTERNAL_PRODUCTION_CUSTOMER_PARAM})`,
        );
    });

    it('hỗ trợ placeholder vị trí cho raw SQL', () => {
        expect(excludeInternalProductionSql('so', '$3')).toBe(
            "NOT (so.customer_id IS NULL AND TRIM(COALESCE(so.customer_name, '')) = $3)",
        );
    });

    it('chặn alias hoặc tên tham số không hợp lệ', () => {
        expect(() => excludeInternalProductionSql('o; DROP TABLE sales_orders')).toThrow();
        expect(() => excludeInternalProductionSql('o', `'${INTERNAL_PRODUCTION_CUSTOMER_NAME}'`)).toThrow();
    });
});
