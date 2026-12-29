/**
 * Tiện ích đo lường độ tương đồng chuỗi và gom nhóm sản phẩm trùng lặp (dùng chung với FE).
 * Giữ nguyên thuật toán và thứ tự của frontend/src/utils/stringSimilarity.ts.
 */

export interface DuplicateMatch<T = any> {
  product: T;
  similarity: number;
}

export interface DuplicateGroup<T = any> {
  groupId: number;
  groupLabel: string;
  groupColor: string;
  items: (T & {
    duplicateGroupId: number;
    duplicateGroupLabel: string;
    duplicateGroupColor: string;
    duplicateMatches: DuplicateMatch<T>[];
    maxSimilarity: number;
  })[];
  maxSimilarity: number;
}

export interface DuplicateDetectionResult<T = any> {
  duplicateProducts: (T & {
    duplicateGroupId: number;
    duplicateGroupLabel: string;
    duplicateGroupColor: string;
    duplicateMatches: DuplicateMatch<T>[];
    maxSimilarity: number;
  })[];
  groups: DuplicateGroup<T>[];
  totalDuplicates: number;
  totalGroups: number;
}

export interface DuplicateDetectionOptions {
  threshold?: number;
  sameCategoryOnly?: boolean;
}

export const DUPLICATE_GROUP_COLORS = [
  '#272F72',
  '#722ed1',
  '#eb2f96',
  '#fa8c16',
  '#13c2c2',
  '#52c41a',
  '#f5222d',
  '#2f54eb',
  '#faad14',
  '#a0d911',
];

export const removeVietnameseTones = (str: string): string => {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
};

export const normalizeProductName = (str: string, stripTones: boolean = false): string => {
  if (!str) return '';
  let text = str.toLowerCase();
  if (stripTones) {
    text = removeVietnameseTones(text);
  }
  text = text.replace(/[\s\-_/\\*.,:;+&|()[\]{}#~`!@$%^=<>?"'“”]+/g, ' ');
  return text.trim();
};

export const levenshteinDistance = (a: string, b: string): number => {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const v0 = new Array<number>(b.length + 1);
  const v1 = new Array<number>(b.length + 1);

  for (let i = 0; i <= b.length; i++) {
    v0[i] = i;
  }

  for (let i = 0; i < a.length; i++) {
    v1[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const cost = a[i] === b[j] ? 0 : 1;
      v1[j + 1] = Math.min(v1[j] + 1, v0[j + 1] + 1, v0[j] + cost);
    }
    for (let j = 0; j <= b.length; j++) {
      v0[j] = v1[j];
    }
  }

  return v1[b.length];
};

export const levenshteinSimilarity = (a: string, b: string): number => {
  if (!a && !b) return 1.0;
  if (!a || !b) return 0.0;
  if (a === b) return 1.0;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1.0;
  const dist = levenshteinDistance(a, b);
  return Math.max(0, 1 - dist / maxLen);
};

export const diceCoefficient = (a: string, b: string, n: number = 2): number => {
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.length < n || b.length < n) {
    return a === b ? 1.0 : (a.includes(b) || b.includes(a) ? 0.6 : 0);
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i <= a.length - n; i++) {
    const gram = a.slice(i, i + n);
    bigramsA.set(gram, (bigramsA.get(gram) || 0) + 1);
  }

  let intersectionSize = 0;
  for (let i = 0; i <= b.length - n; i++) {
    const gram = b.slice(i, i + n);
    const count = bigramsA.get(gram) || 0;
    if (count > 0) {
      bigramsA.set(gram, count - 1);
      intersectionSize++;
    }
  }

  const totalBigrams = (a.length - n + 1) + (b.length - n + 1);
  return (2.0 * intersectionSize) / totalBigrams;
};

export const wordOverlapSimilarity = (a: string, b: string): number => {
  if (!a || !b) return 0;
  const wordsA = a.split(' ').filter((w) => w.length > 0);
  const wordsB = b.split(' ').filter((w) => w.length > 0);
  if (wordsA.length === 0 || wordsB.length === 0) return 0;

  const mapA = new Map<string, number>();
  wordsA.forEach((w) => mapA.set(w, (mapA.get(w) || 0) + 1));

  let matched = 0;
  wordsB.forEach((w) => {
    const count = mapA.get(w) || 0;
    if (count > 0) {
      mapA.set(w, count - 1);
      matched++;
    }
  });

  return (2.0 * matched) / (wordsA.length + wordsB.length);
};

interface PreparedName {
  rawLower: string;
  norm: string;
  unaccent: string;
  normCodes: Uint16Array;
  unaccentCodes: Uint16Array;
  normBigrams: Uint32Array;
  unaccentBigrams: Uint32Array;
  normWordIds: Int32Array;
  unaccentWordIds: Int32Array;
}

function toCharCodes(str: string): Uint16Array {
  const arr = new Uint16Array(str.length);
  for (let i = 0; i < str.length; i++) {
    arr[i] = str.charCodeAt(i);
  }
  return arr;
}

function toSortedBigrams(codes: Uint16Array): Uint32Array {
  if (codes.length < 2) return new Uint32Array(0);
  const count = codes.length - 1;
  const grams = new Uint32Array(count);
  for (let i = 0; i < count; i++) {
    grams[i] = ((codes[i] << 16) | codes[i + 1]) >>> 0;
  }
  grams.sort();
  return grams;
}

function toSortedWordIds(str: string, wordDict: Map<string, number>): Int32Array {
  if (!str) return new Int32Array(0);
  const words = str.split(' ').filter((w) => w.length > 0);
  const ids = new Int32Array(words.length);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    let id = wordDict.get(w);
    if (id === undefined) {
      id = wordDict.size;
      wordDict.set(w, id);
    }
    ids[i] = id;
  }
  ids.sort();
  return ids;
}

