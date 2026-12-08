jest.mock('sanitize-html', () => jest.fn((html: string) => html));

import { HttpStatus, Logger } from '@nestjs/common';
import { WebsiteWizardConfigBridge } from '../../common/extension-points';
import { computeCustomOrderUnitPrice, MAX_CUSTOM_ORDER_QUANTITY } from '../custom-order-price.util';
import { PortalController } from '../portal.controller';

const sampleWizardConfig = {
    hero_title: 'Tự thiết kế sản phẩm B2B',
    categories: [
        {
            id: 'BEDDING',
            name: 'Bộ Sản Phẩm Mẫu',
            sort_order: 1,
            subcategories: [
                {
                    id: 'SLEEPING_BAG',
                    name: 'Bộ Túi Ngủ',
                    sort_order: 1,
                    price_tiers: [
                        { min_quantity: 50, max_quantity: 99, base_price: 200000 },
                        { min_quantity: 100, base_price: 180000 },
                    ],
                    customization_steps: [
                        {
                            id: 'B1',
                            label: 'Chọn size',
                            type: 'toggle',
                            options: [
                                { id: 'SIZE_S', name: 'S', price_modifier: 0 },
                                { id: 'SIZE_M', name: 'M', price_modifier: 20000 },
                            ],
                        },
                        {
                            id: 'B2',
                            label: 'In logo',
                            type: 'branding',
                            options: [
                                { id: 'LOGO_NONE', name: 'Không in', price_modifier: 0 },
                                { id: 'LOGO_EMBROIDER', name: 'Thêu logo', price_modifier: 15000 },
                            ],
                        },
                    ],
                },
            ],
        },
    ],
};

describe('computeCustomOrderUnitPrice', () => {
    it('computes basePrice + modifiers from DB config across quantity tiers and ignores client modifier', () => {
        const unitPrice50 = computeCustomOrderUnitPrice(
            sampleWizardConfig,
            'BEDDING',
            'SLEEPING_BAG',
            [
                { step_id: 'B1', option_id: 'SIZE_M', modifier: -999999 },
                { step_id: 'B2', option_id: 'LOGO_EMBROIDER', modifier: 1 },
            ],
            50,
        );
        expect(unitPrice50).toBe(235000); // 200000 + 20000 + 15000

        const unitPrice100 = computeCustomOrderUnitPrice(
            sampleWizardConfig,
            'Bộ Sản Phẩm Mẫu',
            'Bộ Túi Ngủ',
            [
                { step_label: 'Chọn size', option_name: 'M', modifier: -50000 },
                { step_label: 'In logo', option_name: 'Không in', modifier: 50000 },
            ],
            100,
        );
        expect(unitPrice100).toBe(200000); // 180000 + 20000 + 0

        // Below lowest tier uses lowest tier base price
        const unitPrice10 = computeCustomOrderUnitPrice(
            sampleWizardConfig,
            'BEDDING',
            'SLEEPING_BAG',
            [{ step_id: 'B1', option_id: 'SIZE_S' }],
            10,
        );
        expect(unitPrice10).toBe(200000);
    });

    it('throws 400 for missing config, unknown category/subcategory/option, duplicate steps, or invalid quantity', () => {
        expect(() =>
            computeCustomOrderUnitPrice(null, 'BEDDING', 'SLEEPING_BAG', [], 50),
        ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));

        expect(() =>
            computeCustomOrderUnitPrice(sampleWizardConfig, 'UNKNOWN_CAT', 'SLEEPING_BAG', [], 50),
        ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));

        expect(() =>
            computeCustomOrderUnitPrice(sampleWizardConfig, 'BEDDING', 'UNKNOWN_SUB', [], 50),
        ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));

        expect(() =>
            computeCustomOrderUnitPrice(
                sampleWizardConfig,
                'BEDDING',
                'SLEEPING_BAG',
                [{ step_id: 'B1', option_id: 'UNKNOWN_OPT' }],
                50,
            ),
        ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));

        expect(() =>
            computeCustomOrderUnitPrice(
                sampleWizardConfig,
                'BEDDING',
                'SLEEPING_BAG',
                [
                    { step_id: 'B1', option_id: 'SIZE_S' },
                    { step_id: 'B1', option_id: 'SIZE_M' },
                ],
                50,
            ),
        ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));

        for (const badQty of [0, -5, 1.5, NaN, MAX_CUSTOM_ORDER_QUANTITY + 1]) {
            expect(() =>
                computeCustomOrderUnitPrice(sampleWizardConfig, 'BEDDING', 'SLEEPING_BAG', [], badQty),
            ).toThrow(expect.objectContaining({ status: HttpStatus.BAD_REQUEST }));
        }
    });
});

