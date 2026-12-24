import { AiConversation } from '../../../ai/entities/ai-conversation.entity';
import { AiConversationMessage } from '../../../ai/entities/ai-conversation-message.entity';
import { AiDraft } from '../../../ai/entities/ai-draft.entity';
import { TenantContext } from '../../../common/tenancy/tenant-context';
import { TenantEntitlement } from '../../../common/packages/tenant-entitlement.entity';
import { Material } from '../../../materials/material.entity';
import { Supplier } from '../../../suppliers/supplier.entity';
import { User } from '../../../users/entities/user.entity';
import type { Scenario } from './index';
import type { ShowcaseScenarioContext } from './showcase';

/**
 * Dữ liệu demo S13: bật gói AI cho tenant đang seed và tạo bản nháp AI đơn mua đang chờ duyệt
 * cho video AI-008 (duyệt nháp), AI-009 (bỏ nháp). AI-012 dùng ảnh giả ở tools/kh-screenshots/fixtures/.
 * Toàn bộ là dữ liệu giả, idempotent. AI chỉ gợi ý: nháp luôn ở trạng thái `pending` chờ người duyệt.
 */
export const marker = 'DEMO-S13';
export const S13_PACKAGE = 'AI';
export const S13_VALID_UNTIL = new Date('2099-12-31T23:59:59Z');
export const S13_OWNER_USERNAME = 'admin';
export const S13_CONVERSATION_TITLE = `${marker} Soạn nháp đơn mua hàng`;
export const S13_DRAFT_TTL_DAYS = 30;
export const S13_DRAFTS = [
  { po_code: `${marker}-PO-01`, quantity: 10, unit_price: 20_000 },
  { po_code: `${marker}-PO-02`, quantity: 5, unit_price: 25_000 },
] as const;

type S13Context = Pick<ShowcaseScenarioContext, 'manager' | 'now'>;

/** Bật gói AI cho đúng tenant đang seed (upsert theo tenant_id + package_key). */
export async function ensureAiEntitlement(ctx: S13Context) {
  const repo = ctx.manager.getRepository(TenantEntitlement);
  const where = { tenant_id: TenantContext.current().tenantId, package_key: S13_PACKAGE };
  const existing = await repo.findOneBy(where);
  const stillValid = existing?.valid_until == null || existing.valid_until > ctx.now;
  if (existing?.enabled && stillValid) return false;
  if (existing) await repo.update({ id: existing.id }, { enabled: true, valid_until: S13_VALID_UNTIL });
  else await repo.save({ ...where, enabled: true, valid_until: S13_VALID_UNTIL, limits: null });
  return true;
}

// Nháp chờ duyệt: mỗi nháp gắn vào một tin nhắn trợ lý để thẻ nháp hiện trong Copilot.
export async function ensurePendingDrafts(ctx: S13Context) {
  const { manager, now } = ctx;
  const owner = await manager.getRepository(User).findOneBy({ username: S13_OWNER_USERNAME });
  if (!owner) throw new Error(`Thiếu tài khoản ${S13_OWNER_USERNAME} để gắn bản nháp.`);
  const supplier = (await manager.getRepository(Supplier).find({ order: { id: 'ASC' }, take: 1 }))[0];
  const material = (await manager.getRepository(Material).find({ order: { id: 'ASC' }, take: 1 }))[0];
  if (!supplier || !material) throw new Error('Thiếu nhà cung cấp hoặc vật tư demo để soạn nháp đơn mua.');

  const drafts = manager.getRepository(AiDraft);
  const pending = await drafts.find({ where: { created_by: owner.id, kind: 'purchase_order', status: 'pending' } });
  const live = new Set(pending.filter(d => d.expires_at > now).map(d => d.payload?.po_code));
  const missing = S13_DRAFTS.filter(d => !live.has(d.po_code));
  if (!missing.length) return false;

  const conversations = manager.getRepository(AiConversation);
  const conversation = await conversations.findOneBy({ user_id: owner.id, title: S13_CONVERSATION_TITLE })
    ?? await conversations.save({ user_id: owner.id, title: S13_CONVERSATION_TITLE });
  const messages = manager.getRepository(AiConversationMessage);
  const expires_at = new Date(now.getTime() + S13_DRAFT_TTL_DAYS * 86_400_000);
  for (const demo of missing) {
    const total = demo.quantity * demo.unit_price;
    const payload = {
      supplier_id: supplier.id, po_code: demo.po_code, note: marker,
      items: [{
        material_id: material.id, description: material.name, quantity: demo.quantity,
        unit_price: demo.unit_price, _display: { material_name: material.name },
      }],
      _display: { supplier_name: supplier.name },
    };
    const draft = await drafts.save({ kind: 'purchase_order', payload, status: 'pending', created_by: owner.id, expires_at });
    const title = `Nháp đơn mua ${demo.po_code}`;
    const summary = `${supplier.name} · ${material.name} × ${demo.quantity} · ${total.toLocaleString('vi-VN')} đ`;
    // Lưu tuần tự để created_at khác nhau, giữ đúng thứ tự hỏi → đáp.
    await messages.save({
      conversation_id: conversation.id, role: 'user',
      content: `Soạn nháp đơn mua ${demo.quantity} ${material.name} từ ${supplier.name}`,
    });
    await messages.save({
      conversation_id: conversation.id, role: 'assistant',
      content: 'Tôi đã soạn một bản nháp đơn mua hàng. Vui lòng kiểm tra và xác nhận hoặc bỏ nháp.',
      drafts: [{ id: draft.id, kind: 'purchase_order', title, summary }],
    });
  }
  return true;
}

export const showcaseS13Scenario: Scenario<S13Context> = {
  code: 'S13',
  title: 'Dữ liệu video AI-008/009/012: bật gói AI cho tenant, nháp AI đơn mua chờ duyệt',
  async run(ctx) {
    const results = [await ensureAiEntitlement(ctx), await ensurePendingDrafts(ctx)];
    return results.some(Boolean) ? 'created' : 'skipped';
  },
};
