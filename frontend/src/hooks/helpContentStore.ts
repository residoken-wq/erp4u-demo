import type { HelpTopic, KnowledgeVideoItem } from '../data/help/types';

export type HelpContentSource = 'bundle' | 'remote';

export interface HelpContentBundleApiResponse {
  source: 'bundle';
}

export interface HelpContentRemoteApiResponse {
  source: 'remote';
  version: string;
  articles: HelpTopic[];
  videos: KnowledgeVideoItem[];
}

export type HelpContentApiResponse =
  | HelpContentBundleApiResponse
  | HelpContentRemoteApiResponse;

export interface HelpContentSnapshot {
  loaded: boolean;
  source: HelpContentSource;
  version?: string;
  topics: readonly HelpTopic[];
  videos: readonly KnowledgeVideoItem[];
}

export type HelpContentFetcher = () => Promise<{ data: HelpContentApiResponse }>;

let cachedSnapshot: HelpContentSnapshot | null = null;
let inFlightPromise: Promise<HelpContentSnapshot> | null = null;
let hasWarnedFallback = false;
const listeners = new Set<() => void>();

export function subscribeHelpContent(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getCachedHelpContent(): HelpContentSnapshot | null {
  return cachedSnapshot;
}

export function resetHelpContentCache(): void {
  cachedSnapshot = null;
  inFlightPromise = null;
  hasWarnedFallback = false;
  listeners.forEach(listener => listener());
}

function warnFallbackOnce(reason: string): void {
  if (hasWarnedFallback) return;
  hasWarnedFallback = true;
  console.warn(
    `[help] Không thể tải nội dung trợ giúp từ máy chủ, dùng dữ liệu mặc định trong mã nguồn (${reason}).`,
  );
}

/**
 * Fetches /help/content once per session and caches the result in memory.
 * - source: 'remote' (with articles or videos) -> returns API articles & videos.
 * - source: 'remote' with both articles & videos empty, source: 'bundle', or network/5xx error -> falls back to static bundle data (logs warning once on fallback).
 */
export async function loadHelpContentOnce(
  fetcher: HelpContentFetcher,
  fallbackTopics: readonly HelpTopic[],
  fallbackVideos: readonly KnowledgeVideoItem[],
): Promise<HelpContentSnapshot> {
  if (cachedSnapshot) {
    return cachedSnapshot;
  }

  if (inFlightPromise) {
    return inFlightPromise;
  }

  const request = (async () => {
    try {
      const res = await fetcher();
      const payload = res?.data;

      if (
        payload &&
        payload.source === 'remote' &&
        Array.isArray(payload.articles) &&
        Array.isArray(payload.videos)
      ) {
        if (payload.articles.length === 0 && payload.videos.length === 0) {
          warnFallbackOnce('remote-empty');
        } else {
          const snapshot: HelpContentSnapshot = {
            loaded: true,
            source: 'remote',
            version: payload.version,
            topics: payload.articles,
            videos: payload.videos,
          };
          return snapshot;
        }
      } else if (payload && payload.source === 'bundle') {
        warnFallbackOnce('source=bundle');
      } else {
        warnFallbackOnce('invalid-response');
      }

      const bundleSnapshot: HelpContentSnapshot = {
        loaded: true,
        source: 'bundle',
        topics: fallbackTopics,
        videos: fallbackVideos,
      };
      return bundleSnapshot;
    } catch (err: any) {
      warnFallbackOnce(err?.message || 'network-error');
      const fallbackSnapshot: HelpContentSnapshot = {
        loaded: true,
        source: 'bundle',
        topics: fallbackTopics,
        videos: fallbackVideos,
      };
      return fallbackSnapshot;
    }
  })().then(snapshot => {
    // A response from before logout must not replace the next session's cache.
    if (inFlightPromise === request) {
      inFlightPromise = null;
      cachedSnapshot = snapshot;
      listeners.forEach(listener => listener());
    }
    return snapshot;
  });

  inFlightPromise = request;
  return request;
}
