import { assertInventoryCsvRowLimit } from './inventoryCsvLimits.ts';

export interface ParsedStocktakeCsvRow {
  lineNumber: number;
  item_type: 'PRODUCT' | 'MATERIAL' | null;
  code: string;
  counted_quantity: number | null;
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

function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

/**
 * Parse stocktake CSV text.
 * Supports either 4-col (item_type, code, counted_quantity, note)
 * or exported 7-col sheet (item_type, code, item_name, unit, book_quantity, counted_quantity, note).
 * Blank counted_quantity => null (not yet counted), "0" => 0 (counted zero).
 */
export function parseStocktakeCsv(csvText: string): ParsedStocktakeCsvRow[] {
  const normalizedText = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = normalizedText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) return [];

  const firstLine = rawLines[0];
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
  assertInventoryCsvRowLimit(rawLines.length - startIndex);
  const rows: ParsedStocktakeCsvRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const cells = splitCsvLine(rawLines[i], delimiter);
    const rawType = (cells[0] || '').trim().toUpperCase();
    const code = (cells[1] || '').trim();
    const effectiveCountIdx =
      !looksLikeHeader && cells.length >= 6 ? 5 : countedColIdx;
    const effectiveNoteIdx =
      !looksLikeHeader && cells.length >= 7 ? 6 : noteColIdx;

    const rawCountCell = (cells[effectiveCountIdx] ?? '').trim();
    const note = (cells[effectiveNoteIdx] ?? '').trim();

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
    } else if (!code) {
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
      lineNumber: i + 1,
      item_type: itemType,
      code,
      counted_quantity: countedQty,
      note,
      error,
    });
  }

  return rows;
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

function escapeCsvCell(value: string | number): string {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(value)
    ? `'${value}`
    : String(value);
  if (/[",\n\r]/.test(text)) {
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
  }>,
): string {
  const header = 'item_type,code,item_name,unit,book_quantity,counted_quantity,note';
  const rows = (lines || []).map((l) =>
    [
      l.item_type,
      l.item_code || '',
      l.item_name || '',
      l.unit || '',
      l.book_quantity ?? 0,
      l.counted_quantity === null || l.counted_quantity === undefined ? '' : l.counted_quantity,
      l.note || '',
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
