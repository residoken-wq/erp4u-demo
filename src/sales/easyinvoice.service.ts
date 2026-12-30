import { BadGatewayException, BadRequestException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { SystemService } from '../system/system.service';
import { SalesOrder } from './sales-order.entity';
import * as crypto from 'crypto';
import { firstValueFrom } from 'rxjs';
import { assertWholeOrderTotalMatches, buildEInvoiceLines } from './einvoice-lines.util';
import { DemoModeService, isProductionWithoutDemo } from '../common/services/demo-mode.service';

function readNumberInVietnamese(number: number): string {
    const digits = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];
    const units = ['', 'nghìn', 'triệu', 'tỷ', 'nghìn tỷ', 'triệu tỷ'];

    if (number === 0) return 'Không đồng';

    let str = '';
    let numStr = Math.round(number).toString();
    
    // Split into chunks of 3
    const chunks = [];
    while (numStr.length > 0) {
        chunks.push(numStr.substring(Math.max(0, numStr.length - 3)));
        numStr = numStr.substring(0, Math.max(0, numStr.length - 3));
    }

    for (let i = 0; i < chunks.length; i++) {
        if (parseInt(chunks[i]) === 0 && i !== 0) continue;
        
        let chunkStr = '';
        const chunk = chunks[i].padStart(3, '0');
        const hundreds = parseInt(chunk[0]);
        const tens = parseInt(chunk[1]);
        const ones = parseInt(chunk[2]);

        if (hundreds > 0 || (i < chunks.length - 1 && chunks.length > 1 && parseInt(chunks[i]) > 0)) {
            chunkStr += digits[hundreds] + ' trăm ';
        }

        if (tens === 0 && ones > 0 && (hundreds > 0 || chunkStr.length > 0)) {
            chunkStr += 'lẻ ';
        } else if (tens === 1) {
            chunkStr += 'mười ';
        } else if (tens > 1) {
            chunkStr += digits[tens] + ' mươi ';
        }

        if (ones === 1 && tens > 1) {
            chunkStr += 'mốt ';
        } else if (ones === 5 && tens > 0) {
            chunkStr += 'lăm ';
        } else if (ones > 0 || (tens === 0 && hundreds === 0 && i === 0)) {
            if (!(tens === 0 && hundreds === 0 && i > 0)) {
                 chunkStr += digits[ones] + ' ';
            }
        }

        if (chunkStr.trim().length > 0) {
            str = chunkStr + units[i] + ' ' + str;
        }
    }

    str = str.trim().replace(/\s+/g, ' ') + ' đồng';
    return str.charAt(0).toUpperCase() + str.slice(1);
}

@Injectable()
export class EasyInvoiceService {
    private readonly logger = new Logger(EasyInvoiceService.name);

    constructor(
        private readonly httpService: HttpService,
        private readonly systemService: SystemService,
        private readonly demoModeService: DemoModeService,
    ) {
    }

    private async getConfig() {
        const config = await this.systemService.getEasyInvoiceConfig();
        const rawUrl = (config.EASYINVOICE_URL || '').trim();
        const username = (config.EASYINVOICE_USERNAME || '').trim();
        const password = config.EASYINVOICE_PASSWORD;
        const taxCode = (config.EASYINVOICE_TAX_CODE || '').trim();
        const pattern = config.EASYINVOICE_PATTERN;
        const serial = config.EASYINVOICE_SERIAL;

        if (isProductionWithoutDemo(this.demoModeService)) {
            if (!rawUrl || !username || !password || !taxCode) {
                throw new BadRequestException('Chưa cấu hình hoá đơn điện tử. Quản trị viên vào Cài đặt hệ thống → Xuất hóa đơn (EasyInvoice) để thiết lập.');
            }
            return { url: rawUrl, username, password, taxCode, pattern, serial };
        }

        const url = rawUrl || 'http://api.softdreams.vn/'; // Default to test (non-production only)
        if (!username || !password || !taxCode) {
            throw new Error('Chưa cấu hình hoá đơn điện tử. Quản trị viên vào Cài đặt hệ thống → Xuất hóa đơn (EasyInvoice) để thiết lập.');
        }

        return { url, username, password, taxCode, pattern, serial };
    }

    private generateToken(httpMethod: string, username: string, password: string, taxCode: string): string {
        const timestamp = Math.floor(Date.now() / 1000).toString();
        const nonce = crypto.randomUUID().replace(/-/g, '').toLowerCase();
        const signatureRawData = `${httpMethod.toUpperCase()}${timestamp}${nonce}`;
        
        const hash = crypto.createHash('md5').update(signatureRawData).digest();
        const signature = hash.toString('base64');
        
        return `${signature}:${nonce}:${timestamp}:${username}:${password}:${taxCode}`;
    }

