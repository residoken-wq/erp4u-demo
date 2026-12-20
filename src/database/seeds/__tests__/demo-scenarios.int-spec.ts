import { DataSource, Like } from 'typeorm';
import { AccountingPeriod } from '../../../finance/entities/accounting-period.entity';
import { DiscussionComment } from '../../../discussions/entities/discussion-comment.entity';
import { Discussion } from '../../../discussions/entities/discussion.entity';
import { Customer } from '../../../customers/customer.entity';
import { Candidate } from '../../../hr/entities/candidate.entity';
import { JobPost } from '../../../hr/entities/job-post.entity';
import { MarketingCampaign } from '../../../marketing/entities/marketing-campaign.entity';
import { EmployeeReview, ReviewStatus } from '../../../hr/entities/employee-review.entity';
import { LeaveRequest, LeaveStatus } from '../../../hr/entities/leave-request.entity';
import { Payslip } from '../../../hr/entities/payslip.entity';
import { CampaignStatus, ReviewCampaign } from '../../../hr/entities/review-campaign.entity';
import { SampleTransaction, SampleTransactionStatus, SampleTransactionType } from '../../../inventory/samples/sample-transaction.entity';
import { Project } from '../../../projects/entities/project.entity';
import { Task } from '../../../tasks/task.entity';
import { PurchaseReturn } from '../../../inventory/entities/purchase-return.entity';
import { SalesReturn } from '../../../sales/sales-return.entity';
import { SalesReturnSettlement } from '../../../sales/sales-return-settlement.entity';
import { previousScenarioMonth } from '../demo-scenarios/period-close';
import { quoteSchemaIdentifier, TenantContext } from '../../../common/tenancy/tenant-context';
import { installTenantConnectionHook } from '../../../common/tenancy/tenant-connection.hook';
import { GoodsIssue, GoodsIssueStatus } from '../../../inventory/entities/goods-issue.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../../inventory/entities/goods-receipt.entity';
import { StockHistory } from '../../../inventory/stock-history.entity';
import { Material } from '../../../materials/material.entity';
import { PfoQcRecord, QcStage, QcResult } from '../../../planning/pfo-qc-record.entity';
import { ProductionConsumption } from '../../../production/entities/production-consumption.entity';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { POStatus, POType, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { Product } from '../../../products/product.entity';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { buildDataSourceOptions } from '../../data-source';
import { parseScenarioOptions, runScenarios } from '../demo-scenarios';
import { withScenarioServices } from '../demo-scenarios/application';
import { DEMO_WAREHOUSE, OPENING_QUANTITY, productSku } from '../demo-scenarios/fixtures';
import { demoScenarios } from '../demo-scenarios/registry';
import { MATERIAL_WAREHOUSE, productionSku, SEMI_FINISHED_WAREHOUSE } from '../demo-scenarios/supply-fixtures';
import { salesScenarios } from '../demo-scenarios/sales';

function describeIsolatedDemo(
  name: string,
  suffix: string,
  register: (options: ReturnType<typeof parseScenarioOptions>) => void,
) {
  describe(name, () => {
    jest.setTimeout(120_000);
    const schema = `tenant_scn_${suffix}_${process.pid}_${Date.now()}`;
    const quotedSchema = quoteSchemaIdentifier(schema);
    const options = parseScenarioOptions(['--tenant', schema, '--allow-non-demo']);
    let admin: DataSource;
    let createdSchema = false;

    beforeAll(async () => {
      admin = await new DataSource(buildDataSourceOptions(process.env, {
        entities: [], migrations: [], synchronize: false, migrationsRun: false,
      })).initialize();
      await admin.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp" SCHEMA public');
      await admin.query(`CREATE SCHEMA ${quotedSchema}`);
      createdSchema = true;

      const migrations = await new DataSource(buildDataSourceOptions(process.env, {
        schema, synchronize: false, migrationsRun: false,
        extra: { options: `-c search_path=${schema},public` },
      })).initialize();
      try {
        installTenantConnectionHook(migrations);
        await TenantContext.run(options.tenant, () => migrations.runMigrations());
      } finally {
        await migrations.destroy();
      }
    });

    afterAll(async () => {
      if (!admin?.isInitialized) return;
      try {
        if (createdSchema) await admin.query(`DROP SCHEMA ${quotedSchema} CASCADE`);
      } finally {
        await admin.destroy();
      }
    });

    register(options);
  });
}

describeIsolatedDemo('Demo HR and internal operations on Postgres', 'operations', options => {
  it('creates the S11 showcase once without dispatching campaigns or completing production', async () => {
    const selected = { ...options, only: ['S11'] };
    const verify = () => TenantContext.run(options.tenant, () => withScenarioServices(async ({ manager, now }) => {
      const jobs = await manager.getRepository(JobPost).findBy({ title: Like('DEMO-S11%') });
      expect(jobs).toEqual([expect.objectContaining({ status: 'PUBLISHED', show_on_website: false })]);
      const candidates = await manager.getRepository(Candidate).find({
        where: { job_post_id: jobs[0].id }, order: { email: 'ASC' },
      });
      expect(candidates.map(row => row.status)).toEqual(['NEW', 'ASSESSED', 'INTERVIEW_SCHEDULED']);
      const campaigns = await manager.getRepository(MarketingCampaign).findBy({ name: Like('DEMO-S11%') });
      expect(campaigns).toHaveLength(2);
      for (const campaign of campaigns) {
        expect(campaign).toMatchObject({ status: 'DRAFT', started_at: null, target_count: 0 });
        expect(campaign.scheduled_at.getTime()).toBeGreaterThan(now.getTime());
      }
      const order = await manager.getRepository(SalesOrder).findOneByOrFail({ order_code: 'DEMO-S11-SO' });
      expect(order.customer_name).toBe('Khách hàng Test 01');
      const deliveries = await manager.getRepository(SalesDelivery).findBy({ order_id: order.id });
      expect(deliveries).toEqual([expect.objectContaining({ tracking_code: 'DEMO-S11-VD', shipping_provider: 'OTHER' })]);
      expect(Number(deliveries[0].shipping_cost)).toBeGreaterThan(0);
      const product = await manager.getRepository(Product).findOneByOrFail({ sku: productionSku('S03') });
      const orders = await manager.getRepository(ProductionOrder).findBy({ code: 'DEMO-S11-LSX' });
      expect(orders).toEqual([expect.objectContaining({
        product_id: product.id, status: 'IN_PROGRESS', completed_at: null,
      })]);
      expect(orders[0].bom_snapshot).toHaveLength(1);
    }));
    for (const status of ['created', 'skipped']) {
      expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual([
        expect.objectContaining({ code: 'S11', status }),
      ]);
      await verify();
    }
  });

  it('creates approved leave, unpaid payroll, project tasks and a completed sample return once', async () => {
    const selected = { ...options, only: ['S09', 'S10'] };
    const expected = (status: string) => ['S09', 'S10'].map(code => expect.objectContaining({ code, status }));
    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('created'));

    const verify = () => TenantContext.run(options.tenant, () => withScenarioServices(async ({ manager, now }) => {
      const leave = await manager.getRepository(LeaveRequest).findBy({ reason: Like('DEMO-S09%') });
      expect(leave).toEqual([expect.objectContaining({ status: LeaveStatus.APPROVED, approved_by_id: expect.any(Number) })]);
      const payroll = await manager.getRepository(Payslip).findBy({ note: 'DEMO-S09' });
      const [year, month] = previousScenarioMonth(now).split('-').map(Number);
      expect(payroll).toHaveLength(3);
      payroll.forEach(payslip => expect(payslip).toMatchObject({ month, year, is_paid: false, paid_date: null }));
      const campaign = await manager.getRepository(ReviewCampaign).findOneByOrFail({ title: 'DEMO-S09 Đánh giá 360 Test' });
      expect(campaign.status).toBe(CampaignStatus.ACTIVE);
      const reviews = await manager.getRepository(EmployeeReview).findBy({
        campaign_id: campaign.id, status: ReviewStatus.SUBMITTED,
      });
      expect(reviews).toHaveLength(3);
      expect(reviews.flatMap(review => Object.values(review.answers_json)).sort()).toEqual([3, 4, 5]);
      expect(reviews.every(review => review.ai_feedback === null)).toBe(true);

      const project = await manager.getRepository(Project).findOneByOrFail({ title: 'Dự án Test S10', description: 'DEMO-S10' });
      expect(await manager.getRepository(Task).countBy({ project_id: project.id, reference_code: 'DEMO-S10' })).toBe(3);
      const discussion = await manager.getRepository(Discussion).findOneByOrFail({ title: 'DEMO-S10 Thảo luận dự án Test' });
      expect(await manager.getRepository(DiscussionComment).countBy({ discussion_id: discussion.id })).toBe(2);
      const lead = await manager.getRepository(Customer).findOneByOrFail({ code: 'DEMO-S10-LEAD' });
      expect(lead.bod_follow_up).toMatchObject({
        photo_note: expect.stringContaining('DEMO-S10'), other_note: expect.stringContaining('DEMO-S10'),
      });
      const samples = manager.getRepository(SampleTransaction);
      const loan = await samples.findOneByOrFail({ code: 'DEMO-S10-MAU-MUON' });
      expect(loan).toMatchObject({ status: SampleTransactionStatus.COMPLETED, type: SampleTransactionType.EXPORT });
      expect(await samples.findOneByOrFail({ code: 'DEMO-S10-MAU-TRA' })).toMatchObject({
        status: SampleTransactionStatus.COMPLETED, type: SampleTransactionType.IMPORT, reference_id: loan.id,
      });
      expect(await samples.countBy({ code: Like('DEMO-S10-MAU-%') })).toBe(3);
    }));

    await verify();
    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('skipped'));
    await verify();
  });
});

