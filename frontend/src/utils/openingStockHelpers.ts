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

export interface OpeningStockMasterItem {
  id: number;
  sku?: string;
  code?: string;
  name?: string;
  unit?: string;
  [key: string]: unknown;
}

export type OpeningStockLookupFn = (
  itemType: 'PRODUCT' | 'MATERIAL',
  query: string,
) => Promise<OpeningStockMasterItem[]>;

export interface ResolvedOpeningStockCsvLine {
  lineNumber: number;
  item_type: 'PRODUCT' | 'MATERIAL';
  item_id: number;
  quantity: number;
  unit_cost: number;
  note: string;
}

export interface ResolvedOpeningStockCsvResult {
  imported: ResolvedOpeningStockCsvLine[];
  errors: string[];
  discoveredProducts: OpeningStockMasterItem[];
  discoveredMaterials: OpeningStockMasterItem[];
}

export const csvTextPrefix = /^'*[=+\-@\t\r]/;

const OPENING_HEADER_TYPE_TOKENS = new Set([
  'item_type',
  'type',
  'loai',
  'loại',
  'loai_hang',
]);

const OPENING_HEADER_OTHER_TOKENS = new Set([
  'code',
  'sku',
  'ma',
  'ma_hang',
  'quantity',
  'sl',
  'so_luong',
  'unit_cost',
  'cost',
  'don_gia',
  'gia_von',
  'note',
  'ghi_chu',
]);

export function parseCsvItemType(raw: string): 'PRODUCT' | 'MATERIAL' | null {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'PRODUCT' || upper === 'SP') return 'PRODUCT';
  if (upper === 'MATERIAL' || upper === 'NPL') return 'MATERIAL';
  return null;
}

/**
 * Shared CSV number parser supporting Vietnamese ("1,5", "15.000", "1.234,56"),
 * English ("1.5", "15,000", "1,234.56"), and space-grouped ("15 000 000") numbers.
 */
export function parseCsvNumber(
  raw: string,
): { ok: true; value: number } | { ok: false; reason: 'empty' | 'invalid' } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'empty' };
  }

  let sign = 1;
  let body = trimmed;
  if (body[0] === '+' || body[0] === '-') {
    if (body[0] === '-') sign = -1;
    body = body.slice(1);
  }
  if (!body || /\s/.test(body[0])) {
    return { ok: false, reason: 'invalid' };
  }

  let normalized: string | null = null;
  if (/^\d+$/.test(body)) {
    normalized = body;
  } else if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(body)) {
    normalized = body.replace(/\./g, '').replace(',', '.');
  } else if (/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(body)) {
    normalized = body.replace(/,/g, '');
  } else if (/^[1-9]\d{0,2}(?:[ \u00A0\u202F]\d{3})+(?:[.,]\d+)?$/.test(body)) {
    normalized = body.replace(/[ \u00A0\u202F]/g, '').replace(',', '.');
  } else if (/^\d+[.,]\d+$/.test(body)) {
    normalized = body.replace(',', '.');
  }

  if (normalized === null) {
    return { ok: false, reason: 'invalid' };
  }

  const parsed = Number(normalized) * sign;
  if (!Number.isFinite(parsed)) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, value: Object.is(parsed, -0) ? 0 : parsed };
}

export function csvRecords(text: string): Array<{ text: string; lineNumber: number }> {
  const records: Array<{ text: string; lineNumber: number }> = [];
  let inQuotes = false;
  let start = 0;
  let lineNumber = 1;
  let recordLine = 1;

  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"') inQuotes = !inQuotes;
    if (text[i] !== '\n') continue;
    if (!inQuotes) {
      records.push({
        text: text.slice(start, i).replace(/\r$/, ''),
        lineNumber: recordLine,
      });
      start = i + 1;
      recordLine = lineNumber + 1;
    }
    lineNumber++;
  }
  records.push({
    text: text.slice(start).replace(/\r$/, ''),
    lineNumber: recordLine,
  });
  return records.filter((record) => record.text.trim() !== '');
}

export function detectCsvDelimiter(firstLine: string): ',' | ';' {
  let inQuotes = false;
  let commas = 0;
  let semicolons = 0;

  for (let i = 0; i < firstLine.length; i++) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (inQuotes && firstLine[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes) {
      if (ch === ',') commas++;
      else if (ch === ';') semicolons++;
    }
  }
  return semicolons > commas ? ';' : ',';
}

