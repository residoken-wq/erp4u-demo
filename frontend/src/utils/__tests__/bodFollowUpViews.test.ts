import { test } from 'node:test';
import assert from 'node:assert/strict';
import dayjs from 'dayjs';
import {
    bodSalesParams,
    BOD_ALL_TIME_LABEL,
    BOD_ALL_TIME_TOOLTIP,
    bodYearPeriodLabel,
    bodYearPeriodTooltip,
    buildBodFollowUpPatch,
    changeBodYear,
    classifyFollowUp,
    createInitialBodPeriod,
    formatBodDueDate,
    goodsIssueStatus,
    isWithinBodDateRange,
    ownerName,
    parseValidBodDueDate,
    purchaseOrderStatus,
    selectBodAllTime,
    selectBodMonth,
    selectBodYearScope,
    setBodCustomRange,
} from '../bodFollowUpViews.ts';
import { calculateOrderDebt, calculateOrderNetAmount } from '../orderMoneyDisplay.ts';
import { salesOrderStatus } from '../salesOrderStatus.ts';

function classify(due_date?: string, next_action = 'Gọi lại', blocker = '', status = 'DEPOSITED') {
    return classifyFollowUp({ status, bod_follow_up: { due_date, next_action, blocker } }, '2026-12-30');
}

test('quá hạn tính đến hôm qua, thiếu hoặc sai ngày không quá hạn', () => {
    assert.equal(classify('2026-12-29').overdue, true);
    assert.equal(classify('2026-12-29').attention, true);
    for (const date of [undefined, '', '2026-02-30', 'invalid']) {
        assert.equal(classify(date).overdue, false);
        assert.equal(classify(date).soon, false);
    }
});

test('sắp đến hạn từ hôm nay đến ba ngày tới, kể cả qua năm', () => {
    assert.equal(classify('2026-12-30').soon, true);
    assert.equal(classify('2027-01-02').soon, true);
    assert.equal(classify('2027-01-03').soon, false);
    assert.equal(classify('2026-12-30').attention, false);
});

test('thiếu hành động hoặc có vướng mắc đều cần chú ý', () => {
    assert.equal(classifyFollowUp({}, '2026-12-30').missing, true);
    assert.equal(classify(undefined, '  ').attention, true);
    assert.equal(classify(undefined, 'Gọi lại', 'Chờ mẫu').attention, true);
    assert.equal(classify(undefined, 'Gọi lại', '  ').attention, false);
});

test('đơn hoàn thành chỉ thuộc Đã xong và Tất cả', () => {
    assert.deepEqual(classify('2026-12-29', '', 'Chờ mẫu', 'COMPLETED'), {
        all: true, done: true, missing: false, attention: false, overdue: false, soon: false,
    });
    assert.equal(classify(undefined, '', '', 'MANUFACTURING_COMPLETED').done, false);
});

test('tên người phụ trách ưu tiên full_name rồi username, thiếu thì Chưa phân công', () => {
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: { id: 2, full_name: 'Nhân viên Demo 02', username: 'nv02' } }), 'Nhân viên Demo 02');
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: { id: 2, full_name: '  ', username: 'nv02' } }), 'nv02');
    assert.equal(ownerName({ assigned_to_id: null, customer: { assigned_to: { id: 5, full_name: 'Phụ trách KH' } } }), 'Phụ trách KH');
    assert.equal(ownerName({ assigned_to_id: null, customer: { assigned_to: { id: 5, full_name: '', username: 'kh05' } } }), 'kh05');
    assert.equal(ownerName({ assigned_to_id: 2, assigned_to: null, customer: { assigned_to: { id: 5, full_name: 'Phụ trách KH' } } }), 'Chưa phân công');
    assert.equal(ownerName({ assigned_to_id: null, assigned_to: null, customer: null }), 'Chưa phân công');
});

