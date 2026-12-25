import assert from 'node:assert/strict';
import test from 'node:test';
import type { HelpTopic, KnowledgeVideoItem } from '../../data/help/types.ts';
import {
  getCachedHelpContent,
  loadHelpContentOnce,
  resetHelpContentCache,
} from '../helpContentStore.ts';

function makeTopic(id: string, title: string): HelpTopic {
  return {
    id,
    title,
    category: 'SALES',
    categoryName: 'Bán hàng',
    tags: [],
    summary: 'Tóm tắt',
    estimatedReadTime: '3 phút',
    updatedAt: '23/12/2026',
  };
}

function makeVideo(id: string, title: string): KnowledgeVideoItem {
  return {
    id,
    title,
    category: 'SALES',
    categoryName: 'Bán hàng',
    description: 'Mô tả',
    duration: '03:00',
    level: 'Cơ bản',
    keySteps: ['Bước 1'],
  };
}

const fallbackTopics = [makeTopic('SAL-001', 'Bài viết bundle')];
const fallbackVideos = [makeVideo('video-bundle', 'Video bundle')];

test('useHelpContent store handles bundle, remote, and network error fallback', async (t) => {
  t.beforeEach(() => {
    resetHelpContentCache();
  });

  await t.test('source=bundle returns in-code fallback data and warns once', async () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      let calls = 0;
      const fetcher = async () => {
        calls++;
        return { data: { source: 'bundle' as const } };
      };

      const first = await loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos);
      const second = await loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos);

      assert.equal(calls, 1);
      assert.equal(first.source, 'bundle');
      assert.deepEqual(first.topics, fallbackTopics);
      assert.deepEqual(first.videos, fallbackVideos);
      assert.equal(second, first);
      assert.equal(warnings.length, 1);
    } finally {
      console.warn = origWarn;
    }
  });

  await t.test('source=remote replaces topics and videos with API data and caches per session', async () => {
    const remoteTopics = [makeTopic('SAL-999', 'Bài viết remote')];
    const remoteVideos = [makeVideo('video-remote', 'Video remote')];
    let calls = 0;

    const fetcher = async () => {
      calls++;
      return {
        data: {
          source: 'remote' as const,
          version: 'v42',
          articles: remoteTopics,
          videos: remoteVideos,
        },
      };
    };

    const [a, b] = await Promise.all([
      loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos),
      loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos),
    ]);

    assert.equal(calls, 1);
    assert.equal(a.source, 'remote');
    assert.equal(a.version, 'v42');
    assert.deepEqual(a.topics, remoteTopics);
    assert.deepEqual(a.videos, remoteVideos);
    assert.equal(b, a);
    assert.equal(getCachedHelpContent()?.source, 'remote');
  });

  await t.test('network error falls back to bundle data and warns once', async () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const snapshot = await loadHelpContentOnce(
        async () => {
          throw new Error('ECONNREFUSED');
        },
        fallbackTopics,
        fallbackVideos,
      );

      assert.equal(snapshot.source, 'bundle');
      assert.deepEqual(snapshot.topics, fallbackTopics);
      assert.deepEqual(snapshot.videos, fallbackVideos);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /ECONNREFUSED/);
    } finally {
      console.warn = origWarn;
    }
  });

  await t.test('source=remote with empty articles and videos falls back to bundle and warns once', async () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      let calls = 0;
      const fetcher = async () => {
        calls++;
        return {
          data: {
            source: 'remote' as const,
            version: 'v0',
            articles: [],
            videos: [],
          },
        };
      };

      const first = await loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos);
      const second = await loadHelpContentOnce(fetcher, fallbackTopics, fallbackVideos);

      assert.equal(calls, 1);
      assert.equal(first.source, 'bundle');
      assert.deepEqual(first.topics, fallbackTopics);
      assert.deepEqual(first.videos, fallbackVideos);
      assert.equal(second, first);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /remote-empty/);
    } finally {
      console.warn = origWarn;
    }
  });

  await t.test('source=remote keeps remote data when only articles or only videos is non-empty', async () => {
    const warnings: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warnings.push(args.map(String).join(' '));
    };

    try {
      const remoteTopics = [makeTopic('SAL-888', 'Remote article only')];
      const articlesOnly = await loadHelpContentOnce(
        async () => ({
          data: { source: 'remote' as const, version: 'v1', articles: remoteTopics, videos: [] },
        }),
        fallbackTopics,
        fallbackVideos,
      );
      assert.equal(articlesOnly.source, 'remote');
      assert.deepEqual(articlesOnly.topics, remoteTopics);
      assert.deepEqual(articlesOnly.videos, []);

      resetHelpContentCache();

      const remoteVideos = [makeVideo('video-only', 'Remote video only')];
      const videosOnly = await loadHelpContentOnce(
        async () => ({
          data: { source: 'remote' as const, version: 'v2', articles: [], videos: remoteVideos },
        }),
        fallbackTopics,
        fallbackVideos,
      );
      assert.equal(videosOnly.source, 'remote');
      assert.deepEqual(videosOnly.topics, []);
      assert.deepEqual(videosOnly.videos, remoteVideos);
      assert.equal(warnings.length, 0);
    } finally {
      console.warn = origWarn;
    }
  });
});
