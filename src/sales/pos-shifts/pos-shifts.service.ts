import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, In, Like, Repository } from 'typeorm';
import { PermissionCacheService } from '../../auth/permission-cache.service';
import { hasPermission } from '../../auth/rbac-assert.helper';
import { POS_SHIFT_LOCK_NAMESPACE } from '../../common/advisory-lock-keys';
import { todayVN, toBusinessDate } from '../../common/business-date';
import { toSafeCashAccountDto } from '../../finance/cash-account.utils';
import { isPosTransfer } from '../../finance/pos-payment-method';
import { CashAccountsService } from '../../finance/cash-accounts.service';
import { FinanceService } from '../../finance/finance.service';
import { User } from '../../users/entities/user.entity';
import { SalesOrder, SalesOrderStatus } from '../sales-order.entity';
import { SalesReturn, SalesReturnStatus } from '../sales-return.entity';
import {
  AddPosShiftCashMovementDto,
  ClosePosShiftDto,
  ListPosShiftsQueryDto,
  OpenPosShiftDto,
  POS_SHIFT_REQUEST_KEY_REGEX,
} from './dto/pos-shift.dto';
import { PosShiftCashMovement } from './pos-shift-cash-movement.entity';
import { PosShift } from './pos-shift.entity';

export function toCents(value: number | string | null | undefined): number {
  return Math.round(Number(value || 0) * 100);
}

export function fromCents(cents: number): number {
  return Math.round(cents) / 100;
}

// Entity Transaction/CashAccount thuộc gói FINANCE: lấy repository theo tên entity
// (getRepository('Transaction')) thay vì import class, để giữ ranh giới module.
type Transaction = any;
type CashAccount = any;
const TRANSACTION_ENTITY = 'Transaction';
const CASH_ACCOUNT_ENTITY = 'CashAccount';

@Injectable()
export class PosShiftsService {
  constructor(
    @InjectRepository(PosShift)
    private readonly shiftRepo: Repository<PosShift>,
    @InjectRepository(PosShiftCashMovement)
    private readonly movementRepo: Repository<PosShiftCashMovement>,
    @InjectRepository(SalesOrder)
    private readonly orderRepo: Repository<SalesOrder>,
    @InjectRepository(SalesReturn)
    private readonly returnRepo: Repository<SalesReturn>,
    @InjectRepository(User)
    private readonly userRepo: Repository<User>,
    @Optional()
    private readonly dataSource?: DataSource,
    @Optional()
    @Inject(forwardRef(() => FinanceService))
    private readonly financeService?: FinanceService,
    @Optional()
    @Inject(forwardRef(() => CashAccountsService))
    private readonly cashAccountsService?: CashAccountsService,
    @Optional()
    private readonly permCache?: PermissionCacheService,
  ) {}

  private resolveFinanceRepo(entityName: string): Repository<any> {
    if (typeof this.dataSource?.getRepository === 'function') {
      return this.dataSource.getRepository(entityName);
    }
    return this.shiftRepo.manager.getRepository(entityName);
  }

  private get transRepo(): Repository<Transaction> {
    return this.resolveFinanceRepo(TRANSACTION_ENTITY);
  }

  private get cashAccountRepo(): Repository<CashAccount> {
    return this.resolveFinanceRepo(CASH_ACCOUNT_ENTITY);
  }

  private getActorId(actor: any): number {
    const id = Number(actor?.id ?? actor?.userId);
    if (!Number.isInteger(id) || id <= 0) {
      throw new ForbiddenException('Không xác định được người dùng thực hiện');
    }
    return id;
  }

  private getRepo<T>(
    entity: any,
    defaultRepo: Repository<T>,
    manager?: EntityManager,
  ): Repository<T> {
    if (manager && typeof manager.getRepository === 'function') {
      const repo = manager.getRepository<T>(entity);
      if (repo) return repo;
    }
    return defaultRepo;
  }

  private async runInTransaction<T>(
    work: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    if (typeof this.dataSource?.transaction === 'function') {
      return this.dataSource.transaction((manager) => work(manager));
    }
    if (typeof this.shiftRepo?.manager?.transaction === 'function') {
      return this.shiftRepo.manager.transaction((manager) => work(manager));
    }
    const fallbackManager = {
      connection: this.dataSource || this.shiftRepo?.manager?.connection,
      query: this.shiftRepo?.manager?.query?.bind(this.shiftRepo.manager),
      getRepository: (entity: any) => {
        if (entity === PosShift) return this.shiftRepo;
        if (entity === PosShiftCashMovement) return this.movementRepo;
        if (entity === SalesOrder) return this.orderRepo;
        if (entity === SalesReturn) return this.returnRepo;
        if (entity === TRANSACTION_ENTITY) return this.transRepo;
        if (entity === CASH_ACCOUNT_ENTITY) return this.cashAccountRepo;
        if (entity === User) return this.userRepo;
        return undefined;
      },
    } as unknown as EntityManager;
    return work(fallbackManager);
  }

