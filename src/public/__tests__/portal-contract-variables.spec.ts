import { PublicController } from '../public.controller';
import { filterPublicContractVariables, PUBLIC_CONTRACT_VAR_KEYS } from '../../sales/contract.helper';

describe('Portal chỉ nhận biến hợp đồng trong danh sách cho phép', () => {
    const vars = {
        is_contract_visible: true, include_product_list: true, sign_date: '20/12/2026', contract_code: 'TLG/2026-1',
        appendixImages: [], client_request_id: 'REQ-INTERNAL-1', promotion_id: 9, promotion_name: 'KM Test',
        promotion_discount_amount: 50000, promotion_usage_released: true, price_overridden: true,
        contract_order_hash: 'abc', seller_bank_account: '000111222', ghi_chu_noi_bo: 'khong cong khai',
    };

    it('lọc theo allowlist, loại khoá nội bộ', () => {
        const out = filterPublicContractVariables(vars)!;
        expect(Object.keys(out).sort()).toEqual([...PUBLIC_CONTRACT_VAR_KEYS].filter((k) => k in vars).sort());
        for (const k of ['client_request_id', 'promotion_id', 'promotion_name', 'price_overridden', 'contract_order_hash', 'ghi_chu_noi_bo']) {
            expect(out).not.toHaveProperty(k);
        }
        expect(filterPublicContractVariables(null)).toBeNull();
        expect(filterPublicContractVariables([1])).toBeNull();
    });

    it('toPublicQuote trả biến hợp đồng đã lọc nhưng vẫn giữ cờ hiển thị hợp đồng', () => {
        const controller = new PublicController(null as any, null as any, null as any, null as any, null as any, null as any);
        const safe = (controller as any).toPublicQuote({ id: 1, contract_html: '<p>HD</p>', contract_status: 'OFFICIAL', contract_variables: vars });
        expect(safe.contract_variables.is_contract_visible).toBe(true);
        expect(JSON.stringify(safe)).not.toMatch(/REQ-INTERNAL-1|promotion_|price_overridden/);
    });
});
