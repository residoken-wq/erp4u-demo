import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { In } from 'typeorm';
import type { EntityManager } from 'typeorm';

/**
 * DEL-SOFT: chặn xoá danh mục đã phát sinh chứng từ, gợi ý "Ngừng sử dụng", và ghi nhật ký ai xoá / ngừng dùng.
 * Kiểm tham chiếu bằng count qua tên entity (không import entity của package khác).
 */

export interface CatalogReferenceCheck {
  /** Tên entity đăng ký với TypeORM, ví dụ 'SalesOrder'. */
  entity: string;
  where: Record<string, unknown>;
  /** Nhãn tiếng Việt hiển thị trong thông báo, ví dụ 'đơn bán'. */
  label: string;
}

export interface CatalogActor {
  id?: number | null;
  username?: string | null;
  full_name?: string | null;
}

/** Đếm tham chiếu; trả về nhãn của các loại chứng từ đang tham chiếu. Entity không có trong tenant thì bỏ qua. */
export async function findCatalogReferences(
  manager: EntityManager,
  checks: CatalogReferenceCheck[],
): Promise<string[]> {
  const found: string[] = [];
  for (const check of checks) {
    let count = 0;
    try {
      const repo = manager.getRepository<any>(check.entity);
      count = await repo.count({ where: check.where });
    } catch (err) {
      // Entity chưa đăng ký (module không bật) thì coi như không có tham chiếu
      if (isMissingMetadataError(err)) continue;
      throw err;
    }
    if (count > 0 && !found.includes(check.label)) found.push(check.label);
  }
  return found;
}

function isMissingMetadataError(err: unknown): boolean {
  const name = (err as { name?: string } | null)?.name ?? '';
  const message = (err as { message?: string } | null)?.message ?? '';
  return name === 'EntityMetadataNotFoundError' || /No metadata for/i.test(message);
}

/** Ném 409 nếu còn tham chiếu, kèm gợi ý "Ngừng sử dụng". */
export async function assertCatalogDeletable(
  manager: EntityManager,
  subject: string,
  checks: CatalogReferenceCheck[],
): Promise<void> {
  const labels = await findCatalogReferences(manager, checks);
  if (labels.length > 0) throw catalogInUseException(subject, labels);
}

export type CatalogAuditAction = 'DELETE' | 'DEACTIVATE' | 'REACTIVATE';

/** Ghi activity_logs cho thao tác xoá / ngừng dùng / kích hoạt lại (không cần migration). */
export async function logCatalogAction(
  manager: EntityManager,
  actor: CatalogActor | null | undefined,
  input: {
    action: CatalogAuditAction;
    module: string;
    entityId: number | string;
    description: string;
    reason?: string | null;
    snapshot?: Record<string, unknown>;
  },
): Promise<void> {
  let repo: any;
  try {
    repo = manager.getRepository<any>('ActivityLog');
  } catch (err) {
    if (isMissingMetadataError(err)) return;
    throw err;
  }
  const reason = typeof input.reason === 'string' && input.reason.trim() ? input.reason.trim().slice(0, 500) : null;
  await repo.save(
    repo.create({
      user_id: actor?.id ?? null,
      username: actor?.username ?? null,
      full_name: actor?.full_name ?? null,
      action: input.action,
      module: input.module,
      entity_id: String(input.entityId),
      description: reason ? `${input.description}. Lý do: ${reason}` : input.description,
      details: { reason, ...(input.snapshot ? { snapshot: input.snapshot } : {}) },
    }),
  );
}

/** Đọc tuỳ chọn hiện bản ghi ngừng dùng từ query (?include_inactive=true). */
export function parseIncludeInactive(raw: unknown): boolean {
  if (raw === true) return true;
  const s = String(raw ?? '').trim().toLowerCase();
  return s === 'true' || s === '1' || s === 'yes';
}

async function runCatalogTx<T>(
  repo: any,
  fn: (manager: EntityManager, txRepo: any, inTx: boolean) => Promise<T>,
): Promise<T> {
  const manager = repo?.manager;
  if (manager && typeof manager.transaction === 'function') {
    return manager.transaction((tx: EntityManager) => fn(tx, tx.getRepository(repo.target), true));
  }
  return fn(manager, repo, false);
}

/** Đọc bản ghi danh mục; trong transaction thì khoá dòng (SELECT ... FOR UPDATE) để chặn ghi song song. */
async function findCatalogRow<T>(repo: any, id: number, inTx: boolean): Promise<T | null> {
  return repo.findOne({ where: { id }, ...(inTx ? { lock: { mode: 'pessimistic_write' } } : {}) });
}

/** Lỗi vi phạm khoá ngoại của Postgres (23503). */
export function isForeignKeyViolation(err: unknown): boolean {
  const e = err as { code?: string; driverError?: { code?: string } } | null;
  return e?.code === '23503' || e?.driverError?.code === '23503';
}

function catalogInUseException(subject: string, labels: string[]): ConflictException {
  const what = labels.length > 0 ? labels.join(', ') : 'chứng từ hoặc dữ liệu liên quan';
  return new ConflictException({
    statusCode: 409,
    code: 'CATALOG_IN_USE',
    message: `${subject} đã phát sinh ${what} nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.`,
    references: labels,
  });
}

export interface CatalogRemoveOptions<T> {
  repo: any;
  id: number;
  module: string;
  notFoundMessage: string;
  /** Tên hiển thị trong thông báo, ví dụ "Khách hàng KH-2612-0001". */
  subject: (row: T) => string;
  references: (row: T) => CatalogReferenceCheck[];
  /** Kiểm tra thêm trước khi xoá (vd. kho hệ thống). */
  guard?: (row: T, manager: EntityManager) => void | Promise<void>;
  actor?: CatalogActor | null;
  reason?: string | null;
  snapshot?: (row: T) => Record<string, unknown>;
}