  private async acquireAdvisoryLock(
    manager: EntityManager,
    lockKey: string,
  ): Promise<void> {
    const dbType =
      this.dataSource?.options?.type || manager?.connection?.options?.type;
    if (dbType === 'postgres' && typeof manager.query === 'function') {
      await manager.query(
        "SELECT pg_advisory_xact_lock($1::int4, hashtext(current_schema() || ':' || $2))",
        [POS_SHIFT_LOCK_NAMESPACE, lockKey],
      );
    }
  }

  private rethrowIfConflict(err: any): never {
    const code = err?.code || err?.driverError?.code;
    if (code === '23505') {
      const detail = `${err?.constraint || err?.driverError?.constraint || ''} ${
        err?.detail || err?.driverError?.detail || ''
      } ${err?.message || ''}`;
      if (
        detail.includes('UQ_pos_shifts_open_cashier') ||
        detail.includes('cashier_id')
      ) {
        throw new ConflictException(
          'Thu ngân hiện đang có ca làm việc đang mở',
        );
      }
      if (
        detail.includes('UQ_pos_shifts_open_register') ||
        detail.includes('register_code')
      ) {
        throw new ConflictException(
          'Quầy thu ngân này hiện đang có ca làm việc đang mở',
        );
      }
      if (
        detail.includes('UQ_pos_shifts_close_request_key') ||
        detail.includes('close_request_key')
      ) {
        throw new ConflictException(
          'Yêu cầu đóng ca bị trùng lặp (close_request_key)',
        );
      }
      if (
        detail.includes('UQ_pos_shift_movements_request_key') ||
        detail.includes('request_key')
      ) {
        throw new ConflictException(
          'Yêu cầu nộp/rút tiền bị trùng lặp (request_key)',
        );
      }
      if (
        detail.includes('UQ_pos_shifts_shift_code') ||
        detail.includes('shift_code')
      ) {
        throw new ConflictException('Mã ca thu ngân bị trùng, vui lòng thử lại');
      }
      throw new ConflictException('Xung đột dữ liệu ca thu ngân');
    }
    throw err;
  }

  private sanitizeUser(user?: Partial<User> | null) {
    if (!user) return null;
    return {
      id: user.id,
      username: user.username,
      full_name: user.full_name,
    };
  }

  private sanitizeShift(shift: PosShift) {
    return {
      id: shift.id,
      shift_code: shift.shift_code,
      register_code: shift.register_code,
      cashier_id: shift.cashier_id,
      cashier: this.sanitizeUser(shift.cashier),
      cash_account_id: shift.cash_account_id,
      cash_account: shift.cash_account
        ? toSafeCashAccountDto(shift.cash_account as CashAccount)
        : null,
      business_date: shift.business_date,
      status: shift.status,
      opening_cash: fromCents(toCents(shift.opening_cash)),
      cash_in_total: fromCents(toCents(shift.cash_in_total)),
      cash_out_total: fromCents(toCents(shift.cash_out_total)),
      expected_cash:
        shift.expected_cash !== null && shift.expected_cash !== undefined
          ? fromCents(toCents(shift.expected_cash))
          : null,
      actual_cash:
        shift.actual_cash !== null && shift.actual_cash !== undefined
          ? fromCents(toCents(shift.actual_cash))
          : null,
      difference_amount:
        shift.difference_amount !== null && shift.difference_amount !== undefined
          ? fromCents(toCents(shift.difference_amount))
          : null,
      denominations: shift.denominations ?? null,
      opening_note: shift.opening_note ?? null,
      closing_note: shift.closing_note ?? null,
      opened_at: shift.opened_at,
      closed_at: shift.closed_at ?? null,
      closed_by_id: shift.closed_by_id ?? null,
      closed_by: this.sanitizeUser(shift.closed_by),
      close_request_key: shift.close_request_key ?? null,
      difference_transaction_id: shift.difference_transaction_id ?? null,
      created_at: shift.created_at,
      updated_at: shift.updated_at,
    };
  }