    private async requestApi(endpoint: string, data: any, method: 'post' | 'get' = 'post', responseType: any = 'json', timeout?: number) {
        const config = await this.getConfig();
        const baseUrl = config.url.endsWith('/') ? config.url : `${config.url}/`;
        const fullUrl = `${baseUrl}${endpoint}`;
        
        const token = this.generateToken(method, config.username, config.password, config.taxCode);
        
        try {
            const response = await firstValueFrom(
                this.httpService.request({
                    url: fullUrl,
                    method,
                    data,
                    headers: {
                        'Authentication': token,
                        'Content-Type': 'application/json'
                    },
                    responseType: responseType,
                    timeout,
                })
            );
            return { data: response.data, headers: response.headers };
        } catch (error: any) {
            const errorDetails = error.response?.data;
            const errorMsg = typeof errorDetails === 'object' ? JSON.stringify(errorDetails) : errorDetails;
            this.logger.error(`EasyInvoice API Error (${endpoint}):`, errorDetails || error.message);
            throw new Error(`EasyInvoice API request failed: ${error.message}. Details: ${errorMsg || 'No details'}`);
        }
    }

    private escapeXml(unsafe: string): string {
        if (!unsafe) return '';
        return unsafe.replace(/[<>&'"]/g, function (c) {
            switch (c) {
                case '<': return '&lt;';
                case '>': return '&gt;';
                case '&': return '&amp;';
                case '\'': return '&apos;';
                case '"': return '&quot;';
                default: return c;
            }
        });
    }

    private buildInvoiceXml(
        order: SalesOrder,
        customItems?: any[],
        ikey?: string,
        options?: { includeOrderAdjustments?: boolean; finalPartial?: { orderTotal: number; priorGrandTotal: number } },
    ): {
        xml: string;
        totalAmount: number;
        totalVatAmount: number;
        grandTotal: number;
        items: any[];
        ikey: string;
    } {
        const hasCustomItems = Boolean(customItems && customItems.length > 0);
        const itemsToProcess = hasCustomItems ? customItems! : (order.items || []);
        // Mặc định: xuất cả đơn (không truyền dòng riêng) thì tính cả chiết khấu tổng đơn và phí vận chuyển
        const includeOrderAdjustments = options?.includeOrderAdjustments ?? !hasCustomItems;
        const built = buildEInvoiceLines(order, itemsToProcess, { includeOrderAdjustments, finalPartial: options?.finalPartial });
        // Xuất cả đơn: chặn trước khi gọi nhà cung cấp nếu tổng hoá đơn khác tổng đơn đã lưu
        if (includeOrderAdjustments) assertWholeOrderTotalMatches(order, built);

        const processedItems = built.lines.map((line) => ({
            sku: line.sku,
            productName: line.productName,
            unit: line.unit,
            quantity: line.quantity,
            unit_price: line.unit_price,
            total: line.total,
            vatRate: line.vatRate,
            vatAmount: line.vatAmount,
            amount: line.amount,
            feature: line.feature,
            kind: line.kind,
        }));

        const productsXml = built.lines.map((line) => `
                <Product>
                    <Code>${this.escapeXml(line.sku)}</Code>
                    <No>${line.no}</No>
                    <Feature>${line.feature}</Feature>
                    <ProdName>${this.escapeXml(line.productName)}</ProdName>
                    <ProdUnit>${this.escapeXml(line.unit)}</ProdUnit>
                    <ProdQuantity>${line.quantity}</ProdQuantity>
                    <ProdPrice>${line.unit_price}</ProdPrice>
                    <Total>${line.total}</Total>
                    <VATRate>${line.vatRate}</VATRate>
                    <VATAmount>${line.vatAmount}</VATAmount>
                    <Amount>${line.amount}</Amount>
                </Product>
                `).join('');

        const totalAmount = built.totalAmount;
        const totalVatAmount = built.totalVatAmount;
        const grandTotal = built.grandTotal;
        const headerVatRateXml = built.uniformVatRate !== null ? `<VATRate>${built.uniformVatRate}</VATRate>` : '';

        // Basic customer info
        const buyer = order.contact_name || order.receiver_name || 'Khách hàng';
        const cusName = order.vat_company_name || order.customer?.legal_name || order.customer?.name || '';
        const cusTaxCode = order.vat_tax_code || order.customer?.tax_code || '';
        const cusAddress = order.vat_address || order.customer?.legal_address || order.customer?.address || ' ';
        const cusPhone = order.contact_phone || order.receiver_phone || order.customer?.phone || '';
        const cusEmail = order.vat_email || order.customer?.einvoice_email || '';
        const invoiceIkey = ikey || order.order_code;

        const amountInWords = readNumberInVietnamese(grandTotal); 

        const xml = `
        <Invoices>
            <Inv>
                <Invoice>
                    <Ikey>${this.escapeXml(invoiceIkey)}</Ikey>
                    <CusCode>${order.customer_id || 'GUEST'}</CusCode>
                    <Buyer>${this.escapeXml(buyer)}</Buyer>
                    <CusName>${this.escapeXml(cusName)}</CusName>
                    ${cusEmail ? `<Email>${this.escapeXml(cusEmail)}</Email>` : ''}
                    <CusAddress>${this.escapeXml(cusAddress)}</CusAddress>
                    ${cusPhone ? `<CusPhone>${this.escapeXml(cusPhone)}</CusPhone>` : ''}
                    ${cusTaxCode ? `<CusTaxCode>${this.escapeXml(cusTaxCode)}</CusTaxCode>` : ''}
                    <PaymentMethod>2 - Chuyển khoản</PaymentMethod>
                    <CurrencyUnit>VND</CurrencyUnit>
                    <Products>
                        ${productsXml}
                    </Products>
                    <Total>${totalAmount}</Total>
                    ${headerVatRateXml}
                    <VATAmount>${totalVatAmount}</VATAmount>
                    <Amount>${grandTotal}</Amount>
                    <AmountInWords>${amountInWords}</AmountInWords>
                </Invoice>
            </Inv>
        </Invoices>
        `;
        return {
            xml: xml.trim(),
            totalAmount,
            totalVatAmount,
            grandTotal,
            items: processedItems,
            ikey: invoiceIkey,
        };
    }

