import { BadRequestException } from '@nestjs/common';
import { POStatus, POType } from './entities/purchase-order.entity';

const INT_RE = /^\d+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PG_INT = 2147483647;

export type PurchasingSort =
  | 'created_at:desc'
  | 'created_at:asc'
  | 'id:desc'
  | 'id:asc'
  | 'po_code:desc'
  | 'po_code:asc'
  | 'total_amount:desc'
  | 'total_amount:asc';

const VALID_SORTS = new Set<string>([
  'created_at:desc',
  'created_at:asc',
  'id:desc',
  'id:asc',
  'po_code:desc',
  'po_code:asc',
  'total_amount:desc',
  'total_amount:asc',
]);

const VALID_STATUSES = new Set<string>(Object.values(POStatus));
const VALID_TYPES = new Set<string>(['ALL', POType.MATERIAL, POType.OUTSOURCING, POType.POOLED]);

export interface PurchasingPageRawQuery {
  page?: string;
  page_size?: string;
  q?: string;
  sort?: string;
  status?: string;
  supplier_id?: string;
  type?: string;
  hide_delivered?: string;
  date_from?: string;
  date_to?: string;
  lite?: string;
  supplier_groups?: string;
}

export interface PurchasingPageParams {
  page: number;
  pageSize: number;
  q: string;
  sort: PurchasingSort;
  statuses?: POStatus[];
  supplierId?: number | null;
  type?: POType;
  hideDelivered: boolean;
  dateFrom?: string;
  dateTo?: string;
  withSupplierGroups?: boolean;
}

function asString(value: unknown, name: string): string {
  if (typeof value !== 'string') {
    throw new BadRequestException(`${name} không hợp lệ`);
  }
  return value;
}

function parseIsoDate(raw: unknown, name: string): string {
  const value = asString(raw, name);
  if (!DATE_RE.test(value)) {
    throw new BadRequestException(`${name} phải có định dạng YYYY-MM-DD`);
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== m || dt.getUTCDate() !== d) {
    throw new BadRequestException(`${name} không phải ngày hợp lệ`);
  }
  return value;
}

function parseBooleanFlag(raw: unknown, name: string): boolean {
  if (raw === undefined || raw === '') return false;
  const s = asString(raw, name).trim().toLowerCase();
  if (s === '1' || s === 'true') return true;
  if (s === '0' || s === 'false') return false;
  throw new BadRequestException(`${name} chỉ nhận 0|1|true|false`);
}

/** Kiểm tham số phân trang của GET /purchasing; trả null khi không có `page` (giữ hành vi cũ). */
export function parsePurchasingPageQuery(raw: PurchasingPageRawQuery): PurchasingPageParams | null {
  if (raw.page === undefined) return null;
  if (raw.lite !== undefined) {
    throw new BadRequestException('page không dùng chung với lite');
  }

  const pageStr = asString(raw.page, 'page');
  if (!INT_RE.test(pageStr) || Number(pageStr) < 1 || !Number.isSafeInteger(Number(pageStr)) || Number(pageStr) > MAX_PG_INT) {
    throw new BadRequestException('page phải là số nguyên >= 1');
  }
  const page = Number(pageStr);

  let pageSize = 20;
  if (raw.page_size !== undefined) {
    const ps = asString(raw.page_size, 'page_size');
    if (!INT_RE.test(ps) || Number(ps) < 1 || Number(ps) > 100) {
      throw new BadRequestException('page_size phải là số nguyên từ 1 đến 100');
    }
    pageSize = Number(ps);
  }
  if (!Number.isSafeInteger((page - 1) * pageSize)) {
    throw new BadRequestException('Vị trí trang vượt giới hạn an toàn');
  }

  let sort: PurchasingSort = 'created_at:desc';
  if (raw.sort !== undefined) {
    const sortStr = asString(raw.sort, 'sort');
    if (!VALID_SORTS.has(sortStr)) {
      throw new BadRequestException('sort chỉ nhận created_at|id|po_code|total_amount với :asc hoặc :desc');
    }
    sort = sortStr as PurchasingSort;
  }

  let q = '';
  if (raw.q !== undefined) {
    q = asString(raw.q, 'q');
    if (q.length > 200) {
      throw new BadRequestException('q tối đa 200 ký tự');
    }
  }

  let statuses: POStatus[] | undefined;
  if (raw.status !== undefined && raw.status !== '') {
    const statusStr = asString(raw.status, 'status');
    const parsed = statusStr.split(',').map((x) => x.trim()).filter(Boolean);
    if (!parsed.length) {
      throw new BadRequestException('Trạng thái PO không hợp lệ');
    }
    const bad = parsed.filter((st) => !VALID_STATUSES.has(st));
    if (bad.length) {
      throw new BadRequestException(`Trạng thái PO không hợp lệ: ${bad.join(', ')}`);
    }
    statuses = parsed as POStatus[];
  }

  let supplierId: number | null | undefined;
  if (raw.supplier_id !== undefined && raw.supplier_id !== '') {
    const sidStr = asString(raw.supplier_id, 'supplier_id');
    if (sidStr === 'none') {
      supplierId = null;
    } else {
      if (!INT_RE.test(sidStr) || Number(sidStr) < 1 || Number(sidStr) > MAX_PG_INT) {
        throw new BadRequestException('supplier_id không hợp lệ');
      }
      supplierId = Number(sidStr);
    }
  }

  let type: POType | undefined;
  if (raw.type !== undefined && raw.type !== '') {
    const typeStr = asString(raw.type, 'type');
    if (!VALID_TYPES.has(typeStr)) {
      throw new BadRequestException('type chỉ nhận ALL, MATERIAL, OUTSOURCING hoặc POOLED');
    }
    if (typeStr !== 'ALL') {
      type = typeStr as POType;
    }
  }

  const hideDelivered = parseBooleanFlag(raw.hide_delivered, 'hide_delivered');
  const withSupplierGroups = parseBooleanFlag(raw.supplier_groups, 'supplier_groups');

  const dateFrom = raw.date_from !== undefined && raw.date_from !== ''
    ? parseIsoDate(raw.date_from, 'date_from')
    : undefined;
  const dateTo = raw.date_to !== undefined && raw.date_to !== ''
    ? parseIsoDate(raw.date_to, 'date_to')
    : undefined;
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new BadRequestException('date_from không được lớn hơn date_to');
  }

  return {
    page,
    pageSize,
    q,
    sort,
    ...(statuses ? { statuses } : {}),
    ...(supplierId !== undefined ? { supplierId } : {}),
    ...(type ? { type } : {}),
    hideDelivered,
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    ...(withSupplierGroups ? { withSupplierGroups: true } : {}),
  };
}