  private async generateShiftCode(
    businessDate: string,
    manager: EntityManager,
  ): Promise<string> {
    const shiftRepo = this.getRepo(PosShift, this.shiftRepo, manager);
    const compactDate = businessDate.replace(/-/g, '');
    const prefix = `SHIFT-${compactDate}-`;
    const existing = await shiftRepo.find({
      where: { shift_code: Like(`${prefix}%`) },
      select: ['shift_code'],
    });
    let maxSeq = 0;
    for (const row of existing || []) {
      const suffix = String(row.shift_code || '').slice(prefix.length);
      const n = parseInt(suffix, 10);
      if (Number.isFinite(n) && n > maxSeq) maxSeq = n;
    }
    return `${prefix}${String(maxSeq + 1).padStart(4, '0')}`;
  }

  private async hydrateShiftRelations(
    shift: PosShift,
    manager?: EntityManager,
  ): Promise<PosShift> {
    const userRepo = this.getRepo(User, this.userRepo, manager);
    const accRepo = this.getRepo(CASH_ACCOUNT_ENTITY, this.cashAccountRepo, manager);
    const hydrated: PosShift = { ...shift };
    if (!hydrated.cashier && hydrated.cashier_id && typeof userRepo?.findOne === 'function') {
      hydrated.cashier = (await userRepo.findOne({ where: { id: hydrated.cashier_id } })) as User;
    }
    if (!hydrated.closed_by && hydrated.closed_by_id && typeof userRepo?.findOne === 'function') {
      hydrated.closed_by = await userRepo.findOne({ where: { id: hydrated.closed_by_id } });
    }
    if (!hydrated.cash_account && hydrated.cash_account_id && typeof accRepo?.findOne === 'function') {
      hydrated.cash_account = await accRepo.findOne({ where: { id: hydrated.cash_account_id } });
    }
    return hydrated;
  }

  private async assertShiftAccess(
    shift: PosShift,
    actor: any,
    actionLabel: string,
  ): Promise<void> {
    const actorId = this.getActorId(actor);
    if (shift.cashier_id === actorId) return;
    const canManageOthers = await hasPermission(actor, this.permCache, 'POS_SHIFT', 'delete');
    if (!canManageOthers) {
      throw new ForbiddenException(
        `Bạn không có quyền ${actionLabel} ca thu ngân của người khác (cần quyền POS_SHIFT:delete)`,
      );
    }
  }

  private classifyPaymentMethod(
    tx: Transaction,
    shift: PosShift,
    accountMap: Map<number, CashAccount>,
  ): 'CASH' | 'TRANSFER' | 'OTHER' {
    if (isPosTransfer(tx.payment_method)) return 'TRANSFER';
    const acc =
      (tx.cash_account as CashAccount | undefined) ||
      (tx.cash_account_id ? accountMap.get(Number(tx.cash_account_id)) : undefined);
    if (acc?.type === 'CASH') return 'CASH';
    if (acc?.type === 'BANK') return 'TRANSFER';
    if (acc?.type === 'UNCLASSIFIED') return 'OTHER';

    if (tx.cash_account_id && Number(tx.cash_account_id) === Number(shift.cash_account_id)) {
      return 'CASH';
    }
    const desc = String(tx.description || '').toUpperCase();
    if (desc.includes('TRANSFER') || desc.includes('BANK') || desc.includes('QR') || desc.includes('CHUYEN')) {
      return 'TRANSFER';
    }
    if (desc.includes('(CASH)') || desc.includes('TIEN')) {
      return 'CASH';
    }
    return tx.cash_account_id ? 'OTHER' : 'CASH';
  }

