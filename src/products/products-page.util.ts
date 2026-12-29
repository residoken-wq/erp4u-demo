import { BadRequestException } from '@nestjs/common';

export type ProductPageKind = 'ALL' | 'STANDARD' | 'COMBO';

export interface ProductPageParams {
  page: number;
  pageSize: number;
  q: string;
  sortField: 'name' | 'sku' | 'id' | 'booking' | 'approved_booking';
  sortDir: 'ASC' | 'DESC';
  activeOnly: boolean;
  categoryId?: number;
  kind: ProductPageKind;
  /** YYYY-MM; chỉ có nghĩa khi người gọi được xem booking. */
  month?: string;
  rootsOnly: boolean;
}

export interface ProductPageRawQuery {
  page?: string;
  page_size?: string;
  q?: string;
  sort?: string;
  include_inactive?: string;
  category_id?: string;
  kind?: string;
  month?: string;
  roots_only?: string;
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

const SORT_FIELDS = new Set(['name', 'sku', 'id']);
/** Sort tính toán: cần gói Sản xuất + PRODUCTION:view (kiểm ở controller). */
export const BOOKING_SORT_FIELDS = new Set(['booking', 'approved_booking']);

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

function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
): { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' };
function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
  allowBooking: true,
): { sortField: ProductPageParams['sortField']; sortDir: 'ASC' | 'DESC' };
function parseSortParam(
  rawSort: string | undefined,
  defaultSort: { sortField: 'name' | 'sku' | 'id'; sortDir: 'ASC' | 'DESC' },
  allowBooking = false,
): { sortField: ProductPageParams['sortField']; sortDir: 'ASC' | 'DESC' } {
  if (rawSort === undefined || rawSort === '') return defaultSort;
  const [field, dir = 'asc', ...rest] = String(rawSort).split(':');
  const d = dir.toLowerCase();
  const fieldOk = SORT_FIELDS.has(field) || (allowBooking && BOOKING_SORT_FIELDS.has(field));
  if (rest.length || !fieldOk || (d !== 'asc' && d !== 'desc')) {
    throw new BadRequestException(allowBooking
      ? 'sort chỉ nhận name|sku|id|booking|approved_booking với asc|desc, ví dụ sort=name:asc.'
      : 'sort chỉ nhận name|sku|id với asc|desc, ví dụ sort=name:asc.');
  }
  return {
    sortField: field as ProductPageParams['sortField'],
    sortDir: d === 'asc' ? 'ASC' : 'DESC',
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

export function parseProductPageQuery(raw: ProductPageRawQuery, includeInactive: boolean): ProductPageParams {
  const { page, pageSize } = parsePagingWindow(raw);
  const rootsOnly = parseBooleanFlag(raw.roots_only, 'roots_only');
  const defaultSort = rootsOnly
    ? { sortField: 'sku' as const, sortDir: 'ASC' as const }
    : { sortField: 'id' as const, sortDir: 'DESC' as const };
  const { sortField, sortDir } = parseSortParam(raw.sort, defaultSort, true);

  let kind: ProductPageKind = 'ALL';
  if (raw.kind !== undefined && raw.kind !== '') {
    const k = String(raw.kind).toUpperCase();
    if (k !== 'ALL' && k !== 'STANDARD' && k !== 'COMBO') throw new BadRequestException('kind chỉ nhận ALL|STANDARD|COMBO.');
    kind = k;
  }

  let categoryId: number | undefined;
  if (raw.category_id !== undefined && raw.category_id !== '') {
    categoryId = strictInt(raw.category_id, 'category_id');
  }

  let month: string | undefined;
  if (raw.month !== undefined && raw.month !== '') {
    const m = String(raw.month);
    if (!/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(m)) throw new BadRequestException('month phải có dạng YYYY-MM.');
    month = m;
  }

  return {
    page,
    pageSize,
    q: raw.q === undefined ? '' : String(raw.q),
    sortField,
    sortDir,
    activeOnly: !includeInactive,
    categoryId,
    kind,
    month,
    rootsOnly,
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
