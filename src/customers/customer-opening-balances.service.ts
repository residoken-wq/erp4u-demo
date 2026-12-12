import {
  BadRequestException,
  ConflictException,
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
import { findOrderPayments, getOrderAllocatedAmount, isOrderRefundTransaction } from '../finance/order-payment';

export interface CustomerOpeningBalanceInput {
  amount: number | string;
  as_of_date: string;
  document?: string | null;
  note?: string | null;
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
    if (Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
      throw new BadRequestException('Số dư đầu kỳ chỉ được tối đa 2 chữ số thập phân');
    }
    const asOf = String(input?.as_of_date || '').trim().slice(0, 10);
    if (!DATE_RE.test(asOf) || Number.isNaN(new Date(`${asOf}T00:00:00Z`).getTime())) {
      throw new BadRequestException('Ngày chuyển đổi không hợp lệ (định dạng YYYY-MM-DD)');
    }
    const today = toDateOnly(new Date());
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

  private async assertPeriodOpen(manager: EntityManager, date: string) {
    let periodRepo: any = null;
    try {
      periodRepo = manager.getRepository('AccountingPeriod');
    } catch {
      return;
    }
    if (!periodRepo || typeof periodRepo.findOne !== 'function') return;
    const period = await periodRepo.findOne({ where: { period_key: date.slice(0, 7) } });
    if (period && period.status === 'LOCKED') {
      throw new BadRequestException(
        `Kỳ kế toán ${date.slice(0, 7)} đã khoá, không thể ghi công nợ đầu kỳ vào ngày ${date}`,
      );
    }
  }

  private async getPaidAmount(manager: EntityManager, code: string): Promise<number> {
    const payments = await findOrderPayments(manager.getRepository('Transaction') as any, [code]);
    let paid = 0;
    for (const p of payments) {
      const amt = getOrderAllocatedAmount(p, code);
      paid += isOrderRefundTransaction(p) ? -amt : amt;
    }
    return round2(paid);
  }

  /** Tạo hoặc sửa khoản đầu kỳ của một khách (idempotent theo request_key). */
  async upsert(
    customerId: number,
    input: CustomerOpeningBalanceInput,
    options: { actor?: string | null; requestKey?: string | null } = {},
  ) {
    const data = this.validateInput(input);
    const requestKey = options.requestKey ? String(options.requestKey).trim() : null;
    if (requestKey && requestKey.length > 100) {
      throw new BadRequestException('Mã yêu cầu tối đa 100 ký tự');
    }

    return this.manager.transaction(async (manager) => {
      const customer = await manager.getRepository(Customer).findOne({
        where: { id: Number(customerId) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!customer) {
        throw new NotFoundException(`Không tìm thấy khách hàng #${customerId}`);
      }

      const repo = manager.getRepository(CustomerOpeningBalance);
      const existing = await repo.findOne({ where: { customer_id: customer.id } });

      if (existing && requestKey && existing.request_key === requestKey) {
        const same =
          round2(Number(existing.amount)) === data.amount &&
          toDateOnly(existing.as_of_date) === data.as_of_date &&
          (existing.document ?? null) === data.document &&
          (existing.note ?? null) === data.note;
        if (!same) {
          throw new ConflictException('Mã yêu cầu đã được dùng cho nội dung khác');
        }
        return existing;
      }

      await this.assertPeriodOpen(manager, data.as_of_date);

      if (existing) {
        const unchanged =
          round2(Number(existing.amount)) === data.amount &&
          toDateOnly(existing.as_of_date) === data.as_of_date &&
          (existing.document ?? null) === data.document &&
          (existing.note ?? null) === data.note;
        if (unchanged) {
          return existing;
        }
        await this.assertPeriodOpen(manager, toDateOnly(existing.as_of_date));
        const paid = await this.getPaidAmount(manager, existing.code);
        if (paid > 0) {
          throw new BadRequestException(
            `Khoản đầu kỳ ${existing.code} đã có phiếu thu ${paid.toLocaleString('vi-VN')} đ, không thể sửa. Huỷ phiếu thu trước nếu cần điều chỉnh.`,
          );
        }
        existing.amount = data.amount;
        existing.as_of_date = data.as_of_date;
        existing.document = data.document;
        existing.note = data.note;
        existing.request_key = requestKey;
        existing.updated_by = options.actor ?? null;
        return repo.save(existing);
      }

      const created = repo.create({
        customer_id: customer.id,
        code: buildCustomerOpeningCode(customer.id),
        amount: data.amount,
        as_of_date: data.as_of_date,
        document: data.document,
        note: data.note,
        request_key: requestKey,
        created_by: options.actor ?? null,
        updated_by: options.actor ?? null,
      });
      return repo.save(created);
    });
  }

  async remove(customerId: number) {
    return this.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CustomerOpeningBalance);
      const existing = await repo.findOne({
        where: { customer_id: Number(customerId) },
        lock: { mode: 'pessimistic_write' },
      });
      if (!existing) {
        throw new NotFoundException('Khách hàng chưa có công nợ đầu kỳ');
      }
      await this.assertPeriodOpen(manager, toDateOnly(existing.as_of_date));
      const paid = await this.getPaidAmount(manager, existing.code);
      if (paid > 0) {
        throw new BadRequestException(
          `Khoản đầu kỳ ${existing.code} đã có phiếu thu, không thể xoá`,
        );
      }
      await repo.delete({ id: existing.id });
      return { success: true };
    });
  }

  /**
   * Nhập nhiều dòng (import Excel). Mỗi dòng chạy transaction riêng; khách trùng
   * trong cùng file bị báo lỗi thay vì ghi đè âm thầm.
   */
  async importRows(
    rows: Array<{ row: number; customer_code: string; amount: any; as_of_date: any; document?: any; note?: any }>,
    actor?: string | null,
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
        await this.upsert(
          customer.id,
          { amount: r.amount, as_of_date: r.as_of_date, document: r.document, note: r.note },
          { actor },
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
