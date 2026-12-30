import { todayVN } from '../common/business-date';
import { lockFinanceRow } from './finance-locks';
import { ACCOUNTING_PERIOD_LOCK_NAMESPACE } from '../common/advisory-lock-keys';
import { Between, In, LessThanOrEqual } from 'typeorm';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, Repository } from 'typeorm';
import {
  AccountingPeriod,
  AccountingPeriodStatus,
} from './entities/accounting-period.entity';
import { AccountingPeriodReconciliation } from './entities/accounting-period-reconciliation.entity';
import { CashAccountsService } from './cash-accounts.service';
import { Transaction } from './transaction.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { isCashFlowTransaction, UNCLASSIFIED_ACCOUNT_CODE } from './cash-account.utils';
import { COD_NOTE_PREFIX, isOrderReceipt, matchesLegacyCodReceipt, receiptCodes } from './order-payment';

export interface PeriodActor {
  id?: number;
  username?: string;
}

export interface ParsedPeriodKey {
  periodKey: string;
  year: number;
  month: number;
  dateFrom: string;
  dateTo: string;
}

export function parsePeriodKey(rawKey: string): ParsedPeriodKey {
  const key = String(rawKey || '').trim();
  const match = /^(\d{4})-(\d{2})$/.exec(key);
  if (!match) {
    throw new BadRequestException(
      'Mã kỳ kế toán không hợp lệ (định dạng chuẩn YYYY-MM, VD: 2026-12)',
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2000 || year > 2100 || month < 1 || month > 12) {
    throw new BadRequestException('Tháng/năm kỳ kế toán không hợp lệ');
  }
  const lastDay = new Date(year, month, 0).getDate();
  return {
    periodKey: `${year}-${String(month).padStart(2, '0')}`,
    year,
    month,
    dateFrom: `${year}-${String(month).padStart(2, '0')}-01`,
    dateTo: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function normalizeDateOnly(dateInput?: string | Date | null): string {
  if (dateInput == null || dateInput === '') {
    return todayVN();
  }
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      const [y, m, d] = trimmed.split('-').map(Number);
      const probe = new Date(Date.UTC(y, m - 1, d));
      if (
        probe.getUTCFullYear() !== y ||
        probe.getUTCMonth() + 1 !== m ||
        probe.getUTCDate() !== d
      ) {
        throw new BadRequestException(`Ngày giao dịch không hợp lệ: ${trimmed}`);
      }
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`Ngày giao dịch không hợp lệ: ${trimmed}`);
    }
    return todayVN(parsed);
  }
  if (dateInput instanceof Date) {
    if (Number.isNaN(dateInput.getTime())) {
      throw new BadRequestException('Ngày giao dịch không hợp lệ');
    }
    return todayVN(dateInput);
  }
  throw new BadRequestException('Ngày giao dịch không hợp lệ');
}

export function getNextMonthFirstDate(periodKey: string): string {
  const { year, month } = parsePeriodKey(periodKey);
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
}

@Injectable()
export class AccountingPeriodService {
  constructor(
    @InjectRepository(AccountingPeriod)
    private readonly periodRepo: Repository<AccountingPeriod>,
    @InjectRepository(AccountingPeriodReconciliation)
    private readonly reconRepo: Repository<AccountingPeriodReconciliation>,
    @InjectRepository(Transaction)
    private readonly transRepo: Repository<Transaction>,
    // Two-way dependency with CashAccountsService: without forwardRef Nest
    // resolved this optional parameter to undefined, so period details had no cash accounts.
    @Optional()
    @Inject(forwardRef(() => CashAccountsService))
    private readonly cashAccountsService?: CashAccountsService,
    @Optional()
    @InjectRepository(ActivityLog)
    private readonly activityLogRepo?: Repository<ActivityLog>,
  ) {}

  private async acquirePeriodCoordinatorLock(
    manager: EntityManager | undefined,
    mode: 'shared' | 'exclusive',
  ): Promise<void> {
    if (!manager || typeof manager.query !== 'function') return;
    const dbType = (manager as any)?.connection?.options?.type;
    if (dbType && dbType !== 'postgres') return;
    const lockFn =
      mode === 'exclusive'
        ? 'pg_advisory_xact_lock'
        : 'pg_advisory_xact_lock_shared';
    await manager.query(
      `SELECT ${lockFn}($1::int4, hashtext(current_schema() || ':' || $2))`,
      [ACCOUNTING_PERIOD_LOCK_NAMESPACE, 'accounting_periods'],
    );
  }

  private async lockAllPeriodsOrdered(
    manager: EntityManager,
  ): Promise<AccountingPeriod[]> {
    const periodRepo = manager.getRepository(AccountingPeriod);
    const rows = await periodRepo.find({
      order: { period_key: 'ASC' },
      lock: { mode: 'pessimistic_write' },
    });
    return [...rows].sort((a, b) => a.period_key.localeCompare(b.period_key));
  }

