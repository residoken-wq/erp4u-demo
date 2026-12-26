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

export interface AiVoiceConfigGuardParams {
  entitlementsLoading: boolean;
  isAiEnabled: boolean;
}

export interface PrintDesignSaveGuardParams {
  entitlementsLoading: boolean;
  isDesignEnabled: boolean;
  isEdit: boolean;
  canCreateDesign: boolean;
  canUpdateDesign: boolean;
}

export interface AiActionGuardParams {
  entitlementsLoading: boolean;
  isAiEnabled: boolean;
  hasPermission?: boolean;
  permissionLabel?: string;
}

export interface GuardActionState {
  allowed: boolean;
  reason?: string;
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

/**
 * Only fetch GET /ai/voice/config when entitlements have resolved and AI package is enabled.
 */
export function canFetchAiVoiceConfig(params: AiVoiceConfigGuardParams): boolean {
  if (params.entitlementsLoading) return false;
  return params.isAiEnabled;
}

/**
 * Saving print designs requires DESIGN package enabled and PRODUCT or PRODUCTION permission:
 * PUT /designs/print-designs/:id requires update; POST /designs/print-designs requires create.
 */
export function canSavePrintDesign(params: PrintDesignSaveGuardParams): boolean {
  if (params.entitlementsLoading || !params.isDesignEnabled) return false;
  return params.isEdit ? Boolean(params.canUpdateDesign) : Boolean(params.canCreateDesign);
}

/**
 * Compute UI button state + tooltip reason for AI actions gated by AI package and optional @Perm.
 */
export function getAiActionState(params: AiActionGuardParams): GuardActionState {
  if (params.entitlementsLoading) {
    return { allowed: false, reason: 'Đang kiểm tra gói dịch vụ...' };
  }
  if (!params.isAiEnabled) {
    return { allowed: false, reason: 'Tính năng yêu cầu kích hoạt gói AI.' };
  }
  if (params.hasPermission === false) {
    return {
      allowed: false,
      reason: params.permissionLabel
        ? `Cần quyền ${params.permissionLabel} để sử dụng tính năng AI này.`
        : 'Bạn không có quyền sử dụng tính năng AI này.',
    };
  }
  return { allowed: true };
}

/**
 * Compute UI button state + tooltip reason for POST /zns/deliveries/:id/send-notice
 * (MARKETING package + SALES:update).
 */
export function getDeliveryZnsActionState(params: ZnsOrderSendGuardParams): GuardActionState {
  if (params.entitlementsLoading) {
    return { allowed: false, reason: 'Đang kiểm tra gói dịch vụ...' };
  }
  if (!params.isMarketingEnabled) {
    return { allowed: false, reason: 'Tính năng yêu cầu kích hoạt gói Marketing (ZNS).' };
  }
  if (!params.canUpdateSales) {
    return { allowed: false, reason: 'Cần quyền cập nhật Bán hàng để gửi ZNS Thông báo giao hàng.' };
  }
  return { allowed: true };
}
