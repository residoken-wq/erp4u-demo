import type { PackageKey } from '../config/packages';

export interface ZnsOrderLogGuardParams {
  open?: boolean;
  orderId?: number | null;
  isClone?: boolean;
  entitlementsLoading: boolean;
  isMarketingEnabled: boolean;
  canViewSales: boolean;
}

export interface ZnsOrderSendGuardParams {
  entitlementsLoading: boolean;
  isMarketingEnabled: boolean;
  canUpdateSales: boolean;
}

export interface MarketingPermissionFlags {
  canView: boolean;
  canCreate: boolean;
  canUpdate: boolean;
}

export interface ProductDesignGuardParams {
  entitlementsLoading: boolean;
  isDesignEnabled: boolean;
  canViewDesign: boolean;
}

export interface SystemSettingsPackageTabParams {
  pkg: PackageKey;
  entitlementsLoading: boolean;
  isEnabled: (pkg: PackageKey) => boolean;
}

/**
 * Only fetch GET /zns/orders/:id/latest-log when the modal/drawer is open for a persisted
 * non-cloned order, entitlements have resolved with MARKETING enabled, and user has SALES:view.
 */
export function canFetchOrderZnsLog(params: ZnsOrderLogGuardParams): boolean {
  if (params.open === false) return false;
  if (!params.orderId || params.isClone) return false;
  if (params.entitlementsLoading) return false;
  return params.isMarketingEnabled && params.canViewSales;
}

/**
 * Sending ZNS confirmation requires MARKETING package enabled and SALES:update.
 */
export function canSendOrderZns(params: ZnsOrderSendGuardParams): boolean {
  if (params.entitlementsLoading) return false;
  return params.isMarketingEnabled && params.canUpdateSales;
}

/**
 * Permission mapping for TikTok Inbox (MARKETING module).
 */
export function getTikTokInboxPermissions(flags: MarketingPermissionFlags) {
  return {
    canViewList: Boolean(flags.canView),
    canSyncInbox: Boolean(flags.canCreate),
    // Cloud: mọi POST /tiktok/* (sync, reply) đều @Perm MARKETING:create
    canSyncConversation: Boolean(flags.canCreate),
    canReply: Boolean(flags.canCreate),
  };
}

/**
 * Permission mapping for TikTok Comments (MARKETING module).
 */
export function getTikTokCommentsPermissions(flags: MarketingPermissionFlags) {
  return {
    canViewList: Boolean(flags.canView),
    canSyncComments: Boolean(flags.canCreate),
    canReply: Boolean(flags.canCreate),
  };
}

/**
 * Only fetch /designs/print-designs from general screens (Purchasing, Products)
 * when entitlements have resolved with DESIGN enabled and user has design view permission.
 */
export function canFetchProductDesignMarkers(params: ProductDesignGuardParams): boolean {
  if (params.entitlementsLoading) return false;
  return params.isDesignEnabled && params.canViewDesign;
}

/**
 * Gate premium configuration tabs inside SystemSettingsPage by package entitlement.
 */
export function canRenderSystemSettingsPackageTab(params: SystemSettingsPackageTabParams): boolean {
  if (params.entitlementsLoading) return false;
  return params.isEnabled(params.pkg);
}
