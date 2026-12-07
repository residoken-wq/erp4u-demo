import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PackageKey } from '../../config/packages.ts';
import {
  canFetchOrderZnsLog,
  canSendOrderZns,
  getTikTokInboxPermissions,
  getTikTokCommentsPermissions,
  canFetchProductDesignMarkers,
  canRenderSystemSettingsPackageTab,
} from '../premiumGuards.ts';

describe('Premium Package & RBAC Guard Helpers (ENFORCE-GAP2)', () => {
  it('blocks ZNS latest-log when MARKETING is disabled, entitlements loading, or SALES:view missing', () => {
    assert.equal(
      canFetchOrderZnsLog({
        open: true,
        orderId: 10,
        isClone: false,
        entitlementsLoading: false,
        isMarketingEnabled: true,
        canViewSales: true,
      }),
      true,
    );

    assert.equal(
      canFetchOrderZnsLog({
        open: true,
        orderId: 10,
        isClone: false,
        entitlementsLoading: true,
        isMarketingEnabled: true,
        canViewSales: true,
      }),
      false,
    );

    assert.equal(
      canFetchOrderZnsLog({
        open: true,
        orderId: 10,
        isClone: false,
        entitlementsLoading: false,
        isMarketingEnabled: false,
        canViewSales: true,
      }),
      false,
    );

    assert.equal(
      canFetchOrderZnsLog({
        open: true,
        orderId: 10,
        isClone: false,
        entitlementsLoading: false,
        isMarketingEnabled: true,
        canViewSales: false,
      }),
      false,
    );

    assert.equal(
      canFetchOrderZnsLog({
        open: true,
        orderId: 10,
        isClone: true,
        entitlementsLoading: false,
        isMarketingEnabled: true,
        canViewSales: true,
      }),
      false,
    );

    assert.equal(
      canFetchOrderZnsLog({
        open: false,
        orderId: 10,
        entitlementsLoading: false,
        isMarketingEnabled: true,
        canViewSales: true,
      }),
      false,
    );
  });

  it('requires both MARKETING package and SALES:update to send order ZNS', () => {
    assert.equal(
      canSendOrderZns({ entitlementsLoading: false, isMarketingEnabled: true, canUpdateSales: true }),
      true,
    );
    assert.equal(
      canSendOrderZns({ entitlementsLoading: false, isMarketingEnabled: false, canUpdateSales: true }),
      false,
    );
    assert.equal(
      canSendOrderZns({ entitlementsLoading: false, isMarketingEnabled: true, canUpdateSales: false }),
      false,
    );
    assert.equal(
      canSendOrderZns({ entitlementsLoading: true, isMarketingEnabled: true, canUpdateSales: true }),
      false,
    );
  });

  it('maps MARKETING permissions cleanly for TikTok Inbox and Comments', () => {
    assert.deepEqual(
      getTikTokInboxPermissions({ canView: false, canCreate: false, canUpdate: false }),
      { canViewList: false, canSyncInbox: false, canSyncConversation: false, canReply: false },
    );

    assert.deepEqual(
      getTikTokInboxPermissions({ canView: true, canCreate: false, canUpdate: false }),
      { canViewList: true, canSyncInbox: false, canSyncConversation: false, canReply: false },
    );

    assert.deepEqual(
      getTikTokInboxPermissions({ canView: true, canCreate: true, canUpdate: false }),
      { canViewList: true, canSyncInbox: true, canSyncConversation: false, canReply: false },
    );

    assert.deepEqual(
      getTikTokInboxPermissions({ canView: true, canCreate: false, canUpdate: true }),
      { canViewList: true, canSyncInbox: false, canSyncConversation: true, canReply: true },
    );

    assert.deepEqual(
      getTikTokCommentsPermissions({ canView: true, canCreate: false, canUpdate: false }),
      { canViewList: true, canSyncComments: false, canReply: false },
    );

    assert.deepEqual(
      getTikTokCommentsPermissions({ canView: true, canCreate: true, canUpdate: true }),
      { canViewList: true, canSyncComments: true, canReply: true },
    );
  });

  it('guards /designs/print-designs fetches in general screens by DESIGN package and view permission', () => {
    assert.equal(
      canFetchProductDesignMarkers({ entitlementsLoading: false, isDesignEnabled: true, canViewDesign: true }),
      true,
    );
    assert.equal(
      canFetchProductDesignMarkers({ entitlementsLoading: true, isDesignEnabled: true, canViewDesign: true }),
      false,
    );
    assert.equal(
      canFetchProductDesignMarkers({ entitlementsLoading: false, isDesignEnabled: false, canViewDesign: true }),
      false,
    );
    assert.equal(
      canFetchProductDesignMarkers({ entitlementsLoading: false, isDesignEnabled: true, canViewDesign: false }),
      false,
    );
  });

  it('gates SystemSettings premium tabs by package entitlement', () => {
    const enabled = (pkg: PackageKey) => pkg === PackageKey.AI;
    assert.equal(
      canRenderSystemSettingsPackageTab({
        pkg: PackageKey.AI,
        entitlementsLoading: false,
        isEnabled: enabled,
      }),
      true,
    );
    assert.equal(
      canRenderSystemSettingsPackageTab({
        pkg: PackageKey.MARKETING,
        entitlementsLoading: false,
        isEnabled: enabled,
      }),
      false,
    );
    assert.equal(
      canRenderSystemSettingsPackageTab({
        pkg: PackageKey.AI,
        entitlementsLoading: true,
        isEnabled: enabled,
      }),
      false,
    );
  });
});