  private async buildSummaryInTx(shift: PosShift, manager: EntityManager) {
    const orderRepo = this.getRepo(SalesOrder, this.orderRepo, manager);
    const returnRepo = this.getRepo(SalesReturn, this.returnRepo, manager);
    const txRepo = this.getRepo(TRANSACTION_ENTITY, this.transRepo, manager);
    const movementRepo = this.getRepo(PosShiftCashMovement, this.movementRepo, manager);
    const accRepo = this.getRepo(CASH_ACCOUNT_ENTITY, this.cashAccountRepo, manager);

    const hydratedShift = await this.hydrateShiftRelations(shift, manager);

    const orders = (await orderRepo.find({
      where: { pos_shift_id: shift.id },
      select: ['id', 'order_code', 'status', 'total_amount', 'paid_amount'],
    })) || [];
    const activeOrders = orders.filter((o) => o.status !== SalesOrderStatus.CANCELLED);
    const ordersCount = activeOrders.length;
    const salesTotalCents = activeOrders.reduce((sum, o) => sum + toCents(o.total_amount), 0);

    const transactions = (await txRepo.find({
      where: { pos_shift_id: shift.id },
      relations: ['cash_account'],
      order: { id: 'ASC' },
    })) || [];

    const accountMap = new Map<number, CashAccount>();
    if (hydratedShift.cash_account) {
      accountMap.set(Number(hydratedShift.cash_account.id), hydratedShift.cash_account);
    }
    const missingAccountIds = [
      ...new Set(
        transactions
          .filter((t) => t.cash_account_id && !t.cash_account && !accountMap.has(Number(t.cash_account_id)))
          .map((t) => Number(t.cash_account_id)),
      ),
    ];
    if (missingAccountIds.length > 0 && typeof accRepo?.find === 'function') {
      const loadedAccounts = (await accRepo.find({ where: { id: In(missingAccountIds) } })) || [];
      for (const acc of loadedAccounts) {
        accountMap.set(Number(acc.id), acc);
      }
    }

    let cashSalesCents = 0;
    let transferSalesCents = 0;
    let pendingTransferCents = 0;
    let otherSalesCents = 0;
    let cashRefundsCents = 0;
    let refundsTotalCents = 0;
    let drawerNetCents = 0;
    let differenceTx: Transaction | null = null;

    for (const tx of transactions) {
      if (
        shift.difference_transaction_id &&
        Number(tx.id) === Number(shift.difference_transaction_id)
      ) {
        differenceTx = tx;
      }
      const refType = String(tx.reference_type || '').toUpperCase();
      const bankReceipt = tx.type === 'INCOME' && refType === 'SALES' && isPosTransfer(tx.payment_method);
      if (tx.status === 'DRAFT' && bankReceipt) pendingTransferCents += toCents(tx.amount);
      if (tx.status !== 'COMPLETED') continue;
      const cents = toCents(tx.amount);
      const inShiftDrawer = !bankReceipt && shift.cash_account_id && tx.cash_account_id === shift.cash_account_id;
      if (inShiftDrawer && tx.type === 'INCOME' &&
        (refType === 'SALES' || refType === 'POS_SHIFT_CASH_IN')) {
        drawerNetCents += cents;
      } else if (inShiftDrawer && tx.type === 'EXPENSE' &&
        ['SALES_REFUND', 'SALES_RETURN_REFUND', 'POS_SHIFT_CASH_OUT'].includes(refType)) {
        drawerNetCents -= cents;
      }

      if (tx.type === 'INCOME' && refType === 'SALES') {
        const method = this.classifyPaymentMethod(tx, shift, accountMap);
        if (method === 'CASH') cashSalesCents += cents;
        else if (method === 'TRANSFER') transferSalesCents += cents;
        else otherSalesCents += cents;
      } else if (
        tx.type === 'EXPENSE' &&
        (refType === 'SALES_REFUND' || refType === 'SALES_RETURN_REFUND')
      ) {
        refundsTotalCents += cents;
        const method = this.classifyPaymentMethod(tx, shift, accountMap);
        if (method === 'CASH') cashRefundsCents += cents;
      }
    }

    if (
      !differenceTx &&
      shift.difference_transaction_id &&
      typeof txRepo?.findOne === 'function'
    ) {
      differenceTx = await txRepo.findOne({
        where: { id: shift.difference_transaction_id },
      });
    }

    const snapshot = shift.status === 'CLOSED' ? shift.return_summary_snapshot : null;
    const returns = !snapshot && typeof returnRepo?.find === 'function'
      ? (await returnRepo.find({
          where: {
            pos_shift_id: shift.id,
            status: In(['RECEIVED', 'COMPLETED'] as SalesReturnStatus[]),
          },
          select: ['id', 'total_received_amount'],
        })) || []
      : [];
    const returnSummary = snapshot ?? {
      cash_refunds_total: fromCents(cashRefundsCents),
      refunds_total: fromCents(refundsTotalCents),
      returns_count: returns.length,
      returns_total: fromCents(returns.reduce((sum, r) => sum + toCents(r.total_received_amount), 0)),
    };

    const movements = (await movementRepo.find({
      where: { pos_shift_id: shift.id },
      relations: ['created_by'],
      order: { created_at: 'ASC', id: 'ASC' },
    })) || [];

    let cashInCents = 0;
    let cashOutCents = 0;
    for (const m of movements) {
      if (m.type === 'CASH_IN') cashInCents += toCents(m.amount);
      else if (m.type === 'CASH_OUT') cashOutCents += toCents(m.amount);
    }

    const openingCashCents = toCents(shift.opening_cash);
    const computedExpectedCents =
      openingCashCents + cashSalesCents - cashRefundsCents + cashInCents - cashOutCents;

    return {
      shift: this.sanitizeShift(hydratedShift),
      orders_count: ordersCount,
      sales_total: fromCents(salesTotalCents),
      revenue_by_method: {
        cash: fromCents(cashSalesCents),
        transfer: fromCents(transferSalesCents),
        pending_transfer: fromCents(pendingTransferCents),
        other: fromCents(otherSalesCents),
        total: fromCents(cashSalesCents + transferSalesCents + otherSalesCents),
      },
      cash_sales_total: fromCents(cashSalesCents),
      ...returnSummary,
      opening_cash: fromCents(openingCashCents),
      cash_in_total: fromCents(cashInCents),
      cash_out_total: fromCents(cashOutCents),
      refund_available_cash: hydratedShift.cash_account?.type === 'CASH'
        ? fromCents(openingCashCents + drawerNetCents)
        : 0,
      expected_cash:
        shift.status === 'CLOSED' &&
        shift.expected_cash !== null &&
        shift.expected_cash !== undefined
          ? fromCents(toCents(shift.expected_cash))
          : fromCents(computedExpectedCents),
      actual_cash:
        shift.actual_cash !== null && shift.actual_cash !== undefined
          ? fromCents(toCents(shift.actual_cash))
          : null,
      difference_amount:
        shift.difference_amount !== null && shift.difference_amount !== undefined
          ? fromCents(toCents(shift.difference_amount))
          : null,
      cash_movements: movements.map((m) => ({
        id: m.id,
        pos_shift_id: m.pos_shift_id,
        type: m.type,
        amount: fromCents(toCents(m.amount)),
        reason: m.reason,
        created_by_id: m.created_by_id,
        created_by: this.sanitizeUser(m.created_by),
        request_key: m.request_key,
        transaction_id: m.transaction_id,
        created_at: m.created_at,
      })),
      difference_transaction: differenceTx
        ? {
            id: differenceTx.id,
            type: differenceTx.type,
            status: differenceTx.status,
            amount: fromCents(toCents(differenceTx.amount)),
            reference_type: differenceTx.reference_type,
            reference_code: differenceTx.reference_code,
            date: differenceTx.date,
            description: differenceTx.description,
          }
        : null,
    };
  }

