import type { BlockType, PrintBlock } from './schema';
import type { PrintOption } from './system-templates';

const fields: Partial<Record<BlockType, string[]>> = {
  items_table: ['columns', 'show_header_every_page'],
  totals: ['lines'],
  text: ['content'],
  doc_title: ['text'],
  signatures: ['labels'],
  image: ['url', 'width_mm'],
  spacer: ['height_mm'],
};

// Defaults are validated by PrintTemplatesService before this projection.
function publicBlock({ id, type, props }: PrintBlock): PrintBlock {
  const keys = ['align', ...(fields[type] ?? [])];
  return { id, type, props: Object.fromEntries(keys.filter(k => props[k] !== undefined).map(k => [k, props[k]])) };
}

export function publicPrintOption({ id, name, paper, schema }: PrintOption): PrintOption {
  const { version, primary_color, rows, font, margin_mm } = schema;
  const { top, right, bottom, left } = margin_mm;
  return { id, name, paper, schema: {
    version, paper: schema.paper, primary_color,
    font: { family: font.family, size_pt: font.size_pt },
    margin_mm: { top, right, bottom, left },
    rows: rows.map(({ id, keep_together, columns }) => ({
      id, keep_together,
      columns: columns.map(({ id, span, blocks }) => ({ id, span, blocks: blocks.map(publicBlock) })),
    })),
  } };
}
