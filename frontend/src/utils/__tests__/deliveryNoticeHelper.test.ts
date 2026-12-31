import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatVnDate } from '../dateUtils.ts';
import {
    DEFAULT_DELIVERY_NOTICE_TEMPLATES,
    PLACEHOLDER_GUIDE,
    formatDeliveryNotice,
} from '../deliveryNoticeHelper.ts';

describe('deliveryNoticeHelper', () => {
    it('exports placeholder guide and default templates with expected structure', () => {
        assert.ok(PLACEHOLDER_GUIDE.length >= 18);
        assert.ok(PLACEHOLDER_GUIDE.every((p) => p.key.startsWith('{') && p.key.endsWith('}')));

        assert.equal(DEFAULT_DELIVERY_NOTICE_TEMPLATES.length, 4);
        const defaults = DEFAULT_DELIVERY_NOTICE_TEMPLATES.filter((t) => t.isDefault);
        assert.equal(defaults.length, 1);
        assert.equal(defaults[0].id, 'standard_b2b');
    });

    it('uses safe defaults when order and optional parameters are empty', () => {
        const template = [
            '{CUSTOMER_NAME}',
            '{CONTACT_NAME}',
            '{CONTACT_PHONE}',
            '{DELIVERY_ADDRESS}',
            '{DELIVERY_DATE}',
            '{DELIVERY_CODE}',
            '{ORDER_CODE}',
            '{ITEMS_LIST}',
            '{BACKLOG_NOTE}',
            '{ORDER_TOTAL}',
            '{PAID_AMOUNT}',
            '{REMAINING_AMOUNT}',
            '{SHIPPING_FEE}',
            '{SHIPPING_CARRIER_INFO}',
            '{PAYMENT_METHOD}',
            '{BANK_INFO}',
            '{SALE_NAME}',
            '{HOTLINE}',
        ].join('|');

        const output = formatDeliveryNotice(template, { order: {} });
        const parts = output.split('|');

        assert.equal(parts[0], 'Quý khách');
        assert.equal(parts[1], 'Anh/Chị');
        assert.equal(parts[2], '');
        assert.equal(parts[3], 'Theo địa chỉ đã thống nhất');
        assert.equal(parts[4], formatVnDate(new Date()));
        assert.equal(parts[5], 'PXK-ERP4U');
        assert.equal(parts[6], '');
        assert.equal(parts[7], '• Hàng theo phiếu xuất kho');
        assert.equal(parts[8], '');
        assert.equal(parts[9], '0');
        assert.equal(parts[10], '0');
        assert.equal(parts[11], '0');
        assert.equal(parts[12], '0');
        assert.equal(parts[13], 'Vận chuyển: Giao trực tiếp');
        assert.equal(parts[14], 'Chuyển khoản');
        assert.equal(parts[15], 'Chưa cấu hình thông tin ngân hàng');
        assert.equal(parts[16], 'Admin ERP4U');
        assert.equal(parts[17], '');
    });

    it('drops the bare Hotline label when the tenant has no phone, keeps it when configured', () => {
        const template = 'Xin chào\nHotline: {HOTLINE}\nCảm ơn';
        const empty = formatDeliveryNotice(template, { order: {}, companyConfig: {} });
        assert.ok(!/Hotline/.test(empty));
        const set = formatDeliveryNotice(template, { order: {}, companyConfig: { COMPANY_PHONE: '0900000001' } });
        assert.ok(set.includes('Hotline: 0900000001'));
    });

    it('replaces repeated placeholders and formats Vietnamese data across standard template', () => {
        const template = DEFAULT_DELIVERY_NOTICE_TEMPLATES[0].content;
        const output = formatDeliveryNotice(template, {
            order: {
                order_code: 'DH-2601-0001',
                customer: { name: 'Khách hàng Test 01', address: '10 Đường A, Quận 1' },
                total_amount: 10000000,
                paid_amount: 2500000,
                shipping_fee: 150000,
                assigned_to: { full_name: 'Nhân viên Test 01', phone: '0900000002' },
                items: [{ sku: 'SKU-01', vat_content: 'Bộ quà tặng Mẫu A', unit: 'Hộp', quantity: 100 }],
            },
            delivery: { code: 'PXK-260101-001', delivery_date: '2026-01-15' },
            shipItems: [{ sku: 'SKU-01', quantity: 100 }],
            shipContactName: 'Người nhận Test 01',
            shipContactPhone: '0900000001',
            shipAddress: '123 Đường Mẫu, TP. Hồ Chí Minh',
            shippingCarrier: 'Giao hàng Mẫu',
            companyConfig: { COMPANY_PHONE: '1900-0000' },
        });

        assert.ok(!/\{[A-Z_]+\}/.test(output), 'All placeholders must be replaced');
        assert.ok(output.includes('Khách hàng Test 01'));
        assert.ok(output.includes('123 Đường Mẫu, TP. Hồ Chí Minh'));
        assert.ok(output.includes('Người nhận Test 01 - 0900000001'));
        assert.ok(output.includes('• Bộ quà tặng Mẫu A: 100/100 Hộp'));
        assert.ok(output.includes('Đơn vị vận chuyển: Giao hàng Mẫu'));
        assert.ok(output.includes((10000000).toLocaleString('vi-VN')));
        assert.ok(output.includes((2500000).toLocaleString('vi-VN')));
        assert.ok(output.includes((7500000).toLocaleString('vi-VN')));
        assert.ok(output.includes('Nhân viên Test 01 (0900000002)'));
        assert.ok(output.includes('Hotline: 1900-0000'));
    });

    it('builds partial delivery backlog notes and ignores zero-quantity shipItems', () => {
        const output = formatDeliveryNotice('{ITEMS_LIST}{BACKLOG_NOTE}', {
            order: {
                items: [
                    { sku: 'SP-1', product_name_real: 'Sản phẩm A', unit: 'Cái', quantity: 50 },
                    { sku: 'SP-2', quantity: 20 },
                ],
            },
            products: [{ sku: 'SP-2', name: 'Sản phẩm B', unit: 'Thùng' }],
            shipItems: [
                { sku: 'SP-1', quantity: 30 },
                { sku: 'SP-2', quantity: 0 },
                { sku: 'SP-3', quantity: 5, max: 10 },
            ],
        });

        assert.ok(output.includes('• Sản phẩm A: 30/50 Cái'));
        assert.ok(!output.includes('Sản phẩm B'));
        assert.ok(output.includes('• SP-3: 5/10 Bộ'));
        assert.ok(output.includes('- Chênh lệch 20 Cái "Sản phẩm A" sẽ được giao bổ sung vào đợt sau.'));
        assert.ok(output.includes('- Chênh lệch 5 Bộ "SP-3" sẽ được giao bổ sung vào đợt sau.'));
    });

    it('falls back to order.items when all shipItems have zero or negative quantities', () => {
        const output = formatDeliveryNotice('{ITEMS_LIST}', {
            order: {
                items: [{ sku: 'SP-1', product_name_real: 'Bình giữ nhiệt', unit: 'Chiếc', quantity: 10 }],
            },
            shipItems: [{ sku: 'SP-1', quantity: 0 }],
        });

        assert.equal(output, '• Bình giữ nhiệt: 10/10 Chiếc');
    });

    it('formats multi-leg shipping info, COD detection, bank info, and clamps overpaid remaining amount to 0', () => {
        const output = formatDeliveryNotice(
            '{SHIPPING_CARRIER_INFO}\n{PAYMENT_METHOD}\n{BANK_INFO}\n{REMAINING_AMOUNT}|{ORDER_TOTAL}',
            {
                order: {
                    total_amount: 5000000,
                    paid_amount: 6000000,
                },
                pickMoney: 500000,
                shippingLegs: [
                    {
                        id: 'leg-1',
                        leg_name: 'Nội thành',
                        carrier_name: 'Chành xe Mẫu 1',
                        contact_phone: '0900000001',
                        tracking_code: 'VD-001',
                        shipping_cost: 120000,
                        payer: 'CUSTOMER',
                        note: 'Gọi trước khi giao',
                    },
                    {
                        id: 'leg-2',
                        leg_name: 'Liên tỉnh',
                        carrier_name: 'Chành xe Mẫu 2',
                        carrier_phone: '0900000002',
                        shipping_fee: 80000,
                        payer: 'shop',
                        notes: 'Giao giờ hành chính',
                    },
                ],
                companyConfig: {
                    COMPANY_BANK_NAME: 'Ngân hàng Mẫu',
                    COMPANY_BANK_ACCOUNT: '0000000001',
                    COMPANY_BANK_HOLDER: 'CONG TY DEMO',
                },
            },
        );

        assert.ok(output.includes('Đơn vị vận chuyển (2 chặng):'));
        assert.ok(output.includes('+ Chặng 1 (Nội thành): Chành xe Mẫu 1 - SĐT: 0900000001 - Mã VĐ: VD-001'));
        assert.ok(output.includes(`Cước: ${(120000).toLocaleString('vi-VN')}đ (Khách trả khi nhận)`));
        assert.ok(output.includes('(Gọi trước khi giao)'));
        assert.ok(output.includes('+ Chặng 2 (Liên tỉnh): Chành xe Mẫu 2 - SĐT: 0900000002'));
        assert.ok(output.includes(`Cước: ${(80000).toLocaleString('vi-VN')}đ (Shop trả)`));
        assert.ok(output.includes('(Giao giờ hành chính)'));
        assert.ok(output.includes('Thanh toán COD khi nhận hàng'));
        assert.ok(output.includes('NH Ngân hàng Mẫu - STK: 0000000001 - Chủ TK: CONG TY DEMO'));
        assert.ok(output.includes(`0|${(5000000).toLocaleString('vi-VN')}`));
    });

    it('handles negative and very large order amounts cleanly', () => {
        const output = formatDeliveryNotice('{ORDER_TOTAL}|{PAID_AMOUNT}|{REMAINING_AMOUNT}', {
            order: {
                total_amount: 999999999999,
                paid_amount: -50000,
            },
        });

        assert.equal(
            output,
            `${(999999999999).toLocaleString('vi-VN')}|${(-50000).toLocaleString('vi-VN')}|${(1000000049999).toLocaleString('vi-VN')}`,
        );
    });

    it('uses COMPANY_NAME in default templates when configured and omits ERP4U/connectors when blank', () => {
        for (const tpl of DEFAULT_DELIVERY_NOTICE_TEMPLATES) {
            assert.ok(!tpl.content.includes('ERP4U'), `Default template ${tpl.id} must not hardcode ERP4U`);

            const withBrand = formatDeliveryNotice(tpl.content, {
                order: { order_code: 'DH-01', assigned_to: { full_name: 'Sale Demo' } },
                delivery: { code: 'PXK-01' },
                shipContactName: 'Người nhận Demo',
                shipContactPhone: '0900000001',
                companyConfig: { COMPANY_NAME: 'Công ty Demo 01' },
            });
            assert.ok(withBrand.includes('Công ty Demo 01'));
            assert.ok(!withBrand.includes('{COMPANY_NAME}'));
            assert.ok(!withBrand.includes('ERP4U'));

            const withoutBrand = formatDeliveryNotice(tpl.content, {
                order: { order_code: 'DH-01', assigned_to: { full_name: 'Sale Demo' } },
                delivery: { code: 'PXK-01' },
                shipContactName: 'Người nhận Demo',
                shipContactPhone: '0900000001',
                companyConfig: {},
            });
            assert.ok(!withoutBrand.includes('ERP4U'));
            assert.ok(!withoutBrand.includes('{COMPANY_NAME}'));
            assert.ok(!/[–-]\s*$/m.test(withoutBrand), `Dangling dash in ${tpl.id}`);
            assert.ok(!/cùng\s*[.!]/i.test(withoutBrand), `Dangling connector in ${tpl.id}`);
        }
    });

    it('giữ nguyên ký tự $ trong tên công ty', () => {
        const out = formatDeliveryNotice('Xin chào từ {COMPANY_NAME}', { order: {}, delivery: {}, companyConfig: { COMPANY_NAME: 'Công ty $& Demo $$' } } as any);
        assert.equal(out, 'Xin chào từ Công ty $& Demo $$');
    });

    it('dùng remaining_amount và net_order_amount từ máy chủ khi có trả hàng', () => {
        const withServerRemaining = formatDeliveryNotice('{REMAINING_AMOUNT}', {
            order: { total_amount: 1000000, paid_amount: 600000, remaining_amount: 0 },
        });
        assert.equal(withServerRemaining, '0');

        const withServerNet = formatDeliveryNotice('{REMAINING_AMOUNT}', {
            order: { total_amount: 1000000, net_order_amount: 700000, paid_amount: 500000 },
        });
        assert.equal(withServerNet, (200000).toLocaleString('vi-VN'));
    });
});