  private async getOrEnsurePeriodForLock(
    periodKey: string,
    manager?: EntityManager,
  ): Promise<AccountingPeriod> {
    const parsed = parsePeriodKey(periodKey);
    const repo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;

    let existing = await this.findPeriodWithOptionalLock(parsed.periodKey, manager);
    if (!existing) {
      existing = await repo.save(
        repo.create({
          period_key: parsed.periodKey,
          year: parsed.year,
          month: parsed.month,
          status: 'OPEN',
        }),
      );
    }
    return existing;
  }

  private async findPeriodWithOptionalLock(
    periodKey: string,
    manager?: EntityManager,
  ): Promise<AccountingPeriod | null> {
    const parsed = parsePeriodKey(periodKey);
    const repo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;

    if (manager && typeof manager.query === 'function') {
      await manager.query(
        `INSERT INTO "accounting_periods" ("period_key", "year", "month", "status") VALUES ($1, $2, $3, 'OPEN') ON CONFLICT ("period_key") DO NOTHING`,
        [parsed.periodKey, parsed.year, parsed.month],
      );
      return lockFinanceRow(repo, { period_key: parsed.periodKey });
    }

    return lockFinanceRow(repo, { period_key: parsed.periodKey }, !!manager);
  }

  /**
   * Kiểm tra ngày giao dịch không thuộc kỳ đã khóa.
   * Khi gọi trong EntityManager transaction, đồng bộ khóa dòng `accounting_periods`
   * để tránh race condition giữa ghi giao dịch và khóa kỳ.
   */
  async assertPeriodsOpen(dates: (string | Date | null | undefined)[], manager?: EntityManager) {
    const assertOpen = await this.lockPeriodsForDates(dates, manager);
    assertOpen();
  }

  async lockPeriodsForDates(dates: (string | Date | null | undefined)[], manager?: EntityManager) {
    await this.acquirePeriodCoordinatorLock(manager, 'shared');
    const byMonth = new Map<string, string>();
    for (const input of dates) {
      if (input == null) continue;
      const date = normalizeDateOnly(input);
      byMonth.set(date.slice(0, 7), date);
    }
    const checks: Array<() => void> = [];
    for (const date of [...byMonth.values()].sort()) checks.push(await this.lockPeriodForDate(date, manager));
    return () => checks.forEach(check => check());
  }

  async preparePeriodReadCheck(manager?: EntityManager) {
    // Acquire before locking the document. Finance writes lock period rows before document rows.
    await this.acquirePeriodCoordinatorLock(manager, 'shared');
    return async (dates: string[], contextLabel: string) => {
      if (!dates.length) return;
      const repo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;
      const locked = await repo.find({ where: { status: 'LOCKED' }, order: { period_key: 'ASC' } });
      for (const date of new Set(dates)) {
        const dateStr = normalizeDateOnly(date);
        const month = dateStr.slice(0, 7);
        this.assertOpenPeriod(
          locked.find(period => period.period_key === month) ?? null,
          dateStr,
          { contextLabel },
          locked.find(period => period.period_key > month),
        );
      }
    };
  }

  async lockPeriodForDate(date: string, manager?: EntityManager) {
    await this.acquirePeriodCoordinatorLock(manager, 'shared');
    const periodKey = date.slice(0, 7);
    const repo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;
    const period = await this.findPeriodWithOptionalLock(periodKey, manager);
    const lockedPeriods = await repo.find({ where: { status: 'LOCKED' } });
    const laterLocked = lockedPeriods
      .filter((p) => p.period_key > periodKey)
      .sort((a, b) => a.period_key.localeCompare(b.period_key))[0];
    return (options?: { contextLabel?: string }) =>
      this.assertOpenPeriod(period, date, options, laterLocked);
  }

  async assertPeriodOpenForDate(
    dateInput?: string | Date | null,
    manager?: EntityManager,
    options?: { contextLabel?: string },
  ): Promise<string> {
    const dateStr = normalizeDateOnly(dateInput);
    const assertOpen = await this.lockPeriodForDate(dateStr, manager);
    return assertOpen(options);
  }

