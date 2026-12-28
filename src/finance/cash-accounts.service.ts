import { monthBoundsVN, todayVN } from '../common/business-date';
import { PeriodBalanceSummary } from './cash-account.utils';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { And, Between, EntityManager, In, LessThan, LessThanOrEqual, MoreThanOrEqual, Repository } from 'typeorm';
import { firstDayOfNextMonth, isLedgerMonthKey, isSqlComparableDate } from './ledger-window.util';
import { CashAccount } from './entities/cash-account.entity';
import { AccountingPeriodReconciliation } from './entities/accounting-period-reconciliation.entity';
import { Transaction } from './transaction.entity';
import { ActivityLog } from '../system/entities/activity-log.entity';
import { SystemService } from '../system/system.service';
import { AccountingPeriodService } from './accounting-periods.service';
import { lockFinanceRow } from './finance-locks';
import {
  CashAccountType,
  FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS,
  SafeCashAccountDto,
  UNCLASSIFIED_ACCOUNT_CODE,
  buildCashFlowSqlCondition,
  computePeriodBalances,
  isCashFlowTransaction,
  sanitizeCsvCell,
  toSafeCashAccountDto,
} from './cash-account.utils';

export interface CashAccountActor {
  id?: number;
  userId?: number;
  username?: string;
  full_name?: string;
}

export interface LedgerQuery {
  accountId?: number;
  month?: string;
  dateFrom?: string;
  dateTo?: string;
  includeUnclassified?: boolean;
}

interface UnclassifiedQuery {
  type?: string;
  status?: string;
  month?: string;
  search?: string;
}

@Injectable()
export class CashAccountsService {
  constructor(
    @InjectRepository(CashAccount)
    private readonly accountRepo: Repository<CashAccount>,
    @InjectRepository(Transaction)
    private readonly transRepo: Repository<Transaction>,
    @Optional()
    @InjectRepository(ActivityLog)
    private readonly activityLogRepo?: Repository<ActivityLog>,
    @Optional()
    @Inject(forwardRef(() => SystemService))
    private readonly systemService?: SystemService,
    @Optional()
    @Inject(forwardRef(() => AccountingPeriodService))
    private readonly accountingPeriodService?: AccountingPeriodService,
    @Optional()
    @InjectRepository(AccountingPeriodReconciliation)
    private readonly reconRepo?: Repository<AccountingPeriodReconciliation>,
  ) {}

  private async recordAudit(
    action: string,
    description: string,
    actor?: CashAccountActor,
    entityId?: string,
    details?: any,
    manager?: EntityManager,
  ) {
    const repo = manager
      ? manager.getRepository(ActivityLog)
      : this.activityLogRepo;
    if (!repo) return null;
    const log = repo.create({
      module: 'FINANCE',
      action,
      description,
      user_id: actor?.id ?? actor?.userId ?? undefined,
      username: actor?.username || 'System',
      full_name: actor?.full_name || actor?.username || 'System',
      entity_id: entityId,
      details,
    });
    return repo.save(log);
  }

  async getUnclassifiedAccount(
    manager?: EntityManager,
  ): Promise<CashAccount | null> {
    const repo = manager ? manager.getRepository(CashAccount) : this.accountRepo;
    return repo.findOne({ where: { code: UNCLASSIFIED_ACCOUNT_CODE } });
  }

  async findAll(filters?: {
    includeInactive?: boolean;
    includeSystem?: boolean;
    type?: string;
    q?: string;
  }): Promise<SafeCashAccountDto[]> {
    const all = await this.accountRepo.find({
      order: { is_system: 'ASC', sort_order: 'ASC', id: 'ASC' },
    });

    const term = filters?.q?.trim().toLowerCase();
    return all
      .filter((acc) => {
        if (!filters?.includeInactive && !acc.is_active) return false;
        if (filters?.includeSystem === false && acc.is_system) return false;
        if (filters?.type && filters.type !== 'ALL' && acc.type !== filters.type) {
          return false;
        }
        if (term) {
          const hay = `${acc.code} ${acc.name} ${acc.bank_name || ''}`.toLowerCase();
          if (!hay.includes(term)) return false;
        }
        return true;
      })
      .map((acc) => toSafeCashAccountDto(acc)!)
      .filter(Boolean);
  }

  async findOneSafe(id: number): Promise<SafeCashAccountDto> {
    const acc = await this.accountRepo.findOne({ where: { id } });
    if (!acc) {
      throw new NotFoundException(`Không tìm thấy quỹ/tài khoản #${id}`);
    }
    return toSafeCashAccountDto(acc)!;
  }

