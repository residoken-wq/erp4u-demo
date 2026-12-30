import { cleanComboDescription } from '../productDescription.ts';
import type { PrintDocType, PrintTemplateSchema, PrintBlock, PaperSize } from '../../types/printTemplate';
import { PRINT_VARIABLES } from './variables.ts';
import { escapeHtml } from '../sanitizeHtml.ts';
import { formatVnDate } from '../dateUtils.ts';
import { numberToWords } from '../numberToWords.ts';
import { resolveOrderDisplayTotals } from '../orderMoneyDisplay.ts';
import { getCompanyBankInfo, buildVietQRImageSrc, roundVietQRAmount } from '../companyBankHelper.ts';
import { getVietQRBankCode, VIETQR_UNSUPPORTED_NOTE } from '../vietqr.ts';
import { sanitizePrintImageUrl, resolvePortalItemImageUrl } from '../portalPrintHtml.ts';
import { buildQuoteBankInfoHtml } from '../printBankInfoHtml.ts';
import { pendingTransferMessage } from '../posPayments.ts';
import { posReceiptQr } from '../posReturn.ts';
import { resolvePortalPaymentState } from '../portalQuote.ts';
import { qrSvgDataUrl } from '../qr/qrEncoder.ts';

export const papers: Record<PaperSize, [string, number]> = {
  A4: ['A4 portrait', 210], A4_LANDSCAPE: ['A4 landscape', 297],
  A5: ['A5 portrait', 148], A5_LANDSCAPE: ['A5 landscape', 210],
  K80: ['80mm 297mm', 80], K57: ['57mm 297mm', 57],
};
const headers: Record<string,string> = {
  stt: 'STT', image: 'Ảnh', sku: 'SKU', name: 'Sản phẩm', unit: 'ĐVT', qty: 'SL',
  unit_price: 'Đơn giá', discount: 'Giảm', amount: 'Thành tiền', note: 'Mô tả',
};
const titles = { QUOTATION: 'BẢNG BÁO GIÁ', SALES_INVOICE: 'PHIẾU BÁN HÀNG', POS_RECEIPT: 'HÓA ĐƠN BÁN LẺ POS' };
const esc = (v: unknown) => escapeHtml(String(v ?? ''));
const money = (v: unknown) => (Number(v) || 0).toLocaleString('vi-VN');
const date = (v: unknown) => formatVnDate(v, '');
const image = (src: string, width: number) => src ? `<img alt="" src="${esc(src)}" style="width:${width}mm">` : '';
const list = (v: unknown): string[] => Array.isArray(v) ? v.filter(k => typeof k === 'string') : [];
const mm = (n: unknown, max = 297) => typeof n === 'number' && n >= 0 && n <= max ? n : 0;