  private assertOpenPeriod(
    period: AccountingPeriod | null,
    dateStr: string,
    options?: { contextLabel?: string },
    laterLocked?: AccountingPeriod | null,
  ) {
    const periodKey = dateStr.slice(0, 7);
    if (period?.status === 'LOCKED') {
      const actionText = options?.contextLabel || 'ghi/sửa/xóa giao dịch';
      throw new BadRequestException(
        `Kỳ kế toán ${periodKey} đã khóa — không thể ${actionText} ngày ${dateStr}. Vui lòng lập bút toán điều chỉnh vào kỳ đang mở.`,
      );
    }
    if (laterLocked) {
      const actionText = options?.contextLabel || 'ghi/sửa/xóa giao dịch';
      throw new BadRequestException(
        `Kỳ kế toán ${periodKey} nằm trước kỳ ${laterLocked.period_key} đã khóa — không thể ${actionText} ngày ${dateStr}. Vui lòng lập bút toán điều chỉnh vào kỳ đang mở hoặc mở lại kỳ theo thứ tự.`,
      );
    }

    return dateStr;
  }

  /**
   * Dùng cho luồng tự động (ví dụ giá vốn xuất kho / NPL):
   * nếu `allowAutoAdjust = true` và ngày gốc rơi vào kỳ đã khóa,
   * tự động chuyển sang ngày đầu tiên của kỳ mở kế tiếp và trả về thông tin kỳ gốc để ghi chú vết.
   */
  async resolveOpenAccountingDate(
    desiredDateInput?: string | Date | null,
    manager?: EntityManager,
    options?: { allowAutoAdjust?: boolean; contextLabel?: string },
  ): Promise<{
    date: string;
    adjustedFromDate: string | null;
    adjustedFromPeriod: string | null;
  }> {
    const desiredDate = normalizeDateOnly(desiredDateInput);
    if (!options?.allowAutoAdjust) {
      await this.assertPeriodOpenForDate(desiredDate, manager, options);
      return {
        date: desiredDate,
        adjustedFromDate: null,
        adjustedFromPeriod: null,
      };
    }

    await this.acquirePeriodCoordinatorLock(manager, 'shared');
    const repo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;
    const lockedPeriods = await repo.find({ where: { status: 'LOCKED' } });
    let candidate = desiredDate;
    for (let i = 0; i < 24; i += 1) {
      const periodKey = candidate.slice(0, 7);
      const period = await this.findPeriodWithOptionalLock(periodKey, manager);
      const hasLaterLocked = lockedPeriods.some((p) => p.period_key > periodKey);
      if ((!period || period.status !== 'LOCKED') && !hasLaterLocked) {
        const wasAdjusted = candidate !== desiredDate;
        return {
          date: candidate,
          adjustedFromDate: wasAdjusted ? desiredDate : null,
          adjustedFromPeriod: wasAdjusted ? desiredDate.slice(0, 7) : null,
        };
      }
      candidate = getNextMonthFirstDate(periodKey);
    }

    throw new BadRequestException(
      `Không tìm thấy kỳ kế toán đang mở trong 24 tháng tiếp theo kể từ ngày ${desiredDate}.`,
    );
  }

  private async recordAudit(
    action: string,
    description: string,
    actor?: PeriodActor,
    entityId?: string,
    details?: any,
    manager?: EntityManager,
  ) {
    const repo = manager?.getRepository(ActivityLog) ?? this.activityLogRepo;
    if (!repo) return null;
    const entry = repo.create({
      module: 'FINANCE',
      action,
      description,
      user_id: actor?.id ?? undefined,
      username: actor?.username ?? 'system',
      full_name: actor?.username ?? 'system',
      entity_id: entityId ?? undefined,
      details: details ?? undefined,
    } as Partial<ActivityLog>);
    return repo.save(entry);
  }

  async listPeriods(year?: number) {
    const targetYear =
      year && Number.isInteger(Number(year)) && Number(year) >= 2000
        ? Number(year)
        : Number(todayVN().slice(0, 4));

    // Có truyền year: chỉ đọc kỳ của năm đó (trước đây đọc hết rồi lọc sau).
    const rows = await this.periodRepo.find({
      ...(year ? { where: { year: targetYear } } : {}),
      order: { period_key: 'DESC' },
    });
    const byKey = new Map<string, AccountingPeriod>();
    for (const r of rows) byKey.set(r.period_key, r);

    const reconQb = this.reconRepo.createQueryBuilder('r');
    if (year) reconQb.innerJoin('r.period', 'p', 'p.year = :targetYear', { targetYear });
    const reconCounts = await reconQb
      .select('r.period_id', 'period_id')
      .addSelect('COUNT(*)', 'total_rows')
      .addSelect(
        'SUM(CASE WHEN r.actual_closing_balance IS NOT NULL AND ABS(COALESCE(r.difference_amount, 0)) > 0.01 THEN 1 ELSE 0 END)',
        'diff_rows',
      )
      .groupBy('r.period_id')
      .getRawMany();

    const reconMap = new Map<number, { total_rows: number; diff_rows: number }>();
    for (const row of reconCounts) {
      reconMap.set(Number(row.period_id), {
        total_rows: Number(row.total_rows || 0),
        diff_rows: Number(row.diff_rows || 0),
      });
    }

    const keys = new Set<string>();
    for (let m = 1; m <= 12; m += 1) {
      keys.add(`${targetYear}-${String(m).padStart(2, '0')}`);
    }
    for (const r of rows) {
      if (!year || r.year === targetYear) {
        keys.add(r.period_key);
      }
    }

    const sortedKeys = Array.from(keys).sort((a, b) => (a < b ? 1 : -1));
    return sortedKeys.map((key) => {
      const parsed = parsePeriodKey(key);
      const existing = byKey.get(key);
      const reconStats = existing ? reconMap.get(existing.id) : undefined;
      return {
        id: existing?.id ?? null,
        period_key: parsed.periodKey,
        year: parsed.year,
        month: parsed.month,
        status: (existing?.status || 'OPEN') as AccountingPeriodStatus,
        locked_at: existing?.locked_at ?? null,
        locked_by: existing?.locked_by ?? null,
        lock_note: existing?.lock_note ?? null,
        reopened_at: existing?.reopened_at ?? null,
        reopened_by: existing?.reopened_by ?? null,
        reopen_reason: existing?.reopen_reason ?? null,
        reconciled_accounts_count: reconStats?.total_rows ?? 0,
        diff_accounts_count: reconStats?.diff_rows ?? 0,
      };
    });
  }