  async openShift(dto: OpenPosShiftDto, actor: any) {
    const actorId = this.getActorId(actor);
    const registerCode = (dto.register_code || 'QUAY-01').trim() || 'QUAY-01';
    const openingCashCents = toCents(dto.opening_cash ?? 0);
    if (!Number.isFinite(openingCashCents) || openingCashCents < 0) {
      throw new BadRequestException('Tiền đầu ca phải lớn hơn hoặc bằng 0');
    }
    const openingCash = fromCents(openingCashCents);
    const businessDate = todayVN();

    try {
      return await this.runInTransaction(async (manager) => {
        // Fixed lock order: cashier -> register -> shift-code
        await this.acquireAdvisoryLock(manager, `cashier:${actorId}`);
        await this.acquireAdvisoryLock(manager, `register:${registerCode}`);
        await this.acquireAdvisoryLock(
          manager,
          `shift-code:${businessDate.replace(/-/g, '')}`,
        );

        const shiftRepo = this.getRepo(PosShift, this.shiftRepo, manager);
        const accRepo = this.getRepo(CASH_ACCOUNT_ENTITY, this.cashAccountRepo, manager);

        const existingCashierShift = await shiftRepo.findOne({
          where: { cashier_id: actorId, status: 'OPEN' },
        });
        if (existingCashierShift) {
          throw new ConflictException(
            `Bạn đang có ca mở (${existingCashierShift.shift_code}) tại quầy ${existingCashierShift.register_code}`,
          );
        }

        const existingRegisterShift = await shiftRepo.findOne({
          where: { register_code: registerCode, status: 'OPEN' },
        });
        if (existingRegisterShift) {
          throw new ConflictException(
            `Quầy ${registerCode} hiện đang có ca mở (${existingRegisterShift.shift_code})`,
          );
        }

        let cashAccountId: number | undefined;
        if (this.cashAccountsService) {
          cashAccountId = await this.cashAccountsService.resolveAccountForWrite(
            dto.cash_account_id,
            {
              allowAutoDefault: true,
              channel: 'CASH',
              manager,
            },
          );
        } else if (this.financeService?.resolvePosAccountId) {
          cashAccountId = await this.financeService.resolvePosAccountId(
            dto.cash_account_id,
            'CASH',
            manager,
          );
        } else if (dto.cash_account_id) {
          cashAccountId = Number(dto.cash_account_id);
        }

        if (!cashAccountId) {
          throw new BadRequestException('Vui lòng chọn quỹ tiền mặt cho ca thu ngân');
        }

        if (typeof accRepo?.findOne === 'function') {
          const account = await accRepo.findOne({ where: { id: cashAccountId } });
          if (account && account.type !== 'CASH') {
            throw new BadRequestException(
              'Ca thu ngân POS phải gắn với quỹ tiền mặt (CASH)',
            );
          }
        }

        const shiftCode = await this.generateShiftCode(businessDate, manager);

        const created = shiftRepo.create({
          shift_code: shiftCode,
          register_code: registerCode,
          cashier_id: actorId,
          cash_account_id: cashAccountId,
          business_date: businessDate,
          status: 'OPEN',
          opening_cash: openingCash,
          cash_in_total: 0,
          cash_out_total: 0,
          opening_note: dto.opening_note?.trim() || null,
          opened_at: new Date(),
        });

        const saved = await shiftRepo.save(created);
        return this.buildSummaryInTx(saved, manager);
      });
    } catch (err) {
      this.rethrowIfConflict(err);
    }
  }

