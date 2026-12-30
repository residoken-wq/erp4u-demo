import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    getNewOrderCreditBannerState,
    getNewOrderCreditPermissions,
    shouldFetchNewOrderCredit,
} from '../newOrderCreditHelper.ts';

describe('newOrderCreditHelper (SET-3)', () => {
    it('đủ quyền FINANCE:view và FINANCE:create trên đơn bán mới → gọi API, hiện dòng chữ và nút', () => {
        const perms = getNewOrderCreditPermissions({
            entitlementsLoading: false,
            isFinancePackageEnabled: true,
            canViewFinance: true,
            canCreateFinance: true,
        });
        assert.deepEqual(perms, { canViewCredit: true, canApplyCredit: true });

        assert.equal(
            shouldFetchNewOrderCredit({
                open: true,
                isNewOrder: true,
                isQuotation: false,
                isInternal: false,
                customerId: 15,
                canViewCredit: perms.canViewCredit,
            }),
            true,
        );

        const banner = getNewOrderCreditBannerState({
            creditBalance: 500000,
            canViewCredit: perms.canViewCredit,
            canApplyCredit: perms.canApplyCredit,
            isQuotation: false,
            rememberCredit: false,
        });
        assert.equal(banner?.messageText, `Khách còn Credit ${(500000).toLocaleString('vi-VN')} đ`);
        assert.equal(banner?.showApplyButton, true);
        assert.equal(banner?.applied, false);

        const remembered = getNewOrderCreditBannerState({
            creditBalance: 500000,
            canViewCredit: perms.canViewCredit,
            canApplyCredit: perms.canApplyCredit,
            isQuotation: false,
            rememberCredit: true,
        });
        assert.equal(remembered?.applied, true);
    });

    it('chỉ có quyền xem FINANCE:view (thiếu FINANCE:create) → hiện dòng chữ, không hiện nút', () => {
        const perms = getNewOrderCreditPermissions({
            entitlementsLoading: false,
            isFinancePackageEnabled: true,
            canViewFinance: true,
            canCreateFinance: false,
        });
        assert.deepEqual(perms, { canViewCredit: true, canApplyCredit: false });

        const banner = getNewOrderCreditBannerState({
            creditBalance: 250000,
            canViewCredit: perms.canViewCredit,
            canApplyCredit: perms.canApplyCredit,
            isQuotation: false,
            rememberCredit: false,
        });
        assert.equal(banner?.messageText, `Khách còn Credit ${(250000).toLocaleString('vi-VN')} đ. Báo Kế toán nếu khách muốn dùng cho đơn này.`);
        assert.equal(banner?.showApplyButton, false);
    });

    it('thiếu quyền xem FINANCE:view hoặc gói Tài chính bị khoá → không hiện gì và không gọi API', () => {
        const noView = getNewOrderCreditPermissions({
            entitlementsLoading: false,
            isFinancePackageEnabled: true,
            canViewFinance: false,
            canCreateFinance: true,
        });
        assert.deepEqual(noView, { canViewCredit: false, canApplyCredit: false });
        assert.equal(
            shouldFetchNewOrderCredit({
                open: true,
                isNewOrder: true,
                isQuotation: false,
                isInternal: false,
                customerId: 15,
                canViewCredit: noView.canViewCredit,
            }),
            false,
        );
        assert.equal(
            getNewOrderCreditBannerState({
                creditBalance: 500000,
                canViewCredit: noView.canViewCredit,
                canApplyCredit: noView.canApplyCredit,
                isQuotation: false,
                rememberCredit: false,
            }),
            null,
        );

        const lockedPkg = getNewOrderCreditPermissions({
            entitlementsLoading: false,
            isFinancePackageEnabled: false,
            canViewFinance: true,
            canCreateFinance: true,
        });
        assert.deepEqual(lockedPkg, { canViewCredit: false, canApplyCredit: false });
    });

    it('báo giá (quotation) hoặc khách có credit = 0 → không hiện nút / không hiện thông báo', () => {
        assert.equal(
            shouldFetchNewOrderCredit({
                open: true,
                isNewOrder: true,
                isQuotation: true,
                isInternal: false,
                customerId: 15,
                canViewCredit: true,
            }),
            false,
        );
        assert.equal(
            getNewOrderCreditBannerState({
                creditBalance: 500000,
                canViewCredit: true,
                canApplyCredit: true,
                isQuotation: true,
                rememberCredit: false,
            }),
            null,
        );
        assert.equal(
            getNewOrderCreditBannerState({
                creditBalance: 0,
                canViewCredit: true,
                canApplyCredit: true,
                isQuotation: false,
                rememberCredit: false,
            }),
            null,
        );
    });
});