  async create(
    body: {
      code: string;
      name: string;
      type?: CashAccountType;
      bank_name?: string;
      account_number?: string;
      account_holder?: string;
      initial_balance?: number;
      is_active?: boolean;
      is_default?: boolean;
      sort_order?: number;
      note?: string;
    },
    actor?: CashAccountActor,
  ): Promise<SafeCashAccountDto> {
    const code = String(body.code || '')
      .trim()
      .toUpperCase();
    const name = String(body.name || '').trim();
    const type = (body.type || 'CASH') as CashAccountType;

    if (!code || !/^[A-Z0-9_-]{2,64}$/.test(code)) {
      throw new BadRequestException(
        'Mã tài khoản chỉ gồm chữ hoa, số, "_" hoặc "-" (2-64 ký tự)',
      );
    }
    if (code === UNCLASSIFIED_ACCOUNT_CODE || type === 'UNCLASSIFIED') {
      throw new BadRequestException(
        'Không thể tạo thêm tài khoản hệ thống "Chưa phân loại"',
      );
    }
    if (type !== 'CASH' && type !== 'BANK') {
      throw new BadRequestException('Loại tài khoản phải là CASH hoặc BANK');
    }
    if (!name) {
      throw new BadRequestException('Tên quỹ/tài khoản không được để trống');
    }

    const existing = await this.accountRepo.findOne({ where: { code } });
    if (existing) {
      throw new ConflictException(`Mã quỹ/tài khoản "${code}" đã tồn tại`);
    }

    const isDefault = Boolean(body.is_default);
    const isActive = body.is_active !== false;
    if (isDefault && !isActive) {
      throw new BadRequestException(
        'Tài khoản mặc định phải ở trạng thái đang hoạt động',
      );
    }

    const saved = await this.accountRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CashAccount);
      if (isDefault) {
        await repo
          .createQueryBuilder()
          .update(CashAccount)
          .set({ is_default: false })
          .where('is_default = :d', { d: true })
          .execute();
      }
      const entity = repo.create({
        code,
        name,
        type,
        bank_name: body.bank_name ? String(body.bank_name).trim() : null,
        account_number: body.account_number
          ? String(body.account_number).trim()
          : null,
        account_holder: body.account_holder
          ? String(body.account_holder).trim()
          : null,
        initial_balance: Number(body.initial_balance || 0),
        is_system: false,
        is_active: isActive,
        is_default: isDefault,
        sort_order: Number(body.sort_order ?? 100),
        note: body.note ? String(body.note).trim() : null,
        created_by: actor?.username || null,
        updated_by: actor?.username || null,
      });
      const created = await repo.save(entity);
      await this.recordAudit(
        'CREATE_CASH_ACCOUNT',
        `Tạo quỹ/tài khoản ${created.code} - ${created.name}`,
        actor,
        String(created.id),
        { code: created.code, name: created.name, type: created.type },
        manager,
      );
      return created;
    });

    if (isDefault && this.systemService) {
      await this.systemService.setValue(
        FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID,
        String(saved.id),
        'Default Finance Cash Account ID',
      );
    }

    return toSafeCashAccountDto(saved)!;
  }

  async update(
    id: number,
    body: {
      code?: string;
      name?: string;
      type?: CashAccountType;
      bank_name?: string | null;
      account_number?: string | null;
      clear_account_number?: boolean;
      account_holder?: string | null;
      initial_balance?: number;
      is_active?: boolean;
      is_default?: boolean;
      sort_order?: number;
      note?: string | null;
    },
    actor?: CashAccountActor,
  ): Promise<SafeCashAccountDto> {
    const existing = await this.accountRepo.findOne({ where: { id } });
    if (!existing) {
      throw new NotFoundException(`Không tìm thấy quỹ/tài khoản #${id}`);
    }

    if (body.code !== undefined && body.code.trim().toUpperCase() !== existing.code) {
      throw new BadRequestException('Không được thay đổi mã quỹ/tài khoản đã tạo');
    }

    if (existing.is_system) {
      if (body.is_active === false) {
        throw new BadRequestException('Không thể ngừng sử dụng tài khoản hệ thống');
      }
      if (body.is_default === true) {
        throw new BadRequestException(
          'Không thể đặt tài khoản "Chưa phân loại" làm mặc định',
        );
      }
      if (body.type !== undefined && body.type !== existing.type) {
        throw new BadRequestException('Không thể đổi loại tài khoản hệ thống');
      }
    }

    const nextType =
      body.type !== undefined ? body.type : existing.type;
    if (!existing.is_system && nextType !== 'CASH' && nextType !== 'BANK') {
      throw new BadRequestException('Loại tài khoản phải là CASH hoặc BANK');
    }

    const nextActive =
      body.is_active !== undefined ? Boolean(body.is_active) : existing.is_active;
    const nextDefault =
      body.is_default !== undefined ? Boolean(body.is_default) : existing.is_default;

    if (nextDefault && !nextActive) {
      throw new BadRequestException(
        'Không thể tắt hoạt động tài khoản đang đặt làm mặc định',
      );
    }
    if (!nextActive && existing.is_default && body.is_default !== false) {
      throw new BadRequestException(
        'Vui lòng chuyển tài khoản mặc định sang quỹ khác trước khi ngừng sử dụng',
      );
    }

    const nextName =
      body.name !== undefined ? String(body.name).trim() : existing.name;
    if (!nextName) {
      throw new BadRequestException('Tên quỹ/tài khoản không được để trống');
    }

    // Protect stored account_number against accidental overwrite by masked string or empty form input
    let nextAccountNumber = existing.account_number;
    if (body.clear_account_number) {
      nextAccountNumber = null;
    } else if (typeof body.account_number === 'string') {
      const trimmed = body.account_number.trim();
      if (trimmed && !trimmed.includes('*')) {
        nextAccountNumber = trimmed;
      }
    }

    const updated = await this.accountRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CashAccount);
      if (nextDefault && !existing.is_default) {
        await repo
          .createQueryBuilder()
          .update(CashAccount)
          .set({ is_default: false })
          .where('id <> :id AND is_default = :d', { id, d: true })
          .execute();
      }

      await repo.update(id, {
        name: nextName,
        type: nextType,
        bank_name:
          body.bank_name !== undefined
            ? body.bank_name
              ? String(body.bank_name).trim()
              : null
            : existing.bank_name,
        account_number: nextAccountNumber,
        account_holder:
          body.account_holder !== undefined
            ? body.account_holder
              ? String(body.account_holder).trim()
              : null
            : existing.account_holder,
        initial_balance:
          body.initial_balance !== undefined
            ? Number(body.initial_balance)
            : Number(existing.initial_balance || 0),
        is_active: nextActive,
        is_default: nextDefault,
        sort_order:
          body.sort_order !== undefined
            ? Number(body.sort_order)
            : existing.sort_order,
        note:
          body.note !== undefined
            ? body.note
              ? String(body.note).trim()
              : null
            : existing.note,
        updated_by: actor?.username || existing.updated_by,
      });

      const reloaded = await repo.findOne({ where: { id } });
      await this.recordAudit(
        'UPDATE_CASH_ACCOUNT',
        `Cập nhật quỹ/tài khoản ${existing.code}`,
        actor,
        String(id),
        {
          old: { name: existing.name, is_active: existing.is_active, is_default: existing.is_default },
          new: { name: nextName, is_active: nextActive, is_default: nextDefault },
        },
        manager,
      );
      return reloaded!;
    });

    if (nextDefault && this.systemService) {
      await this.systemService.setValue(
        FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID,
        String(id),
        'Default Finance Cash Account ID',
      );
    }

    return toSafeCashAccountDto(updated)!;
  }

  async setDefault(id: number, actor?: CashAccountActor): Promise<SafeCashAccountDto> {
    const account = await this.accountRepo.findOne({ where: { id } });
    if (!account) {
      throw new NotFoundException(`Không tìm thấy quỹ/tài khoản #${id}`);
    }
    if (account.is_system || account.type === 'UNCLASSIFIED') {
      throw new BadRequestException(
        'Không thể đặt tài khoản "Chưa phân loại" làm mặc định',
      );
    }
    if (!account.is_active) {
      throw new BadRequestException(
        'Chỉ có thể đặt tài khoản đang hoạt động làm mặc định',
      );
    }

    const updated = await this.accountRepo.manager.transaction(async (manager) => {
      const repo = manager.getRepository(CashAccount);
      await repo
        .createQueryBuilder()
        .update(CashAccount)
        .set({ is_default: false })
        .where('is_default = :d', { d: true })
        .execute();
      await repo.update(id, { is_default: true, updated_by: actor?.username || null });
      const reloaded = await repo.findOne({ where: { id } });
      await this.recordAudit(
        'SET_DEFAULT_CASH_ACCOUNT',
        `Đặt quỹ/tài khoản mặc định: ${account.code} - ${account.name}`,
        actor,
        String(id),
        { code: account.code, name: account.name },
        manager,
      );
      return reloaded!;
    });

    if (this.systemService) {
      await this.systemService.setValue(
        FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID,
        String(id),
        'Default Finance Cash Account ID',
      );
    }

    return toSafeCashAccountDto(updated)!;
  }

  async remove(id: number, actor?: CashAccountActor) {
    const run = async (manager?: EntityManager) => {
      const accountRepo = manager ? manager.getRepository(CashAccount) : this.accountRepo;
      const transRepo = manager ? manager.getRepository(Transaction) : this.transRepo;
      const reconRepo = manager
        ? manager.getRepository(AccountingPeriodReconciliation)
        : this.reconRepo;

      const account = await lockFinanceRow(accountRepo, { id }, !!manager);
      if (!account) {
        throw new NotFoundException(`Không tìm thấy quỹ/tài khoản #${id}`);
      }
      if (account.is_system || account.type === 'UNCLASSIFIED') {
        throw new BadRequestException('Không thể xóa tài khoản hệ thống');
      }
      const txCount = await transRepo.count({ where: { cash_account_id: id } });
      if (txCount > 0) {
        throw new BadRequestException(
          `Tài khoản đang có ${txCount} giao dịch liên quan. Vui lòng chuyển sang Ngừng sử dụng thay vì xóa.`,
        );
      }
      if (reconRepo) {
        const reconCount = await reconRepo.count({ where: { cash_account_id: id } });
        if (reconCount > 0) {
          throw new BadRequestException(
            `Tài khoản đã có ${reconCount} bản ghi đối chiếu kỳ kế toán. Vui lòng chuyển sang Ngừng sử dụng thay vì xóa.`,
          );
        }
      }

      await accountRepo.delete(id);
      await this.recordAudit(
        'DELETE_CASH_ACCOUNT',
        `Xóa quỹ/tài khoản ${account.code} - ${account.name}`,
        actor,
        String(id),
        { code: account.code, name: account.name },
        manager,
      );
      return { deleted: true };
    };

    if (typeof this.accountRepo?.manager?.transaction === 'function') {
      return this.accountRepo.manager.transaction((manager) => run(manager));
    }
    return run(undefined);
  }

  async getDefaults(): Promise<{
    default_account_id: number | null;
    default_cash_account_id: number | null;
    default_bank_account_id: number | null;
  }> {
    const activeAccounts = await this.accountRepo.find({
      where: { is_active: true },
      order: { sort_order: 'ASC', id: 'ASC' },
    });
    const selectable = activeAccounts.filter(
      (a) => !a.is_system && a.type !== 'UNCLASSIFIED',
    );
    const selectableIds = new Set(selectable.map((a) => a.id));

    const parseConfigId = async (key: string): Promise<number | null> => {
      if (!this.systemService) return null;
      try {
        const val = await this.systemService.getValue(key);
        const num = Number(val);
        return Number.isInteger(num) && selectableIds.has(num) ? num : null;
      } catch {
        return null;
      }
    };

    const cfgDefault = await parseConfigId(
      FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID,
    );
    const cfgCash = await parseConfigId(
      FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_CASH_ACCOUNT_ID,
    );
    const cfgBank = await parseConfigId(
      FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_BANK_ACCOUNT_ID,
    );

    const flagDefault = selectable.find((a) => a.is_default)?.id ?? null;
    const firstCash = selectable.find((a) => a.type === 'CASH')?.id ?? null;
    const firstBank = selectable.find((a) => a.type === 'BANK')?.id ?? null;
    const firstAny = selectable[0]?.id ?? null;

    const defaultAccountId = cfgDefault ?? flagDefault ?? firstCash ?? firstAny;
    return {
      default_account_id: defaultAccountId,
      default_cash_account_id: cfgCash ?? firstCash ?? defaultAccountId,
      default_bank_account_id: cfgBank ?? firstBank ?? defaultAccountId,
    };
  }

  async updateDefaults(
    body: {
      default_account_id?: number | null;
      default_cash_account_id?: number | null;
      default_bank_account_id?: number | null;
    },
    actor?: CashAccountActor,
  ) {
    const validateTarget = async (id: number | null | undefined, label: string) => {
      if (id == null) return null;
      const acc = await this.accountRepo.findOne({ where: { id: Number(id) } });
      if (!acc || !acc.is_active || acc.is_system || acc.type === 'UNCLASSIFIED') {
        throw new BadRequestException(`${label} không hợp lệ hoặc đã ngừng hoạt động`);
      }
      return acc.id;
    };

    const defaultAccId = await validateTarget(
      body.default_account_id,
      'Tài khoản mặc định chung',
    );
    const cashAccId = await validateTarget(
      body.default_cash_account_id,
      'Tài khoản tiền mặt mặc định',
    );
    const bankAccId = await validateTarget(
      body.default_bank_account_id,
      'Tài khoản ngân hàng mặc định',
    );

    if (this.systemService) {
      if (body.default_account_id !== undefined) {
        await this.systemService.setValue(
          FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_ACCOUNT_ID,
          defaultAccId ? String(defaultAccId) : '',
          'Default Finance Cash Account ID',
        );
      }
      if (body.default_cash_account_id !== undefined) {
        await this.systemService.setValue(
          FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_CASH_ACCOUNT_ID,
          cashAccId ? String(cashAccId) : '',
          'Default Finance Cash Account ID (CASH)',
        );
      }
      if (body.default_bank_account_id !== undefined) {
        await this.systemService.setValue(
          FINANCE_DEFAULT_ACCOUNT_CONFIG_KEYS.DEFAULT_BANK_ACCOUNT_ID,
          bankAccId ? String(bankAccId) : '',
          'Default Finance Bank Account ID (BANK)',
        );
      }
    }

    if (defaultAccId) {
      await this.accountRepo.manager.transaction(async (manager) => {
        const repo = manager.getRepository(CashAccount);
        await repo
          .createQueryBuilder()
          .update(CashAccount)
          .set({ is_default: false })
          .where('is_default = :d', { d: true })
          .execute();
        await repo.update(defaultAccId, { is_default: true });
      });
    }

    await this.recordAudit(
      'UPDATE_CASH_ACCOUNT_DEFAULTS',
      'Cập nhật cấu hình tài khoản quỹ/ngân hàng mặc định',
      actor,
      undefined,
      {
        default_account_id: defaultAccId,
        default_cash_account_id: cashAccId,
        default_bank_account_id: bankAccId,
      },
    );

    return this.getDefaults();
  }

  /**
   * Xác thực và trả về cash_account_id hợp lệ khi tạo/cập nhật giao dịch.
   * - Nếu có accountId: bắt buộc tồn tại, đang hoạt động và không phải "Chưa phân loại".
   * - Nếu thiếu accountId: chỉ tự gán mặc định nếu `allowAutoDefault === true` (luồng tự động/POS).
   */
  async resolveAccountForWrite(
    rawAccountId?: number | string | null,
    options?: {
      allowAutoDefault?: boolean;
      channel?: 'CASH' | 'BANK' | 'AUTO';
      manager?: EntityManager;
    },
  ): Promise<number> {
    const repo = options?.manager
      ? options.manager.getRepository(CashAccount)
      : this.accountRepo;

    if (
      rawAccountId !== undefined &&
      rawAccountId !== null &&
      String(rawAccountId).trim() !== ''
    ) {
      const accountId = Number(rawAccountId);
      if (!Number.isInteger(accountId) || accountId <= 0) {
        throw new BadRequestException('Tài khoản quỹ/ngân hàng không hợp lệ');
      }
      const account = await repo.findOne({ where: { id: accountId } });
      if (!account) {
        throw new BadRequestException(
          `Không tìm thấy tài khoản quỹ/ngân hàng #${accountId}`,
        );
      }
      if (account.is_system || account.type === 'UNCLASSIFIED') {
        throw new BadRequestException(
          'Không thể chọn nhóm "Chưa phân loại" khi tạo/sửa giao dịch mới',
        );
      }
      if (!account.is_active) {
        throw new BadRequestException(
          `Tài khoản "${account.name}" đang ngừng sử dụng`,
        );
      }
      return account.id;
    }

    if (!options?.allowAutoDefault) {
      throw new BadRequestException(
        'Vui lòng chọn tài khoản quỹ/ngân hàng cho giao dịch',
      );
    }

    const defaults = await this.getDefaults();
    const preferredId =
      options.channel === 'BANK'
        ? defaults.default_bank_account_id ?? defaults.default_account_id
        : options.channel === 'CASH'
          ? defaults.default_cash_account_id ?? defaults.default_account_id
          : defaults.default_account_id;

    if (preferredId) {
      return preferredId;
    }

    const fallback = await repo.find({
      where: { is_active: true },
      order: { is_default: 'DESC', sort_order: 'ASC', id: 'ASC' },
    });
    const nonSystem = fallback.find(
      (a) => !a.is_system && a.type !== 'UNCLASSIFIED',
    );
    if (!nonSystem) {
      throw new BadRequestException(
        'Chưa có tài khoản quỹ/ngân hàng hoạt động để gán mặc định cho giao dịch tự động',
      );
    }
    return nonSystem.id;
  }

  private resolvePeriodDates(query: LedgerQuery): {
    dateFrom: string;
    dateTo: string;
    month: string | null;
  } {
    if (query.dateFrom && query.dateTo) {
      return {
        dateFrom: query.dateFrom.slice(0, 10),
        dateTo: query.dateTo.slice(0, 10),
        month: query.month || null,
      };
    }

    const monthStr =
      query.month && /^\d{4}-\d{2}$/.test(query.month)
        ? query.month
        : todayVN().slice(0, 7);
    let bounds: { startDate: string; endDate: string };
    try {
      bounds = monthBoundsVN(monthStr);
    } catch {
      throw new BadRequestException('Tháng không hợp lệ (YYYY-MM).');
    }
    const { startDate, endDate } = bounds;
    return {
      dateFrom: startDate,
      dateTo: endDate,
      month: monthStr,
    };
  }

  async getLedger(query: LedgerQuery, manager?: EntityManager) {
    const period = this.resolvePeriodDates(query);
    const includeUnclassified = query.includeUnclassified !== false;

    const accountRepo = manager?.getRepository(CashAccount) ?? this.accountRepo;
    const transRepo = manager?.getRepository(Transaction) ?? this.transRepo;

    const allAccounts = await accountRepo.find({
      order: { is_system: 'ASC', sort_order: 'ASC', id: 'ASC' },
    });
    const unclassifiedAcc = allAccounts.find(
      (a) => a.code === UNCLASSIFIED_ACCOUNT_CODE || a.type === 'UNCLASSIFIED',
    );

    const targetAccounts = allAccounts.filter((acc) => {
      if (query.accountId) return acc.id === Number(query.accountId);
      if (!includeUnclassified && (acc.is_system || acc.type === 'UNCLASSIFIED')) {
        return false;
      }
      return true;
    });

    if (query.accountId && targetAccounts.length === 0) {
      throw new NotFoundException(
        `Không tìm thấy tài khoản quỹ #${query.accountId}`,
      );
    }

    const startMonth = period.dateFrom.slice(0, 7);
    const endMonth = period.dateTo.slice(0, 7);
    const snapshots = await this.accountingPeriodService?.getLedgerSnapshots?.(endMonth, manager) ?? [];
    const exactMonth = period.dateFrom === startMonth + '-01' && startMonth === endMonth
      && period.dateTo === this.resolvePeriodDates({ month: endMonth }).dateTo;
    const current = exactMonth ? snapshots.find(snapshot => snapshot.month === startMonth) : undefined;
    const previous = snapshots.filter(snapshot => snapshot.month < startMonth);

    // Số dư mở của tài khoản: số dư đóng ở kỳ đã khoá gần nhất (cutoff) hoặc initial_balance.
    const resolveOpeningAnchor = (acc: CashAccount) => {
      let startingBalance = Number(acc.initial_balance || 0);
      let cutoff: string | undefined;
      for (const snapshot of previous) {
        const closing = snapshot.accounts?.find(row => row.account_id === acc.id)?.closing_balance ??
          snapshot.legacy.find(row => row.cash_account_id === acc.id)?.book_closing_balance;
        if (closing == null) continue;
        startingBalance = Number(closing);
        cutoff = snapshot.month;
        break;
      }
      return { startingBalance, cutoff };
    };

    // GOLIVE-FIX19: không tải toàn bảng `transactions`. Với ngày hợp lệ:
    //  - giao dịch trong kỳ: tải đủ (kèm category/cash_account) để liệt kê + tính phát sinh;
    //  - giao dịch trước kỳ: chỉ ảnh hưởng số dư đầu kỳ (COMPLETED) → tải 7 cột, không join,
    //    và chỉ từ sau tháng snapshot đã khoá sớm nhất trong các tài khoản (nếu tài khoản nào cũng có).
    // Cộng dồn vẫn dùng `computePeriodBalances` trên đúng các dòng, đúng thứ tự (date, id) như trước,
    // nên kết quả (kể cả làm tròn số thực) giữ nguyên. Ngày không hợp lệ: giữ đường tải toàn bảng cũ.
    const windowed =
      isSqlComparableDate(period.dateFrom) && isSqlComparableDate(period.dateTo);
    let preTransactions: Transaction[] = [];
    if (windowed && !current?.accounts && targetAccounts.length > 0) {
      const cutoffs = targetAccounts.map(acc => resolveOpeningAnchor(acc).cutoff);
      const lowerMonth = cutoffs.every(isLedgerMonthKey)
        ? (cutoffs as string[]).reduce((min, month) => (month < min ? month : min))
        : undefined;
      const upper = period.dateFrom <= period.dateTo
        ? LessThan(period.dateFrom)
        : LessThanOrEqual(period.dateTo);
      preTransactions = await transRepo.find({
        select: ['id', 'date', 'type', 'status', 'amount', 'cash_account_id', 'reference_type'],
        where: {
          status: 'COMPLETED',
          date: lowerMonth ? And(MoreThanOrEqual(firstDayOfNextMonth(lowerMonth)), upper) : upper,
        },
        order: { date: 'ASC', id: 'ASC' },
      });
    }
    const allTransactions = await transRepo.find({
      ...(windowed ? { where: { date: Between(period.dateFrom, period.dateTo) } } : {}),
      relations: ['category', 'cash_account'],
      order: { date: 'ASC', id: 'ASC' },
    });

    const txByAccountId = new Map<number, Transaction[]>();
    for (const acc of targetAccounts) {
      txByAccountId.set(acc.id, []);
    }

    const pushToBucket = (tx: Transaction) => {
      const effectiveAccountId =
        tx.cash_account_id ?? unclassifiedAcc?.id ?? null;
      if (effectiveAccountId == null) return;
      const bucket = txByAccountId.get(effectiveAccountId);
      if (bucket) bucket.push(tx);
    };

    // Dòng trước kỳ luôn có ngày nhỏ hơn dòng trong kỳ → nối trước để giữ thứ tự (date, id).
    for (const tx of preTransactions) {
      if (!isCashFlowTransaction(tx)) continue;
      const txDate = String(tx.date || '').slice(0, 10);
      if (txDate > period.dateTo || !(txDate < period.dateFrom)) continue;
      pushToBucket(tx);
    }

    for (const tx of allTransactions) {
      if (!isCashFlowTransaction(tx)) continue;
      const txDate = String(tx.date || '').slice(0, 10);
      if (txDate > period.dateTo) continue;
      if (windowed && txDate < period.dateFrom) continue;
      pushToBucket(tx);
    }

    const accountSummaries = current?.accounts
      ? current.accounts.filter(acc => query.accountId
        ? acc.account_id === Number(query.accountId)
        : includeUnclassified || (!acc.is_system && acc.type !== 'UNCLASSIFIED'))
      : targetAccounts.flatMap((acc) => {
        const txs = txByAccountId.get(acc.id) || [];
        const frozen = current?.legacy.find(row => row.cash_account_id === acc.id);
        if (current && !frozen && !acc.is_system) return [];
        const { startingBalance, cutoff } = resolveOpeningAnchor(acc);
        const live = computePeriodBalances(
          startingBalance,
          cutoff ? txs.filter(row => String(row.date).slice(0, 7) > cutoff!) : txs,
          period.dateFrom,
          period.dateTo,
        );
        const balance: PeriodBalanceSummary = frozen ? {
          ...live,
          opening_balance: Number(frozen.book_opening_balance),
          inflow: Number(frozen.book_inflow),
          outflow: Number(frozen.book_outflow),
          net_change: Number(frozen.book_inflow) - Number(frozen.book_outflow),
          closing_balance: Number(frozen.book_closing_balance),
        } : live;
        const safe = toSafeCashAccountDto(acc)!;
        return {
          account_id: safe.id,
          code: safe.code,
          name: safe.name,
          type: safe.type,
          bank_name: safe.bank_name,
          account_number_masked: safe.account_number_masked,
          is_system: safe.is_system,
          is_active: safe.is_active,
          is_default: safe.is_default,
          ...balance,
        };
      });

    const totals = accountSummaries.reduce(
      (acc, item) => {
        acc.opening_balance += item.opening_balance;
        acc.inflow += item.inflow;
        acc.outflow += item.outflow;
        acc.net_change += item.net_change;
        acc.closing_balance += item.closing_balance;
        acc.transaction_count += item.transaction_count;
        return acc;
      },
      {
        opening_balance: 0,
        inflow: 0,
        outflow: 0,
        net_change: 0,
        closing_balance: 0,
        transaction_count: 0,
      },
    );

    const periodCompletedTx: any[] = [];
    for (const acc of targetAccounts) {
      const txs = txByAccountId.get(acc.id) || [];
      const accSummary = accountSummaries.find((s) => s.account_id === acc.id);
      let running = accSummary ? accSummary.opening_balance : 0;

      for (const t of txs) {
        if (t.status !== 'COMPLETED') continue;
        const txDate = String(t.date || '').slice(0, 10);
        if (txDate < period.dateFrom || txDate > period.dateTo) continue;
        const amt = Number(t.amount || 0);
        if (t.type === 'INCOME') running += amt;
        else if (t.type === 'EXPENSE') running -= amt;

        periodCompletedTx.push({
          id: t.id,
          date: t.date,
          type: t.type,
          status: t.status,
          amount: amt,
          description: t.description,
          partner_name: t.partner_name,
          reference_code: t.reference_code,
          reference_type: t.reference_type,
          is_accounting: t.is_accounting,
          category: t.category
            ? { id: t.category.id, name: t.category.name, color: t.category.color }
            : null,
          cash_account_id: acc.id,
          cash_account: toSafeCashAccountDto(acc),
          running_balance: query.accountId ? running : undefined,
        });
      }
    }

    periodCompletedTx.sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return a.id - b.id;
    });

    return {
      period,
      accounts: accountSummaries,
      totals,
      transactions: periodCompletedTx,
    };
  }

  async exportLedgerCsv(query: LedgerQuery): Promise<{
    filename: string;
    csv: string;
  }> {
    const ledger = await this.getLedger(query);
    const header = [
      'Ngày',
      'Mã phiếu',
      'Loại',
      'Quỹ / Tài khoản',
      'Số TK',
      'Danh mục',
      'Đối tác',
      'Mã tham chiếu',
      'Diễn giải',
      'Thu',
      'Chi',
      ...(query.accountId ? ['Số dư lũy kế'] : []),
    ];

    const lines: string[] = [];
    lines.push(header.map(sanitizeCsvCell).join(','));

    if (query.accountId && ledger.accounts.length === 1) {
      const acc = ledger.accounts[0];
      lines.push(
        [
          ledger.period.dateFrom,
          '',
          'ĐẦU KỲ',
          acc.name,
          acc.account_number_masked || '',
          '',
          '',
          '',
          'Số dư đầu kỳ',
          '',
          '',
          acc.opening_balance,
        ]
          .map(sanitizeCsvCell)
          .join(','),
      );
    }

    for (const t of ledger.transactions) {
      const code = `#${t.type === 'INCOME' ? 'PT' : 'PC'}-${String(t.id).padStart(4, '0')}`;
      const row = [
        t.date,
        code,
        t.type === 'INCOME' ? 'Thu' : 'Chi',
        t.cash_account?.name || 'Chưa phân loại',
        t.cash_account?.account_number_masked || '',
        t.category?.name || '',
        t.partner_name || '',
        t.reference_code || '',
        t.description || '',
        t.type === 'INCOME' ? t.amount : 0,
        t.type === 'EXPENSE' ? t.amount : 0,
        ...(query.accountId ? [t.running_balance ?? ''] : []),
      ];
      lines.push(row.map(sanitizeCsvCell).join(','));
    }

    lines.push(
      [
        ledger.period.dateTo,
        '',
        'TỔNG KỲ',
        query.accountId && ledger.accounts[0] ? ledger.accounts[0].name : 'Tất cả tài khoản',
        '',
        '',
        '',
        '',
        `Đầu kỳ: ${ledger.totals.opening_balance} | Cuối kỳ: ${ledger.totals.closing_balance}`,
        ledger.totals.inflow,
        ledger.totals.outflow,
        ...(query.accountId ? [ledger.totals.closing_balance] : []),
      ]
        .map(sanitizeCsvCell)
        .join(','),
    );

    const suffix = query.accountId
      ? `tk-${query.accountId}`
      : 'tat-ca';
    const periodLabel = ledger.period.month || `${ledger.period.dateFrom}_${ledger.period.dateTo}`;
    return {
      filename: `so-quy-${suffix}-${periodLabel}.csv`,
      csv: `\uFEFF${lines.join('\r\n')}`,
    };
  }

  private async buildUnclassifiedQuery(query?: UnclassifiedQuery) {
    const unclassified = await this.getUnclassifiedAccount();
    const qb = this.transRepo.createQueryBuilder('t');

    if (unclassified) {
      qb.where(
        '(t.cash_account_id IS NULL OR t.cash_account_id = :unclassifiedId)',
        { unclassifiedId: unclassified.id },
      );
    } else {
      qb.where('t.cash_account_id IS NULL');
    }
    qb.andWhere(buildCashFlowSqlCondition('t.reference_type'));

    if (query?.type && query.type !== 'ALL') {
      qb.andWhere('t.type = :type', { type: query.type });
    }
    if (query?.status && query.status !== 'ALL') {
      qb.andWhere('t.status = :status', { status: query.status });
    }
    if (query?.month && /^\d{4}-\d{2}$/.test(query.month)) {
      const [y, m] = query.month.split('-').map(Number);
      const start = `${y}-${String(m).padStart(2, '0')}-01`;
      const end = `${y}-${String(m).padStart(2, '0')}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
      qb.andWhere('t.date BETWEEN :start AND :end', { start, end });
    }
    if (query?.search && query.search.trim()) {
      const term = `%${query.search.trim()}%`;
      qb.andWhere(
        '(t.description ILIKE :term OR t.partner_name ILIKE :term OR t.reference_code ILIKE :term)',
        { term },
      );
    }

    return { qb, unclassified };
  }

  async countUnclassifiedTransactions(query?: UnclassifiedQuery) {
    const { qb } = await this.buildUnclassifiedQuery(query);
    return { total: await qb.getCount() };
  }

  async getUnclassifiedTransactions(query?: UnclassifiedQuery) {
    const { qb, unclassified } = await this.buildUnclassifiedQuery(query);
    const items = await qb
      .leftJoinAndSelect('t.category', 'category')
      .leftJoinAndSelect('t.cash_account', 'cash_account')
      .orderBy('t.date', 'DESC')
      .addOrderBy('t.id', 'DESC')
      .getMany();

    let incomeTotal = 0;
    let expenseTotal = 0;
    for (const item of items) {
      if (item.type === 'INCOME') incomeTotal += Number(item.amount || 0);
      else if (item.type === 'EXPENSE') expenseTotal += Number(item.amount || 0);
    }

    return {
      unclassified_account: toSafeCashAccountDto(unclassified),
      items: items.map((t) => ({
        ...t,
        cash_account: toSafeCashAccountDto(t.cash_account),
      })),
      total: items.length,
      summary: {
        total_count: items.length,
        income_total: incomeTotal,
        expense_total: expenseTotal,
      },
    };
  }

  /**
   * Phân bổ hàng loạt giao dịch "Chưa phân loại" sang tài khoản quỹ thật (có audit).
   * Tuân thủ quy tắc S2: giao dịch đã hạch toán bất biến số tiền/ngày/trạng thái —
   * chỉ cập nhật duy nhất trường `cash_account_id`.
   */
  async allocateTransactions(
    body: {
      transactionIds: number[];
      targetAccountId: number;
      note?: string;
    },
    actor?: CashAccountActor,
  ) {
    const rawIds = Array.isArray(body.transactionIds) ? body.transactionIds : [];
    const transactionIds = [
      ...new Set(
        rawIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0),
      ),
    ];
    if (transactionIds.length === 0) {
      throw new BadRequestException(
        'Vui lòng chọn ít nhất 1 giao dịch cần phân bổ',
      );
    }

    const targetAccountId = Number(body.targetAccountId);
    if (!Number.isInteger(targetAccountId) || targetAccountId <= 0) {
      throw new BadRequestException('Vui lòng chọn tài khoản đích hợp lệ');
    }

    return this.transRepo.manager.transaction(async (manager) => {
      const accountRepo = manager.getRepository(CashAccount);
      const transRepo = manager.getRepository(Transaction);

      const targetAccount = await accountRepo.findOne({
        where: { id: targetAccountId },
      });
      if (!targetAccount) {
        throw new NotFoundException(
          `Không tìm thấy tài khoản đích #${targetAccountId}`,
        );
      }
      if (targetAccount.is_system || targetAccount.type === 'UNCLASSIFIED') {
        throw new BadRequestException(
          'Không thể phân bổ giao dịch vào nhóm "Chưa phân loại"',
        );
      }
      if (!targetAccount.is_active) {
        throw new BadRequestException(
          `Tài khoản đích "${targetAccount.name}" đã ngừng sử dụng`,
        );
      }

      const unclassified = await this.getUnclassifiedAccount(manager);
      const candidates = await transRepo.find({ where: { id: In(transactionIds) } });
      await this.accountingPeriodService?.assertPeriodsOpen(candidates.map(row => row.date), manager);
      const rows = await transRepo.find({
        where: { id: In(transactionIds) },
        order: { id: 'ASC' },
        lock: { mode: 'pessimistic_write' },
      });
      const datesById = new Map(candidates.map(row => [row.id, row.date]));
      if (rows.some(row => datesById.get(row.id) !== row.date)) {
        throw new BadRequestException('Giao dịch vừa đổi ngày. Vui lòng thử lại.');
      }

      if (rows.length !== transactionIds.length) {
        throw new NotFoundException(
          'Một hoặc nhiều giao dịch được chọn không tồn tại',
        );
      }

      const nonCashRows = rows.filter((r) => !isCashFlowTransaction(r));
      if (nonCashRows.length > 0) {
        throw new BadRequestException(
          'Không thể phân bổ bút toán không dùng tiền vào tài khoản quỹ',
        );
      }

      const notUnclassified = rows.filter((r) => {
        if (r.cash_account_id == null) return false;
        if (unclassified && r.cash_account_id === unclassified.id) return false;
        return true;
      });
      if (notUnclassified.length > 0) {
        throw new BadRequestException(
          'Chỉ được phân bổ các giao dịch đang ở nhóm "Chưa phân loại"',
        );
      }

      // Only update cash_account_id; preserve amount, date, status, is_accounting (S2 invariant)
      await transRepo
        .createQueryBuilder()
        .update(Transaction)
        .set({ cash_account_id: targetAccount.id })
        .whereInIds(transactionIds)
        .execute();

      const note = body.note ? String(body.note).trim() : null;
      const auditItems = rows.map((r) => ({
        transaction_id: r.id,
        previous_account_id: r.cash_account_id ?? null,
        target_account_id: targetAccount.id,
        type: r.type,
        amount: Number(r.amount || 0),
        date: r.date,
        is_accounting: Boolean(r.is_accounting),
      }));

      const log = await this.recordAudit(
        'ALLOCATE_CASH_ACCOUNT',
        `Phân bổ ${rows.length} giao dịch từ Chưa phân loại sang ${targetAccount.code} (${targetAccount.name})${note ? ` — ${note}` : ''}`,
        actor,
        transactionIds.join(','),
        {
          target_account_id: targetAccount.id,
          target_account_code: targetAccount.code,
          target_account_name: targetAccount.name,
          note,
          count: rows.length,
          items: auditItems,
        },
        manager,
      );

      return {
        allocated_count: rows.length,
        transaction_ids: transactionIds,
        target_account: toSafeCashAccountDto(targetAccount),
        audit_log_id: log?.id ?? null,
      };
    });
  }

  async getAllocationLogs(limit = 50) {
    if (!this.activityLogRepo) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return this.activityLogRepo.find({
      where: { module: 'FINANCE', action: 'ALLOCATE_CASH_ACCOUNT' },
      order: { timestamp: 'DESC', id: 'DESC' },
      take: safeLimit,
    });
  }
}
