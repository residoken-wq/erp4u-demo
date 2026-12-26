export interface ComparePair {
  aId: number;
  bId: number;
}

export interface CompareOption<T = number> {
  value: T;
  label: string;
  disabled?: boolean;
}

/**
 * Pick the default revision pair when opening the compare modal:
 * - If the first revision (V1) is viewed and at least 2 revisions exist, compare V1 with V2.
 * - Otherwise compare the previous revision with the viewed revision.
 */
export function pickDefaultComparePair<T extends { id: number }>(
  sortedRevisions: T[],
  viewedId?: number,
): ComparePair | null {
  if (sortedRevisions.length < 2) return null;
  const foundIdx = viewedId !== undefined ? sortedRevisions.findIndex((r) => r.id === viewedId) : -1;
  const idx = foundIdx >= 0 ? foundIdx : sortedRevisions.length - 1;
  if (idx === 0) {
    return { aId: sortedRevisions[0].id, bId: sortedRevisions[1].id };
  }
  return { aId: sortedRevisions[idx - 1].id, bId: sortedRevisions[idx].id };
}

/**
 * Mark the revision selected on the opposite side as disabled so both sides cannot match.
 */
export function buildCompareSelectOptions<T extends number | string>(
  options: CompareOption<T>[],
  otherSideId?: T,
): CompareOption<T>[] {
  return options.map((opt) => ({
    ...opt,
    disabled: otherSideId !== undefined && opt.value === otherSideId,
  }));
}

/**
 * Prevent selecting the same revision on both sides when updating one side.
 */
export function resolveCompareSelection(
  side: 'a' | 'b',
  nextId: number,
  currentAId?: number,
  currentBId?: number,
): { aId?: number; bId?: number } {
  if (side === 'a') {
    if (nextId === currentBId) return { aId: currentAId, bId: currentBId };
    return { aId: nextId, bId: currentBId };
  }
  if (nextId === currentAId) return { aId: currentAId, bId: currentBId };
  return { aId: currentAId, bId: nextId };
}