  async getCurrentShift(actor: any) {
    const actorId = this.getActorId(actor);
    const shift = await this.shiftRepo.findOne({
      where: { cashier_id: actorId, status: 'OPEN' },
      order: { opened_at: 'DESC', id: 'DESC' },
    });
    if (!shift) {
      return { shift: null, summary: null };
    }
    const summary = await this.runInTransaction((manager) =>
      this.buildSummaryInTx(shift, manager),
    );
    return { shift: summary.shift, summary };
  }

  async lockOpenShiftForReturn(
    shiftId: number,
    actor: any,
    businessDate: string,
    manager: EntityManager,
  ) {
    await this.acquireAdvisoryLock(manager, 'close:' + shiftId);
    const shiftRepo = this.getRepo(PosShift, this.shiftRepo, manager);
    const locked = await shiftRepo.findOne({
      where: { id: shiftId, cashier_id: this.getActorId(actor) },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !locked ||
      locked.status !== 'OPEN' ||
      toBusinessDate(locked.business_date) !== businessDate
    ) {
      throw new ConflictException('NO_OPEN_SHIFT');
    }
    const summary = await this.buildSummaryInTx(locked, manager);
    return { shift: locked, expectedCash: summary.refund_available_cash };
  }

  async getSummary(shiftId: number, actor: any) {
    const shift = await this.shiftRepo.findOne({ where: { id: shiftId } });
    if (!shift) {
      throw new NotFoundException(`Không tìm thấy ca thu ngân #${shiftId}`);
    }
    await this.assertShiftAccess(shift, actor, 'xem báo cáo');
    return this.runInTransaction((manager) => this.buildSummaryInTx(shift, manager));
  }

  async addCashMovement(
    shiftId: number,
    dto: AddPosShiftCashMovementDto,
    actor: any,
  ) {
    const actorId = this.getActorId(actor);
    if (!dto.request_key || !POS_SHIFT_REQUEST_KEY_REGEX.test(dto.request_key)) {
      throw new BadRequestException('request_key không hợp lệ');
    }
    const reason = String(dto.reason || '').trim();
    if (!reason) {
      throw new BadRequestException('Vui lòng nhập lý do nộp/rút tiền');
    }
    const amountCents = toCents(dto.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      throw new BadRequestException('Số tiền nộp/rút phải lớn hơn 0');
    }
    const roundedAmount = fromCents(amountCents);

    try {
      return await this.runInTransaction(async (manager) => {
        await this.acquireAdvisoryLock(manager, `close:${shiftId}`);
        const shiftRepo = this.getRepo(PosShift, this.shiftRepo, manager);
        const movementRepo = this.getRepo(
          PosShiftCashMovement,
          this.movementRepo,
          manager,
        );
        const txRepo = this.getRepo(TRANSACTION_ENTITY, this.transRepo, manager);

        const shift = await shiftRepo.findOne({
          where: { id: shiftId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!shift) {
          throw new NotFoundException(`Không tìm thấy ca thu ngân #${shiftId}`);
        }

        await this.assertShiftAccess(shift, actor, 'nộp/rút tiền trên');

        const existingMovement = await movementRepo.findOne({
          where: { pos_shift_id: shift.id, request_key: dto.request_key },
        });
        if (existingMovement) {
          const summary = await this.buildSummaryInTx(shift, manager);
          return {
            movement: existingMovement,
            shift: summary.shift,
            summary,
            is_existing: true,
          };
        }

        if (shift.status !== 'OPEN') {
          throw new BadRequestException(
            'Ca thu ngân đã đóng, không thể nộp/rút tiền giữa ca',
          );
        }

        const today = todayVN();
        if (this.financeService?.assertPeriodOpenForDate) {
          await this.financeService.assertPeriodOpenForDate(today, manager, {
            contextLabel:
              dto.type === 'CASH_IN'
                ? 'nộp tiền vào quầy POS'
                : 'rút tiền khỏi quầy POS',
          });
        }

        const tx = txRepo.create({
          date: today,
          business_date: today,
          type: dto.type === 'CASH_IN' ? 'INCOME' : 'EXPENSE',
          status: 'COMPLETED',
          amount: roundedAmount,
          cash_account_id: shift.cash_account_id,
          reference_type:
            dto.type === 'CASH_IN' ? 'POS_SHIFT_CASH_IN' : 'POS_SHIFT_CASH_OUT',
          reference_code: shift.shift_code,
          pos_shift_id: shift.id,
          partner_name: actor?.full_name || actor?.username || 'Thu ngân POS',
          description: `${
            dto.type === 'CASH_IN' ? 'Nộp tiền vào quầy' : 'Rút tiền khỏi quầy'
          } (${shift.shift_code}): ${reason}`,
        });
        const savedTx = await txRepo.save(tx);

        const movement = movementRepo.create({
          pos_shift_id: shift.id,
          type: dto.type,
          amount: roundedAmount,
          reason,
          created_by_id: actorId,
          request_key: dto.request_key,
          transaction_id: savedTx.id,
        });
        const savedMovement = await movementRepo.save(movement);

        if (dto.type === 'CASH_IN') {
          shift.cash_in_total = fromCents(toCents(shift.cash_in_total) + amountCents);
        } else {
          shift.cash_out_total = fromCents(toCents(shift.cash_out_total) + amountCents);
        }
        const savedShift = await shiftRepo.save(shift);
        const summary = await this.buildSummaryInTx(savedShift, manager);

        return {
          movement: savedMovement,
          transaction: savedTx,
          shift: summary.shift,
          summary,
          is_existing: false,
        };
      });
    } catch (err) {
      this.rethrowIfConflict(err);
    }
  }

  async closeShift(shiftId: number, dto: ClosePosShiftDto, actor: any) {
    const actorId = this.getActorId(actor);
    if (
      !dto.close_request_key ||
      !POS_SHIFT_REQUEST_KEY_REGEX.test(dto.close_request_key)
    ) {
      throw new BadRequestException('close_request_key không hợp lệ');
    }

    let actualCashCents: number;
    if (dto.actual_cash !== undefined && dto.actual_cash !== null) {
      actualCashCents = toCents(dto.actual_cash);
    } else if (Array.isArray(dto.denominations) && dto.denominations.length > 0) {
      actualCashCents = dto.denominations.reduce(
        (sum, d) => sum + toCents(Number(d.denomination) * Number(d.count)),
        0,
      );
    } else {
      throw new BadRequestException(
        'Vui lòng nhập tiền mặt thực tế hoặc bảng kiểm đếm mệnh giá',
      );
    }

    if (!Number.isFinite(actualCashCents) || actualCashCents < 0) {
      throw new BadRequestException('Tiền mặt thực tế phải lớn hơn hoặc bằng 0');
    }
    const actualCash = fromCents(actualCashCents);

    try {
      return await this.runInTransaction(async (manager) => {
        await this.acquireAdvisoryLock(manager, `close:${shiftId}`);
        const shiftRepo = this.getRepo(PosShift, this.shiftRepo, manager);
        const txRepo = this.getRepo(TRANSACTION_ENTITY, this.transRepo, manager);

        const shift = await shiftRepo.findOne({
          where: { id: shiftId },
          lock: { mode: 'pessimistic_write' },
        });
        if (!shift) {
          throw new NotFoundException(`Không tìm thấy ca thu ngân #${shiftId}`);
        }

        await this.assertShiftAccess(shift, actor, 'đóng');

        if (shift.status === 'CLOSED') {
          if (shift.close_request_key === dto.close_request_key) {
            const summary = await this.buildSummaryInTx(shift, manager);
            return {
              ...summary,
              is_existing: true,
            };
          }
          throw new ConflictException('Ca thu ngân này đã được đóng trước đó');
        }

        const preCloseSummary = await this.buildSummaryInTx(shift, manager);
        const expectedCashCents = toCents(preCloseSummary.expected_cash);
        const expectedCash = fromCents(expectedCashCents);
        const differenceCents = actualCashCents - expectedCashCents;
        const differenceAmount = fromCents(differenceCents);

        let differenceTransactionId: number | null = null;
        if (differenceCents !== 0) {
          const today = todayVN();
          const diffTx = txRepo.create({
            date: today,
            business_date: today,
            type: differenceCents > 0 ? 'INCOME' : 'EXPENSE',
            status: 'DRAFT',
            amount: fromCents(Math.abs(differenceCents)),
            cash_account_id: shift.cash_account_id,
            reference_type: 'POS_SHIFT_ADJUSTMENT',
            reference_code: shift.shift_code,
            pos_shift_id: shift.id,
            partner_name: actor?.full_name || actor?.username || 'Thu ngân POS',
            description:
              differenceCents > 0
                ? `Chênh lệch thừa tiền khi đóng ca ${shift.shift_code}`
                : `Chênh lệch thiếu tiền khi đóng ca ${shift.shift_code}`,
          });
          const savedDiffTx = await txRepo.save(diffTx);
          differenceTransactionId = savedDiffTx.id;
        }

        shift.status = 'CLOSED';
        shift.cash_in_total = preCloseSummary.cash_in_total;
        shift.cash_out_total = preCloseSummary.cash_out_total;
        shift.expected_cash = expectedCash;
        shift.return_summary_snapshot = {
          cash_refunds_total: preCloseSummary.cash_refunds_total,
          refunds_total: preCloseSummary.refunds_total,
          returns_count: preCloseSummary.returns_count,
          returns_total: preCloseSummary.returns_total,
        };
        shift.actual_cash = actualCash;
        shift.difference_amount = differenceAmount;
        shift.denominations = dto.denominations?.length ? dto.denominations : null;
        shift.closing_note = dto.closing_note?.trim() || null;
        shift.closed_at = new Date();
        shift.closed_by_id = actorId;
        shift.close_request_key = dto.close_request_key;
        shift.difference_transaction_id = differenceTransactionId;

        const savedShift = await shiftRepo.save(shift);
        const summary = await this.buildSummaryInTx(savedShift, manager);

        return {
          ...summary,
          is_existing: false,
        };
      });
    } catch (err) {
      this.rethrowIfConflict(err);
    }
  }

  async listShifts(query: ListPosShiftsQueryDto, actor: any) {
    const actorId = this.getActorId(actor);
    const canViewAll = await hasPermission(actor, this.permCache, 'POS_SHIFT', 'delete');
    const page = Math.max(1, Number(query?.page || 1));
    const limit = Math.min(100, Math.max(1, Number(query?.limit || 20)));

    if (!canViewAll && query?.cashier_id && Number(query.cashier_id) !== actorId) {
      throw new ForbiddenException(
        'Bạn không có quyền xem danh sách ca của thu ngân khác (cần quyền POS_SHIFT:delete)',
      );
    }

    const qb = this.shiftRepo
      .createQueryBuilder('shift')
      .leftJoinAndSelect('shift.cashier', 'cashier')
      .leftJoinAndSelect('shift.closed_by', 'closed_by')
      .leftJoinAndSelect('shift.cash_account', 'cash_account');

    if (!canViewAll) {
      qb.andWhere('shift.cashier_id = :actorId', { actorId });
    } else if (query?.cashier_id) {
      qb.andWhere('shift.cashier_id = :cashierId', {
        cashierId: Number(query.cashier_id),
      });
    }

    if (query?.status) {
      qb.andWhere('shift.status = :status', { status: query.status });
    }
    if (query?.register_code?.trim()) {
      qb.andWhere('shift.register_code = :registerCode', {
        registerCode: query.register_code.trim(),
      });
    }
    if (query?.date_from) {
      qb.andWhere('shift.business_date >= :dateFrom', {
        dateFrom: query.date_from,
      });
    }
    if (query?.date_to) {
      qb.andWhere('shift.business_date <= :dateTo', {
        dateTo: query.date_to,
      });
    }

    qb.orderBy('shift.opened_at', 'DESC').addOrderBy('shift.id', 'DESC');
    qb.skip((page - 1) * limit).take(limit);

    const [rows, total] = await qb.getManyAndCount();
    return {
      data: rows.map((r) => this.sanitizeShift(r)),
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
    };
  }
}