function prepareName(name: string, wordDict: Map<string, number>): PreparedName | null {
  if (!name) return null;
  const raw = name.trim();
  if (!raw) return null;
  const norm = normalizeProductName(raw, false);
  const unaccent = normalizeProductName(raw, true);
  const normCodes = toCharCodes(norm);
  const unaccentCodes = toCharCodes(unaccent);
  return {
    rawLower: raw.toLowerCase(),
    norm,
    unaccent,
    normCodes,
    unaccentCodes,
    normBigrams: toSortedBigrams(normCodes),
    unaccentBigrams: toSortedBigrams(unaccentCodes),
    normWordIds: toSortedWordIds(norm, wordDict),
    unaccentWordIds: toSortedWordIds(unaccent, wordDict),
  };
}

function sortedIntersectionCountU32(a: Uint32Array, b: Uint32Array): number {
  const lenA = a.length;
  const lenB = b.length;
  let i = 0;
  let j = 0;
  let hits = 0;
  while (i < lenA && j < lenB) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      hits++;
      i++;
      j++;
    } else if (va < vb) {
      i++;
    } else {
      j++;
    }
  }
  return hits;
}

function sortedIntersectionCountI32(a: Int32Array, b: Int32Array): number {
  const lenA = a.length;
  const lenB = b.length;
  let i = 0;
  let j = 0;
  let hits = 0;
  while (i < lenA && j < lenB) {
    const va = a[i];
    const vb = b[j];
    if (va === vb) {
      hits++;
      i++;
      j++;
    } else if (va < vb) {
      i++;
    } else {
      j++;
    }
  }
  return hits;
}

function levenshteinSimCodes(
  a: Uint16Array,
  b: Uint16Array,
  v0: Int32Array,
  v1: Int32Array,
): number {
  const lenA = a.length;
  const lenB = b.length;
  if (!lenA && !lenB) return 1.0;
  if (!lenA || !lenB) return 0.0;
  if (lenA === lenB) {
    let eq = true;
    for (let k = 0; k < lenA; k++) {
      if (a[k] !== b[k]) {
        eq = false;
        break;
      }
    }
    if (eq) return 1.0;
  }
  const maxLen = lenA > lenB ? lenA : lenB;
  for (let j = 0; j <= lenB; j++) {
    v0[j] = j;
  }
  for (let i = 0; i < lenA; i++) {
    const chA = a[i];
    v1[0] = i + 1;
    for (let j = 0; j < lenB; j++) {
      const cost = chA === b[j] ? 0 : 1;
      const del = v0[j + 1] + 1;
      const ins = v1[j] + 1;
      const sub = v0[j] + cost;
      let min = del < ins ? del : ins;
      if (sub < min) min = sub;
      v1[j + 1] = min;
    }
    for (let j = 0; j <= lenB; j++) {
      v0[j] = v1[j];
    }
  }
  return Math.max(0, 1 - v1[lenB] / maxLen);
}

