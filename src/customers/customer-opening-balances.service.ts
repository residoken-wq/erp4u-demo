import { createHash, randomUUID } from 'node:crypto';
import { clientRequestFingerprint } from '../common/utils/client-request-id.util';
import { todayVN, toBusinessDate } from '../common/business-date';
import { AccountingPeriodService, normalizeDateOnly } from '../finance/accounting-periods.service';
import { lockFinanceRow } from '../finance/finance-locks';
import { GroupPermission } from '../users/entities/group-permission.entity';
import { CustomerOpeningRequest } from './customer-opening-request.entity';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, LessThan, Repository } from 'typeorm';
import { Customer } from './customer.entity';
import { CustomerCredit, CreditTransactionType } from './customer-credit.entity';
import { CustomersService } from './customers.service';
import { SystemService } from '../system/system.service';
import { CustomerOpeningBalance } from './customer-opening-balance.entity';
import {
  buildCustomerOpeningCode,
  loadCustomerOpeningOutstanding,
} from './customer-opening-balance.util';
import { findOrderPayments, getOrderAllocatedAmount, isOrderRefundTransaction, matchOrderAllocation } from '../finance/order-payment';
import { loadOrderReceivables } from '../finance/order-receivable';

export interface CustomerOpeningBalanceInput {
  amount: number | string;
  /** Tuỳ chọn: nếu có phải trùng ngày chuyển đổi chung trong cài đặt hệ thống */
  as_of_date?: string | null;
  document?: string | null;
  note?: string | null;
  /** Xác nhận số đầu kỳ không gồm các đơn bán chưa thu đã có trong hệ thống */
  confirm_no_overlap?: boolean | string | number | null;
}

export const OPENING_CONVERSION_DATE_KEY = 'OPENING_BALANCE_CONVERSION_DATE';
export const OPENING_CONVERSION_LOCKED_KEY = 'OPENING_BALANCE_CONVERSION_LOCKED';
/** Các khoá chỉ được ghi qua API riêng của công nợ đầu kỳ (không qua cấu hình chung). */
export const OPENING_CONVERSION_KEYS = [OPENING_CONVERSION_DATE_KEY, OPENING_CONVERSION_LOCKED_KEY];

export interface OpeningOverlapOrder {
  order_code: string;
  order_date: string;
  outstanding: number;
}

export function openingCreditReference(customerId: number): string {
  return `DKKH-CR-${customerId}`;
}

function openingCreditKey(document: string | null): string {
  return 'opening-credit:' + createHash('sha256').update(document ?? '').digest('hex').slice(0, 40);
}

export function isConfirmed(value: unknown): boolean {
  if (value === true || value === 1) return true;
  const text = String(value ?? '').trim().toLowerCase();
  return ['true', '1', 'yes', 'y', 'x', 'co', 'có', 'confirm', 'confirmed'].includes(text);
}

export type OpeningAction = 'can_create' | 'can_update';
export type OpeningOperation = 'create' | 'update';

export interface OpeningWriteOptions {
  actor?: string | null;
  groupId: number | null;
  requestKey?: string | null;
  operation?: OpeningOperation;
}

