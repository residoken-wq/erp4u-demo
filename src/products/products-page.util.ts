import { BadRequestException } from '@nestjs/common';

export type ProductPageKind = 'ALL' | 'STANDARD' | 'COMBO';
export type ProductPageMode = 'ALL' | 'MAIN' | 'SEMI' | 'FLAGGED' | 'ROOT';

export interface ProductFilterParams {
  q: string;
  activeOnly: boolean;
  categoryId?: number;
  kind: ProductPageKind;
  rootsOnly: boolean;
  mode: ProductPageMode;
  duplicates: boolean;
  threshold: number;
  sameCategoryOnly: boolean;
}

export interface ProductPageParams extends ProductFilterParams {
  page: number;
  pageSize: number;
  sortField: 'name' | 'sku' | 'id' | 'base_price' | 'quantity_in_stock' | 'cost_price' | 'booking' | 'approved_booking';
  sortDir: 'ASC' | 'DESC';
  hasExplicitSort: boolean;
  /** Hợp của category_id và category_ids (đã khử trùng); undefined nếu không lọc nhiều danh mục. */
  categoryIds?: number[];
  /** YYYY-MM; chỉ có nghĩa khi người gọi được xem booking. */
  month?: string;
}

export interface ProductPageRawQuery {
  page?: string;
  page_size?: string;
  q?: string;
  sort?: string;
  include_inactive?: string;
  category_id?: string;
  category_ids?: string;
  kind?: string;
  month?: string;
  roots_only?: string;
  mode?: string;
  duplicates?: string;
  threshold?: string;
  same_category_only?: string;
  lite?: string;
  compact?: string;
  limit?: string;
}

export interface ProductChildQueryParams {
  id: number;
  activeOnly: boolean;
  page?: number;
  pageSize?: number;
  q: string;
  sortField?: 'name' | 'sku' | 'id';
  sortDir?: 'ASC' | 'DESC';
}

export interface ProductSimilarRawQuery {
  name?: string;
  exclude_id?: string;
  threshold?: string;
  same_category_only?: string;
  category_id?: string;
  limit?: string;
  page?: string;
}

export interface ProductSimilarQueryParams {
  name: string;
  excludeId?: number;
  threshold: number;
  sameCategoryOnly: boolean;
  categoryId?: number;
  limit: number;
  /** Trang 1-based; offset = (page - 1) * limit. */
  page: number;
  activeOnly: boolean;
}

const SORT_FIELDS = new Set(['name', 'sku', 'id']);
/** Sort tính toán: cần gói Sản xuất + PRODUCTION:view (kiểm ở controller). */
export const BOOKING_SORT_FIELDS = new Set(['booking', 'approved_booking']);
/** Sort cột số chỉ cho ?page=/in (cây và nhóm trùng sắp xếp trong JS theo name|sku|id). */
const PAGE_COLUMN_SORT_FIELDS = new Set(['base_price', 'quantity_in_stock', 'cost_price']);
const PAGE_MODES = new Set<ProductPageMode>(['ALL', 'MAIN', 'SEMI', 'FLAGGED', 'ROOT']);

function strictInt(raw: string, label: string): number {
  const s = String(raw).trim();
  if (!/^\d+$/.test(s)) throw new BadRequestException(`${label} phải là số nguyên dương.`);
  const value = Number(s);
  if (value < 1 || value > 2147483647) {
    throw new BadRequestException(`${label} phải từ 1 đến 2147483647.`);
  }
  return value;
}

