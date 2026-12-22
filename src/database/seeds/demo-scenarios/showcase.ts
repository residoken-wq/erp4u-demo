import { CustomerType } from '../../../customers/customer.entity';
import { Candidate, CandidateSource, CandidateStatus } from '../../../hr/entities/candidate.entity';
import { JobPost, JobPostStatus } from '../../../hr/entities/job-post.entity';
import { CampaignStatus, CampaignType, MarketingCampaign } from '../../../marketing/entities/marketing-campaign.entity';
import type { MarketingService } from '../../../marketing/marketing.service';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder } from '../../../sales/sales-order.entity';
import { SystemConfig } from '../../../system/system-config.entity';
import { ensureFixtures, productSku, UNIT_PRICE } from './fixtures';
import type { HrScenarioContext } from './hr';
import type { Scenario } from './index';
import { ensureChatbotDemo, ensureOutsourcingPrintOrders } from './showcase-chatbot';
import { dateOffset, SalesScenarioContext } from './sales';
import type { SupplyScenarioContext } from './supply';
import { ensureSupplyFixtures } from './supply-fixtures';

export interface ShowcaseScenarioContext extends HrScenarioContext, SalesScenarioContext {
  marketing: MarketingService;
  production: SupplyScenarioContext['production'];
  purchasing: SupplyScenarioContext['purchasing'];
}

const marker = 'DEMO-S11';

async function ensureRecruitment({ manager, hr }: ShowcaseScenarioContext) {
  const slug = 'demo-s11-nhan-vien-kho';
  let job = await manager.getRepository(JobPost).findOneBy({ slug });
  let changed = false;
  if (!job) {
    job = await hr.createJob({
      slug, title: `${marker} Nhân viên kho Test`, department: 'Kho Test',
      description: 'Kiểm đếm hàng và chuẩn bị đơn giao tại kho Test.',
      status: JobPostStatus.PUBLISHED, show_on_website: false,
    });
    changed = true;
  }
  const candidates = manager.getRepository(Candidate);
  const stages = [CandidateStatus.NEW, CandidateStatus.ASSESSED, CandidateStatus.INTERVIEW_SCHEDULED];
  for (const [index, status] of stages.entries()) {
    const number = String(index + 1).padStart(2, '0');
    const key = { job_post_id: job.id, email: `ung-vien-test-${number}@example.com` };
    if (!await candidates.existsBy(key)) {
      await hr.createCandidate({
        ...key, name: `Ứng viên Test ${number}`, phone: `09000000${number}`,
        source: CandidateSource.MANUAL, status,
      });
      changed = true;
    }
  }
  return changed;
}

async function ensureCampaigns({ manager, marketing, now }: ShowcaseScenarioContext) {
  let changed = false;
  for (const [title, days] of [['Giới thiệu bộ sưu tập Test', 7], ['Ưu đãi khách hàng Test', 14]] as const) {
    const name = `${marker} ${title}`;
    if (!await manager.getRepository(MarketingCampaign).existsBy({ name })) {
      await marketing.createCampaign({
        name, type: CampaignType.EMAIL, status: CampaignStatus.DRAFT,
        scheduled_at: new Date(`${dateOffset(now, days)}T09:00:00+07:00`),
        content: { subject: title, email_body: `Nội dung minh họa cho chiến dịch ${title}.` },
      });
      changed = true;
    }
  }
  return changed;
}

// Website mẫu cho nút “Xem website” (WEB-011). Chỉ điền khi demo chưa khai báo, không ghi đè.
export const DEMO_COMPANY_WEBSITE = 'https://www.example.com';

export async function ensureCompanyWebsite({ manager }: ShowcaseScenarioContext) {
  const configs = manager.getRepository(SystemConfig);
  const current = await configs.findOneBy({ key: 'COMPANY_WEBSITE' });
  if (current?.value?.trim()) return false;
  await configs.save({ key: 'COMPANY_WEBSITE', value: DEMO_COMPANY_WEBSITE, description: current?.description ?? 'Website' });
  return true;
}

async function ensureDelivery(ctx: ShowcaseScenarioContext) {
  const { manager, sales, customers, now } = ctx;
  const code = `${marker}-GH`;
  const key = { order_code: `${marker}-SO`, note: marker };
  let order = await manager.getRepository(SalesOrder).findOneBy({ order_code: key.order_code });
  if (order && order.note !== marker) throw new Error(`Mã ${key.order_code} đã được sử dụng.`);
  const delivery = await manager.getRepository(SalesDelivery).findOneBy({ code });
  if (delivery) {
    if (!order || delivery.order_id !== order.id || delivery.note !== marker) {
      throw new Error(`Mã ${code} đã được sử dụng.`);
    }
    return false;
  }
  const fixtures = await ensureFixtures(ctx);
  const customer = fixtures.customers.get(1)!;
  const actor = fixtures.salesActor;
  const items = [{ sku: productSku(1), quantity: 2, unit_price: UNIT_PRICE }];
  if (customer.type === CustomerType.LEAD) await customers.convertToCustomer(customer.id);
  order ??= await sales.createOrder({
    ...key, order_date: dateOffset(now, 0), customer_id: customer.id, customer_name: customer.name,
    items, user_id: actor.id, username: actor.username, is_quotation: false, require_invoice: false,
  });
  await sales.confirmOrder(order.id, actor);
  await sales.createDelivery(order.id, {
    code, note: marker, date: dateOffset(now, 0), items,
    shipping_provider: 'OTHER', shipping_carrier: 'Vận chuyển Test',
    tracking_code: `${marker}-VD`, shipping_cost: 35_000,
  });
  return true;
}

async function ensureProduction(ctx: ShowcaseScenarioContext) {
  const { manager, production, now } = ctx;
  const code = `${marker}-LSX`;
  const { product } = await ensureSupplyFixtures(ctx, 'S03');
  const order = await manager.getRepository(ProductionOrder).findOneBy({ code })
    ?? await production.createOrder({
      code, product_id: product!.id, quantity: 2,
      start_date: dateOffset(now, 0), due_date: dateOffset(now, 7),
    });
  if (order.product_id !== product!.id) throw new Error(`Mã ${code} đã được sử dụng.`);
  const planned = order.status === 'PLANNED';
  if (planned) await production.startProduction(order.id);
  const current = await production.getOrderById(order.id);
  const step = current.work_orders[0]?.steps[0];
  if (current.status === 'IN_PROGRESS' && step?.status === 'PENDING') {
    await production.updateStepStatus(step.id, 'IN_PROGRESS');
    return true;
  }
  return planned;
}

export const showcaseScenario: Scenario<ShowcaseScenarioContext> = {
  code: 'S11',
  title: 'Tuyển dụng, chiến dịch nháp, vận đơn có phí, sản xuất đang chạy, website mẫu, hội thoại chatbot và PO gia công in',
  async run(ctx) {
    const recruitment = await ensureRecruitment(ctx);
    const campaigns = await ensureCampaigns(ctx);
    const delivery = await ensureDelivery(ctx);
    const production = await ensureProduction(ctx);
    const website = await ensureCompanyWebsite(ctx);
    const chatbot = await ensureChatbotDemo(ctx);
    const printOrders = await ensureOutsourcingPrintOrders(ctx);
    return recruitment || campaigns || delivery || production || website || chatbot || printOrders
      ? 'created' : 'skipped';
  },
};
