import { assertInventoryCsvRowLimit } from './inventoryCsvLimits.ts';

export const WAREHOUSE_TYPE_OPTIONS = [
  { value: 'GENERAL', label: 'Kho tổng hợp', color: 'geekblue' },
  { value: 'FINISHED_GOODS', label: 'Kho thành phẩm', color: 'green' },
  { value: 'SEMI_FINISHED', label: 'Kho bán thành phẩm', color: 'orange' },
  { value: 'RAW_MATERIAL', label: 'Kho nguyên phụ liệu', color: 'blue' },
  { value: 'DEFECTIVE', label: 'Kho hàng lỗi', color: 'red' },
  { value: 'LIQUIDATION', label: 'Kho thanh lý', color: 'default' },
  { value: 'SAMPLE', label: 'Kho hàng mẫu', color: 'purple' },
  { value: 'TRANSIT', label: 'Kho trung chuyển', color: 'cyan' },
];

export function getWarehouseTypeMeta(type?: string | null) {
  return (
    WAREHOUSE_TYPE_OPTIONS.find((opt) => opt.value === type) || {
      value: type || 'GENERAL',
      label: type || 'Kho tổng hợp',
      color: 'geekblue',
    }
  );
}

export interface ParsedOpeningCsvRow {
  lineNumber: number;
  item_type: 'PRODUCT' | 'MATERIAL' | null;
  code: string;
  quantity: number;
  unit_cost: number;
  note: string;
  error?: string;
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * Parse opening-stock CSV text.
 * Expected columns (header optional): item_type (PRODUCT|MATERIAL|SP|NPL), code (SKU/NPL), quantity, unit_cost, note
 */
export function parseOpeningStockCsv(csvText: string): ParsedOpeningCsvRow[] {
  const normalizedText = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = normalizedText
    .split(/\r?\n/)
    .map((line, index) => ({ text: line.trim(), lineNumber: index + 1 }))
    .filter(({ text }) => text.length > 0);

  if (rawLines.length === 0) return [];

  const firstLine = rawLines[0].text;
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
      ? ';'
      : ',';

  const firstCells = splitCsvLine(firstLine, delimiter).map((c) => c.toLowerCase());
  const looksLikeHeader =
    firstCells.some((c) =>
      ['item_type', 'type', 'loai', 'code', 'sku', 'ma', 'quantity', 'sl', 'so_luong'].includes(c),
    );

  const startIndex = looksLikeHeader ? 1 : 0;
  assertInventoryCsvRowLimit(rawLines.length - startIndex);
  const rows: ParsedOpeningCsvRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const { text, lineNumber } = rawLines[i];
    const cells = splitCsvLine(text, delimiter);
    const rawType = (cells[0] || '').trim().toUpperCase();
    const code = (cells[1] || '').trim();
    const qtyRaw = Number((cells[2] || '').replace(/,/g, ''));
    const costRaw = cells[3] !== undefined && cells[3] !== '' ? Number(cells[3].replace(/,/g, '')) : 0;
    const note = (cells[4] || '').trim();

    let itemType: 'PRODUCT' | 'MATERIAL' | null = null;
    if (rawType === 'PRODUCT' || rawType === 'SP') {
      itemType = 'PRODUCT';
    } else if (rawType === 'MATERIAL' || rawType === 'NPL') {
      itemType = 'MATERIAL';
    }

    let error: string | undefined;
    if (!itemType) {
      error = `Loại hàng không hợp lệ "${cells[0] || ''}" (dùng PRODUCT/SP hoặc MATERIAL/NPL)`;
    } else if (!code) {
      error = 'Thiếu mã SKU / NPL';
    } else if (!Number.isFinite(qtyRaw) || qtyRaw < 0) {
      error = 'Số lượng phải là số >= 0';
    } else if (!Number.isFinite(costRaw) || costRaw < 0) {
      error = 'Đơn giá vốn phải là số >= 0';
    }

    rows.push({
      lineNumber,
      item_type: itemType,
      code,
      quantity: Number.isFinite(qtyRaw) ? qtyRaw : 0,
      unit_cost: Number.isFinite(costRaw) ? costRaw : 0,
      note,
      error,
    });
  }

  return rows;
}

export interface ClientVoucherLineSummary {
  totalLines: number;
  totalQuantity: number;
  totalValue: number;
}

export function computeClientVoucherTotals(
  items: Array<{ quantity?: number | null; unit_cost?: number | null }>,
): ClientVoucherLineSummary {
  const list = Array.isArray(items) ? items : [];
  let totalQuantity = 0;
  let totalValue = 0;
  for (const item of list) {
    const qty = Number(item?.quantity || 0);
    const cost = Number(item?.unit_cost || 0);
    if (Number.isFinite(qty)) totalQuantity += qty;
    if (Number.isFinite(qty) && Number.isFinite(cost)) totalValue += qty * cost;
  }
  return {
    totalLines: list.length,
    totalQuantity: Math.round((totalQuantity + Number.EPSILON) * 100) / 100,
    totalValue: Math.round((totalValue + Number.EPSILON) * 100) / 100,
  };
}
