import { AiConversation } from '../../../ai/entities/ai-conversation.entity';
import { AiConversationMessage } from '../../../ai/entities/ai-conversation-message.entity';
import { AiDraft } from '../../../ai/entities/ai-draft.entity';
import { TenantContext } from '../../../common/tenancy/tenant-context';
import { TenantEntitlement } from '../../../common/packages/tenant-entitlement.entity';
import { Material } from '../../../materials/material.entity';
import { PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { Supplier } from '../../../suppliers/supplier.entity';
import { User } from '../../../users/entities/user.entity';
import { demoScenarios } from '../demo-scenarios/registry';
import {
  ensureAiEntitlement, ensurePendingDrafts, S13_DRAFTS, S13_PACKAGE, showcaseS13Scenario,
} from '../demo-scenarios/showcase-s13';

const now = new Date('2026-12-24T03:00:00Z');

function makeCtx(state: { entitlement?: any; drafts?: any[]; purchaseOrders?: Array<{ po_code: string }>; conversation?: any; messages?: any[] } = {}) {
  const store = {
    entitlement: state.entitlement ?? null,
    drafts: [...(state.drafts ?? [])],
    purchaseOrders: [...(state.purchaseOrders ?? [])],
    conversation: state.conversation ?? null as any,
    messages: [...(state.messages ?? [])] as any[],
  };
  const repos = new Map<unknown, any>();
  repos.set(TenantEntitlement, {
    findOneBy: jest.fn(async () => store.entitlement),
    update: jest.fn(async (_w: any, patch: any) => { Object.assign(store.entitlement, patch); }),
    save: jest.fn(async (row: any) => { store.entitlement = { id: 1, ...row }; return store.entitlement; }),
  });
  repos.set(User, { findOneBy: jest.fn(async () => ({ id: 7, username: 'admin' })) });
  repos.set(Supplier, { find: jest.fn(async () => [{ id: 3, name: 'Công ty Test 01' }]) });
  repos.set(Material, { find: jest.fn(async () => [{ id: 4, name: 'Nguyên phụ liệu Test 01' }]) });
  repos.set(PurchaseOrder, {
    findOneBy: jest.fn(async ({ po_code }: { po_code: string }) =>
      store.purchaseOrders.find(p => p.po_code === po_code) ?? null,
    ),
  });
  repos.set(AiDraft, {
    find: jest.fn(async () => store.drafts),
    save: jest.fn(async (row: any) => { const d = { id: `d-${store.drafts.length + 1}`, ...row }; store.drafts.push(d); return d; }),
  });
  repos.set(AiConversation, {
    findOneBy: jest.fn(async () => store.conversation),
    save: jest.fn(async (row: any) => (store.conversation = { id: 'c-1', ...row })),
  });
  repos.set(AiConversationMessage, {
    find: jest.fn(async ({ where }: any = {}) =>
      store.messages.filter(m => !where?.conversation_id || m.conversation_id === where.conversation_id),
    ),
    save: jest.fn(async (row: any) => { store.messages.push(row); return row; }),
  });
  const manager: any = {
    getRepository: (entity: unknown) => repos.get(entity),
    transaction: jest.fn(async (cb: (tx: any) => Promise<any>) => {
      const snapshot = {
        drafts: structuredClone(store.drafts),
        conversation: structuredClone(store.conversation),
        messages: structuredClone(store.messages),
      };
      try {
        return await cb(manager);
      } catch (err) {
        store.drafts = snapshot.drafts;
        store.conversation = snapshot.conversation;
        store.messages = snapshot.messages;
        throw err;
      }
    }),
  };
  return { ctx: { manager, now } as any, repos, store };
}

const run = <T>(fn: () => Promise<T>) => TenantContext.run({ tenantId: 'demo-tenant', schema: 'demo' }, fn);

describe('S13 gói AI và nháp AI cho video AI-008/009/012', () => {
  it('được đăng ký, không opt-in', () => {
    const scenario = demoScenarios.find(s => s.code === 'S13');
    expect(scenario).toBeDefined();
    expect(scenario!.optIn).toBeFalsy();
    for (const d of S13_DRAFTS) expect(d.po_code).toMatch(/^DEMO-S13-PO-\d{2}$/);
  });

  it('bật gói AI đúng tenant đang seed, lần 2 không ghi thêm', async () => {
    const t = makeCtx();
    await expect(run(() => ensureAiEntitlement(t.ctx))).resolves.toBe(true);
    expect(t.repos.get(TenantEntitlement).findOneBy).toHaveBeenCalledWith({ tenant_id: 'demo-tenant', package_key: S13_PACKAGE });
    expect(t.store.entitlement).toMatchObject({ tenant_id: 'demo-tenant', package_key: 'AI', enabled: true });
    await expect(run(() => ensureAiEntitlement(t.ctx))).resolves.toBe(false);
    expect(t.repos.get(TenantEntitlement).save).toHaveBeenCalledTimes(1);
  });

  it('bật lại gói AI đã tắt hoặc hết hạn thay vì tạo dòng mới', async () => {
    const t = makeCtx({ entitlement: { id: 9, enabled: false, valid_until: null } });
    await expect(run(() => ensureAiEntitlement(t.ctx))).resolves.toBe(true);
    expect(t.repos.get(TenantEntitlement).save).not.toHaveBeenCalled();
    expect(t.store.entitlement.enabled).toBe(true);
  });

  it('tạo 2 nháp đơn mua ở trạng thái chờ duyệt, gắn vào tin nhắn trợ lý', async () => {
    const t = makeCtx();
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.drafts).toHaveLength(2);
    for (const d of t.store.drafts) {
      expect(d).toMatchObject({ kind: 'purchase_order', status: 'pending', created_by: 7 });
      expect(d.expires_at.getTime()).toBeGreaterThan(now.getTime());
      expect(d.payload).toMatchObject({ supplier_id: 3, note: 'DEMO-S13' });
      expect(d.payload.items[0]).toMatchObject({ material_id: 4 });
    }
    const assistant = t.store.messages.filter(m => m.role === 'assistant');
    expect(assistant.map(m => m.drafts[0].id)).toEqual(t.store.drafts.map(d => d.id));
  });

  it('chạy lần 2 không nhân đôi; chỉ bù nháp đã bị xử lý', async () => {
    const t = makeCtx();
    await ensurePendingDrafts(t.ctx);
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(false);
    expect(t.store.drafts).toHaveLength(2);

    t.store.drafts[0].status = 'rejected'; // find() giả lập chỉ trả nháp pending
    t.store.drafts = t.store.drafts.filter(d => d.status === 'pending');
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.drafts).toHaveLength(2);
    expect(t.repos.get(AiConversation).save).toHaveBeenCalledTimes(1);
  });

  it('báo lỗi rõ khi thiếu tài khoản, nhà cung cấp hoặc vật tư', async () => {
    const noUser = makeCtx();
    noUser.repos.get(User).findOneBy.mockResolvedValue(null);
    await expect(ensurePendingDrafts(noUser.ctx)).rejects.toThrow('Thiếu tài khoản');
    const noSupplier = makeCtx();
    noSupplier.repos.get(Supplier).find.mockResolvedValue([]);
    await expect(ensurePendingDrafts(noSupplier.ctx)).rejects.toThrow('Thiếu nhà cung cấp');
  });

  it('ghi nháp và cặp tin nhắn trong một transaction; rollback nếu lưu tin nhắn lỗi', async () => {
    const t = makeCtx();
    t.repos.get(AiConversationMessage).save.mockRejectedValueOnce(new Error('DB write failed'));
    await expect(ensurePendingDrafts(t.ctx)).rejects.toThrow('DB write failed');
    expect(t.ctx.manager.transaction).toHaveBeenCalledTimes(1);
    expect(t.store.drafts).toHaveLength(0);
    expect(t.store.messages).toHaveLength(0);
    expect(t.store.conversation).toBeNull();
  });

  it('bổ sung cặp tin nhắn khi chạy lại gặp nháp pending thiếu tin nhắn liên kết', async () => {
    const future = new Date(now.getTime() + 86_400_000);
    const t = makeCtx({
      drafts: [
        {
          id: 'd-orphan-1',
          kind: 'purchase_order',
          status: 'pending',
          created_by: 7,
          expires_at: future,
          payload: {
            supplier_id: 3,
            po_code: 'DEMO-S13-PO-01',
            items: [{ material_id: 4, description: 'Nguyên phụ liệu Test 01', quantity: 10, unit_price: 20_000 }],
          },
        },
        {
          id: 'd-linked-2',
          kind: 'purchase_order',
          status: 'pending',
          created_by: 7,
          expires_at: future,
          payload: {
            supplier_id: 3,
            po_code: 'DEMO-S13-PO-02',
            items: [{ material_id: 4, description: 'Nguyên phụ liệu Test 01', quantity: 5, unit_price: 25_000 }],
          },
        },
      ],
      conversation: { id: 'c-1', user_id: 7, title: 'DEMO-S13 Soạn nháp đơn mua hàng' },
      messages: [
        {
          conversation_id: 'c-1',
          role: 'assistant',
          content: 'Đã soạn',
          drafts: [{ id: 'd-linked-2', kind: 'purchase_order', title: 'Nháp đơn mua DEMO-S13-PO-02', summary: 'x' }],
        },
      ],
    });

    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.drafts).toHaveLength(2);
    const assistant = t.store.messages.filter(m => m.role === 'assistant');
    expect(assistant.some(m => m.drafts?.some((d: any) => d.id === 'd-orphan-1'))).toBe(true);
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(false);
  });

  it('thêm hậu tố -2, -3 cho po_code khi PurchaseOrder đã dùng mã và vẫn idempotent ở lần chạy tiếp theo', async () => {
    const t = makeCtx({
      purchaseOrders: [{ po_code: 'DEMO-S13-PO-01' }, { po_code: 'DEMO-S13-PO-01-2' }],
    });
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.drafts.map(d => d.payload.po_code)).toEqual(['DEMO-S13-PO-01-3', 'DEMO-S13-PO-02']);
    expect(t.store.messages.filter(m => m.role === 'assistant').map(m => m.drafts[0].title)).toEqual([
      'Nháp đơn mua DEMO-S13-PO-01-3',
      'Nháp đơn mua DEMO-S13-PO-02',
    ]);
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(false);
    expect(t.store.drafts).toHaveLength(2);
  });

  it('gán created_at tăng nghiêm ngặt cho 4 tin theo thứ tự hỏi1, đáp1, hỏi2, đáp2', async () => {
    const t = makeCtx();
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);

    expect(t.store.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect(t.store.messages[1].drafts[0].id).toBe(t.store.drafts[0].id);
    expect(t.store.messages[3].drafts[0].id).toBe(t.store.drafts[1].id);

    const times = t.store.messages.map(m => {
      expect(m.created_at).toBeInstanceOf(Date);
      return m.created_at.getTime();
    });
    expect(times[0]).toBeGreaterThan(now.getTime());
    expect(times[1]).toBeGreaterThan(times[0]);
    expect(times[2]).toBeGreaterThan(times[1]);
    expect(times[3]).toBeGreaterThan(times[2]);
  });

  it('chạy lại để bù tin cho nháp cũ hoặc nháp mới vẫn giữ created_at tăng sau tin cũ', async () => {
    const future = new Date(now.getTime() + 86_400_000);
    const oldAnchorMs = now.getTime() + 5_000;
    const t = makeCtx({
      drafts: [
        {
          id: 'd-orphan-1',
          kind: 'purchase_order',
          status: 'pending',
          created_by: 7,
          expires_at: future,
          payload: {
            supplier_id: 3,
            po_code: 'DEMO-S13-PO-01',
            items: [{ material_id: 4, description: 'Nguyên phụ liệu Test 01', quantity: 10, unit_price: 20_000 }],
          },
        },
      ],
      conversation: { id: 'c-1', user_id: 7, title: 'DEMO-S13 Soạn nháp đơn mua hàng' },
      messages: [
        {
          conversation_id: 'c-1',
          role: 'user',
          content: 'Tin cũ trước đó',
          created_at: new Date(oldAnchorMs),
        },
      ],
    });

    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.messages.map(m => m.role)).toEqual(['user', 'user', 'assistant', 'user', 'assistant']);
    const addedTimes = t.store.messages.slice(1).map(m => m.created_at.getTime());
    expect(addedTimes[0]).toBeGreaterThan(oldAnchorMs);
    expect(addedTimes[1]).toBeGreaterThan(addedTimes[0]);
    expect(addedTimes[2]).toBeGreaterThan(addedTimes[1]);
    expect(addedTimes[3]).toBeGreaterThan(addedTimes[2]);

    // Xử lý mất 1 nháp rồi chạy lại: tin bù mới tiếp tục tăng sau tin mới nhất.
    const latestBeforeRerun = addedTimes[3];
    t.store.drafts.shift();
    await expect(ensurePendingDrafts(t.ctx)).resolves.toBe(true);
    expect(t.store.messages).toHaveLength(7);
    const compensatedTimes = t.store.messages.slice(5).map(m => m.created_at.getTime());
    expect(compensatedTimes[0]).toBeGreaterThan(latestBeforeRerun);
    expect(compensatedTimes[1]).toBeGreaterThan(compensatedTimes[0]);
  });

  it('kịch bản trả created rồi skipped', async () => {
    const t = makeCtx();
    t.repos.get(TenantEntitlement).findOneBy.mockImplementation(async () => t.store.entitlement);
    await expect(run(() => showcaseS13Scenario.run(t.ctx))).resolves.toBe('created');
    await expect(run(() => showcaseS13Scenario.run(t.ctx))).resolves.toBe('skipped');
  });
});
