import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildCompareSelectOptions,
  pickDefaultComparePair,
  resolveCompareSelection,
} from '../quoteRevisionCompare.ts';

describe('quoteRevisionCompare', () => {
  const revisions = [
    { id: 10, version_number: 1 },
    { id: 20, version_number: 2 },
    { id: 30, version_number: 3 },
  ];

  it('returns null when fewer than 2 revisions exist', () => {
    assert.equal(pickDefaultComparePair([], undefined), null);
    assert.equal(pickDefaultComparePair([{ id: 10 }], 10), null);
  });

  it('defaults to V1 vs V2 when the first revision is selected', () => {
    assert.deepEqual(pickDefaultComparePair(revisions, 10), { aId: 10, bId: 20 });
    assert.deepEqual(pickDefaultComparePair(revisions.slice(0, 2), 10), { aId: 10, bId: 20 });
  });

  it('compares previous revision with viewed revision when V2 or later is selected', () => {
    assert.deepEqual(pickDefaultComparePair(revisions, 20), { aId: 10, bId: 20 });
    assert.deepEqual(pickDefaultComparePair(revisions, 30), { aId: 20, bId: 30 });
    assert.deepEqual(pickDefaultComparePair(revisions, undefined), { aId: 20, bId: 30 });
  });

  it('disables the revision selected on the opposite side and prevents selecting equal IDs', () => {
    const options = revisions.map((r) => ({ value: r.id, label: `V${r.version_number}` }));
    const optionsForA = buildCompareSelectOptions(options, 20);
    assert.deepEqual(
      optionsForA.map((o) => [o.value, o.disabled]),
      [[10, false], [20, true], [30, false]],
    );

    assert.deepEqual(resolveCompareSelection('a', 20, 10, 20), { aId: 10, bId: 20 });
    assert.deepEqual(resolveCompareSelection('b', 10, 10, 20), { aId: 10, bId: 20 });
    assert.deepEqual(resolveCompareSelection('a', 30, 10, 20), { aId: 30, bId: 20 });
    assert.deepEqual(resolveCompareSelection('b', 30, 10, 20), { aId: 10, bId: 30 });
  });
});