test('nhãn trạng thái đơn hàng, PO và PXK đều có tiếng Việt', () => {
    assert.equal(salesOrderStatus('PLANNED').label, 'Kế hoạch SX');
    assert.equal(salesOrderStatus('LEAD').label, 'Khách tiềm năng');
    assert.equal(salesOrderStatus('UNKNOWN_STATUS').label, 'Chưa xác định');
    assert.equal(purchaseOrderStatus('DRAFT').label, 'Nháp');
    assert.equal(purchaseOrderStatus('PARTIAL_DELIVERED').label, 'Giao 1 phần');
    assert.equal(purchaseOrderStatus('UNKNOWN').label, 'Chưa xác định');
    assert.equal(goodsIssueStatus('CONFIRMED').label, 'Đã duyệt (Chờ giao)');
    assert.equal(goodsIssueStatus(null).label, 'Chưa xác định');
});

test('bộ lọc kỳ BOD Follow Up phân biệt rõ Năm và Mọi thời gian', () => {
    assert.equal(bodYearPeriodLabel(2026), 'Năm 2026');
    assert.equal(BOD_ALL_TIME_LABEL, 'Mọi thời gian');
    assert.match(bodYearPeriodTooltip(2026), /2026/);
    assert.ok(BOD_ALL_TIME_TOOLTIP.length > 0);

    const init = createInitialBodPeriod(2026);
    assert.equal(init.mode, 'all');
    assert.equal(init.year, 2026);
    assert.deepEqual(init.range, [null, null]);

    const yearScoped = selectBodYearScope(init);
    assert.equal(yearScoped.mode, 'year');
    assert.equal(yearScoped.range[0]?.format('YYYY-MM-DD'), '2026-01-01');
    assert.equal(yearScoped.range[1]?.format('YYYY-MM-DD'), '2026-12-31');

    const febLeap = selectBodMonth(changeBodYear(yearScoped, 2024), 2);
    assert.equal(febLeap.mode, 'month');
    assert.equal(febLeap.month, 2);
    assert.equal(febLeap.range[0]?.format('YYYY-MM-DD'), '2024-02-01');
    assert.equal(febLeap.range[1]?.format('YYYY-MM-DD'), '2024-02-29');

    const feb2025 = changeBodYear(febLeap, 2025);
    assert.equal(feb2025.mode, 'month');
    assert.equal(feb2025.range[0]?.format('YYYY-MM-DD'), '2025-02-01');
    assert.equal(feb2025.range[1]?.format('YYYY-MM-DD'), '2025-02-28');

    const custom = setBodCustomRange(feb2025, [dayjs('2025-03-01'), dayjs('2025-03-15')]);
    assert.equal(custom.mode, 'custom');
    assert.equal(custom.range[0]?.format('YYYY-MM-DD'), '2025-03-01');

    const cleared = setBodCustomRange(custom, null);
    assert.equal(cleared.mode, 'all');
    assert.deepEqual(cleared.range, [null, null]);

    const backAll = selectBodAllTime(yearScoped);
    assert.equal(backAll.mode, 'all');
    assert.deepEqual(backAll.range, [null, null]);
});

test('lọc kỳ BOD Follow Up dùng ngày lịch Việt Nam (UTC+7), giữ nguyên chuỗi YYYY-MM-DD', () => {
    const originalTz = process.env.TZ;
    for (const tz of ['UTC', 'Asia/Ho_Chi_Minh']) {
        process.env.TZ = tz;
        try {
            const range2025 = selectBodYearScope(createInitialBodPeriod(2025)).range;
            const range2026 = selectBodYearScope(createInitialBodPeriod(2026)).range;
            const range2027 = selectBodYearScope(createInitialBodPeriod(2027)).range;

            assert.equal(isWithinBodDateRange('2025-12-31T17:30:00Z', range2026), true);
            assert.equal(isWithinBodDateRange('2025-12-31T17:30:00Z', range2025), false);

            assert.equal(isWithinBodDateRange('2026-12-31T16:59:59Z', range2026), true);
            assert.equal(isWithinBodDateRange('2026-12-31T16:59:59Z', range2027), false);

            assert.equal(isWithinBodDateRange('2026-12-31T17:00:00Z', range2026), false);
            assert.equal(isWithinBodDateRange('2026-12-31T17:00:00Z', range2027), true);

            assert.equal(isWithinBodDateRange('2026-01-01', range2026), true);
            assert.equal(isWithinBodDateRange('2026-01-01', range2025), false);
            assert.equal(isWithinBodDateRange('2026-12-31', range2026), true);
            assert.equal(isWithinBodDateRange('2026-12-31', range2027), false);

            const jan1Only: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2026-01-01'), dayjs('2026-01-01')];
            assert.equal(isWithinBodDateRange('2025-12-31T17:30:00Z', jan1Only), true);
            assert.equal(isWithinBodDateRange('2026-01-01', jan1Only), true);
            assert.equal(isWithinBodDateRange('2026-01-01T16:59:59Z', jan1Only), true);
            assert.equal(isWithinBodDateRange('2026-01-01T17:00:00Z', jan1Only), false);

            assert.equal(isWithinBodDateRange(null, range2026), false);
            assert.equal(isWithinBodDateRange('invalid', range2026), false);
            assert.equal(isWithinBodDateRange('2025-12-31T17:30:00Z', [null, null]), true);
        } finally {
            if (originalTz === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = originalTz;
            }
        }
    }
});

