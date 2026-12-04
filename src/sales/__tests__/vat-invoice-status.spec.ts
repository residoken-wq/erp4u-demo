import { SalesController } from '../sales.controller';
import { SalesService } from '../sales.service';
import { SalesOrderStatus } from '../sales-order.entity';

describe('VAT invoice status', () => {
    const invoice = { ikey: 'DEMO', invoiceStatus: 0, linkView: 'https://example.com/old' };
    let order: any;
    let repo: any;
    let easyInvoice: any;
    let query: any;
    let controller: SalesController;

    beforeEach(() => {
        order = { id: 1, status: SalesOrderStatus.COMPLETED, vat_invoice_data: [invoice] };
        query = {
            update: jest.fn().mockReturnThis(),
            set: jest.fn().mockReturnThis(),
            setParameter: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            execute: jest.fn().mockResolvedValue({ affected: 1 }),
        };
        repo = { findOne: jest.fn().mockResolvedValue(order), save: jest.fn(), createQueryBuilder: jest.fn(() => query) };
        easyInvoice = { getInvoiceInfo: jest.fn(), getInvoicesInfo: jest.fn() };
        const service = Object.assign(Object.create(SalesService.prototype), { orderRepo: repo, easyInvoiceService: easyInvoice });
        controller = Object.assign(Object.create(SalesController.prototype), { s: service });
    });

    it('GET returns stored data without contacting EasyInvoice or writing', async () => {
        const response = await controller.getVatInvoiceStatus(1);
        expect(response.data).toMatchObject([invoice]);
        expect(easyInvoice.getInvoicesInfo).not.toHaveBeenCalled();
        expect(easyInvoice.getInvoiceInfo).not.toHaveBeenCalled();
        expect(repo.save).not.toHaveBeenCalled();
        expect(repo.createQueryBuilder).not.toHaveBeenCalled();
    });

    it('POST sync persists updates from EasyInvoice for an existing invoice', async () => {
        easyInvoice.getInvoiceInfo.mockResolvedValue({ InvoiceStatus: '1', No: '123' });
        const response = await controller.syncVatInvoiceStatus(1, invoice.ikey);
        expect(response.data).toMatchObject([{ ...invoice, invoiceStatus: 1, invoiceNo: '123' }]);
        expect(JSON.parse(query.setParameter.mock.calls[0][1])).toMatchObject([{ invoiceStatus: 1, invoiceNo: '123' }]);
        expect(query.execute).toHaveBeenCalledTimes(1);
    });

    it('on a cancelled order sync only updates cancellation on existing invoices', async () => {
        const secondInvoice = { ikey: 'DEMO-2', invoiceStatus: 0 };
        order.status = SalesOrderStatus.CANCELLED;
        order.vat_invoice_data = [invoice, secondInvoice];
        easyInvoice.getInvoicesInfo.mockResolvedValue([
            { Ikey: invoice.ikey, InvoiceStatus: '5', LinkView: 'https://example.com/new' },
            { Ikey: secondInvoice.ikey, InvoiceStatus: '1' },
            { Ikey: 'OTHER', InvoiceStatus: '5' },
        ]);
        const response = await controller.syncVatInvoiceStatus(1);
        const updated = [{ ...invoice, invoiceStatus: 5 }, secondInvoice];
        expect(response.data).toMatchObject(updated);
        expect(query.set).toHaveBeenCalledWith({ vat_invoice_data: expect.any(Function) });
        expect(query.setParameter).toHaveBeenCalledWith('next', JSON.stringify(updated));
        expect(query.execute).toHaveBeenCalledTimes(1);
    });

    it('does not sync an unknown invoice or create a first invoice on a cancelled order', async () => {
        order.status = SalesOrderStatus.CANCELLED;
        order.vat_invoice_data = null;
        await expect(controller.syncVatInvoiceStatus(1, 'OTHER')).rejects.toMatchObject({ status: 404 });
        await expect(controller.syncVatInvoiceStatus(1)).resolves.toEqual({ success: true, data: [] });
        expect(easyInvoice.getInvoicesInfo).not.toHaveBeenCalled();
        expect(easyInvoice.getInvoiceInfo).not.toHaveBeenCalled();
        expect(repo.createQueryBuilder).not.toHaveBeenCalled();
    });
});
