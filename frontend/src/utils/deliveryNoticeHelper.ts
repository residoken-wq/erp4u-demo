import { formatVnDate } from './dateUtils.ts';
import { calculateOrderDebt } from './orderMoneyDisplay.ts';
import dayjs from 'dayjs';

export interface DeliveryNoticeTemplate {
    id: string;
    name: string;
    type: string;
    isDefault: boolean;
    content: string;
}

export interface ShippingLeg {
    id: string;
    leg_name: string;
    carrier_name: string;
    contact_phone?: string;
    carrier_phone?: string;
    tracking_code?: string;
    shipping_cost?: number;
    shipping_fee?: number;
    payer: 'SHOP' | 'CUSTOMER' | 'shop' | 'customer';
    status?: 'PENDING' | 'IN_TRANSIT' | 'COMPLETED' | 'pending' | 'delivering' | 'delivered';
    note?: string;
    notes?: string;
}

export const PLACEHOLDER_GUIDE = [
    { key: '{CUSTOMER_NAME}', label: 'Tên khách hàng / Đơn vị', example: 'Khách hàng Demo 01' },
    { key: '{CONTACT_NAME}', label: 'Người liên hệ nhận hàng', example: 'Nguyễn Văn Đại Diện' },
    { key: '{CONTACT_PHONE}', label: 'Số điện thoại người nhận', example: '0900000001' },
    { key: '{DELIVERY_ADDRESS}', label: 'Địa chỉ giao hàng', example: 'Số 123 Đường Mẫu, Quận 1, TP.HCM' },
    { key: '{DELIVERY_DATE}', label: 'Ngày giao / Ngày xuất kho', example: '01/01/2026' },
    { key: '{DELIVERY_CODE}', label: 'Mã phiếu xuất kho', example: 'PXK-260101-001' },
    { key: '{ORDER_CODE}', label: 'Mã đơn hàng', example: 'DH-2601-0001' },
    { key: '{ITEMS_LIST}', label: 'Danh sách sản phẩm xuất (SL giao/SL đặt)', example: '• Bộ sản phẩm Mẫu A: 50/50 Bộ' },
    { key: '{BACKLOG_NOTE}', label: 'Ghi chú giao bù nếu giao thiếu', example: 'Đã giao đủ số lượng' },
    { key: '{ORDER_TOTAL}', label: 'Tổng giá trị đơn hàng', example: '10,000,000' },
    { key: '{PAID_AMOUNT}', label: 'Số tiền đã tạm ứng', example: '5,000,000' },
    { key: '{REMAINING_AMOUNT}', label: 'Số tiền hàng còn lại', example: '5,000,000' },
    { key: '{SHIPPING_FEE}', label: 'Phí vận chuyển', example: '200,000' },
    { key: '{SHIPPING_CARRIER_INFO}', label: 'Đơn vị vận chuyển / Chành xe', example: 'Đơn vị vận chuyển Mẫu' },
    { key: '{PAYMENT_METHOD}', label: 'Hình thức thanh toán', example: 'Chuyển khoản ngân hàng' },
    { key: '{BANK_INFO}', label: 'Thông tin tài khoản ngân hàng', example: 'Ngân hàng Mẫu - 0123456789 - Công ty Demo 01' },
    { key: '{SALE_NAME}', label: 'Tên Sale Agent / Admin', example: 'Nhân viên Kinh doanh 01' },
    { key: '{HOTLINE}', label: 'Hotline hỗ trợ', example: '1900-0000' },
    { key: '{COMPANY_NAME}', label: 'Tên công ty (bỏ trống nếu chưa cấu hình)', example: 'Công ty Demo 01' },
];

