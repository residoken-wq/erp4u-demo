import { RBAC_KEY } from '../../auth/permissions.decorator';
import { SystemController } from '../system.controller';
import { SystemService } from '../system.service';

describe('Company configuration', () => {
    const fields = {
        COMPANY_NAME: 'Công ty Test 01',
        COMPANY_ADDRESS: 'Địa chỉ Test 01',
    };
    const privateFields = {
        COMPANY_BANK_ACCOUNT: '0000000000', COMPANY_BANK_NAME: 'Demo', COMPANY_BANK_HOLDER: 'Demo',
        COMPANY_REPRESENTATIVE: 'Demo', COMPANY_STAMP_IMAGE: 'demo.png', COMPANY_SIGNATURE_IMAGE: 'demo.png',
        COMPANY_TAX_CODE: '0000000000', COMPANY_PHONE: '0900000001', COMPANY_EMAIL: 'demo@example.com',
        COMPANY_WEBSITE: 'https://example.com', PRINT_HEADER_BANNER: 'demo.png',
        PRINT_PRIMARY_COLOR: '#ffffff', PRINT_CUSTOM_NOTE_FOOTER: 'Demo',
    };
    const findByIds = jest.fn(async () =>
        Object.entries({ ...fields, ...privateFields }).map(([key, value]) => ({ key, value })));
    const service = Object.assign(Object.create(SystemService.prototype), { configRepo: { findByIds } });
    const controller = new SystemController(service);

    it('only requests and returns purchase portal fields even if storage returns extra rows', async () => {
        const result = await controller.getCompanyConfig();
        expect(findByIds).toHaveBeenCalledWith(Object.keys(fields));
        expect(result).toEqual(fields);
        for (const key of Object.keys(privateFields)) expect(result).not.toHaveProperty(key);
    });

    it('keeps the full print configuration on the internal route', async () => {
        expect(Reflect.getMetadata(RBAC_KEY, controller.getInternalCompanyConfig)).toEqual({ tier: 'AUTH' });
        expect(await controller.getInternalCompanyConfig()).toMatchObject({
            ...fields, COMPANY_BANK_ACCOUNT: '0000000000', COMPANY_STAMP_IMAGE: 'demo.png',
        });
    });
});