export interface CustomerLedgerRow {
  date: string;
  kind: 'OPENING' | 'ORDER' | 'RETURN' | 'RECEIPT' | 'REFUND' | 'CREDIT_OFFSET' | 'CREDIT_OFFSET_REVERSAL' | 'RETURN_CREDIT';
  ref_code: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

const MAX_AMOUNT = 1e13;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const round2 = (n: number) => Math.round(Number(n || 0) * 100) / 100;
const EXCLUDED_ORDER_STATUSES = ['CANCELLED', 'QUOTATION'];

type LedgerComponent = 'total' | 'returned' | 'paid' | 'directRefund' | 'settledRefund' | 'issuedCredit';
type LedgerChange = { code: string; component: LedgerComponent; amount: number };

function outstanding(state: Record<LedgerComponent, number>): number {
  const netAmount = Math.max(0, state.total - state.returned);
  const refund = Math.max(state.directRefund, state.settledRefund);
  const paid = Math.max(0, state.paid - refund - state.issuedCredit);
  return round2(Math.max(0, netAmount - paid));
}

/** Ngày nghiệp vụ VN (YYYY-MM-DD) của thời điểm/ngày; null hoặc giá trị sai trả '' thay vì ném lỗi. */
function toDateOnly(value: any): string {
  if (!value) return '';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : toBusinessDate(value);
  const text = String(value).trim();
  try {
    return toBusinessDate(text);
  } catch {
    return text.slice(0, 10);
  }
}

/**
 * Công nợ phải thu đầu kỳ của khách hàng.
 * - Mỗi khách tối đa 1 khoản (unique customer_id): nhập lại = sửa, không cộng dồn.
 * - Đã có phiếu thu cho khoản đầu kỳ thì không cho sửa/xoá (phương án an toàn).
 * - Không ghi vào kỳ kế toán đã khoá.
 */
@Injectable()
export class CustomerOpeningBalancesService {
  constructor(
    @InjectRepository(CustomerOpeningBalance)
    private readonly repo: Repository<CustomerOpeningBalance>,
    private readonly periods: AccountingPeriodService,
    @Optional() private readonly customers?: CustomersService,
    @Optional() private readonly systemService?: SystemService,
  ) {}

  private async readConfig(key: string): Promise<string | null> {
    if (this.systemService) return this.systemService.getValue(key);
    try {
      const row = await this.manager.getRepository<any>('SystemConfig').findOne({ where: { key } });
      return row?.value ?? null;
    } catch {
      return null;
    }
  }

  private async writeConfig(key: string, value: string, description: string) {
    if (this.systemService) {
      await this.systemService.setValue(key, value, description);
      return;
    }
    const repo = this.manager.getRepository<any>('SystemConfig');
    const row = (await repo.findOne({ where: { key } })) ?? repo.create({ key });
    await repo.save(Object.assign(row, { value, description }));
  }

  /** Ngày chuyển đổi chung (một ngày cho toàn hệ thống) và trạng thái khoá. */
  async getConversionSetting() {
    const [date, locked] = await Promise.all([
      this.readConfig(OPENING_CONVERSION_DATE_KEY),
      this.readConfig(OPENING_CONVERSION_LOCKED_KEY),
    ]);
    const value = String(date ?? '').trim();
    return { date: DATE_RE.test(value) ? value : null, locked: String(locked ?? '').trim() === 'true' };
  }

  private async requireConversionDate(): Promise<string> {
    const { date } = await this.getConversionSetting();
    if (!date) {
      throw new BadRequestException(
        'Chưa cấu hình ngày chuyển đổi số dư đầu kỳ. Vào Cài đặt hệ thống để thiết lập trước khi nhập công nợ đầu kỳ.',
      );
    }
    return date;
  }

  async setConversionDate(value: unknown) {
    const current = await this.getConversionSetting();
    if (current.locked) throw new ConflictException('Ngày chuyển đổi đã khoá, không thể thay đổi');
    const date = String(value ?? '').trim();
    if (!DATE_RE.test(date)) throw new BadRequestException('Ngày chuyển đổi không hợp lệ (định dạng YYYY-MM-DD)');
    normalizeDateOnly(date);
    if (date > todayVN()) throw new BadRequestException('Ngày chuyển đổi không được ở tương lai');
    await this.periods.assertPeriodsOpen([date]);
    if (current.date && current.date !== date) {
      const rows = await this.repo.find({ select: ['id', 'as_of_date'] as any });
      if (rows.some((r) => toDateOnly(r.as_of_date) !== date)) {
        throw new ConflictException('Đã có công nợ đầu kỳ theo ngày chuyển đổi cũ; xoá các khoản đó trước khi đổi ngày');
      }
    }
    await this.writeConfig(OPENING_CONVERSION_DATE_KEY, date, 'Ngày chuyển đổi số dư đầu kỳ (dùng chung toàn hệ thống)');
    return this.getConversionSetting();
  }