function dicePrepared(
  strA: string,
  strB: string,
  bigramsA: Uint32Array,
  bigramsB: Uint32Array,
): number {
  if (!strA || !strB) return 0;
  if (strA === strB) return 1.0;
  if (strA.length < 2 || strB.length < 2) {
    return strA === strB ? 1.0 : (strA.includes(strB) || strB.includes(strA) ? 0.6 : 0);
  }
  const intersectionSize = sortedIntersectionCountU32(bigramsA, bigramsB);
  return (2.0 * intersectionSize) / (bigramsA.length + bigramsB.length);
}

function wordOverlapPrepared(wordsA: Int32Array, wordsB: Int32Array): number {
  if (wordsA.length === 0 || wordsB.length === 0) return 0;
  const matched = sortedIntersectionCountI32(wordsA, wordsB);
  return (2.0 * matched) / (wordsA.length + wordsB.length);
}

function calculatePreparedSimilarity(
  p1: PreparedName,
  p2: PreparedName,
  v0: Int32Array,
  v1: Int32Array,
): number {
  if (p1.rawLower === p2.rawLower) return 1.0;
  if (!p1.norm || !p2.norm) return 0;
  if (p1.norm === p2.norm) return 1.0;

  const isSub = p1.norm.includes(p2.norm) || p2.norm.includes(p1.norm);
  const subRatio = isSub
    ? Math.min(p1.norm.length, p2.norm.length) / Math.max(p1.norm.length, p2.norm.length)
    : 0;

  const levAccented = levenshteinSimCodes(p1.normCodes, p2.normCodes, v0, v1);
  const diceAccented = dicePrepared(p1.norm, p2.norm, p1.normBigrams, p2.normBigrams);
  const wordAccented = wordOverlapPrepared(p1.normWordIds, p2.normWordIds);

  const levUnaccented = levenshteinSimCodes(p1.unaccentCodes, p2.unaccentCodes, v0, v1);
  const diceUnaccented = dicePrepared(p1.unaccent, p2.unaccent, p1.unaccentBigrams, p2.unaccentBigrams);
  const wordUnaccented = wordOverlapPrepared(p1.unaccentWordIds, p2.unaccentWordIds);

  const scoreAccented = Math.max(
    levAccented * 0.45 + diceAccented * 0.35 + wordAccented * 0.2,
    subRatio * 0.9,
    wordAccented >= 0.8 ? wordAccented * 0.6 + diceAccented * 0.4 : 0,
  );

  const scoreUnaccented =
    Math.max(
      levUnaccented * 0.45 + diceUnaccented * 0.35 + wordUnaccented * 0.2,
      wordUnaccented >= 0.8 ? wordUnaccented * 0.6 + diceUnaccented * 0.4 : 0,
    ) * 0.95;

  const finalScore = Math.max(scoreAccented, scoreUnaccented);
  return Math.min(1.0, Math.max(0, Math.round(finalScore * 100) / 100));
}

