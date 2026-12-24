import { AiConversation } from '../../../ai/entities/ai-conversation.entity';
import { AiConversationMessage } from '../../../ai/entities/ai-conversation-message.entity';
import { AiDraft } from '../../../ai/entities/ai-draft.entity';
import { TenantContext } from '../../../common/tenancy/tenant-context';
import { TenantEntitlement } from '../../../common/packages/tenant-entitlement.entity';
import { Material } from '../../../materials/material.entity';
import { PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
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

function isDraftForDemo(draft: AiDraft, baseCode: string) {
  const code = draft.payload?.po_code;
  if (typeof code !== 'string') return false;
  return code === baseCode || (code.startsWith(`${baseCode}-`) && /^\d+$/.test(code.slice(baseCode.length + 1)));
}

async function nextAvailablePoCode(
  poRepo: { findOneBy: (where: { po_code: string }) => Promise<PurchaseOrder | null> },
  baseCode: string,
  reserved: Set<string>,
) {
  let candidate = baseCode;
  let suffix = 2;
  while (reserved.has(candidate) || await poRepo.findOneBy({ po_code: candidate })) {
    candidate = `${baseCode}-${suffix++}`;
  }
  reserved.add(candidate);
  return candidate;
}

async function appendDraftMessages(
  messages: { save: (row: Partial<AiConversationMessage>) => Promise<unknown> },
  conversationId: string,
  draft: AiDraft,
  fallback: { supplierName: string; materialName: string; quantity: number; unitPrice: number; poCode: string },
  nextCreatedAt: () => Date,
) {
  const item = draft.payload?.items?.[0];
  const poCode = typeof draft.payload?.po_code === 'string' ? draft.payload.po_code : fallback.poCode;
  const quantity = Number(item?.quantity ?? fallback.quantity);
  const unitPrice = Number(item?.unit_price ?? fallback.unitPrice);
  const supplierName = draft.payload?._display?.supplier_name ?? fallback.supplierName;
  const materialName = item?._display?.material_name ?? item?.description ?? fallback.materialName;
  const total = quantity * unitPrice;
  const title = `Nháp đơn mua ${poCode}`;
  const summary = `${supplierName} · ${materialName} × ${quantity} · ${total.toLocaleString('vi-VN')} đ`;
  // PostgreSQL now() giữ nguyên suốt transaction nên gán created_at tăng từng ms để giữ đúng thứ tự hỏi → đáp.
  await messages.save({
    conversation_id: conversationId, role: 'user',
    content: `Soạn nháp đơn mua ${quantity} ${materialName} từ ${supplierName}`,
    created_at: nextCreatedAt(),
  });
  await messages.save({
    conversation_id: conversationId, role: 'assistant',
    content: 'Tôi đã soạn một bản nháp đơn mua hàng. Vui lòng kiểm tra và xác nhận hoặc bỏ nháp.',
    drafts: [{ id: draft.id, kind: 'purchase_order', title, summary }],
    created_at: nextCreatedAt(),
  });
}

// Nháp chờ duyệt: mỗi nháp gắn vào một tin nhắn trợ lý để thẻ nháp hiện trong Copilot.
export async function ensurePendingDrafts(ctx: S13Context) {
  const { manager, now } = ctx;
  return manager.transaction(async (tx) => {
    const owner = await tx.getRepository(User).findOneBy({ username: S13_OWNER_USERNAME });
    if (!owner) throw new Error(`Thiếu tài khoản ${S13_OWNER_USERNAME} để gắn bản nháp.`);
    const supplier = (await tx.getRepository(Supplier).find({ order: { id: 'ASC' }, take: 1 }))[0];
    const material = (await tx.getRepository(Material).find({ order: { id: 'ASC' }, take: 1 }))[0];
    if (!supplier || !material) throw new Error('Thiếu nhà cung cấp hoặc vật tư demo để soạn nháp đơn mua.');

    const drafts = tx.getRepository(AiDraft);
    const pending = await drafts.find({ where: { created_by: owner.id, kind: 'purchase_order', status: 'pending' } });
    const live = pending.filter((d) => d.expires_at > now);

    const conversations = tx.getRepository(AiConversation);
    let conversation = await conversations.findOneBy({ user_id: owner.id, title: S13_CONVERSATION_TITLE });
    const messages = tx.getRepository(AiConversationMessage);
    const existingMessages = conversation
      ? await messages.find({ where: { conversation_id: conversation.id } })
      : [];
    const linkedDraftIds = new Set<string>();
    let maxExistingMs = Number.NEGATIVE_INFINITY;
    for (const msg of existingMessages) {
      if (msg.role === 'assistant' && Array.isArray(msg.drafts)) {
        for (const item of msg.drafts) {
          if (item?.id) linkedDraftIds.add(item.id);
        }
      }
      const ts = msg.created_at instanceof Date
        ? msg.created_at.getTime()
        : msg.created_at != null
          ? new Date(msg.created_at).getTime()
          : Number.NaN;
      if (Number.isFinite(ts) && ts > maxExistingMs) maxExistingMs = ts;
    }

    const missing = S13_DRAFTS.filter((demo) => !live.some((d) => isDraftForDemo(d, demo.po_code)));
    const unlinked = S13_DRAFTS.flatMap((demo) =>
      live
        .filter((d) => isDraftForDemo(d, demo.po_code) && !linkedDraftIds.has(d.id))
        .map((draft) => ({ demo, draft })),
    );
    if (!missing.length && !unlinked.length) return false;

    conversation ??= await conversations.save({ user_id: owner.id, title: S13_CONVERSATION_TITLE });

    let nextMessageMs = Math.max(now.getTime(), maxExistingMs);
    const nextMessageAt = () => new Date(++nextMessageMs);

    for (const { demo, draft } of unlinked) {
      await appendDraftMessages(messages, conversation.id, draft, {
        supplierName: supplier.name,
        materialName: material.name,
        quantity: demo.quantity,
        unitPrice: demo.unit_price,
        poCode: demo.po_code,
      }, nextMessageAt);
      linkedDraftIds.add(draft.id);
    }

    if (missing.length > 0) {
      const purchaseOrders = tx.getRepository(PurchaseOrder);
      const reservedCodes = new Set(
        live.map((d) => d.payload?.po_code).filter((c): c is string => typeof c === 'string'),
      );
      const expires_at = new Date(now.getTime() + S13_DRAFT_TTL_DAYS * 86_400_000);
      for (const demo of missing) {
        const poCode = await nextAvailablePoCode(purchaseOrders, demo.po_code, reservedCodes);
        const payload = {
          supplier_id: supplier.id, po_code: poCode, note: marker,
          items: [{
            material_id: material.id, description: material.name, quantity: demo.quantity,
            unit_price: demo.unit_price, _display: { material_name: material.name },
          }],
          _display: { supplier_name: supplier.name },
        };
        const draft = await drafts.save({ kind: 'purchase_order', payload, status: 'pending', created_by: owner.id, expires_at });
        await appendDraftMessages(messages, conversation.id, draft, {
          supplierName: supplier.name,
          materialName: material.name,
          quantity: demo.quantity,
          unitPrice: demo.unit_price,
          poCode,
        }, nextMessageAt);
      }
    }
    return true;
  });
}

export const showcaseS13Scenario: Scenario<S13Context> = {
  code: 'S13',
  title: 'Dữ liệu video AI-008/009/012: bật gói AI cho tenant, nháp AI đơn mua chờ duyệt',
  async run(ctx) {
    const results = [await ensureAiEntitlement(ctx), await ensurePendingDrafts(ctx)];
    return results.some(Boolean) ? 'created' : 'skipped';
  },
};
