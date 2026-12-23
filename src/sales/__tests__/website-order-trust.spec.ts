import { HttpStatus } from '@nestjs/common';
import { SalesService } from '../sales.service';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { Customer } from '../../customers/customer.entity';
import { PaymentStatus } from '../sales-order.entity';
import { PortalController } from '../../public/portal.controller';

/**
 * GOLIVE-VERIFY1 / 38-02C: đơn WEBSITE / portal không được tin giá, tổng tiền, trạng thái do client gửi.
 */
describe('38-02C WEBSITE / portal order trust', () => {
    const catalog: Record<string, any> = {
        'SKU-WEB-01': { id: 101, sku: 'SKU-WEB-01', base_price: 120000, website_price: 110000, website_sale_price: 99000, is_active: true },
        'SKU-OFF-01': { id: 102, sku: 'SKU-OFF-01', base_price: 50000, is_active: false },
    };

    function makeSalesService() {
        const orderQb = {
            where: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null),
        };
        const orderRepo = {
            create: jest.fn((o) => ({ ...o })),
            save: jest.fn(async (o) => ({ id: 55, ...o })),
            createQueryBuilder: jest.fn(() => orderQb),
            manager: { create: jest.fn((_e, data) => data) },
        };
        const customerRepo = { findOne: jest.fn().mockResolvedValue({ id: 1, name: 'Khách Test 01', is_active: true }) };
        const manager = {
            getRepository: jest.fn((entity: any) => (entity === SalesOrder ? orderRepo : entity === Customer ? customerRepo : {})),
            create: jest.fn((_e, data) => data),
            createQueryBuilder: jest.fn(() => ({
                update: jest.fn().mockReturnThis(),
                set: jest.fn().mockReturnThis(),
                where: jest.fn().mockReturnThis(),
                execute: jest.fn().mockResolvedValue({ affected: 1 }),
            })),
        };
        const dataSource = { transaction: jest.fn(async (cb: (m: any) => Promise<any>) => cb(manager)) };
        const products = { findOneBySku: jest.fn(async (sku: string) => catalog[sku] ?? null) };
        const inventoryService = {
            getProductStocks: jest.fn(async (ids: number[]) =>
                ids.map((id) => ({ item_type: 'PRODUCT', item_id: id, warehouse_code: 'KHO_TP', quantity: 100 })),
            ),
        };
        const service = new SalesService(
            orderRepo as any, {} as any, {} as any, {} as any, {} as any,
            { findOne: jest.fn().mockResolvedValue({ id: 1, items: [] }) } as any,
            { find: jest.fn().mockResolvedValue([]), create: jest.fn((x) => x), save: jest.fn(async (x) => x) } as any,
            { logAction: jest.fn() } as any,
            {} as any, {} as any, {} as any, {} as any, {} as any, {} as any,
            customerRepo as any,
            products as any,
            inventoryService as any, {} as any,
            { create: jest.fn() } as any,
            {} as any, {} as any, {} as any, {} as any,
            undefined, undefined, undefined, undefined,
            dataSource as any,
        );
        return { service, orderRepo };
    }

    describe('SalesService.createOrder with order_source WEBSITE', () => {
        it('ignores tampered unit_price / subtotal / totals / payment / status fields', async () => {
            const { service } = makeSalesService();
            const saved: any = await service.createOrder({
                customer_id: 1,
                order_source: 'WEBSITE',
                items: [{ sku: 'SKU-WEB-01', quantity: 2, unit_price: 1, price: 1, subtotal: 2 }],
                total_amount: 2,
                paid_amount: 999999,
                payment_status: 'PAID',
                status: 'COMPLETED',
            });
            expect(saved.items[0].unit_price).toBe(99000);
            expect(saved.items[0].subtotal).toBe(198000);
            expect(saved.total_amount).toBe(198000);
            expect(saved.paid_amount).toBe(0);
            expect(saved.payment_status).toBe(PaymentStatus.UNPAID);
            expect(saved.status).toBe(SalesOrderStatus.SO_PENDING);
        });

        it.each([0, -1, 'abc', null])('rejects quantity %p with 400 and saves nothing', async quantity => {
            const { service, orderRepo } = makeSalesService();
            await expect(service.createOrder({
                customer_id: 1, order_source: 'WEBSITE', items: [{ sku: 'SKU-WEB-01', quantity }],
            })).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
            expect(orderRepo.save).not.toHaveBeenCalled();
        });

        it('rejects inactive and unknown products', async () => {
            const { service, orderRepo } = makeSalesService();
            await expect(service.createOrder({
                customer_id: 1, order_source: 'WEBSITE', items: [{ sku: 'SKU-OFF-01', quantity: 1 }],
            })).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
            await expect(service.createOrder({
                customer_id: 1, order_source: 'WEBSITE', items: [{ sku: 'SKU-NONE', quantity: 1, unit_price: 1 }],
            })).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
            expect(orderRepo.save).not.toHaveBeenCalled();
        });

        it.each([
            [{ discount_amount: 500000 }],
            [{ discount_rate: 150 }],
            [{ discount_amount: -1 }],
            [{ shipping_fee: -1 }],
            [{ vat_rate: -5 }],
            [{ vat_rate: 101 }],
        ])('rejects out-of-range order-level money fields %o', async extra => {
            const { service, orderRepo } = makeSalesService();
            await expect(service.createOrder({
                customer_id: 1, order_source: 'WEBSITE', items: [{ sku: 'SKU-WEB-01', quantity: 1 }], ...extra,
            })).rejects.toMatchObject({ status: HttpStatus.BAD_REQUEST });
            expect(orderRepo.save).not.toHaveBeenCalled();
        });

        it('characterization (policy 38-02C): in-range discount / shipping / VAT from the WEBSITE caller are applied as sent', async () => {
            const { service } = makeSalesService();
            const saved: any = await service.createOrder({
                customer_id: 1, order_source: 'WEBSITE',
                items: [{ sku: 'SKU-WEB-01', quantity: 1 }],
                discount_amount: 9000, shipping_fee: 30000, vat_rate: 10,
            });
            // 99000 - 9000 = 90000; VAT 10% = 9000; + ship 30000
            expect(saved.total_amount).toBe(129000);
        });

        it('unknown order_source values fall back to ERP', async () => {
            const { service } = makeSalesService();
            const saved: any = await service.createOrder({
                customer_id: 1, order_source: 'HACKED', items: [{ sku: 'SKU-WEB-01', quantity: 1, unit_price: 1000 }],
            });
            expect(saved.order_source).toBe('ERP');
        });
    });

    describe('PortalController custom order auth and pricing', () => {
        function buildController(session: any) {
            const salesService = {
                createOrder: jest.fn(async (dto) => ({ id: 9, order_code: 'QUOTE-0009', total_amount: 0, dto })),
            };
            const controller = new PortalController(
                { findOne: jest.fn(async () => ({ id: 42, name: 'Khách Test 01', history: [] })), save: jest.fn(async (c) => c) } as any,
                {} as any, {} as any,
                { findOne: jest.fn(async () => session) } as any,
                {} as any, {} as any, {} as any,
                salesService as any,
                {} as any,
                { getWizardProducts: jest.fn(async () => { throw new Error('no config'); }) } as any,
            );
            return { controller, salesService };
        }

        it('rejects missing / invalid portal session and slug mismatch before creating anything', async () => {
            const { controller, salesService } = buildController(null);
            await expect(controller.createCustomOrder('khach-test-42', undefined as any, { quantity: 1 } as any))
                .rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
            await expect(controller.createCustomOrder('khach-test-42', 'Bearer tok-01', { quantity: 1 } as any))
                .rejects.toMatchObject({ status: HttpStatus.UNAUTHORIZED });
            const other = buildController({ id: 1, slug: 'khach-test-43', customer_id: 43 });
            await expect(other.controller.createCustomOrder('khach-test-42', 'Bearer tok-01', { quantity: 1 } as any))
                .rejects.toMatchObject({ status: HttpStatus.FORBIDDEN });
            expect(salesService.createOrder).not.toHaveBeenCalled();
            expect(other.salesService.createOrder).not.toHaveBeenCalled();
        });

        it('ignores client unit_price / total_price / discount / vat / shipping on custom orders', async () => {
            const { controller, salesService } = buildController({ id: 1, slug: 'khach-test-42', customer_id: 42 });
            await controller.createCustomOrder('khach-test-42', 'Bearer tok-01', {
                quantity: 5, unit_price: 1, total_price: 5, discount_amount: 999, discount_rate: 90,
                vat_rate: 0, shipping_fee: -100, category: 'x', subcategory: 'y', selections: [],
            } as any);
            const dto = salesService.createOrder.mock.calls[0][0];
            expect(dto.items).toEqual([{ sku: 'CUSTOM-B2B', quantity: 5, unit_price: 0 }]);
            expect(dto).toMatchObject({ is_quotation: true, discount_rate: 0, discount_amount: 0, vat_rate: 0, shipping_fee: 0, customer_id: 42 });
        });
    });
});
