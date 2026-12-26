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

describe('Portal không trả nội dung hợp đồng khi chưa được phép hiển thị', () => {
    const controller = new PublicController(null as any, null as any, null as any, null as any, null as any, null as any);
    const base = { id: 1, contract_html: '<p>Noi dung hop dong Test</p>', contract_variables: { is_contract_visible: true, sign_date: '01/01/2027', template_id: 3 } };

    it('bản nháp: bỏ contract_html và biến hợp đồng', () => {
        const safe = (controller as any).toPublicQuote({ ...base, contract_status: 'DRAFT' });
        expect(safe).not.toHaveProperty('contract_html');
        expect(safe.contract_variables).toEqual({ is_contract_visible: false });
        expect(JSON.stringify(safe)).not.toMatch(/Noi dung hop dong Test|01\/01\/2027/);
    });

    it('chính thức nhưng tắt "Cho khách xem": bỏ nội dung', () => {
        const safe = (controller as any).toPublicQuote({ ...base, contract_status: 'OFFICIAL', contract_variables: { ...base.contract_variables, is_contract_visible: false } });
        expect(safe).not.toHaveProperty('contract_html');
        expect(safe.contract_variables).toEqual({ is_contract_visible: false });
        expect(JSON.stringify(safe)).not.toMatch(/Noi dung hop dong Test/);
    });

    it.each(['', '   '])('chính thức và cho khách xem nhưng HTML là "%s": ẩn hợp đồng', (contract_html) => {
        const safe = (controller as any).toPublicQuote({ ...base, contract_status: 'OFFICIAL', contract_html });
        const json = JSON.parse(JSON.stringify(safe));
        expect(json).not.toHaveProperty('contract_html');
        expect(json.contract_variables).toEqual({ is_contract_visible: false });
    });

    it.each([{ contract_status: null }, {}])('đơn cũ chưa đặt cờ hiển thị với %j: giữ nội dung', (status) => {
        const legacy = (controller as any).toPublicQuote({ ...base, ...status, contract_variables: { sign_date: base.contract_variables.sign_date } });
        expect(legacy.contract_html).toBe(base.contract_html);
    });

    it('chính thức và cho khách xem (hoặc dữ liệu cũ chưa có cờ): giữ nội dung', () => {
        const shown = (controller as any).toPublicQuote({ ...base, contract_status: 'OFFICIAL' });
        expect(shown.contract_html).toBe(base.contract_html);
        expect(shown.contract_variables.sign_date).toBe('01/01/2027');
        const legacy = (controller as any).toPublicQuote({ ...base, contract_status: 'OFFICIAL', contract_variables: { sign_date: '01/01/2027' } });
        expect(legacy.contract_html).toBe(base.contract_html);
    });
});
