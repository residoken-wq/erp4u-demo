import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import {
    canSupplierConfirmOrReject,
    draftNeedsSupplier,
    PO_DRAFT_NOT_SENT_NOTICE,
    showPoDraftNotice,
    showPoDraftStaffReminder,
} from '../poPortalActions.ts';

test('only drafts without a supplier need one before sending or confirming', () => {
    strictEqual(draftNeedsSupplier('DRAFT', null), true);
    strictEqual(draftNeedsSupplier('DRAFT', undefined), true);
    strictEqual(draftNeedsSupplier('DRAFT', 5), false);
    strictEqual(draftNeedsSupplier('SENT', null), false);
    strictEqual(draftNeedsSupplier('CONFIRMED', null), false);
});

test('only SENT orders can be confirmed or rejected by the supplier', () => {
    strictEqual(canSupplierConfirmOrReject('SENT'), true);
    for (const s of ['DRAFT', 'CONFIRMED', 'ORDERED', 'PARTIAL_DELIVERED', 'CANCELLED', '', null, undefined]) {
        strictEqual(canSupplierConfirmOrReject(s), false);
    }
});

test('draft notice and staff reminder show only for DRAFT', () => {
    strictEqual(showPoDraftNotice('DRAFT'), true);
    strictEqual(showPoDraftStaffReminder('DRAFT'), true);
    for (const s of ['SENT', 'CONFIRMED', undefined]) {
        strictEqual(showPoDraftNotice(s), false);
        strictEqual(showPoDraftStaffReminder(s), false);
    }
    strictEqual(PO_DRAFT_NOT_SENT_NOTICE.startsWith('Đơn hàng chưa được gửi'), true);
});