/** Xoá bản ghi danh mục nếu chưa có chứng từ tham chiếu; ngược lại 409. Ghi nhật ký người xoá. */
export async function removeCatalogRecord<T extends { id: number }>(opts: CatalogRemoveOptions<T>) {
  let subject = `#${opts.id}`;
  try {
    return await runCatalogTx(opts.repo, async (manager, repo, inTx) => {
      const row = await findCatalogRow<T>(repo, opts.id, inTx);
      if (!row) throw new NotFoundException(opts.notFoundMessage);
      await opts.guard?.(row, manager);
      subject = opts.subject(row);
      return deleteCheckedRow(manager, repo, row, subject, opts);
    });
  } catch (err) {
    // Lưới an toàn: bảng tham chiếu chưa có trong danh sách kiểm vẫn trả 409 thay vì 500
    if (isForeignKeyViolation(err)) throw catalogInUseException(subject, []);
    throw err;
  }
}

async function deleteCheckedRow<T extends { id: number }>(
  manager: EntityManager,
  repo: any,
  row: T,
  subject: string,
  opts: CatalogRemoveOptions<T>,
) {
  await assertCatalogDeletable(manager, subject, opts.references(row));
  await repo.delete(opts.id);
  await logCatalogAction(manager, opts.actor, {
    action: 'DELETE',
    module: opts.module,
    entityId: opts.id,
    description: `Xoá ${subject}`,
    reason: opts.reason,
    snapshot: opts.snapshot?.(row),
  });
  return { deleted: true, id: opts.id };
}

export interface CatalogSetActiveOptions<T> {
  repo: any;
  id: number;
  active: boolean;
  module: string;
  notFoundMessage: string;
  subject: (row: T) => string;
  guard?: (row: T, active: boolean) => void;
  afterChange?: (row: T, active: boolean, manager: EntityManager) => void | Promise<void>;
  actor?: CatalogActor | null;
  reason?: string | null;
}

/** Ngừng sử dụng / kích hoạt lại bản ghi danh mục (cột is_active) và ghi nhật ký. */
export async function setCatalogActive<T extends { id: number; is_active?: boolean }>(opts: CatalogSetActiveOptions<T>) {
  return runCatalogTx(opts.repo, async (manager, repo, inTx) => {
    const row = await findCatalogRow<T>(repo, opts.id, inTx);
    if (!row) throw new NotFoundException(opts.notFoundMessage);
    opts.guard?.(row, opts.active);
    if (row.is_active !== opts.active) {
      await repo.update(opts.id, { is_active: opts.active });
      await logCatalogAction(manager, opts.actor, {
        action: opts.active ? 'REACTIVATE' : 'DEACTIVATE',
        module: opts.module,
        entityId: opts.id,
        description: `${opts.active ? 'Kích hoạt lại' : 'Ngừng sử dụng'} ${opts.subject(row)}`,
        reason: opts.reason,
      });
    }
    await opts.afterChange?.(row, opts.active, manager);
    return { ...row, is_active: opts.active };
  });
}

/** Người thao tác từ req.user. */
export function catalogActorFromRequest(req: any): CatalogActor | null {
  const u = req?.user;
  if (!u) return null;
  return { id: u.id ?? u.userId ?? null, username: u.username ?? null, full_name: u.full_name ?? null };
}

/** Lý do từ body hoặc query (?reason=). */
export function catalogReasonFrom(body: any, query?: any): string | null {
  const raw = body?.reason ?? query?.reason;
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
}

/**
 * Chặn tạo chứng từ MỚI với bản ghi danh mục đã ngừng sử dụng (is_active === false).
 * Không dùng cho sửa / huỷ / đọc chứng từ cũ.
 */
export function assertCatalogActiveForNewDocument(
  row: { is_active?: boolean | null } | null | undefined,
  subject: string,
): void {
  if (row && row.is_active === false) {
    throw new BadRequestException(`${subject} đã ngừng sử dụng, không thể tạo chứng từ mới. Hãy kích hoạt lại trước khi dùng.`);
  }
}

/** Bỏ is_active khỏi payload cập nhật: đổi trạng thái chỉ qua deactivate/reactivate (có ghi nhật ký). */
export function stripCatalogActiveFlag<T extends Record<string, any>>(data: T | null | undefined): T {
  if (!data || typeof data !== 'object') return (data ?? {}) as T;
  const { is_active: _ignored, ...rest } = data as any;
  return rest as T;
}

/**
 * Kiểm danh sách id danh mục (theo tên entity) còn hoạt động trước khi tạo chứng từ mới.
 * Không cần import entity của package khác. Entity chưa đăng ký hoặc repo không đọc được thì bỏ qua.
 */
export async function assertCatalogIdsActiveForNewDocument(
  manager: EntityManager | null | undefined,
  entity: string,
  ids: Array<number | string | null | undefined>,
  describe: (row: any) => string,
): Promise<void> {
  const uniq = Array.from(new Set(ids.map((v) => Number(v)).filter((v) => Number.isInteger(v) && v > 0)));
  if (uniq.length === 0 || typeof manager?.getRepository !== 'function') return;
  let repo: any;
  try {
    repo = manager.getRepository<any>(entity);
  } catch (err) {
    if (isMissingMetadataError(err)) return;
    throw err;
  }
  if (typeof repo?.find !== 'function') return;
  const rows: any[] = (await repo.find({ where: { id: In(uniq) } })) ?? [];
  for (const row of rows) assertCatalogActiveForNewDocument(row, describe(row));
}
