import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
    calculateNameSimilarity,
    diceCoefficient,
    findDuplicateProductGroups,
    findSimilarProducts,
    levenshteinDistance,
    levenshteinSimilarity,
    normalizeProductName,
    removeVietnameseTones,
    wordOverlapSimilarity,
} from '../stringSimilarity.ts';

describe('stringSimilarity', () => {
    it('strips Vietnamese tones including đ/Đ and handles empty strings', () => {
        assert.equal(removeVietnameseTones(''), '');
        assert.equal(removeVietnameseTones('Đường trắng tinh luyện'), 'Duong trang tinh luyen');
        assert.equal(removeVietnameseTones('Áo thun ĐỎ cỡ lớn'), 'Ao thun DO co lon');
    });

    it('normalizes product names with and without tone stripping', () => {
        assert.equal(normalizeProductName(''), '');
        assert.equal(normalizeProductName('Áo Thun - Size M (Đỏ/Trắng)', false), 'áo thun size m đỏ trắng');
        assert.equal(normalizeProductName('Áo Thun - Size M (Đỏ/Trắng)', true), 'ao thun size m do trang');
    });

    it('computes Levenshtein distance and similarity', () => {
        assert.equal(levenshteinDistance('', ''), 0);
        assert.equal(levenshteinDistance('abc', ''), 3);
        assert.equal(levenshteinDistance('', 'xyz'), 3);
        assert.equal(levenshteinDistance('kitten', 'sitting'), 3);

        assert.equal(levenshteinSimilarity('', ''), 1);
        assert.equal(levenshteinSimilarity('abc', ''), 0);
        assert.equal(levenshteinSimilarity('abc', 'abc'), 1);
        assert.ok(levenshteinSimilarity('abc', 'abd') > 0.6);
    });

    it('computes Dice coefficient and word overlap similarity', () => {
        assert.equal(diceCoefficient('', 'abc'), 0);
        assert.equal(diceCoefficient('abc', 'abc'), 1);
        assert.equal(diceCoefficient('a', 'ab'), 0.6);
        assert.ok(diceCoefficient('night', 'nacht') > 0);

        assert.equal(wordOverlapSimilarity('', 'abc'), 0);
        assert.equal(wordOverlapSimilarity('   ', 'abc'), 0);
        assert.equal(wordOverlapSimilarity('áo thun nam', 'nam áo thun'), 1);
    });

    it('computes composite product name similarity for Vietnamese variants', () => {
        assert.equal(calculateNameSimilarity('', 'Sản phẩm A'), 0);
        assert.equal(calculateNameSimilarity('Sản phẩm A', ''), 0);
        assert.equal(calculateNameSimilarity('Bàn gỗ 120*60', 'bàn gỗ 120 60'), 1);

        const toneVariantSim = calculateNameSimilarity('Cà phê sữa đá', 'Ca phe sua da');
        assert.ok(toneVariantSim >= 0.85, `expected >= 0.85, got ${toneVariantSim}`);

        const unrelatedSim = calculateNameSimilarity('Bút bi xanh', 'Tủ lạnh công nghiệp');
        assert.ok(unrelatedSim < 0.4, `expected < 0.4, got ${unrelatedSim}`);
    });

    it('groups duplicate products and respects threshold & sameCategoryOnly', () => {
        assert.deepEqual(findDuplicateProductGroups([]), {
            duplicateProducts: [],
            groups: [],
            totalDuplicates: 0,
            totalGroups: 0,
        });

        const products = [
            { id: 1, name: 'Áo thun nam cổ tròn', category_id: 10 },
            { id: 2, name: 'Ao thun nam co tron', category_id: 10 },
            { id: 3, name: 'Áo thun nam cổ tròn', category_id: 20 },
            { id: 4, name: 'Quần jean ống đứng', category_id: 10 },
        ];

        const allRes = findDuplicateProductGroups(products, { threshold: 0.7 });
        assert.equal(allRes.totalGroups, 1);
        assert.equal(allRes.totalDuplicates, 3);
        assert.equal(allRes.groups[0].groupLabel, 'Nhóm #1');

        const sameCatRes = findDuplicateProductGroups(products, { threshold: 0.7, sameCategoryOnly: true });
        assert.equal(sameCatRes.totalGroups, 1);
        assert.equal(sameCatRes.totalDuplicates, 2);
        assert.deepEqual(
            sameCatRes.groups[0].items.map((item) => item.id).sort((a, b) => a - b),
            [1, 2],
        );
    });

    it('finds similar products excluding target id/sku and sorted descending', () => {
        const catalog = [
            { id: 1, sku: 'SP01', name: 'Nước mắm Phú Quốc 500ml', category_id: 1 },
            { id: 2, sku: 'SP02', name: 'Nuoc mam Phu Quoc 500 ml', category_id: 1 },
            { id: 3, sku: 'SP03', name: 'Nước mắm Phú Quốc 1 lít', category_id: 2 },
            { id: 4, sku: 'SP04', name: 'Dầu ăn thực vật', category_id: 1 },
        ];

        assert.deepEqual(findSimilarProducts({}, catalog), []);

        const matches = findSimilarProducts(catalog[0], catalog, { threshold: 0.5 });
        assert.equal(matches.length, 2);
        assert.equal(matches[0].product.id, 2);
        assert.ok(matches[0].similarity >= matches[1].similarity);

        const sameCat = findSimilarProducts(catalog[0], catalog, { threshold: 0.5, sameCategoryOnly: true });
        assert.equal(sameCat.length, 1);
        assert.equal(sameCat[0].product.id, 2);
    });
});
