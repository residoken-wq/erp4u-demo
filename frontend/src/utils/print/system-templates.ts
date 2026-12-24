import type { PrintBlock, PrintRow, PrintDocType, PrintTemplateSchema } from '../../types/printTemplate';

export interface PrintOption {
  id: string;
  name: string;
  paper: PrintTemplateSchema['paper'];
  schema: PrintTemplateSchema;
}

export function fallbackId(type: PrintDocType) {
  return type === 'POS_RECEIPT' ? 'system:k80-receipt' : 'system:a4-standard';
}

function build(id: string, name: string, paper: PrintOption['paper']): PrintOption {
  const thermal = paper === 'K80';
  const full = paper === 'A4';
  const margin = full ? 10 : thermal ? 2 : 6;
  let seq = 0;
  const uid = () => String(++seq);
  const block = (type: PrintBlock['type'], props: PrintBlock['props'] = {}): PrintBlock => ({ id: uid(), type, props });
  const row = (...groups: PrintBlock[][]): PrintRow => ({
    id: uid(), columns: groups.map(blocks => ({ id: uid(), span: 12 / groups.length, blocks })),
  });
  const title = [block('doc_title'), block('doc_meta')];
  const columns = full ? ['stt','image','name','note','unit','qty','unit_price','amount']
    : thermal ? ['name','qty','unit_price','amount'] : ['stt','name','unit','qty','unit_price','amount'];
  const lines = ['subtotal','discount','vat','shipping','total','paid','remaining'];
  if (full) lines.push('total_in_words');
  const rows = [
    ...(thermal ? [row([block('logo'), block('company_info'), ...title, block('customer_info')])]
      : [row([block('logo')], title), row([block('company_info')], [block('customer_info')])]),
    row([block('divider')]),
    row([block('items_table', { columns, show_header_every_page: true })]),
    { ...row([block('totals', { lines })]), keep_together: true },
    row([block('notes')]),
    { ...row([block('vietqr')]), keep_together: true },
    ...(thermal ? [row([block('text', { content: 'Cảm ơn Quý khách!', align: 'center' })])]
      : [{ ...row([block('signatures', { labels: ['Đại diện bên bán', 'Đại diện bên mua'] })]), keep_together: true }]),
  ];
  return { id, name, paper, schema: {
    version: 1, paper, rows,
    margin_mm: { top: margin, right: margin, bottom: margin, left: margin },
    font: { family: thermal ? 'mono' : 'sans', size_pt: full ? 10 : thermal ? 8 : 9 },
  } };
}

export const SYSTEM_TEMPLATES = [
  build('system:a4-standard', 'Công ty B2B · A4', 'A4'),
  build('system:a5-compact', 'Khách lẻ · A5', 'A5'),
  build('system:k80-receipt', 'Bill nhiệt · K80', 'K80'),
];
