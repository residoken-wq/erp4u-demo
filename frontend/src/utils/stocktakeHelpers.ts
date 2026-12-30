import { assertInventoryCsvRowLimit } from './inventoryCsvLimits.ts';
import {
  csvRecords,
  csvTextPrefix,
  detectCsvDelimiter,
  escapeCsvCell,
  isCsvHeaderRow,
  parseCsvItemType,
  parseCsvNumber,
  splitCsvLine,
} from './openingStockHelpers.ts';

export function buildStocktakeReversePayload(input: {
  reason: string;
  effective_date?: string;
  note?: string | null;
}) {
  const reason = input.reason.trim();
  return reason ? { ...input, reason } : null;
}

export interface ParsedStocktakeCsvRow {
  lineNumber: number;
  item_type: 'PRODUCT' | 'MATERIAL' | null;
  code: string;
  warehouse_code: string;
  counted_quantity: number | null;
  note: string;
  error?: string;
}

function restoreCsvText(value: string): string {
  const unprefixed = value.slice(1);
  return value.startsWith("'") && csvTextPrefix.test(unprefixed)
    ? unprefixed
    : value;
}

const LEADING_ZERO_NUMERIC_CODE_RE = /^0\d+(?:[eE][+-]?\d+|\.\d+)?$/;
const EXCEL_TEXT_CODE_FORMULA_RE = /^="(\d+(?:[eE][+-]?\d+|\.\d+)?)"$/;

function formatStocktakeCsvCodeCell(value: unknown): string {
  const raw = String(value ?? '');
  if (LEADING_ZERO_NUMERIC_CODE_RE.test(raw)) {
    return escapeCsvCell(`="${raw}"`);
  }
  return escapeCsvCell(value, { neutralizeFormula: true });
}

function restoreStocktakeCsvCode(rawCell: string, stripFormulaGuard: boolean): string {
  const base = stripFormulaGuard ? restoreCsvText(rawCell) : rawCell.trim();
  const match = EXCEL_TEXT_CODE_FORMULA_RE.exec(base.trim());
  return match ? match[1] : base;
}

const STOCKTAKE_HEADER_TYPE_TOKENS = new Set([
  'item_type',
  'type',
  'loai',
  'loại',
  'loai_hang',
]);

const STOCKTAKE_HEADER_OTHER_TOKENS = new Set([
  'code',
  'sku',
  'ma',
  'ma_hang',
  'item_name',
  'unit',
  'book_quantity',
  'counted_quantity',
  'counted',
  'so_dem',
  'thuc_te',
  'sl_dem',
  'note',
  'ghi_chu',
  'warehouse_code',
]);

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Parse stocktake CSV text.
 * Supports either 4-col (item_type, code, counted_quantity, note)
 * or an exported sheet with item details and an optional warehouse_code column.
 * Blank counted_quantity => null (not yet counted), "0" => 0 (counted zero).
 */
export function parseStocktakeCsv(csvText: string): ParsedStocktakeCsvRow[] {
  const normalizedText = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = csvRecords(normalizedText);

  if (rawLines.length === 0) return [];

  const firstLine = rawLines[0].text;
  const delimiter = detectCsvDelimiter(firstLine);
  const firstCells = splitCsvLine(firstLine, delimiter);
  const lowerHeaderCells = firstCells.map((c) => c.trim().toLowerCase());
  const looksLikeHeader = isCsvHeaderRow(
    firstCells,
    STOCKTAKE_HEADER_TYPE_TOKENS,
    STOCKTAKE_HEADER_OTHER_TOKENS,
  );

  let countedColIdx = 2;
  let noteColIdx = 3;
  if (looksLikeHeader) {
    const idxCount = lowerHeaderCells.findIndex((c) =>
      ['counted_quantity', 'counted', 'so_dem', 'thuc_te', 'sl_dem'].includes(c),
    );
    const idxNote = lowerHeaderCells.findIndex((c) => ['note', 'ghi_chu'].includes(c));
    if (idxCount >= 0) countedColIdx = idxCount;
    else if (lowerHeaderCells.length >= 6) countedColIdx = 5;
    if (idxNote >= 0) noteColIdx = idxNote;
    else if (lowerHeaderCells.length >= 7) noteColIdx = 6;
  }

  const startIndex = looksLikeHeader ? 1 : 0;
  const warehouseColIdx = looksLikeHeader ? lowerHeaderCells.indexOf('warehouse_code') : -1;
  assertInventoryCsvRowLimit(rawLines.length - startIndex);

  const maxCols = looksLikeHeader ? firstCells.length : 8;
  const validHeaderCols = maxCols >= 3 && countedColIdx < maxCols;
  const rows: ParsedStocktakeCsvRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const { text, lineNumber } = rawLines[i];
    const cells = splitCsvLine(text, delimiter);
    const itemType = parseCsvItemType(cells[0] || '');
    const code = restoreStocktakeCsvCode(cells[1] || '', warehouseColIdx >= 0);
    const effectiveCountIdx =
      !looksLikeHeader && cells.length >= 6 ? 5 : countedColIdx;
    const effectiveNoteIdx =
      !looksLikeHeader && cells.length >= 7 ? 6 : noteColIdx;

    const rawCountCell = (cells[effectiveCountIdx] ?? '').trim();
    const rawNote = cells[effectiveNoteIdx] ?? '';
    const note = warehouseColIdx >= 0 ? restoreCsvText(rawNote) : rawNote.trim();
    const warehouseCode = restoreStocktakeCsvCode(cells[warehouseColIdx] ?? '', true);

    let countedQty: number | null = null;
    let error: string | undefined;

    // Excel bỏ các ô trống cuối dòng khi lưu CSV: được thiếu cột ghi chú, không được thiếu cột số đếm và mã kho.
    if (!validHeaderCols || cells.length < 3 || effectiveCountIdx >= cells.length) {
      error = 'Thiếu cột số đếm thực tế';
    } else if (warehouseColIdx >= cells.length || cells.slice(maxCols).some((cell) => cell !== '')) {
      error = `Số cột không khớp (cần ${maxCols} cột, nhận được ${cells.length} cột)`;
    } else if (!itemType) {
      error = `Loại hàng không hợp lệ "${cells[0] || ''}" (dùng PRODUCT/SP hoặc MATERIAL/NPL)`;
    } else if (!code.trim()) {
      error = 'Thiếu mã SKU / NPL';
    } else if (rawCountCell !== '') {
      const parsed = parseCsvNumber(rawCountCell);
      if (!parsed.ok || parsed.value < 0) {
        error = `Số đếm không hợp lệ "${rawCountCell}" (phải >= 0)`;
      } else {
        countedQty = round2(parsed.value);
      }
    }

    rows.push({
      lineNumber,
      item_type: itemType,
      code,
      warehouse_code: warehouseCode,
      counted_quantity: countedQty,
      note,
      error,
    });
  }

  return rows;
}

