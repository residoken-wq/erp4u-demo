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

export function getCachedHelpContent(): HelpContentSnapshot | null {
  return cachedSnapshot;
}

export function resetHelpContentCache(): void {
  cachedSnapshot = null;
  inFlightPromise = null;
  hasWarnedFallback = false;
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

  inFlightPromise = (async () => {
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
          cachedSnapshot = snapshot;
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
      cachedSnapshot = bundleSnapshot;
      return bundleSnapshot;
    } catch (err: any) {
      warnFallbackOnce(err?.message || 'network-error');
      const fallbackSnapshot: HelpContentSnapshot = {
        loaded: true,
        source: 'bundle',
        topics: fallbackTopics,
        videos: fallbackVideos,
      };
      cachedSnapshot = fallbackSnapshot;
      return fallbackSnapshot;
    } finally {
      inFlightPromise = null;
    }
  })();

  return inFlightPromise;
}
