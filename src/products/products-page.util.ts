import { BadRequestException } from '@nestjs/common';

export type ProductPageKind = 'ALL' | 'STANDARD' | 'COMBO';

export interface ProductPageParams {
  page: number;
  pageSize: number;
  q: string;
  sortField: 'name' | 'sku' | 'id';
  sortDir: 'ASC' | 'DESC';
  activeOnly: boolean;
  categoryId?: number;
  kind: ProductPageKind;
}

export interface ProductPageRawQuery {
  page?: string;
  page_size?: string;
  q?: string;
  sort?: string;
  include_inactive?: string;
  category_id?: string;
  kind?: string;
  lite?: string;
  compact?: string;
  limit?: string;
}

const SORT_FIELDS = new Set(['name', 'sku', 'id']);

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
    if (rest.length || !SORT_FIELDS.has(field) || (d !== 'asc' && d !== 'desc')) {
      throw new BadRequestException('sort chỉ nhận name|sku|id với asc|desc, ví dụ sort=name:asc.');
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

  return {
    page,
    pageSize,
    q: raw.q === undefined ? '' : String(raw.q),
    sortField,
    sortDir,
    activeOnly: !includeInactive,
    categoryId,
    kind,
  };
}
