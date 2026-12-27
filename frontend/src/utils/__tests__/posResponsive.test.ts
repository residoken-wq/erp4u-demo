import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    POS_CHECKOUT_BUTTON_MIN_PX,
    POS_TOUCH_TARGET_MIN_PX,
    getPosCartPanelWidth,
    getPosLayoutMode,
    getPosTouchButtonMinHeight,
    isPosRoute,
    shouldAutoCollapsePosSidebar,
    shouldHideCopilotFloatButton,
} from '../posResponsive.ts';

describe('posResponsive helpers', () => {
    test('getPosLayoutMode maps phone, tablet portrait, tablet landscape, and desktop widths', () => {
        assert.equal(getPosLayoutMode(390), 'mobile');
        assert.equal(getPosLayoutMode(767), 'mobile');
        assert.equal(getPosLayoutMode(768), 'tablet-portrait');
        assert.equal(getPosLayoutMode(820), 'tablet-portrait');
        assert.equal(getPosLayoutMode(1023), 'tablet-portrait');
        assert.equal(getPosLayoutMode(1024), 'tablet-landscape');
        assert.equal(getPosLayoutMode(1180), 'tablet-landscape');
        assert.equal(getPosLayoutMode(1279), 'tablet-landscape');
        assert.equal(getPosLayoutMode(1280), 'desktop');
        assert.equal(getPosLayoutMode(1440), 'desktop');
    });

    test('shouldAutoCollapsePosSidebar collapses sidebar on POS below 1280px only', () => {
        assert.equal(shouldAutoCollapsePosSidebar('/sales/pos', 820), true);
        assert.equal(shouldAutoCollapsePosSidebar('/sales/pos', 1180), true);
        assert.equal(shouldAutoCollapsePosSidebar('/sales/pos', 1279), true);
        assert.equal(shouldAutoCollapsePosSidebar('/sales/pos', 1280), false);
        assert.equal(shouldAutoCollapsePosSidebar('/orders', 820), false);
        assert.equal(shouldAutoCollapsePosSidebar('/sales', 1180), false);
    });

    test('shouldHideCopilotFloatButton hides floating Copilot on POS route only', () => {
        assert.equal(isPosRoute('/sales/pos'), true);
        assert.equal(isPosRoute('/orders'), false);
        assert.equal(shouldHideCopilotFloatButton('/sales/pos'), true);
        assert.equal(shouldHideCopilotFloatButton('/orders'), false);
        assert.equal(shouldHideCopilotFloatButton('/'), false);
    });

    test('getPosCartPanelWidth uses fluid clamp rather than fixed 420px on narrow screens', () => {
        assert.equal(getPosCartPanelWidth('mobile'), undefined);
        assert.equal(getPosCartPanelWidth('tablet-portrait'), undefined);
        assert.equal(getPosCartPanelWidth('tablet-landscape'), 'clamp(330px, 32vw, 390px)');
        assert.equal(getPosCartPanelWidth('desktop'), 'clamp(360px, 30vw, 420px)');
    });

    test('touch target sizes are >= 40px on mobile and tablet', () => {
        assert.ok(getPosTouchButtonMinHeight('mobile') >= 40);
        assert.ok(getPosTouchButtonMinHeight('tablet-portrait') >= 40);
        assert.ok(getPosTouchButtonMinHeight('tablet-landscape') >= 40);
        assert.ok(POS_TOUCH_TARGET_MIN_PX >= 40);
        assert.ok(POS_CHECKOUT_BUTTON_MIN_PX >= 40);
    });

    test('App, CopilotPanel, and PosPage wire up responsive POS layout, sidebar auto-collapse, and Copilot hiding', () => {
        const appSrc = readFileSync(resolve(import.meta.dirname, '../../App.tsx'), 'utf8');
        const panelSrc = readFileSync(resolve(import.meta.dirname, '../../components/copilot/CopilotPanel.tsx'), 'utf8');
        const posSrc = readFileSync(resolve(import.meta.dirname, '../../pages/PosPage.tsx'), 'utf8');

        assert.ok(appSrc.includes('shouldAutoCollapsePosSidebar'));
        assert.ok(appSrc.includes('shouldHideCopilotFloatButton'));
        assert.ok(appSrc.includes('isPosRoute'));
        assert.ok(panelSrc.includes('hideFloatButton'));
        assert.ok(posSrc.includes('getPosLayoutMode'));
        assert.ok(posSrc.includes('getPosCartPanelWidth'));
        assert.ok(posSrc.includes('getPosTouchButtonMinHeight'));
        assert.ok(posSrc.includes('POS_CHECKOUT_BUTTON_MIN_PX'));
    });
});