test('buildBodFollowUpPatch chỉ gửi các trường thuộc cột đang sửa và chuẩn hóa cột care', () => {
    const debtPatch = buildBodFollowUpPatch('debt', {
        debt_note: 'Đã nhắc nợ',
        next_action: 'Không được gửi kèm',
        design_note: 'Dữ liệu cũ',
    });
    assert.deepEqual(debtPatch, { debt_note: 'Đã nhắc nợ' });

    const carePatch = buildBodFollowUpPatch('care', {
        care_note: 'Đã trao đổi',
        next_action: '  Gọi lại chiều nay  ',
        due_date: dayjs('2026-12-30'),
        blocker: '  Chờ khách duyệt  ',
        debt_note: 'Không thuộc cột care',
    });
    assert.deepEqual(carePatch, {
        care_note: 'Đã trao đổi',
        next_action: 'Gọi lại chiều nay',
        due_date: '2026-12-30',
        blocker: 'Chờ khách duyệt',
    });

    const clearedDue = buildBodFollowUpPatch('care', {
        care_note: '',
        next_action: '',
        due_date: dayjs('invalid'),
        blocker: '',
    });
    assert.deepEqual(clearedDue, {
        care_note: '',
        next_action: '',
        due_date: null,
        blocker: '',
    });
});

test('buildBodFollowUpPatch chỉ gửi trường đã đổi so với lúc mở form, giữ trường bị xóa và bỏ qua khi không đổi', () => {
    // Chỉ sửa care_note -> không gửi due_date, next_action, blocker để tránh ghi đè người khác
    const onlyNoteChanged = buildBodFollowUpPatch(
        'care',
        {
            care_note: '  Ghi chú mới  ',
            next_action: '  Gọi lại  ',
            due_date: dayjs('2026-12-30'),
            blocker: 'Chờ duyệt',
        },
        {
            care_note: 'Ghi chú cũ',
            next_action: 'Gọi lại',
            due_date: '2026-12-30',
            blocker: '  Chờ duyệt  ',
        },
    );
    assert.deepEqual(onlyNoteChanged, { care_note: 'Ghi chú mới' });

    // Xóa trường vẫn gửi '' cho text và null cho ngày
    const clearedFields = buildBodFollowUpPatch(
        'care',
        {
            care_note: 'Ghi chú cũ',
            next_action: '   ',
            due_date: null,
            blocker: 'Chờ duyệt',
        },
        {
            care_note: 'Ghi chú cũ',
            next_action: 'Gọi lại',
            due_date: '2026-12-30',
            blocker: 'Chờ duyệt',
        },
    );
    assert.deepEqual(clearedFields, {
        next_action: '',
        due_date: null,
    });

    // Không có trường nào đổi sau chuẩn hóa -> trả về {}
    const noCareChanges = buildBodFollowUpPatch(
        'care',
        {
            care_note: '  Ghi chú cũ ',
            next_action: 'Gọi lại',
            due_date: dayjs('2026-12-30'),
            blocker: '',
        },
        {
            care_note: 'Ghi chú cũ',
            next_action: '  Gọi lại  ',
            due_date: '2026-12-30',
            blocker: undefined,
        },
    );
    assert.deepEqual(noCareChanges, {});

    // Checklist dạng mảng và dạng boolean: chỉ gửi phần đổi, bỏ qua khi không đổi
    assert.deepEqual(
        buildBodFollowUpPatch(
            'design',
            { design_note: 'Ghi chú mẫu', design_checkboxes: ['approve', 'design'] },
            { design_note: 'Ghi chú mẫu', design_checkboxes: ['design', 'approve'] },
        ),
        {},
    );
    assert.deepEqual(
        buildBodFollowUpPatch(
            'design',
            { design_note: 'Ghi chú mẫu', design_checkboxes: [] },
            { design_note: 'Ghi chú mẫu', design_checkboxes: undefined },
        ),
        {},
    );
    assert.deepEqual(
        buildBodFollowUpPatch(
            'design',
            { design_note: 'Ghi chú mới', design_checkboxes: ['design'] },
            { design_note: 'Ghi chú cũ', design_checkboxes: ['design'] },
        ),
        { design_note: 'Ghi chú mới' },
    );
    assert.deepEqual(
        buildBodFollowUpPatch(
            'design',
            { design_note: 'Ghi chú mẫu', design_checkboxes: [] },
            { design_note: 'Ghi chú mẫu', design_checkboxes: ['design'] },
        ),
        { design_checkboxes: [] },
    );
    assert.deepEqual(
        buildBodFollowUpPatch(
            'npl',
            { npl_note: 'NPL', npl_checkboxes: true },
            { npl_note: 'NPL', npl_checkboxes: false },
        ),
        { npl_checkboxes: true },
    );
    assert.deepEqual(
        buildBodFollowUpPatch(
            'npl',
            { npl_note: 'NPL', npl_checkboxes: false },
            { npl_note: 'NPL', npl_checkboxes: undefined },
        ),
        {},
    );
});

