import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { SystemService } from '../system/system.service';
import { SalesOrder } from './sales-order.entity';
import * as crypto from 'crypto';
import { firstValueFrom } from 'rxjs';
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
                throw new BadRequestException('Chưa cấu hình hoá đơn điện tử — liên hệ quản trị');
            }
            return { url: rawUrl, username, password, taxCode, pattern, serial };
        }

        const url = rawUrl || 'http://api.softdreams.vn/'; // Default to test (non-production only)
        if (!username || !password || !taxCode) {
            throw new Error('EasyInvoice configuration is missing. Please configure in settings.');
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

    private buildInvoiceXml(order: SalesOrder, customItems?: any[], ikey?: string): {
        xml: string;
        totalAmount: number;
        totalVatAmount: number;
        grandTotal: number;
        items: any[];
        ikey: string;
    } {
        // Build product xml
        let productsXml = '';
        let totalAmount = 0;
        const processedItems: any[] = [];
        const itemsToProcess = (customItems && customItems.length > 0) ? customItems : (order.items || []);
        
        if (itemsToProcess && itemsToProcess.length > 0) {
            itemsToProcess.forEach((item, index) => {
                const sku = item.sku || item.code || '';
                const productName = item.vat_content || item.productName || item.product?.name || sku || 'Sản phẩm';
                const unit = (item.unit && String(item.unit).trim()) || item.product?.unit || 'Cái';
                const qty = Number(item.quantity) || 0;
                const price = Number(item.unit_price !== undefined ? item.unit_price : item.price) || 0;
                const total = Number((qty * price).toFixed(6)); // Total trước thuế
                const vatRate = order.vat_rate || 0;
                let vatAmount = 0;
                if (vatRate > 0) {
                     vatAmount = Number((total * (vatRate / 100)).toFixed(6));
                }
                const amount = total + vatAmount;

                totalAmount += total;
                processedItems.push({
                    sku,
                    productName,
                    unit,
                    quantity: qty,
                    unit_price: price,
                    total,
                    vatRate,
                    vatAmount,
                    amount,
                });

                productsXml += `
                <Product>
                    <Code>${this.escapeXml(sku)}</Code>
                    <No>${index + 1}</No>
                    <Feature>1</Feature>
                    <ProdName>${this.escapeXml(productName)}</ProdName>
                    <ProdUnit>${this.escapeXml(unit)}</ProdUnit>
                    <ProdQuantity>${qty}</ProdQuantity>
                    <ProdPrice>${price}</ProdPrice>
                    <Total>${total}</Total>
                    <VATRate>${vatRate}</VATRate>
                    <VATAmount>${vatAmount}</VATAmount>
                    <Amount>${amount}</Amount>
                </Product>
                `;
            });
        }

        // Calculate totals
        const vatRate = order.vat_rate || 0;
        let totalVatAmount = 0;
        if (vatRate > 0) {
            totalVatAmount = Number((totalAmount * (vatRate / 100)).toFixed(6));
        }
        const grandTotal = totalAmount + totalVatAmount;
        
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
                    <VATRate>${vatRate}</VATRate>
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
    async createDraftInvoice(order: SalesOrder, customItems?: any[], ikey?: string) {
        if (this.demoModeService.guard('EasyInvoice', order.code || ikey || 'DRAFT')) {
            const { totalAmount, totalVatAmount, grandTotal, items, ikey: invoiceIkey } = this.buildInvoiceXml(order, customItems, ikey);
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
        const { xml, totalAmount, totalVatAmount, grandTotal, items, ikey: invoiceIkey } = this.buildInvoiceXml(order, customItems, ikey);
        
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
        const contentType = String(result.headers['content-type'] || '');
        
        if (contentType.includes('application/json')) {
            // Có thể API trả về lỗi dạng JSON hoặc chuỗi base64 trong JSON
            const jsonStr = Buffer.from(result.data).toString('utf8');
            try {
                const jsonObj = JSON.parse(jsonStr);
                if (jsonObj.Status === 2 || jsonObj.Status === '2') {
                    // Nếu trả về Data là chuỗi base64
                    if (typeof jsonObj.Data === 'string') {
                        return Buffer.from(jsonObj.Data, 'base64');
                    }
                }
                throw new Error(jsonObj.Message || 'Lỗi lấy file PDF');
            } catch (e: any) {
                if (e.message.includes('Lỗi lấy file PDF') || e.message.includes('Lỗi tạo HĐ')) throw e;
                // Nếu parse fail hoặc ko có status thì return raw
            }
        }
        
        return Buffer.from(result.data); 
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