  async lockConversionDate(actor?: string | null) {
    const current = await this.getConversionSetting();
    if (!current.date) throw new BadRequestException('Chưa cấu hình ngày chuyển đổi, không thể khoá');
    if (current.locked) return current;
    await this.periods.assertPeriodsOpen([current.date]);
    await this.writeConfig(
      OPENING_CONVERSION_LOCKED_KEY,
      'true',
      `Khoá ngày chuyển đổi ${current.date} bởi ${actor || 'không rõ'} lúc ${new Date().toISOString()}`,
    );
    return this.getConversionSetting();
  }

  /** Đơn bán chưa thu đủ của khách, lập đến hết ngày chuyển đổi. */
  async findOverlapOrders(manager: EntityManager, customerId: number, date: string): Promise<OpeningOverlapOrder[]> {
    const end = new Date(Date.parse(`${date}T00:00:00+07:00`) + 86400000);
    const orders = await manager.getRepository<any>('SalesOrder').find({
      where: { customer_id: customerId, order_date: LessThan(end) },
      select: ['id', 'order_code', 'order_date', 'total_amount', 'paid_amount', 'status'],
    });
    const candidates = orders
      .filter((o: any) => o.order_code && !EXCLUDED_ORDER_STATUSES.includes(String(o.status)))
      .map((o: any) => ({ order: o, order_date: toDateOnly(o.order_date) }))
      .filter((entry) => entry.order_date <= date);
    if (candidates.length === 0) return [];

    const balances = await loadOrderReceivables(
      candidates.map((entry) => entry.order),
      manager.getRepository<any>('Transaction'),
      this.customers?.getOrderReturnSummaryLoader?.(),
    );

    return candidates
      .map(({ order, order_date }) => ({
        order_code: String(order.order_code),
        order_date,
        outstanding: round2(balances.get(order)?.remaining ?? 0),
      }))
      .filter((o: OpeningOverlapOrder) => o.outstanding > 0)
      .sort((a: OpeningOverlapOrder, b: OpeningOverlapOrder) =>
        a.order_date.localeCompare(b.order_date) || a.order_code.localeCompare(b.order_code));
  }