  async getLedgerSnapshots(month: string, manager?: EntityManager) {
    const periods = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;
    const reconciliations = manager?.getRepository(AccountingPeriodReconciliation) ?? this.reconRepo;
    const locked = await periods.find({
      where: { status: 'LOCKED', period_key: LessThanOrEqual(month) },
      order: { period_key: 'DESC' },
    });
    return Promise.all(locked.map(async period => ({
      month: period.period_key,
      accounts: period.ledger_snapshot,
      legacy: period.ledger_snapshot ? [] : await reconciliations.find({ where: { period_id: period.id } }),
    })));
  }

  async getPeriodDetail(periodKey: string, manager?: EntityManager, onLedger?: (accounts: AccountingPeriod['ledger_snapshot']) => void) {
    const parsed = parsePeriodKey(periodKey);
    const periodRepo = manager?.getRepository(AccountingPeriod) ?? this.periodRepo;
    const reconRepo =
      manager?.getRepository(AccountingPeriodReconciliation) ?? this.reconRepo;
    const transRepo = manager?.getRepository(Transaction) ?? this.transRepo;

    const existing = await periodRepo.findOne({
      where: { period_key: parsed.periodKey },
    });

    const ledger = this.cashAccountsService
      ? await this.cashAccountsService.getLedger(
          { month: parsed.periodKey, includeUnclassified: true },
          manager,
        )
      : {
          period: parsed,
          accounts: [],
          totals: {
            opening_balance: 0,
            inflow: 0,
            outflow: 0,
            net_change: 0,
            closing_balance: 0,
            transaction_count: 0,
            draft_inflow: 0,
            draft_outflow: 0,
          },
          transactions: [],
        };

    onLedger?.(ledger.accounts);
    const savedRecons = existing
      ? await reconRepo.find({ where: { period_id: existing.id } })
      : [];
    const reconByAccountId = new Map<number, AccountingPeriodReconciliation>();
    for (const r of savedRecons) reconByAccountId.set(r.cash_account_id, r);

    // GOLIVE-FIX19: chỉ tải giao dịch trong kỳ (vòng lặp bên dưới vẫn lọc đúng khoảng ngày).
    const periodTxs = await transRepo.find({
      where: { date: Between(parsed.dateFrom, parsed.dateTo) },
      relations: ['cash_account'],
      order: { date: 'ASC', id: 'ASC' },
    });

    const unclassifiedAcc = (ledger.accounts || []).find(
      (a: any) =>
        a.code === UNCLASSIFIED_ACCOUNT_CODE || a.type === 'UNCLASSIFIED',
    );
    const unclassifiedAccountId = unclassifiedAcc?.account_id ?? null;

    let draftCashCount = 0;
    let unclassifiedCashCount = 0;
    for (const t of periodTxs) {
      if (!isCashFlowTransaction(t)) continue;
      const d = String(t.date || '').slice(0, 10);
      if (d < parsed.dateFrom || d > parsed.dateTo) continue;
      if (t.status === 'DRAFT') {
        draftCashCount += 1;
      } else if (t.status === 'COMPLETED') {
        const isUnclass =
          t.cash_account_id == null ||
          (unclassifiedAccountId != null &&
            Number(t.cash_account_id) === Number(unclassifiedAccountId)) ||
          t.cash_account?.code === UNCLASSIFIED_ACCOUNT_CODE ||
          t.cash_account?.type === 'UNCLASSIFIED';
        if (isUnclass) unclassifiedCashCount += 1;
      }
    }

    let diffCount = 0;
    let missingActualCount = 0;

    const accounts = (ledger.accounts || []).map((acc: any) => {
      const recon = reconByAccountId.get(acc.account_id);
      const frozen = existing?.status === 'LOCKED' ? recon : undefined;
      const bookOpening = Number(frozen?.book_opening_balance ?? acc.opening_balance ?? 0);
      const bookInflow = Number(frozen?.book_inflow ?? acc.inflow ?? 0);
      const bookOutflow = Number(frozen?.book_outflow ?? acc.outflow ?? 0);
      const bookClosing = Number(frozen?.book_closing_balance ?? acc.closing_balance ?? 0);
      const actualClosing =
        recon?.actual_closing_balance != null
          ? Number(recon.actual_closing_balance)
          : null;
      const diff = actualClosing != null ? actualClosing - bookClosing : null;

      const requiresActual =
        !acc.is_system &&
        acc.is_active &&
        (Number(acc.transaction_count || 0) > 0 ||
          Math.abs(bookOpening) > 0.01 ||
          Math.abs(bookClosing) > 0.01);

      if (diff != null && Math.abs(diff) > 0.01) {
        diffCount += 1;
      }
      if (requiresActual && actualClosing == null) {
        missingActualCount += 1;
      }

      return {
        cash_account_id: acc.account_id,
        code: acc.code,
        name: acc.name,
        type: acc.type,
        bank_name: acc.bank_name,
        account_number_masked: acc.account_number_masked,
        is_system: Boolean(acc.is_system),
        is_active: acc.is_active !== false,
        transaction_count: Number(acc.transaction_count || 0),
        requires_reconciliation: requiresActual,
        book_opening_balance: bookOpening,
        book_inflow: bookInflow,
        book_outflow: bookOutflow,
        book_closing_balance: bookClosing,
        actual_closing_balance: actualClosing,
        difference_amount: diff,
        note: recon?.note ?? null,
        reconciled_by: recon?.reconciled_by ?? null,
        reconciled_at: recon?.reconciled_at ?? null,
      };
    });

    return {
      period: {
        id: existing?.id ?? null,
        period_key: parsed.periodKey,
        year: parsed.year,
        month: parsed.month,
        date_from: parsed.dateFrom,
        date_to: parsed.dateTo,
        status: (existing?.status || 'OPEN') as AccountingPeriodStatus,
        locked_at: existing?.locked_at ?? null,
        locked_by: existing?.locked_by ?? null,
        lock_note: existing?.lock_note ?? null,
        reopened_at: existing?.reopened_at ?? null,
        reopened_by: existing?.reopened_by ?? null,
        reopen_reason: existing?.reopen_reason ?? null,
      },
      totals: ledger.totals,
      accounts,
      checks: {
        draft_cash_count: draftCashCount,
        unclassified_cash_count: unclassifiedCashCount,
        diff_count: diffCount,
        missing_actual_count: missingActualCount,
        can_lock:
          (existing?.status || 'OPEN') === 'OPEN' &&
          unclassifiedCashCount === 0 &&
          diffCount === 0 &&
          missingActualCount === 0,
      },
    };
  }

