import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { packContinuous, packMultipleBins, packRectangles } from '../binPacking.ts';

describe('binPacking', () => {
    it('returns empty packed/unpacked for empty input and handles zero-sized or oversized bins', () => {
        assert.deepEqual(packRectangles({ w: 100, h: 100 }, []), { packed: [], unpacked: [] });

        const oversized = [{ id: 1, w: 120, h: 50 }, { id: 2, w: 40, h: 40 }];
        const res = packRectangles({ w: 100, h: 100 }, oversized, 0, false);
        assert.equal(res.packed.length, 1);
        assert.equal(res.packed[0].id, 2);
        assert.equal(res.unpacked.length, 1);
        assert.equal(res.unpacked[0].id, 1);

        const zeroBin = packRectangles({ w: 0, h: 0 }, [{ id: 1, w: 10, h: 10 }]);
        assert.equal(zeroBin.packed.length, 0);
        assert.equal(zeroBin.unpacked.length, 1);
    });

    it('respects rotation flag and padding when fitting rectangles', () => {
        const noRot = packRectangles({ w: 30, h: 15 }, [{ id: 'a', w: 10, h: 30 }], 0, false);
        assert.equal(noRot.packed.length, 0);
        assert.equal(noRot.unpacked.length, 1);

        const withRot = packRectangles({ w: 30, h: 15 }, [{ id: 'a', w: 10, h: 30 }], 0, true);
        assert.equal(withRot.packed.length, 1);
        assert.equal(withRot.packed[0].rotated, true);

        const withPadding = packRectangles({ w: 30, h: 15 }, [{ id: 'a', w: 10, h: 30 }], 1, true);
        assert.equal(withPadding.packed.length, 0);
        assert.equal(withPadding.unpacked.length, 1);
    });

    it('packs multiple non-overlapping rectangles into one bin', () => {
        const rects = [
            { id: 1, w: 50, h: 50 },
            { id: 2, w: 50, h: 50 },
            { id: 3, w: 50, h: 50 },
            { id: 4, w: 50, h: 50 },
        ];
        const res = packRectangles({ w: 100, h: 100 }, rects, 0, false);
        assert.equal(res.packed.length, 4);
        assert.equal(res.unpacked.length, 0);

        for (let i = 0; i < res.packed.length; i++) {
            const a = res.packed[i];
            assert.ok(a.x !== undefined && a.y !== undefined);
            assert.ok(a.x + a.w <= 100 && a.y + a.h <= 100);
            for (let j = i + 1; j < res.packed.length; j++) {
                const b = res.packed[j];
                assert.ok(b.x !== undefined && b.y !== undefined);
                const overlaps: boolean =
                    a.x < b.x + b.w &&
                    a.x + a.w > b.x &&
                    a.y < b.y + b.h &&
                    a.y + a.h > b.y;
                assert.equal(overlaps, false);
            }
        }
    });

    it('distributes overflow across multiple bins and leaves remaining in unpacked', () => {
        const noBins = packMultipleBins([], [{ id: 1, w: 10, h: 10 }]);
        assert.deepEqual(noBins.binResults, []);
        assert.equal(noBins.unpacked.length, 1);

        const rects = [
            { id: 1, w: 80, h: 80 },
            { id: 2, w: 80, h: 80 },
            { id: 3, w: 200, h: 200 },
        ];
        const res = packMultipleBins(
            [{ w: 100, h: 100 }, { w: 100, h: 100 }, { w: 100, h: 100 }],
            rects,
            0,
            false,
        );
        assert.equal(res.binResults.length, 3);
        assert.equal(res.binResults[0].binId, 'Bin-1');
        assert.equal(res.binResults[0].packed.length, 1);
        assert.equal(res.binResults[1].packed.length, 1);
        assert.equal(res.binResults[2].packed.length, 0);
        assert.equal(res.unpacked.length, 1);
        assert.equal(res.unpacked[0].id, 3);
    });

    it('computes continuous roll length, waste area, and unpacked oversized items', () => {
        const res = packContinuous(
            100,
            [
                { id: 1, w: 60, h: 20 },
                { id: 2, w: 40, h: 10 },
                { id: 3, w: 150, h: 120 },
            ],
            0,
            false,
        );
        assert.equal(res.width, 100);
        assert.equal(res.packed.length, 2);
        assert.equal(res.unpacked.length, 1);
        assert.equal(res.unpacked[0].id, 3);
        assert.equal(res.totalLength, 20);
        assert.equal(res.wasteArea, 100 * 20 - (60 * 20 + 40 * 10));
    });
});
