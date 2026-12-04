import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getDeliveryDeleteBlockReason,
  getDeliveryEditBlockReason,
  isDeliveryItemsEditLocked,
  getGoodsReceiptConfirmBlockReason,
  getGoodsIssueParentBlockReason,
  getGoodsIssueDeleteBlockReason,
  canCreateVendorReturnForPo,
  getVendorReturnBlockReason,
  canCreateMaterialReturnForIssue,
  getMaterialReturnBlockReason,
  getPurchaseReturnActionBlockReason,
  getPfoStatusTransitionBlockReason,
} from '../stateGuards.ts';

describe('Frontend State Guard Helpers (STATE-FIX-A)', () => {
  it('S1: allows deleting PENDING_EXPORT/DRAFT when SO is CANCELLED and blocks SHIPPED/COMPLETED', () => {
    assert.equal(getDeliveryDeleteBlockReason('CANCELLED', 'PENDING_EXPORT'), null);
    assert.equal(getDeliveryDeleteBlockReason('CANCELLED', 'DRAFT'), null);
    assert.equal(getDeliveryDeleteBlockReason('CANCELLED', 'SHIPPED'), 'Phiếu đã xuất kho — lập phiếu trả hàng');
    assert.equal(getDeliveryDeleteBlockReason('DELIVERED', 'SHIPPED'), 'Phiếu đã xuất kho — lập phiếu trả hàng');
    assert.equal(getDeliveryDeleteBlockReason('COMPLETED', 'COMPLETED'), 'Phiếu đã xuất kho — lập phiếu trả hàng');
    assert.notEqual(getDeliveryDeleteBlockReason('COMPLETED', 'PENDING_EXPORT'), null);
  });

  it('S1: blocks delivery edit when SO is CANCELLED, COMPLETED, or QUOTATION and locks items for SHIPPED/DELIVERED', () => {
    assert.notEqual(getDeliveryEditBlockReason('CANCELLED'), null);
    assert.notEqual(getDeliveryEditBlockReason('COMPLETED'), null);
    assert.notEqual(getDeliveryEditBlockReason('QUOTATION'), null);
    assert.equal(getDeliveryEditBlockReason('PARTIAL_DELIVERY'), null);
    assert.equal(getDeliveryEditBlockReason('DELIVERED'), null);

    assert.equal(isDeliveryItemsEditLocked('PARTIAL_DELIVERY', 'PENDING_EXPORT'), false);
    assert.equal(isDeliveryItemsEditLocked('PARTIAL_DELIVERY', 'SHIPPED'), true);
    assert.equal(isDeliveryItemsEditLocked('DELIVERED', 'PENDING_EXPORT'), true);
  });

  it('S4: allows GoodsReceipt confirm only for CONFIRMED/ORDERED/PARTIAL_DELIVERED or unlinked PO', () => {
    assert.equal(getGoodsReceiptConfirmBlockReason(null), null);
    assert.equal(getGoodsReceiptConfirmBlockReason('CONFIRMED'), null);
    assert.equal(getGoodsReceiptConfirmBlockReason('ORDERED'), null);
    assert.equal(getGoodsReceiptConfirmBlockReason('PARTIAL_DELIVERED'), null);

    for (const blocked of ['DRAFT', 'SENT', 'DELIVERED', 'COMPLETED', 'CANCELLED']) {
      assert.notEqual(getGoodsReceiptConfirmBlockReason(blocked), null);
    }
  });

  it('S5: blocks GoodsIssue actions when PFO is post-production or PO is DRAFT/COMPLETED/CANCELLED', () => {
    assert.equal(getGoodsIssueParentBlockReason('MATERIAL_PREP', 'CONFIRMED'), null);
    assert.equal(getGoodsIssueParentBlockReason('IN_PRODUCTION', 'ORDERED'), null);
    assert.equal(getGoodsIssueParentBlockReason('QC', 'PARTIAL_DELIVERED'), null);

    for (const pfo of ['READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION', 'CLOSED']) {
      assert.notEqual(getGoodsIssueParentBlockReason(pfo, 'ORDERED'), null);
    }
    for (const po of ['DRAFT', 'COMPLETED', 'CANCELLED']) {
      assert.notEqual(getGoodsIssueParentBlockReason('IN_PRODUCTION', po), null);
    }
  });

  it('S5: blocks deleting CONFIRMED/DELIVERED GoodsIssue and allows DRAFT', () => {
    assert.equal(getGoodsIssueDeleteBlockReason('DRAFT'), null);
    assert.equal(getGoodsIssueDeleteBlockReason('CONFIRMED'), 'Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
    assert.equal(getGoodsIssueDeleteBlockReason('DELIVERED'), 'Phiếu đã xuất — lập phiếu nhập hoàn trả NPL');
  });

  it('RETURN-P3: validates PO and GoodsIssue return eligibility and purchase return action guards', () => {
    assert.equal(canCreateVendorReturnForPo('DELIVERED', true), true);
    assert.equal(canCreateVendorReturnForPo('COMPLETED', true), true);
    assert.equal(canCreateVendorReturnForPo('PARTIAL_DELIVERED', true), true);
    assert.equal(canCreateVendorReturnForPo('DRAFT', true), false);
    assert.equal(canCreateVendorReturnForPo('SENT', true), false);
    assert.equal(canCreateVendorReturnForPo('CANCELLED', true), false);
    assert.match(getVendorReturnBlockReason('COMPLETED', false) || '', /COMPLETED/);

    assert.equal(canCreateMaterialReturnForIssue('CONFIRMED', 'OUTSOURCING'), true);
    assert.equal(canCreateMaterialReturnForIssue('DELIVERED', 'OUTSOURCING'), true);
    assert.equal(canCreateMaterialReturnForIssue('DRAFT', 'OUTSOURCING'), false);
    assert.match(getMaterialReturnBlockReason('CONFIRMED', 'OTHER') || '', /OUTSOURCING/);

    assert.equal(getPurchaseReturnActionBlockReason('DRAFT', 'submit'), null);
    assert.equal(getPurchaseReturnActionBlockReason('DRAFT', 'delete'), null);
    assert.notEqual(getPurchaseReturnActionBlockReason('PENDING_STOCK', 'delete'), null);
    assert.equal(getPurchaseReturnActionBlockReason('PENDING_STOCK', 'confirm_stock'), null);
    assert.equal(getPurchaseReturnActionBlockReason('PENDING_STOCK', 'cancel'), null);
    assert.equal(getPurchaseReturnActionBlockReason('STOCK_CONFIRMED', 'settle'), null);
    assert.notEqual(getPurchaseReturnActionBlockReason('STOCK_CONFIRMED', 'cancel'), null);
  });

  it('R4 & Req 3: validates PFO status enum and blocks post-production transitions when draft PXK exists', () => {
    assert.notEqual(getPfoStatusTransitionBlockReason('COMPLETED', []), null);
    assert.notEqual(getPfoStatusTransitionBlockReason('CANCELLED', []), null);

    const draftPxks = [{ code: 'PXK-01', status: 'DRAFT' }];
    for (const target of ['READY_TO_SHIP', 'RECEIVING', 'RECONCILIATION', 'CLOSED']) {
      const reason = getPfoStatusTransitionBlockReason(target, draftPxks);
      assert.notEqual(reason, null);
      assert.ok(reason!.includes('PXK-01'));
    }

    assert.equal(getPfoStatusTransitionBlockReason('IN_PRODUCTION', draftPxks), null);
    assert.equal(getPfoStatusTransitionBlockReason('CLOSED', [{ code: 'PXK-02', status: 'CONFIRMED' }]), null);
  });
});
