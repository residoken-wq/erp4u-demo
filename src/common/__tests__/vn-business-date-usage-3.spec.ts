import { BadRequestException } from '@nestjs/common';
import { HrService } from '../../hr/hr.service';
import { PortalController } from '../../public/portal.controller';
import { SalesReturnService } from '../../sales/sales-return.service';

describe('Vietnam business dates at 00:30 on April 1', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-03-31T17:30:00Z'));
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it.each(['2026-03-31', '2026-04-01', null])('recreates VAT draft with closed date %s', async closed => {
    const assertPeriodOpenForDate = jest.fn(async (date: string) => {
      if (date === closed) throw new Error('Period closed');
    });
    const order = {
      id: 2, order_code: 'DEMO', items: [{ id: 3, quantity: 2 }],
      vat_invoice_data: [{ ikey: 'DEMO-1', invoiceStatus: 0, issueDate: '31/03/2026' }],
    };
    const link = { original_ikey: 'DEMO-1', link_type: 'DRAFT' };
    const update = jest.fn();
    const createDraftInvoice = jest.fn().mockResolvedValue({});
    const removeDraftInvoice = jest.fn();
    const service = Object.assign(Object.create(SalesReturnService.prototype), {
      financeService: { assertPeriodOpenForDate },
      easyInvoiceService: { createDraftInvoice, removeDraftInvoice },
      orderRepo: { findOne: async () => order, update },
      returnRepo: {
        findOne: async () => ({ id: 1, sales_order_id: 2, status: 'RECEIVED' }),
        find: async () => [{ id: 1 }],
      },
      returnItemRepo: { find: async () => [{ sales_order_item_id: 3, received_quantity: 1 }] },
      vatLinkRepo: { find: async () => [link], save: jest.fn() },
      computeAccountingSummaryWithManager: async () => ({}),
      logActivity: jest.fn(),
    });

    const result = service.handleReturnVat(1, { action_type: 'RECREATE_DRAFT' });
    if (closed) {
      await expect(result).rejects.toThrow('Period closed');
      expect(removeDraftInvoice).not.toHaveBeenCalled();
      expect(createDraftInvoice).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    } else {
      await result;
      expect(createDraftInvoice).toHaveBeenCalledTimes(1);
      expect(update).toHaveBeenCalledWith(2, expect.objectContaining({
        vat_invoice_data: [expect.objectContaining({
          issueDate: '2026-04-01', issuedAt: '2026-03-31T17:30:00.000Z',
        })],
      }));
    }
    expect(assertPeriodOpenForDate.mock.calls.map(([date]) => date)).toEqual(
      closed === '2026-03-31' ? ['2026-03-31'] : ['2026-03-31', '2026-04-01'],
    );
  });

  function payroll() {
    const repo = {
      findOne: async () => ({ id: 1, is_approved: true, net_salary: 100 }),
      save: jest.fn(payslip => payslip),
    };
    const transaction = jest.fn(work => work({ getRepository: () => repo }));
    const financeService = {
      lockTransactionPeriod: jest.fn(),
      findActiveTransactionByReference: jest.fn(),
      createTransaction: jest.fn(),
    };
    const service = Object.assign(Object.create(HrService.prototype), {
      payslipRepo: { manager: { transaction } }, financeService,
    });
    return { service, transaction, repo, financeService };
  }

  it.each(['9999-12-31T17:00:00Z', 'garbage', '03/31/2026', '2026-02-30', '2026-03-31T24:00'])(
    'rejects paid_date %s before opening a transaction', async paid_date => {
      const { service, transaction, repo, financeService } = payroll();
      const result = service.payPayslip(1, { paid_date });
      await expect(result).rejects.toBeInstanceOf(BadRequestException);
      await expect(result).rejects.toThrow('Ngày chi trả không hợp lệ (dùng YYYY-MM-DD hoặc thời điểm ISO có múi giờ)');
      expect(transaction).not.toHaveBeenCalled();
      expect(repo.save).not.toHaveBeenCalled();
      expect(financeService.createTransaction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['2026-03-31T20:00:00', '2026-03-31'],
    ['2026-03-31T20:00', '2026-03-31'],
    ['2026-03-31T20:00:00+02:00', '2026-04-01'],
    ['9999-12-31T16:59:59.999Z', '9999-12-31'],
  ])('posts paid_date %s on %s', async (paid_date, date) => {
    const { service, financeService } = payroll();
    await service.payPayslip(1, { paid_date });
    expect(financeService.lockTransactionPeriod).toHaveBeenCalledWith(date, expect.anything());
    expect(financeService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ date }), expect.anything(),
    );
  });

  it.each([undefined, null, '', '   '])('posts missing paid_date %p on the current VN day', async (paid_date) => {
    const { service, financeService } = payroll();
    await service.payPayslip(1, { paid_date });
    expect(financeService.lockTransactionPeriod).toHaveBeenCalledWith('2026-04-01', expect.anything());
    expect(financeService.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-04-01' }), expect.anything(),
    );
  });

  it.each([
    { start_date: '2026-03-01', end_date: '2026-03-31', eligible: false },
    { start_date: '2026-04-01', end_date: '2026-04-30', eligible: true },
  ])('checks portal promotion starting $start_date', async ({ start_date, end_date, eligible }) => {
    const createOrderFromPromotion = jest.fn().mockResolvedValue({ order_code: 'DEMO' });
    const portal = Object.assign(Object.create(PortalController.prototype), {
      customerRepo: { findOne: async () => null },
      salesService: {
        getPromotionWithProducts: async () => ({
          promotion: { id: 1, is_active: true, start_date, end_date, applicable_product_ids: [2] },
          products: [{ id: 2, sku: 'DEMO', base_price: 100 }],
        }),
        createOrderFromPromotion,
      },
    });
    const result = portal.executePromotionOrder({ customer_id: 1 }, 1, {
      items: [{ product_id: 2, quantity: 1 }],
    });
    if (eligible) {
      await expect(result).resolves.toMatchObject({ success: true });
      expect(createOrderFromPromotion).toHaveBeenCalledTimes(1);
    } else {
      await expect(result).rejects.toThrow('Chương trình khuyến mãi đã hết hạn hoặc không còn hiệu lực');
      expect(createOrderFromPromotion).not.toHaveBeenCalled();
    }
  });
});
