import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { todayVN } from '../../common/business-date';
import { SalesOrderStatus } from '../sales-order.entity';
import { SalesReturnService } from '../sales-return.service';

describe('POS return lookup and preview', () => {
  const actor = { id: 1, groupId: 2 };
  const receipt = 'SO-2612-0001';

  function setup(options: {
    seller?: number;
    other?: boolean;
    create?: boolean;
    method?: string;
    cash?: number;
    vat?: boolean;
    consumed?: number;
  } = {}) {
    const order = {
      id: 1,
      order_code: receipt,
      order_date: new Date(),
      order_source: 'POS',
      status: SalesOrderStatus.COMPLETED,
      assigned_to_id: options.seller ?? actor.id,
      total_amount: 200,
      vat_invoice_data: options.vat ? [{ ikey: receipt, invoiceStatus: 1 }] : null,
      customer_name: 'Khách hàng Demo 01',
    };
    const group = { issue_group_key: 'demo', source_type: 'POS', returnable_sold_quantity: 2 };
    const findOne = jest.fn().mockResolvedValue(order);
    const service: SalesReturnService = Object.assign(Object.create(SalesReturnService.prototype), {
      permCache: {
        hasAny: jest.fn((_group, [rule]) => {
          if (rule.module === 'POS_RETURN_OTHER') return options.other ?? false;
          if (rule.module === 'POS_RETURN') return options.create ?? true;
          return true;
        }),
      },
      orderRepo: { findOne },
      orderItemRepo: { find: jest.fn().mockResolvedValue([{ id: 7, sku: 'DEMO', unit_price: 100, quantity: 2 }]) },
      sourceService: {
        getReturnableSummary: jest.fn().mockResolvedValue({
          items: [{ sales_order_item_id: 7, returnable_quantity: 2, issue_groups: [group] }],
        }),
      },
      loadCumulativeReturnedByOrderItem: jest.fn().mockResolvedValue(new Map()),
      evaluatePolicyForGroups: jest.fn().mockResolvedValue({ is_overdue: false }),
      returnRepo: { find: jest.fn().mockResolvedValue([]) },
      settlementRepo: {
        find: jest.fn().mockResolvedValue(options.consumed
          ? [{ original_transaction_id: 9, amount: options.consumed }]
          : []),
      },
      financeService: {
        getTransactionsByRefCodes: jest.fn().mockResolvedValue([{
          id: 9, type: 'INCOME', status: 'COMPLETED', reference_type: 'SALES',
          reference_code: receipt, amount: 200, description: `POS (${options.method ?? 'CASH'})`,
        }]),
        assertPeriodOpenForDate: jest.fn().mockResolvedValue(todayVN()),
      },
      posShiftsService: {
        getCurrentShift: jest.fn().mockResolvedValue(options.cash === undefined
          ? { shift: null, summary: null }
          : { shift: { business_date: todayVN() }, summary: { expected_cash: options.cash } }),
      },
    });
    return { service, findOne };
  }

  it('normalizes the internal QR, queries by exact POS code and returns minimal data', async () => {
    const { service, findOne } = setup({ cash: 200 });
    const result = await service.lookupPosReturn(' erp4u:pos:v1:so-2612-0001 ', actor);
    expect(findOne).toHaveBeenCalledWith({ where: { order_code: receipt, order_source: 'POS' } });
    expect(result).toMatchObject({
      order_code: receipt, eligible: true, refund_amount: 200,
      items: [{ order_item_id: 7, returnable_quantity: 2 }],
    });
    expect(result).not.toHaveProperty('customer_name');
    await expect(service.lookupPosReturn('https://example.com/' + receipt, actor)).rejects.toThrow(BadRequestException);
  });

  it('gates access to another seller and requires the POS return permission', async () => {
    await expect(setup({ seller: 3 }).service.lookupPosReturn(receipt, actor)).rejects.toThrow(NotFoundException);
    await expect(setup({ seller: 3, other: true }).service.lookupPosReturn(receipt, actor)).resolves.toMatchObject({ order_id: 1 });
    await expect(setup({ create: false }).service.lookupPosReturn(receipt, actor)).rejects.toThrow(ForbiddenException);
  });

  it('prices the selected quantity and rejects over-returns or unrelated lines', async () => {
    const { service } = setup({ cash: 100 });
    const preview = (id: number, quantity: number) =>
      service.previewPosReturn({ receipt, items: [{ order_item_id: id, quantity }] }, actor);
    await expect(preview(7, 1)).resolves.toMatchObject({ eligible: true, refund_amount: 100 });
    await expect(preview(7, 3)).rejects.toThrow(BadRequestException);
    await expect(preview(8, 1)).rejects.toThrow(BadRequestException);
  });

  it.each([
    [{ method: 'BANK_TRANSFER', cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ consumed: 100, cash: 200 }, 'INELIGIBLE_CASH_RECEIPT'],
    [{ vat: true, cash: 200 }, 'VAT_INVOICE'],
    [{}, 'NO_OPEN_SHIFT'],
    [{ cash: 199.99 }, 'INSUFFICIENT_SHIFT_CASH'],
  ] as const)('blocks an ineligible return for %j', async (options, reason) => {
    const { service } = setup(options);
    const result = await service.lookupPosReturn(receipt, actor);
    expect(result.eligible).toBe(false);
    expect(result.blocking_reasons).toContain(reason);
  });
});
