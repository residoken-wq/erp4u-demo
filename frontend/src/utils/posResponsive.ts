export type PosLayoutMode = 'mobile' | 'tablet-portrait' | 'tablet-landscape' | 'desktop';

export const POS_ROUTE_PATH = '/sales/pos';
export const POS_MOBILE_MAX_WIDTH = 767;
export const POS_TABLET_PORTRAIT_MAX_WIDTH = 1023;
export const POS_SIDEBAR_COLLAPSE_BREAKPOINT = 1280;
export const POS_TOUCH_TARGET_MIN_PX = 40;
export const POS_CHECKOUT_BUTTON_MIN_PX = 44;

export function isPosRoute(pathname: string): boolean {
    return pathname === POS_ROUTE_PATH || pathname.startsWith(`${POS_ROUTE_PATH}/`);
}

export function getPosLayoutMode(width: number): PosLayoutMode {
    if (!Number.isFinite(width) || width < 768) {
        return 'mobile';
    }
    if (width < 1024) {
        return 'tablet-portrait';
    }
    if (width < POS_SIDEBAR_COLLAPSE_BREAKPOINT) {
        return 'tablet-landscape';
    }
    return 'desktop';
}

export function shouldAutoCollapsePosSidebar(pathname: string, width: number): boolean {
    return isPosRoute(pathname) && Number.isFinite(width) && width < POS_SIDEBAR_COLLAPSE_BREAKPOINT;
}

export function shouldHideCopilotFloatButton(pathname: string): boolean {
    return isPosRoute(pathname);
}

export function getPosCartPanelWidth(mode: PosLayoutMode): string | undefined {
    if (mode === 'tablet-landscape') {
        return 'clamp(330px, 32vw, 390px)';
    }
    if (mode === 'desktop') {
        return 'clamp(360px, 30vw, 420px)';
    }
    return undefined;
}

export function getPosTouchButtonMinHeight(mode: PosLayoutMode): number {
    return mode === 'desktop' ? 32 : POS_TOUCH_TARGET_MIN_PX;
}