    // 1. Tạo hóa đơn nháp (API V.1)
    async createDraftInvoice(
        order: SalesOrder,
        customItems?: any[],
        ikey?: string,
        options?: { includeOrderAdjustments?: boolean; finalPartial?: { orderTotal: number; priorGrandTotal: number } },
    ) {
        if (this.demoModeService.guard('EasyInvoice', order.code || ikey || 'DRAFT')) {
            const { totalAmount, totalVatAmount, grandTotal, items, ikey: invoiceIkey } = this.buildInvoiceXml(order, customItems, ikey, options);
            return {
                apiResult: {
                    Ikey: invoiceIkey,
                    Pattern: '1/001',
                    Serial: 'C26TAA',
                    No: '0000001',
                    demo: true,
                },
                totalAmount,
                vatAmount: totalVatAmount,
                grandTotal,
                items,
                ikey: invoiceIkey,
            };
        }

        const config = await this.getConfig();
        const { xml, totalAmount, totalVatAmount, grandTotal, items, ikey: invoiceIkey } = this.buildInvoiceXml(order, customItems, ikey, options);
        
        const payload = {
            XmlData: xml,
            Pattern: config.pattern || undefined,
            Serial: config.serial || undefined,
        };

        const result = await this.requestApi('api/publish/importInvoice', payload);
        
        if (result.data.Status !== 2 && result.data.Status !== '2') {
            throw new Error(`Lỗi tạo HĐ nháp: ${result.data.Message} - ${JSON.stringify(result.data.Data)}`);
        }

        return {
            apiResult: result.data.Data,
            totalAmount,
            vatAmount: totalVatAmount,
            grandTotal,
            items,
            ikey: invoiceIkey,
        };
    }

    private demoInvoiceInfo(ikey: string) {
        return { Ikey: ikey, InvoiceStatus: 0, demo: true };
    }

    // 2. Tra cứu thông tin hóa đơn (Lấy LinkView, Status) (API V.25)
    async getInvoiceInfo(ikey: string) {
        if (this.demoModeService.guard('EasyInvoice (lookup)', ikey)) {
            return this.demoInvoiceInfo(ikey);
        }

        const payload = {
            Ikeys: [ikey]
        };

        const result = await this.requestApi('api/publish/getInvoicesByIkeys', payload);
        
        if (result.data.Status !== 2 && result.data.Status !== '2') {
            throw new Error(`Lỗi tra cứu thông tin: ${result.data.Message}`);
        }

        if (result.data.Data?.Invoices && result.data.Data.Invoices.length > 0) {
            return result.data.Data.Invoices[0];
        }
        
        return null;
    }