/** Escape %, _ và ký tự thoát cho LIKE (dùng cùng ESCAPE '\'). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function parseBooleanFlag(raw: string | undefined, label: string): boolean {
  if (raw === undefined || raw === '') return false;
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  throw new BadRequestException(`${label} chỉ nhận 0|1|true|false.`);
}

export function parseThresholdParam(raw: string | undefined): number {
  if (raw === undefined || raw === '') return 0.5;
  const s = String(raw).trim();
  if (s === '') return 0.5;
  const num = Number(s);
  if (!Number.isFinite(num)) {
    throw new BadRequestException('threshold phải là số từ 30 đến 100 (hoặc 0.3 đến 1.0).');
  }
  if (num >= 0.3 && num <= 1) {
    return num;
  }
  if (num >= 30 && num <= 100) {
    return num / 100;
  }
  throw new BadRequestException('threshold phải từ 30 đến 100 (hoặc 0.3 đến 1.0).');
}

function parseModeParam(rawMode: string | undefined, rootsOnlyFlag: boolean): ProductPageMode {
  if (rawMode !== undefined && rawMode !== '') {
    const mode = String(rawMode).trim().toUpperCase() as ProductPageMode;
    if (!PAGE_MODES.has(mode)) {
      throw new BadRequestException('mode chỉ nhận ALL|MAIN|SEMI|FLAGGED|ROOT.');
    }
    if (rootsOnlyFlag && mode !== 'ROOT') {
      throw new BadRequestException("Không dùng 'roots_only=1' cùng với 'mode' khác 'ROOT'.");
    }
    return mode;
  }
  return rootsOnlyFlag ? 'ROOT' : 'ALL';
}

function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
): { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC'; hasExplicitSort: boolean };
function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
  pageSort: true,
  canViewCost?: boolean,
): { sortField: ProductPageParams['sortField']; sortDir: 'ASC' | 'DESC'; hasExplicitSort: boolean };
function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
  pageSort = false,
  canViewCost = false,
): { sortField: ProductPageParams['sortField']; sortDir: 'ASC' | 'DESC'; hasExplicitSort: boolean } {
  if (rawSort === undefined || rawSort === '') {
    return { ...defaultSort, hasExplicitSort: false };
  }
  const [field, dir = 'asc', ...rest] = String(rawSort).split(':');
  const d = dir.toLowerCase();
  const fieldOk = SORT_FIELDS.has(field)
    || (pageSort && (BOOKING_SORT_FIELDS.has(field) || PAGE_COLUMN_SORT_FIELDS.has(field)));
  if (rest.length || !fieldOk || (d !== 'asc' && d !== 'desc')) {
    throw new BadRequestException(pageSort
      ? 'sort chỉ nhận name|sku|id|base_price|quantity_in_stock|cost_price|booking|approved_booking với asc|desc, ví dụ sort=name:asc.'
      : 'sort chỉ nhận name|sku|id với asc|desc, ví dụ sort=name:asc.');
  }
  if (field === 'cost_price' && !canViewCost) {
    throw new BadRequestException('Không có quyền sắp xếp theo giá vốn.');
  }
  return {
    sortField: field as ProductPageParams['sortField'],
    sortDir: d === 'asc' ? 'ASC' : 'DESC',
    hasExplicitSort: true,
  };
}

function parsePagingWindow(raw: Pick<ProductPageRawQuery, 'page' | 'page_size' | 'lite' | 'compact' | 'limit'>): {
  page: number;
  pageSize: number;
} {
  for (const key of ['lite', 'compact', 'limit'] as const) {
    if (raw[key] !== undefined) {
      throw new BadRequestException(`Không dùng '${key}' cùng với 'page'.`);
    }
  }
  const page = strictInt(raw.page as string, 'page');
  let pageSize = 20;
  if (raw.page_size !== undefined) {
    pageSize = strictInt(raw.page_size, 'page_size');
    if (pageSize > 100) throw new BadRequestException('page_size phải từ 1 đến 100.');
  }
  if (!Number.isSafeInteger((page - 1) * pageSize)) {
    throw new BadRequestException('Vị trí bắt đầu trang vượt giới hạn an toàn.');
  }
  return { page, pageSize };
}

function parseProductFilters(raw: ProductPageRawQuery, includeInactive: boolean): ProductFilterParams {
  const rootsOnlyFlag = parseBooleanFlag(raw.roots_only, 'roots_only');
  const mode = parseModeParam(raw.mode, rootsOnlyFlag);
  const rootsOnly = mode === 'ROOT';

  let kind: ProductPageKind = 'ALL';
  if (raw.kind !== undefined && raw.kind !== '') {
    const k = String(raw.kind).trim().toUpperCase();
    if (k !== 'ALL' && k !== 'STANDARD' && k !== 'COMBO') {
      throw new BadRequestException('kind chỉ nhận ALL|STANDARD|COMBO.');
    }
    kind = k;
  }

  let categoryId: number | undefined;
  if (raw.category_id !== undefined && raw.category_id !== '') {
    categoryId = strictInt(raw.category_id, 'category_id');
  }

  const duplicates = parseBooleanFlag(raw.duplicates, 'duplicates');
  const threshold = parseThresholdParam(raw.threshold);
  const sameCategoryOnly = parseBooleanFlag(raw.same_category_only, 'same_category_only');

  return {
    q: raw.q === undefined ? '' : String(raw.q),
    activeOnly: !includeInactive,
    categoryId,
    kind,
    rootsOnly,
    mode,
    duplicates,
    threshold,
    sameCategoryOnly,
  };
}

export function parseProductPageQuery(raw: ProductPageRawQuery, includeInactive: boolean, canViewCost = false): ProductPageParams {
  const { page, pageSize } = parsePagingWindow(raw);
  const filters = parseProductFilters(raw, includeInactive);
  const defaultSort = filters.rootsOnly
    ? { sortField: 'sku' as const, sortDir: 'ASC' as const }
    : { sortField: 'id' as const, sortDir: 'DESC' as const };
  const { sortField, sortDir, hasExplicitSort } = parseSortParam(raw.sort, defaultSort, true, canViewCost);
  let categoryIds: number[] | undefined;
  if (raw.category_ids !== undefined && raw.category_ids !== '') {
    const parts = String(raw.category_ids).split(',');
    if (parts.length > 50) throw new BadRequestException('category_ids tối đa 50 giá trị.');
    categoryIds = parts.map((x) => strictInt(x, 'category_ids'));
    if (filters.categoryId !== undefined) categoryIds.push(filters.categoryId);
    categoryIds = [...new Set(categoryIds)];
    if (categoryIds.length > 50) throw new BadRequestException('category_ids tối đa 50 giá trị.');
  }
  let month: string | undefined;
  if (raw.month !== undefined && raw.month !== '') {
    const m = String(raw.month);
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new BadRequestException('month phải có dạng YYYY-MM.');
    month = m;
  }

  return {
    ...filters,
    page,
    pageSize,
    sortField,
    sortDir,
    hasExplicitSort,
    month,
    categoryIds,
  };
}

export function parseProductSummaryQuery(raw: ProductPageRawQuery, includeInactive: boolean): ProductFilterParams {
  return parseProductFilters(raw, includeInactive);
}

export function parseProductSimilarQuery(raw: ProductSimilarRawQuery, includeInactive: boolean): ProductSimilarQueryParams {
  const excludeId =
    raw.exclude_id !== undefined && raw.exclude_id !== ''
      ? strictInt(raw.exclude_id, 'exclude_id')
      : undefined;
  const categoryId =
    raw.category_id !== undefined && raw.category_id !== ''
      ? strictInt(raw.category_id, 'category_id')
      : undefined;
  let limit = 20;
  if (raw.limit !== undefined && raw.limit !== '') {
    limit = strictInt(raw.limit, 'limit');
    if (limit > 20) {
      throw new BadRequestException('limit tối đa là 20.');
    }
  }
  const page = raw.page !== undefined && raw.page !== '' ? strictInt(raw.page, 'page') : 1;
  if (page > 500) {
    throw new BadRequestException('page tối đa là 500.');
  }

  return {
    name: raw.name === undefined ? '' : String(raw.name),
    excludeId,
    threshold: parseThresholdParam(raw.threshold),
    sameCategoryOnly: parseBooleanFlag(raw.same_category_only, 'same_category_only'),
    categoryId,
    limit,
    page,
    activeOnly: !includeInactive,
  };
}

export function parseProductChildQuery(
  rawId: string | number,
  raw: Pick<ProductPageRawQuery, 'page' | 'page_size' | 'q' | 'sort' | 'lite' | 'compact' | 'limit'>,
  includeInactive: boolean,
): ProductChildQueryParams {
  const id = strictInt(String(rawId), 'id');
  const paging = raw.page !== undefined ? parsePagingWindow(raw) : undefined;
  const sort = raw.sort !== undefined && raw.sort !== ''
    ? parseSortParam(raw.sort, { sortField: 'id', sortDir: 'DESC' })
    : undefined;

  return {
    id,
    activeOnly: !includeInactive,
    page: paging?.page,
    pageSize: paging?.pageSize,
    q: raw.q === undefined ? '' : String(raw.q),
    sortField: sort?.sortField,
    sortDir: sort?.sortDir,
  };
}

export type ProductPrintPriceMode = 'full' | 'hide_prices';

export interface ProductPrintParams extends Omit<ProductPageParams, 'page' | 'pageSize'> {
  priceMode: ProductPrintPriceMode;
}

/** Tham số /products/export?format=print: cùng bộ lọc/sort như ?page=, không nhận page/page_size. */
export function parseProductPrintQuery(
  raw: ProductPageRawQuery & { format?: string; price_mode?: string },
  includeInactive: boolean,
  canViewCost = false,
): ProductPrintParams {
  if (raw.format !== 'print') throw new BadRequestException("format chỉ nhận 'print'.");
  for (const key of ['page', 'page_size', 'lite', 'compact', 'limit'] as const) {
    if (raw[key] !== undefined) throw new BadRequestException(`Không dùng '${key}' với export.`);
  }
  const mode = raw.price_mode;
  if (mode !== 'full' && mode !== 'hide_prices') {
    throw new BadRequestException("price_mode chỉ nhận 'full' (đủ cột) hoặc 'hide_prices' (ẩn giá vốn/giá bán).");
  }
  const { page: _p, pageSize: _s, ...rest } = parseProductPageQuery({ ...raw, page: '1' }, includeInactive, canViewCost);
  return { ...rest, priceMode: mode };
}
