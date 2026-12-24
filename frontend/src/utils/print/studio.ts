import type { BlockType, PrintBlock, PrintDocType, PrintTemplateSchema } from '../../types/printTemplate';
import { validatePrintTemplateSchema } from './validate.ts';

export type Draft = { name: string; schema: PrintTemplateSchema };
export const start = (present: Draft) => ({ past: [] as Draft[], present, future: [] as Draft[] });
export type Action =
  | { type: 'undo' | 'redo' | 'row' }
  | { type: 'design'; patch: Partial<Omit<PrintTemplateSchema, 'rows'>> }
  | { type: 'name'; value: string }
  | { type: 'split'; row: number; count: number }
  | { type: 'keep' | 'removeRow'; row: number }
  | { type: 'sort'; row: number; to: number }
  | { type: 'drop'; column: string; before?: string; block: PrintBlock }
  | { type: 'remove'; id: string }
  | { type: 'props'; id: string; patch: PrintBlock['props'] };

export const uid = () => crypto.randomUUID();
export function cloneSchema(source: PrintTemplateSchema) {
  const schema = structuredClone(source);
  for (const row of schema.rows) {
    row.id = uid();
    for (const col of row.columns) {
      col.id = uid();
      for (const block of col.blocks) block.id = uid();
    }
  }
  return schema;
}

export function createBlock(type: BlockType): PrintBlock {
  const defaults: Partial<Record<BlockType, PrintBlock['props']>> = {
    items_table: { columns: ['stt','name','qty','unit_price','amount'], show_header_every_page: true },
    totals: { lines: ['subtotal','vat','total'] }, signatures: { labels: ['Người bán', 'Người mua'] },
    text: { content: '' }, image: { width_mm: 30 }, spacer: { height_mm: 5 },
  };
  return { id: uid(), type, props: defaults[type] ?? {} };
}

export function reducer(state: ReturnType<typeof start>, a: Action) {
  const { past, present, future } = state;
  if (a.type === 'undo') return past.length ? {
    past: past.slice(0,-1), present: past[past.length-1], future: [present, ...future],
  } : state;
  if (a.type === 'redo') return future.length ? {
    past: [...past, present], present: future[0], future: future.slice(1),
  } : state;
  const next = structuredClone(present);
  const rows = next.schema.rows;
  const columns = rows.flatMap(r => r.columns);
  const blocks = columns.flatMap(c => c.blocks);
  const ambiguous = (items: { id: string }[]) => new Set(items.map(i => i.id)).size !== items.length;
  if (ambiguous(rows) || ambiguous(columns) || ambiguous(blocks)) return state;
  if ('row' in a && !rows[a.row]) return state;
  const empty = () => ({ id: uid(), span: 12, blocks: [] as PrintBlock[] });
  switch (a.type) {
    case 'name': next.name = a.value; break;
    case 'design': Object.assign(next.schema, a.patch); break;
    case 'row': rows.push({ id: uid(), columns: [empty()] }); break;
    case 'removeRow': rows.splice(a.row, 1); break;
    case 'keep': rows[a.row].keep_together = !rows[a.row].keep_together; break;
    case 'sort':
      if (a.to < 0 || a.to >= rows.length || a.row === a.to) return state;
      rows.splice(a.to, 0, ...rows.splice(a.row, 1));
      break;
    case 'split': {
      if (![1,2,3,4].includes(a.count)) return state;
      const cols = rows[a.row].columns;
      while (cols.length < a.count) cols.push(empty());
      const removed = cols.splice(a.count);
      cols[a.count-1].blocks.push(...removed.flatMap(c => c.blocks));
      cols.forEach(c => c.span = 12 / a.count);
      break;
    }
    case 'props': {
      const block = blocks.find(b => b.id === a.id);
      if (!block) return state;
      Object.assign(block.props, a.patch);
      break;
    }
    case 'remove':
    case 'drop': {
      const id = a.type === 'remove' ? a.id : a.block.id;
      const source = blocks.find(b => b.id === id);
      if (a.type === 'remove' && !source) return state;
      if (a.type === 'drop' && a.before === id) return state;
      columns.forEach(c => c.blocks = c.blocks.filter(b => b.id !== id));
      if (a.type === 'drop') {
        const target = columns.find(c => c.id === a.column);
        if (!target) return state;
        const index = target.blocks.findIndex(b => b.id === a.before);
        if (a.before !== undefined && index < 0) return state;
        target.blocks.splice(index < 0 ? target.blocks.length : index, 0, source ?? a.block);
      }
      break;
    }
  }
  return { past: [...past.slice(-49), present], present: next, future: [] as Draft[] };
}

export function insertVariable(value: string, caret: number, key: string) {
  const prefix = value.slice(0, caret).replace(/(?:\{\{|\/)$/, '') + '{{' + key + '}}';
  return { value: prefix + value.slice(caret), caret: prefix.length };
}

const messages: Record<string,string> = {
  'row.duplicate_id': 'ID hàng bị trùng', 'column.duplicate_id': 'ID cột bị trùng',
  'block.duplicate_id': 'ID khối bị trùng',
  margin_mm: 'Lề phải từ 0 đến 30 mm', font: 'Chọn phông và cỡ chữ từ 7 đến 16 pt',
  rows: 'Tối đa 40 hàng', blocks: 'Tối đa 200 khối', url: 'Chọn ảnh tải lên của doanh nghiệp',
  width_mm: 'Chiều rộng ảnh từ 1 đến 297 mm', height_mm: 'Khoảng trống từ 0 đến 297 mm',
  items_table: 'Chọn ít nhất một cột bảng hàng', totals: 'Chọn ít nhất một dòng tổng',
  labels: 'Cần 1–3 nhãn chữ ký, mỗi nhãn tối đa 2.000 ký tự', content: 'Văn bản tối đa 2.000 ký tự',
  text: 'Tiêu đề tối đa 2.000 ký tự', primary_color: 'Màu chính cần có dạng #RRGGBB',
};
export function validateDraft({name, schema}: Draft, doc: PrintDocType) {
  const result = validatePrintTemplateSchema(schema, doc);
  const errors = result.errors.map(k => messages[k] ?? 'Bố cục mẫu không hợp lệ (' + k + ')');
  if (!name.trim()) errors.unshift('Nhập tên mẫu');
  const markup = /<\/?[a-z][^>]*>/i;
  if (markup.test(name) || schema.rows.some(r => r.columns.some(c => c.blocks.some(b =>
    [b.props.content, b.props.text, b.props.labels].flat().some(v => typeof v === 'string' && markup.test(v))
  )))) errors.push('Chỉ nhập văn bản thuần, không dùng thẻ HTML');
  return { errors: [...new Set(errors)], warnings: result.warnings };
}
