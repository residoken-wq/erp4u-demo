import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';

// Kiểm đúng các API jsPDF mà app đang dùng (UnifiedDesignWorkflow.exportToPDF) sau khi nâng jspdf 4.x (DEPS1).
// PNG 1x1 hợp lệ thay cho canvas.toDataURL('image/png').
const PNG_1X1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

describe('jsPDF 4.x tương thích với exportToPDF (sơ đồ cắt)', () => {
    it('named import, khổ a4 ngang đơn vị px, addPage + addImage, xuất được PDF nhiều trang', () => {
        const pdf = new jsPDF('l', 'px', 'a4');
        const pdfWidth = pdf.internal.pageSize.getWidth();
        const pdfHeight = pdf.internal.pageSize.getHeight();
        assert.ok(pdfWidth > pdfHeight, 'khổ ngang');

        pdf.addImage(PNG_1X1, 'PNG', 0, 0, pdfWidth / 2, pdfHeight / 2);
        pdf.addPage();
        pdf.addImage(PNG_1X1, 'PNG', 10, 10, 100, 100);

        assert.equal(pdf.getNumberOfPages(), 2);
        const out = pdf.output('arraybuffer');
        const head = new TextDecoder().decode(new Uint8Array(out).slice(0, 5));
        assert.equal(head, '%PDF-');
    });
});
