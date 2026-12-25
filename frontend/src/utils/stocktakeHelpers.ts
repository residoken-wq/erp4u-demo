import { assertInventoryCsvRowLimit } from './inventoryCsvLimits.ts';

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

const csvTextPrefix = /^'*[=+\-@\t\r]/;

function restoreCsvText(value: string): string {
  const unprefixed = value.slice(1);
  return value.startsWith("'") && csvTextPrefix.test(unprefixed)
    ? unprefixed
    : value;
}

function csvRecords(text: string): Array<{ text: string; lineNumber: number }> {
  const records: Array<{ text: string; lineNumber: number }> = [];
  let inQuotes = false;
  let start = 0;
  let lineNumber = 1;
  let recordLine = 1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') inQuotes = !inQuotes;
    if (text[i] !== '\n') continue;
    if (!inQuotes) {
      records.push({ text: text.slice(start, i).replace(/\r$/, ''), lineNumber: recordLine });
      start = i + 1;
      recordLine = lineNumber + 1;
    }
    lineNumber++;
  }
  records.push({ text: text.slice(start), lineNumber: recordLine });
  return records.filter((record) => record.text.trim() !== '');
}

function splitCsvLine(line: string, delimiter: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  let quotedCell = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (i === 0 || line[i - 1] === delimiter) quotedCell = true;
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      cells.push(quotedCell ? current : current.trim());
      current = '';
      quotedCell = false;
    } else {
      current += ch;
    }
  }
  cells.push(quotedCell ? current : current.trim());
  return cells;
}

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
  const delimiter =
    (firstLine.match(/;/g)?.length || 0) > (firstLine.match(/,/g)?.length || 0)
      ? ';'
      : ',';

  const firstCells = splitCsvLine(firstLine, delimiter).map((c) => c.toLowerCase());
  const looksLikeHeader = firstCells.some((c) =>
    [
      'item_type',
      'type',
      'loai',
      'code',
      'sku',
      'ma',
      'counted_quantity',
      'so_dem',
      'book_quantity',
    ].includes(c),
  );

  let countedColIdx = 2;
  let noteColIdx = 3;
  if (looksLikeHeader) {
    const idxCount = firstCells.findIndex((c) =>
      ['counted_quantity', 'counted', 'so_dem', 'thuc_te', 'sl_dem'].includes(c),
    );
    const idxNote = firstCells.findIndex((c) => ['note', 'ghi_chu'].includes(c));
    if (idxCount >= 0) countedColIdx = idxCount;
    else if (firstCells.length >= 6) countedColIdx = 5;
    if (idxNote >= 0) noteColIdx = idxNote;
    else if (firstCells.length >= 7) noteColIdx = 6;
  }

  const startIndex = looksLikeHeader ? 1 : 0;
  const warehouseColIdx = looksLikeHeader ? firstCells.indexOf('warehouse_code') : -1;
  assertInventoryCsvRowLimit(rawLines.length - startIndex);
  const rows: ParsedStocktakeCsvRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const { text, lineNumber } = rawLines[i];
    const cells = splitCsvLine(text, delimiter);
    const rawType = (cells[0] || '').trim().toUpperCase();
    const code = warehouseColIdx >= 0 ? restoreCsvText(cells[1] || '') : (cells[1] || '').trim();
    const effectiveCountIdx =
      !looksLikeHeader && cells.length >= 6 ? 5 : countedColIdx;
    const effectiveNoteIdx =
      !looksLikeHeader && cells.length >= 7 ? 6 : noteColIdx;

    const rawCountCell = (cells[effectiveCountIdx] ?? '').trim();
    const rawNote = cells[effectiveNoteIdx] ?? '';
    const note = warehouseColIdx >= 0 ? restoreCsvText(rawNote) : rawNote.trim();
    const warehouseCode = restoreCsvText(cells[warehouseColIdx] ?? '');

    let itemType: 'PRODUCT' | 'MATERIAL' | null = null;
    if (rawType === 'PRODUCT' || rawType === 'SP') {
      itemType = 'PRODUCT';
    } else if (rawType === 'MATERIAL' || rawType === 'NPL') {
      itemType = 'MATERIAL';
    }

    let countedQty: number | null = null;
    let error: string | undefined;

    if (!itemType) {
      error = `Loại hàng không hợp lệ "${cells[0] || ''}" (dùng PRODUCT/SP hoặc MATERIAL/NPL)`;
    } else if (!code.trim()) {
      error = 'Thiếu mã SKU / NPL';
    } else if (rawCountCell !== '') {
      const parsed = Number(rawCountCell.replace(/,/g, ''));
      if (!Number.isFinite(parsed) || parsed < 0) {
        error = `Số đếm không hợp lệ "${rawCountCell}" (phải >= 0)`;
      } else {
        countedQty = round2(parsed);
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

function escapeCsvCell(val: unknown): string {
  const raw = String(val ?? '');
  const text = typeof val === 'string' && csvTextPrefix.test(raw)
    ? `'${raw}`
    : raw;
  if (/[",\n\r]/.test(text) || text !== text.trim()) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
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
      l.item_type,
      l.item_code || '',
      l.item_name || '',
      l.unit || '',
      l.book_quantity ?? 0,
      l.counted_quantity === null || l.counted_quantity === undefined ? '' : l.counted_quantity,
      l.note || '',
      l.warehouse_code || '',
    ]
      .map(escapeCsvCell)
      .join(','),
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
