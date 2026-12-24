import dayjs from 'dayjs';
import { escapeHtml, sanitizeClientHtml } from './sanitizeHtml.ts';
import { getVietQRBankCode, VIETQR_UNSUPPORTED_NOTE } from './vietqr.ts';
import { buildVietQRImageSrc, getCompanyBankInfo, roundVietQRAmount } from './companyBankHelper.ts';
import { resolveOrderDisplayTotals } from './orderMoneyDisplay.ts';
import { buildPosBankLinesHtml, buildQuoteBankInfoHtml } from './printBankInfoHtml.ts';

/**
 * Chuẩn hoá và kiểm tra URL ảnh từ dữ liệu trước khi chèn vào thẻ <img> trong HTML bản in.
 * Chỉ chấp nhận `http(s)://`, `/uploads/` hoặc `data:image/`; còn lại trả về chuỗi rỗng để bỏ ảnh.
 */
export function sanitizePrintImageUrl(
  rawUrl: unknown,
  options?: { apiUrl?: string; origin?: string; uploadsMode?: 'api' | 'origin' | 'raw' },
): string {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  if (trimmed.startsWith('/uploads/')) {
    const mode = options?.uploadsMode ?? (options?.apiUrl ? 'api' : 'raw');
    if (mode === 'api' && options?.apiUrl) {
      return `${options.apiUrl}/upload/files/${trimmed.slice('/uploads/'.length)}`;
    }
    if (mode === 'origin' && options?.origin) {
      return `${options.origin}${trimmed}`;
    }
    return trimmed;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (/^data:image\//i.test(trimmed)) {
    return trimmed;
  }

  return '';
}

/** Chỉ cho phép mã màu hex hoặc tên màu CSS đơn giản, tránh chèn CSS/HTML vào thẻ <style>. */
export function sanitizeCssColor(color: unknown, fallback = '#0050b3'): string {
  if (typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (/^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z]{1,20}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export function resolvePortalItemImageUrl(imgUrl: unknown, origin: string): string {
  if (typeof imgUrl !== 'string') return '';
  const trimmed = imgUrl.trim();
  if (!trimmed) return '';

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.includes('drive.google.com')) {
        const match = trimmed.match(/\/d\/([a-zA-Z0-9_-]+)/);
        if (match && match[1]) {
          return `https://drive.google.com/thumbnail?id=${match[1]}&sz=w200`;
        }
      }
    } catch {
      return '';
    }
  }

  return sanitizePrintImageUrl(trimmed, { origin, uploadsMode: 'origin' });
}

export interface PortalQuotePrintParams {
  data: any;
  mode?: 'standard' | 'b2b_no_total' | 'retail' | 'pos';
  apiUrl: string;
  origin: string;
}