export function splitCsvLine(line: string, delimiter: string): string[] {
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

export function isCsvHeaderRow(
  firstCells: string[],
  typeTokens: Set<string>,
  otherTokens: Set<string>,
): boolean {
  if (firstCells.length === 0) return false;
  // Valid item types in column 0 always indicate a data row, never a header.
  if (parseCsvItemType(firstCells[0]) !== null) return false;

  const lower = firstCells.map((c) => c.trim().toLowerCase());
  if (typeTokens.has(lower[0] || '')) return true;

  let headerMatches = 0;
  for (const cell of lower) {
    if (typeTokens.has(cell) || otherTokens.has(cell)) {
      headerMatches++;
    }
  }
  return headerMatches >= 2;
}

export function escapeCsvCell(
  val: unknown,
  options?: { neutralizeFormula?: boolean },
): string {
  const raw = String(val ?? '');
  const text =
    options?.neutralizeFormula && typeof val === 'string' && csvTextPrefix.test(raw)
      ? `'${raw}`
      : raw;
  if (/[",;\n\r]/.test(text) || text !== text.trim()) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function buildOpeningStockCsvTemplate(
  sampleProductCode = 'SP-001',
  sampleMaterialCode = 'NPL-001',
): string {
  const prodCode = String(sampleProductCode || '').trim() || 'SP-001';
  const matCode = String(sampleMaterialCode || '').trim() || 'NPL-001';
  return [
    'item_type,code,quantity,unit_cost,note',
    ['PRODUCT', prodCode, 10, 120000, 'Ton dau ky thanh pham']
      .map((cell) => escapeCsvCell(cell))
      .join(','),
    ['MATERIAL', matCode, 50, 45000, 'Ton dau ky nguyen lieu']
      .map((cell) => escapeCsvCell(cell))
      .join(','),
  ].join('\n');
}

/**
 * Parse opening-stock CSV text.
 * Expected columns (header optional): item_type (PRODUCT|MATERIAL|SP|NPL), code (SKU/NPL), quantity, unit_cost, note
 */
export function parseOpeningStockCsv(csvText: string): ParsedOpeningCsvRow[] {
  const normalizedText = String(csvText || '').replace(/^\uFEFF/, '');
  const rawLines = csvRecords(normalizedText);

  if (rawLines.length === 0) return [];

  const firstLine = rawLines[0].text;
  const delimiter = detectCsvDelimiter(firstLine);
  const firstCells = splitCsvLine(firstLine, delimiter);
  const looksLikeHeader = isCsvHeaderRow(
    firstCells,
    OPENING_HEADER_TYPE_TOKENS,
    OPENING_HEADER_OTHER_TOKENS,
  );

  const startIndex = looksLikeHeader ? 1 : 0;
  assertInventoryCsvRowLimit(rawLines.length - startIndex);

  const maxCols = looksLikeHeader ? firstCells.length : 5;
  const validColCount = maxCols >= 3 && maxCols <= 5;
  const rows: ParsedOpeningCsvRow[] = [];

  for (let i = startIndex; i < rawLines.length; i++) {
    const { text, lineNumber } = rawLines[i];
    const cells = splitCsvLine(text, delimiter);
    const itemType = parseCsvItemType(cells[0] || '');
    const code = (cells[1] || '').trim();
    const note = (cells[4] || '').trim();

    let quantity = 0;
    let unitCost = 0;
    let error: string | undefined;

    // Excel bỏ các ô trống cuối dòng khi lưu CSV, nên chỉ bắt buộc 3 cột đầu.
    if (!validColCount || cells.length < 3 || cells.slice(maxCols).some((cell) => cell !== '')) {
      error =
        cells.length < 3
          ? `Thiếu cột dữ liệu (cần ít nhất 3 cột, nhận được ${cells.length} cột)`
          : `Số cột không khớp (tối đa ${validColCount ? maxCols : 5} cột, nhận được ${cells.length} cột)`;
    } else if (!itemType) {
      error = `Loại hàng không hợp lệ "${cells[0] || ''}" (dùng PRODUCT/SP hoặc MATERIAL/NPL)`;
    } else if (!code) {
      error = 'Thiếu mã SKU / NPL';
    } else {
      const qtyParsed = parseCsvNumber(cells[2] ?? '');
      if (!qtyParsed.ok) {
        error =
          qtyParsed.reason === 'empty'
            ? 'Thiếu số lượng'
            : `Số lượng không hợp lệ "${cells[2] ?? ''}"`;
      } else if (qtyParsed.value < 0) {
        error = 'Số lượng phải là số >= 0';
      } else {
        quantity = qtyParsed.value;
      }

      if (!error && cells.length >= 4 && (cells[3] ?? '').trim() !== '') {
        const costParsed = parseCsvNumber(cells[3] ?? '');
        if (!costParsed.ok) {
          error = `Đơn giá vốn không hợp lệ "${cells[3] ?? ''}"`;
        } else if (costParsed.value < 0) {
          error = 'Đơn giá vốn phải là số >= 0';
        } else {
          unitCost = costParsed.value;
        }
      }
    }

    rows.push({
      lineNumber,
      item_type: itemType,
      code,
      quantity,
      unit_cost: unitCost,
      note,
      error,
    });
  }

  return rows;
}

function getMasterCode(
  itemType: 'PRODUCT' | 'MATERIAL',
  item: OpeningStockMasterItem,
): string {
  const raw = itemType === 'PRODUCT' ? (item.sku ?? item.code ?? '') : (item.code ?? '');
  return String(raw).trim().toUpperCase();
}

/**
 * Resolve parsed opening-stock CSV rows against loaded lists, batch-querying
 * the lookup API for missing codes before reporting them as not found.
 */
export async function resolveOpeningStockCsvItems(params: {
  rows: ParsedOpeningCsvRow[];
  products: OpeningStockMasterItem[];
  materials: OpeningStockMasterItem[];
  lookupByQuery: OpeningStockLookupFn;
  concurrency?: number;
}): Promise<ResolvedOpeningStockCsvResult> {
  const productByCode = new Map<string, OpeningStockMasterItem>();
  for (const p of params.products || []) {
    const code = getMasterCode('PRODUCT', p);
    if (code && !productByCode.has(code)) productByCode.set(code, p);
  }

  const materialByCode = new Map<string, OpeningStockMasterItem>();
  for (const m of params.materials || []) {
    const code = getMasterCode('MATERIAL', m);
    if (code && !materialByCode.has(code)) materialByCode.set(code, m);
  }

  const missingTasks: Array<{ itemType: 'PRODUCT' | 'MATERIAL'; upperCode: string; rawCode: string }> = [];
  const queuedKeys = new Set<string>();

  for (const row of params.rows) {
    if (row.error || !row.item_type) continue;
    const upperCode = row.code.trim().toUpperCase();
    if (!upperCode) continue;
    const map = row.item_type === 'PRODUCT' ? productByCode : materialByCode;
    if (map.has(upperCode)) continue;
    const taskKey = `${row.item_type}:${upperCode}`;
    if (queuedKeys.has(taskKey)) continue;
    queuedKeys.add(taskKey);
    missingTasks.push({ itemType: row.item_type, upperCode, rawCode: row.code.trim() });
  }

  const discoveredProducts: OpeningStockMasterItem[] = [];
  const discoveredMaterials: OpeningStockMasterItem[] = [];
  const failedLookupKeys = new Set<string>();
  const batchSize = Math.max(1, Math.min(20, Math.trunc(params.concurrency ?? 8)));

  for (let i = 0; i < missingTasks.length; i += batchSize) {
    const chunk = missingTasks.slice(i, i + batchSize);
    await Promise.all(
      chunk.map(async ({ itemType, upperCode, rawCode }) => {
        const map = itemType === 'PRODUCT' ? productByCode : materialByCode;
        // A previous response in an earlier batch may already contain this exact code.
        if (map.has(upperCode)) return;

        try {
          const foundList = await params.lookupByQuery(itemType, rawCode);
          if (!Array.isArray(foundList)) return;
          const discovered = itemType === 'PRODUCT' ? discoveredProducts : discoveredMaterials;
          for (const item of foundList) {
            const itemCode = getMasterCode(itemType, item);
            if (itemCode && !map.has(itemCode)) {
              map.set(itemCode, item);
              discovered.push(item);
            }
          }
        } catch {
          failedLookupKeys.add(`${itemType}:${upperCode}`);
        }
      }),
    );
  }

  const errors: string[] = [];
  const imported: ResolvedOpeningStockCsvLine[] = [];

  for (const row of params.rows) {
    if (row.error || !row.item_type) {
      errors.push(`Dòng ${row.lineNumber}: ${row.error || 'Dữ liệu không hợp lệ'}`);
      continue;
    }
    const upperCode = row.code.trim().toUpperCase();
    const map = row.item_type === 'PRODUCT' ? productByCode : materialByCode;
    const master = map.get(upperCode);
    if (!master) {
      const label = row.item_type === 'PRODUCT' ? 'SKU' : 'mã NPL';
      const failed = failedLookupKeys.has(`${row.item_type}:${upperCode}`);
      errors.push(
        failed
          ? `Dòng ${row.lineNumber}: Lỗi tra cứu ${label} "${row.code}"`
          : `Dòng ${row.lineNumber}: Không tìm thấy ${label} "${row.code}"`,
      );
      continue;
    }
    imported.push({
      lineNumber: row.lineNumber,
      item_type: row.item_type,
      item_id: Number(master.id),
      quantity: row.quantity,
      unit_cost: row.unit_cost,
      note: row.note,
    });
  }

  return {
    imported,
    errors,
    discoveredProducts,
    discoveredMaterials,
  };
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