export const DEFAULT_DELIVERY_NOTICE_TEMPLATES: DeliveryNoticeTemplate[] = [
    {
        id: 'standard_b2b',
        name: 'Mẫu 1: Chuẩn B2B (Thanh toán khi nhận hàng)',
        type: 'B2B_STANDARD',
        isDefault: true,
        content: `THÔNG BÁO GIAO HÀNG – {COMPANY_NAME}

Hàng hóa của {CUSTOMER_NAME} đang trên đường giao. Xin gửi thông tin để Quý khách theo dõi, nhận hàng và thanh toán.

1. Thông tin hàng hóa:
{ITEMS_LIST}

2. Địa chỉ giao hàng:
{CUSTOMER_NAME}
Địa chỉ: {DELIVERY_ADDRESS}
Người liên hệ: {CONTACT_NAME} - {CONTACT_PHONE}
{SHIPPING_CARRIER_INFO}

3. Thanh toán:
- Giá trị đơn hàng: {ORDER_TOTAL} đ
- Đã tạm ứng: {PAID_AMOUNT} đ
- Số tiền hàng còn lại: {REMAINING_AMOUNT} đ – Thanh toán khi nhận hàng.

4. Phản hồi hàng hóa:
Khi nhận hàng, anh/chị vui lòng kiểm đếm và ký nhận vào phiếu xuất kho, scan/chụp gửi xác nhận việc nhận đủ hàng để làm cơ sở tiếp nhận hỗ trợ hàng hóa về sự cố (nếu có).
Trong vòng 3 - 5 ngày kể từ ngày nhận hàng, Khách hàng kiểm tra toàn bộ sản phẩm (chất liệu, kích thước...) và phản hồi nếu có lỗi sản xuất để được tiếp nhận xử lý kịp thời.

Cảm ơn Anh/Chị và Quý khách đã tin tưởng và đồng hành cùng {COMPANY_NAME}.
Trân trọng,
{SALE_NAME} - {COMPANY_NAME}
Hotline: {HOTLINE}`
    },
    {
        id: 'province_chanh_xe',
        name: 'Mẫu 2: Giao Tỉnh / Chành Xe (Chuyển khoản trước khi giao)',
        type: 'PROVINCE_CHANH_XE',
        isDefault: false,
        content: `THÔNG BÁO GIAO HÀNG – {COMPANY_NAME}

Hàng hóa của {CUSTOMER_NAME} đã sản xuất xong. Xin gửi thông tin để Quý khách sắp xếp thanh toán và nhận hàng.

1. Thông tin hàng hóa:
{ITEMS_LIST}

2. Thời gian & Địa chỉ giao hàng:
- Thời gian dự kiến: {DELIVERY_DATE} (hoặc khi nhận được xác nhận của Quý khách)
- Địa chỉ nhận hàng: {DELIVERY_ADDRESS}
- Đơn vị vận chuyển / Chành xe: {SHIPPING_CARRIER_INFO}
- Người liên hệ: {CONTACT_NAME} - {CONTACT_PHONE}

3. Thanh toán:
- Giá trị đơn hàng: {ORDER_TOTAL} đ
- Đã tạm ứng: {PAID_AMOUNT} đ
- Số tiền còn lại: {REMAINING_AMOUNT} đ
- Hình thức: Thanh toán chuyển khoản trước khi giao hàng / gửi chành xe.
- Thông tin chuyển khoản: {BANK_INFO}
- Nội dung CK: {ORDER_CODE}

4. Phản hồi hàng hóa:
Khi nhận hàng, anh/chị vui lòng kiểm đếm ký nhận số lượng vào phiếu xuất kho, đây là xác nhận về việc nhận đủ hàng và làm cơ sở tiếp nhận hỗ trợ hàng hóa về sự cố (lỗi sản xuất nếu có).
Trong vòng 3 - 5 ngày kể từ ngày nhận hàng, Quý khách kiểm tra hàng hóa, nếu có lỗi sản xuất vui lòng phản hồi trong khoảng thời gian này để được tiếp nhận xử lý.

Cảm ơn Anh/Chị và Quý khách đã tin tưởng và đồng hành cùng {COMPANY_NAME}.
Trân trọng,
{SALE_NAME} - {COMPANY_NAME}
Hotline: {HOTLINE}`
    },
    {
        id: 'partial_delivery',
        name: 'Mẫu 3: Giao Hàng Từng Phần / Đợt (Có hẹn giao bù)',
        type: 'PARTIAL_DELIVERY',
        isDefault: false,
        content: `THÔNG BÁO GIAO HÀNG – {COMPANY_NAME}

Theo trao đổi, thống nhất về việc giao nhận hàng và thanh toán, Em gửi thông tin giao hàng đợt này để mình sắp xếp nhân sự phụ trách nhận hàng ạ.
Ngày giao hàng: {DELIVERY_DATE}

1. Thông tin hàng hóa (Đặt hàng / Giao hàng đợt này):
{ITEMS_LIST}
{BACKLOG_NOTE}

2. Địa chỉ giao hàng:
{CUSTOMER_NAME}
Địa chỉ: {DELIVERY_ADDRESS}
Người nhận: {CONTACT_NAME} - {CONTACT_PHONE}

3. Thanh toán:
- Giá trị đơn hàng: {ORDER_TOTAL} đ
- Đã tạm ứng: {PAID_AMOUNT} đ
- Số tiền hàng còn lại: {REMAINING_AMOUNT} đ
- Thanh toán khi nhận hàng đợt này: {REMAINING_AMOUNT} đ

4. Lưu ý khi nhận hàng:
- Anh/Chị vui lòng kiểm đếm & ký nhận trên Phiếu xuất kho.
- Sau khi ký nhận, chúng tôi không chịu trách nhiệm về thiếu hụt số lượng hàng hóa.

5. Kiểm tra sản phẩm:
Trong vòng 3–5 ngày sau khi nhận hàng, Anh/Chị vui lòng kiểm tra toàn bộ sản phẩm (chất liệu, kích thước...) và phản hồi nếu có lỗi sản xuất để được hỗ trợ kịp thời.

Cảm ơn Anh/Chị và Quý khách đã tin tưởng và đồng hành cùng {COMPANY_NAME}.
Trân trọng,
{SALE_NAME} - {COMPANY_NAME}
Hotline: {HOTLINE}`
    },
    {
        id: 'quick_zalo',
        name: 'Mẫu 4: Rút Gọn (Gửi nhanh qua Zalo / Tin nhắn)',
        type: 'QUICK_ZALO',
        isDefault: false,
        content: `Dạ em chào Anh/Chị {CONTACT_NAME} - {CUSTOMER_NAME},
Hàng hóa của Quý khách đã sản xuất xong. Em xin gửi thông tin để Anh/Chị theo dõi và nhận hàng nhé:

- Đơn hàng: {ORDER_CODE} | Phiếu XK: {DELIVERY_CODE}
- Ngày giao: {DELIVERY_DATE}
- Hàng hóa giao đợt này:
{ITEMS_LIST}
{BACKLOG_NOTE}
- Địa chỉ nhận: {DELIVERY_ADDRESS}
- Người nhận: {CONTACT_NAME} ({CONTACT_PHONE})
- Đơn vị vận chuyển: {SHIPPING_CARRIER_INFO}
- Tiền hàng còn lại: {REMAINING_AMOUNT} đ ({PAYMENT_METHOD})

Anh/Chị vui lòng kiểm đếm, ký nhận vào Phiếu xuất kho và phản hồi lại nếu có bất kỳ vấn đề gì trong vòng 3-5 ngày nhé ạ.
Cảm ơn Quý khách đã luôn đồng hành cùng {COMPANY_NAME}!
Hotline hỗ trợ: {HOTLINE}`
    }
];

