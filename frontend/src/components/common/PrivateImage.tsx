import React, { useEffect, useMemo, useState } from 'react';
import { getCachedFileHref, isPrivateFileUrl, resolveFileHref } from '../../utils/privateFile';

export function useResolvedFileUrl(src?: string | null): string {
  const [resolved, setResolved] = useState<string>(() => getCachedFileHref(src));

  useEffect(() => {
    const initial = getCachedFileHref(src);
    setResolved(initial);
    if (!src || !isPrivateFileUrl(src) || initial) {
      return;
    }

    let cancelled = false;
    resolveFileHref(src)
      .then((href) => {
        if (!cancelled) {
          setResolved(href);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolved('');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [src]);

  return resolved;
}

export function useResolvedFileUrls(urls: readonly string[]): string[] {
  const key = urls.join('\n');
  const stableUrls = useMemo(() => urls, [key]);
  const [resolvedMap, setResolvedMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const u of stableUrls) {
      const cached = getCachedFileHref(u);
      if (cached) initial[u] = cached;
    }
    return initial;
  });

  useEffect(() => {
    const initial: Record<string, string> = {};
    const pending: string[] = [];
    for (const u of stableUrls) {
      const cached = getCachedFileHref(u);
      if (cached) {
        initial[u] = cached;
      } else if (isPrivateFileUrl(u)) {
        pending.push(u);
      }
    }
    setResolvedMap(initial);
    if (pending.length === 0) return;

    let cancelled = false;
    Promise.all(
      pending.map(async (u) => {
        try {
          const href = await resolveFileHref(u);
          return [u, href] as const;
        } catch {
          return [u, ''] as const;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setResolvedMap((prev) => {
        const next = { ...prev };
        for (const [u, href] of entries) {
          if (href) next[u] = href;
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [stableUrls]);

  return useMemo(
    () => stableUrls.map((u) => resolvedMap[u] ?? getCachedFileHref(u)),
    [stableUrls, resolvedMap],
  );
}

export interface PrivateImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, 'src'> {
  src?: string | null;
  fallback?: React.ReactNode;
}

export const PrivateImage: React.FC<PrivateImageProps> = ({
  src,
  fallback = null,
  alt = '',
  onError,
  ...rest
}) => {
  const resolvedSrc = useResolvedFileUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src, resolvedSrc]);

  if (!src || !resolvedSrc || failed) {
    return <>{fallback}</>;
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      onError={(e) => {
        setFailed(true);
        onError?.(e);
      }}
      {...rest}
    />
  );
};

export default PrivateImage;
