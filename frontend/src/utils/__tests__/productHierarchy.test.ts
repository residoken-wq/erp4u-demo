import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildProductHierarchy, matchesHierarchySearch } from '../productHierarchy.ts';

describe('productHierarchy', () => {
    it('returns empty structures for empty or invalid inputs', () => {
        const empty = buildProductHierarchy([]);
        assert.deepEqual(empty.rootProducts, []);
        assert.equal(empty.hierarchyMap.size, 0);
        assert.equal(empty.skuToNodeMap.size, 0);
    });

    it('builds multi-level hierarchy via SKU prefix and excludes COMBO/SEMI_FINISHED and childless roots', () => {
        const products = [
            { id: 1, sku: 'AO', name: 'Áo thun', product_type: 'FINISHED' },
            { id: 2, sku: 'AO_DO', name: 'Áo thun đỏ', product_type: 'FINISHED' },
            { id: 3, sku: 'AO_DO_M', name: 'Áo thun đỏ size M', product_type: 'FINISHED' },
            { id: 4, sku: 'AO_COMBO', name: 'Combo áo', product_type: 'COMBO' },
            { id: 5, sku: 'AO_BTP', name: 'Vải áo', product_type: 'SEMI_FINISHED' },
            { id: 6, sku: 'QUAN', name: 'Quần đơn lẻ', product_type: 'FINISHED' },
        ];

        const result = buildProductHierarchy(products);
        assert.equal(result.rootProducts.length, 1);
        assert.equal(result.rootProducts[0].sku, 'AO');
        assert.equal(result.rootProducts[0].childCount, 1);
        assert.equal(result.rootProducts[0].totalDescendantCount, 2);

        const level2 = result.skuToNodeMap.get('AO_DO_M');
        assert.ok(level2);
        assert.equal(level2.level, 2);
        assert.equal(level2.parent?.sku, 'AO_DO');

        assert.equal(result.skuToNodeMap.has('AO_COMBO'), false);
        assert.equal(result.skuToNodeMap.has('AO_BTP'), false);
        assert.equal(result.hierarchyMap.get(6)?.level, 0);
    });

    it('links child to parent via product_type matching parent SKU and avoids infinite recursion on cycles', () => {
        const products = [
            { id: 10, sku: 'PARENT', name: 'Gốc', product_type: 'FINISHED' },
            { id: 11, sku: 'CHILD-CUSTOM', name: 'Con đặc biệt', product_type: 'PARENT' },
            { id: 20, sku: 'CYC_A', name: 'Cycle A', product_type: 'CYC_B' },
            { id: 21, sku: 'CYC_B', name: 'Cycle B', product_type: 'CYC_A' },
        ];

        const result = buildProductHierarchy(products);
        assert.equal(result.skuToNodeMap.get('CHILD-CUSTOM')?.parent?.id, 10);
        assert.equal(result.skuToNodeMap.get('CHILD-CUSTOM')?.level, 1);
        assert.ok(result.skuToNodeMap.has('CYC_A'));
        assert.ok(result.skuToNodeMap.has('CYC_B'));
    });

    it('matches hierarchy search on root, descendant name/sku, and descendant attributes', () => {
        const root = { id: 1, sku: 'AO', name: 'Áo sơ mi' };
        const descendants = [
            { id: 2, sku: 'AO_TRANG_L', name: 'Áo sơ mi trắng', attributes: { color: 'Trắng ngà', size: 'XL' } },
        ];

        assert.equal(matchesHierarchySearch(root, descendants, ''), true);
        assert.equal(matchesHierarchySearch(root, descendants, '  '), true);
        assert.equal(matchesHierarchySearch(root, descendants, 'sơ mi'), true);
        assert.equal(matchesHierarchySearch(root, descendants, 'ao_trang_l'), true);
        assert.equal(matchesHierarchySearch(root, descendants, 'trắng ngà'), true);
        assert.equal(matchesHierarchySearch(root, descendants, 'không tồn tại'), false);
    });
});
