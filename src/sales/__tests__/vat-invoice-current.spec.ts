import { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';
import { DemoModeService } from '../../common/services/demo-mode.service';
import { SystemService } from '../../system/system.service';
import { EasyInvoiceService } from '../easyinvoice.service';
import { calculateOrderTotals } from '../sales-calculation.util';
import { SalesController } from '../sales.controller';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesService } from '../sales.service';

describe('EasyInvoice draft totals', () => {
    const request = jest.fn();
    const service = new EasyInvoiceService(
        { request } as unknown as HttpService,
        {
            getEasyInvoiceConfig: jest.fn().mockResolvedValue({
                EASYINVOICE_URL: 'https://example.com/',
                EASYINVOICE_USERNAME: 'test-user',
                EASYINVOICE_PASSWORD: 'test-password',
                EASYINVOICE_TAX_CODE: 'TEST-TAX-CODE',
                EASYINVOICE_PATTERN: '1/001',
                EASYINVOICE_SERIAL: 'TEST',
            }),
        } as unknown as SystemService,
        { guard: jest.fn().mockReturnValue(false) } as unknown as DemoModeService,
    );

    beforeEach(() => {
        request.mockReset().mockReturnValue(of({ data: { Status: 2, Data: { Ikey: 'TEST-SO-01' } } }));
    });

    it('rejects a deletion response without EasyInvoice confirmation', async () => {
        request.mockReturnValue(of({ data: { Status: 0, Message: 'Test deletion declined' } }));

        await expect(service.removeDraftInvoice('TEST-DRAFT')).rejects.toThrow('Test deletion declined');
        expect(request).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://example.com/api/business/removeUnsignedInvoice',
            timeout: 15_000,
        }));
    });

    it.each([
        { vatRate: 8, orderVat: 720, orderTotal: 10220, invoiceVat: 800, invoiceTotal: 10800 },
        { vatRate: 10, orderVat: 900, orderTotal: 10400, invoiceVat: 1000, invoiceTotal: 11000 },
    ])('at VAT $vatRate%, the draft omits the sales order discount and shipping fee', async ({
        vatRate, orderVat, orderTotal, invoiceVat, invoiceTotal,
    }) => {
        const input = {
            items: [{ sku: 'TEST-01', quantity: 2, unit_price: 5000 }],
            vat_rate: vatRate,
            discount_rate: 10,
            shipping_fee: 500,
        };
        const totals = calculateOrderTotals(input);
        const order = {
            ...input,
            order_code: 'TEST-SO-01',
            vat_company_name: 'Khách hàng Test 01',
            discount_amount: totals.discountAmount,
            total_amount: totals.totalAmount,
        } as SalesOrder;

        const draft = await service.createDraftInvoice(order);

        expect(totals).toMatchObject({ taxableAmount: 9000, vatAmount: orderVat, totalAmount: orderTotal });
        expect(draft).toMatchObject({ totalAmount: 10000, vatAmount: invoiceVat, grandTotal: invoiceTotal });
        expect(request).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://example.com/api/publish/importInvoice',
            method: 'post',
            data: {
                Pattern: '1/001',
                Serial: 'TEST',
                XmlData: expect.stringMatching(new RegExp(
                    `</Products>\\s*<Total>10000</Total>\\s*<VATRate>${vatRate}</VATRate>\\s*` +
                    `<VATAmount>${invoiceVat}</VATAmount>\\s*<Amount>${invoiceTotal}</Amount>`,
                )),
            },
        }));
    });

    it.skip('BUG: draft totals reconcile with the sales order discount, shipping fee and VAT', () => {});

    it('rounds fractional draft lines to six decimal places while the sales order rounds totals to whole đồng', async () => {
        const input = {
            items: [{ sku: 'TEST-01', quantity: 3, unit_price: 100.1234567 }],
            vat_rate: 10,
        };
        const totals = calculateOrderTotals(input);
        const order = {
            ...input,
            order_code: 'TEST-SO-01',
            vat_company_name: 'Khách hàng Test 01',
            total_amount: totals.totalAmount,
        } as SalesOrder;

        const draft = await service.createDraftInvoice(order);

        expect(totals).toMatchObject({ itemsSubtotal: 300, vatAmount: 30, totalAmount: 330 });
        expect(draft.items).toMatchObject([{ total: 300.37037, vatAmount: 30.037037 }]);
        expect(draft.grandTotal).toBeCloseTo(330.407407, 6);
        const xml = request.mock.calls[0][0].data.XmlData;
        expect(xml).toMatch(
            /<Total>300\.37037<\/Total>\s*<VATRate>10<\/VATRate>\s*<VATAmount>30\.037037<\/VATAmount>[\s\S]*?<\/Product>/,
        );
    });

    it.skip('BUG: fractional draft lines and the sales order use consistent rounding rules and reconcile', () => {});
});