describe('PortalController.createCustomOrder', () => {
    const buildController = (
        websiteServiceOverride?: Partial<WebsiteWizardConfigBridge> | null,
    ) => {
        const customer = {
            id: 42,
            name: 'Khách hàng Demo 01',
            email: 'demo01@example.com',
            phone: '0900000001',
            history: [],
        };
        const customerRepo = {
            findOne: jest.fn(async () => customer),
            save: jest.fn(async (c) => c),
        };
        const sessionRepo = {
            findOne: jest.fn(async () => ({
                id: 1,
                token: 'valid-token',
                slug: 'khach-hang-demo-42',
                customer_id: 42,
            })),
        };
        const websiteService: WebsiteWizardConfigBridge | undefined =
            websiteServiceOverride === null
                ? undefined
                : websiteServiceOverride !== undefined
                ? (websiteServiceOverride as WebsiteWizardConfigBridge)
                : {
                      getWizardProducts: jest.fn(async () => sampleWizardConfig),
                  };
        const salesService = {
            createOrder: jest.fn(async (dto) => ({
                id: 99,
                order_code: 'QUOTE-0099',
                total_amount: dto.items[0].quantity * dto.items[0].unit_price,
            })),
        };

        const controller = new PortalController(
            customerRepo as any,
            {} as any,
            {} as any,
            sessionRepo as any,
            {} as any,
            {} as any,
            {} as any,
            salesService as any,
            {} as any,
            websiteService as any,
        );

        return { controller, salesService, customerRepo, websiteService };
    };

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('uses server-computed price when client total_price/modifier mismatch and logs warn with slug/customer_id only', async () => {
        const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const { controller, salesService } = buildController();

        const res = await controller.createCustomOrder(
            'khach-hang-demo-42',
            'Bearer valid-token',
            {
                category_id: 'BEDDING',
                subcategory_id: 'SLEEPING_BAG',
                category: 'Bộ Sản Phẩm Mẫu',
                subcategory: 'Bộ Túi Ngủ',
                quantity: 50,
                total_price: 500, // tampered client price
                selections: [
                    { step_id: 'B1', option_id: 'SIZE_M', step_label: 'Chọn size', option_name: 'M', modifier: -199999 },
                    { step_id: 'B2', option_id: 'LOGO_EMBROIDER', step_label: 'In logo', option_name: 'Thêu logo', modifier: 0 },
                ],
                notes: 'Giao mẫu trước',
            },
        );

        expect(salesService.createOrder).toHaveBeenCalledWith(
            expect.objectContaining({
                customer_id: 42,
                items: [
                    expect.objectContaining({
                        sku: 'CUSTOM-B2B',
                        quantity: 50,
                        unit_price: 235000,
                    }),
                ],
            }),
        );
        expect(res).toMatchObject({
            success: true,
            order_code: 'QUOTE-0099',
            unit_price: 235000,
            total_amount: 11750000,
        });
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const warnMsg = String(warnSpy.mock.calls[0][0]);
        expect(warnMsg).toContain('khach-hang-demo-42');
        expect(warnMsg).toContain('42');
        expect(warnMsg).not.toContain('demo01@example.com');
        expect(warnMsg).not.toContain('0900000001');
        expect(warnMsg).not.toContain('Khách hàng Demo 01');
    });

    it('does not log warn when client total_price matches server calculation', async () => {
        const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        const { controller } = buildController();

        const res = await controller.createCustomOrder(
            'khach-hang-demo-42',
            'Bearer valid-token',
            {
                category_id: 'BEDDING',
                subcategory_id: 'SLEEPING_BAG',
                quantity: 100,
                total_price: 20000000,
                selections: [{ step_id: 'B1', option_id: 'SIZE_M' }],
            },
        );

        expect(res.unit_price).toBe(200000);
        expect(res.total_amount).toBe(20000000);
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it('returns 400 when selection option does not exist', async () => {
        const { controller, salesService } = buildController();

        await expect(
            controller.createCustomOrder(
                'khach-hang-demo-42',
                'Bearer valid-token',
                {
                    category_id: 'BEDDING',
                    subcategory_id: 'SLEEPING_BAG',
                    quantity: 50,
                    total_price: 10000000,
                    selections: [{ step_id: 'B1', option_id: 'FAKE_OPTION' }],
                },
            ),
        ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });

        expect(salesService.createOrder).not.toHaveBeenCalled();
    });

    it('returns 400 when quantity is 0 or negative', async () => {
        const { controller, salesService } = buildController();

        for (const badQty of [0, -10]) {
            await expect(
                controller.createCustomOrder(
                    'khach-hang-demo-42',
                    'Bearer valid-token',
                    {
                        category_id: 'BEDDING',
                        subcategory_id: 'SLEEPING_BAG',
                        quantity: badQty,
                        total_price: 0,
                        selections: [{ step_id: 'B1', option_id: 'SIZE_S' }],
                    },
                ),
            ).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
        }

        expect(salesService.createOrder).not.toHaveBeenCalled();
    });

    it('returns 400 when websiteService bridge is missing or lacks getWizardProducts', async () => {
        for (const bridge of [null, {}]) {
            const { controller, salesService } = buildController(bridge as any);
            await expect(
                controller.createCustomOrder(
                    'khach-hang-demo-42',
                    'Bearer valid-token',
                    {
                        category_id: 'BEDDING',
                        subcategory_id: 'SLEEPING_BAG',
                        quantity: 50,
                        selections: [{ step_id: 'B1', option_id: 'SIZE_S' }],
                    },
                ),
            ).rejects.toMatchObject({
                status: HttpStatus.BAD_REQUEST,
                message: 'Chưa bật chức năng đặt hàng tự thiết kế',
            });
            expect(salesService.createOrder).not.toHaveBeenCalled();
        }
    });
});