  async saveReconciliation(
    periodKey: string,
    body: {
      items: Array<{
        cash_account_id: number;
        actual_closing_balance?: number | null;
        note?: string | null;
      }>;
    },
    actor?: PeriodActor,
  ) {
    const parsed = parsePeriodKey(periodKey);
    const items = Array.isArray(body?.items) ? body.items : [];
    if (items.length === 0) {
      throw new BadRequestException('Danh sách đối chiếu tài khoản trống');
    }

    await this.periodRepo.manager.transaction(async (manager) => {
      await this.acquirePeriodCoordinatorLock(manager, 'exclusive');
      const period = await this.getOrEnsurePeriodForLock(
        parsed.periodKey,
        manager,
      );
      if (period.status === 'LOCKED') {
        throw new BadRequestException(
          `Kỳ ${parsed.periodKey} đã khóa — không thể cập nhật đối chiếu. Vui lòng mở lại kỳ trước nếu cần chỉnh sửa.`,
        );
      }

      const detail = await this.getPeriodDetail(parsed.periodKey, manager);
      const bookByAccountId = new Map<number, any>();
      for (const acc of detail.accounts) {
        bookByAccountId.set(acc.cash_account_id, acc);
      }

      const reconRepo = manager.getRepository(AccountingPeriodReconciliation);
      const now = new Date();

      for (const item of items) {
        const accountId = Number(item.cash_account_id);
        const bookAcc = bookByAccountId.get(accountId);
        if (!bookAcc) {
          throw new NotFoundException(
            `Không tìm thấy tài khoản quỹ #${accountId} trong kỳ ${parsed.periodKey}`,
          );
        }

        const hasActual =
          item.actual_closing_balance !== undefined &&
          item.actual_closing_balance !== null &&
          String(item.actual_closing_balance) !== '';
        const actualVal = hasActual ? Number(item.actual_closing_balance) : null;
        if (actualVal !== null && !Number.isFinite(actualVal)) {
          throw new BadRequestException(
            `Số kiểm thực tế không hợp lệ cho tài khoản "${bookAcc.name}"`,
          );
        }

        const diffVal =
          actualVal !== null ? actualVal - Number(bookAcc.book_closing_balance) : null;

        let recon = await reconRepo.findOne({
          where: { period_id: period.id, cash_account_id: accountId },
        });
        if (!recon) {
          recon = reconRepo.create({
            period_id: period.id,
            cash_account_id: accountId,
          });
        }
        recon.book_opening_balance = bookAcc.book_opening_balance;
        recon.book_inflow = bookAcc.book_inflow;
        recon.book_outflow = bookAcc.book_outflow;
        recon.book_closing_balance = bookAcc.book_closing_balance;
        recon.actual_closing_balance = actualVal;
        recon.difference_amount = diffVal;
        recon.note = item.note ? String(item.note).trim() : null;
        recon.reconciled_by = actor?.username || null;
        recon.reconciled_at = now;
        await reconRepo.save(recon);
      }

      await this.recordAudit(
        'SAVE_PERIOD_RECONCILIATION',
        `Lưu đối chiếu kỳ ${parsed.periodKey} (${items.length} tài khoản)`,
        actor,
        parsed.periodKey,
        { period_key: parsed.periodKey, items_count: items.length },
        manager,
      );
    });

    return this.getPeriodDetail(parsed.periodKey);
  }

