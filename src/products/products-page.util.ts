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
  lite?: string;
  compact?: string;
  limit?: string;
}

const SORT_FIELDS = new Set(['name', 'sku', 'id'])
/** Sort tính toán: cần gói Sản xuất + PRODUCTION:view (kiểm ở controller). */
export const BOOKING_SORT_FIELDS = new Set(['booking', 'approved_booking']);;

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

export function parseProductPageQuery(raw: ProductPageRawQuery, includeInactive: boolean): ProductPageParams {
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

  let sortField: ProductPageParams['sortField'] = 'id';
  let sortDir: ProductPageParams['sortDir'] = 'DESC';
  if (raw.sort !== undefined && raw.sort !== '') {
    const [field, dir = 'asc', ...rest] = String(raw.sort).split(':');
    const d = dir.toLowerCase();
    if (rest.length || (!SORT_FIELDS.has(field) && !BOOKING_SORT_FIELDS.has(field)) || (d !== 'asc' && d !== 'desc')) {
      throw new BadRequestException('sort chỉ nhận name|sku|id|booking|approved_booking với asc|desc, ví dụ sort=name:asc.');
    }
    sortField = field as ProductPageParams['sortField'];
    sortDir = d === 'asc' ? 'ASC' : 'DESC';
  }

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
  };
}