    // Tra cứu nhiều hóa đơn cùng lúc (API V.25)
    async getInvoicesInfo(ikeys: string[]): Promise<any[]> {
        if (!ikeys || ikeys.length === 0) return [];
        if (this.demoModeService.guard('EasyInvoice (batch lookup)')) {
            return ikeys.map(ikey => this.demoInvoiceInfo(ikey));
        }

        const payload = {
            Ikeys: ikeys
        };

        const result = await this.requestApi('api/publish/getInvoicesByIkeys', payload);
        
        if (result.data.Status !== 2 && result.data.Status !== '2') {
            throw new Error(`Lỗi tra cứu thông tin: ${result.data.Message}`);
        }

        return result.data.Data?.Invoices || [];
    }

    // Xóa hóa đơn chưa ký số (API V.7)
    async removeDraftInvoice(ikey: string, pattern?: string, serial?: string) {
        if (this.demoModeService.guard('EasyInvoice (remove)', ikey)) {
            return { Status: 2, Message: 'Xóa hóa đơn nháp thành công (chế độ demo)' };
        }

        const config = await this.getConfig();
        const payload = {
            Ikey: ikey,
            Pattern: pattern || config.pattern || undefined,
            Serial: serial || config.serial || undefined,
        };

        const result = await this.requestApi('api/business/removeUnsignedInvoice', payload, 'post', 'json', 15_000);
        if (result.data.Status !== 2 && result.data.Status !== '2') {
            throw new Error(`Lỗi xóa HĐ nháp: ${result.data.Message}`);
        }
        return result.data;
    }


    // 3. Tải Hóa đơn PDF / XML (API V.24)
    async downloadInvoicePdf(ikey: string): Promise<Buffer> {
        if (this.demoModeService.guard('EasyInvoice (PDF)', ikey)) {
            return this.buildDemoInvoicePdf();
        }

        const payload = {
            Ikey: ikey,
            Option: 0
        };

        const result = await this.requestApi('api/publish/getInvoicePdf', payload, 'post', 'arraybuffer');
        const invalidPdf = (reason?: unknown) => new BadGatewayException(
            `EasyInvoice không trả về tệp PDF hợp lệ${typeof reason === 'string' && reason.trim() ? ` (${reason.trim()})` : ''}. Vui lòng kiểm tra trạng thái hóa đơn và thử lại.`,
        );
        // Chuẩn PDF cho phép vài byte đứng trước dấu hiệu %PDF-.
        const isPdf = (data: Buffer) => data.subarray(0, 1024).includes('%PDF-');
        let pdf = Buffer.from(result.data ?? '');
        if (!isPdf(pdf) && String(result.headers['content-type']).toLowerCase().includes('json')) {
            let response: { Status?: unknown; Data?: unknown; Message?: unknown };
            try {
                response = JSON.parse(pdf.toString('utf8'));
            } catch {
                throw invalidPdf();
            }
            if ((response?.Status !== 2 && response?.Status !== '2') || typeof response.Data !== 'string') {
                throw invalidPdf(response?.Message);
            }
            pdf = Buffer.from(response.Data, 'base64');
        }
        if (!isPdf(pdf)) throw invalidPdf();
        return pdf;
    }
    
    private buildDemoInvoicePdf(): Buffer {
        const content = 'BT /F1 18 Tf 72 760 Td (EasyInvoice DEMO) Tj ET';
        const objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
            `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
        ];

        let pdf = '%PDF-1.4\n';
        const offsets = objects.map((object, index) => {
            const offset = Buffer.byteLength(pdf);
            pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
            return offset;
        });
        const xrefOffset = Buffer.byteLength(pdf);
        pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
        pdf += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
        pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
        return Buffer.from(pdf);
    }

    // 4. Gửi email (API V.28)
    async sendEmailNotice(ikey: string, email: string) {
        if (this.demoModeService.guard('EasyInvoice (email)', email)) {
            return { Status: 2, Message: 'Đã gửi email thông báo (chế độ demo)' };
        }

        const payload = {
            IkeyEmail: {
                [ikey]: email
            }
        };

        const result = await this.requestApi('api/business/sendIssuanceNotice', payload);
        
        if (result.data.Status !== 2 && result.data.Status !== '2') {
            throw new Error(`Lỗi gửi email: ${result.data.Message}`);
        }
        
        return result.data.Data;
    }
}
