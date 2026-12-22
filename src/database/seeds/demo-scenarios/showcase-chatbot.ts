import { createHash } from 'crypto';
import { ChatbotBrief } from '../../../chatbot/entities/chatbot-brief.entity';
import { ChatbotConsent } from '../../../chatbot/entities/chatbot-consent.entity';
import { ChatbotConversation } from '../../../chatbot/entities/chatbot-conversation.entity';
import { ChatbotMessage } from '../../../chatbot/entities/chatbot-message.entity';
import { ChatbotRequest } from '../../../chatbot/entities/chatbot-request.entity';
import { ChatbotSession } from '../../../chatbot/entities/chatbot-session.entity';
import { Product } from '../../../products/product.entity';
import { POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { Supplier, SupplierType } from '../../../suppliers/supplier.entity';
import { ensureFixtures, productSku } from './fixtures';
import type { ShowcaseScenarioContext } from './showcase';

/**
 * Dữ liệu demo chatbot + PO gia công (S11). Toàn bộ là dữ liệu giả (@example.com, SĐT 0900000xxx),
 * chỉ để quay video hướng dẫn AI-014 / AI-019 / AI-021 / DES-005. Idempotent theo mã tự nhiên.
 */
const marker = 'DEMO-S11';

export interface DemoChatMessage { role: 'customer' | 'ai'; text: string }
export interface DemoChatConversation {
  number: number;
  publicCode: string;
  state: string;
  intent: string;
  unreadStaff: number;
  customer: { name: string; email: string; phone: string };
  messages: DemoChatMessage[];
  brief: { quantity: number; items: string[]; colors: string };
  request?: { code: string; status: string; summary: string };
}

const pad = (n: number) => String(n).padStart(2, '0');

export const DEMO_CHAT_CONVERSATIONS: readonly DemoChatConversation[] = [
  {
    number: 1, publicCode: 'DS11C01', state: 'collecting', intent: 'pricing', unreadStaff: 2,
    customer: { name: 'Khách Test 01', email: 'khachtest01@example.com', phone: '0900000001' },
    messages: [
      { role: 'customer', text: 'Cho mình hỏi giá Sản phẩm Test 01 với ạ?' },
      { role: 'ai', text: 'Chào bạn, Sản phẩm Test 01 là hàng minh họa. Bạn cần khoảng bao nhiêu cái để mình ghi nhận?' },
      { role: 'customer', text: 'Khoảng 20 cái, bên mình có giảm giá theo số lượng không?' },
    ],
    brief: { quantity: 20, items: ['Sản phẩm Test 01'], colors: 'Màu mẫu Test' },
  },
  {
    number: 2, publicCode: 'DS11C02', state: 'submitted', intent: 'quote', unreadStaff: 1,
    customer: { name: 'Khách Test 02', email: 'khachtest02@example.com', phone: '0900000002' },
    messages: [
      { role: 'customer', text: 'Mình muốn báo giá Sản phẩm Test 02 kèm in logo mẫu.' },
      { role: 'ai', text: 'Mình đã ghi nhận nhu cầu. Bạn để lại thông tin liên hệ để nhân viên gửi báo giá nhé.' },
      { role: 'customer', text: 'Ok, số điện thoại 0900000002.' },
    ],
    brief: { quantity: 50, items: ['Sản phẩm Test 02'], colors: 'Màu mẫu Test' },
    request: { code: `${marker}-YC01`, status: 'received', summary: 'Khách Test 02 cần báo giá 50 Sản phẩm Test 02 kèm in logo mẫu.' },
  },
  {
    number: 3, publicCode: 'DS11C03', state: 'waiting_sales', intent: 'product_info', unreadStaff: 0,
    customer: { name: 'Khách Test 03', email: 'khachtest03@example.com', phone: '0900000003' },
    messages: [
      { role: 'customer', text: 'Sản phẩm Test 03 có những màu nào vậy?' },
      { role: 'ai', text: 'Đây là dữ liệu minh họa nên mình chuyển cho nhân viên tư vấn hỗ trợ bạn thêm nhé.' },
    ],
    brief: { quantity: 10, items: ['Sản phẩm Test 03'], colors: 'Chưa rõ' },
    request: { code: `${marker}-YC02`, status: 'contacted', summary: 'Khách Test 03 hỏi màu sắc Sản phẩm Test 03, cần nhân viên liên hệ lại.' },
  },
];

/** UUID tất định từ mã tự nhiên để chạy lại không nhân đôi. */
export function demoUuid(seed: string): string {
  const h = createHash('sha256').update(`${marker}:${seed}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const sha = (value: string) => createHash('sha256').update(value).digest('hex');

export async function ensureChatbotDemo({ manager, now }: Pick<ShowcaseScenarioContext, 'manager' | 'now'>) {
  let changed = false;
  for (const demo of DEMO_CHAT_CONVERSATIONS) {
    const created = await manager.transaction(async tx => {
      const conversations = tx.getRepository(ChatbotConversation);
      if (await conversations.existsBy({ public_code: demo.publicCode })) return false;
      const start = now.getTime() - (4 - demo.number) * 3_600_000;
      const at = (offsetMinutes: number) => new Date(start + offsetMinutes * 60_000);
      const lastAt = at(demo.messages.length * 2);
      const conversation = await conversations.save({
        public_code: demo.publicCode, state: demo.state, intent: demo.intent, segment: 'parent',
        human_active: false, unread_staff: demo.unreadStaff, last_message_at: lastAt,
      });
      await tx.getRepository(ChatbotSession).save({
        // Phiên đã thu hồi: chỉ để hội thoại hiện đúng nguồn website, không dùng được để gọi API.
        token_hash: sha(`${marker}-SESSION-${demo.number}`), conversation_id: conversation.id,
        ip_hash: sha(`${marker}-IP`), user_agent: 'Demo website (dữ liệu giả)',
        last_seen_at: lastAt, revoked_at: lastAt,
      });
      const messages = tx.getRepository(ChatbotMessage);
      for (const [index, message] of demo.messages.entries()) {
        await messages.save({
          conversation_id: conversation.id, role: message.role, text: message.text,
          client_msg_id: demoUuid(`${demo.publicCode}-MSG-${index + 1}`), created_at: at(index * 2),
        });
      }
      await tx.getRepository(ChatbotBrief).save({
        conversation_id: conversation.id, revision: 1, changed_by: 'ai',
        data: { segment: 'parent', quantity: demo.brief.quantity, items: demo.brief.items, colors: demo.brief.colors },
      });
      if (demo.request) {
        const consent = await tx.getRepository(ChatbotConsent).save({
          conversation_id: conversation.id, purpose: 'contact', channel: 'website',
          notice_version: 'demo-1', granted_at: at(demo.messages.length * 2 - 1),
        });
        await tx.getRepository(ChatbotRequest).save({
          code: demo.request.code, type: 'quote', conversation_id: conversation.id, brief_revision: 1,
          contact: { name: demo.customer.name, phone: demo.customer.phone, email: demo.customer.email, preferred_channel: 'phone' },
          consent_id: consent.id, status: demo.request.status, summary: demo.request.summary,
          idempotency_key: demoUuid(demo.request.code),
        });
      }
      return true;
    });
    changed = created || changed;
  }
  return changed;
}

// Đơn PO_GC hiện ở bước 1 tab “Xếp Sơ Đồ Đa Mặt” khi: type = OUTSOURCING, trạng thái DRAFT/ORDERED/SENT/CONFIRMED
// và có dòng hàng mà mô tả chứa “gia công in” (UnifiedDesignWorkflow.fetchPOs).
export const DEMO_PO_GC = [
  { code: `${marker}-POGC-01`, skuNumber: 1, description: 'Gia công in logo mẫu Test 01', quantity: 20, unitPrice: 12_000 },
  { code: `${marker}-POGC-02`, skuNumber: 2, description: 'Gia công in họa tiết mẫu Test 02', quantity: 30, unitPrice: 15_000 },
] as const;

export async function ensureOutsourcingPrintOrders(ctx: ShowcaseScenarioContext) {
  const { manager, purchasing } = ctx;
  const suppliers = manager.getRepository(Supplier);
  const orders = manager.getRepository(PurchaseOrder);
  const pending = [];
  for (const demo of DEMO_PO_GC) {
    const existing = await orders.findOneBy({ po_code: demo.code });
    if (existing && (existing.note !== marker || existing.type !== POType.OUTSOURCING)) {
      throw new Error(`Mã ${demo.code} đã được sử dụng.`);
    }
    if (!existing) pending.push(demo);
  }
  if (!pending.length) return false;

  await ensureFixtures(ctx);
  const supplierCode = `${marker}-NCC-GC`;
  const supplier = await suppliers.findOneBy({ code: supplierCode }) ?? await suppliers.save({
    code: supplierCode, name: 'Xưởng gia công in Test', type: SupplierType.PROCESSING,
    email: 'supplier-gc-test@example.com',
  });
  for (const demo of pending) {
    const product = await manager.getRepository(Product).findOneByOrFail({ sku: productSku(demo.skuNumber) });
    const po = await purchasing.createPO({
      po_code: demo.code, supplier_id: supplier.id, note: marker,
      items: [{ product_id: product.id, description: demo.description, quantity: demo.quantity, unit_price: demo.unitPrice }],
    });
    // createPO luôn tạo PO vật tư; đánh dấu là đơn gia công để lọt bộ lọc của tab Xếp Sơ Đồ Đa Mặt.
    await orders.update({ id: po.id }, { type: POType.OUTSOURCING });
  }
  return true;
}
