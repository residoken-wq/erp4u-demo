import { randomUUID } from 'node:crypto';
import { clientRequestFingerprint } from '../common/utils/client-request-id.util';
import { todayVN } from '../common/business-date';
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
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, Repository } from 'typeorm';
import { Customer } from './customer.entity';
import { CustomerOpeningBalance } from './customer-opening-balance.entity';
import {
  buildCustomerOpeningCode,
  loadCustomerOpeningOutstanding,
} from './customer-opening-balance.util';
import { findOrderPayments, getOrderAllocatedAmount, isOrderRefundTransaction, matchOrderAllocation } from '../finance/order-payment';

export interface CustomerOpeningBalanceInput {
  amount: number | string;
  as_of_date: string;
  document?: string | null;
  note?: string | null;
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
  kind: 'OPENING' | 'ORDER' | 'RECEIPT' | 'REFUND';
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

function toDateOnly(value: any): string {
  if (!value) return '';
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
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
  ) {}

  private get manager(): EntityManager {
    return this.repo.manager;
  }

  async list() {
    const map = await loadCustomerOpeningOutstanding(this.manager);
    return Array.from(map.values());
  }

  async getForCustomer(customerId: number) {
    const map = await loadCustomerOpeningOutstanding(this.manager, [Number(customerId)]);
    return map.get(Number(customerId)) ?? null;
  }

  validateInput(input: CustomerOpeningBalanceInput) {
    const amount = Number(input?.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount >= MAX_AMOUNT) {
      throw new BadRequestException('Số dư đầu kỳ phải là số dương hợp lệ');
    }
    if (amount !== round2(amount)) {
      throw new BadRequestException('Số dư đầu kỳ chỉ được tối đa 2 chữ số thập phân');
    }
    const asOf = String(input?.as_of_date || '').trim();
    if (!DATE_RE.test(asOf) || Number.isNaN(new Date(`${asOf}T00:00:00Z`).getTime())) {
      throw new BadRequestException('Ngày chuyển đổi không hợp lệ (định dạng YYYY-MM-DD)');
    }
    normalizeDateOnly(asOf);
    const today = todayVN();
    if (asOf > today) {
      throw new BadRequestException('Ngày chuyển đổi không được ở tương lai');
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

  async upsert(customerId: number, input: CustomerOpeningBalanceInput, options: OpeningWriteOptions) {
    const data = this.validateInput(input);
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
        const row = existing ?? repo.create({
          ...where,
          code: 'DKKH-' + randomUUID(),
          created_by: options.actor ?? null,
        });
        result = await repo.save(Object.assign(row, data, {
          request_key: requestKey,
          updated_by: options.actor ?? null,
        }));
      }
      if (requestIdentity) {
        await requests.insert({ ...requestIdentity, fingerprint, action, operation: options.operation ?? null, result });
      }
      return result;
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
    rows: Array<{ row: number; customer_code: string; amount: any; as_of_date: any; document?: any; note?: any; operation?: string }>,
    options: { actor?: string | null; groupId: number | null; batchKey: string },
  ) {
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
          { amount: r.amount, as_of_date: r.as_of_date, document: r.document, note: r.note },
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

    const entries: Array<Omit<CustomerLedgerRow, 'balance'> & { order: number; id: number }> = [];
    const opening = await manager.getRepository(CustomerOpeningBalance).findOne({
      where: { customer_id: customer.id },
    });
    const codes: string[] = [];
    if (opening) {
      codes.push(opening.code);
      entries.push({
        date: toDateOnly(opening.as_of_date),
        kind: 'OPENING',
        ref_code: opening.code,
        description: `Công nợ đầu kỳ chuyển đổi${opening.document ? ` (${opening.document})` : ''}`,
        debit: round2(Number(opening.amount)),
        credit: 0,
        order: 0,
        id: opening.id,
      });
    }

    const orders: any[] = await manager.getRepository('SalesOrder').find({
      where: { customer_id: customer.id },
      select: ['id', 'order_code', 'order_date', 'total_amount', 'status'] as any,
    });
    for (const o of orders) {
      if (EXCLUDED_ORDER_STATUSES.includes(String(o.status)) || !o.order_code) continue;
      codes.push(o.order_code);
      entries.push({
        date: toDateOnly(o.order_date),
        kind: 'ORDER',
        ref_code: o.order_code,
        description: `Đơn bán ${o.order_code}`,
        debit: round2(Number(o.total_amount || 0)),
        credit: 0,
        order: 1,
        id: Number(o.id),
      });
    }

    if (codes.length > 0) {
      const payments = await findOrderPayments(manager.getRepository('Transaction') as any, codes);
      for (const p of payments) {
        const amount = round2(codes.reduce((sum, c) => sum + getOrderAllocatedAmount(p, c), 0));
        if (!(amount > 0)) continue;
        const refund = isOrderRefundTransaction(p);
        entries.push({
          date: toDateOnly(p.date),
          kind: refund ? 'REFUND' : 'RECEIPT',
          ref_code: String(p.reference_code || ''),
          description: p.description || (refund ? 'Hoàn tiền khách' : 'Phiếu thu'),
          debit: refund ? amount : 0,
          credit: refund ? 0 : amount,
          order: 2,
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
    for (const e of entries) {
      if (fromDate && e.date < fromDate) {
        openingBalance = round2(openingBalance + e.debit - e.credit);
        running = openingBalance;
        continue;
      }
      if (toDate && e.date > toDate) continue;
      running = round2(running + e.debit - e.credit);
      totalDebit = round2(totalDebit + e.debit);
      totalCredit = round2(totalCredit + e.credit);
      rows.push({
        date: e.date,
        kind: e.kind,
        ref_code: e.ref_code,
        description: e.description,
        debit: e.debit,
        credit: e.credit,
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