export const calculateNameSimilarity = (name1: string, name2: string): number => {
  if (!name1 || !name2) return 0;
  const raw1 = name1.trim();
  const raw2 = name2.trim();
  if (raw1.toLowerCase() === raw2.toLowerCase()) return 1.0;

  const norm1 = normalizeProductName(raw1, false);
  const norm2 = normalizeProductName(raw2, false);
  if (!norm1 || !norm2) return 0;
  if (norm1 === norm2) return 1.0;

  const isSub = norm1.includes(norm2) || norm2.includes(norm1);
  const subRatio = isSub ? Math.min(norm1.length, norm2.length) / Math.max(norm1.length, norm2.length) : 0;

  const levAccented = levenshteinSimilarity(norm1, norm2);
  const diceAccented = diceCoefficient(norm1, norm2);
  const wordAccented = wordOverlapSimilarity(norm1, norm2);

  const unaccent1 = normalizeProductName(raw1, true);
  const unaccent2 = normalizeProductName(raw2, true);
  const levUnaccented = levenshteinSimilarity(unaccent1, unaccent2);
  const diceUnaccented = diceCoefficient(unaccent1, unaccent2);
  const wordUnaccented = wordOverlapSimilarity(unaccent1, unaccent2);

  const scoreAccented = Math.max(
    levAccented * 0.45 + diceAccented * 0.35 + wordAccented * 0.2,
    subRatio * 0.9,
    wordAccented >= 0.8 ? wordAccented * 0.6 + diceAccented * 0.4 : 0,
  );

  const scoreUnaccented =
    Math.max(
      levUnaccented * 0.45 + diceUnaccented * 0.35 + wordUnaccented * 0.2,
      wordUnaccented >= 0.8 ? wordUnaccented * 0.6 + diceUnaccented * 0.4 : 0,
    ) * 0.95;

  const finalScore = Math.max(scoreAccented, scoreUnaccented);
  return Math.min(1.0, Math.max(0, Math.round(finalScore * 100) / 100));
};

export const findDuplicateProductGroups = <T extends { id: number; name?: string | null; category_id?: number | null }>(
  products: T[],
  options: DuplicateDetectionOptions = {},
): DuplicateDetectionResult<T> => {
  const threshold = options.threshold !== undefined ? options.threshold : 0.5;
  const sameCategoryOnly = options.sameCategoryOnly || false;

  if (!Array.isArray(products) || products.length < 2) {
    return { duplicateProducts: [], groups: [], totalDuplicates: 0, totalGroups: 0 };
  }

  const n = products.length;
  const wordDict = new Map<string, number>();
  const matchesMap = new Map<number, DuplicateMatch<T>[]>();
  const prepared: (PreparedName | null)[] = new Array(n);
  let maxStrLen = 0;

  for (let i = 0; i < n; i++) {
    matchesMap.set(products[i].id, []);
    const prep = products[i].name ? prepareName(products[i].name!, wordDict) : null;
    prepared[i] = prep;
    if (prep) {
      if (prep.norm.length > maxStrLen) maxStrLen = prep.norm.length;
      if (prep.unaccent.length > maxStrLen) maxStrLen = prep.unaccent.length;
    }
  }

  const v0 = new Int32Array(maxStrLen + 1);
  const v1 = new Int32Array(maxStrLen + 1);

  const parent: number[] = Array.from({ length: n }, (_, i) => i);
  const findRoot = (i: number): number => {
    let root = i;
    while (root !== parent[root]) {
      root = parent[root];
    }
    let curr = i;
    while (curr !== root) {
      const next = parent[curr];
      parent[curr] = root;
      curr = next;
    }
    return root;
  };
  const union = (i: number, j: number) => {
    const rootI = findRoot(i);
    const rootJ = findRoot(j);
    if (rootI !== rootJ) {
      parent[rootJ] = rootI;
    }
  };

  for (let i = 0; i < n; i++) {
    const p1 = products[i];
    const prep1 = prepared[i];
    if (!p1.name || !prep1) continue;

    for (let j = i + 1; j < n; j++) {
      const p2 = products[j];
      const prep2 = prepared[j];
      if (!p2.name || !prep2) continue;

      if (sameCategoryOnly && p1.category_id && p2.category_id && p1.category_id !== p2.category_id) {
        continue;
      }

      const sim = calculatePreparedSimilarity(prep1, prep2, v0, v1);
      if (sim >= threshold) {
        matchesMap.get(p1.id)!.push({ product: p2, similarity: sim });
        matchesMap.get(p2.id)!.push({ product: p1, similarity: sim });
        union(i, j);
      }
    }
  }

  const clusterMap = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const p = products[i];
    const matches = matchesMap.get(p.id) || [];
    if (matches.length > 0) {
      const root = findRoot(i);
      if (!clusterMap.has(root)) {
        clusterMap.set(root, []);
      }
      clusterMap.get(root)!.push(i);
    }
  }

  const groups: DuplicateGroup<T>[] = [];
  const duplicateProducts: DuplicateGroup<T>['items'] = [];
  let groupCounter = 1;

  const sortedClusters = Array.from(clusterMap.values()).sort((a, b) => b.length - a.length);

  for (const indices of sortedClusters) {
    if (indices.length < 2) continue;

    const groupColor = DUPLICATE_GROUP_COLORS[(groupCounter - 1) % DUPLICATE_GROUP_COLORS.length];
    const groupLabel = `Nhóm #${groupCounter}`;
    const groupId = groupCounter;
    let maxGroupSimilarity = 0;

    const groupItems = indices.map((idx) => {
      const prod = products[idx];
      const matches = (matchesMap.get(prod.id) || []).sort((a, b) => b.similarity - a.similarity);
      const maxSim = matches.length > 0 ? matches[0].similarity : 0;
      if (maxSim > maxGroupSimilarity) {
        maxGroupSimilarity = maxSim;
      }

      return {
        ...prod,
        duplicateGroupId: groupId,
        duplicateGroupLabel: groupLabel,
        duplicateGroupColor: groupColor,
        duplicateMatches: matches,
        maxSimilarity: maxSim,
      };
    });

    groupItems.sort((a, b) => b.maxSimilarity - a.maxSimilarity);

    groups.push({
      groupId,
      groupLabel,
      groupColor,
      items: groupItems,
      maxSimilarity: maxGroupSimilarity,
    });

    duplicateProducts.push(...groupItems);
    groupCounter++;
  }

  return {
    duplicateProducts,
    groups,
    totalDuplicates: duplicateProducts.length,
    totalGroups: groups.length,
  };
};

