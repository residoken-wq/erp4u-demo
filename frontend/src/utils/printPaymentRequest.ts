import { API_URL } from '../config';
import {
    buildPaymentRequestHtml,
    formatVNDAmountWords,
    type PrintPaymentRequestOptions,
} from './printPaymentRequestHtml';

export { formatVNDAmountWords, type PrintPaymentRequestOptions };

export const handlePrintPaymentRequest = (options: PrintPaymentRequestOptions) => {
    const w = window.open('', '_blank');
    if (!w) {
        alert('Vui lòng cho phép trình duyệt mở cửa sổ popup để in hoặc xuất PDF.');
        return;
    }

    const html = buildPaymentRequestHtml({
        ...options,
        apiUrl: API_URL,
        origin: window.location.origin,
    });

    w.document.write(html);
    w.document.close();
};
