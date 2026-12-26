import { PublicController } from '../public.controller';

describe('Public quote contact and print data', () => {
    const employee = { id: 7, full_name: 'Nhân viên Test 01', phone: '0900000000', email: 'nv.test@example.com' };
    const publicCompany = {
        COMPANY_NAME: 'Công ty Demo', COMPANY_ADDRESS: 'Địa chỉ Demo', COMPANY_TAX_CODE: '0000000000',
        COMPANY_PHONE: '0900000001', COMPANY_EMAIL: 'demo@example.com',
        COMPANY_BANK_NAME: 'Bank Demo', COMPANY_BANK_ACCOUNT: '000000001', COMPANY_BANK_HOLDER: 'Công ty Demo',
    };
    const official = { contract_status: 'OFFICIAL', contract_html: '<p>Demo</p>' };

    async function get(patch: object, design = false) {
        const quote = { id: 1, status: 'QUOTATION', created_by: employee, ...patch };
        const controller = new PublicController(
            { findOne: jest.fn() } as any,
            { getQuoteByUuid: async () => design ? null : { ...quote, assigned_to: employee }, updateViewLogs: jest.fn() } as any,
            { getCompanyConfig: async () => ({
                ...publicCompany, COMPANY_REPRESENTATIVE: 'Đại diện Demo', COMPANY_STAMP_IMAGE: '/uploads/demo.png',
                COMPANY_WEBSITE: 'https://example.com', PRINT_PRIMARY_COLOR: '#ffffff', EXTRA: 'demo',
            }) } as any,
            null, { getDesignOrderByUuid: async () => ({ ...quote, designer: employee }) } as any, null,
        );
        return controller.getPortalQuote('demo', { headers: {} });
    }

    it.each([false, true])('limits staff and company fields (design=%s)', async design => {
        const result = await get(official, design);
        expect(result.assigned_to).toEqual({ full_name: employee.full_name });
        expect(result).not.toHaveProperty('created_by');
        expect(JSON.stringify(result)).not.toContain(employee.phone);
        expect(JSON.stringify(result)).not.toContain(employee.email);
        expect(result.company_info).toEqual(publicCompany);
        if (design) expect(result).not.toHaveProperty('company_stamp_image');
        else expect(result.company_stamp_image).toBe('/uploads/demo.png');
    });

    it.each([
        {}, { ...official, contract_status: 'DRAFT' }, { ...official, contract_status: null },
        { ...official, contract_html: ' ' }, { ...official, contract_variables: { is_contract_visible: false } },
        { ...official, status: 'CANCELLED' },
    ])('omits the stamp for %j', async patch => {
        const result = await get(patch);
        expect(result).not.toHaveProperty('company_stamp_image');
        expect(result.company_info).toEqual(publicCompany);
    });
});
