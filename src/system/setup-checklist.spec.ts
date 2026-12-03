import { SystemService } from './system.service';

describe('Setup checklist', () => {
    it('derives completion from saved company and catalog data and preserves manual evidence', async () => {
        const company = { COMPANY_NAME: 'Công ty Demo', COMPANY_ADDRESS: ' ' };
        const catalog = { product: true, material: false };
        const smtp = { done: true, updatedAt: '2026-12-03T00:00:00Z', updatedBy: 1 };
        const config = {
            manager: { getRepository: () => ({ exists: async () => catalog.product }) },
            findOneBy: async ({ key }) => key === 'SETUP_CHECKLIST_smtp' ? { value: JSON.stringify(smtp) } : null,
        };
        const service = new SystemService(config as any, null, null, null, null, null,
            { hasMaterials: async () => catalog.material } as any);
        jest.spyOn(service, 'getValue').mockImplementation(async key => company[key]);

        await expect(service.getSetupChecklist()).resolves.toEqual({
            company: false, catalog: false,
            confirmations: { users: null, warehouses: null, openingStock: null, smtp },
        });
        company.COMPANY_ADDRESS = 'Địa chỉ Demo';
        catalog.material = true;
        await expect(service.getSetupChecklist()).resolves.toMatchObject({ company: true, catalog: true });
    });

    it('stores each manual step independently and rejects writes to derived steps', async () => {
        const upsert = jest.fn();
        const service = new SystemService({ upsert } as any, null, null, null, null, null, null);
        const result = await service.saveSetupConfirmation('openingStock', false, 1);
        expect(result).toMatchObject({ done: false, updatedBy: 1 });
        expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
            key: 'SETUP_CHECKLIST_openingStock', value: JSON.stringify(result),
        }), ['key']);
        await expect(service.saveSetupConfirmation('company', true, 1)).rejects.toThrow();
        expect(upsert).toHaveBeenCalledTimes(1);
    });
});
