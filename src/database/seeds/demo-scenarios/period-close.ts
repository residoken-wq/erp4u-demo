import { Like } from 'typeorm';
import { AccountingPeriodService } from '../../../finance/accounting-periods.service';
import { AccountingPeriod } from '../../../finance/entities/accounting-period.entity';
import { Transaction } from '../../../finance/transaction.entity';
import { GoodsIssue, GoodsIssueStatus } from '../../../inventory/entities/goods-issue.entity';
import { GoodsReceipt, GoodsReceiptStatus } from '../../../inventory/entities/goods-receipt.entity';
import { PurchaseReturn } from '../../../inventory/entities/purchase-return.entity';
import { ProductionOrder } from '../../../production/entities/production-order.entity';
import { POStatus, PurchaseOrder } from '../../../purchasing/entities/purchase-order.entity';
import { isExportedDeliveryStatus } from '../../../sales/delivery-status';
import { SalesDelivery } from '../../../sales/sales-delivery.entity';
import { SalesOrder, SalesOrderStatus } from '../../../sales/sales-order.entity';
import { SalesReturn } from '../../../sales/sales-return.entity';
import { ensureCashAccount } from './fixtures';
import { Scenario } from './index';
import { dateOffset, SalesScenarioContext } from './sales';

export interface PeriodCloseContext extends SalesScenarioContext {
  periods: AccountingPeriodService;
}

export function previousScenarioMonth(now: Date): string {
  return dateOffset(`${dateOffset(now, 0).slice(0, 7)}-01`, -1).slice(0, 7);
}

async function assertDemoDocumentsComplete({ manager }: PeriodCloseContext) {
  const marker = Like('DEMO-S0%');
  // Posting dates can differ from order dates. Treat any unfinished marked
  // workflow as a blocker, including a return whose original was in this period.
  const [orders, deliveries, purchases, receipts, issues, production, salesReturns, purchaseReturns, transactions] =
    await Promise.all([
      manager.getRepository(SalesOrder).findBy({ order_code: marker }),
      manager.getRepository(SalesDelivery).findBy({ code: marker }),
      manager.getRepository(PurchaseOrder).findBy([{ po_code: marker }, { note: marker }]),
      manager.getRepository(GoodsReceipt).findBy({ note: marker }),
      manager.getRepository(GoodsIssue).findBy({ code: marker }),
      manager.getRepository(ProductionOrder).findBy({ code: marker }),
      manager.getRepository(SalesReturn).findBy({ request_key: marker }),
      manager.getRepository(PurchaseReturn).findBy({ request_key: marker }),
      manager.getRepository(Transaction).findBy([
        { reference_code: marker },
        { description: marker, status: 'DRAFT' },
      ]),
    ]);

  const unfinished = [
    ...orders.filter(order => {
      if (order.status === SalesOrderStatus.CANCELLED) return false;
      if (order.order_code === 'DEMO-S06-SO') {
        return !salesReturns.some(ret => ret.sales_order_id === order.id && ret.status === 'COMPLETED');
      }
      if (order.order_code === 'DEMO-S01-SO') return order.status !== SalesOrderStatus.COMPLETED;
      if (order.order_code === 'DEMO-S02-SO' && !transactions.some(row =>
        row.reference_code === order.order_code && row.reference_type === 'SALES' && row.status === 'COMPLETED',
      )) return true;
      return ![SalesOrderStatus.DELIVERED, SalesOrderStatus.COMPLETED].includes(order.status);
    }).map(order => order.order_code),
    ...deliveries.filter(row => !isExportedDeliveryStatus(row.status)).map(row => row.code),
    ...purchases.filter(po => {
      if (po.status === POStatus.CANCELLED) return false;
      if (po.po_code === 'DEMO-S07-PO') {
        return !purchaseReturns.some(ret => ret.po_id === po.id && ret.status === 'COMPLETED');
      }
      if (po.po_code === 'DEMO-S05-PO') return po.status !== POStatus.COMPLETED;
      return ![POStatus.DELIVERED, POStatus.COMPLETED].includes(po.status);
    }).map(po => po.po_code),
    ...receipts.filter(row => row.status === GoodsReceiptStatus.DRAFT).map(row => row.code),
    ...issues.filter(row => row.status !== GoodsIssueStatus.DELIVERED).map(row => row.code),
    ...production.filter(row => row.status !== 'COMPLETED').map(row => row.code),
    ...salesReturns.filter(row => !['COMPLETED', 'CANCELLED'].includes(row.status)).map(row => row.return_code),
    ...purchaseReturns.filter(row => !['COMPLETED', 'CANCELLED'].includes(row.status)).map(row => row.code),
    ...transactions.filter(row => row.status === 'DRAFT').map(row => row.reference_code || String(row.id)),
  ];
  if (unfinished.length) throw new Error(`DEMO-S08: Còn chứng từ Test chưa hoàn tất: ${unfinished.join(', ')}.`);
}

export const periodCloseScenario: Scenario<PeriodCloseContext> = {
  code: 'S08',
  title: 'Đối chiếu quỹ Test và khóa kỳ tháng trước',
  optIn: true,
  async run(ctx) {
    const { manager, periods, cashAccounts, now } = ctx;
    const periodKey = previousScenarioMonth(now);
    if (periodKey >= dateOffset(now, 0).slice(0, 7)) throw new Error('DEMO-S08: Chỉ khóa kỳ đã qua.');
    if (await manager.getRepository(AccountingPeriod).existsBy({ period_key: periodKey, status: 'LOCKED' })) {
      return 'skipped';
    }

    await assertDemoDocumentsComplete(ctx);
    const accountId = await ensureCashAccount(manager, cashAccounts);
    const detail = await periods.getPeriodDetail(periodKey);
    const account = detail.accounts.find(row =>
      Number(row.cash_account_id) === Number(accountId) || row.code === 'DEMO-TEST-CASH');
    if (!account || !Number.isFinite(Number(account.book_closing_balance))) {
      const codes = detail.accounts.map(row => `${row.code}#${row.cash_account_id}`).join(', ') || 'không có';
      throw new Error(`DEMO-S08: Không đọc được số dư cuối kỳ của quỹ Test #${accountId} (kỳ ${periodKey}; quỹ: ${codes}).`);
    }

    const actor = { username: 'Nhân viên Kế toán Test' };
    if (account.actual_closing_balance === null) {
      await periods.saveReconciliation(periodKey, { items: [{
        cash_account_id: accountId, actual_closing_balance: account.book_closing_balance,
        note: 'DEMO-S08 Số kiểm quỹ giả lập bằng số dư sổ quỹ Test',
      }] }, actor);
    }
    await periods.lockPeriod(periodKey, { note: 'DEMO-S08 Khóa kỳ tháng trước' }, actor);
    return 'created';
  },
};
