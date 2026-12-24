import { readFileSync } from 'fs';
import { resolve } from 'path';
import { SYSTEM_TEMPLATES } from '../common/print-template/system-templates';
import { publicPrintOption } from '../common/print-template/public-option';
import { validatePrintTemplateSchema as validate } from '../common/print-template/validate';
import { PrintTemplatesService } from './print-templates.service';
import { PrintTemplatesController } from './print-templates.controller';

const base = SYSTEM_TEMPLATES[0].schema;
const block = (type: string, props: object) => ({ id: 'b', type, props });
const withBlocks = (...blocks: object[]) => ({
  ...base, rows: [{ id: 'r', columns: [{ id: 'c', span: 12, blocks }] }],
});

it('keeps frontend copies in sync', () => {
  const source = (path: string) => readFileSync(resolve(__dirname, '../..', path), 'utf8').replace(/\r/g, '');
  for (const file of ['schema', 'variables', 'system-templates']) {
    const dest = file === 'schema' ? 'types/printTemplate' : 'utils/print/' + file;
    expect(source('frontend/src/' + dest + '.ts').replace('../../types/printTemplate', './schema'))
      .toBe(source('src/common/print-template/' + file + '.ts'));
  }
});

it('rejects repeated IDs across rows for each layout level', () => {
  const schema = structuredClone(base);
  const [first, second] = schema.rows;
  second.id = first.id;
  second.columns[0].id = first.columns[0].id;
  second.columns[0].blocks[0].id = first.columns[0].blocks[0].id;
  expect(validate(schema).errors).toEqual(['row.duplicate_id', 'column.duplicate_id', 'block.duplicate_id']);
});

it('projects only public fields and props for each block type', () => {
  for (const option of SYSTEM_TEMPLATES) {
    const dirty = structuredClone(option);
    const { schema } = dirty;
    const row = schema.rows[0], col = row.columns[0], logo = col.blocks[0];
    for (const node of [dirty, schema, schema.font, schema.margin_mm, row, col, logo, logo.props]) {
      Object.assign(node, { extra: 'Demo' });
    }
    logo.props.content = 'Demo';
    expect(validate(schema).ok).toBe(true);
    expect(publicPrintOption(dirty)).toEqual(option);
    expect(logo.props.extra).toBe('Demo');
  }
});

it('validates system layouts, bounds, image paths and shortcuts', () => {
  SYSTEM_TEMPLATES.forEach(t => expect(validate(t.schema)).toEqual({ ok: true, warnings: [], errors: [] }));
  for (const bad of [
    null, { ...base, rows: Array(41).fill(base.rows[0]) },
    { ...base, rows: [{ id: 'r', columns: Array(5).fill({ id: 'c', span: 2, blocks: [] }) }] },
    withBlocks(...Array(201).fill(block('divider', {}))),
    { ...base, margin_mm: { ...base.margin_mm, top: 31 } },
    { ...base, font: { family: 'sans', size_pt: 6 } }, { ...base, primary_color: '#fff' },
    withBlocks(block('text', { content: 'a'.repeat(2001) })),
    ...['https://example.com/x', '/uploads/../x', '/uploads/%2e%2e/x', '//example.com/uploads/a'].map(url =>
      withBlocks(block('image', { url, width_mm: 10 }))),
  ]) expect(validate(bad).ok).toBe(false);
  expect(validate(withBlocks(block('text', { content: '{{customer.name}} {{unknown.field}}' }))))
    .toEqual({ ok: true, errors: [], warnings: ['Biến không xác định: {{unknown.field}}'] });
});

it('limits the API to entitled templates and recovers stale defaults', async () => {
  let enabled = false;
  let value = 'custom';
  const templates = { find: jest.fn().mockResolvedValue([{ uuid: value, name: 'Demo', schema: base }]) };
  const config = { findOneBy: async () => ({ value }), upsert: jest.fn() };
  const api = new PrintTemplatesController(new PrintTemplatesService(
    templates as any, config as any, { isEnabled: async () => enabled } as any,
  ));
  expect(await api.list('QUOTATION')).toHaveLength(3);
  expect((await api.getDefault('POS_RECEIPT')).id).toBe('system:k80-receipt');
  expect((await api.getDefault('SALES_INVOICE')).id).toBe('system:a4-standard');
  await expect(api.setDefault('QUOTATION', value)).rejects.toThrow();
  expect(templates.find).not.toHaveBeenCalled();
  await api.setDefault('QUOTATION', 'system:a5-compact');
  expect(config.upsert).toHaveBeenCalledWith({ key: 'PRINT_DEFAULT_TEMPLATE_QUOTATION', value: 'system:a5-compact' }, ['key']);
  enabled = true;
  expect(await api.list('QUOTATION')).toHaveLength(4);
  expect((await api.getDefault('QUOTATION')).id).toBe(value);
  await api.setDefault('QUOTATION', value);
  value = 'deleted';
  expect((await api.getDefault('QUOTATION')).id).toBe('system:a4-standard');
  await expect(api.list('BAD' as any)).rejects.toThrow();
});