  async lockPeriod(
    periodKey: string,
    body?: { note?: string },
    actor?: PeriodActor,
  ) {
    const parsed = parsePeriodKey(periodKey);

    await this.periodRepo.manager.transaction(async (manager) => {
      await this.acquirePeriodCoordinatorLock(manager, 'exclusive');
      const periodRepo = manager.getRepository(AccountingPeriod);
      const reconRepo = manager.getRepository(AccountingPeriodReconciliation);

      const period = await this.getOrEnsurePeriodForLock(
        parsed.periodKey,
        manager,
      );
      if (period.status === 'LOCKED') {
        throw new BadRequestException(
          `Kỳ kế toán ${parsed.periodKey} đã được khóa trước đó.`,
        );
      }

      const allPeriods = await this.lockAllPeriodsOrdered(manager);
      const txRepo = manager.getRepository(Transaction);
      const draftCandidates = await txRepo.find({
        where: { status: 'DRAFT', type: 'INCOME', date: LessThanOrEqual(parsed.dateTo) },
        select: [
          'id',
          'date',
          'type',
          'status',
          'amount',
          'reference_type',
          'reference_code',
          'allocations',
          'is_external_order',
          'customer_opening_balance_id',
          'cod_tracking_code',
          'description',
          'payment_return_reason',
        ],
        order: { date: 'ASC', id: 'ASC' },
      });
      const legacyCodes = [...new Set((draftCandidates || [])
        .filter(tx => isOrderReceipt(tx) && tx.reference_code && tx.description?.trim().startsWith(COD_NOTE_PREFIX))
        .map(tx => tx.reference_code))];
      const orders = legacyCodes.length ? await manager.getRepository<any>('SalesOrder').find({
        where: { order_code: In(legacyCodes) },
        select: ['id', 'order_code', 'tracking_code', 'shipping_carrier'],
      }) : [];
      // Webhook GHTK lấy mã từ phiếu giao hàng. Một đơn có thể giao nhiều lần.
      const deliveries = orders.length ? await manager.getRepository<any>('SalesDelivery').find({
        where: { order_id: In(orders.map(o => o.id)) },
        select: ['order_id', 'tracking_code', 'shipping_carrier'],
      }) : [];
      const orderCodes = new Map<number, string>(orders.map(o => [o.id, o.order_code]));
      const tracking = new Map<string, string[]>();
      function addTracking(code: string, row: { tracking_code?: string; shipping_carrier?: string }) {
        if (!code || !row.tracking_code || (row.shipping_carrier && row.shipping_carrier.toUpperCase() !== 'GHTK')) return;
        const codes = tracking.get(code) ?? [];
        codes.push(row.tracking_code);
        tracking.set(code, codes);
      }
      for (const order of orders) addTracking(order.order_code, order);
      for (const delivery of deliveries) addTracking(orderCodes.get(delivery.order_id), delivery);
      const isLegacyCod = (tx: Transaction) =>
        tracking.get(tx.reference_code)?.some(code => matchesLegacyCodReceipt(tx, tx.reference_code, code)) &&
        (tx.allocations == null || (Array.isArray(tx.allocations) &&
          tx.allocations.every(a => a?.refCode === tx.reference_code && !a?.poCode)));
      const pendingOrderReceipts = (draftCandidates || [])
        .map((tx) => {
          const dateStr = typeof tx.date === 'string'
            ? tx.date.slice(0, 10)
            : normalizeDateOnly(tx.date as any);
          return { tx, dateStr };
        })
        .filter(({ tx, dateStr }) =>
          tx?.status === 'DRAFT' &&
          isOrderReceipt(tx) &&
          !isLegacyCod(tx) &&
          /^\d{4}-\d{2}-\d{2}$/.test(dateStr) &&
          dateStr <= parsed.dateTo,
        )
        .sort((a, b) =>
          a.dateStr !== b.dateStr
            ? a.dateStr.localeCompare(b.dateStr)
            : Number(a.tx.id || 0) - Number(b.tx.id || 0),
        );
      if (pendingOrderReceipts.length > 0) {
        const total = pendingOrderReceipts.length;
        const items = pendingOrderReceipts.slice(0, 20).map(({ tx, dateStr }) => {
          const orderCodes = [
            ...new Set([
              ...receiptCodes(tx),
              ...(Array.isArray(tx.allocations) ? tx.allocations.map((a) => a?.poCode) : []),
            ].filter(Boolean)),
          ];
          return {
            id: Number(tx.id),
            order_code: orderCodes.join(', '),
            date: dateStr,
            amount: Number(tx.amount || 0),
          };
        });
        throw new BadRequestException({
          statusCode: 400,
          code: 'PENDING_SALES_RECEIPTS_EXIST',
          message: `Không thể khóa kỳ ${parsed.periodKey}: còn ${total} khoản thu đơn bán đang chờ xác nhận hoặc bị trả lại (có ngày thuộc kỳ ${parsed.periodKey} hoặc trước đó). Vui lòng xác nhận hoặc xử lý xong trước khi khóa kỳ.`,
          total,
          items,
        });
      }
      const openEarlierPeriods = allPeriods
        .filter((p) => p.period_key < parsed.periodKey && p.status !== 'LOCKED')
        .map((p) => p.period_key)
        .sort();
      if (openEarlierPeriods.length > 0) {
        throw new BadRequestException(
          `Không thể khóa kỳ ${parsed.periodKey}: kỳ trước đó (${openEarlierPeriods.join(', ')}) vẫn đang mở. Vui lòng khóa tuần tự từ kỳ cũ nhất.`,
        );
      }
      const lockedKeys = new Set(
        allPeriods.filter((p) => p.status === 'LOCKED').map((p) => p.period_key),
      );
      const allTxs = await manager.getRepository(Transaction).find({ select: ['id', 'date'] });
      const openEarlierTxMonths = [
        ...new Set(
          allTxs
            .map((tx) => String(tx.date || '').slice(0, 7))
            .filter((monthKey) => /^\d{4}-\d{2}$/.test(monthKey) && monthKey < parsed.periodKey && !lockedKeys.has(monthKey)),
        ),
      ].sort();
      if (openEarlierTxMonths.length > 0) {
        throw new BadRequestException(
          `Không thể khóa kỳ ${parsed.periodKey}: có giao dịch ở kỳ trước (${openEarlierTxMonths.join(', ')}) chưa được khóa. Vui lòng khóa tuần tự từ kỳ cũ nhất.`,
        );
      }

      const detail = await this.getPeriodDetail(parsed.periodKey, manager, accounts => {
        period.ledger_snapshot = accounts;
      });

      if (detail.checks.unclassified_cash_count > 0) {
        throw new BadRequestException(
          `Không thể khóa kỳ ${parsed.periodKey}: còn ${detail.checks.unclassified_cash_count} giao dịch dòng tiền chưa phân loại tài khoản.`,
        );
      }

      for (const acc of detail.accounts) {
        if (acc.requires_reconciliation && acc.actual_closing_balance === null) {
          throw new BadRequestException(
            `Không thể khóa kỳ ${parsed.periodKey}: tài khoản "${acc.name}" chưa nhập số kiểm thực tế.`,
          );
        }
        if (
          acc.difference_amount !== null &&
          Math.abs(acc.difference_amount) > 0.01
        ) {
          throw new BadRequestException(
            `Không thể khóa kỳ ${parsed.periodKey}: tài khoản "${acc.name}" còn chênh lệch ${acc.difference_amount.toLocaleString()}đ giữa số sổ và số kiểm. Vui lòng lập bút toán điều chỉnh hoặc cập nhật đối chiếu trước khi khóa.`,
          );
        }
      }

      // Refresh book snapshots in reconciliation table at lock moment
      for (const acc of detail.accounts) {
        if (acc.is_system) continue;
        let recon = await reconRepo.findOne({
          where: { period_id: period.id, cash_account_id: acc.cash_account_id },
        });
        if (!recon) {
          recon = reconRepo.create({
            period_id: period.id,
            cash_account_id: acc.cash_account_id,
            actual_closing_balance: acc.actual_closing_balance,
            note: acc.note,
          });
        }
        recon.book_opening_balance = acc.book_opening_balance;
        recon.book_inflow = acc.book_inflow;
        recon.book_outflow = acc.book_outflow;
        recon.book_closing_balance = acc.book_closing_balance;
        recon.difference_amount =
          recon.actual_closing_balance != null
            ? Number(recon.actual_closing_balance) - acc.book_closing_balance
            : null;
        await reconRepo.save(recon);
      }

      period.status = 'LOCKED';
      period.locked_at = new Date();
      period.locked_by = actor?.username || null;
      period.locked_by_id = actor?.id ?? null;
      period.lock_note = body?.note ? String(body.note).trim() : null;
      await periodRepo.save(period);

      await this.recordAudit(
        'LOCK_ACCOUNTING_PERIOD',
        `Khóa kỳ kế toán ${parsed.periodKey}${period.lock_note ? ` — ${period.lock_note}` : ''}`,
        actor,
        parsed.periodKey,
        {
          period_key: parsed.periodKey,
          lock_note: period.lock_note,
          totals: detail.totals,
        },
        manager,
      );
    });

    return this.getPeriodDetail(parsed.periodKey);
  }

