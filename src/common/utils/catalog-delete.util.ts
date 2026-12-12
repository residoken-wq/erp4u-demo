import { ConflictException, NotFoundException } from '@nestjs/common';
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
  if (labels.length > 0) {
    throw new ConflictException({
      statusCode: 409,
      code: 'CATALOG_IN_USE',
      message: `${subject} đã phát sinh ${labels.join(', ')} nên không thể xoá. Hãy dùng "Ngừng sử dụng" để ẩn khỏi danh sách.`,
      references: labels,
    });
  }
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

async function runCatalogTx<T>(repo: any, fn: (manager: EntityManager, txRepo: any) => Promise<T>): Promise<T> {
  const manager = repo?.manager;
  if (manager && typeof manager.transaction === 'function') {
    return manager.transaction((tx: EntityManager) => fn(tx, tx.getRepository(repo.target)));
  }
  return fn(manager, repo);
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
  guard?: (row: T) => void;
  actor?: CatalogActor | null;
  reason?: string | null;
  snapshot?: (row: T) => Record<string, unknown>;
}

/** Xoá bản ghi danh mục nếu chưa có chứng từ tham chiếu; ngược lại 409. Ghi nhật ký người xoá. */
export async function removeCatalogRecord<T extends { id: number }>(opts: CatalogRemoveOptions<T>) {
  return runCatalogTx(opts.repo, async (manager, repo) => {
    const row: T | null = await repo.findOne({ where: { id: opts.id } });
    if (!row) throw new NotFoundException(opts.notFoundMessage);
    opts.guard?.(row);
    const subject = opts.subject(row);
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
  });
}

export interface CatalogSetActiveOptions<T> {
  repo: any;
  id: number;
  active: boolean;
  module: string;
  notFoundMessage: string;
  subject: (row: T) => string;
  guard?: (row: T, active: boolean) => void;
  actor?: CatalogActor | null;
  reason?: string | null;
}

/** Ngừng sử dụng / kích hoạt lại bản ghi danh mục (cột is_active) và ghi nhật ký. */
export async function setCatalogActive<T extends { id: number; is_active?: boolean }>(opts: CatalogSetActiveOptions<T>) {
  return runCatalogTx(opts.repo, async (manager, repo) => {
    const row: T | null = await repo.findOne({ where: { id: opts.id } });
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