export const findSimilarProducts = <T extends { id?: number; name?: string | null; sku?: string | null; category_id?: number | null }>(
  targetProduct: { id?: number; name?: string | null; sku?: string | null; category_id?: number | null },
  allProducts: T[],
  options: DuplicateDetectionOptions = {},
): DuplicateMatch<T>[] => {
  if (!targetProduct?.name || !Array.isArray(allProducts)) return [];
  const threshold = options.threshold !== undefined ? options.threshold : 0.5;
  const sameCategoryOnly = options.sameCategoryOnly || false;

  const wordDict = new Map<string, number>();
  const targetPrep = prepareName(targetProduct.name, wordDict);
  if (!targetPrep) return [];

  let maxLen = Math.max(targetPrep.norm.length, targetPrep.unaccent.length);
  const preps: (PreparedName | null)[] = new Array(allProducts.length);
  for (let i = 0; i < allProducts.length; i++) {
    const p = allProducts[i];
    if (targetProduct.id && p.id === targetProduct.id) continue;
    if (targetProduct.sku && p.sku === targetProduct.sku) continue;
    if (!p.name) continue;
    if (sameCategoryOnly && targetProduct.category_id && p.category_id && targetProduct.category_id !== p.category_id) {
      continue;
    }
    const prep = prepareName(p.name, wordDict);
    preps[i] = prep;
    if (prep) {
      if (prep.norm.length > maxLen) maxLen = prep.norm.length;
      if (prep.unaccent.length > maxLen) maxLen = prep.unaccent.length;
    }
  }

  const v0 = new Int32Array(maxLen + 1);
  const v1 = new Int32Array(maxLen + 1);
  const matches: DuplicateMatch<T>[] = [];

  for (let i = 0; i < allProducts.length; i++) {
    const prep = preps[i];
    if (!prep) continue;
    const sim = calculatePreparedSimilarity(targetPrep, prep, v0, v1);
    if (sim >= threshold) {
      matches.push({ product: allProducts[i], similarity: sim });
    }
  }

  return matches.sort((a, b) => b.similarity - a.similarity);
};