  async reopenPeriod(
    periodKey: string,
    body: { reason?: string },
    actor?: PeriodActor,
  ) {
    const parsed = parsePeriodKey(periodKey);
    const reason = body?.reason ? String(body.reason).trim() : '';
    if (!reason) {
      throw new BadRequestException(
        'Vui lòng nhập lý do mở lại kỳ kế toán đã khóa.',
      );
    }

    await this.periodRepo.manager.transaction(async (manager) => {
      await this.acquirePeriodCoordinatorLock(manager, 'exclusive');
      await this.lockAllPeriodsOrdered(manager);
      const periodRepo = manager.getRepository(AccountingPeriod);
      const period = await this.findPeriodWithOptionalLock(
        parsed.periodKey,
        manager,
      );

      if (!period || period.status !== 'LOCKED') {
        throw new BadRequestException(
          `Kỳ kế toán ${parsed.periodKey} hiện đang mở, không cần mở lại.`,
        );
      }

      const lockedPeriods = await periodRepo.find({ where: { status: 'LOCKED' } });
      const laterLockedKeys = lockedPeriods
        .filter((p) => p.period_key > parsed.periodKey)
        .map((p) => p.period_key)
        .sort();
      if (laterLockedKeys.length > 0) {
        throw new BadRequestException(
          `Không thể mở lại kỳ kế toán ${parsed.periodKey} khi kỳ sau (${laterLockedKeys.join(', ')}) vẫn đang khóa. Vui lòng mở lại từ kỳ khóa mới nhất trước.`,
        );
      }

      const prevLockedBy = period.locked_by;
      const prevLockedAt = period.locked_at;

      period.status = 'OPEN';
      period.reopened_at = new Date();
      period.reopened_by = actor?.username || null;
      period.reopened_by_id = actor?.id ?? null;
      period.reopen_reason = reason;
      await periodRepo.save(period);

      await this.recordAudit(
        'REOPEN_ACCOUNTING_PERIOD',
        `Mở lại kỳ kế toán ${parsed.periodKey} — Lý do: ${reason}`,
        actor,
        parsed.periodKey,
        {
          period_key: parsed.periodKey,
          reason,
          previous_locked_by: prevLockedBy,
          previous_locked_at: prevLockedAt,
        },
        manager,
      );
    });

    return this.getPeriodDetail(parsed.periodKey);
  }

  async getAuditLogs(periodKey?: string, limit = 50) {
    if (!this.activityLogRepo) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const where: any = { module: 'FINANCE' };
    if (periodKey) {
      where.entity_id = parsePeriodKey(periodKey).periodKey;
    }
    const rows = await this.activityLogRepo.find({
      where,
      order: { timestamp: 'DESC' },
      take: safeLimit,
    });
    return rows.filter((r) =>
      [
        'LOCK_ACCOUNTING_PERIOD',
        'REOPEN_ACCOUNTING_PERIOD',
        'SAVE_PERIOD_RECONCILIATION',
      ].includes(r.action),
    );
  }
}