export interface FormatNoticeParams {
    order: any;
    delivery?: any;
    shipItems?: any[];
    shipDate?: any;
    shipAddress?: string;
    shipContactName?: string;
    shipContactPhone?: string;
    shippingCarrier?: string;
    shippingLegs?: ShippingLeg[];
    isCod?: boolean;
    pickMoney?: number;
    companyConfig?: any;
    products?: any[];
}

export function formatDeliveryNotice(templateContent: string, params: FormatNoticeParams): string {
    const {
        order = {},
        delivery = {},
        shipItems = [],
        shipDate,
        shipAddress = '',
        shipContactName = '',
        shipContactPhone = '',
        shippingCarrier = '',
        shippingLegs,
        isCod = false,
        pickMoney = 0,
        companyConfig = {},
        products = []
    } = params;

    const customerName = order.customer?.name || order.customer_name || 'Quý khách';
    const contactName = shipContactName || delivery.contact_name || order.receiver_name || order.contact_name || 'Anh/Chị';
    const contactPhone = shipContactPhone || delivery.contact_phone || order.receiver_phone || order.contact_phone || '';
    const address = shipAddress || delivery.delivery_address || order.shipping_address || order.customer?.address || 'Theo địa chỉ đã thống nhất';
    const deliveryDateStr = shipDate 
        ? dayjs(shipDate).format('DD/MM/YYYY') 
        : (delivery.delivery_date ? dayjs(delivery.delivery_date).format('DD/MM/YYYY') : formatVnDate(new Date()));
    const deliveryCode = delivery.code || 'PXK-ERP4U';
    const orderCode = order.order_code || '';

    // Build items list & backlog notes
    const activeShipItems = shipItems.filter(i => (Number(i.quantity) || 0) > 0);
    const itemLines: string[] = [];
    const backlogNotes: string[] = [];

    if (activeShipItems.length > 0) {
        activeShipItems.forEach((si: any) => {
            const orderItem = (order.items || []).find((oi: any) => oi.sku === si.sku);
            const product = products.find((p: any) => p.value === si.sku || p.sku === si.sku);
            const itemName = orderItem?.vat_content || orderItem?.product_name_real || product?.name || si.sku;
            const unit = product?.unit || orderItem?.unit || 'Bộ';
            const shipQty = Number(si.quantity) || 0;
            const orderedQty = Number(orderItem?.quantity) || Number(si.max) || shipQty;

            itemLines.push(`• ${itemName}: ${shipQty}/${orderedQty} ${unit}`);

            if (orderedQty > shipQty) {
                const diff = orderedQty - shipQty;
                backlogNotes.push(`- Chênh lệch ${diff} ${unit} "${itemName}" sẽ được giao bổ sung vào đợt sau.`);
            }
        });
    } else if (order.items && order.items.length > 0) {
        order.items.forEach((oi: any) => {
            const product = products.find((p: any) => p.value === oi.sku || p.sku === oi.sku);
            const itemName = oi.vat_content || oi.product_name_real || product?.name || oi.sku;
            const unit = product?.unit || oi.unit || 'Bộ';
            const qty = Number(oi.quantity) || 0;
            itemLines.push(`• ${itemName}: ${qty}/${qty} ${unit}`);
        });
    } else {
        itemLines.push(`• Hàng theo phiếu xuất kho`);
    }

    const itemsListStr = itemLines.join('\n');
    const backlogNoteStr = backlogNotes.length > 0 ? '\n' + backlogNotes.join('\n') : '';

    // Money calculation
    const orderTotal = Number(order.total_amount || 0);
    const paidAmount = Number(order.paid_amount || 0);
    const remainingAmount = calculateOrderDebt(order);
    const shippingFee = Number(order.shipping_fee || 0);

    const legs = shippingLegs || delivery.shipping_legs || [];
    let carrierInfo = '';
    if (legs && legs.length > 0) {
        const legLines = legs.map((leg: ShippingLeg, idx: number) => {
            const parts = [`+ Chặng ${idx + 1} (${leg.leg_name || 'Vận chuyển'}): ${leg.carrier_name || 'Nhà xe'}`];
            const phone = leg.contact_phone || leg.carrier_phone;
            if (phone) parts.push(`SĐT: ${phone}`);
            if (leg.tracking_code) parts.push(`Mã VĐ: ${leg.tracking_code}`);
            const fee = Number(leg.shipping_cost !== undefined ? leg.shipping_cost : leg.shipping_fee) || 0;
            if (fee > 0) {
                const isCustomer = String(leg.payer || '').toUpperCase() === 'CUSTOMER';
                parts.push(`Cước: ${fee.toLocaleString('vi-VN')}đ (${isCustomer ? 'Khách trả khi nhận' : 'Shop trả'})`);
            }
            const noteText = leg.note || leg.notes;
            if (noteText) parts.push(`(${noteText})`);
            return parts.join(' - ');
        });
        carrierInfo = `Đơn vị vận chuyển (${legs.length} chặng):\n` + legLines.join('\n');
    } else {
        const carrier = shippingCarrier || delivery.shipping_carrier || order.shipping_carrier;
        carrierInfo = carrier ? `Đơn vị vận chuyển: ${carrier}` : 'Vận chuyển: Giao trực tiếp';
    }

    const paymentMethod = isCod || Number(pickMoney) > 0 
        ? `Thanh toán COD khi nhận hàng` 
        : `Chuyển khoản`;

    const bankName = companyConfig.COMPANY_BANK_NAME || '';
    const bankAccount = companyConfig.COMPANY_BANK_ACCOUNT || '';
    const bankHolder = companyConfig.COMPANY_BANK_HOLDER || '';
    const bankInfoStr = bankAccount
        ? `NH ${bankName || 'Ngân hàng'} - STK: ${bankAccount} - Chủ TK: ${bankHolder || 'Doanh nghiệp'}`
        : 'Chưa cấu hình thông tin ngân hàng';

    const saleName = order.assigned_to?.full_name || order.assigned_to?.name || order.created_by?.full_name || 'Admin ERP4U';
    const salePhone = order.assigned_to?.phone || order.created_by?.phone || '';
    const hotline = companyConfig?.COMPANY_PHONE || '';
    const companyName = typeof companyConfig?.COMPANY_NAME === 'string' ? companyConfig.COMPANY_NAME.trim() : '';

    let result = templateContent;
    result = result.replace(/\{CUSTOMER_NAME\}/g, () => customerName);
    result = result.replace(/\{CONTACT_NAME\}/g, () => contactName);
    result = result.replace(/\{CONTACT_PHONE\}/g, () => contactPhone);
    result = result.replace(/\{DELIVERY_ADDRESS\}/g, () => address);
    result = result.replace(/\{DELIVERY_DATE\}/g, () => deliveryDateStr);
    result = result.replace(/\{DELIVERY_CODE\}/g, () => deliveryCode);
    result = result.replace(/\{ORDER_CODE\}/g, () => orderCode);
    result = result.replace(/\{ITEMS_LIST\}/g, () => itemsListStr);
    result = result.replace(/\{BACKLOG_NOTE\}/g, () => backlogNoteStr);
    result = result.replace(/\{ORDER_TOTAL\}/g, () => orderTotal.toLocaleString('vi-VN'));
    result = result.replace(/\{PAID_AMOUNT\}/g, () => paidAmount.toLocaleString('vi-VN'));
    result = result.replace(/\{REMAINING_AMOUNT\}/g, () => remainingAmount.toLocaleString('vi-VN'));
    result = result.replace(/\{SHIPPING_FEE\}/g, () => shippingFee.toLocaleString('vi-VN'));
    result = result.replace(/\{SHIPPING_CARRIER_INFO\}/g, () => carrierInfo);
    result = result.replace(/\{PAYMENT_METHOD\}/g, () => paymentMethod);
    result = result.replace(/\{BANK_INFO\}/g, () => bankInfoStr);
    result = result.replace(/\{SALE_NAME\}/g, () => saleName + (salePhone ? ` (${salePhone})` : ''));
    result = result.replace(/\{HOTLINE\}/g, () => hotline);

    if (companyName) {
        result = result.replace(/\{COMPANY_NAME\}/g, () => companyName);
    } else {
        // Bỏ dấu gạch/từ nối trơ khi chưa cấu hình tên công ty
        result = result.replace(/[ \t]*[–-][ \t]*\{COMPANY_NAME\}/g, '');
        result = result.replace(/[ \t]+cùng[ \t]+\{COMPANY_NAME\}/gi, '');
        result = result.replace(/\{COMPANY_NAME\}[ \t]*/g, '');
        result = result.replace(/[ \t]+$/gm, '');
    }

    // Bỏ dòng nhãn trơ khi chưa cấu hình hotline
    result = result.replace(/^[ \t]*Hotline(?: hỗ trợ)?:[ \t]*$\n?/gim, '');

    return result.trim();
}
