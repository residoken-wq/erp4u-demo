import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateOrderTotals } from '../salesCalculation.ts';
import { buildSalesOrderExcelSummary, normalizeSalesOrderExcelItem } from '../salesOrderDetailHelpers.ts';
import { buildBodFollowUpExportMetrics } from '../bodFollowUpViews.ts';
import { buildPOExcelWorkbook } from '../exportPOToExcel.ts';

const originalTz = process.env.TZ;

function withTimezone<T>(tz: string, fn: () => Promise<T>): Promise<T> {
  process.env.TZ = tz;
  return fn().finally(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });
}

describe('SalesOrderDetail Excel totals & numeric cells', () => {
  it('áp dụng discount_rate khớp với calculateTotal trên màn hình khi discount_amount = 0', () => {
    const items = [
      { quantity: 2, unit_price: 500000, total_price: 1000000 },
      { quantity: 1, unit_price: 500000, total_price: 500000 },
    ];
    const screenTotals = calculateOrderTotals({
      items,
      discount_rate: 10,
      discount_amount: 0,
      vat_rate: 8,
      shipping_fee: 30000,
    });
    const excelTotals = buildSalesOrderExcelSummary({
      items,
      discount_rate: 10,
      discount_amount: 0,
      vat_rate: 8,
      shipping_fee: 30000,
      deposit_amount: '500000.00',
    });

    assert.equal(excelTotals.discountAmount, screenTotals.discountAmount);
    assert.equal(excelTotals.discountAmount, 150000);
    assert.equal(excelTotals.vatAmount, screenTotals.vatAmount);
    assert.equal(excelTotals.totalAmount, screenTotals.totalAmount);
    assert.equal(typeof excelTotals.depositAmount, 'number');
    assert.equal(excelTotals.depositAmount, 500000);
    assert.equal(typeof excelTotals.remainingAmount, 'number');
    assert.equal(excelTotals.remainingAmount, screenTotals.totalAmount - 500000);
  });

  it('ép số lượng, đơn giá, thành tiền dòng hàng thành number khi API trả chuỗi', () => {
    const row = normalizeSalesOrderExcelItem({
      quantity: '5',
      unit_price: '120000.00',
      total_price: '600000.00',
    });
    assert.equal(typeof row.quantity, 'number');
    assert.equal(typeof row.unitPrice, 'number');
    assert.equal(typeof row.totalPrice, 'number');
    assert.deepEqual(row, { quantity: 5, unitPrice: 120000, totalPrice: 600000 });
  });
});

describe('BodFollowUpPage Excel metrics', () => {
  it('dùng calculateOrderNetAmount (đã trừ hàng trả) và trả paymentPctDecimal dạng số 0..1', () => {
    const orderWithReturn = {
      total_amount: '1000000.00',
      returned_amount: '200000.00',
      paid_amount: '400000.00',
    };
    const metrics = buildBodFollowUpExportMetrics(orderWithReturn);
    assert.equal(metrics.revenue, 800000);
    assert.equal(metrics.paid, 400000);
    assert.equal(metrics.remain, 400000);
    assert.equal(typeof metrics.paymentPctDecimal, 'number');
    assert.equal(metrics.paymentPctDecimal, 0.5);
  });

  it('kẹp tỷ lệ thanh toán về 1 (100%) khi đã thu >= doanh thu thuần và 0 khi doanh thu = 0', () => {
    assert.equal(buildBodFollowUpExportMetrics({ total_amount: 500000, paid_amount: 600000 }).paymentPctDecimal, 1);
    assert.equal(buildBodFollowUpExportMetrics({ total_amount: 500000, returned_amount: 500000, paid_amount: 100000 }).paymentPctDecimal, 0);
  });
});

describe('exportPOToExcel workbook dates and numeric quantity', () => {
  it('không xuất ghi chú nội bộ của dòng PO', async () => {
    const items = [{ description: 'Demo', quantity: 1, unit_price: 10, staff_note: 'Demo staff only' }];
    const wb = await buildPOExcelWorkbook({ items }, items, items);
    for (const sheet of wb.worksheets) {
      assert.doesNotMatch(JSON.stringify(sheet.getSheetValues()), /staff_note|Demo staff only/);
    }
  });

  it('ghi ngày giờ Việt Nam, giữ ô trống không thành "-" và ép SL packing list thành số', async () => {
    for (const tz of ['UTC', 'Asia/Ho_Chi_Minh']) {
      await withTimezone(tz, async () => {
        for (const dt of ['2026-12-29T17:00:00.000Z', '2026-12-30T00:00:00.000Z', '2026-12-30']) {
          const wb = await buildPOExcelWorkbook(
            {
              po_code: 'PO-TEST-01',
              created_at: dt,
              delivery_info: { expected_departure_date: dt, expected_arrival_date: '' },
            },
            [{ description: 'Vải A', quantity: '10', unit_price: '50000', subtotal: '500000' }],
            [{ material_name: 'Vải A', quantity: '25.5' }],
          );
          const ws1 = wb.getWorksheet('Chi tiết Đơn hàng')!;
          assert.equal(ws1.getCell('B4').value, '30/12/2026', `tz=${tz}, dt=${dt}`);

          const ws2 = wb.getWorksheet('Đóng gói (Packing List)')!;
          const qtyCell = ws2.getRow(3).getCell(12).value;
          assert.equal(typeof qtyCell, 'number');
          assert.equal(qtyCell, 25.5);

          const ws3 = wb.getWorksheet('Tiến độ Giao hàng')!;
          assert.equal(ws3.getCell('B4').value, '30/12/2026');
          assert.equal(ws3.getCell('B6').value, '');
        }

        const emptyWb = await buildPOExcelWorkbook(
          { po_code: 'PO-TEST-EMPTY', created_at: null },
          [],
          [],
        );
        const ws1Empty = emptyWb.getWorksheet('Chi tiết Đơn hàng')!;
        assert.equal(ws1Empty.getCell('B4').value, '');
      });
    }
  });
});
