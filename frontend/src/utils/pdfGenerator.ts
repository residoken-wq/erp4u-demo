import { jsPDF } from 'jspdf';

export interface PaymentRequestPdfData {
    orderCode: string;
    customerName: string;
    requesterName?: string;
    paymentAmount: number;
    paymentAmountInWords?: string;
    paymentDate?: string;
    paymentNote?: string;
    bankName?: string;
    bankAccount?: string;
    accountHolder?: string;
}

export interface QuotationItem {
    name: string;
    quantity: number;
    unitPrice: number;
    subtotal: number;
}

export interface QuotationPdfData {
    quotationCode: string;
    customerName: string;
    quotationDate?: string;
    items: QuotationItem[];
    totalAmount: number;
    note?: string;
}

export interface CuttingDiagramFace {
    id: string;
    name: string;
    sheetCount: number;
}

export interface CuttingDiagramPdfData {
    poCode: string;
    faces: CuttingDiagramFace[];
}

/**
 * Configure font or add custom font support for jsPDF instance
 */
export function configurePdfFont(doc: jsPDF, fontName: string = 'helvetica'): void {
    try {
        doc.setFont(fontName, 'normal');
    } catch {
        // Fallback to default if font name is not recognized
        doc.setFont('helvetica', 'normal');
    }
}

/**
 * Tạo PDF Giấy Đề Nghị Thanh Toán (DNTT) bằng jsPDF
 */
export function generatePaymentRequestPdf(data: PaymentRequestPdfData): jsPDF {
    const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4',
    });

    configurePdfFont(doc);

    // Tiêu đề
    doc.setFontSize(16);
    doc.text('GIẤY ĐỀ NGHỊ THANH TOÁN', 105, 25, { align: 'center' });

    doc.setFontSize(10);
    doc.text(`Mã đơn hàng: ${data.orderCode}`, 105, 33, { align: 'center' });

    // Nội dung chi tiết
    doc.setFontSize(11);
    let y = 48;
    const lineHeight = 8;

    doc.text('Kính gửi: Ban Giám Đốc / Phòng Kế toán - Tài chính', 20, y);
    y += lineHeight;

    doc.text(`Người đề nghị: ${data.requesterName || 'Nhân viên Demo'}`, 20, y);
    y += lineHeight;

    doc.text(`Đơn vị / Khách hàng: ${data.customerName}`, 20, y);
    y += lineHeight;

    doc.text(`Số tiền đề nghị: ${data.paymentAmount.toLocaleString('vi-VN')} VNĐ`, 20, y);
    y += lineHeight;

    if (data.paymentAmountInWords) {
        doc.text(`Số tiền bằng chữ: ${data.paymentAmountInWords}`, 20, y);
        y += lineHeight;
    }

    if (data.paymentDate) {
        doc.text(`Ngày đề nghị thanh toán: ${data.paymentDate}`, 20, y);
        y += lineHeight;
    }

    if (data.paymentNote) {
        doc.text(`Nội dung thanh toán: ${data.paymentNote}`, 20, y);
        y += lineHeight;
    }

    if (data.bankName && data.bankAccount) {
        doc.text(`Tài khoản thụ hưởng: ${data.bankAccount} - ${data.bankName} (${data.accountHolder || 'ERP4U DEMO'})`, 20, y);
        y += lineHeight;
    }

    // Chữ ký
    y = Math.max(y + 15, 140);
    doc.setFontSize(10);
    doc.text('Người đề nghị', 35, y, { align: 'center' });
    doc.text('Kế toán trưởng', 105, y, { align: 'center' });
    doc.text('Đại diện Giám đốc', 175, y, { align: 'center' });

    doc.setFontSize(9);
    doc.text('(Ký và ghi rõ họ tên)', 35, y + 6, { align: 'center' });
    doc.text('(Ký và ghi rõ họ tên)', 105, y + 6, { align: 'center' });
    doc.text('(Ký, đóng dấu)', 175, y + 6, { align: 'center' });

    return doc;
}

/**
 * Tạo PDF Bảng Báo Giá bằng jsPDF
 */
export function generateQuotationPdf(data: QuotationPdfData): jsPDF {
    const doc = new jsPDF({
        orientation: 'p',
        unit: 'mm',
        format: 'a4',
    });

    configurePdfFont(doc);

    // Tiêu đề
    doc.setFontSize(16);
    doc.text('BẢNG BÁO GIÁ SẢN PHẨM / DỊCH VỤ', 105, 25, { align: 'center' });

    doc.setFontSize(10);
    doc.text(`Số báo giá: ${data.quotationCode}`, 105, 33, { align: 'center' });

    // Chi tiết
    doc.setFontSize(11);
    let y = 48;
    const lineHeight = 8;

    doc.text(`Kính gửi Quý khách hàng: ${data.customerName}`, 20, y);
    y += lineHeight;

    if (data.quotationDate) {
        doc.text(`Ngày lập báo giá: ${data.quotationDate}`, 20, y);
        y += lineHeight;
    }

    y += 4;
    doc.text('Danh mục chi tiết:', 20, y);
    y += lineHeight;

    data.items.forEach((item, index) => {
        const itemLine = `${index + 1}. ${item.name} | SL: ${item.quantity} | Đơn giá: ${item.unitPrice.toLocaleString('vi-VN')} đ | Thành tiền: ${item.subtotal.toLocaleString('vi-VN')} đ`;
        doc.text(itemLine, 25, y);
        y += lineHeight;
    });

    y += 4;
    doc.text(`Tổng cộng thanh toán: ${data.totalAmount.toLocaleString('vi-VN')} VNĐ`, 20, y);
    y += lineHeight;

    if (data.note) {
        doc.text(`Ghi chú điều khoản: ${data.note}`, 20, y);
    }

    return doc;
}

/**
 * Tạo PDF Sơ đồ cắt cho phân hệ sản xuất (Unified Design Workflow)
 */
export function generateCuttingDiagramPdf(data: CuttingDiagramPdfData): jsPDF {
    const doc = new jsPDF({
        orientation: 'l',
        unit: 'px',
        format: 'a4',
    });

    configurePdfFont(doc);

    let isFirstPage = true;

    data.faces.forEach((face) => {
        for (let sheetIdx = 1; sheetIdx <= face.sheetCount; sheetIdx++) {
            if (!isFirstPage) {
                doc.addPage();
            }
            isFirstPage = false;

            doc.setFontSize(14);
            doc.text(`Sơ đồ sản xuất PO: ${data.poCode} - Mặt: ${face.name} - Tấm ${sheetIdx}`, 20, 25);
        }
    });

    return doc;
}