export function matchStocktakeCsvRows(
  rows: ParsedStocktakeCsvRow[],
  lines: Array<{ item_type: string; item_code?: string | null; warehouse_code: string }>,
) {
  const byItem = new Map<string, number[]>();
  lines.forEach((line, index) => {
    const key = JSON.stringify([line.item_type, line.item_code?.toUpperCase() || '']);
    const candidates = byItem.get(key) ?? [];
    candidates.push(index);
    byItem.set(key, candidates);
  });

  const matches = new Map<number, ParsedStocktakeCsvRow>();
  const errors: string[] = [];
  for (const row of rows) {
    if (row.error) {
      errors.push(`Dòng ${row.lineNumber}: ${row.error}`);
      continue;
    }
    const key = JSON.stringify([row.item_type, row.code.toUpperCase()]);
    const candidates = (byItem.get(key) ?? []).filter(
      (index) => !row.warehouse_code || lines[index].warehouse_code === row.warehouse_code,
    );
    if (candidates.length === 0) {
      errors.push(`Dòng ${row.lineNumber}: Mã ${row.code} không thuộc phiếu kiểm kê tại kho đã chọn`);
      continue;
    }
    if (candidates.length > 1) {
      errors.push(`Dòng ${row.lineNumber}: Không xác định được dòng cho mã ${row.code}; kiểm tra mã kho`);
      continue;
    }
    const index = candidates[0];
    const original = matches.get(index);
    if (original) {
      errors.push(`Dòng ${row.lineNumber}: Trùng với dòng ${original.lineNumber}`);
      continue;
    }
    matches.set(index, row);
  }
  return { matches, errors };
}

export function getStocktakeViewerBlockReason(summary?: {
  can_post_by_viewer?: boolean;
  post_block_reason?: string | null;
} | null): string {
  if (summary?.can_post_by_viewer !== false) return '';
  return summary.post_block_reason?.trim() || 'Bạn không được chốt phiếu kiểm kê này';
}

export interface StocktakeClientSummary {
  totalLines: number;
  countedLines: number;
  uncountedLines: number;
  surplusLines: number;
  shortageLines: number;
  matchedLines: number;
  totalBookQty: number;
  totalCountedQty: number;
  totalVarianceQty: number;
}

export function computeStocktakeClientSummary(
  lines: Array<{
    book_quantity?: number | null;
    counted_quantity?: number | null;
  }>,
): StocktakeClientSummary {
  const list = Array.isArray(lines) ? lines : [];
  let countedLines = 0;
  let uncountedLines = 0;
  let surplusLines = 0;
  let shortageLines = 0;
  let matchedLines = 0;
  let totalBookQty = 0;
  let totalCountedQty = 0;
  let totalVarianceQty = 0;

  for (const line of list) {
    const book = round2(Number(line?.book_quantity ?? 0));
    totalBookQty += book;
    const rawCount = line?.counted_quantity;
    if (rawCount === null || rawCount === undefined || rawCount === ('' as any)) {
      uncountedLines++;
    } else {
      const counted = round2(Number(rawCount));
      if (Number.isFinite(counted)) {
        countedLines++;
        totalCountedQty += counted;
        const variance = round2(counted - book);
        totalVarianceQty += variance;
        if (variance > 0) surplusLines++;
        else if (variance < 0) shortageLines++;
        else matchedLines++;
      } else {
        uncountedLines++;
      }
    }
  }

  return {
    totalLines: list.length,
    countedLines,
    uncountedLines,
    surplusLines,
    shortageLines,
    matchedLines,
    totalBookQty: round2(totalBookQty),
    totalCountedQty: round2(totalCountedQty),
    totalVarianceQty: round2(totalVarianceQty),
  };
}