describe('Sales VAT invoice lifecycle', () => {
    const signed = { ikey: 'TEST-SIGNED', invoiceStatus: 1, linkView: 'https://example.com/signed' };
    const draft = { ikey: 'TEST-DRAFT', invoiceStatus: 0, pattern: '1/001', serial: 'TEST' };
    let order: {
        id: number;
        order_code: string;
        status: SalesOrderStatus;
        items: Array<{ sku: string; quantity: number; unit_price: number }>;
        vat_invoice_data: Array<typeof signed | typeof draft>;
        total_amount: number;
    };
    let controller: SalesController;
    const update = jest.fn();
    const saveOrder = jest.fn();
    const saveItems = jest.fn();
    const removeDraftInvoice = jest.fn();
    const warn = jest.fn();

    beforeEach(() => {
        jest.resetAllMocks();
        order = {
            id: 1,
            order_code: 'TEST-SO-01',
            status: SalesOrderStatus.SO_PENDING,
            items: [{ sku: 'TEST-01', quantity: 1, unit_price: 5000 }],
            vat_invoice_data: [signed],
            total_amount: 5500,
        };
        saveOrder.mockImplementation(value => Promise.resolve(value));
        const service = Object.assign(Object.create(SalesService.prototype), {
            orderRepo: { findOne: jest.fn().mockResolvedValue(order), save: saveOrder, update },
            itemRepo: { delete: jest.fn(), create: jest.fn(value => value), save: saveItems },
            productsService: { findOneBySku: jest.fn().mockResolvedValue(null) },
            easyInvoiceService: { removeDraftInvoice },
            systemService: { logAction: jest.fn() },
            logger: { warn },
            findOne: jest.fn().mockResolvedValue(order),
        });
        controller = Object.assign(Object.create(SalesController.prototype), { s: service });
    });

    it('PUT /sales/:id saves changed line quantities and totals despite an existing signed invoice', async () => {
        await expect(controller.update(1, {
            items: [{ sku: 'TEST-01', quantity: 2, unit_price: 5000 }],
            vat_rate: 10,
        })).resolves.toMatchObject({ total_amount: 11000, vat_invoice_data: [signed] });

        expect(saveItems).toHaveBeenCalledWith([expect.objectContaining({ sku: 'TEST-01', quantity: 2 })]);
        expect(saveOrder).toHaveBeenCalledWith(expect.objectContaining({
            total_amount: 11000,
            vat_invoice_data: [signed],
        }));
    });

    it.skip('BUG: PUT /sales/:id blocks invoice-affecting line edits while a signed invoice exists', () => {});

    it('waits for EasyInvoice before removing the draft from JSONB and restoring the remaining invoice link', async () => {
        order.vat_invoice_data.push(draft);
        let confirmRemoval!: () => void;
        removeDraftInvoice.mockReturnValue(new Promise<void>(resolve => { confirmRemoval = resolve; }));

        const result = controller.deleteDraftVatInvoice(1, draft.ikey);
        await Promise.resolve();

        expect(removeDraftInvoice).toHaveBeenCalledWith(draft.ikey, draft.pattern, draft.serial);
        expect(update).not.toHaveBeenCalled();
        confirmRemoval();

        await expect(result).resolves.toMatchObject({ success: true, data: [signed] });
        expect(update).toHaveBeenCalledTimes(1);
        expect(update).toHaveBeenCalledWith(1, {
            vat_invoice_data: [expect.objectContaining(signed)],
            vat_invoice_link: signed.linkView,
        });
    });

    it('logs an EasyInvoice deletion error and reports a bad gateway error', async () => {
        order.vat_invoice_data = [draft];
        removeDraftInvoice.mockRejectedValue(new Error('Test provider error'));

        await expect(controller.deleteDraftVatInvoice(1, draft.ikey))
            .rejects.toMatchObject({ status: 502 });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Test provider error'));
        expect(update).not.toHaveBeenCalled();
    });

    it('retains the draft and reports an unconfirmed deletion when EasyInvoice times out', async () => {
        order.vat_invoice_data.push(draft);
        removeDraftInvoice.mockRejectedValue(new Error('Test provider timeout'));

        await expect(controller.deleteDraftVatInvoice(1, draft.ikey)).rejects.toMatchObject({
            status: 502,
            message: 'Chưa xoá được nháp bên EasyInvoice, vui lòng thử lại hoặc đồng bộ trạng thái',
        });
        expect(order.vat_invoice_data).toEqual([signed, draft]);
        expect(update).not.toHaveBeenCalled();
    });
});