/** Dựng HTML in đơn hàng / báo giá cho Portal khách hàng (đã escape dữ liệu và kiểm tra URL ảnh). */
export function buildPortalQuotePrintHtml({
  data,
  mode = 'standard',
  apiUrl,
  origin,
}: PortalQuotePrintParams): string {
  const isOrder = data?.status && data.status !== 'QUOTATION';
  const docTitle = isOrder ? 'XÁC NHẬN ĐƠN ĐẶT HÀNG' : 'BẢNG BÁO GIÁ';

  const customerName = data.customer?.name || data.customer_name || data.receiver_name || 'Khách lẻ';
  const customerPhone = data.receiver_phone || data.customer?.phone || '';
  const customerAddress = data.shipping_address || data.customer?.address || '';
  const vatCompany = data.customer?.legal_name || data.vat_company_name || data.customer?.name || '';
  const vatTax = data.customer?.tax_code || data.vat_tax_code || '';
  const vatAddress = data.customer?.legal_address || data.vat_address || customerAddress;

  const bankInfo = getCompanyBankInfo(data.company_info);
  const sellerName = bankInfo.companyName || 'CONIX ERP4U';
  const sellerAddress = data.company_info?.COMPANY_ADDRESS || 'Số 123 Đường Demo, Phường Demo, Quận 1, TP. HCM, VN';
  const sellerPhone = data.company_info?.COMPANY_PHONE || '1900-0000 - 0900000001';
  const sellerTaxCode = bankInfo.taxCode || '';
  const saleAgentEmail = (data.assigned_to?.email || data.sale_agent?.email || data.sale_email || data.created_by?.email)?.trim();
  const sellerEmail = saleAgentEmail || data.company_info?.COMPANY_EMAIL || 'support@example.com';
  const sellerBankName = bankInfo.bankName || '';
  const sellerBankAccount = bankInfo.bankAccount || '';
  const sellerBankHolder = bankInfo.bankHolder || '';

  const bannerUrl = data.print_header_banner
    ? sanitizePrintImageUrl(data.print_header_banner, { apiUrl, uploadsMode: 'api' })
    : `${origin}/b2b_header_banner.png`;

  const stampImage = data.company_stamp_image
    ? sanitizePrintImageUrl(data.company_stamp_image, { apiUrl, uploadsMode: 'api' })
    : '';

  const primaryColor = sanitizeCssColor(data.print_primary_color, '#0050b3');
  const footerNote = data.print_footer_note || '';

  const totals = resolveOrderDisplayTotals(data);
  const subTotal = totals.itemsSubtotal;
  const discountAmount = totals.discountAmount;
  const vatRate = Number(data.vat_rate || 0);
  const vatAmount = totals.vatAmount;
  const shippingFee = totals.shippingFee;
  const total = totals.totalAmount;
  const paidAmount = Math.round(Number(data.paid_amount) || 0);
  const depositAmount = Math.round(Number(data.deposit_amount) || 0);
  const remaining = Math.max(0, total - paidAmount);

  let qrAmount = total;
  if (depositAmount > 0 && paidAmount === 0) {
    qrAmount = depositAmount;
  } else if (paidAmount > 0) {
    qrAmount = remaining > 0 ? remaining : 0;
  }
  qrAmount = roundVietQRAmount(qrAmount);

  const rawBankCode = getVietQRBankCode(sellerBankName);
  const rawQrLink = buildVietQRImageSrc(rawBankCode, sellerBankAccount, { amount: qrAmount, addInfo: data.order_code });
  const qrLink = sanitizePrintImageUrl(rawQrLink);
  const qrNoteHtml = `<div style="font-size: 11px; color: #d48806;">${VIETQR_UNSUPPORTED_NOTE}</div>`;

  if (mode === 'pos') {
    return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>Hóa Đơn POS - ${escapeHtml(data.order_code)}</title>
    <style>
        @media print {
            body * { visibility: hidden; }
            #pos-receipt, #pos-receipt * { visibility: visible; }
            #pos-receipt { position: absolute; left: 0; top: 0; width: 300px; margin: 0; padding: 0; }
            html, body { background: #fff; height: auto; margin: 0; }
        }
    </style>
</head>
<body style="background: #f0f0f0; display: flex; justify-content: center; padding: 20px;">
    <div id="pos-receipt" style="width: 300px; font-family: monospace; color: #000; font-size: 13px; padding: 10px; background: #fff;">
        <div style="text-align: center; margin-bottom: 10px;">
            <h2 style="margin: 0; font-size: 18px;">${escapeHtml(sellerName)}</h2>
            <div>Hóa Đơn Bán Lẻ POS</div>
            <div>================================</div>
        </div>
        <div style="margin-bottom: 10px;">
            <div><strong>Mã đơn:</strong> ${escapeHtml(data.order_code)}</div>
            <div><strong>Ngày:</strong> ${dayjs(data.order_date || new Date()).format('DD/MM/YYYY')}</div>
            <div><strong>Khách hàng:</strong> ${escapeHtml(customerName)}</div>
            ${customerPhone ? `<div><strong>SĐT:</strong> ${escapeHtml(customerPhone)}</div>` : ''}
        </div>
        <div>================================</div>
        <table style="width: 100%; margin-bottom: 10px; border-collapse: collapse;">
            <thead>
                <tr style="border-bottom: 1px dashed #000;">
                    <th style="text-align: left; padding-bottom: 5px;">SP</th>
                    <th style="text-align: center; padding-bottom: 5px; width: 30px;">SL</th>
                    <th style="text-align: right; padding-bottom: 5px; width: 80px;">Thành tiền</th>
                </tr>
            </thead>
            <tbody>
                ${(data.items || []).map((item: any) => {
                  const productName = item.product_name_real || item.product?.name || item.sku;
                  return `
                    <tr>
                        <td style="padding: 5px 0; vertical-align: top;">
                            <div style="max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(productName)}</div>
                            <span style="font-size: 11px;">${Number(item.unit_price).toLocaleString('vi-VN')}</span>
                        </td>
                        <td style="text-align: center; vertical-align: top; padding-top: 5px;">${escapeHtml(item.quantity)}</td>
                        <td style="text-align: right; vertical-align: top; padding-top: 5px;">${Number(item.subtotal).toLocaleString('vi-VN')}</td>
                    </tr>
                    `;
                }).join('')}
            </tbody>
        </table>
        <div>================================</div>
        <div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>Cộng tiền hàng:</span>
            <span>${subTotal.toLocaleString('vi-VN')}đ</span>
        </div>
        ${discountAmount > 0 ? `<div style="display: flex; justify-content: space-between; margin-bottom: 5px; color: #52c41a;">
            <span>Giảm giá:</span>
            <span>-${discountAmount.toLocaleString('vi-VN')}đ</span>
        </div>` : ''}
        ${vatAmount > 0 ? `<div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>VAT (${escapeHtml(vatRate)}%):</span>
            <span>${vatAmount.toLocaleString('vi-VN')}đ</span>
        </div>` : ''}
        ${shippingFee > 0 ? `<div style="display: flex; justify-content: space-between; margin-bottom: 5px;">
            <span>Phí vận chuyển:</span>
            <span>${shippingFee.toLocaleString('vi-VN')}đ</span>
        </div>` : ''}
        <div style="display: flex; justify-content: space-between; font-weight: bold; font-size: 15px; margin-top: 5px;">
            <span>TỔNG CỘNG:</span>
            <span>${total.toLocaleString('vi-VN')}đ</span>
        </div>
        ${paidAmount > 0 ? `<div style="display: flex; justify-content: space-between; margin-bottom: 5px; color: #52c41a; font-weight: bold;">
            <span>Đã cọc:</span>
            <span>${paidAmount.toLocaleString('vi-VN')}đ</span>
        </div>` : ''}
        ${sellerBankAccount ? `<div style="text-align: center; margin-top: 20px;">
            ${qrLink ? `<div style="margin-bottom: 5px; font-size: 12px;">Quét mã để thanh toán / Chuyển khoản</div>
            <img src="${escapeHtml(qrLink)}" alt="VietQR" style="width: 180px; height: 180px;" />` : qrNoteHtml}
            ${buildPosBankLinesHtml({ bankName: sellerBankName, bankAccount: sellerBankAccount, bankHolder: sellerBankHolder })}
        </div>` : ''}
        <div style="text-align: center; margin-top: 15px; font-size: 12px; border-top: 1px dashed #000; padding-top: 10px;">
            Trân trọng cảm ơn quý khách!
        </div>
    </div>
    <script>window.onload = function() { window.print(); }</script>
</body>
</html>`;
  }

  const hasTerms = Boolean(data.terms_content && String(data.terms_content).trim());
  const saleAgentName = data.assigned_to?.full_name || data.assigned_to?.name || data.sale_agent?.name || data.sale_name || data.created_by?.full_name || data.created_by?.name || '...';
  const saleAgentPhone = data.assigned_to?.phone || data.sale_agent?.phone || data.sale_phone || data.created_by?.phone || '...';

  return `<!DOCTYPE html>
<html>
<head>
    <meta charset="utf-8">
    <title>${escapeHtml(docTitle)} - ${escapeHtml(data.order_code)}</title>
    <style>
        @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
            font-family: 'Times New Roman', Times, serif; 
            font-size: 13px; 
            color: #1a1a1a;
            line-height: 1.5;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
        }
        .page { width: 100%; max-width: 210mm; margin: 0 auto; padding: 0; }
        
        /* HEADER */
        .header { display: flex; justify-content: space-between; align-items: stretch; padding-bottom: 12px; border-bottom: 3px solid ${primaryColor}; margin-bottom: 15px; gap: 15px; }
        .header-left { width: calc(50% - 7.5px); display: flex; align-items: center; }
        .header-right { text-align: right; min-width: 200px; }
        .doc-title { font-size: 22px; font-weight: 800; color: ${primaryColor}; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 2px; }
        .doc-subtitle { font-size: 11px; color: #666; font-style: italic; text-transform: uppercase; letter-spacing: 2px; }
        .doc-meta { font-size: 12px; color: #555; margin-top: 8px; }
        .doc-meta b { color: ${primaryColor}; }
        
        /* PARTY INFO */
        .parties { display: flex; gap: 15px; margin-bottom: 15px; }
        .party-box { flex: 1; padding: 10px 12px; border-radius: 6px; font-size: 12px; line-height: 1.6; }
        .party-a { background: #f0f5ff; border: 1px solid #adc6ff; }
        .party-b { background: #fff7e6; border: 1px solid #ffd591; }
        .party-label { font-weight: 800; font-size: 10px; text-transform: uppercase; letter-spacing: 1px; margin-bottom: 6px; padding-bottom: 4px; border-bottom: 1px solid rgba(0,0,0,0.1); }
        .party-a .party-label { color: ${primaryColor}; }
        .party-b .party-label { color: #d46b08; }
        .party-row { margin-bottom: 2px; }
        .party-row b { color: #333; }
        
        /* TABLE */
        .items-table { width: 100%; border-collapse: collapse; margin-bottom: 0; font-size: 12px; }
        .items-table th { 
            background: ${primaryColor}; 
            color: #fff; 
            padding: 8px 6px; 
            font-weight: 700; 
            font-size: 11px; 
            text-transform: uppercase; 
            letter-spacing: 0.5px;
            border: 1px solid ${primaryColor};
        }
        .items-table td { 
            padding: 6px; 
            border: 1px solid #d9d9d9; 
            vertical-align: middle; 
        }
        .items-table tbody tr:nth-child(even) { background: #fafafa; }
        .items-table tbody tr:hover { background: #f0f5ff; }
        
        /* SUMMARY */
        .summary-table { width: 100%; border-collapse: collapse; font-size: 12px; }
        .summary-table td { padding: 5px 8px; border: 1px solid #d9d9d9; }
        .summary-label { text-align: right; color: #555; font-weight: 500; }
        .summary-value { text-align: right; font-weight: 600; width: 140px; }
        .summary-total { background: #f0f5ff !important; }
        .summary-total .summary-label { font-size: 14px; font-weight: 800; color: ${primaryColor}; }
        .summary-total .summary-value { font-size: 15px; font-weight: 800; color: #cf1322; }
        
        /* BOTTOM SECTION */
        .bottom-section { display: block; margin-top: 15px; }
        .terms-box { margin-bottom: 15px; font-size: 11px; line-height: 1.5; }
        .terms-title { font-weight: 700; text-transform: uppercase; font-size: 11px; color: ${primaryColor}; margin-bottom: 6px; border-bottom: 1px solid ${primaryColor}; padding-bottom: 3px; }
        .payment-horizontal { border: 1px solid #d9d9d9; border-radius: 8px; padding: 10px; display: flex; align-items: center; gap: 15px; page-break-inside: avoid; }
        .payment-amounts { display: flex; gap: 10px; }
        .payment-amount-box { flex: 1; padding: 6px; border-radius: 6px; text-align: center; }
        .bank-info { background: #f9f9f9; padding: 6px 10px; border-radius: 6px; border: 1px solid #e8e8e8; font-size: 11px; display: flex; justify-content: space-between; margin-top: 8px; }
        .qr-box { width: 130px; text-align: center; flex-shrink: 0; }
        .qr-box img { width: 130px; height: 130px; }
        .qr-label { font-size: 9px; font-weight: 700; color: ${primaryColor}; margin-top: 2px; }
        
        /* SIGNATURES */
        .signatures { display: flex; justify-content: space-between; margin-top: 25px; text-align: center; page-break-inside: avoid; }
        .sig-col { width: 45%; }
        .sig-role { font-weight: 700; font-size: 13px; text-transform: uppercase; margin-bottom: 4px; }
        .sig-note { font-size: 11px; font-style: italic; color: #888; }
        .sig-space { height: 75px; }
        
        /* FOOTER */
        .page-footer { margin-top: 15px; padding-top: 8px; border-top: 1px solid #e8e8e8; text-align: center; font-size: 9px; color: #bbb; }
        
        /* NOTE BOX */
        .note-box { background: #fffbe6; border: 1px solid #ffe58f; padding: 8px 10px; border-radius: 6px; margin-bottom: 12px; font-size: 11px; }
        .note-box .note-label { font-weight: 700; color: #d48806; margin-bottom: 3px; }
    </style>
</head>
<body>
    <div class="page">
        <!-- HEADER -->
        <div class="header">
            <div class="header-left">
                ${bannerUrl ? `<img src="${escapeHtml(bannerUrl)}" alt="${escapeHtml(sellerName)}" style="width: 100%; max-height: 90px; object-fit: contain; object-position: left center;" onerror="this.src='${escapeHtml(origin)}/company_header.png';" />` : ''}
            </div>
            <div class="header-right">
                <div class="doc-title">${escapeHtml(docTitle)}</div>
                <div class="doc-meta">
                    Số: <b>${escapeHtml(data.order_code)}</b><br/>
                    Ngày ${dayjs(data.order_date).format('DD')} tháng ${dayjs(data.order_date).format('MM')} năm ${dayjs(data.order_date).format('YYYY')}
                </div>
            </div>
        </div>
        
        <!-- PARTY INFO -->
        ${mode === 'retail' ? '' : `
        <div class="parties">
            <div class="party-box party-a">
                <div class="party-label">Bên bán</div>
                <div class="party-row"><b>${escapeHtml(sellerName)}</b></div>
                <div class="party-row">Địa chỉ: ${escapeHtml(sellerAddress)}</div>
                <div class="party-row">Điện thoại: ${escapeHtml(sellerPhone)}</div>
                <div class="party-row">MST: <b>${escapeHtml(sellerTaxCode)}</b></div>
                <div class="party-row">Email: <b>${escapeHtml(sellerEmail)}</b></div>
                <div class="party-row">Sale Agent: <b>${escapeHtml(saleAgentName)}</b> - ${escapeHtml(saleAgentPhone)}</div>
            </div>
            <div class="party-box party-b">
                <div class="party-label">Bên mua</div>
                <div class="party-row"><b>${escapeHtml(vatCompany || customerName)}</b></div>
                <div class="party-row">Địa chỉ: ${escapeHtml(vatAddress || customerAddress || '...')}</div>
                <div class="party-row">Điện thoại: ${escapeHtml(customerPhone || data.receiver_phone || '...')}</div>
                ${vatTax ? `<div class="party-row" style="margin-bottom: 5px;">MST: <b>${escapeHtml(vatTax)}</b></div>` : ''}
                ${data.contact_name ? `<div class="party-row" style="margin-bottom: 5px;"><b>Người liên hệ:</b> ${escapeHtml(data.contact_name)} ${data.contact_phone ? `- ${escapeHtml(data.contact_phone)}` : ''}</div>` : ''}
                <div class="party-row" style="margin-bottom: 5px; white-space: pre-wrap;"><b>Địa chỉ giao hàng:</b><br />${escapeHtml(data.shipping_address || data.customer?.address || '...')}</div>
                ${(data.receiver_name || data.receiver_phone) ? `<div class="party-row"><b>Người nhận:</b> ${escapeHtml(data.receiver_name || customerName)} ${data.receiver_phone ? `- ${escapeHtml(data.receiver_phone)}` : ''}</div>` : ''}
            </div>
        </div>
        `}
        
        <!-- PRODUCT TABLE -->
        <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:#333;">Chi tiết sản phẩm:</div>
        <table class="items-table">
            <thead>
                <tr>
                    <th style="width:30px;">STT</th>
                    <th style="width:95px;">Hình</th>
                    <th style="width:120px;">Tên Sản Phẩm</th>
                    <th>Mô tả Sản Phẩm</th>
                    <th style="width:40px;">ĐVT</th>
                    <th style="width:35px;">SL</th>
                    <th style="width:70px;">Đơn Giá</th>
                    <th style="width:55px;">Thành Tiền</th>
                </tr>
            </thead>
            <tbody>
                ${(data.items || []).map((item: any, idx: number) => {
                  const imgUrl = item.image_url || item.sample_image || item.product?.image_url;
                  const imgSrc = resolvePortalItemImageUrl(imgUrl, origin);
                  const productName = item.product_name_real || item.product?.name || item.sku;
                  const vatContent = item.vat_content || '';
                  const customerDesc = item.product?.customer_description || '';
                  let descLines = '';
                  if (customerDesc) {
                    if (/<\/?[a-z][\s\S]*>/i.test(customerDesc)) {
                      descLines = '<div style="font-size:10px;color:#666;line-height:1.4;">' + sanitizeClientHtml(customerDesc, 'rich') + '</div>';
                    } else {
                      descLines = String(customerDesc).split('\n').map((line: string, lineIdx: number) => {
                        const cleanLine = line.trim();
                        if (!cleanLine) return '';

                        const comboMatch = cleanLine.match(/^•\s*(.*?)\s*\(x([\d\.]+)\)(?:\s*-\s*(.*))?$/);
                        if (comboMatch) {
                          const [, , , trailingDesc] = comboMatch;
                          let res = lineIdx > 0 ? '<div style="margin-top:6px; padding-top:6px; border-top:1px dashed #ddd;"></div>' : '';
                          if (trailingDesc) {
                            res += '<div style="padding-left:12px;margin-top:2px;font-size:10px;color:#666;font-style:italic;">. ' + escapeHtml(trailingDesc) + '</div>';
                          }
                          return res;
                        }

                        return '<div style="padding-left:12px;margin-top:2px;font-size:10px;color:#666;font-style:italic;">. ' + escapeHtml(cleanLine.replace(/^[•-]\s*/, '')) + '</div>';
                      }).join('');
                    }
                  }
                  const customerNoteHTML = item.customer_note ? '<div style="margin-top:6px;font-size:10px;font-style:italic;color:#d46b08;">' + escapeHtml(item.customer_note) + '</div>' : '';
                  const imgCell = '<div style="display:flex;flex-direction:column;align-items:center;">' + (imgSrc ? '<img src="' + escapeHtml(imgSrc) + '" style="width:80px;height:80px;object-fit:cover;border-radius:4px;border:1px solid #ddd;" onerror="this.style.display=\'none\'" />' : '<span style="color:#ccc;font-size:10px;">-</span>') + customerNoteHTML + '</div>';
                  const colorLine = item.variant_color ? '<div style="font-size:10px;color:#888;">Màu: ' + escapeHtml(item.variant_color) + '</div>' : '';

                  let priceRangesHtml = '';
                  if (data.status === 'QUOTATION' && item.price_ranges && Array.isArray(item.price_ranges) && item.price_ranges.length > 0) {
                    const rangeText = item.price_ranges.map((r: any) => escapeHtml(r.quantity) + ' cái: ' + Number(r.unit_price).toLocaleString() + 'đ/cái').join(' | ');
                    priceRangesHtml = '<div style="margin-top:6px;padding:4px 6px;background:#fffbe6;border:1px dashed #ffe58f;border-radius:4px;font-size:10px;color:#d46b08;"><span style="font-weight:600;">Tùy chọn mua nhiều:</span><br/>' + rangeText + '</div>';
                  }

                  return '<tr>'
                    + '<td style="text-align:center;font-weight:600;">' + (idx + 1) + '</td>'
                    + '<td style="text-align:center;padding:4px;">' + imgCell + '</td>'
                    + '<td style="text-align:left;padding:6px 8px;">'
                    + '<div style="font-weight:700;font-size:12px;color:#1a1a1a;margin-bottom:2px;">' + escapeHtml(vatContent || productName) + '</div>'
                    + (vatContent ? '<div style="font-style:italic;font-size:10px;color:#555;">' + escapeHtml(productName) + '</div>' : '')
                    + colorLine
                    + '</td>'
                    + '<td style="text-align:left;padding:6px 8px;font-size:11px;color:#555;line-height:1.5;">' + descLines + priceRangesHtml + '</td>'
                    + '<td style="text-align:center;font-weight:bold;">' + escapeHtml(item.product?.unit || 'Cái') + '</td>'
                    + '<td style="text-align:center;font-weight:700;font-size:13px;">' + Number(item.quantity) + '</td>'
                    + '<td style="text-align:right;padding-right:8px;font-weight:bold;">' + Number(item.unit_price).toLocaleString() + '</td>'
                    + '<td style="text-align:right;padding-right:8px;font-weight:700;">' + Number(item.subtotal).toLocaleString() + '</td>'
                    + '</tr>';
                }).join('')}
                <!-- SUMMARY -->
                ${mode === 'b2b_no_total' ? '' : `
                <tr>
                    <td colspan="4" style="border:none;"></td>
                    <td colspan="3" class="summary-label">Tổng tiền hàng:</td>
                    <td class="summary-value">${subTotal.toLocaleString()}</td>
                </tr>
                ${discountAmount > 0 ? '<tr><td colspan="4" style="border:none;"></td><td colspan="3" class="summary-label">Giảm giá (' + escapeHtml(data.discount_rate || 0) + '%):</td><td class="summary-value" style="color:#52c41a;">-' + discountAmount.toLocaleString() + '</td></tr>' : ''}
                <tr>
                    <td colspan="4" style="border:none;"></td>
                    <td colspan="3" class="summary-label">Thuế GTGT (${escapeHtml(vatRate)}%):</td>
                    <td class="summary-value">${vatAmount.toLocaleString()}</td>
                </tr>
                ${shippingFee > 0 ? '<tr><td colspan="4" style="border:none;"></td><td colspan="3" class="summary-label">Phí vận chuyển:</td><td class="summary-value">' + shippingFee.toLocaleString() + '</td></tr>' : ''}
                <tr class="summary-total">
                    <td colspan="4" style="border:none; background:#fff;"></td>
                    <td colspan="3" class="summary-label">TỔNG CỘNG:</td>
                    <td class="summary-value">${total.toLocaleString()} ₫</td>
                </tr>
                ${paidAmount > 0 ? '<tr><td colspan="4" style="border:none;"></td><td colspan="3" class="summary-label" style="color:#52c41a;">Đã thanh toán:</td><td class="summary-value" style="color:#52c41a;">' + paidAmount.toLocaleString() + ' ₫</td></tr><tr><td colspan="4" style="border:none;"></td><td colspan="3" class="summary-label" style="color:#cf1322;font-weight:700;">Còn lại cần thanh toán:</td><td class="summary-value" style="color:#cf1322;font-weight:800;font-size:14px;">' + remaining.toLocaleString() + ' ₫</td></tr>' : ''}
                `}
            </tbody>
        </table>

        ${data.note ? '<div style="margin-top:12px;display:flex;gap:10px;background:#fff7e6;padding:12px 14px;border-radius:8px;border:1px solid #ffec3d;font-size:12px;"><div><div style="font-weight:700;color:#d48806;margin-bottom:4px;">Ghi chú từ người bán:</div><div style="color:#595959;white-space:pre-line;line-height:1.6;">' + escapeHtml(data.note) + '</div></div></div>' : ''}
        
        <!-- BOTTOM: TERMS + PAYMENT -->
        <div class="bottom-section">
            <div class="terms-box">
                ${hasTerms ? '<div class="terms-title">Điều khoản & Quy định</div><div style="white-space:pre-line;color:#555;">' + escapeHtml(data.terms_content) + '</div>' : ''}
            </div>
            ${(isOrder && mode !== 'b2b_no_total') ? `
            <div class="payment-horizontal">
                <div style="display: flex; flex-direction: column; flex: 1;">
                    <div class="payment-amounts">
                        ${depositAmount > 0 ? `
                        <div class="payment-amount-box" style="background:#f9f0ff; border:1px solid #d3adf7;">
                            <div style="color:#722ed1;font-size:9px;text-transform:uppercase;font-weight:600;">Cần đặt cọc (${escapeHtml(data.deposit_percent || 0)}%)</div>
                            <div style="font-size:13px;font-weight:700;color:#531dab;">${depositAmount.toLocaleString('vi-VN')} ₫</div>
                        </div>` : ''}

                        ${paidAmount > 0 ? `
                        <div class="payment-amount-box" style="background:#f0f5ff; border:1px solid #adc6ff;">
                            <div style="color:#2f54eb;font-size:9px;text-transform:uppercase;font-weight:600;">Đã thanh toán</div>
                            <div style="font-size:13px;font-weight:700;color:#1d39c4;">${paidAmount.toLocaleString('vi-VN')} ₫</div>
                        </div>` : ''}

                        <div class="payment-amount-box" style="background:#f6ffed; border:1px solid #b7eb8f;">
                            <div style="color:#52c41a;font-size:9px;text-transform:uppercase;font-weight:600;">Cần thanh toán</div>
                            <div style="font-size:14px;font-weight:800;color:#389e0d;">${remaining.toLocaleString('vi-VN')} ₫</div>
                        </div>
                    </div>
                    
                    ${buildQuoteBankInfoHtml({ bankName: sellerBankName, bankAccount: sellerBankAccount, bankHolder: sellerBankHolder, transferContent: data.order_code }, primaryColor)}
                </div>
                
                <div class="qr-box">
                    ${qrLink ? `<img src="${escapeHtml(qrLink)}" alt="QR" />
                    <div class="qr-label">ERP4U PAYMENT</div>` : qrNoteHtml}
                </div>
            </div>
            ` : ''}
        </div>
        
        <!-- SIGNATURES -->
        ${mode === 'retail' ? '' : `
        <div class="signatures">
            <div class="sig-col">
                <div class="sig-role">Đại diện khách hàng</div>
                <div class="sig-note">(Ký, ghi rõ họ tên)</div>
                <div class="sig-space"></div>
            </div>
            <div class="sig-col">
                <div class="sig-role">Đại diện ${escapeHtml(sellerName)}</div>
                <div class="sig-note">(Ký, đóng dấu)</div>
                <div class="sig-space" style="position: relative; display: flex; justify-content: center; align-items: center;">
                    ${stampImage ? `<img src="${escapeHtml(stampImage)}" alt="Stamp" style="max-height: 75px; max-width: 140px; object-fit: contain;" />` : ''}
                </div>
            </div>
        </div>
        `}
        
        <div class="page-footer">
            ${footerNote ? `${escapeHtml(footerNote)} &bull; ` : ''}Xác nhận đơn đặt hàng được tạo tự động bởi ERP4U &bull; ${escapeHtml(origin)}/portal/${escapeHtml(data.uuid)}
        </div>
    </div>
    <script>window.onload = function() { window.print(); }</script>
</body>
</html>`;
}

/** Dựng HTML in đơn mua/gia công theo mẫu NCC/NGC trên Portal (mẫu HTML được sanitize, giá trị chèn được escape). */
export function buildPortalPurchasePrintHtml(data: any, mode: 'full' | 'no-price'): string {
  const poTemplate = sanitizeClientHtml(data?.supplier?.po_template || '', 'rich');
  const poCodeEscaped = escapeHtml(data?.po_code || '');
  const supplierNameEscaped = escapeHtml(data?.supplier?.name || '');
  const dateStr = dayjs(data?.created_at).format('DD/MM/YYYY');
  const totalAmountStr = mode === 'full' ? `${Number(data?.total_amount || 0).toLocaleString()} đ` : '';

  let printContent = poTemplate
    .replace(/\{\{poCode\}\}/g, () => poCodeEscaped)
    .replace(/\{\{supplierName\}\}/g, () => supplierNameEscaped)
    .replace(/\{\{date\}\}/g, () => dateStr)
    .replace(/\{\{totalAmount\}\}/g, () => totalAmountStr);

  const itemsRows = (data?.items || [])
    .map((i: any, idx: number) => {
      const productCell = data.type === 'OUTSOURCING'
        ? (i.product?.sku || i.material?.sku || '-')
        : (i.product?.name || i.material?.name || i.description || '-');
      const unitCell = i.material?.unit || i.product?.unit || 'Cái';
      const priceCells = mode === 'full'
        ? `<td style="padding: 5px; text-align: center;">${Number(i.unit_price || 0).toLocaleString()}</td><td style="padding: 5px; text-align: center;">${Number(i.subtotal || 0).toLocaleString()}</td>`
        : '';

      return `<tr><td style="padding: 5px; text-align: center;">${idx + 1}</td><td style="padding: 5px">${escapeHtml(productCell)}</td><td style="padding: 5px">${escapeHtml(i.description || '-')}</td><td style="padding: 5px">${escapeHtml(i.product?.processing_description || '-')}</td><td style="padding: 5px; text-align: center;">${escapeHtml(unitCell)}</td><td style="padding: 5px; text-align: center;">${Number(i.quantity).toLocaleString()}</td>${priceCells}</tr>`;
    })
    .join('');

  const itemsTableHTML = mode === 'full'
    ? `<table style="width: 100%; border-collapse: collapse; margin-top: 10px;" border="1">
                <thead><tr><th style="padding: 5px">STT</th><th style="padding: 5px">Sản phẩm/NPL</th><th style="padding: 5px">Công đoạn</th><th style="padding: 5px">Mô tả SX</th><th style="padding: 5px">ĐVT</th><th style="padding: 5px">Số lượng</th><th style="padding: 5px">Đơn giá</th><th style="padding: 5px">Thành tiền</th></tr></thead>
                <tbody>
                    ${itemsRows}
                </tbody>
            </table>`
    : `<table style="width: 100%; border-collapse: collapse; margin-top: 10px;" border="1">
                <thead><tr><th style="padding: 5px">STT</th><th style="padding: 5px">Sản phẩm/NPL</th><th style="padding: 5px">Công đoạn</th><th style="padding: 5px">Mô tả SX</th><th style="padding: 5px">ĐVT</th><th style="padding: 5px">Số lượng</th></tr></thead>
                <tbody>
                    ${itemsRows}
                </tbody>
            </table>`;

  printContent = printContent.replace(/\{\{itemsTable\}\}/g, () => itemsTableHTML);

  return `
                <html>
                    <head>
                        <title>In Đơn - ${poCodeEscaped}</title>
                        <style>
                            body { font-family: Arial, sans-serif; padding: 20px; color: #000; }
                            table { width: 100%; border-collapse: collapse; }
                            th, td { border: 1px solid #000; padding: 6px; font-size: 13px; }
                            th { background-color: #f2f2f2; text-align: center; }
                            @media print {
                                @page { size: A4 portrait; margin: 10mm 12mm 10mm 12mm; }
                                body { padding: 0 !important; margin: 0 !important; }
                                button { display: none !important; }
                            }
                        </style>
                    </head>
                    <body>
                        ${printContent}
                        <div style="text-align: center; margin-top: 30px;">
                            <button onclick="window.print()" style="padding: 10px 20px; font-size: 16px; cursor: pointer;">IN NGAY</button>
                        </div>
                    </body>
                </html>
            `;
}