export function buildStocktakeCsvSheet(
  lines: Array<{
    item_type: string;
    item_code?: string | null;
    item_name?: string | null;
    unit?: string | null;
    book_quantity?: number | null;
    counted_quantity?: number | null;
    note?: string | null;
    warehouse_code?: string | null;
  }>,
): string {
  const header = 'item_type,code,item_name,unit,book_quantity,counted_quantity,note,warehouse_code';
  const rows = (lines || []).map((l) =>
    [
      escapeCsvCell(l.item_type, { neutralizeFormula: true }),
      formatStocktakeCsvCodeCell(l.item_code || ''),
      escapeCsvCell(l.item_name || '', { neutralizeFormula: true }),
      escapeCsvCell(l.unit || '', { neutralizeFormula: true }),
      escapeCsvCell(l.book_quantity ?? 0, { neutralizeFormula: true }),
      escapeCsvCell(
        l.counted_quantity === null || l.counted_quantity === undefined ? '' : l.counted_quantity,
        { neutralizeFormula: true },
      ),
      escapeCsvCell(l.note || '', { neutralizeFormula: true }),
      formatStocktakeCsvCodeCell(l.warehouse_code || ''),
    ].join(','),
  );
  return [header, ...rows].join('\n');
}

export function buildStocktakeCategoryOptions(params: {
  allowedTypes: string[];
  categories: Array<{ id: number | string; name?: string | null }>;
  products: Array<{ category?: string | null }>;
  materials: Array<{ category?: string | null }>;
}): Array<{ label: string; value: string }> {
  const allowed = Array.isArray(params.allowedTypes) ? params.allowedTypes : ['PRODUCT', 'MATERIAL'];
  const options: Array<{ label: string; value: string }> = [];
  const seenValues = new Set<string>();
  const categoryNamesLower = new Set<string>();

  if (allowed.includes('PRODUCT')) {
    for (const c of params.categories || []) {
      const name = String(c?.name ?? '').trim();
      const idStr = c?.id !== undefined && c?.id !== null ? String(c.id).trim() : '';
      if (!name || !idStr) continue;
      categoryNamesLower.add(name.toLowerCase());
      if (!seenValues.has(idStr)) {
        seenValues.add(idStr);
        options.push({ label: name, value: idStr });
      }
    }
    for (const p of params.products || []) {
      const cat = String(p?.category ?? '').trim();
      if (!cat) continue;
      if (categoryNamesLower.has(cat.toLowerCase())) continue;
      if (!seenValues.has(cat)) {
        seenValues.add(cat);
        options.push({ label: cat, value: cat });
      }
    }
  }

  if (allowed.includes('MATERIAL')) {
    for (const m of params.materials || []) {
      const cat = String(m?.category ?? '').trim();
      if (!cat) continue;
      if (categoryNamesLower.has(cat.toLowerCase()) && allowed.includes('PRODUCT')) continue;
      if (!seenValues.has(cat)) {
        seenValues.add(cat);
        options.push({ label: cat, value: cat });
      }
    }
  }

  return options.sort((a, b) => a.label.localeCompare(b.label, 'vi'));
}

export function formatStocktakeScopeCategory(
  scopeCategory: string | null | undefined,
  categories: Array<{ id: number | string; name?: string | null }>,
): string {
  const raw = String(scopeCategory ?? '').trim();
  if (!raw) return '';
  const found = (categories || []).find((c) => String(c?.id ?? '').trim() === raw);
  return found?.name ? String(found.name).trim() : raw;
}

export function computeStocktakeLineVariance(
  countedQuantity: number | null | undefined,
  bookQuantity: number | null | undefined,
  unitCost?: number | null,
): { diff: number; varianceValue: number } | null {
  if (countedQuantity === null || countedQuantity === undefined) return null;
  const counted = Number(countedQuantity);
  const book = Number(bookQuantity ?? 0);
  if (!Number.isFinite(counted) || !Number.isFinite(book)) return null;
  const rawDiff = round2(counted - book);
  const diff = Object.is(rawDiff, -0) ? 0 : rawDiff;
  const cost = Number(unitCost || 0);
  const rawVal = Math.round(diff * (Number.isFinite(cost) ? cost : 0));
  const varianceValue = Object.is(rawVal, -0) ? 0 : rawVal;
  return { diff, varianceValue };
}