function itemsTable(data: any, p: PrintBlock['props'], origin: string, thermal: boolean) {
  const cols = list(p.columns).filter(k => Object.prototype.hasOwnProperty.call(headers, k));
  const rows = (data.items || []).map((i: any, idx: number) => {
    const src = resolvePortalItemImageUrl(i.image_url || i.sample_image || i.product?.image_url, origin);
    const ranges = data.status === 'QUOTATION' && Array.isArray(i.price_ranges)
      ? i.price_ranges.map((r: any) => money(r.quantity) + ' × ' + money(r.unit_price) + ' ₫').join(' | ') : '';
    const description = cleanComboDescription(String(i.product?.customer_description || ''))
      .replace(/<(?:br\s*\/?|\/p|\/li)>/gi, '\n').replace(/<[^>]*>/g, '').trim();
    const note = [description, i.customer_note, ranges].filter(Boolean).map(esc).join('<br>');
    const name = [i.vat_content, i.product_name_real || i.product?.name || i.product_name || i.sku, i.variant_color]
      .filter(Boolean).map(esc).join('<br>');
    const cells: Record<string, string> = {
      stt: String(idx + 1), image: image(src, 18), sku: esc(i.sku || i.product?.sku),
      name: name + (!cols.includes('note') && note ? '<br>' + note : ''), note,
      unit: esc(i.product?.unit || i.unit || 'Cái'), qty: money(i.quantity),
      unit_price: money(i.unit_price ?? i.price), discount: money(i.discount_amount),
      amount: money(i.subtotal ?? i.quantity * (i.unit_price ?? i.price)),
    };
    if (thermal && cols.length > 4) {
      return '<tr><td>' + cols.map(k => '<div>' + headers[k] + ': ' + cells[k] + '</div>').join('') + '</td></tr>';
    }
    return '<tr>' + cols.map(k => `<td class="${k}">${cells[k]}</td>`).join('') + '</tr>';
  });
  return `<table><thead style="display:${p.show_header_every_page === false ? 'table-row-group' : 'table-header-group'}"><tr>
    ${thermal && cols.length > 4 ? '<th>Chi tiết sản phẩm</th>' : cols.map(k => '<th>' + headers[k] + '</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

export const retailHidden = ['company_info', 'customer_info', 'signatures'] as const;
type PrintOptions = {
  hide?: readonly (typeof retailHidden)[number][];
  posCounter?: { timestamp: string };
};

function counterDetails(data: any) {
  const cash = (label: string, amount: unknown) => Number(amount) > 0
    ? `<div class="sum"><span>${label}</span><b>${money(amount)} ₫</b></div>` : '';
  let lookup = '';
  if (data.order_code) {
    try {
      lookup = image(qrSvgDataUrl(posReceiptQr(data.order_code)), 30) + '<div>Quét mã để tra biên nhận</div>';
    } catch {
      lookup = 'Tra biên nhận bằng mã đơn: ' + esc(data.order_code);
    }
  }
  const pending = Number(data.pending_transfer_amount) || 0;
  return `<div class="keep payment">${pending > 0 ? '<strong>' + pendingTransferMessage + '</strong>' + cash('Số tiền chờ xác nhận', pending) : ''}
    ${cash('Tiền khách đưa', Number(data.tendered_amount) - pending)}
    ${cash('Tiền thừa', data.change_amount)}${lookup}</div>`;
}

export function renderPrintHtml(schema: PrintTemplateSchema, data: any, branding: Record<string, any> = {}, options: PrintOptions = {}): string {
  const hidden = new Set<PrintBlock['type']>(options.hide);
  const isOrder = (data.status || data.doc_type) && data.status !== 'QUOTATION' && data.doc_type !== 'QUOTATION';
  if (!isOrder) hidden.add('vietqr');
  const type: PrintDocType = data.doc_type ?? (data.status === 'QUOTATION' ? 'QUOTATION' : 'SALES_INVOICE');
  const counter = type === 'POS_RECEIPT' && isOrder ? options.posCounter : undefined;
  const c = branding.company_info || data.company_info || data.companyConfig || branding;
  const bank = getCompanyBankInfo(c);
  const origin = branding.origin || '';
  const uploaded = (v: unknown) => sanitizePrintImageUrl(v, { apiUrl: branding.apiUrl });
  const banner = uploaded(branding.print_header_banner || data.print_header_banner || c.PRINT_HEADER_BANNER);
  const showsCompany = !hidden.has('company_info')
    && schema.rows.some(row => row.columns.some(col => col.blocks.some(b => b.type === 'company_info')));
  const stamp = uploaded(branding.company_stamp_image || data.company_stamp_image || c.COMPANY_STAMP_IMAGE);
  const footer = [
    branding.print_footer_note || data.print_footer_note || c.PRINT_CUSTOM_NOTE_FOOTER,
    type !== 'POS_RECEIPT' && data.uuid && origin ? 'ERP4U · ' + origin + '/portal/quote/' + data.uuid : '',
  ].filter(Boolean).join(' · ');
  const color = [schema.primary_color, branding.print_primary_color, data.print_primary_color, c.PRINT_PRIMARY_COLOR]
    .find(v => typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)) || '#0050b3';
  const t = resolveOrderDisplayTotals(data);
  const paymentState = resolvePortalPaymentState(data);
  const paid = paymentState.paidAmount;
  const remaining = paymentState.remaining;
  const deposit = paymentState.depositAmount;
  const due = roundVietQRAmount(counter ? remaining : paymentState.qrAmount);
  const qr = isOrder && due > 0 ? buildVietQRImageSrc(getVietQRBankCode(bank.bankName), bank.bankAccount, {
    amount: due, addInfo: data.order_code,
  }) : '';
  const customer = data.customer || {};
  const agent = data.assigned_to || data.sale_agent || data.created_by || {};
  const seller = bank.companyName || '';
  const buyer = customer.name || data.customer_name || data.receiver_name || 'Khách lẻ';
  const phone = data.receiver_phone || customer.phone;
  const address = data.shipping_address || customer.address;
  const tax = customer.tax_code || data.vat_tax_code;
  const sale = agent.full_name || agent.name || data.sale_name;
  const values: Record<string, unknown> = {
    'company.name': seller, 'company.phone': c.COMPANY_PHONE, 'company.address': c.COMPANY_ADDRESS,
    'company.tax_code': bank.taxCode, 'customer.name': buyer, 'customer.phone': phone,
    'customer.address': address, 'customer.tax_code': tax, 'sale.name': sale,
    'order.order_code': data.order_code, 'order.order_date': data.order_date, 'order.note': data.note,
    'order.vat_rate': data.vat_rate, 'order.terms_content': data.terms_content, 'order.deposit_amount': deposit,
    'order.subtotal': t.itemsSubtotal, 'order.discount': t.discountAmount, 'order.vat': t.vatAmount,
    'order.shipping': t.shippingFee, 'order.total_amount': t.totalAmount, 'order.total_in_words': t.totalAmount,
    'order.paid_amount': paid, 'order.remaining': remaining,
  };
  const interpolate = (raw: unknown) => esc(raw).replace(/{{([^{}]+)}}/g, (match, key) => {
    const field = PRINT_VARIABLES[type].find(v => v.key === key);
    if (!field) return match;
    const v = values[key];
    switch (field.format) {
      case 'money_words': return esc(numberToWords(Number(v)));
      case 'money': case 'number': return money(v);
      case 'date': return esc(date(v));
      default: return esc(v);
    }
  });
  const summary: Record<string, [string,string]> = {
    subtotal: ['Tiền hàng', money(t.itemsSubtotal)],
    discount: ['Giảm giá (' + money(data.discount_rate) + '%)', (Number(t.discountAmount) > 0 ? '-' : '') + money(t.discountAmount)],
    vat: ['Thuế GTGT (' + money(data.vat_rate) + '%)', money(t.vatAmount)],
    shipping: ['Phí vận chuyển', money(t.shippingFee)],
    total: ['Tổng cộng', money(t.totalAmount) + ' ₫'],
    paid: ['Đã thanh toán', money(paid)], remaining: ['Còn lại', money(remaining)],
    total_in_words: ['Bằng chữ', esc(numberToWords(t.totalAmount))],
  };
  const line = (label: string, value: unknown) => value ? `<div>${label}: ${esc(value)}</div>` : '';
  const pair = (...parts: unknown[]) => parts.filter(Boolean).join(' · ');
  function content({ type: kind, props: p }: PrintBlock) {
    switch (kind) {
      case 'doc_title': return '<h1>' + interpolate(p.text ?? titles[type]) + '</h1>';
      case 'doc_meta': return `<b>${esc(data.order_code)}</b> · ${esc(counter?.timestamp || date(data.order_date))}`;
      case 'logo':
        if (banner) return `<img class="banner" alt="" src="${esc(banner)}">`;
        return showsCompany ? '' : `<strong>${esc(bank.companyName || '')}</strong>`;
      case 'company_info': return `<article><strong>${esc(seller)}</strong>
        ${line('Địa chỉ', c.COMPANY_ADDRESS)}${line('Điện thoại', c.COMPANY_PHONE)}${line('MST', bank.taxCode)}
        ${line('Email', agent.email || data.sale_email || c.COMPANY_EMAIL)}
        ${line('Nhân viên', pair(sale, agent.phone || data.sale_phone))}</article>`;
      case 'customer_info': return `<article><strong>Khách hàng · ${esc(customer.legal_name || data.vat_company_name || buyer)}</strong>
        ${line('Địa chỉ', customer.legal_address || data.vat_address)}${line('MST', tax)}${line('Điện thoại', phone)}
        ${line('Liên hệ', pair(data.contact_name, data.contact_phone))}${line('Giao hàng', address)}
        ${line('Người nhận', pair(data.receiver_name, data.receiver_phone))}</article>`;
      case 'items_table': return itemsTable(data, p, origin, thermal);
      case 'totals': return list(p.lines).filter(k => Object.prototype.hasOwnProperty.call(summary, k)).map(k => {
        const [label, value] = summary[k];
        return `<div class="sum ${k}"><span>${label}</span><b>${value}</b></div>`;
      }).join('');
      case 'notes': return line('Ghi chú', data.note) + line('Điều khoản & Quy định', data.terms_content);
      case 'vietqr':
        if (counter && Number(data.pending_transfer_amount) > 0) return '';
        if (counter && !bank.hasBankInfo) return esc(bank.reminderMessage);
        if (!bank.bankAccount && !(deposit > 0)) return '';
        return `<div class="payment">
        ${counter && paid > 0 && !remaining ? 'Đã thanh toán đủ' : ''}
        ${deposit > 0 ? line('Đặt cọc (' + money(data.deposit_percent) + '%)', money(deposit) + ' ₫') : ''}
        ${bank.bankAccount ? buildQuoteBankInfoHtml({ bankName: bank.bankName, bankAccount: bank.bankAccount, bankHolder: bank.bankHolder, transferContent: data.order_code }, color) : ''}
        ${due > 0 && bank.bankAccount ? (qr ? image(qr, 34) + line('Quét VietQR', money(due) + ' ₫') : esc(VIETQR_UNSUPPORTED_NOTE)) : ''}</div>`;
      case 'signatures': return '<section>' + list(p.labels).slice(0,3).map((label, i) =>
        `<b>${interpolate(label)}<br><small>(Ký, ghi rõ họ tên)</small><br>${i === 0 ? image(stamp, 32) : ''}</b>`).join('') + '</section>';
      case 'text': return interpolate(p.content);
      case 'image': return typeof p.url === 'string' && /^\/uploads\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(p.url)
        ? image(uploaded(p.url), mm(p.width_mm)) : '';
      case 'divider': return '<hr>';
      case 'spacer': return `<div style="height:${mm(p.height_mm)}mm"></div>`;
      default: return '';
    }
  }
  const [size, width] = papers[schema.paper] || papers.A4;
  const thermal = width <= 80;
  const { top, right, bottom, left } = schema.margin_mm;
  const margins = [top,right,bottom,left].map(v => mm(v,30) + 'mm').join(' ');
  const family = schema.font.family === 'mono' ? 'monospace' : schema.font.family === 'serif' ? 'serif' : 'Arial,sans-serif';
  const body = schema.rows.map(row => {
    if (!row.columns.some(col => col.blocks.some(b => !hidden.has(b.type)))) return '';
    const single = thermal || row.columns.length === 1;
    const cols = row.columns.map(col => {
      const blocks = col.blocks.map(b => {
        if (hidden.has(b.type)) return '';
        const a = b.props.align;
        const align = a === 'right' || a === 'center' || a === 'left' ? a : 'inherit';
        return `<div class="block" style="text-align:${align}">${content(b)}</div>`;
      }).join('');
      return single ? blocks : `<div style="flex:${mm(col.span,12)};min-width:0">${blocks}</div>`;
    });
    return `<div class="${single ? 'single' : 'columns'}${row.keep_together ? ' keep' : ''}">${cols.join('')}</div>`;
  }).join('');
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${esc(data.order_code)}</title><style>
    @page { size: ${size}; margin: ${margins}; }
    *{box-sizing:border-box}body{margin:0;color:#202938;font:${mm(schema.font.size_pt,16)}pt/1.4 ${family};overflow-wrap:anywhere;print-color-adjust:exact}
    @media screen{body{width:${width}mm;padding:${margins};margin:auto;background:white}}
    .columns,section,.sum{display:flex;gap:3mm;justify-content:space-between}
    .block{white-space:pre-line;margin-bottom:1.5mm}.block:empty{display:none}
    article,.payment,table{white-space:normal}article{padding:${thermal ? 0 : 2}mm;background:#f4f7fb}
    strong,h1,.total{color:${color}}h1{font-size:1.45em;margin:0}hr{border:0;border-top:1.5pt solid ${color}}
    img{max-width:100%;object-fit:contain}.banner{width:100%;max-height:24mm;object-position:left}
    table{width:100%;border-collapse:collapse;font-size:${thermal ? '1em' : '.92em'}}
    th,td{border:1px solid #ccd4df;padding:${thermal ? '.5' : '1'}mm}th{background:${color};color:white}
    .qty,.amount,.unit_price,.sum b{text-align:right}.name,.note{white-space:pre-line}
    .keep,tr{break-inside: avoid}.payment img{display:block;margin:2mm auto}.payment{text-align:center}.total{font-size:1.15em;font-weight:bold}
    section{text-align:center;min-height:27mm}section b{flex:1}section img{max-height:23mm}
    footer{border-top:1px solid #ccc;padding-top:2mm;text-align:center;white-space:pre-line;font-size:.9em}
    </style></head><body>${body}${counter ? counterDetails(data) : ''}<footer>${esc(footer)}</footer></body></html>`;
}
