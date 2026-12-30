import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { of } from 'rxjs';
import { DemoModeService } from '../../common/services/demo-mode.service';
import { SystemService } from '../../system/system.service';
import { EasyInvoiceService } from '../easyinvoice.service';

describe('EasyInvoiceService outbound reads', () => {
    const request = jest.fn();
    const getEasyInvoiceConfig = jest.fn().mockResolvedValue({
        EASYINVOICE_URL: 'https://example.com/',
        EASYINVOICE_USERNAME: 'demo-user',
        EASYINVOICE_PASSWORD: 'demo-password',
        EASYINVOICE_TAX_CODE: '0900000001',
    });
    const serviceForMode = (demo: boolean) => new EasyInvoiceService(
        { request } as unknown as HttpService,
        { getEasyInvoiceConfig } as unknown as SystemService,
        new DemoModeService(new ConfigService({ DEMO_MODE: demo })),
    );

    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('returns simulated single and batch invoice details without HTTP', async () => {
        const service = serviceForMode(true);

        await expect(service.getInvoiceInfo('demo-1')).resolves.toEqual({
            Ikey: 'demo-1', InvoiceStatus: 0, demo: true,
        });
        await expect(service.getInvoicesInfo(['demo-1', 'demo-2'])).resolves.toEqual([
            { Ikey: 'demo-1', InvoiceStatus: 0, demo: true },
            { Ikey: 'demo-2', InvoiceStatus: 0, demo: true },
        ]);
        expect(request).not.toHaveBeenCalled();
        expect(getEasyInvoiceConfig).not.toHaveBeenCalled();
    });

    it('requests single and batch invoice details outside demo mode', async () => {
        const service = serviceForMode(false);
        const invoices = [{ Ikey: 'demo-1', InvoiceStatus: 2 }, { Ikey: 'demo-2', InvoiceStatus: 2 }];
        request.mockReturnValue(of({ data: { Status: 2, Data: { Invoices: invoices } } }));

        await expect(service.getInvoiceInfo('demo-1')).resolves.toEqual(invoices[0]);
        await expect(service.getInvoicesInfo(['demo-1', 'demo-2'])).resolves.toEqual(invoices);
        expect(request).toHaveBeenNthCalledWith(1, expect.objectContaining({
            url: 'https://example.com/api/publish/getInvoicesByIkeys',
            data: { Ikeys: ['demo-1'] },
        }));
        expect(request).toHaveBeenNthCalledWith(2, expect.objectContaining({
            url: 'https://example.com/api/publish/getInvoicesByIkeys',
            data: { Ikeys: ['demo-1', 'demo-2'] },
        }));
    });

    it('returns a locally generated demo PDF without HTTP', async () => {
        const pdf = await serviceForMode(true).downloadInvoicePdf('demo-1');
        const contents = pdf.toString('ascii');
        const xrefOffset = Number(contents.match(/startxref\n(\d+)\n%%EOF/)?.[1]);

        expect(contents).toMatch(/^%PDF-1\.4/);
        expect(contents).toContain('(EasyInvoice DEMO)');
        expect(contents.slice(xrefOffset)).toMatch(/^xref\n0 6\n/);
        expect(request).not.toHaveBeenCalled();
        expect(getEasyInvoiceConfig).not.toHaveBeenCalled();
    });

    it('requests the invoice PDF outside demo mode', async () => {
        const pdf = Buffer.from('%PDF-1.4\n%%EOF');
        request.mockReturnValue(of({ data: pdf, headers: { 'content-type': 'application/pdf' } }));

        await expect(serviceForMode(false).downloadInvoicePdf('demo-1')).resolves.toEqual(pdf);
        expect(request).toHaveBeenCalledWith(expect.objectContaining({
            url: 'https://example.com/api/publish/getInvoicePdf',
            data: { Ikey: 'demo-1', Option: 0 },
            responseType: 'arraybuffer',
        }));
    });
    it('decodes a successful JSON PDF response', async () => {
        const pdf = Buffer.from('%PDF-1.4\n%%EOF');
        request.mockReturnValue(of({
            data: Buffer.from(JSON.stringify({ Status: '2', Data: pdf.toString('base64') })),
            headers: { 'content-type': 'application/json; charset=utf-8' },
        }));
        await expect(serviceForMode(false).downloadInvoicePdf('demo-1')).resolves.toEqual(pdf);
    });

    it('shows the provider message when the PDF is unavailable', async () => {
        request.mockReturnValue(of({
            data: Buffer.from('{"Status":1,"Message":"Invoice unavailable"}'),
            headers: { 'content-type': 'application/json' },
        }));
        await expect(serviceForMode(false).downloadInvoicePdf('demo-1')).rejects.toThrow('(Invoice unavailable)');
    });

    it.each([
        ['application/json', '{"Status":1,"Message":"Invoice unavailable"}'],
        ['application/json', '{'],
        ['application/json', '{"Status":2,"Data":"ZmFrZQ=="}'],
        ['application/pdf', ''],
        ['text/html', '<html>Error</html>'],
    ])('rejects invalid invoice content (%s, %s)', async (type, body) => {
        request.mockReturnValue(of({ data: Buffer.from(body), headers: { 'content-type': type } }));
        await expect(serviceForMode(false).downloadInvoicePdf('demo-1')).rejects.toThrow('PDF hợp lệ');
    });
});