  private async assertOverlapConfirmed(manager: EntityManager, customerId: number, date: string, confirmed: boolean) {
    const orders = await this.findOverlapOrders(manager, customerId, date);
    if (orders.length && !confirmed) {
      const shown = orders.slice(0, 10).map((o) => `${o.order_code} (${o.order_date}, còn ${o.outstanding})`).join(', ');
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'OPENING_OVERLAP_UNCONFIRMED',
        message: `Khách còn ${orders.length} đơn bán chưa thu lập đến ngày chuyển đổi: ${shown}${orders.length > 10 ? ', ...' : ''}. ` +
          'Cần xác nhận số đầu kỳ không bao gồm các đơn này (confirm_no_overlap / cột ConfirmNoOverlap).',
        orders,
      });
    }
    return orders;
  }

  private get manager(): EntityManager {
    return this.repo.manager;
  }

  async list() {
    const map = await loadCustomerOpeningOutstanding(this.manager);
    return Array.from(map.values());
  }

  async listPage(filter: { page: number; limit: number; q?: string }) {
    const qb = this.repo.createQueryBuilder('ob')
      .leftJoin('ob.customer', 'customer')
      .select('ob.id', 'id')
      .addSelect('ob.customer_id', 'customer_id')
      .orderBy('ob.id', 'DESC');

    const q = (filter.q ?? '').trim();
    if (q) {
      const like = `%${CustomersService.escapeLike(q)}%`;
      qb.andWhere(
        "(LOWER(customer.code) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(customer.name) LIKE LOWER(:pq) ESCAPE '\\' OR LOWER(ob.code) LIKE LOWER(:pq) ESCAPE '\\')",
        { pq: like },
      );
    }

    const matched = await qb.getRawMany<{ id: number | string; customer_id: number | string }>();
    if (matched.length === 0) {
      return { items: [], total: 0, totals: { amount: 0, remaining: 0 } };
    }

    const customerIds = matched.map((r) => Number(r.customer_id));
    const map = await loadCustomerOpeningOutstanding(this.manager, customerIds);
    const ordered = customerIds
      .map((cid) => map.get(cid))
      .filter((row): row is NonNullable<typeof row> => Boolean(row));

    const totals = ordered.reduce(
      (acc, row) => ({
        amount: round2(acc.amount + row.amount),
        remaining: round2(acc.remaining + row.remaining_amount),
      }),
      { amount: 0, remaining: 0 },
    );
    const offset = (filter.page - 1) * filter.limit;
    return {
      items: ordered.slice(offset, offset + filter.limit),
      total: ordered.length,
      totals,
    };
  }

  async getForCustomer(customerId: number) {
    const map = await loadCustomerOpeningOutstanding(this.manager, [Number(customerId)]);
    return map.get(Number(customerId)) ?? null;
  }

  validateInput(input: CustomerOpeningBalanceInput, conversionDate: string) {
    const amount = Number(input?.amount);
    if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) >= MAX_AMOUNT) {
      throw new BadRequestException('Số dư đầu kỳ phải là số khác 0 hợp lệ (số âm = khách trả trước)');
    }
    if (amount !== round2(amount)) {
      throw new BadRequestException('Số dư đầu kỳ chỉ được tối đa 2 chữ số thập phân');
    }
    const asOf = String(input?.as_of_date || '').trim() || conversionDate;
    if (!DATE_RE.test(asOf)) {
      throw new BadRequestException('Ngày chuyển đổi không hợp lệ (định dạng YYYY-MM-DD)');
    }
    normalizeDateOnly(asOf);
    const today = todayVN();
    if (asOf > today) {
      throw new BadRequestException('Ngày chuyển đổi không được ở tương lai');
    }
    if (asOf !== conversionDate) {
      throw new BadRequestException(`Ngày chuyển đổi phải là ${conversionDate} theo cài đặt hệ thống`);
    }
    const document = input?.document == null ? null : String(input.document).trim() || null;
    if (document && document.length > 250) {
      throw new BadRequestException('Chứng từ tối đa 250 ký tự');
    }
    const note = input?.note == null ? null : String(input.note).trim() || null;
    return { amount: round2(amount), as_of_date: asOf, document, note };
  }


  private async assertNoDocuments(manager: EntityManager, opening: CustomerOpeningBalance) {
    const related = await manager.getRepository<any>('Transaction').findOne({
      where: [
        { customer_opening_balance_id: opening.id },
        { reference_code: opening.code },
        { allocations: matchOrderAllocation([opening.code]) },
      ],
    });
    if (related) throw new BadRequestException('Khoản đầu kỳ đã có phiếu thu liên quan');
  }

  private async assertWritePermission(manager: EntityManager, groupId: number | null, action: OpeningAction) {
    const permission = groupId == null ? null : await manager.getRepository(GroupPermission).findOne({
      where: { group_id: groupId, module_code: 'FINANCE' },
    });
    if (!permission?.[action]) throw new ForbiddenException('Cần quyền FINANCE:' + action);
  }

  async upsert(customerId: number, input: CustomerOpeningBalanceInput, options: OpeningWriteOptions): Promise<any> {
    const data = this.validateInput(input, await this.requireConversionDate());
    const confirmed = isConfirmed(input?.confirm_no_overlap);
    if (data.amount < 0) return this.recordOpeningCredit(customerId, data, options, confirmed);
    const requestKey = String(options.requestKey ?? '').trim() || null;
    if (requestKey && requestKey.length > 100) {
      throw new BadRequestException('Mã yêu cầu tối đa 100 ký tự');
    }
    const fingerprint = clientRequestFingerprint(data);

    return this.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerOpeningBalance);
      const requests = manager.getRepository(CustomerOpeningRequest);
      const where = { customer_id: customerId };
      const requestIdentity = requestKey ? { ...where, request_key: requestKey } : null;
      const readReplay = async () => {
        const previous = requestIdentity && await requests.findOne({ where: requestIdentity });
        if (!previous) return null;
        if ((previous.fingerprint ?? clientRequestFingerprint({
          amount: Number(previous.result.amount), as_of_date: previous.result.as_of_date,
          document: previous.result.document, note: previous.result.note,
        })) !== fingerprint ||
            (previous.fingerprint !== null && previous.operation !== (options.operation ?? null))) {
          throw new ConflictException('Mã yêu cầu đã được dùng cho nội dung khác');
        }
        await this.assertWritePermission(manager, options.groupId, previous.action);
        return previous.result;
      };
      const earlyReplay = await readReplay();
      if (earlyReplay) return earlyReplay;

      const before = await repo.findOne({ where });
      const assertOpen = await this.periods.lockPeriodsForDates([before?.as_of_date, data.as_of_date], manager);
      const customer = await lockFinanceRow(manager.getRepository(Customer), { id: customerId });
      if (!customer) throw new NotFoundException('Không tìm thấy khách hàng #' + customerId);
      const existing = await lockFinanceRow(repo, where);

      const replay = await readReplay();
      if (replay) return replay;

      const action: OpeningAction = existing ? 'can_update' : 'can_create';
      await this.assertWritePermission(manager, options.groupId, action);
      if ((options.operation === 'create' && existing) || (options.operation === 'update' && !existing)) {
        throw new ConflictException('Thao tác không phù hợp với trạng thái khoản đầu kỳ hiện tại');
      }
      if (existing && (before?.id !== existing.id || before.as_of_date !== existing.as_of_date)) {
        throw new ConflictException('Khoản đầu kỳ vừa thay đổi. Vui lòng thử lại.');
      }
      assertOpen();

      const unchanged = existing && Number(existing.amount) === data.amount &&
        existing.as_of_date === data.as_of_date && existing.document === data.document && existing.note === data.note;
      let result = existing;
      if (!unchanged) {
        if (existing) await this.assertNoDocuments(manager, existing);
        if (!existing && await this.findOpeningCredit(manager, customerId)) {
          throw new ConflictException('Khách đã có Credit đầu kỳ (trả trước); không ghi đồng thời công nợ phải thu đầu kỳ');
        }
        const overlap = await this.assertOverlapConfirmed(manager, customerId, data.as_of_date, confirmed);
        const row = existing ?? repo.create({
          ...where,
          code: 'DKKH-' + randomUUID(),
          created_by: options.actor ?? null,
        });
        result = await repo.save(Object.assign(row, data, {
          request_key: requestKey,
          updated_by: options.actor ?? null,
          overlap_confirmed_by: overlap.length ? options.actor ?? null : null,
          overlap_confirmed_at: overlap.length ? new Date() : null,
        }));
      }
      if (requestIdentity) {
        await requests.insert({ ...requestIdentity, fingerprint, action, operation: options.operation ?? null, result });
      }
      return result;
    });
  }

  private async findOpeningCredit(manager: EntityManager, customerId: number) {
    return manager.getRepository(CustomerCredit).findOne({
      where: { customer_id: customerId, reference_code: openingCreditReference(customerId) },
    });
  }

  /**
   * Số dư âm (khách trả trước ở hệ thống cũ): ghi Credit khách hàng thay vì khoản phải thu.
   * Cùng chứng từ không ghi Credit lần hai.
   */
  private async recordOpeningCredit(
    customerId: number,
    data: { amount: number; as_of_date: string; document: string | null; note: string | null },
    options: OpeningWriteOptions,
    confirmed: boolean,
  ) {
    if (!this.customers) throw new BadRequestException('Chức năng Credit khách hàng chưa sẵn sàng');
    if (options.operation === 'update') {
      throw new ConflictException('Credit đầu kỳ đã ghi không sửa được; dùng điều chỉnh Credit khách hàng');
    }
    const credit = round2(-data.amount);
    const reference = openingCreditReference(customerId);
    const idempotencyKey = openingCreditKey(data.document);
    const toResult = (row: any) => ({
      kind: 'OPENING_CREDIT' as const,
      customer_id: customerId,
      credit_id: row.id,
      reference_code: reference,
      amount: data.amount,
      as_of_date: data.as_of_date,
      document: data.document,
      note: row.note ?? null,
    });

    return this.manager.transaction(async (manager) => {
      const assertOpen = await this.periods.lockPeriodsForDates([data.as_of_date], manager);
      const customer = await lockFinanceRow(manager.getRepository(Customer), { id: customerId });
      if (!customer) throw new NotFoundException('Không tìm thấy khách hàng #' + customerId);
      await this.assertWritePermission(manager, options.groupId, 'can_create');
      assertOpen();
      if (await manager.getRepository(CustomerOpeningBalance).findOne({ where: { customer_id: customerId } })) {
        throw new ConflictException('Khách đã có công nợ phải thu đầu kỳ; không ghi đồng thời Credit đầu kỳ');
      }
      const existing = await manager.getRepository(CustomerCredit).findOne({
        where: { customer_id: customerId, idempotency_key: idempotencyKey },
      });
      if (existing) {
        if (round2(Number(existing.amount)) !== credit) {
          throw new ConflictException('Chứng từ này đã ghi Credit đầu kỳ với số tiền khác');
        }
        return toResult(existing);
      }
      const overlap = await this.assertOverlapConfirmed(manager, customerId, data.as_of_date, confirmed);
      const parts = [`Credit đầu kỳ chuyển đổi ngày ${data.as_of_date} (khách trả trước)`];
      if (data.document) parts.push(`chứng từ ${data.document}`);
      if (overlap.length) {
        parts.push(`xác nhận không gồm ${overlap.length} đơn chưa thu bởi ${options.actor || 'không rõ'} lúc ${new Date().toISOString()}`);
      }
      if (data.note) parts.push(data.note);
      const saved = await this.customers!.addCredit(customerId, credit, CreditTransactionType.ADD, parts.join('; '), reference, {
        manager,
        idempotencyKey,
        createdBy: options.actor ?? null,
      });
      return toResult(saved);
    });
  }

  async remove(customerId: number) {
    return this.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerOpeningBalance);
      const where = { customer_id: customerId };
      const before = await repo.findOne({ where });
      if (!before) throw new NotFoundException('Khách hàng chưa có công nợ đầu kỳ');
      await this.periods.assertPeriodsOpen([before.as_of_date], manager);
      await lockFinanceRow(manager.getRepository(Customer), { id: customerId });
      const existing = await lockFinanceRow(repo, where);
      if (!existing || existing.id !== before.id || existing.as_of_date !== before.as_of_date) {
        throw new ConflictException('Khoản đầu kỳ vừa thay đổi. Vui lòng thử lại.');
      }
      await this.assertNoDocuments(manager, existing);
      await repo.delete({ id: existing.id });
      return { success: true };
    });
  }

  /**
   * Nhập nhiều dòng (import Excel). Mỗi dòng chạy transaction riêng; khách trùng
   * trong cùng file bị báo lỗi thay vì ghi đè âm thầm.
   */
  async importRows(
    rows: Array<{
      row: number; customer_code: string; amount: any; as_of_date?: any; document?: any; note?: any;
      operation?: string; confirm_no_overlap?: any;
    }>,
    options: { actor?: string | null; groupId: number | null; batchKey: string },
  ) {
    // Chưa có ngày chuyển đổi thì cả file không nhập được: báo một lỗi chung, không lặp lỗi ở từng dòng.
    await this.requireConversionDate();
    const errors: Array<{ row: number; code: string; error: string }> = [];
    let count = 0;
    const codes = [...new Set(rows.map((r) => String(r.customer_code || '').trim()).filter(Boolean))];
    const customers = codes.length
      ? await this.manager.getRepository(Customer).find({ where: { code: In(codes) } })
      : [];
    const byCode = new Map(customers.map((c) => [String(c.code).trim(), c]));
    const seen = new Map<string, number>();

    for (const r of rows) {
      const code = String(r.customer_code || '').trim();
      try {
        if (!code) throw new BadRequestException('Thiếu mã khách hàng');
        if (seen.has(code)) {
          throw new BadRequestException(`Mã khách hàng trùng với dòng ${seen.get(code)} trong file`);
        }
        seen.set(code, r.row);
        const customer = byCode.get(code);
        if (!customer) throw new BadRequestException(`Không tìm thấy khách hàng mã ${code}`);
        const operation = r.operation || 'create';
        if (operation !== 'create' && operation !== 'update') {
          throw new BadRequestException('Operation phải là CREATE hoặc UPDATE');
        }
        await this.upsert(
          customer.id,
          {
            amount: r.amount, as_of_date: r.as_of_date, document: r.document, note: r.note,
            confirm_no_overlap: r.confirm_no_overlap,
          },
          { ...options, operation, requestKey: 'excel:' + options.batchKey + ':' + r.row },
        );
        count++;
      } catch (e: any) {
        errors.push({ row: r.row, code, error: e?.response?.message || e?.message || String(e) });
      }
    }
    return { message: `Đã ghi công nợ đầu kỳ cho ${count} khách hàng`, count, errors, warnings: [] };
  }

  /** Sổ chi tiết công nợ khách: đầu kỳ chuyển đổi + đơn bán + phiếu thu/hoàn tiền, số dư luỹ kế. */
  async getLedger(customerId: number, from?: string, to?: string) {
    const manager = this.manager;
    const customer = await manager.getRepository(Customer).findOne({ where: { id: Number(customerId) } });
    if (!customer) throw new NotFoundException(`Không tìm thấy khách hàng #${customerId}`);
    const fromDate = from && DATE_RE.test(from) ? from : null;
    const toDate = to && DATE_RE.test(to) ? to : null;

    const entries: Array<Omit<CustomerLedgerRow, 'debit' | 'credit' | 'balance'> & {
      order: number; id: number; changes: LedgerChange[];
    }> = [];
    const opening = await manager.getRepository(CustomerOpeningBalance).findOne({
      where: { customer_id: customer.id },
    });
    if (opening) {
      entries.push({
        date: toDateOnly(opening.as_of_date),
        kind: 'OPENING',
        ref_code: opening.code,
        description: `Công nợ đầu kỳ chuyển đổi${opening.document ? ` (${opening.document})` : ''}`,
        changes: [{ code: opening.code, component: 'total', amount: Number(opening.amount) }],
        order: 0,
        id: opening.id,
      });
    }

    const orders = (await manager.getRepository<any>('SalesOrder').find({
      where: { customer_id: customer.id },
      select: ['id', 'order_code', 'order_date', 'total_amount', 'status'],
    })).filter(o => !EXCLUDED_ORDER_STATUSES.includes(String(o.status)) && o.order_code);
    const orderCodes = new Map<number, string>(orders.map(o => [o.id, o.order_code]));
    for (const o of orders) {
      entries.push({
        date: toDateOnly(o.order_date),
        kind: 'ORDER',
        ref_code: o.order_code,
        description: `Đơn bán ${o.order_code}`,
        changes: [{ code: o.order_code, component: 'total', amount: Number(o.total_amount || 0) }],
        order: 1,
        id: Number(o.id),
      });
    }

    if (orders.length > 0) {
      const sales_order_id = In([...orderCodes.keys()]);
      const [returns, settlements] = await Promise.all([
        manager.getRepository<any>('SalesReturn').find({
          where: { sales_order_id, status: In(['RECEIVED', 'COMPLETED']) },
        }),
        manager.getRepository<any>('SalesReturnSettlement').find({
          where: { sales_order_id, status: 'SETTLED', settlement_type: In(['REFUND', 'CREDIT']) },
        }),
      ]);
      const returnCodes = new Map(returns.map(r => [r.id, String(r.return_code)]));
      for (const r of returns) {
        const amount = Number(r.total_received_amount || 0);
        if (!(amount > 0)) continue;
        entries.push({
          date: toBusinessDate(r.received_at ?? r.completed_at ?? r.created_at),
          kind: 'RETURN',
          ref_code: r.return_code,
          description: `Trả hàng ${r.return_code}`,
          changes: [{ code: orderCodes.get(r.sales_order_id)!, component: 'returned', amount }],
          order: 2,
          id: r.id,
        });
      }
      for (const s of settlements) {
        const credit = s.settlement_type === 'CREDIT';
        entries.push({
          date: toBusinessDate(s.settled_at ?? s.created_at),
          kind: credit ? 'RETURN_CREDIT' : 'REFUND',
          ref_code: returnCodes.get(s.sales_return_id) ?? orderCodes.get(s.sales_order_id)!,
          description: credit ? 'Chuyển tiền trả hàng thành Credit' : 'Quyết toán hoàn tiền trả hàng',
          changes: [{
            code: orderCodes.get(s.sales_order_id)!,
            component: credit ? 'issuedCredit' : 'settledRefund',
            amount: Number(s.amount || 0),
          }],
          order: 4,
          id: s.id,
        });
      }
    }

    const codes = [...orderCodes.values(), ...(opening ? [opening.code] : [])];
    if (codes.length > 0) {
      const payments = await findOrderPayments(manager.getRepository<any>('Transaction'), codes, true);
      for (const p of payments) {
        if (p.reference_type === 'SALES_RETURN_COGS_REVERSAL') continue;
        const returnRefund = p.type === 'EXPENSE' && p.reference_type === 'SALES_RETURN_REFUND';
        const refund = returnRefund || isOrderRefundTransaction(p);
        const reversal = p.reference_type === 'CUSTOMER_CREDIT_OFFSET_REVERSAL';
        const offset = p.reference_type === 'CUSTOMER_CREDIT_OFFSET';
        const changes: LedgerChange[] = [];
        for (const code of codes) {
          const amount = getOrderAllocatedAmount(p, code);
          if (!amount) continue;
          changes.push({
            code,
            component: returnRefund ? 'directRefund' : 'paid',
            amount: refund && !returnRefund ? -amount : amount,
          });
        }
        if (!changes.length) continue;
        const kind = reversal ? 'CREDIT_OFFSET_REVERSAL' : offset ? 'CREDIT_OFFSET' : refund ? 'REFUND' : 'RECEIPT';
        entries.push({
          date: toDateOnly(p.date),
          kind,
          ref_code: String(p.reference_code || ''),
          description: p.description || (refund ? 'Hoàn tiền khách' : 'Phiếu thu'),
          changes,
          order: 3,
          id: Number(p.id),
        });
      }
    }

    entries.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.id - b.id);

    let openingBalance = 0;
    let running = 0;
    let totalDebit = 0;
    let totalCredit = 0;
    const rows: CustomerLedgerRow[] = [];
    const balances = new Map<string, Record<LedgerComponent, number>>();
    for (const e of entries) {
      if (toDate && e.date > toDate) break;
      let debit = 0;
      let credit = 0;
      for (const change of e.changes) {
        const state = balances.get(change.code) ?? {
          total: 0, returned: 0, paid: 0, directRefund: 0, settledRefund: 0, issuedCredit: 0,
        };
        const before = outstanding(state);
        state[change.component] = round2(state[change.component] + change.amount);
        const movement = round2(outstanding(state) - before);
        debit += Math.max(0, movement);
        credit += Math.max(0, -movement);
        balances.set(change.code, state);
      }
      debit = round2(debit);
      credit = round2(credit);
      // Khoản hoàn đã ghi bằng giao dịch tiền chỉ xuất hiện một lần trong sổ.
      if (e.changes[0].component === 'settledRefund' && !debit && !credit) continue;
      if (fromDate && e.date < fromDate) {
        openingBalance = round2(openingBalance + debit - credit);
        running = openingBalance;
        continue;
      }
      running = round2(running + debit - credit);
      totalDebit = round2(totalDebit + debit);
      totalCredit = round2(totalCredit + credit);
      rows.push({
        date: e.date,
        kind: e.kind,
        ref_code: e.ref_code,
        description: e.description,
        debit,
        credit,
        balance: running,
      });
    }

    return {
      customer: { id: customer.id, code: customer.code, name: customer.name },
      from: fromDate,
      to: toDate,
      opening_balance: openingBalance,
      total_debit: totalDebit,
      total_credit: totalCredit,
      closing_balance: round2(openingBalance + totalDebit - totalCredit),
      rows,
    };
  }
}
