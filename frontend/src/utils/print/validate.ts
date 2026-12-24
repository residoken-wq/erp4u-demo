import { PRINT_VARIABLES } from './variables.ts';
import type { PrintDocType } from '../../types/printTemplate';

const types = ['logo','company_info','customer_info','doc_title','doc_meta','items_table','totals','vietqr','notes','signatures','text','image','divider','spacer'];
const columns = ['stt','image','sku','name','unit','qty','unit_price','discount','amount','note'];
const lines = ['subtotal','discount','vat','shipping','total','paid','remaining','total_in_words'];
const range = (v: unknown, min: number, max: number) => typeof v === 'number' && v >= min && v <= max;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function validatePrintTemplateSchema(schema: unknown, docType: PrintDocType = 'QUOTATION') {
  const errors: string[] = [];
  const warnings = new Set<string>();
  const result = () => ({ ok: !errors.length, errors, warnings: [...warnings] });
  const check = (valid: unknown, path: string) => { if (!valid) errors.push(path); };
  if (!object(schema)) {
    errors.push('schema');
    return result();
  }
  check(schema.version === 1, 'version');
  check(typeof schema.paper === 'string' && ['A4','A4_LANDSCAPE','A5','A5_LANDSCAPE','K80','K57'].includes(schema.paper), 'paper');
  const m = schema.margin_mm;
  check(object(m) && ['top','right','bottom','left'].every(k => range(m[k], 0, 30)), 'margin_mm');
  const font = schema.font;
  check(object(font) && typeof font.family === 'string' && ['sans','serif','mono'].includes(font.family) && range(font.size_pt, 7, 16), 'font');
  check(schema.primary_color === undefined || (typeof schema.primary_color === 'string' && /^#[0-9a-fA-F]{6}$/.test(schema.primary_color)), 'primary_color');
  if (!Array.isArray(schema.rows) || schema.rows.length > 40) {
    errors.push('rows');
    return result();
  }
  const keys = new Set(PRINT_VARIABLES[docType].map(v => v.key));
  const text = (value: unknown, path: string) => {
    if (typeof value !== 'string' || value.length > 2000) return check(false, path);
    for (const match of value.matchAll(/{{([^{}]+)}}/g)) {
      if (!keys.has(match[1])) warnings.add('Biến không xác định: ' + match[0]);
    }
  };
  const seen = { row: new Set<string>(), column: new Set<string>(), block: new Set<string>() };
  function id(kind: keyof typeof seen, v: unknown) {
    if (typeof v !== 'string' || !v.trim()) return false;
    check(!seen[kind].has(v), kind + '.duplicate_id');
    seen[kind].add(v);
    return true;
  }
  let count = 0;
  for (const row of schema.rows) {
    if (!id('row', row?.id) || !Array.isArray(row.columns) || !range(row.columns.length, 1, 4)) {
      errors.push('row');
      continue;
    }
    check(row.keep_together === undefined || typeof row.keep_together === 'boolean', 'keep_together');
    let span = 0;
    for (const col of row.columns) {
      if (!id('column', col?.id) || !Number.isInteger(col.span) || !range(col.span, 1, 12) || !Array.isArray(col.blocks)) {
        errors.push('column');
        continue;
      }
      span += col.span;
      count += col.blocks.length;
      if (count > 200) {
        errors.push('blocks');
        return result();
      }
      for (const b of col.blocks) {
        if (!id('block', b?.id) || !types.includes(b.type) || !object(b.props)) {
          errors.push('block');
          continue;
        }
        const p = b.props;
        check(p.align === undefined || ['left','center','right'].includes(p.align), 'align');
        switch (b.type) {
          case 'items_table':
          case 'totals': {
            const items = b.type === 'items_table';
            const list = items ? p.columns : p.lines;
            const allowed = items ? columns : lines;
            check(Array.isArray(list) && list.length && list.every(k => allowed.includes(k)) && new Set(list).size === list.length, b.type);
            check(p.show_header_every_page === undefined || typeof p.show_header_every_page === 'boolean', 'show_header_every_page');
            break;
          }
          case 'text': text(p.content, 'content'); break;
          case 'doc_title': if (p.text !== undefined) text(p.text, 'text'); break;
          case 'signatures':
            if (Array.isArray(p.labels) && range(p.labels.length, 1, 3)) p.labels.forEach((label: unknown) => text(label, 'labels'));
            else errors.push('labels');
            break;
          case 'image':
            check(typeof p.url === 'string' && /^\/uploads\/(?:[\w-]+\/)*[\w-][\w.-]*$/.test(p.url), 'url');
            check(range(p.width_mm, 1, 297), 'width_mm');
            break;
          case 'spacer': check(range(p.height_mm, 0, 297), 'height_mm'); break;
        }
      }
    }
    check(span === 12, 'span');
  }
  return result();
}
