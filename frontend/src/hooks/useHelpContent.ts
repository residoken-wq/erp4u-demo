import React, { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import api from '../utils/api';
import { HELP_TOPICS } from '../data/help/helpTopicsData';
import { KNOWLEDGE_MEDIA_LIST } from '../data/help/knowledgeMediaData';
import type { HelpTopic, KnowledgeVideoItem } from '../data/help/types';
import {
  getCachedHelpContent,
  type HelpContentSource,
  loadHelpContentOnce,
  resetHelpContentCache,
  subscribeHelpContent,
} from './helpContentStore';

export interface UseHelpContentResult {
  topics: readonly HelpTopic[];
  videos: readonly KnowledgeVideoItem[];
  source: HelpContentSource;
  loading: boolean;
}

const HelpContentContext = createContext<boolean | null>(null);

interface HelpContentProviderProps {
  enabled: boolean;
  children: React.ReactNode;
}

export const HelpContentProvider: React.FC<HelpContentProviderProps> = ({
  enabled,
  children,
}) => {
  useEffect(() => {
    if (!enabled) resetHelpContentCache();
  }, [enabled]);

  return React.createElement(HelpContentContext.Provider, { value: enabled }, children);
};

// Closed controls can inspect the bundle or the session cache without starting a GET.
export function useHelpContent(open: boolean): UseHelpContentResult {
  const enabled = useContext(HelpContentContext) ?? Boolean(localStorage.getItem('token'));
  const cached = useSyncExternalStore(subscribeHelpContent, getCachedHelpContent);
  const snapshot = enabled ? cached : null;
  const loading = enabled && open && !snapshot;

  useEffect(() => {
    if (loading) {
      void loadHelpContentOnce(() => api.get('/help/content'), HELP_TOPICS, KNOWLEDGE_MEDIA_LIST);
    }
  }, [loading]);

  return {
    topics: snapshot?.topics ?? HELP_TOPICS,
    videos: snapshot?.videos ?? KNOWLEDGE_MEDIA_LIST,
    source: snapshot?.source ?? 'bundle',
    loading,
  };
}

export { resetHelpContentCache };
