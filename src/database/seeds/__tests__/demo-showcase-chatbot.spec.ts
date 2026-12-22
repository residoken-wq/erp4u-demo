import { ChatbotBrief } from '../../../chatbot/entities/chatbot-brief.entity';
import { ChatbotConsent } from '../../../chatbot/entities/chatbot-consent.entity';
import { ChatbotConversation } from '../../../chatbot/entities/chatbot-conversation.entity';
import { ChatbotMessage } from '../../../chatbot/entities/chatbot-message.entity';
import { ChatbotRequest } from '../../../chatbot/entities/chatbot-request.entity';
import { ChatbotSession } from '../../../chatbot/entities/chatbot-session.entity';
import { Product } from '../../../products/product.entity';
import { POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { Supplier } from '../../../suppliers/supplier.entity';
import {
  DEMO_CHAT_CONVERSATIONS, DEMO_PO_GC, demoUuid, ensureChatbotDemo, ensureOutsourcingPrintOrders,
} from '../demo-scenarios/showcase-chatbot';

// Bộ lọc của tab “Xếp Sơ Đồ Đa Mặt” (frontend UnifiedDesignWorkflow.fetchPOs), lặp lại để test điều kiện hiển thị.
const visibleInDesignTab = (po: any) =>
  po.type === 'OUTSOURCING' && ['DRAFT', 'ORDERED', 'SENT', 'CONFIRMED'].includes(po.status) &&
  po.items.some((i: any) => (i.description || '').toLowerCase().includes('gia công in'));

function chatbotCtx(existingCodes: string[] = []) {
  const saved = new Map<unknown, any[]>();
  let nextId = 1;
  const repos = new Map<unknown, any>();
  const repo = (entity: unknown) => {
    if (!repos.has(entity)) {
      repos.set(entity, {
        existsBy: jest.fn(async (where: any) => entity === ChatbotConversation && existingCodes.includes(where.public_code)),
        save: jest.fn(async (row: any) => {
          const stored = { id: `id-${nextId++}`, ...row };
          saved.set(entity, [...(saved.get(entity) ?? []), stored]);
          return stored;
        }),
      });
    }
    return repos.get(entity);
  };
  const tx = { getRepository: repo };
  const manager = { transaction: jest.fn(async (cb: any) => cb(tx)) };
  return { ctx: { manager, now: new Date('2026-12-22T03:00:00Z') } as any, saved };
}

describe('S11 dữ liệu chatbot demo', () => {
  it('chỉ dùng khách giả rõ ràng, có consent khi có yêu cầu tư vấn', () => {
    expect(DEMO_CHAT_CONVERSATIONS.length).toBeGreaterThanOrEqual(2);
    expect(DEMO_CHAT_CONVERSATIONS.length).toBeLessThanOrEqual(3);
    for (const c of DEMO_CHAT_CONVERSATIONS) {
      expect(c.customer.name).toMatch(/^Khách Test \d{2}$/);
      expect(c.customer.email).toMatch(/^khachtest\d{2}@example\.com$/);
      expect(c.customer.phone).toMatch(/^0900000\d{3}$/);
      expect(c.publicCode.length).toBeLessThanOrEqual(8);
      expect(c.messages.length).toBeGreaterThan(0);
    }
    expect(DEMO_CHAT_CONVERSATIONS.filter(c => c.request).length).toBeGreaterThanOrEqual(1);
    expect(DEMO_CHAT_CONVERSATIONS.filter(c => c.request).length).toBeLessThanOrEqual(2);
  });

  it('tạo hội thoại, tin nhắn, brief, consent và yêu cầu ở trạng thái mới/đang xử lý', async () => {
    const { ctx, saved } = chatbotCtx();
    await expect(ensureChatbotDemo(ctx)).resolves.toBe(true);
    expect(saved.get(ChatbotConversation)).toHaveLength(DEMO_CHAT_CONVERSATIONS.length);
    expect(saved.get(ChatbotSession)!.every(s => s.revoked_at)).toBe(true);
    expect(saved.get(ChatbotBrief)).toHaveLength(DEMO_CHAT_CONVERSATIONS.length);
    const messageCount = DEMO_CHAT_CONVERSATIONS.reduce((n, c) => n + c.messages.length, 0);
    expect(saved.get(ChatbotMessage)).toHaveLength(messageCount);
    const requests = saved.get(ChatbotRequest)!;
    expect(requests.length).toBe(DEMO_CHAT_CONVERSATIONS.filter(c => c.request).length);
    expect(saved.get(ChatbotConsent)).toHaveLength(requests.length);
    for (const request of requests) {
      expect(['received', 'assigned', 'contacted']).toContain(request.status);
      expect(request.code).toMatch(/^DEMO-S11-YC\d{2}$/);
      expect(request.consent_id).toEqual(expect.any(String));
      expect(request.contact.email).toMatch(/@example\.com$/);
      expect(request.idempotency_key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set(requests.map(r => r.idempotency_key)).size).toBe(requests.length);
  });

  it('idempotent: chạy lại khi hội thoại đã có thì không ghi gì', async () => {
    const { ctx, saved } = chatbotCtx(DEMO_CHAT_CONVERSATIONS.map(c => c.publicCode));
    await expect(ensureChatbotDemo(ctx)).resolves.toBe(false);
    expect(saved.size).toBe(0);
  });

  it('demoUuid tất định và khác nhau theo mã', () => {
    expect(demoUuid('A')).toBe(demoUuid('A'));
    expect(demoUuid('A')).not.toBe(demoUuid('B'));
  });
});

describe('S11 PO gia công in (tab Xếp Sơ Đồ Đa Mặt)', () => {
  function poCtx(existing: Record<string, any> = {}) {
    const created: any[] = [];
    const orders = {
      findOneBy: jest.fn(async ({ po_code }: any) => existing[po_code] ?? null),
      update: jest.fn(),
    };
    const suppliers = {
      findOneBy: jest.fn().mockResolvedValue(null),
      save: jest.fn(async (row: any) => ({ id: 7, ...row })),
    };
    const products = { findOneByOrFail: jest.fn(async ({ sku }: any) => ({ id: Number(sku.slice(-2)), sku })) };
    const byEntity = new Map<unknown, any>([[PurchaseOrder, orders], [Supplier, suppliers], [Product, products]]);
    const purchasing = {
      createPO: jest.fn(async (data: any) => {
        const po = { id: created.length + 100, type: POType.MATERIAL, status: 'DRAFT', items: data.items, ...data };
        created.push(po);
        return po;
      }),
    };
    const ctx = {
      manager: { getRepository: (e: unknown) => byEntity.get(e) },
      purchasing, customers: {}, inventory: {}, cashAccounts: {},
    } as any;
    return { ctx, orders, suppliers, purchasing, created };
  }

  it('tạo PO_GC thỏa điều kiện lọc và đặt loại OUTSOURCING', async () => {
    const fixtures = jest.spyOn(require('../demo-scenarios/fixtures'), 'ensureFixtures').mockResolvedValue({} as any);
    try {
      const { ctx, orders, suppliers, purchasing, created } = poCtx();
      await expect(ensureOutsourcingPrintOrders(ctx)).resolves.toBe(true);
      expect(suppliers.save).toHaveBeenCalledWith(expect.objectContaining({
        code: 'DEMO-S11-NCC-GC', type: 'PROCESSING', email: expect.stringMatching(/@example\.com$/),
      }));
      expect(purchasing.createPO).toHaveBeenCalledTimes(DEMO_PO_GC.length);
      for (const po of created) {
        expect(po.po_code).toMatch(/^DEMO-S11-POGC-\d{2}$/);
        expect(po.note).toBe('DEMO-S11');
        expect(visibleInDesignTab({ ...po, type: POType.OUTSOURCING })).toBe(true);
        expect(orders.update).toHaveBeenCalledWith({ id: po.id }, { type: POType.OUTSOURCING });
      }
    } finally {
      fixtures.mockRestore();
    }
  });

  it('idempotent: bỏ qua khi PO đã có, báo lỗi khi mã bị dùng cho chứng từ khác', async () => {
    const existing = Object.fromEntries(DEMO_PO_GC.map(d => [d.code, { note: 'DEMO-S11', type: POType.OUTSOURCING }]));
    const { ctx, purchasing } = poCtx(existing);
    await expect(ensureOutsourcingPrintOrders(ctx)).resolves.toBe(false);
    expect(purchasing.createPO).not.toHaveBeenCalled();

    const clash = poCtx({ [DEMO_PO_GC[0].code]: { note: 'khác', type: POType.MATERIAL } });
    await expect(ensureOutsourcingPrintOrders(clash.ctx)).rejects.toThrow('đã được sử dụng');
  });
});
