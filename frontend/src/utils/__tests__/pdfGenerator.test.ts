import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    generatePaymentRequestPdf,
    generateQuotationPdf,
    generateCuttingDiagramPdf,
    configurePdfFont,
    type PaymentRequestPdfData,
    type QuotationPdfData,
    type CuttingDiagramPdfData,
} from '../pdfGenerator.ts';

describe('PDF Generation & jsPDF Compatibility Unit Tests (Task DEPS1)', () => {
    describe('1. Giấy Đề Nghị Thanh Toán (DNTT) PDF Generation', () => {
        it('generates a valid DNTT PDF without throwing and produces >= 1 page with Vietnamese text', () => {
            const fakeData: PaymentRequestPdfData = {
                orderCode: 'DH-202611-0001',
                customerName: 'Khách hàng Demo 01',
                requesterName: 'Nguyễn Văn Demo',
                paymentAmount: 11812500,
                paymentAmountInWords: 'Mười một triệu tám trăm mười hai ngàn năm trăm đồng',
                paymentDate: '29/11/2026',
                paymentNote: 'Thanh toán tiền hàng vật tư đợt 1 hợp đồng mẫu',
                bankName: 'ACB',
                bankAccount: '0000000000',
                accountHolder: 'CÔNG TY TNHH SẢN XUẤT MẪU DEMO',
            };

            let doc: any;
            assert.doesNotThrow(() => {
                doc = generatePaymentRequestPdf(fakeData);
            }, 'generatePaymentRequestPdf should not throw');

            assert.ok(doc, 'Document should be created');
            assert.ok(doc.getNumberOfPages() >= 1, `Expected at least 1 page, got ${doc.getNumberOfPages()}`);

            // Kiểm tra font hiện tại
            const currentFont = doc.getFont();
            assert.ok(currentFont, 'Current font should be defined');
            assert.equal(typeof currentFont.fontName, 'string', 'Font name should be a valid string');

            // Kiểm tra sinh output PDF hợp lệ
            const pdfOutput = doc.output();
            assert.ok(pdfOutput.length > 0, 'PDF output string should not be empty');
            assert.ok(pdfOutput.startsWith('%PDF-'), 'Output should start with PDF magic header %PDF-');

            // Kiểm tra sinh binary ArrayBuffer
            const arrayBuffer = doc.output('arraybuffer');
            assert.ok(arrayBuffer.byteLength > 500, 'PDF ArrayBuffer should have reasonable file size');
        });
    });

    describe('2. Bảng Báo Giá (Quotation) PDF Generation', () => {
        it('generates a valid Quotation PDF with Vietnamese items without throwing', () => {
            const fakeQuotation: QuotationPdfData = {
                quotationCode: 'BG-202611-0002',
                customerName: 'Công ty Cổ phần Thử nghiệm Demo 02',
                quotationDate: '29/11/2026',
                items: [
                    {
                        name: 'Áo thun cotton cao cấp in logo công ty',
                        quantity: 100,
                        unitPrice: 85000,
                        subtotal: 8500000,
                    },
                    {
                        name: 'Mũ lưỡi trai đồng phục thêu chữ nổi',
                        quantity: 50,
                        unitPrice: 45000,
                        subtotal: 2250000,
                    },
                ],
                totalAmount: 10750000,
                note: 'Đơn giá đã bao gồm VAT và chi phí giao hàng nội thành.',
            };

            let doc: any;
            assert.doesNotThrow(() => {
                doc = generateQuotationPdf(fakeQuotation);
            }, 'generateQuotationPdf should not throw');

            assert.ok(doc, 'Quotation document should be defined');
            assert.ok(doc.getNumberOfPages() >= 1, `Expected >= 1 page, got ${doc.getNumberOfPages()}`);

            const pdfString = doc.output();
            assert.ok(pdfString.startsWith('%PDF-'), 'Valid PDF header');
        });
    });

    describe('3. Sơ đồ cắt sản xuất (Cutting Diagram) Multi-page PDF Generation', () => {
        it('generates multi-page cutting diagram PDF for production workflow', () => {
            const fakeDiagram: CuttingDiagramPdfData = {
                poCode: 'PO-DEMO-2026-001',
                faces: [
                    { id: 'face-a', name: 'Mặt trước (A)', sheetCount: 2 },
                    { id: 'face-b', name: 'Mặt sau (B)', sheetCount: 1 },
                ],
            };

            let doc: any;
            assert.doesNotThrow(() => {
                doc = generateCuttingDiagramPdf(fakeDiagram);
            }, 'generateCuttingDiagramPdf should not throw');

            assert.ok(doc, 'Diagram document should be created');
            // 2 sheets on face A + 1 sheet on face B = 3 pages
            assert.equal(doc.getNumberOfPages(), 3, 'Expected exactly 3 pages for the diagram sheets');

            const pdfString = doc.output();
            assert.ok(pdfString.length > 1000, 'Multi-page PDF should have substantive content');
        });
    });

    describe('4. Font configuration and Vietnamese Unicode character handling', () => {
        it('configures font and verifies font list availability in jsPDF 4.x', () => {
            const fakeData: PaymentRequestPdfData = {
                orderCode: 'DH-FONT-TEST',
                customerName: 'Kiểm tra Phông chữ Tiếng Việt: Á À Ả Ã Ạ Ă Ắ Ằ Ẳ Ẵ Ặ Â Ấ Ầ Ẩ Ẫ Ậ Đ Ê Ế Ề Ể Ễ Ệ Ô Ố Ồ Ổ Ỗ Ộ Ơ ỚỜ Ở Ỡ Ợ Ư Ứ Ừ Ử Ữ Ự',
                paymentAmount: 5000000,
            };

            const doc = generatePaymentRequestPdf(fakeData);
            const fontList = doc.getFontList();

            assert.ok(fontList, 'Font list should exist');
            assert.ok('helvetica' in fontList || 'Helvetica' in fontList, 'Helvetica font should be available');

            // Configure font explicitly
            assert.doesNotThrow(() => {
                configurePdfFont(doc, 'helvetica');
                configurePdfFont(doc, 'times');
            });
        });
    });
});