describeIsolatedDemo('Demo sales and supply on Postgres', 'supply', options => {
  it('posts deliveries and receipts through services and skips the second run', async () => {
    const report = await runScenarios(options, salesScenarios, withScenarioServices);
    expect(report).toEqual([
      expect.objectContaining({ code: 'S01', status: 'created' }),
      expect.objectContaining({ code: 'S02', status: 'created' }),
    ]);

    const snapshot = () => TenantContext.run(options.tenant, () => withScenarioServices(async ctx => {
      const { manager, inventory, sales } = ctx;
      const orders = manager.getRepository(SalesOrder);
      const s01 = await orders.findOneByOrFail({ order_code: 'DEMO-S01-SO' });
      const s02 = await orders.findOneByOrFail({ order_code: 'DEMO-S02-SO' });
      expect(s01.status).toBe(SalesOrderStatus.COMPLETED);
      expect(s02.status).toBe(SalesOrderStatus.DELIVERED);
      expect((await sales.getPaymentSummary(s01.order_code)).remaining_amount).toBe(0);
      expect((await sales.getPaymentSummary(s02.order_code)).remaining_amount).toBe(500_000);

      for (const [number, exported] of [[1, 4], [2, 6], [3, 4]]) {
        const product = await manager.getRepository(Product).findOneByOrFail({ sku: productSku(number) });
        expect(await inventory.getStockQuantity('PRODUCT', product.id, DEMO_WAREHOUSE))
          .toBe(OPENING_QUANTITY - exported);
      }
      return {
        orders: await orders.countBy({ order_code: Like('DEMO-S%') }),
        deliveries: await manager.getRepository(SalesDelivery).countBy({ code: Like('DEMO-S%') }),
        payments: await manager.getRepository(Transaction).countBy({
          reference_type: 'SALES', reference_code: Like('DEMO-S%'),
        }),
      };
    }));

    const first = await snapshot();
    expect(first).toEqual({ orders: 2, deliveries: 3, payments: 2 });
    expect(await runScenarios(options, salesScenarios, withScenarioServices)).toEqual([
      expect.objectContaining({ code: 'S01', status: 'skipped' }),
      expect.objectContaining({ code: 'S02', status: 'skipped' }),
    ]);
    expect(await snapshot()).toEqual(first);
  });

  it('posts production, subcontracting and two purchase receipts once', async () => {
    const selected = { ...options, only: ['S03', 'S04', 'S05'] };
    const expected = (status: 'created' | 'skipped') =>
      selected.only.map(code => expect.objectContaining({ code, status }));

    const report = await runScenarios(selected, demoScenarios, withScenarioServices);
    expect(report.filter(row => row.status === 'failed')).toEqual([]);
    expect(report).toEqual(expected('created'));

    const snapshot = () => TenantContext.run(options.tenant, () => withScenarioServices(async ({ manager, inventory }) => {
      const production = await manager.getRepository(ProductionOrder).findOneByOrFail({ code: 'DEMO-S03-LSX' });
      expect(production.status).toBe('COMPLETED');
      expect(Number(production.actual_received_quantity)).toBe(4);
      const quality = await manager.getRepository(PfoQcRecord).findBy({
        pfo_id: production.pfo_id, result: QcResult.PASS,
      });
      expect(quality.map(row => row.qc_stage).sort()).toEqual([QcStage.IN_PROCESS, QcStage.MATERIAL_FIRST_ARTICLE]);
      const consumption = await manager.getRepository(ProductionConsumption).findOneOrFail({
        where: { idempotency_key: 'DEMO-S03-CONSUMPTION' }, relations: ['items'],
      });
      expect(consumption.items.map(line => Number(line.quantity))).toEqual([8]);
      const history = await manager.getRepository(StockHistory).find({
        where: { item_type: 'PRODUCT', item_id: production.product_id, warehouse: DEMO_WAREHOUSE },
        order: { id: 'ASC' },
      });
      expect(history.map(row => [row.type, Math.abs(Number(row.quantity)), Number(row.balance_after)]))
        .toEqual([['IMPORT', 4, 4], ['EXPORT', 4, 0]]);
      expect(await inventory.getStockQuantity('PRODUCT', production.product_id, DEMO_WAREHOUSE)).toBe(0);

      const purchases = manager.getRepository(PurchaseOrder);
      const outsourced = await purchases.findOneByOrFail({ note: 'DEMO-S04', type: POType.OUTSOURCING });
      expect(outsourced.status).toBe(POStatus.DELIVERED);
      const issue = await manager.getRepository(GoodsIssue).findOneByOrFail({ code: 'DEMO-S04-PXK' });
      expect(issue).toMatchObject({ po_id: outsourced.id, status: GoodsIssueStatus.DELIVERED });
      const receipts = manager.getRepository(GoodsReceipt);
      const subcontractReceipt = await receipts.findOneOrFail({
        where: { po_id: outsourced.id, status: GoodsReceiptStatus.COMPLETED }, relations: ['items'],
      });
      expect(subcontractReceipt.items.map(item => Number(item.quantity))).toEqual([3]);
      const product = await manager.getRepository(Product).findOneByOrFail({ sku: productionSku('S04') });
      expect(await inventory.getStockQuantity('PRODUCT', product.id, SEMI_FINISHED_WAREHOUSE)).toBe(0);

      const materialPo = await purchases.findOneByOrFail({ po_code: 'DEMO-S05-PO' });
      expect(materialPo.status).toBe(POStatus.COMPLETED);
      expect(Number(materialPo.paid_amount)).toBe(150_000);
      const materialReceipts = await receipts.find({
        where: { po_id: materialPo.id, status: GoodsReceiptStatus.COMPLETED },
        relations: ['items'], order: { id: 'ASC' },
      });
      expect(materialReceipts.map(receipt => receipt.items.map(item => Number(item.quantity))))
        .toEqual([[4], [6]]);
      const material = await manager.getRepository(Material).findOneByOrFail({ code: 'DEMO-S05-NPL' });
      expect(await inventory.getStockQuantity('MATERIAL', material.id, MATERIAL_WAREHOUSE)).toBe(10);
      const payments = await manager.getRepository(Transaction).findBy({
        reference_type: 'PURCHASE', reference_code: materialPo.po_code, status: 'COMPLETED',
      });
      expect(payments.map(payment => Number(payment.amount))).toEqual([150_000]);
      return {
        production: production.id, subcontractReceipt: subcontractReceipt.id,
        issues: await manager.getRepository(GoodsIssue).countBy({ po_id: outsourced.id }),
        quality: quality.map(row => row.id).sort(), consumption: consumption.id,
        materialReceipts: materialReceipts.map(receipt => receipt.id), payments: payments.map(row => row.id),
      };
    }));

    const first = await snapshot();
    expect(first.issues).toBe(1);
    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('skipped'));
    expect(await snapshot()).toEqual(first);
  });
});
describeIsolatedDemo('Demo returns and period close on Postgres', 'returns', options => {
  it('posts partial returns, reconciles the Test cash account, and skips the second run', async () => {
    const selected = { ...options, only: ['S08', 'S06', 'S07'] };
    const expected = (status: 'created' | 'skipped') =>
      ['S06', 'S07', 'S08'].map(code => expect.objectContaining({ code, status }));
    const report = await runScenarios(selected, demoScenarios, withScenarioServices);
    expect(report.filter(row => row.status === 'failed')).toEqual([]);
    expect(report).toEqual(expected('created'));

    const snapshot = () => TenantContext.run(options.tenant, () => withScenarioServices(async ctx => {
      const { manager, inventory, periods, now } = ctx;
      const saleReturn = await manager.getRepository(SalesReturn).findOneByOrFail({
        request_key: 'DEMO-S06-RETURN',
      });
      expect(saleReturn.status).toBe('COMPLETED');
      const product = await manager.getRepository(Product).findOneByOrFail({ sku: productSku(5) });
      expect(await inventory.getStockQuantity('PRODUCT', product.id, DEMO_WAREHOUSE))
        .toBe(OPENING_QUANTITY - 4 + 1);
      const credit = await manager.getRepository(SalesReturnSettlement).findOneByOrFail({
        sales_return_id: saleReturn.id, request_key: 'DEMO-S06-CREDIT',
      });
      expect(credit).toMatchObject({ status: 'SETTLED', settlement_type: 'CREDIT' });
      expect(credit.customer_credit_id).not.toBeNull();
      expect(Number(credit.amount)).toBe(100_000);

      const purchaseReturn = await manager.getRepository(PurchaseReturn).findOneByOrFail({
        request_key: 'DEMO-S07-RETURN',
      });
      expect(purchaseReturn).toMatchObject({ status: 'COMPLETED', settlement_method: 'DEBT_OFFSET' });
      const material = await manager.getRepository(Material).findOneByOrFail({ code: 'DEMO-S07-NPL' });
      expect(await inventory.getStockQuantity('MATERIAL', material.id, MATERIAL_WAREHOUSE)).toBe(10 - 2);
      const offset = await manager.getRepository(Transaction).findOneByOrFail({
        id: purchaseReturn.finance_transaction_id!, reference_type: 'PURCHASE_RETURN_DEBT_OFFSET',
      });
      expect(Number(offset.amount)).toBe(30_000);

      const periodKey = previousScenarioMonth(now);
      const period = await manager.getRepository(AccountingPeriod).findOneByOrFail({ period_key: periodKey });
      expect(period).toMatchObject({ status: 'LOCKED', lock_note: expect.stringContaining('DEMO-S08') });
      const detail = await periods.getPeriodDetail(periodKey);
      expect(detail.accounts.find(row => row.code === 'DEMO-TEST-CASH')).toMatchObject({ difference_amount: 0 });
      return [saleReturn.id, credit.id, purchaseReturn.id, offset.id, period.id];
    }));

    const first = await snapshot();
    expect(await runScenarios(selected, demoScenarios, withScenarioServices)).toEqual(expected('skipped'));
    expect(await snapshot()).toEqual(first);
  });
});
