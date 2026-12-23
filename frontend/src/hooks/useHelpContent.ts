import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import api from '../utils/api';
import { HELP_TOPICS } from '../data/help/helpTopicsData';
import { KNOWLEDGE_MEDIA_LIST } from '../data/help/knowledgeMediaData';
import type { HelpTopic, KnowledgeVideoItem } from '../data/help/types';
import {
  getCachedHelpContent,
  HelpContentSource,
  loadHelpContentOnce,
  resetHelpContentCache,
} from './helpContentStore';

export interface UseHelpContentResult {
  topics: readonly HelpTopic[];
  videos: readonly KnowledgeVideoItem[];
  source: HelpContentSource;
  loading: boolean;
}

const HelpContentContext = createContext<UseHelpContentResult | null>(null);

interface HelpContentProviderProps {
  enabled: boolean;
  children: React.ReactNode;
}

export const HelpContentProvider: React.FC<HelpContentProviderProps> = ({
  enabled,
  children,
}) => {
  const initialCached = getCachedHelpContent();
  const [loading, setLoading] = useState<boolean>(enabled && !initialCached);
  const [source, setSource] = useState<HelpContentSource>(
    initialCached?.source ?? 'bundle',
  );
  const [topics, setTopics] = useState<readonly HelpTopic[]>(
    initialCached?.topics ?? HELP_TOPICS,
  );
  const [videos, setVideos] = useState<readonly KnowledgeVideoItem[]>(
    initialCached?.videos ?? KNOWLEDGE_MEDIA_LIST,
  );

  useEffect(() => {
    if (!enabled) {
      resetHelpContentCache();
      setLoading(false);
      setSource('bundle');
      setTopics(HELP_TOPICS);
      setVideos(KNOWLEDGE_MEDIA_LIST);
      return;
    }

    const cached = getCachedHelpContent();
    if (cached) {
      setSource(cached.source);
      setTopics(cached.topics);
      setVideos(cached.videos);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);
    loadHelpContentOnce(
      () => api.get('/help/content'),
      HELP_TOPICS,
      KNOWLEDGE_MEDIA_LIST,
    ).then((snapshot) => {
      if (!active) return;
      setSource(snapshot.source);
      setTopics(snapshot.topics);
      setVideos(snapshot.videos);
      setLoading(false);
    });

    return () => {
      active = false;
    };
  }, [enabled]);

  const value = useMemo<UseHelpContentResult>(
    () => ({
      topics,
      videos,
      source,
      loading,
    }),
    [topics, videos, source, loading],
  );

  return React.createElement(HelpContentContext.Provider, { value }, children);
};

export function useHelpContent(): UseHelpContentResult {
  const ctx = useContext(HelpContentContext);
  if (ctx) {
    return ctx;
  }

  const initialCached = getCachedHelpContent();
  const [loading, setLoading] = useState<boolean>(
    !initialCached && Boolean(localStorage.getItem('token')),
  );
  const [source, setSource] = useState<HelpContentSource>(
    initialCached?.source ?? 'bundle',
  );
  const [topics, setTopics] = useState<readonly HelpTopic[]>(
    initialCached?.topics ?? HELP_TOPICS,
  );
  const [videos, setVideos] = useState<readonly KnowledgeVideoItem[]>(
    initialCached?.videos ?? KNOWLEDGE_MEDIA_LIST,
  );

  useEffect(() => {
    const token = localStorage.getItem('token');
    if (!token) {
      setLoading(false);
      return;
    }
    let active = true;
    loadHelpContentOnce(
      () => api.get('/help/content'),
      HELP_TOPICS,
      KNOWLEDGE_MEDIA_LIST,
    ).then((snapshot) => {
      if (!active) return;
      setSource(snapshot.source);
      setTopics(snapshot.topics);
      setVideos(snapshot.videos);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, []);

  return useMemo(
    () => ({
      topics,
      videos,
      source,
      loading,
    }),
    [topics, videos, source, loading],
  );
}

export { resetHelpContentCache };
