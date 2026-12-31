import { SalesService } from '../../sales/sales.service';
import { PortalController } from '../portal.controller';

describe('Portal response whitelists', () => {
    const publicFields = {
        id: 7, name: 'Khuyến mãi Test 01', description: 'Demo',
        discount_type: 'PERCENTAGE', discount_value: 10,
        start_date: '2020-01-01', end_date: '2099-12-31',
        min_quantity: 2, min_order_value: 100,
    };
    const promotion = {
        ...publicFields, applicable_customer_ids: [1, 2], applicable_product_ids: [3],
        max_uses: 10, used_count: 3, is_active: true,
        created_at: '2020-01-01', updated_at: '2020-01-02',
    };
    const customer = {
        id: 1, name: 'Khách hàng Test 01', code: 'TEST01',
        email: 'lienhe.test@example.com', phone: '0900000001', address: 'Demo',
    };
    const product = {
        id: 3, sku: 'TEST03', name: 'Sản phẩm Test 03', unit: 'cái', base_price: 50,
        image_url: '/demo.png', category: 'Demo', customer_description: 'Test', product_type: 'Demo',
    };

    function makeController() {
        const salesService = Object.assign(Object.create(SalesService.prototype), {
            getActivePromotions: jest.fn().mockResolvedValue([promotion]),
            promotionRepo: { findOne: jest.fn().mockResolvedValue(promotion) },
            productsService: { findAll: jest.fn().mockResolvedValue([
                { ...product, is_active: true, cost_price: 20, purchase_price: 15 },
            ]) },
        });
        const controller: PortalController = Object.assign(Object.create(PortalController.prototype), {
            salesService,
            validateSession: jest.fn().mockResolvedValue({ slug: 'demo', customer_id: 1 }),
            configRepo: { findOne: jest.fn().mockResolvedValue(null) },
            customerRepo: { findOne: jest.fn().mockResolvedValue({
                ...customer, contacts: [{ full_name: 'Liên hệ Test 01' }], credit_limit: 500,
                current_debt: 100, history: 'Test', bod_follow_up: 'Test', portrait_notes: 'Test', tax_code: 'Test',
            }) },
            salesOrderRepo: {
                find: jest.fn().mockResolvedValue([{
                    assigned_to: { id: 4, full_name: 'Nhân viên Test 01', email: 'test@example.com' },
                    items: [{
                        sku: product.sku, product, quantity: 2, unit_price: 50, subtotal: 100,
                        cost_price: 20, internal_note: 'Test',
                    }],
                }]),
                createQueryBuilder: jest.fn(() => {
                    const q: any = {
                        select: () => q,
                        addSelect: () => q,
                        where: () => q,
                        setParameters: () => q,
                        getRawOne: jest.fn().mockResolvedValue({ total_orders: 1, total_revenue: 100, active_orders: 0 }),
                    };
                    return q;
                }),
            },
        });
        return controller;
    }

    it('limits dashboard promotions, customer, staff and order items to public fields', async () => {
        const result = await makeController().getDashboard('demo', 'demo');
        expect(result.promotions).toStrictEqual([publicFields]);
        expect(result.customer).toStrictEqual(customer);
        expect(result.orders[0].assigned_to).toStrictEqual({ full_name: 'Nhân viên Test 01' });
        expect(result.orders[0].items).toStrictEqual([{
            sku: product.sku, product_name: product.name, quantity: 2, unit_price: 50, subtotal: 100,
            image_url: product.image_url, customer_description: 'Test', product_type: 'Demo', vat_content: '',
        }]);
    });

    it('returns only public promotion and product fields on detail', async () => {
        const result = await makeController().getPromotionDetail('demo', '7', 'demo');
        expect(result).toStrictEqual({ promotion: publicFields, products: [product] });
    });
});