test('parseValidBodDueDate và formatBodDueDate bỏ qua ngày không hợp lệ', () => {
    assert.equal(parseValidBodDueDate(null), null);
    assert.equal(parseValidBodDueDate(''), null);
    assert.equal(parseValidBodDueDate('invalid-date'), null);
    assert.equal(parseValidBodDueDate('2026-02-30'), null);
    assert.equal(parseValidBodDueDate(dayjs('invalid')), null);

    const parsed = parseValidBodDueDate('2026-12-30');
    assert.ok(parsed && parsed.isValid());
    assert.equal(parsed.format('YYYY-MM-DD'), '2026-12-30');

    assert.equal(formatBodDueDate('2026-12-30'), '30/12/2026');
    assert.equal(formatBodDueDate('invalid-date', '—'), '—');
    assert.equal(formatBodDueDate('2026-02-30', ''), '');
    assert.equal(formatBodDueDate(dayjs('invalid'), '—'), '—');
});

test('calculateOrderNetAmount trừ returned_amount khớp với calculateOrderDebt', () => {
    const orders = [
        { total_amount: 1_000_000, returned_amount: 250_000, paid_amount: 300_000 },
        { total_amount: 500_000, net_order_amount: 400_000, returned_amount: 100_000, paid_amount: 150_000 },
        { total_amount: 200_000, returned_amount: 0, paid_amount: 200_000 },
    ];
    const totalRevenue = orders.reduce((acc, o) => acc + calculateOrderNetAmount(o), 0);
    const totalPaid = orders.reduce((acc, o) => acc + (Number(o.paid_amount) || 0), 0);
    const totalDebt = orders.reduce((acc, o) => acc + calculateOrderDebt(o), 0);

    assert.equal(totalRevenue, 1_350_000);
    assert.equal(totalPaid, 650_000);
    assert.equal(totalDebt, 700_000);
    assert.equal(totalRevenue - totalPaid, totalDebt);
});

test('BOD requests exactly the sales statuses displayed by both tabs', () => {
    assert.deepEqual(bodSalesParams.status.split(',').sort(), [
        'DEPOSITED', 'SAMPLE_APPROVED', 'IN_PRODUCTION', 'MANUFACTURING_COMPLETED', 'PLANNED',
        'PARTIAL_DELIVERY', 'COMPLETED', 'QUOTATION', 'SO_PENDING', 'SO_CONFIRMED',
    ].sort());
});
